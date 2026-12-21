const test = require("node:test");
const assert = require("node:assert/strict");
const { worker } = require("./worker-fixture.cjs");

const stamp = "2026-12-19T00:00:00Z";
const translation = { en: "hello", ja: "sample" };
function setup(t, n, hooks = 0) {
  const w = worker(), { env, db, ctx, api } = w;
  t.after(() => db.close());
  ctx.now = Date.parse(stamp);
  const jobs = [], sent = [], calls = { d1: 0, sql: 0 };
  const limit = size => {
    calls.sql += size;
    assert.ok(++calls.d1 <= 50, "over 50 D1 calls in one invocation");
  };
  const original = env.DB;
  env.DB = {
    batch(stmts) { limit(stmts.length); return original.batch(stmts); },
    prepare(sql) {
      const prepared = original.prepare(sql);
      const bind = (...args) => {
        const stmt = prepared.bind(...args);
        for (const op of ["all", "run", "first"]) {
          const fn = stmt[op];
          stmt[op] = () => { limit(1); return fn(); };
        }
        return stmt;
      };
      return { ...bind(), bind };
    }
  };
  env.REMINDER_QUEUE = { send: async body => { jobs.push(body); } };
  const owner = db.prepare("INSERT INTO owner_messages (id,published_at,author,text,tr,created_at) VALUES (?,?,'owner',?,?,?)");
  for (const id of ["a", "b"]) owner.run(id, stamp, id, null, ctx.now);
  db.exec("INSERT INTO state VALUES ('ownerAvatar','https://test.ggpht.com/avatar')");
  const targets = [];
  for (let i = 1; i <= n; i++) {
    const id = String(i);
    if (i > n - hooks) {
      db.prepare("INSERT INTO webhooks VALUES (?,?,'en','test',?)").run(id, "https://test.invalid/h/" + id, i);
      targets.push("wh:" + id);
    } else {
      db.prepare("INSERT INTO subscriptions (channel_id,lang,created_at) VALUES (?,'en',?)").run(id, i);
      targets.push(id);
    }
  }
  function backlog(id = "a", list = targets) {
    const add = db.prepare("INSERT INTO outbox (msg_id,target,lang,created_at) VALUES (?,?,'en',?)");
    for (const target of list) add.run(id, target, ctx.now + (id === "a" ? 0 : 1));
  }
  ctx.fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    const target = path.startsWith("/h/") ? "wh:" + path.split("/")[2] : path.match(/channels\/(\d+)\//)?.[1];
    assert.ok(target);
    sent.push({ target, method: opts.method, body: JSON.parse(opts.body) });
    const status = w.status?.(target);
    return status ? Response.json({}, { status }) : Response.json({ id: "sent" + sent.length, embeds: JSON.parse(opts.body).embeds });
  };
  const count = table => db.prepare("SELECT COUNT(*) AS n FROM " + table).get().n;
  const dispatch = async (body, attempts = 1) => {
    let actions = 0, retry;
    await api.default.queue({ messages: [{ body, attempts, ack: () => actions++,
      retry(options) { actions++; retry = options.delaySeconds; } }] }, env);
    assert.equal(actions, 1);
    return retry;
  };
  const reset = () => { calls.d1 = calls.sql = 0; };
  return Object.assign(w, { calls, reset, jobs, sent, targets, backlog, dispatch, count });
}

for (const hooks of [0, 10, 20]) test("full outbox batch with " + hooks + " webhooks", async t => {
  const w = setup(t, 20, hooks);
  w.db.prepare("UPDATE owner_messages SET tr = ?").run(JSON.stringify(translation));
  await w.api.queueOutbox(w.env);
  assert.deepEqual(w.jobs, []);
  w.backlog();
  w.reset();
  await w.api.queueOutbox(w.env);
  assert.equal(w.calls.d1, 1);
  assert.deepEqual(w.jobs, [2]);
  assert.equal(w.count("outbox"), 20);
  w.reset();
  await w.dispatch(w.jobs.shift());
  assert.equal(w.calls.d1, 24);
  assert.equal(w.calls.sql, 43 + hooks);   // (v77) one mark per webhook post
  assert.equal(w.count("outbox"), 0);
  assert.equal(w.count("posts"), 0);
  assert.deepEqual(w.sent.map(s => s.target), w.targets);
  assert.ok(w.sent.every(s => s.body.embeds[0].fields[0].value === "||hello||" &&
    s.body.embeds[0].author.icon_url === "https://test.ggpht.com/avatar" && !s.body.allowed_mentions.parse.length));
  t.diagnostic(w.calls.d1 + " D1 calls, " + w.calls.sql + " SQL statements");
});

test("only pending translations retain mappings for later channel and webhook edits", async t => {
  const w = setup(t, 20, 10);
  w.backlog();
  await w.dispatch(2);
  assert.equal(w.calls.d1, 24);
  assert.equal(w.count("posts"), 20);
  w.reset();
  // (v77) The mappings become queued edits that one wakeup sends as PATCHes of the same messages.
  assert.equal(await w.api.saveTranslation(w.env, "a", { en: "updated" }), true);
  assert.equal(w.count("posts"), 0);
  await w.api.queueOutbox(w.env);
  w.reset();
  await w.dispatch(w.jobs.shift());
  assert.equal(w.calls.d1, 24);
  assert.equal(w.sent.filter(s => s.method === "PATCH").length, 20);
  assert.equal(w.count("outbox"), 0);
  w.db.exec("UPDATE owner_messages SET tr = '{}' WHERE id = 'b'");
  w.backlog("b");
  await w.dispatch(2);
  // A message delivered with its translation leaves no mapping.
  assert.equal(w.count("posts"), 0);
  assert.equal(w.sent.length, 60);
});

test("slow posts yield before claiming another row and flush the last mapping", async t => {
  const w = setup(t, 4, 2);
  w.backlog();
  w.status = () => { w.ctx.now += 9000; };
  assert.equal(await w.dispatch(2), 0);
  assert.equal(w.count("posts"), 2);
  assert.equal(w.count("outbox"), 2);
  assert.equal(await w.dispatch(2, 2), undefined);
  assert.equal(w.count("outbox"), 0);
  assert.equal(w.count("posts"), 4);
  assert.deepEqual(w.sent.map(s => s.target), w.targets);
});

for (const latency of [21000, 25000]) test("claim latency consumes the batch budget: " + latency, async t => {
  const w = setup(t, 2);
  w.backlog();
  const batch = w.env.DB.batch, timers = [];
  w.env.DB.batch = stmts => { w.ctx.now += latency; return batch(stmts); };
  w.ctx.AbortSignal = { timeout(ms) { timers.push(ms); return AbortSignal.timeout(ms); } };
  assert.equal(await w.dispatch(2), 0);
  assert.deepEqual(timers, latency === 25000 ? [] : [4000]);
  assert.equal(w.sent.length, timers.length);
  assert.equal(w.count("outbox"), 2 - timers.length);
  assert.equal(w.count("posts"), timers.length);
  w.env.DB.batch = batch;
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.target).sort(), w.targets);
});

test("orphaned outbox rows do not trigger empty wakeups", async t => {
  const w = setup(t, 1);
  w.backlog("missing");
  await w.api.queueOutbox(w.env);
  assert.deepEqual(w.jobs, []);
  w.backlog();
  await w.api.queueOutbox(w.env);
  assert.deepEqual(w.jobs, [2]);
  await w.dispatch(2);
  assert.equal(w.sent.length, 1);
  assert.equal(w.count("outbox"), 1);
});

test("broadcast queues every destination in one call, oldest first", async t => {
  const w = setup(t, 85, 70);
  await w.api.broadcast(w.env, "a");
  assert.equal(w.calls.d1, 1);
  assert.equal(w.sent.length, 0);
  assert.equal(w.count("outbox"), 85);
  await w.api.broadcast(w.env, "a");
  assert.deepEqual(w.jobs, [2]);
  w.reset();
  await w.dispatch(w.jobs.shift());
  assert.deepEqual(w.sent.map(s => s.target), w.targets.slice(0, 20));
  assert.equal(w.count("outbox"), 65);
  w.backlog("b", ["1"]);
  for (const left of [46, 26, 6, 0]) {
    w.reset();
    await w.api.drainOutbox(w.env);
    assert.ok(w.calls.d1 <= 24);
    assert.equal(w.count("outbox"), left);
  }
  assert.equal(w.sent.at(-1).body.embeds[0].description, "b");
  assert.equal(w.count("posts"), 86);
});

test("no destinations need no signal, failed immediate wakeup is recovered by Cron", async t => {
  const w = setup(t, 0);
  await w.api.broadcast(w.env, "a");
  assert.deepEqual(w.jobs, []);
  w.db.exec("INSERT INTO subscriptions (channel_id,lang,created_at) VALUES ('1','en',1)");
  const send = w.env.REMINDER_QUEUE.send;
  w.env.REMINDER_QUEUE.send = async () => { throw Error("offline"); };
  await assert.rejects(w.api.broadcast(w.env, "b"), /offline/);
  assert.equal(w.count("outbox"), 1);
  w.env.REMINDER_QUEUE.send = send;
  await w.api.queueOutbox(w.env);
  await w.dispatch(w.jobs.shift());
  assert.equal(w.sent.length, 1);
});

test("a stale webhook 404 cannot remove the replacement URL", async t => {
  const w = setup(t, 1, 1);
  w.backlog();
  w.backlog("b");
  const urls = [];
  w.ctx.fetch = async url => {
    urls.push(url);
    if (urls.length > 1) return Response.json({ id: "new" });
    w.db.exec("UPDATE webhooks SET url='https://test.invalid/new' WHERE id='1'");
    return Response.json({}, { status: 404 });
  };
  await w.dispatch(2);
  assert.deepEqual(urls, ["https://test.invalid/h/1?wait=true", "https://test.invalid/new?wait=true"]);
  assert.equal(w.count("posts"), 1);
});

test("each channel and webhook POST gets a fresh 10 s timeout and the next post proceeds", async t => {
  const w = setup(t, 4, 2);
  w.backlog();
  const timers = [], requests = [];
  w.ctx.console = { error() {} };
  w.ctx.AbortSignal = { timeout(ms) {
    const controller = new AbortController();
    timers.push({ ms, controller });
    return controller.signal;
  } };
  w.ctx.fetch = async (url, { signal }) => {
    requests.push(signal);
    if (requests.length % 2 === 0) return Response.json({ id: "ok" });
    timers.at(-1).controller.abort();
    signal.throwIfAborted();
    return Response.json({ id: "unexpected" });
  };
  await w.dispatch(2);
  assert.deepEqual(timers.map(x => x.ms), [10000, 10000, 10000, 10000]);
  assert.equal(requests.length, 4);
  requests.forEach((signal, i) => assert.equal(signal, timers[i].controller.signal));
  assert.equal(w.count("posts"), 2);
  assert.equal(w.count("subscriptions") + w.count("webhooks"), 4);
});

test("concurrent consumers cannot send the same queued post twice", async t => {
  const w = setup(t, 20, 10);
  w.backlog();
  await Promise.all([w.dispatch(2), w.dispatch(2)]);
  assert.equal(w.sent.length, 20);
  assert.equal(new Set(w.sent.map(s => s.target)).size, 20);
  assert.equal(w.count("posts"), 20);
});

test("unsubscribe or remove a webhook during a batch skips the remaining delivery", async t => {
  const w = setup(t, 4, 2);
  w.backlog();
  w.status = target => {
    if (target === "1") w.db.exec("DELETE FROM subscriptions WHERE channel_id='2'; DELETE FROM webhooks WHERE id='4'");
  };
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.target), ["1", "wh:3"]);
  assert.equal(w.count("outbox"), 0);
  assert.equal(w.count("posts"), 2);
});

test("gone destinations are dropped before the next message, a transient error does not remove a subscription", async t => {
  const w = setup(t, 6, 3);
  w.backlog();
  w.backlog("b");
  w.ctx.console = { error() {} };
  w.status = target => ({ "1": 403, "2": 404, "3": 503, "wh:4": 401, "wh:5": 404 })[target];
  await w.dispatch(2);
  assert.equal(w.count("subscriptions"), 1);
  assert.equal(w.count("webhooks"), 1);
  assert.deepEqual(w.sent.slice(6).map(s => s.target), ["3", "wh:6"]);
  assert.equal(w.count("posts"), 2);
});

for (const hooks of [0, 2]) test("translation committed during POST edits just that delivery on the next wakeup, hooks=" + hooks, async t => {
  const w = setup(t, 2, hooks);
  w.backlog();
  const send = w.ctx.fetch;
  let raced = false;
  w.ctx.fetch = async (url, opts) => {
    const response = await send(url, opts);
    if (!raced) {
      raced = true;
      await w.api.saveTranslation(w.env, "a", translation);
    }
    return response;
  };
  assert.equal(await w.dispatch(2), 0);
  assert.equal(await w.dispatch(2, 2), undefined);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "POST", "PATCH"]);
  assert.deepEqual(w.sent.map(s => s.target), [...w.targets, w.targets[0]]);
  assert.ok(w.sent.slice(1).every(s => s.body.embeds[0].fields[0].value === "||hello||"));
  assert.equal(w.count("posts"), 0);
});

test("a translation on the last POST is caught during final flush", async t => {
  const w = setup(t, 1, 1);
  w.backlog();
  w.status = () => { w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation)); };
  assert.equal(await w.dispatch(2), 0);
  assert.equal(await w.dispatch(2, 2), undefined);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "PATCH"]);
  assert.equal(w.count("posts"), 0);
});

test("repeated translation races add no request to their own drain and resume without another Cron", async t => {
  const w = setup(t, 1);
  for (let i = 0; i < 6; i++) {
    w.db.prepare("INSERT INTO owner_messages (id,published_at,author,text,created_at) VALUES (?,?,'owner',?,?)")
      .run(String(i), stamp, String(i), w.ctx.now);
    w.backlog(String(i));
  }
  w.status = () => {
    const last = w.sent.at(-1);
    if (last.method === "POST") w.db.prepare("UPDATE owner_messages SET tr=? WHERE id=?")
      .run(JSON.stringify(translation), last.body.embeds[0].description);
  };
  assert.equal(await w.dispatch(2), 0);
  assert.equal(w.sent.length, 6);
  assert.equal(w.count("outbox"), 6);
  assert.equal(await w.dispatch(2, 2), undefined);
  assert.equal(w.sent.length, 12);
  assert.equal(w.count("outbox"), 0);
});

test("an abandoned lease expires and a stale release cannot unlock a successor", async t => {
  const w = setup(t, 1);
  w.backlog();
  const set = w.db.prepare("INSERT OR REPLACE INTO state VALUES ('outboxLease',?)");
  set.run((w.ctx.now + 45000) + ":abandoned");
  await w.api.queueOutbox(w.env);
  assert.deepEqual(w.jobs, []);
  await w.dispatch(2);
  assert.equal(w.sent.length, 0);
  w.ctx.now += 45000;
  await w.api.queueOutbox(w.env);
  assert.deepEqual(w.jobs, [2]);
  const successor = (w.ctx.now + 90000) + ":new";
  const batch = w.env.DB.batch;
  w.env.DB.batch = stmts => {
    w.ctx.now += 46000;
    set.run(successor);
    return batch(stmts);
  };
  // (v77) The successor holds the lease and continues, so this wakeup is acknowledged instead of retried.
  assert.equal(await w.dispatch(2), undefined);
  assert.equal(w.db.prepare("SELECT v FROM state WHERE k='outboxLease'").get().v, successor);
  assert.equal(w.count("outbox"), 1);
  assert.equal(w.sent.length, 0);
  w.env.DB.batch = batch;
  w.ctx.now += 45000;
  await w.dispatch(2);
  assert.equal(w.sent.length, 1);
});

test("a failed lease release after budget exhaustion leaves untouched work recoverable", async t => {
  const w = setup(t, 1);
  w.backlog();
  const batch = w.env.DB.batch, prepare = w.env.DB.prepare;
  w.env.DB.batch = stmts => { w.ctx.now += 25000; return batch(stmts); };
  w.env.DB.prepare = sql => {
    if (sql.includes("UPDATE state SET v='0'")) throw Error("release failed");
    return prepare(sql);
  };
  await assert.rejects(w.dispatch(2), /release failed/);
  assert.equal(w.count("outbox"), 1);
  assert.equal(w.sent.length, 0);
  w.env.DB.batch = batch;
  w.env.DB.prepare = prepare;
  w.ctx.now += 20000;
  await w.dispatch(2);
  assert.equal(w.sent.length, 1);
});

test("the final Queue attempt leaves remaining work for Cron", async t => {
  const w = setup(t, 3);
  w.backlog();
  w.status = () => { w.ctx.now += 9000; };
  assert.equal(await w.dispatch(2, 4), undefined);
  assert.equal(w.count("outbox"), 1);
  await w.api.queueOutbox(w.env);
  await w.dispatch(w.jobs.shift());
  assert.deepEqual(w.sent.map(s => s.target), w.targets);
});

test("a failed wakeup or destination lookup keeps the backlog", async t => {
  const w = setup(t, 1);
  w.backlog();
  w.env.REMINDER_QUEUE.send = async () => { throw Error("offline"); };
  await assert.rejects(w.api.queueOutbox(w.env), /offline/);
  assert.equal(w.count("outbox"), 1);
  const batch = w.env.DB.batch;
  w.env.DB.batch = stmts => {
    stmts.at(-1).execute = () => { throw Error("lookup failed"); };
    return batch(stmts);
  };
  await assert.rejects(w.dispatch(2), /lookup failed/);
  assert.equal(w.count("outbox"), 1);
  assert.equal(w.sent.length, 0);
});

for (const reminders of [0, 45]) test("hourly Cron with two owner messages, backlog and " + reminders + " reminders", async t => {
  const w = setup(t, 45, 30);
  w.backlog("a", w.targets.slice(0, 20));
  const add = w.db.prepare("INSERT INTO reminders(user_id,song,lang,lead_min,repeat,next_at,created_at) VALUES (?,'sample','en',1,0,?,?)");
  for (let i = 0; i < reminders; i++) add.run(String(i), w.ctx.now, w.ctx.now);
  const timers = [];
  w.env.REMINDER_QUEUE.sendBatch = async jobs => timers.push(...jobs);
  w.db.exec("INSERT INTO state VALUES ('liveChatId','test'),('dmChannel','owner')");
  w.db.exec(`INSERT INTO owner_messages (id,published_at,author,text,created_at)
    VALUES ('old','2020-01-01T00:00:00Z','owner','test',1);
    INSERT INTO outbox (msg_id,target,lang,created_at) VALUES ('old','expired','en',1);
    INSERT INTO posts VALUES ('old','expired','old','en',1);
    INSERT INTO state VALUES ('chg:expired','1'),('yt:2020-01-01','1');
    INSERT INTO sync_reports (at,visitor,video_id,offset_s) VALUES (1,'sample',1,1)`);
  w.env.CHAT_STREAM = "off";
  const send = w.ctx.fetch, errors = [];
  w.ctx.console = { log() {}, error: (...args) => errors.push(args[0]) };
  w.ctx.fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/data.json")) return Response.json(require("./worker-fixture.cjs").data);
    if (path.endsWith("/videos")) return Response.json({ items: [] });
    if (path.endsWith("/channels/owner/messages")) return Response.json({ id: "dm" });
    if (path.endsWith("/liveChat/messages")) return Response.json({
      nextPageToken: "next",
      items: ["new", "new2"].map(id => ({ id, authorDetails: { isChatOwner: true, displayName: "owner", profileImageUrl: "https://test.ggpht.com/avatar" },
        snippet: { displayMessage: "!", publishedAt: stamp } }))
    });
    return send(url, opts);
  };
  let done;
  await w.api.default.scheduled({ scheduledTime: w.ctx.now }, w.env, { waitUntil(p) { done = p; } });
  await done;
  t.diagnostic("Cron D1 calls: " + w.calls.d1);
  assert.deepEqual(errors, []);
  assert.ok(w.calls.d1 <= 30);
  assert.equal(timers.length, Math.ceil(reminders / 6));
  assert.ok(timers.every(timer => timer.body === 1));
  assert.equal(w.count("owner_messages"), 4);
  assert.equal(w.count("sync_reports"), 0);
  assert.equal(w.count("posts"), 0);
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM state WHERE k IN ('chg:expired','yt:2020-01-01')").get().n, 0);
  assert.deepEqual(w.jobs, [2, 2, 2]);
  assert.equal(w.sent.length, 0);
  assert.equal(w.count("outbox"), 110);
  for (const left of [90, 70, 50, 30, 10, 0]) {
    w.reset();
    if (!w.jobs.length) await w.api.queueOutbox(w.env);
    w.reset();
    await w.dispatch(w.jobs.shift());
    assert.ok(w.calls.d1 <= 24);
    assert.equal(w.count("outbox"), left);
  }
  assert.equal(w.sent.length, 110);
  assert.equal(w.count("posts"), 20);
});

// ---- (v77) A: a delayed settlement or a lost lease must not send the same row twice ----
// The old processor already posted the row; its settlement reaches D1 only after its lease expired and a successor took over.
function delaySettlement(w, successor) {
  const batch = w.env.DB.batch;
  let fired = false;
  w.env.DB.batch = async stmts => {
    if (w.sent.length !== 1 || fired) return batch(stmts);
    fired = true;
    w.ctx.now += 46000;
    w.env.DB.batch = batch;
    return successor(() => batch(stmts));
  };
}

test("a settlement delayed past the lease cannot create a second channel message", async t => {
  const w = setup(t, 1);
  w.backlog();
  // Discord returns the earlier message for a repeated nonce from the same author instead of creating another.
  const created = new Map();
  w.ctx.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    w.sent.push({ method: opts.method, body });
    if (body.nonce && body.enforce_nonce && created.has(body.nonce)) return Response.json({ id: created.get(body.nonce) });
    const id = "m" + w.sent.length;
    if (body.nonce) created.set(body.nonce, id);
    return Response.json({ id });
  };
  delaySettlement(w, async settle => {
    await w.api.drainOutbox(w.env);
    return settle();
  });
  await w.api.drainOutbox(w.env);
  assert.equal(w.sent.length, 2);
  assert.equal(new Set(w.sent.map(s => s.body.nonce)).size, 1);
  assert.equal(created.size, 1);
  assert.equal(w.count("outbox"), 0);
});

test("channel nonces are stable per message and destination, webhooks send none", async t => {
  const run = async () => {
    const w = setup(t, 4, 2);
    w.backlog();
    w.backlog("b");
    await w.dispatch(2);
    return w.sent;
  };
  const sent = await run(), again = await run();
  const channels = sent.filter(s => !s.target.startsWith("wh:")), hooks = sent.filter(s => s.target.startsWith("wh:"));
  assert.equal(channels.length, 4);
  assert.equal(new Set(channels.map(s => s.body.nonce)).size, 4);
  assert.ok(channels.every(s => s.body.enforce_nonce === true && /^[0-9a-z]{1,25}$/.test(s.body.nonce)));
  assert.deepEqual(again.map(s => s.body.nonce), sent.map(s => s.body.nonce));
  assert.ok(hooks.length === 4 && hooks.every(s => !("nonce" in s.body) && !("enforce_nonce" in s.body)));
});

test("a late settlement that lands before the successor's lookup stops a second webhook post", async t => {
  const w = setup(t, 1, 1);
  w.backlog();
  delaySettlement(w, async settle => {
    // The old settlement lands right after the successor has claimed its rows, before it looks the row up.
    const prepare = w.env.DB.prepare;
    let settled;
    w.env.DB.prepare = sql => {
      const p = prepare(sql);
      if (!/ORDER BY o\.rowid/.test(sql)) return p;
      return { bind(...args) {
        const s = p.bind(...args), all = s.all;
        s.all = () => { const rows = all(); settled = settle(); return rows; };
        return s;
      } };
    };
    await w.api.drainOutbox(w.env);
    w.env.DB.prepare = prepare;
    return settled;
  });
  await w.api.drainOutbox(w.env);
  assert.deepEqual(w.sent.map(s => s.method), ["POST"]);
  assert.equal(w.count("outbox"), 0);
});

test("a drain that lost its lease stops before posting and leaves the rest to the new holder", async t => {
  const w = setup(t, 3, 1);
  w.backlog();
  const batch = w.env.DB.batch, other = (w.ctx.now + 45000) + ":other";
  let n = 0;
  // Another consumer holds the lease before this one's second lookup, e.g. through clock skew between machines.
  w.env.DB.batch = stmts => {
    if (++n === 2) w.db.prepare("UPDATE state SET v=? WHERE k='outboxLease'").run(other);
    return batch(stmts);
  };
  assert.equal(await w.dispatch(2), undefined);
  assert.deepEqual(w.sent.map(s => s.target), ["1"]);
  assert.equal(w.count("outbox"), 2);
  assert.equal(w.db.prepare("SELECT v FROM state WHERE k='outboxLease'").get().v, other);
  w.env.DB.batch = batch;
  w.db.exec("UPDATE state SET v='0' WHERE k='outboxLease'");
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.target), w.targets);
  assert.equal(w.count("outbox"), 0);
});

// ---- (v77) B1: a translation that arrives while the last POST is in flight is not lost for lack of time ----
for (const hooks of [0, 1]) for (const late of [0, 1, 2000]) test("a translation at the end of a long POST is added by the next wakeup with a full timeout: hooks=" + hooks + ", late=" + late, async t => {
  const w = setup(t, 1, hooks);
  w.backlog();
  const timers = [], batch = w.env.DB.batch;
  w.ctx.AbortSignal = { timeout(ms) { timers.push(ms); return new AbortController().signal; } };
  let n = 0, once = false;
  // The lookup leaves 9 s; the POST then uses all it was given (plus `late` ms) and the translation lands meanwhile.
  w.env.DB.batch = stmts => { if (++n === 1) w.ctx.now += 16000; return batch(stmts); };
  w.status = () => {
    if (once) return;
    once = true;
    w.ctx.now += timers.at(-1) + late;
    w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation));
  };
  assert.equal(await w.dispatch(2), 0);
  assert.equal(await w.dispatch(2, 2), undefined);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "PATCH"]);
  assert.deepEqual(timers, [9000, 10000]);
  assert.equal(w.count("outbox"), 0);
  assert.equal(w.count("posts"), 0);
});

// ---- (v77) Review ab P2-1: a POST is never shortened into a lost delivery ----
// A POST is accepted only when its timeout covers `needs` ms, and acceptance takes `needs` ms of the budget.
function slowPosts(w, needs) {
  const timers = [], accepted = [];
  w.ctx.console = { error() {} };
  w.ctx.AbortSignal = { timeout(ms) { timers.push(ms); return new AbortController().signal; } };
  w.ctx.fetch = async (url, opts) => {
    const ms = timers.at(-1);
    if (opts.method === "POST" && ms < needs) { w.ctx.now += ms; throw new Error("aborted"); }
    w.ctx.now += needs;
    if (opts.method === "POST") accepted.push(url);
    return Response.json({ id: "m" + accepted.length, embeds: JSON.parse(opts.body).embeds });
  };
  return { timers, accepted };
}
for (const [needs, translated, ok, left] of [[7400, false, 3, 1], [7400, true, 3, 1], [9000, false, 2, 2], [9000, true, 2, 2]])
  test(`slow ${needs} ms POSTs, translated=${translated}: ${ok} delivered, ${left} kept, none lost`, async t => {
    const w = setup(t, 4);
    if (translated) w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation));
    w.backlog();
    const s = slowPosts(w, needs);
    assert.equal(await w.dispatch(2), 0);
    assert.equal(s.accepted.length, ok);
    assert.equal(w.count("outbox"), left);
    assert.ok(s.timers.filter((ms, i) => i < ok).every(ms => ms === 10000));
  });
for (const left of [4999, 5000, 12999, 13000]) for (const translated of [false, true])
  test(`a lookup leaving ${left} ms still gives the POST all of it, translated=${translated}`, async t => {
    const w = setup(t, 1);
    if (translated) w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation));
    w.backlog();
    const batch = w.env.DB.batch;
    let n = 0;
    w.env.DB.batch = stmts => { if (++n === 1) w.ctx.now += 25000 - left; return batch(stmts); };
    const s = slowPosts(w, 2550);
    await w.dispatch(2);
    assert.equal(s.timers[0], Math.min(10000, left));
    assert.equal(s.accepted.length, 1);
    assert.equal(w.count("outbox"), 0);
  });

// ---- (v77) Review ab P2-2: only a confirmed delivery may settle without the lease ----
// The first drain's POST returns `status`; its settlement reaches D1 after the lease expired and a successor that
// then crashed took it over. After that lease expires too, Cron must still find a failed row.
// (v77) 400: a failure the holder gives up on; the stale drain still may not settle it for the current holder.
for (const [status, posts, kept] of [[503, 2, 1], [400, 2, 1], [200, 1, 0]]) test("a stale settlement after a " + status + " POST, successor crashed", async t => {
  const w = setup(t, 1);
  w.backlog();
  w.ctx.console = { error() {} };
  w.status = () => (status !== 200 && w.sent.length === 1 ? status : undefined);
  const batch = w.env.DB.batch;
  let fired = false;
  w.env.DB.batch = stmts => {
    if (w.sent.length === 1 && !fired) {
      fired = true;
      w.ctx.now += 46000;
      w.db.prepare("UPDATE state SET v=? WHERE k='outboxLease'").run((w.ctx.now + 45000) + ":crashed");
    }
    return batch(stmts);
  };
  await w.dispatch(2);
  w.env.DB.batch = batch;
  assert.equal(w.count("outbox"), kept);
  w.ctx.now += 45001;
  await w.api.queueOutbox(w.env);
  assert.deepEqual(w.jobs, kept ? [2] : []);
  while (w.jobs.length) await w.dispatch(w.jobs.shift());
  assert.equal(w.sent.length, posts);
  assert.equal(w.count("outbox"), 0);
});

// (v77) r2: a webhook post was marked by the first drain, so the successor gives it up instead of risking a second one.
for (const hooks of [0, 1]) test("a stale failed settlement that lands before the successor's lookup does not decide for it, hooks=" + hooks, async t => {
  const w = setup(t, 1, hooks);
  w.backlog();
  w.ctx.console = { error() {} };
  w.status = () => (w.sent.length === 1 ? 503 : undefined);
  delaySettlement(w, async settle => {
    const prepare = w.env.DB.prepare;
    let settled;
    w.env.DB.prepare = sql => {
      const p = prepare(sql);
      if (!/ORDER BY o\.rowid/.test(sql)) return p;
      return { bind(...args) {
        const s = p.bind(...args), all = s.all;
        s.all = () => { const rows = all(); settled = settle(); return rows; };
        return s;
      } };
    };
    await w.api.drainOutbox(w.env);
    w.env.DB.prepare = prepare;
    return settled;
  });
  await w.api.drainOutbox(w.env);
  assert.deepEqual(w.sent.map(s => s.method), hooks ? ["POST"] : ["POST", "POST"]);
  assert.equal(w.count("outbox"), 0);
});

// ================================================================================================
// (v77) Batch 2. D: limited retry for 429, 5xx and unknown results; B2: translation edits that failed are kept.
// ================================================================================================
// A small Discord: messages by id, nonce deduplication for channel posts, edits change the stored message.
// w.fail(call) may return { status, body } for an error reply, "timeout" (the request never reached Discord) or
// "lost" (Discord created the message but its reply never arrived). GET /users/@me (the probe) gets w.me, or 200.
function discordSim(w) {
  const messages = new Map(), nonces = new Map();
  w.ctx.console = { error() {}, log() {} };
  w.probes = [];
  w.ctx.fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    if (opts.method === "GET") {
      assert.match(path, /\/users\/@me$/);
      assert.equal(opts.body, undefined);
      w.probes.push(w.ctx.now);
      return Response.json(w.me?.body || {}, { status: w.me?.status || 200 });
    }
    const body = JSON.parse(opts.body);
    const hook = path.match(/^\/h\/(\d+)(?:\/t\w+)?(?:\/messages\/(\w+))?$/);
    const chan = path.match(/channels\/(\d+)\/messages(?:\/(\w+))?$/);
    const m = hook || chan;
    assert.ok(m, path);
    const target = (hook ? "wh:" : "") + m[1], call = { target, method: opts.method, id: m[2], body, url };
    w.sent.push(call);
    const outcome = w.fail?.(call);
    if (outcome === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    if (outcome && outcome !== "lost") return Response.json(outcome.body || {}, { status: outcome.status });
    let msg;
    if (opts.method === "PATCH") {
      msg = messages.get(call.id);
      if (!msg || msg.target !== target) return Response.json({ code: 10008 }, { status: 404 });
      msg.embeds = body.embeds;
    } else if (body.enforce_nonce && nonces.has(body.nonce)) msg = messages.get(nonces.get(body.nonce));
    else {
      msg = { id: "m" + (messages.size + 1), target, embeds: body.embeds };
      messages.set(msg.id, msg);
      if (body.nonce) nonces.set(body.nonce, msg.id);
    }
    if (outcome === "lost") throw new TypeError("Network connection lost.");
    return Response.json({ id: msg.id, embeds: msg.embeds });
  };
  const translated = msg => !!msg?.embeds?.[0]?.fields?.length;
  const perTarget = () => {
    const n = {};
    for (const msg of messages.values()) n[msg.target] = (n[msg.target] || 0) + 1;
    return n;
  };
  return { messages, translated, perTarget };
}
// One Cron minute: wake the drain if there is work, then run the wakeups it causes.
async function cron(w, ms) {
  w.ctx.now += ms;
  w.reset();
  await w.api.queueOutbox(w.env);
  for (let i = 0; w.jobs.length; i++) {
    assert.ok(i < 20, "the queue keeps spinning");
    const job = w.jobs.shift();
    w.reset();
    if (await w.dispatch(job) === 0) w.jobs.push(job);
  }
}
const outboxRow = (w, target) => w.db.prepare("SELECT tries, next_at, discord_msg FROM outbox WHERE target=?").get(target);
const start = Date.parse(stamp);

// ---- D: 429 ----
test("a 429 waits for retry_after without using a try, and the other rows go on", async t => {
  const w = setup(t, 3), d = discordSim(w);
  w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation));
  w.backlog();
  let limited = 0;
  w.fail = c => c.target === "1" && !limited++ ? { status: 429, body: { retry_after: 30.5, global: false } } : undefined;
  assert.equal(await w.dispatch(2), undefined);
  assert.equal(d.messages.size, 2);
  assert.deepEqual({ ...outboxRow(w, "1") }, { tries: 0, next_at: start + 30500, discord_msg: null });
  await cron(w, 30000);
  assert.equal(w.sent.length, 3);
  await cron(w, 1000);
  assert.deepEqual(d.perTarget(), { 1: 1, 2: 1, 3: 1 });
  assert.equal(w.count("outbox"), 0);
});

test("a global 429 pauses every delivery until retry_after has passed", async t => {
  const w = setup(t, 3, 1), d = discordSim(w);
  w.backlog();
  let limited = 0;
  w.fail = () => !limited++ ? { status: 429, body: { retry_after: 5, global: true } } : undefined;
  await w.dispatch(2);
  assert.equal(w.sent.length, 1);
  assert.equal(w.count("outbox"), 3);
  // A wakeup from a new broadcast during the pause does not take the lease or post.
  await w.dispatch(2);
  assert.equal(w.sent.length, 1);
  assert.equal(w.db.prepare("SELECT v FROM state WHERE k='outboxLease'").get().v, "0");
  await cron(w, 4999);
  assert.equal(w.sent.length, 1);
  await cron(w, 1);
  assert.deepEqual(d.perTarget(), { 1: 1, 2: 1, "wh:3": 1 });
  assert.equal(w.count("outbox"), 0);
});

// ---- D: unknown results (5xx, timeout, lost reply) ----
for (const outcome of [503, 500, "timeout", "lost"]) test("a channel post with an unknown result (" + outcome + ") is retried with its nonce and lands once", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.backlog();
  let n = 0;
  w.fail = () => n++ ? undefined : typeof outcome === "number" ? { status: outcome } : outcome;
  await w.dispatch(2);
  assert.deepEqual({ ...outboxRow(w, "1") }, { tries: 1, next_at: start + 30000, discord_msg: null });
  await cron(w, 29999);
  assert.equal(w.sent.length, 1);
  await cron(w, 1);
  assert.equal(w.sent.length, 2);
  assert.equal(new Set(w.sent.map(s => s.body.nonce)).size, 1);
  assert.equal(d.messages.size, 1);
  assert.equal(w.count("outbox"), 0);
});

test("a channel that keeps failing gets three tries within the nonce window, then is given up", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.backlog();
  w.fail = () => ({ status: 503 });
  await w.dispatch(2);
  await cron(w, 30000);
  assert.deepEqual({ ...outboxRow(w, "1") }, { tries: 2, next_at: start + 60000, discord_msg: null });
  await cron(w, 30000);
  assert.equal(w.sent.length, 3);
  assert.equal(w.count("outbox"), 0);
  await cron(w, 600000);
  assert.equal(w.sent.length, 3);
  assert.equal(d.messages.size, 0);
  assert.equal(w.count("subscriptions"), 1);
});

for (const [outcome, posts, messages] of [[503, 2, 1], [502, 2, 1], ["timeout", 1, 0], ["lost", 1, 1]])
  test("a webhook retries a " + outcome + " but never an unanswered post", async t => {
    const w = setup(t, 1, 1), d = discordSim(w);
    w.backlog();
    let n = 0;
    w.fail = () => n++ ? undefined : typeof outcome === "number" ? { status: outcome } : outcome;
    await w.dispatch(2);
    await cron(w, 30000);
    await cron(w, 600000);
    assert.equal(w.sent.length, posts);
    assert.equal(d.messages.size, messages);
    assert.equal(w.count("outbox"), 0);
    assert.equal(w.count("webhooks"), 1);
  });

test("a rejected request (400) is dropped at once and keeps the destination", async t => {
  const w = setup(t, 2, 1);
  discordSim(w);
  w.backlog();
  w.fail = () => ({ status: 400, body: { code: 50035 } });
  await w.dispatch(2);
  await cron(w, 600000);
  assert.equal(w.sent.length, 2);
  assert.equal(w.count("outbox"), 0);
  assert.equal(w.count("subscriptions") + w.count("webhooks"), 2);
});

test("one failing destination does not hold up the others", async t => {
  const w = setup(t, 4, 1), d = discordSim(w);
  w.backlog();
  w.fail = c => c.target === "2" ? { status: 503 } : undefined;
  await w.dispatch(2);
  assert.deepEqual(d.perTarget(), { 1: 1, 3: 1, "wh:4": 1 });
  assert.equal(outboxRow(w, "2").tries, 1);
});

test("while Discord is down, a paused drain only probes and the messages wait", async t => {
  const w = setup(t, 20), d = discordSim(w);
  w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation));
  w.backlog();
  let down = true, outage = 0;
  w.me = { status: 503 };
  w.fail = () => down ? (outage++, { status: 503 }) : undefined;
  await w.dispatch(2);
  assert.equal(outage, 2);
  await cron(w, 59999);
  assert.equal(outage, 2);
  for (let minute = 1; minute <= 45; minute++) {
    if (minute === 30) { down = false; w.me = undefined; }
    await cron(w, minute === 1 ? 1 : 60000);
  }
  t.diagnostic(`outage attempts ${outage}, delivered ${d.messages.size}`);
  assert.equal(outage, 2);
  assert.equal(d.messages.size, 18);
  assert.ok(Object.values(d.perTarget()).every(n => n === 1));
  assert.equal(w.count("outbox"), 0);
});

test("rows waiting to retry do not wake the queue, and Cron wakes it once they are due", async t => {
  const w = setup(t, 2);
  discordSim(w);
  w.backlog();
  w.fail = () => ({ status: 429, body: { retry_after: 120 } });
  assert.equal(await w.dispatch(2), undefined);
  for (let i = 0; i < 2; i++) {
    await cron(w, 59000);
    assert.equal(w.calls.d1, 1);
    assert.equal(w.sent.length, 2);
  }
  w.fail = undefined;
  await cron(w, 2000);
  assert.equal(w.count("outbox"), 0);
});

test("a deferred row is dropped after unsubscribe or webhook removal and follows a webhook's new URL", async t => {
  const w = setup(t, 3, 2), d = discordSim(w);
  w.backlog();
  w.fail = () => ({ status: 429, body: { retry_after: 30 } });
  await w.dispatch(2);
  assert.equal(w.count("outbox"), 3);
  w.db.exec("DELETE FROM subscriptions WHERE channel_id='1'; DELETE FROM webhooks WHERE id='2'");
  w.db.exec("UPDATE webhooks SET url='https://test.invalid/h/3/t2' WHERE id='3'");
  w.fail = undefined;
  await cron(w, 30000);
  assert.deepEqual(w.sent.slice(3).map(s => s.url), ["https://test.invalid/h/3/t2?wait=true"]);
  assert.deepEqual(d.perTarget(), { "wh:3": 1 });
  assert.equal(w.count("outbox"), 0);
});

test("a stale drain's retry decision cannot overwrite the new holder's", async t => {
  const w = setup(t, 1);
  discordSim(w);
  w.backlog();
  w.fail = () => w.sent.length === 1 ? { status: 503 } : { status: 429, body: { retry_after: 100 } };
  delaySettlement(w, async settle => {
    await w.api.drainOutbox(w.env);
    return settle();
  });
  await w.api.drainOutbox(w.env);
  assert.equal(w.sent.length, 2);
  assert.deepEqual({ ...outboxRow(w, "1") }, { tries: 0, next_at: start + 46000 + 100000, discord_msg: null });
});

// ---- B2: translation edits that failed ----
for (const hooks of [0, 1]) test("an edit that fails for a translation landing during its POST is kept and later applied to the same message, hooks=" + hooks, async t => {
  const w = setup(t, 1, hooks), d = discordSim(w);
  w.backlog();
  let patches = 0;
  w.fail = c => {
    if (c.method === "POST") w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation));
    else if (!patches++) return { status: 503 };
  };
  assert.equal(await w.dispatch(2), 0);
  await w.dispatch(2, 2);
  assert.equal(d.messages.size, 1);
  assert.deepEqual({ ...outboxRow(w, w.targets[0]) }, { tries: 1, next_at: start + 60000, discord_msg: "m1" });
  await cron(w, 59999);
  assert.equal(w.sent.length, 2);
  await cron(w, 1);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "PATCH", "PATCH"]);
  assert.ok(w.sent.slice(1).every(s => s.id === "m1"));
  assert.equal(d.messages.size, 1);
  assert.ok(d.translated(d.messages.get("m1")));
  assert.equal(w.count("outbox"), 0);
  assert.equal(w.count("posts"), 0);
});

test("a late translation queues edits for the posted messages instead of sending them from Cron", async t => {
  const w = setup(t, 20, 10), d = discordSim(w);
  w.backlog();
  await w.dispatch(2);
  assert.equal(w.count("posts"), 20);
  w.reset();
  await w.api.saveTranslation(w.env, "a", translation);
  assert.equal(w.sent.length, 20);
  assert.equal(w.calls.d1, 1);
  assert.deepEqual(w.jobs, []);
  await w.api.queueOutbox(w.env);   // the next step of the same Cron run
  assert.deepEqual(w.jobs, [2]);
  assert.equal(w.count("posts"), 0);
  assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE discord_msg IS NOT NULL").get().n, 20);
  w.fail = c => c.target === "2" ? { status: 503 } : c.target === "wh:20" ? { status: 404, body: { code: 10015 } } : undefined;
  w.reset();
  await w.dispatch(w.jobs.shift());
  assert.ok(w.calls.d1 + 20 <= 50);
  assert.equal(w.sent.filter(s => s.method === "PATCH").length, 20);
  assert.equal(w.count("outbox"), 1);
  assert.equal(w.count("webhooks"), 10);
  w.fail = undefined;
  await cron(w, 60000);
  assert.equal(d.messages.size, 20);
  assert.equal(w.sent.filter(s => s.method === "POST").length, 20);
  assert.equal([...d.messages.values()].filter(d.translated).length, 19);
  assert.equal(w.count("outbox"), 0);
});

test("a queued edit is dropped once its destination is gone", async t => {
  const w = setup(t, 2, 1);
  discordSim(w);
  w.backlog();
  await w.dispatch(2);
  await w.api.saveTranslation(w.env, "a", translation);
  w.db.exec("DELETE FROM subscriptions; DELETE FROM webhooks");
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "POST"]);
  assert.equal(w.count("outbox"), 0);
});

// Codex 2026-12-22-v77-worker-ab §2: the first POST lands, its settlement fails, the translation arrives with no mapping
// to edit, and the second POST (now translated) is answered with the first, untranslated message because of the nonce.
test("a translated retry answered with the earlier untranslated message edits that message", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.backlog();
  const batch = w.env.DB.batch;
  let broke = false;
  w.env.DB.batch = stmts => {
    if (w.sent.length === 1 && !broke) { broke = true; throw new Error("D1_ERROR: storage operation exceeded timeout"); }
    return batch(stmts);
  };
  await assert.rejects(w.api.drainOutbox(w.env));
  assert.equal(w.count("outbox"), 1);
  assert.equal(w.count("posts"), 0);
  await w.api.saveTranslation(w.env, "a", translation);
  for (let i = 0; i < 3; i++) await cron(w, 60000);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "POST", "PATCH"]);
  assert.equal(w.sent[2].id, "m1");
  assert.equal(d.messages.size, 1);
  assert.ok(d.translated(d.messages.get("m1")));
  assert.equal(w.count("outbox"), 0);
  assert.equal(w.count("posts"), 0);
});

// ---- C: index and migration ----
const { DatabaseSync } = require("node:sqlite");
const { read } = require("./worker-fixture.cjs");
const outboxShape = db => ({
  columns: db.prepare("PRAGMA table_info(outbox)").all(),
  indexes: db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='outbox' ORDER BY name").all()
});

test("migrate-008 brings a v73–v76 outbox to the fresh schema, and its rows, mappings and reminders carry on", async t => {
  const w = setup(t, 2, 1), d = discordSim(w);
  w.db.exec("DROP TABLE outbox; DROP INDEX idx_owner_untranslated");
  w.db.exec(read("migrate-006.sql").match(/CREATE TABLE IF NOT EXISTS outbox \([\s\S]*?\);/)[0]);
  w.db.exec(`INSERT INTO outbox VALUES ('a','1','en',${start}), ('a','wh:2','en',${start + 1});
    INSERT INTO posts VALUES ('b','1','old','en',${start});
    INSERT INTO reminders (user_id,song,lang,lead_min,repeat,next_at,created_at) VALUES ('u','sample','en',1,0,${start},${start})`);
  w.db.exec(read("migrate-008.sql"));
  const fresh = new DatabaseSync(":memory:");
  t.after(() => fresh.close());
  fresh.exec(read("schema.sql"));
  assert.deepEqual(outboxShape(w.db), outboxShape(fresh));
  const ownerIndexes = db => db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='owner_messages' ORDER BY name").all();
  assert.deepEqual(ownerIndexes(w.db), ownerIndexes(fresh));
  // A database created from schema.sql must not get the migration again.
  assert.throws(() => fresh.exec(read("migrate-008.sql")), /duplicate column/);
  assert.deepEqual(w.db.prepare("SELECT target, tries, next_at, discord_msg, tried_at FROM outbox ORDER BY created_at").all().map(r => ({ ...r })),
    ["1", "wh:2"].map(target => ({ target, tries: 0, next_at: 0, discord_msg: null, tried_at: null })));
  await w.api.queueOutbox(w.env);
  await w.dispatch(w.jobs.shift());
  assert.deepEqual(d.perTarget(), { 1: 1, "wh:2": 1 });
  assert.equal(w.count("outbox"), 0);
  await w.api.saveTranslation(w.env, "b", translation);
  assert.equal(w.db.prepare("SELECT discord_msg FROM outbox").get().discord_msg, "old");
  assert.equal(w.count("reminders"), 1);
});

// (v77) The claim reads new rows in rowid order (insertion order) and stops after 20: no sort, no index for new rows.
test("the claim reads new rows in the table's own order without sorting, and a pause or lease answers without scanning it", async t => {
  const w = setup(t, 2, 1);
  discordSim(w);
  w.backlog();
  const seen = [], prepare = w.env.DB.prepare;
  w.env.DB.prepare = sql => (seen.push(sql), prepare(sql));
  await w.api.queueOutbox(w.env);
  await w.dispatch(w.jobs.shift());
  await w.api.cleanup(w.env);
  const find = re => { const sql = seen.find(s => re.test(s)); assert.ok(sql, String(re)); return sql; };
  const binds = sql => Array((sql.match(/\?/g) || []).length).fill(0);
  const plan = sql => w.db.prepare("EXPLAIN QUERY PLAN " + sql).all(...binds(sql)).map(r => r.detail);
  const claim = find(/ORDER BY o\.rowid/), wake = find(/AS due/);
  assert.equal(plan(claim).filter(p => /^SCAN o\b/.test(p)).length, 1);
  assert.ok(!plan(claim).some(p => /TEMP B-TREE/.test(p)));
  assert.deepEqual(outboxShape(w.db).indexes.map(i => i.name), ["idx_outbox_retry", "sqlite_autoindex_outbox_1"]);
  // 100,000 rows, none due: answering a pause or lease must not cost a scan of them.
  const now = start + 1000;
  w.db.exec("BEGIN");
  const add = w.db.prepare("INSERT INTO outbox (msg_id,target,lang,created_at,next_at) VALUES ('a',?,'en',?,?)");
  for (let i = 0; i < 100000; i++) add.run("x" + i, i, now + 60000);
  w.db.exec("COMMIT");
  const fastest = (sql, ...args) => {
    const stmt = w.db.prepare(sql);
    let best = Infinity;
    for (let i = 0; i < 5; i++) { const t0 = process.hrtime.bigint(); stmt.all(...args); best = Math.min(best, Number(process.hrtime.bigint() - t0)); }
    return best;
  };
  const scan = fastest(wake, now, now);   // no row is due, so new rows (next_at = 0) are looked for to the end
  w.db.exec(`INSERT INTO state VALUES ('outboxPause','${now + 60000}:1')`);
  const paused = fastest(wake, now, now);
  w.db.exec(`DELETE FROM state WHERE k='outboxPause'; INSERT OR REPLACE INTO state VALUES ('outboxLease','${now + 45000}:x')`);
  const leased = fastest(wake, now, now);
  t.diagnostic(`wake over 100,000 waiting rows: scan ${(scan / 1e6).toFixed(2)} ms, paused ${(paused / 1e6).toFixed(3)} ms, leased ${(leased / 1e6).toFixed(3)} ms`);
  assert.ok(paused * 20 < scan && leased * 20 < scan);
  assert.equal(plan(wake)[0], "SCAN CONSTANT ROW");
});

test("a wakeup for a new message skips rows still waiting to retry", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.backlog();
  w.fail = () => ({ status: 429, body: { retry_after: 120 } });
  await w.dispatch(2);
  w.fail = undefined;
  w.backlog("b");
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.body.embeds[0].description), ["a", "b"]);
  assert.equal(d.messages.size, 1);
  assert.equal(outboxRow(w, "1").next_at, start + 120000);
});

// The row changes kind between this drain's claim and its lookup, or during its POST: the POST row and the edit row of
// the same destination never settle or stand in for each other.
test("a row that became an edit after the claim is not posted again", async t => {
  const w = setup(t, 1);
  discordSim(w);
  w.backlog();
  const prepare = w.env.DB.prepare;
  w.env.DB.prepare = sql => {
    const p = prepare(sql);
    if (!/ORDER BY o\.rowid/.test(sql)) return p;
    return { bind(...args) {
      const st = p.bind(...args), all = st.all;
      st.all = () => { const rows = all(); w.db.exec("UPDATE outbox SET discord_msg='m9'"); return rows; };
      return st;
    } };
  };
  await w.dispatch(2);
  assert.equal(w.sent.length, 0);
  assert.equal(outboxRow(w, "1").discord_msg, "m9");
});

test("a confirmed post's settlement leaves an edit row of the same destination alone", async t => {
  const w = setup(t, 1);
  discordSim(w);
  w.backlog();
  w.fail = () => { w.db.exec("UPDATE outbox SET discord_msg='m7'"); };
  await w.dispatch(2);
  assert.equal(w.sent.length, 1);
  assert.equal(outboxRow(w, "1").discord_msg, "m7");
});

// (v77) The per-minute translation retry reads only untranslated messages through a partial index.
test("the translation retry uses the untranslated-message index instead of scanning every stored message", async t => {
  const w = setup(t, 0);
  const seen = [], prepare = w.env.DB.prepare;
  w.env.DB.prepare = sql => (seen.push(sql), prepare(sql));
  w.ctx.console = { log() {}, error() {} };
  let done;
  w.env.CHAT_STREAM = "off";
  await w.api.default.scheduled({ scheduledTime: w.ctx.now }, w.env, { waitUntil(p) { done = p; } });
  await done;
  const sql = seen.find(s => /WHERE tr IS NULL AND tr_tries < \?/.test(s));
  assert.ok(sql);
  const plan = w.db.prepare("EXPLAIN QUERY PLAN " + sql).all(12, 0).map(r => r.detail);
  assert.deepEqual(plan, ["SEARCH owner_messages USING INDEX idx_owner_untranslated (created_at>?)"]);
});

// ================================================================================================
// (v77) Batch 2 r2: review 2026-12-22-v77-worker-dc (P2-1 to P2-4, breaker, probe, webhook mark, rollback)
// ================================================================================================
const setTr = (w, id = "a") => w.db.prepare("UPDATE owner_messages SET tr=? WHERE id=?").run(JSON.stringify(translation), id);
const state = (w, k) => w.db.prepare("SELECT v FROM state WHERE k=?").get(k)?.v;
// The minute's translation retry, with a translator that answers. Data and the owner's DM are served beside the sim.
async function translateLate(w) {
  const names = ["zh-TW", "zh-CN", "en", "ja", "ko"], fetch = w.ctx.fetch, dms = [];
  w.env.WORKERS_AI_MODEL = "test";
  w.env.AI = { run: async () => ({ response: Object.fromEntries(names.map(l => [l, "hello"])) }) };
  w.db.exec("INSERT OR IGNORE INTO state VALUES ('dmChannel','999')");
  w.ctx.fetch = async (url, opts) => {
    if (/data\.json/.test(url)) return Response.json(require("./worker-fixture.cjs").data);
    if (/channels\/999\//.test(url)) { dms.push(opts.method); return w.dmStatus ? Response.json({}, { status: w.dmStatus }) : Response.json({ id: "dm" }); }
    return fetch(url, opts);
  };
  try { await w.api.retryTranslations(w.env); } finally { w.ctx.fetch = fetch; }
  return dms;
}

// ---- P2-1: a channel post is never repeated after the nonce window ----
test("a channel post is not repeated more than three minutes after its first unknown result, whatever delays it", async t => {
  const w = setup(t, 20);
  setTr(w);
  w.backlog();
  discordSim(w);
  // Reads work, posts do not: the worst case, since every probe lets one more message through.
  const at = {};
  let down = true;
  w.fail = c => { (at[c.target] ??= []).push(w.ctx.now); return down ? "lost" : undefined; };
  await w.dispatch(2);
  for (let m = 1; m <= 400; m++) { if (m === 360) down = false; await cron(w, 60000); }
  for (const [target, times] of Object.entries(at)) assert.ok(times.at(-1) - times[0] <= 180000, target + ": " + times.map(x => (x - start) / 60000));
  assert.equal(w.count("outbox"), 0);
});
test("a 429 after an unknown result does not reopen the nonce window", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.backlog();
  w.fail = () => [ "lost", { status: 429, body: { retry_after: 600 } } ][w.sent.length - 1];
  await w.dispatch(2);
  for (let i = 0; i < 20; i++) await cron(w, 60000);
  assert.equal(w.sent.length, 2);
  assert.equal(d.messages.size, 1);
  assert.equal(w.count("outbox"), 0);
});
test("the nonce window counts from the first unknown result, not the latest", async t => {
  const w = setup(t, 1);
  discordSim(w);
  w.backlog();
  w.fail = () => "lost";
  await w.dispatch(2);
  await cron(w, 170000);
  assert.equal(w.sent.length, 2);
  await cron(w, 60000);
  assert.equal(w.sent.length, 2);
  assert.equal(w.count("outbox"), 0);
});
test("a channel that keeps failing is tried at about 0, 1 and 2 minutes", async t => {
  const w = setup(t, 1), at = [];
  discordSim(w);
  w.backlog();
  w.fail = () => { at.push((w.ctx.now - start) / 60000); return { status: 503 }; };
  await w.dispatch(2);
  for (let i = 0; i < 6; i++) await cron(w, 60000);
  assert.deepEqual(at, [0, 1, 2]);
});
test("a row that was never sent, or only rate limited, is delivered however long it waited", async t => {
  const w = setup(t, 2), d = discordSim(w);
  w.backlog();
  w.fail = c => c.target === "1" ? { status: 429, body: { retry_after: 1200 } } : undefined;
  w.db.exec("UPDATE outbox SET next_at=" + (start + 1200000) + " WHERE target='2'");
  await w.dispatch(2);
  w.fail = undefined;
  await cron(w, 1300000);
  assert.deepEqual(d.perTarget(), { 1: 1, 2: 1 });
});

// ---- P2-2: a rate limit on a late translation stops the drain like any other ----
for (const hooks of [0, 3]) for (const target of [0, 2]) test("a global 429 on a translation that landed during a POST pauses everything, hooks=" + hooks + ", row " + target, async t => {
  const w = setup(t, 3, hooks), d = discordSim(w);
  w.backlog();
  let limited = 0;
  w.fail = c => {
    if (c.method === "POST" && c.target === w.targets[target]) w.api.saveTranslation(w.env, "a", translation);
    if (c.method === "PATCH" && !limited++) return { status: 429, body: { retry_after: 120, global: true } };
  };
  if (await w.dispatch(2) === 0) w.jobs.push(2);
  while (w.jobs.length) if (await w.dispatch(w.jobs.shift()) === 0) w.jobs.push(2);
  assert.equal(limited, 1);
  const patch = w.sent.findIndex(s => s.method === "PATCH");
  assert.equal(patch, w.sent.length - 1, "nothing is sent after the global 429");
  await cron(w, 119000);
  assert.equal(w.sent.length, patch + 1);
  for (let i = 0; i < 3; i++) await cron(w, 60000);
  assert.ok([...d.messages.values()].every(d.translated));
  assert.deepEqual(Object.values(d.perTarget()), [1, 1, 1]);
  assert.equal(w.count("outbox") + w.count("posts"), 0);
});
test("a drain cut off right after its settlement still leaves the late translation queued", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.backlog();
  w.fail = c => { if (c.method === "POST") setTr(w); else return { status: 503 }; };
  const batch = w.env.DB.batch;
  // The Worker dies before its release: nothing after the settlement is written.
  w.env.DB.batch = stmts => { if (w.sent.length && w.settled) throw new Error("killed"); if (w.sent.length) w.settled = true; return batch(stmts); };
  await w.dispatch(2).catch(() => {});
  w.env.DB.batch = batch;
  w.fail = undefined;
  for (let i = 0; i < 3; i++) await cron(w, 60000);
  assert.ok(d.translated(d.messages.get("m1")));
  assert.equal(d.messages.size, 1);
  assert.equal(w.count("outbox"), 0);
});

// ---- P2-3: a translation and its queued edits are saved together ----
test("a translation whose edits could not be queued is not saved, and the next minute finishes both", async t => {
  const w = setup(t, 2, 1), d = discordSim(w);
  setTr(w, "b");
  w.db.exec("UPDATE owner_messages SET dm_msg='dm1' WHERE id='a'");
  w.backlog();
  await w.dispatch(2);
  assert.equal(w.count("posts"), 2);
  w.ctx.now += 60000;
  const batch = w.env.DB.batch;
  w.env.DB.batch = () => { throw new Error("D1_ERROR"); };
  await translateLate(w).catch(() => {});
  w.env.DB.batch = batch;
  assert.equal(w.count("posts"), 2);
  assert.equal(w.db.prepare("SELECT tr FROM owner_messages WHERE id='a'").get().tr, null);
  assert.deepEqual(await translateLate(w), ["PATCH"]);
  assert.equal(w.count("posts"), 0);
  await cron(w, 60000);
  assert.ok([...d.messages.values()].every(d.translated));
  assert.equal(d.messages.size, 2);
  assert.equal(w.count("outbox"), 0);
});
test("a failed DM edit does not hold back the server edits or the next message", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.db.exec("UPDATE owner_messages SET dm_msg='dm'||id");
  w.backlog();
  w.backlog("b");
  await w.dispatch(2);
  w.ctx.now += 60000;
  w.dmStatus = 500;
  await translateLate(w).catch(() => {});
  await cron(w, 0);
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM owner_messages WHERE tr IS NULL").get().n, 0);
  assert.equal([...d.messages.values()].filter(d.translated).length, 2);
});
test("two overlapping translation retries queue each edit once and keep one translation", async t => {
  const w = setup(t, 2, 1), d = discordSim(w);
  setTr(w, "b");
  w.backlog();
  await w.dispatch(2);
  w.ctx.now += 60000;
  await Promise.all([translateLate(w), translateLate(w)]);
  await cron(w, 0);
  assert.equal(w.sent.filter(s => s.method === "PATCH").length, 2);
  assert.ok([...d.messages.values()].every(d.translated));
  assert.equal(w.count("outbox") + w.count("posts"), 0);
});
test("a second translation of the same message changes nothing", async t => {
  const w = setup(t, 1);
  assert.equal(await w.api.saveTranslation(w.env, "a", { en: "first" }), true);
  assert.equal(await w.api.saveTranslation(w.env, "a", { en: "second" }), false);
  assert.equal(w.db.prepare("SELECT tr FROM owner_messages WHERE id='a'").get().tr, '{"en":"first"}');
});
test("a mapping whose edit could not be queued next to another row is kept", async t => {
  const w = setup(t, 1);
  discordSim(w);
  setTr(w, "b");
  w.backlog();
  w.db.exec(`INSERT INTO posts VALUES ('a','1','m5','en',${start})`);
  w.ctx.now += 60000;
  await translateLate(w);
  assert.equal(w.count("posts"), 1);
  assert.equal(outboxRow(w, "1").discord_msg, null);
});

// ---- P2-4: retries and new rows share a batch ----
test("rows that keep being rate limited cannot starve the ones behind them, nor the other way round", async t => {
  const w = setup(t, 61, 5), d = discordSim(w);
  setTr(w); setTr(w, "b");
  w.backlog();
  w.fail = c => Number(c.target.replace("wh:", "")) <= 20 ? { status: 429, body: { retry_after: 60 } } : undefined;
  await w.dispatch(2);
  for (let i = 0; i < 6; i++) await cron(w, 60000);
  assert.equal(d.messages.size, 41);
  assert.ok(w.db.prepare("SELECT tries FROM outbox").all().every(r => r.tries === 0));
  // Every waiting row gets its turn, and a full batch of new rows does not hold back the retries.
  const tried = new Set(w.sent.slice(-20).map(s => s.target));
  assert.ok(tried.size >= 20);
  w.backlog("b");
  w.fail = undefined;
  await cron(w, 60000);
  assert.equal(w.sent.slice(-20).filter(s => s.body.embeds[0].description === "a").length, 10);
});
test("the claim and the wake check find due retries through their own index", async t => {
  const w = setup(t, 1);
  discordSim(w);
  w.backlog();
  const seen = [], prepare = w.env.DB.prepare;
  w.env.DB.prepare = sql => (seen.push(sql), prepare(sql));
  await w.api.queueOutbox(w.env);
  await w.dispatch(2);
  for (const re of [/ORDER BY o\.rowid/, /AS due/]) {
    const sql = seen.find(s => re.test(s)), n = (sql.match(/\?/g) || []).length;
    const plan = w.db.prepare("EXPLAIN QUERY PLAN " + sql).all(...Array(n).fill(0)).map(r => r.detail);
    assert.ok(plan.some(p => /SEARCH o USING (COVERING )?INDEX idx_outbox_retry/.test(p)), plan.join("; "));
    assert.ok(!plan.some(p => /TEMP B-TREE/.test(p)), plan.join("; "));
  }
});

// ---- Circuit breaker and probe ----
test("a six-hour outage is probed without using up waiting messages", async t => {
  const w = setup(t, 40, 20), d = discordSim(w);
  setTr(w);
  w.backlog();
  w.me = { status: 503 };
  w.fail = () => w.me ? "timeout" : undefined;
  await w.dispatch(2);
  for (let m = 1; m < 360; m++) await cron(w, 60000);
  assert.equal(w.sent.length, 2);
  assert.equal(w.count("outbox"), 40);
  assert.ok(w.probes.length <= 40);
  w.me = undefined;
  for (let m = 0; m < 14; m++) await cron(w, 60000);
  t.diagnostic(`probes ${w.probes.length}, delivered ${d.messages.size} of 40`);
  assert.equal(d.messages.size, 38);
  assert.equal(w.count("outbox"), 0);
  assert.equal(state(w, "outboxPause"), undefined);
});
test("a rate-limited probe waits as Discord asks and a refused probe does not stop deliveries", async t => {
  const w = setup(t, 1), d = discordSim(w);
  w.backlog();
  w.db.exec(`INSERT INTO state VALUES ('outboxPause','${start}:3')`);
  w.me = { status: 429, body: { retry_after: 90 } };
  await w.dispatch(2);
  assert.equal(state(w, "outboxPause"), start + 90000 + ":3");
  assert.equal(w.sent.length, 0);
  w.me = { status: 401 };
  await cron(w, 90000);
  assert.equal(d.messages.size, 1);
});
test("after a delivery succeeds again, a single failure does not pause the rest", async t => {
  const w = setup(t, 4), d = discordSim(w);
  setTr(w);
  w.backlog();
  w.fail = () => ({ status: 503 });
  await w.dispatch(2);
  let n = 0;
  w.fail = () => ++n === 2 ? { status: 503 } : undefined;
  await cron(w, 60000);
  assert.equal(d.messages.size, 3);
  assert.equal(state(w, "outboxPause"), undefined);
});
test("only unknown results of different destinations in a row trip the breaker", async t => {
  const reply = [{ status: 503 }, { status: 400 }, { status: 503 }, { status: 429, body: { retry_after: 5 } }, { status: 503 }];
  const w = setup(t, 6), d = discordSim(w);
  w.backlog();
  w.fail = () => reply[w.sent.length - 1];
  await w.dispatch(2);
  assert.equal(w.sent.length, 6);
  assert.equal(d.messages.size, 1);
  const same = setup(t, 2);
  discordSim(same);
  same.backlog("a", ["1"]); same.backlog("b", ["1", "2"]);
  same.fail = c => c.target === "1" ? { status: 503 } : undefined;
  await same.dispatch(2);
  assert.equal(same.sent.length, 3);
  assert.equal(state(same, "outboxPause"), undefined);
});

// ---- Nonce answer without the message's embeds ----
test("a reply that does not show the translation is followed by one edit of the same message", async t => {
  const w = setup(t, 2, 1);
  setTr(w);
  w.backlog();
  w.ctx.fetch = async (url, opts) => { w.sent.push({ method: opts.method, url }); return Response.json({ id: "m1" }); };
  if (await w.dispatch(2) === 0) await w.dispatch(2, 2);
  await cron(w, 60000);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "POST", "PATCH"]);
  assert.match(w.sent[2].url, /channels\/1\/messages\/m1$/);
  assert.equal(w.count("outbox"), 0);
});

// ---- Webhooks: marked before sending, so an interrupted post is lost rather than doubled ----
test("a webhook post whose settlement failed is not sent again", async t => {
  const w = setup(t, 2, 2), d = discordSim(w);
  w.backlog();
  const batch = w.env.DB.batch;
  w.env.DB.batch = stmts => { if (w.sent.length === 1) throw new Error("D1_ERROR"); return batch(stmts); };
  await assert.rejects(w.dispatch(2));
  w.env.DB.batch = batch;
  for (let i = 0; i < 3; i++) await cron(w, 60000);
  assert.deepEqual(d.perTarget(), { "wh:1": 1, "wh:2": 1 });
  assert.equal(w.sent.length, 2);
  assert.equal(w.count("outbox"), 0);
});
test("an unanswered webhook post whose drain lost the lease is not sent again", async t => {
  const w = setup(t, 1, 1), d = discordSim(w);
  w.backlog();
  w.fail = () => { w.db.exec("UPDATE state SET v='1:other' WHERE k='outboxLease'"); return "lost"; };
  await w.dispatch(2);
  await cron(w, 60000);
  assert.equal(w.sent.length, 1);
  assert.equal(d.messages.size, 1);
  assert.equal(w.count("outbox"), 0);
});
for (const reply of [{ status: 503 }, { status: 429, body: { retry_after: 20 } }]) test("a webhook answered with " + reply.status + " is open again", async t => {
  const w = setup(t, 1, 1), d = discordSim(w);
  w.backlog();
  w.fail = () => w.sent.length === 1 ? reply : undefined;
  await w.dispatch(2);
  await cron(w, 60000);
  assert.equal(w.sent.length, 2);
  assert.equal(d.messages.size, 1);
});
test("a drain without the lease does not mark a webhook post for the holder", async t => {
  const w = setup(t, 1, 1), d = discordSim(w);
  w.backlog();
  const batch = w.env.DB.batch;
  let n = 0;
  w.env.DB.batch = stmts => { if (++n === 1) w.db.exec("UPDATE state SET v='1:other' WHERE k='outboxLease'"); return batch(stmts); };
  await w.dispatch(2);
  assert.equal(w.sent.length, 0);
  await cron(w, 60000);
  assert.equal(d.messages.size, 1);
});
test("a webhook marked but not sent for lack of time is sent by the next drain", async t => {
  const w = setup(t, 1, 1), d = discordSim(w);
  w.backlog();
  const batch = w.env.DB.batch;
  let n = 0;
  w.env.DB.batch = stmts => { if (++n === 1) w.ctx.now += 25000; return batch(stmts); };
  assert.equal(await w.dispatch(2), 0);
  assert.equal(w.sent.length, 0);
  await w.dispatch(2, 2);
  assert.equal(d.messages.size, 1);
  assert.equal(w.count("outbox"), 0);
});

// ---- P2-R2: slow answers leave time for only two rows of a drain ----
// Cron every minute; a minute is skipped while a drain still runs; a wakeup is retried at once up to three times.
async function minutes(w, n) {
  const t0 = w.ctx.now;
  for (let m = 0; m < n; m++) {
    if (w.ctx.now > t0 + m * 60000) continue;
    w.ctx.now = t0 + m * 60000;
    w.reset();
    await w.api.queueOutbox(w.env);
    for (let attempts = 1; w.jobs.length; attempts++) {
      w.reset();
      if (await w.dispatch(2, attempts) !== 0) w.jobs.shift();
    }
  }
}
test("slow rate limits do not keep healthy destinations waiting", async t => {
  const w = setup(t, 21, 5), d = discordSim(w);
  setTr(w);
  w.backlog();
  let first;
  w.fail = c => {
    if (Number(c.target.replace("wh:", "")) > 10) { first ??= w.ctx.now; return; }
    w.ctx.now += 9000;
    return { status: 429, body: { retry_after: 1 } };
  };
  // Each slow destination is tried once first, about two answers per drain: some 15 drains, four to a wakeup.
  await minutes(w, 10);
  assert.equal(d.messages.size, 11);
  assert.equal(w.count("outbox"), 10);
  t.diagnostic("first healthy delivery after " + (first - start) / 1000 + " s, all by " + w.sent.findLastIndex(c => Number(c.target.replace("wh:", "")) > 10) + " requests");
  assert.ok(first - start < 300000, "first healthy delivery after " + (first - start) / 1000 + " s");
});
test("slow new messages do not keep a due retry waiting, and a full batch still takes ten of each", async t => {
  const w = setup(t, 40), d = discordSim(w);
  setTr(w); setTr(w, "b");
  w.backlog("a", w.targets.slice(0, 12));
  w.db.exec("UPDATE outbox SET next_at=1");
  w.backlog("b");
  w.fail = () => { w.ctx.now += 9000; };
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.body.embeds[0].description), ["b", "a"]);
  w.fail = undefined;
  w.sent.length = 0;
  await w.dispatch(2);
  assert.equal(w.sent.map(s => s.body.embeds[0].description).join(""), "ba".repeat(10));
  assert.equal(d.messages.size, 22);
});

// ---- Going back to an older Worker, and forward again ----
// The SQL files use the database's own clock, so these tests run at the real time.
const status = w => ({ ...w.db.prepare("SELECT * FROM rollback_status").get() });
const rollback = w => w.db.exec(read("rollback-008.sql")), resume = w => w.db.exec(read("resume-008.sql"));
const addEdit = (w, target, id, extra = {}) => w.db.prepare("INSERT INTO outbox (msg_id,target,lang,created_at,discord_msg,tries,next_at) VALUES ('a',?,'en',1,?,?,?)")
  .run(target, id, extra.tries || 0, extra.next_at || 0);
function atRealTime(t, n, hooks) {
  const w = setup(t, n, hooks);
  w.sim = discordSim(w);
  w.ctx.now = Date.now();
  setTr(w); setTr(w, "b");
  w.db.exec("UPDATE owner_messages SET created_at=" + (w.ctx.now - 120000));
  return w;
}
// What an older Worker's drain would send: every row as a new message, whatever its state.
const olderWouldPost = w => w.db.prepare("SELECT msg_id, target, discord_msg, tries, tried_at FROM outbox ORDER BY rowid").all().map(r => ({ ...r }));

test("rollback-008 holds this Worker and sets aside only rows an older one could post twice", async t => {
  const w = atRealTime(t, 6, 2);
  w.db.exec("UPDATE owner_messages SET tr=NULL WHERE id='a'");
  w.backlog();
  // 1 delivered (untranslated), 2 unknown, 3 rate limited, 4 to 6 not reached.
  w.fail = c => {
    if (c.target === "3") w.ctx.now += 16000;   // no time left for the next one
    return c.target === "2" ? { status: 503 } : c.target === "3" ? { status: 429, body: { retry_after: 600 } } : undefined;
  };
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.target), ["1", "2", "3"]);
  w.db.exec(`INSERT INTO outbox (msg_id,target,lang,created_at,discord_msg) VALUES ('b','1','en',1,'m1');
    UPDATE outbox SET tried_at=1 WHERE target='wh:6'`);
  // A drain is still running, or its lease ran out less than a minute ago: held, but nothing moves yet.
  for (const lease of [40000, -50000]) {
    w.db.exec(`UPDATE state SET v='${Date.now() + lease}:x' WHERE k='outboxLease'`);
    rollback(w);
    assert.deepEqual(status(w), { on_hold: 1, running: 1, unsafe: 3, cooling: 2, waiting: 6, set_aside: 0, ready: 0 });
  }
  w.db.exec("UPDATE state SET v='0' WHERE k='outboxLease'");
  rollback(w);
  rollback(w);
  // An older Worker does not wait for retry_after, so it is not ready before the rate limit has passed.
  assert.deepEqual(status(w), { on_hold: 1, running: 0, unsafe: 0, cooling: 1, waiting: 3, set_aside: 3, ready: 0 });
  w.db.exec("UPDATE outbox SET next_at=1 WHERE target='3'");
  assert.equal(status(w).ready, 1);
  assert.deepEqual(olderWouldPost(w).map(r => r.target), ["3", "4", "wh:5"]);
  // This Worker sends nothing more, and a late translation is left whole for the older one.
  w.db.exec("DELETE FROM state WHERE k='outboxPause'");
  for (let i = 0; i < 3; i++) { w.reset(); await w.dispatch(2); await cron(w, 60000); }
  await translateLate(w);
  assert.equal(w.sent.length, 3);
  assert.equal(w.db.prepare("SELECT tr FROM owner_messages WHERE id='a'").get().tr, null);
  assert.equal(w.count("posts"), 1);
});

for (const reply of [undefined, { status: 429, body: { retry_after: 5, global: true } }, { status: 503 }])
  test("the hold survives the result of a post in flight: " + (reply?.status || 200), async t => {
    const w = atRealTime(t, 3);
    w.backlog("a", ["1"]);
    w.db.exec(`INSERT INTO state VALUES ('outboxPause','1:${reply?.status === 503 ? 1 : 0}')`);
    let once = 0;
    w.fail = () => { if (!once++) { rollback(w); return reply; } };
    await w.dispatch(2);
    assert.equal(status(w).on_hold, 1);
    w.backlog("b", ["2"]);
    for (let i = 0; i < 15; i++) {
      w.ctx.now += 60000;
      w.reset();
      await w.api.queueOutbox(w.env);
      assert.deepEqual(w.jobs, [], "no wakeup is spent while on hold");
    }
    await w.dispatch(2);
    assert.equal(w.sent.length, 1);
    rollback(w);
    assert.equal(status(w).unsafe, 0);
  });

test("resume-008 does nothing until the v77 Worker is back, and an older drain at any step posts no edit", async t => {
  const w = atRealTime(t, 3, 1), base = Date.now();
  addEdit(w, "1", "m1", { tries: 3, next_at: base + 300000 });
  addEdit(w, "2", "m2");
  addEdit(w, "wh:3", "m3");
  const safe = step => assert.deepEqual(olderWouldPost(w), [], step);
  rollback(w);
  safe("rolled back");
  assert.equal(status(w).ready, 1);
  // Run too early, with the older Worker still deployed: nobody has answered for v77.
  resume(w);
  safe("resumed too early");
  assert.deepEqual([status(w).on_hold, status(w).set_aside], [1, 3]);
  // An answer from before the older Worker took over is too old to count.
  w.db.exec(`UPDATE state SET v='${base - 130000}' WHERE k='outboxHold'`);
  resume(w);
  safe("resumed on an old answer");
  // v77 is deployed and still on hold; its Cron run answers in the same D1 call as the wake check.
  w.ctx.now = Date.now();
  w.reset();
  await w.api.queueOutbox(w.env);
  assert.equal(w.calls.d1, 1);
  assert.deepEqual(w.jobs, []);
  safe("v77 on hold");
  // The older Worker's last drain is still running.
  w.db.exec(`INSERT OR REPLACE INTO state VALUES ('outboxLease','${Date.now() + 40000}:old')`);
  resume(w);
  safe("resumed during an older drain");
  w.db.exec("UPDATE state SET v='0' WHERE k='outboxLease'");
  // A post of the same destination is in the way of one edit: that edit stays set aside.
  w.db.exec("INSERT INTO outbox (msg_id,target,lang,created_at) VALUES ('a','2','en',1)");
  resume(w);
  assert.deepEqual(w.db.prepare("SELECT target, tries, next_at, discord_msg FROM outbox ORDER BY target").all().map(r => ({ ...r })), [
    { target: "1", tries: 3, next_at: base + 300000, discord_msg: "m1" },
    { target: "2", tries: 0, next_at: 0, discord_msg: null },
    { target: "wh:3", tries: 0, next_at: 0, discord_msg: "m3" }]);
  assert.deepEqual(w.db.prepare("SELECT target FROM outbox_held").all().map(r => r.target), ["2"]);
  assert.equal(status(w).on_hold, 0);
  resume(w);
  assert.equal(w.count("outbox"), 3);
  // Normal again: late translations queue their edits, even with the trigger still there.
  w.db.exec(`UPDATE owner_messages SET tr=NULL WHERE id='b'; INSERT INTO posts VALUES ('b','1','m9','en',1)`);
  assert.equal(await w.api.saveTranslation(w.env, "b", translation), true);
  assert.equal(w.count("posts"), 0);
});

// The lease stops counting as running between the statement that copies rows and the one that removes them.
test("rollback-008 removes no row it has not copied when the clock moves on between its statements", async t => {
  const w = setup(t, 3, 1), second = 1800000000;
  let clock = second;
  w.db.function("strftime", { varargs: true }, () => String(clock));
  const sql = read("rollback-008.sql"), cut = sql.indexOf("\nDELETE FROM outbox\n");
  assert.ok(cut > 0);
  const add = (target, id, tries, tried) => w.db.prepare("INSERT INTO outbox (msg_id,target,lang,created_at,discord_msg,tries,tried_at) VALUES ('a',?,'en',5,?,?,?)").run(target, id, tries, tried);
  add("1", "m1", 0, null);      // an edit
  add("2", null, 1, 7);         // posts that may have been delivered
  add("wh:3", null, 0, 8);
  const rows = db => db.prepare("SELECT * FROM outbox UNION ALL SELECT * FROM outbox_held ORDER BY target, created_at").all().map(r => ({ ...r }));
  // Left over from an earlier rollback: the same destination and no message id, but not the same row.
  w.db.exec(`CREATE TABLE outbox_held AS SELECT * FROM outbox WHERE 0;
    INSERT INTO outbox_held (msg_id,target,lang,created_at,tries,next_at,tried_at) VALUES ('a','2','en',4,1,0,6)`);
  const all = rows(w.db);
  w.db.exec(`INSERT INTO state VALUES ('outboxLease','${second * 1000 - 59000}:x')`);
  w.db.exec(sql.slice(0, cut));
  assert.equal(status(w).running, 1);
  clock++;
  w.db.exec(sql.slice(cut));
  assert.deepEqual(rows(w.db), all);
  assert.deepEqual(status(w), { on_hold: 1, running: 0, unsafe: 3, cooling: 0, waiting: 3, set_aside: 1, ready: 0 });
  // The next run moves each row once, and another one changes nothing.
  for (let i = 0; i < 2; i++) {
    w.db.exec(sql);
    assert.deepEqual(rows(w.db), all);
    assert.deepEqual(status(w), { on_hold: 1, running: 0, unsafe: 0, cooling: 0, waiting: 0, set_aside: 4, ready: 1 });
  }
});
