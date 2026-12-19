const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { worker, read } = require("./worker-fixture.cjs");

const start = Date.parse("2026-12-01T00:00:00Z");
const minute = 60000;
const radio = (lead = 1) => ({
  anchor: { video_id: 1, start: new Date(start + lead * minute).toISOString() },
  videos: [{ id: 1, duration: 3600, title: "test", tracks: [{ name: "sample", song: "sample", start: 0 }] }]
});
const insert = "INSERT INTO reminders(user_id,song,lang,lead_min,repeat,next_at,created_at) VALUES (?,'sample','en',?,?,?,?)";
function setup(t, count, lead = 1, repeat = 0) {
  const w = worker(), { db, ctx, env, api } = w;
  t.after(() => db.close());
  ctx.now = start;
  const sent = [], jobs = [], retries = [], opened = [], schedule = radio(lead);
  const add = db.prepare(insert);
  for (let i = 1; i <= count; i++) add.run(String(i), lead, repeat, start, start);
  env.REMINDER_QUEUE = { sendBatch: async rows => {
    assert.ok(rows.length <= 100);
    for (const row of rows) {
      assert.equal(row.body, 1);
      assert.ok(Object.keys(row).every(k => k === "body" || k === "delaySeconds"));
      jobs.push(row);
    }
  } };
  ctx.fetch = async (url, opts) => {
    if (url.endsWith("/data.json")) return Response.json(schedule);
    const body = JSON.parse(opts.body);
    if (url.endsWith("/users/@me/channels")) {
      opened.push(body.recipient_id);
      return Response.json({ id: "ch" + body.recipient_id });
    }
    const user = url.match(/channels\/ch(\d+)\/messages$/)?.[1];
    assert.ok(user);
    assert.equal(body.enforce_nonce, true);
    assert.ok(body.nonce.length <= 25);
    assert.deepEqual(body.allowed_mentions.parse, []);
    if (w.onSend) {
      const response = await w.onSend(user, body);
      if (response) return response;
    }
    sent.push({ user, ...body });
    return Response.json({ id: String(sent.length) });
  };
  async function consume() {
    let actions = 0;
    const message = { ack() { actions++; }, retry(options) { actions++; retries.push(options.delaySeconds); } };
    await api.default.queue({ messages: [message] }, env);
    assert.equal(actions, 1);
  }
  async function drain() {
    while (jobs.length) await Promise.all(jobs.splice(0, 2).map(consume));
  }
  const rows = () => db.prepare("SELECT * FROM reminders ORDER BY id").all();
  return Object.assign(w, { sent, opened, jobs, retries, schedule, consume, drain, rows,
    enqueue: () => api.queueReminders(env) });
}

test("migration preserves existing rows and matches the fresh schema", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(read("migrate-005.sql"));
  db.prepare(insert).run("1", 5, 1, start, start);
  db.exec(read("migrate-007.sql"));
  assert.equal(db.prepare("SELECT lease_until FROM reminders").get().lease_until, 0);
  assert.equal(db.prepare("SELECT next_at FROM reminders").get().next_at, start);
  const fresh = new DatabaseSync(":memory:");
  fresh.exec(read("schema.sql"));
  const columns = d => d.prepare("PRAGMA table_info(reminders)").all();
  assert.deepEqual(columns(db), columns(fresh));
  fresh.close();
  db.close();
});

for (const [offset, lag] of [[500, 1000], [1500, 2000]]) {
  test("one-minute reminder for a play " + offset + " ms past the minute survives queue latency", async t => {
    const w = setup(t, 2);
    const due = start + offset;
    w.schedule.anchor.start = new Date(due + minute).toISOString();
    w.db.prepare("UPDATE reminders SET next_at = ?").run(due);
    await w.enqueue();
    const delay = Math.ceil(offset / 1000);
    assert.deepEqual(w.jobs.map(j => j.delaySeconds), [delay]);
    assert.ok(w.rows().every(r => r.next_at === due && r.lease_until === 0));
    w.ctx.now = start + w.jobs[0].delaySeconds * 1000 + lag;
    await w.drain();
    assert.ok(w.ctx.now >= due && w.ctx.now < due + 1000 + lag);
    assert.deepEqual(w.sent.map(m => m.user).sort(), ["1", "2"]);
    assert.equal(w.rows().length, 0);
    w.ctx.now = start + minute;
    await w.enqueue();
    await w.drain();
    await w.consume();
    assert.equal(w.sent.length, 2);
  });
}

for (const [offset, earlyBy, wait] of [[1000, 1, 1], [1500, 1200, 1], [4000, 3000, 3]]) {
  test("the only wakeup arrives " + earlyBy + " ms early and retries without another cron", async t => {
    const w = setup(t, 1);
    const due = start + offset;
    w.schedule.anchor.start = new Date(due + minute).toISOString();
    w.db.prepare("UPDATE reminders SET next_at = ?").run(due);
    await w.enqueue();
    assert.equal(w.jobs.length, 1);
    const [job] = w.jobs.splice(0);
    w.ctx.now = start + job.delaySeconds * 1000 - earlyBy;
    await w.consume();
    assert.deepEqual(w.retries, [wait]);
    assert.equal(w.opened.length, 0);
    assert.equal(w.rows()[0].lease_until, 0);
    assert.equal(w.rows()[0].next_at, due);
    w.ctx.now += w.retries.shift() * 1000;
    assert.ok(w.ctx.now >= due && w.ctx.now < due + 1000);
    await w.consume();
    await w.consume();
    assert.equal(w.sent.length, 1);
    assert.equal(w.rows().length, 0);
    assert.deepEqual(w.retries, []);
    assert.deepEqual(w.jobs, []);
  });
}

test("empty wakeups ignore distant, leased, paused and cancelled work", async t => {
  const w = setup(t, 1);
  w.db.prepare("UPDATE reminders SET next_at = ?").run(start + 3001);
  await w.consume();
  w.db.prepare("UPDATE reminders SET next_at = ?, lease_until = ?").run(start + 1000, start + 45000);
  await w.consume();
  w.db.exec(`UPDATE reminders SET lease_until = 0; INSERT INTO state VALUES ('liveList','{"active":true}')`);
  await w.consume();
  w.db.exec("DELETE FROM state; DELETE FROM reminders");
  await w.consume();
  assert.deepEqual(w.retries, []);
  assert.deepEqual(w.jobs, []);
  assert.equal(w.opened.length, 0);
});

test("lookahead includes 60 seconds, skips leased rows and keeps due work immediate", async t => {
  const w = setup(t, 0);
  const add = w.db.prepare(insert);
  for (const [i, ms] of [-1, 0, 1, 1000, 1001, 60000, 60001, 5000].entries()) {
    add.run(String(i + 1), 1, 0, start + ms, start);
  }
  w.db.prepare("UPDATE reminders SET lease_until = ? WHERE user_id = '8'").run(start + 3000);
  await w.enqueue();
  assert.deepEqual(w.jobs.map(j => j.delaySeconds ?? 0), [0, 1, 2, 60]);
});

test("a delayed wakeup racing the next cron sends only once", async t => {
  const w = setup(t, 1);
  w.schedule.anchor.start = new Date(start + 2 * minute).toISOString();
  w.db.prepare("UPDATE reminders SET next_at = ?").run(start + minute);
  await w.enqueue();
  w.ctx.now += minute;
  await w.enqueue();
  assert.deepEqual(w.jobs.map(j => j.delaySeconds ?? 0), [60, 0]);
  await w.drain();
  assert.equal(w.sent.length, 1);
});

for (const [count, expected] of [[6, 1], [7, 2], [12, 2], [45, 8], [101, 17], [600, 100]]) {
  test(count + " future reminders in one second, wakeups=" + expected, async t => {
    const w = setup(t, count);
    const at = start + 12500;
    w.schedule.anchor.start = new Date(at + minute).toISOString();
    w.db.prepare("UPDATE reminders SET next_at = ?").run(at);
    await w.enqueue();
    assert.equal(w.jobs.length, expected);
    assert.ok(w.jobs.every(j => j.delaySeconds === 13));
    w.ctx.now += 13000;
    await w.drain();
    assert.equal(w.sent.length, count);
    assert.equal(new Set(w.sent.map(x => x.user)).size, count);
    // Two simultaneous consumers share at most one catch-up retry for this burst.
    assert.deepEqual(w.retries, count > 12 ? [1] : []);
    if (w.retries.length) {
      w.ctx.now += w.retries.shift() * 1000;
      await w.consume();
      assert.equal(w.sent.length, count);
    }
    assert.deepEqual(w.retries, []);
    assert.equal(w.rows().length, 0);
  });
}

for (const late of ["insert", "lease"]) test("a full claim rescues displaced work after " + late, async t => {
  const w = setup(t, 6);
  w.schedule.anchor.start = new Date(start + minute + 500).toISOString();
  w.db.prepare("UPDATE reminders SET next_at = ?").run(start + 500);
  const extra = () => w.db.prepare(insert).run("7", 2, 0, start - minute + 500, start);
  if (late === "lease") {
    extra();
    w.db.prepare("UPDATE reminders SET lease_until = ? WHERE id = 7").run(start + 700);
  }
  await w.enqueue();
  assert.deepEqual(w.jobs.map(x => x.delaySeconds), [1]);
  if (late === "insert") extra();
  w.ctx.now += 1000;
  await w.drain();
  assert.equal(w.sent.length, 6);
  assert.equal(w.rows()[0].user_id, "6");
  assert.deepEqual(w.retries, [1]);
  w.ctx.now += w.retries.shift() * 1000;
  await w.consume();
  assert.equal(w.sent.length, 7);
  assert.equal(new Set(w.sent.map(x => x.user)).size, 7);
  assert.deepEqual(w.retries, []);
  assert.equal(w.rows().length, 0);
});

test("a full claim leaves an active lease alone and respects the 999 ms catch-up window", async t => {
  const w = setup(t, 8);
  w.db.prepare("UPDATE reminders SET lease_until = ? WHERE id = 7").run(start + 15000);
  w.db.prepare("UPDATE reminders SET next_at = ? WHERE id = 8").run(start + 1000);
  await w.consume();
  assert.equal(w.sent.length, 6);
  assert.deepEqual(w.retries, []);
  assert.deepEqual(w.rows().map(r => r.lease_until), [start + 15000, 0]);
});

test("adjacent seconds keep independent capacity across a 100-message batch boundary", async t => {
  const w = setup(t, 600);
  // 59 groups of 7 need 118 wakeups, then 187 reminders need another 32.
  w.db.prepare("UPDATE reminders SET next_at = ? + 1000 * min(60, 1 + (id - 1) / 7)").run(start);
  const batches = [], send = w.env.REMINDER_QUEUE.sendBatch;
  w.env.REMINDER_QUEUE.sendBatch = async rows => {
    await send(rows);
    batches.push(rows.length);
    w.ctx.now += 1200;
  };
  await w.enqueue();
  assert.deepEqual(batches, [100, 50]);
  const expected = Array.from({ length: 118 }, (_, i) => 1 + Math.floor(i / 2) - (i >= 100 ? 1 : 0));
  assert.deepEqual(w.jobs.map(j => j.delaySeconds), expected.concat(Array(32).fill(59)));
});

for (const fail of [false, true]) test("an early shared wakeup retries the rest, first DM fails=" + fail, async t => {
  const w = setup(t, 2);
  w.schedule.anchor.start = new Date(start + minute + 100).toISOString();
  w.schedule.videos[0].tracks.push({ name: "other", song: "other", start: 0.8 });
  w.db.prepare("UPDATE reminders SET next_at = ? WHERE id = 1").run(start + 100);
  w.db.prepare("UPDATE reminders SET next_at = ?, song = 'other' WHERE id = 2").run(start + 900);
  await w.enqueue();
  assert.deepEqual(w.jobs.map(j => j.delaySeconds), [1]);
  if (fail) w.onSend = () => Response.json({}, { status: 503 });
  w.ctx.now += 500;
  w.jobs.shift();
  await w.consume();
  assert.deepEqual(w.opened, ["1"]);
  assert.deepEqual(w.sent.map(m => m.user), fail ? [] : ["1"]);
  assert.deepEqual(w.retries, [1]);
  assert.deepEqual(w.jobs.map(j => j.delaySeconds), fail ? [15] : []);
  w.onSend = null;
  w.ctx.now += w.retries.shift() * 1000;
  await w.consume();
  assert.deepEqual(w.sent.map(m => m.user), fail ? ["2"] : ["1", "2"]);
  if (fail) {
    w.ctx.now = start + 500 + w.jobs[0].delaySeconds * 1000;
    await w.drain();
    assert.deepEqual(w.sent.map(m => m.user), ["2", "1"]);
  }
  assert.equal(w.rows().length, 0);
});

for (const lead of [1, 5]) test("45 cold DM channels, " + lead + " minute lead, no extra cron", async t => {
  const w = setup(t, 45, lead);
  await w.enqueue();
  assert.equal(w.jobs.length, 8);
  await w.drain();
  assert.equal(w.opened.length, 45);
  assert.equal(w.sent.length, 45);
  assert.equal(new Set(w.sent.map(x => x.user)).size, 45);
  assert.equal(new Set(w.sent.map(x => x.nonce)).size, 45);
  assert.deepEqual(w.retries, [1]);
  w.ctx.now += w.retries.shift() * 1000;
  await w.consume();
  assert.equal(w.sent.length, 45);
  assert.deepEqual(w.retries, []);
  assert.equal(w.rows().length, 0);
});

test("concurrent crons and duplicate wakeups deliver once per user per play", async t => {
  const w = setup(t, 3, 5, 1);
  for (let i = 0; i < 2; i++) {
    w.ctx.now = start + i * 3600000;
    await Promise.all([w.enqueue(), w.enqueue()]);
    await w.drain();
    await w.consume();
    assert.equal(w.sent.length, (i + 1) * 3);
    assert.ok(w.rows().every(r => r.lease_until === 0 && r.next_at === start + (i + 1) * 3600000));
  }
  assert.equal(new Set(w.sent.map(x => x.nonce)).size, 6);
});

test("one bad recipient cannot block four others, retries retain the same nonce", async t => {
  const w = setup(t, 5, 2);
  const attempts = [];
  w.onSend = (user, body) => {
    if (user === "1" && attempts.length < 3) {
      attempts.push(body.nonce);
      return Response.json({ code: 0 }, { status: 503 });
    }
  };
  await w.consume();
  assert.equal(w.sent.length, 4);
  assert.equal(w.rows().length, 1);
  assert.equal(w.rows()[0].next_at, start);
  for (let i = 0; i < 3; i++) {
    w.ctx.now += 15000;
    await w.consume();
  }
  assert.deepEqual(w.retries, [15, 15, 15]);
  assert.equal(w.sent.length, 5);
  assert.equal(new Set([...attempts, w.sent.at(-1).nonce]).size, 1);
  assert.equal(w.rows().length, 0);
});

test("rate-limited row observes retry_after, permanent DM failures are removed", async t => {
  const w = setup(t, 4, 2);
  w.onSend = user => {
    if (user === "1") return Response.json({ retry_after: 34.2 }, { status: 429 });
    if (user === "2") return Response.json({ code: 50007 }, { status: 400 });
    if (user === "3") return Response.json({}, { status: 404 });
  };
  await w.consume();
  assert.deepEqual(w.retries, [35]);
  assert.deepEqual(w.sent.map(x => x.user), ["4"]);
  assert.deepEqual(w.rows().map(x => x.user_id), ["1"]);
  w.onSend = null;
  w.ctx.now += 34000;
  await w.consume();
  assert.equal(w.sent.length, 1);
  w.ctx.now += 1000;
  await w.consume();
  assert.equal(w.sent[1].user, "1");
});

test("a long rate limit cannot delay a different user's short retry", async t => {
  const w = setup(t, 3);
  w.onSend = user => user === "1"
    ? Response.json({ retry_after: 35 }, { status: 429 })
    : Response.json({}, { status: 503 });
  await w.consume();
  assert.deepEqual(w.retries, [15]);
  assert.deepEqual(w.jobs.map(j => j.delaySeconds), [35]);
  w.onSend = null;
  w.ctx.now += 15000;
  await w.consume();
  assert.deepEqual(w.sent.map(m => m.user).sort(), ["2", "3"]);
  w.ctx.now += 20000;
  await w.drain();
  assert.equal(w.sent.at(-1).user, "1");
  assert.equal(w.rows().length, 0);
});

test("failed enqueue leaves every row available to the next cron", async t => {
  const w = setup(t, 2, 5);
  const queue = w.env.REMINDER_QUEUE;
  w.env.REMINDER_QUEUE = { sendBatch: async () => { throw Error("unavailable"); } };
  await assert.rejects(w.enqueue(), /unavailable/);
  assert.ok(w.rows().every(r => r.next_at === start && r.lease_until === 0));
  w.ctx.now += minute;
  w.env.REMINDER_QUEUE = queue;
  await w.enqueue();
  await w.drain();
  assert.equal(w.sent.length, 2);
});

test("an accepted DM with a lost response retries using the same deduplication key", async t => {
  const w = setup(t, 1);
  const accepted = new Set();
  let calls = 0;
  w.onSend = (user, body) => {
    calls++;
    if (accepted.has(body.nonce)) return Response.json({ id: "existing" });
    accepted.add(body.nonce);
    throw Error("response lost");
  };
  await w.consume();
  assert.equal(w.rows().length, 1);
  w.ctx.now += 15000;
  await w.consume();
  assert.equal(calls, 2);
  assert.equal(accepted.size, 1);
  assert.equal(w.rows().length, 0);
});

test("600 rows fit one producer batch, cron recovers overflow even if the retry is lost", async t => {
  const w = setup(t, 601, 5);
  await w.enqueue();
  assert.equal(w.jobs.length, 100);
  await w.drain();
  assert.equal(w.sent.length, 600);
  assert.deepEqual(w.retries, [1]);
  assert.equal(w.rows().length, 1);
  assert.equal(w.rows()[0].next_at, start);
  w.ctx.now += minute;
  await w.enqueue();
  await w.drain();
  assert.equal(new Set(w.sent.map(x => x.user)).size, 601);
  assert.equal(w.rows().length, 0);
});

test("long retry_after stays in D1 until a later cron", async t => {
  const w = setup(t, 1, 5);
  w.onSend = () => Response.json({ retry_after: 90 }, { status: 429 });
  await w.consume();
  assert.deepEqual(w.retries, []);
  w.onSend = null;
  w.ctx.now += minute;
  await w.enqueue();
  assert.equal(w.jobs.length, 0);
  w.ctx.now += minute;
  await w.enqueue();
  await w.drain();
  assert.equal(w.sent.length, 1);
});

test("a reclaimed lease fences a stale completion and an abandoned lease expires", async t => {
  const w = setup(t, 1, 5, 1);
  let release, signal;
  const entered = new Promise(resolve => { signal = resolve; });
  w.onSend = () => { signal(); return new Promise(resolve => { release = resolve; }); };
  const stale = w.consume();
  await entered;
  assert.equal(w.rows()[0].lease_until, start + 45000);
  w.ctx.now += 44000;
  await w.consume();
  assert.equal(w.sent.length, 0);
  w.ctx.now += 1000;
  w.onSend = null;
  await w.consume();
  assert.equal(w.sent.length, 1);
  release(Response.json({ code: 50007 }, { status: 400 }));
  await stale;
  assert.equal(w.rows()[0].next_at, start + 3600000);
});

test("a stale success cannot reschedule a repeat or clear its new owner's active lease", async t => {
  const w = setup(t, 1, 5, 1);
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const firstPosted = Promise.withResolvers(), secondPosted = Promise.withResolvers();
  w.onSend = () => { firstPosted.resolve(); return first.promise; };
  const stale = w.consume();
  await firstPosted.promise;
  w.ctx.now += 45000;
  w.onSend = () => { secondPosted.resolve(); return second.promise; };
  const current = w.consume();
  await secondPosted.promise;
  const owned = w.rows()[0];
  assert.equal(owned.lease_until, start + 90000);
  assert.equal(owned.next_at, start);
  first.resolve(Response.json({ id: "accepted" }));
  await stale;
  assert.deepEqual(w.rows()[0], owned);
  second.resolve(Response.json({ id: "accepted" }));
  await current;
  assert.equal(w.rows()[0].lease_until, 0);
  assert.equal(w.rows()[0].next_at, start + 3600000);
});

test("pause after enqueue prevents delivery and resume keeps the original due time", async t => {
  const w = setup(t, 1);
  await w.enqueue();
  w.db.exec(`INSERT INTO state VALUES ('liveList','{"active":true,"mode":"observing"}')`);
  await w.drain();
  await w.enqueue();
  assert.equal(w.jobs.length, 0);
  assert.equal(w.rows()[0].lease_until, 0);
  assert.equal(w.sent.length, 0);
  w.db.exec("DELETE FROM state");
  await w.enqueue(); await w.drain();
  assert.equal(w.sent.length, 1);
});

for (const action of ["pause", "remove"]) test(action + " while opening a DM blocks the post", async t => {
  const w = setup(t, 1);
  const fetch = w.ctx.fetch;
  w.ctx.fetch = async (url, opts) => {
    if (url.endsWith("/users/@me/channels")) {
      if (action === "pause") w.db.exec(`INSERT INTO state VALUES ('liveList','{"active":true}')`);
      else w.db.exec("DELETE FROM reminders");
    }
    return fetch(url, opts);
  };
  await w.consume();
  assert.equal(w.sent.length, 0);
  assert.equal(w.rows().length, action === "pause" ? 1 : 0);
});

test("rounded milliseconds still select the intended overlapping performance", async t => {
  const w = setup(t, 1, 5, 1);
  w.schedule.anchor.start = new Date(start + 120000).toISOString();
  w.schedule.videos = [179.9996, 3600].map((duration, i) => ({
    ...w.schedule.videos[0], id: i + 1, title: "version " + (i + 1), duration
  }));
  await w.consume();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0].content, /version 2/);
  assert.ok(w.rows()[0].next_at > start);
});

for (const repeat of [0, 1]) for (const lead of [5, 120]) {
  test("14 hours of minute ticks against data.json, repeat=" + repeat + ", lead=" + lead, async t => {
    const { db, ctx, env, api } = worker();
    t.after(() => db.close());
    ctx.now = start;
    const R = await api.loadRadio(env);
    const songs = ctx.ZTMYRadio.songIndex(R.D, { skipOther: true });
    const add = db.prepare("INSERT INTO reminders(user_id,song,lang,lead_min,repeat,next_at,created_at) VALUES (?,?,'en',?,?,?,?)");
    const expected = [], actual = [], end = start + 14 * 60 * minute;
    const jobs = [];
    let users = 0;
    env.REMINDER_QUEUE = { sendBatch: async rows => {
      for (const row of rows) jobs.push(ctx.now + (row.delaySeconds ?? 0) * 1000);
    } };
    api.mock(async (env, user, message, row, at) => actual.push([user, Math.round(at), ctx.now]));
    for (const [song, occurrences] of songs) {
      // Enumerate absolute starts directly from the anchor, independently of nextPlay.
      const loop = R.TOTAL * 1000, plays = [];
      for (const o of occurrences) {
        const base = R.ANCH.ms + (o.v.off + (o.t.start ?? 0) - R.ANCH.off) * 1000;
        const first = Math.ceil((start + lead * minute - base) / loop);
        for (let n = first; base + n * loop < end + lead * minute; n++) plays.push(Math.round(base + n * loop));
      }
      plays.sort((a, b) => a - b);
      assert.ok(plays.length);
      const user = String(++users);
      add.run(user, song, lead, repeat, plays[0] - lead * minute, start);
      for (const at of repeat ? plays : plays.slice(0, 1)) {
        const tick = Math.ceil((at - lead * minute) / 1000) * 1000;
        if (tick < end) expected.push([user, at, tick]);
      }
    }
    for (let tick = start; tick < end; tick += minute) {
      ctx.now = tick;
      await api.queueReminders(env);
      // A timer at second 60 may coincide with a new immediate wakeup.
      jobs.sort((a, b) => a - b);
      while (jobs.length && jobs[0] < tick + minute) {
        ctx.now = jobs.shift();
        assert.equal((await api.sendReminders(env)).length, 0);
      }
    }
    assert.ok(users > 0);
    assert.deepEqual(actual.sort(), expected.sort());
    assert.equal(db.prepare("SELECT count(*) AS n FROM reminders").get().n, repeat ? users : 0);
    t.diagnostic(users + " songs, " + actual.length + " reminders");
  });
}
