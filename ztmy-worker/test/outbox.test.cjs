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
    const add = db.prepare("INSERT INTO outbox VALUES (?,?,'en',?)");
    for (const target of list) add.run(id, target, ctx.now + (id === "a" ? 0 : 1));
  }
  ctx.fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    const target = path.startsWith("/h/") ? "wh:" + path.split("/")[2] : path.match(/channels\/(\d+)\//)?.[1];
    assert.ok(target);
    sent.push({ target, method: opts.method, body: JSON.parse(opts.body) });
    const status = w.status?.(target);
    return status ? Response.json({}, { status }) : Response.json({ id: "sent" + sent.length });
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
  assert.equal(w.calls.sql, 43);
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
  await w.api.editPosts(w.env, "a", "a", { en: "updated" }, stamp, "owner", "");
  assert.equal(w.sent.filter(s => s.method === "PATCH").length, 20);
  w.db.exec("UPDATE owner_messages SET tr = '{}' WHERE id = 'b'");
  w.backlog("b");
  await w.dispatch(2);
  assert.equal(w.count("posts"), 20);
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

for (const hooks of [0, 2]) test("translation committed during POST edits just that delivery, hooks=" + hooks, async t => {
  const w = setup(t, 2, hooks);
  w.backlog();
  const send = w.ctx.fetch;
  let raced = false;
  w.ctx.fetch = async (url, opts) => {
    const response = await send(url, opts);
    if (!raced) {
      raced = true;
      w.db.prepare("UPDATE owner_messages SET tr=? WHERE id='a'").run(JSON.stringify(translation));
      await w.api.editPosts(w.env, "a", "a", translation, stamp, "owner", "");
    }
    return response;
  };
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "PATCH", "POST"]);
  assert.deepEqual(w.sent.map(s => s.target), [w.targets[0], ...w.targets]);
  assert.ok(w.sent.slice(1).every(s => s.body.embeds[0].fields[0].value === "||hello||"));
  assert.equal(w.count("posts"), 0);
});

test("a translation on the last POST is caught during final flush", async t => {
  const w = setup(t, 1, 1);
  w.backlog();
  w.status = () => { w.db.prepare("UPDATE owner_messages SET tr=?").run(JSON.stringify(translation)); };
  await w.dispatch(2);
  assert.deepEqual(w.sent.map(s => s.method), ["POST", "PATCH"]);
  assert.equal(w.count("posts"), 0);
});

test("repeated translation races yield after five PATCHes and resume without another Cron", async t => {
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
  assert.equal(w.count("outbox"), 1);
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
  assert.equal(await w.dispatch(2), 0);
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
    INSERT INTO outbox VALUES ('old','expired','en',1);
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
