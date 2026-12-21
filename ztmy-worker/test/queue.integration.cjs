// Local workerd only. All outbound requests terminate in the mock service below.
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { Miniflare, convertV4MiniflareOptions, Response } = require("miniflare");
const { buildSync } = require("esbuild");
const { unstable_readConfig } = require("wrangler");

for (const [recipients, offset, early, outbox] of [[45, 0], [1, 1500], [45, 1500], [1, 2000, true], [45, 0, false, true], [0, 0, false, "slow"]]) test(
  outbox === "slow" ? "a slow drain actually retries without a second Cron" :
  outbox ? "one Cron dispatches a full mixed outbox alongside 45 reminders" :
  early ? "one early queue message retries without Cron" :
    "one cron to queue to D1, " + recipients + " mock DMs due in " + offset + " ms", async t => {
  const root = resolve(__dirname, "..");
  const config = unstable_readConfig({ config: resolve(root, "wrangler.toml") });
  const producer = config.queues.producers.find(p => p.binding === "REMINDER_QUEUE");
  const consumer = config.queues.consumers.find(c => c.queue === producer.queue);
  assert.equal(consumer.max_batch_size, 1);
  const script = buildSync({ entryPoints: [resolve(root, "src/index.js")],
    bundle: true, write: false, format: "esm" }).outputFiles[0].text;
  const opened = [], posts = [], broadcasts = [], unexpected = [];
  let due, firstLoad;
  const mf = new Miniflare(convertV4MiniflareOptions({
    script, modules: true, host: "127.0.0.1", port: 0, cf: false,
    compatibilityDate: config.compatibility_date, d1Databases: ["DB"],
    queueProducers: { REMINDER_QUEUE: producer.queue },
    queueConsumers: { [producer.queue]: {
      maxBatchSize: consumer.max_batch_size, maxBatchTimeout: consumer.max_batch_timeout,
      maxRetries: consumer.max_retries, retryDelay: consumer.retry_delay
    } },
    bindings: { DATA_URL: "https://test.invalid/data.json", DISCORD_BASE: "https://test.invalid", YT_BASE: "https://test.invalid" },
    outboundService: async req => {
      const path = new URL(req.url).pathname;
      if (path === "/data.json") {
        firstLoad ??= Date.now();
        return Response.json({
          anchor: { video_id: 1, start: new Date(due + 60000).toISOString() },
          videos: [{ id: 1, title: "test", duration: 3600, tracks: [{ name: "sample", song: "sample", start: 0 }] }]
        });
      }
      if (path === "/videos") return Response.json({ items: [] });
      if (path === "/users/@me/channels") {
        const { recipient_id } = await req.json();
        opened.push(recipient_id);
        return Response.json({ id: "dm" + recipient_id });
      }
      if (/^\/channels\/dm\d+\/messages$/.test(path)) {
        posts.push({ path, postedAt: Date.now(), ...await req.json() });
        return Response.json({ id: "msg" });
      }
      if (/^\/channels\/sub\d+\/messages$|^\/hook\/\d+$/.test(path)) {
        broadcasts.push(path);
        if (outbox === "slow" && broadcasts.length <= 2) await sleep(7700);
        return Response.json({ id: "post" + broadcasts.length });
      }
      unexpected.push(path);
      return new Response("blocked", { status: 403 });
    }
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const schema = readFileSync(resolve(root, "schema.sql"), "utf8").replace(/--.*$/gm, "");
  for (const sql of schema.split(";").map(s => s.trim()).filter(Boolean)) await db.prepare(sql).run();
  const worker = await mf.getWorker();
  if (outbox) {
    const seed = ["pending", "final"].map(id => db.prepare("INSERT INTO owner_messages (id, published_at, author, text, tr, created_at) VALUES (?,?,'owner','test',?,?)")
      .bind(id, new Date().toISOString(), id === "pending" ? null : "{}", Date.now()));
    for (let i = 0; i < 20; i++) {
      const target = i % 2 ? "wh:" + i : "sub" + i;
      seed.push(i % 2 ?
        db.prepare("INSERT INTO webhooks VALUES (?,?,'en','test',?)").bind(String(i), "https://test.invalid/hook/" + i, i) :
        db.prepare("INSERT INTO subscriptions (channel_id,lang,created_at) VALUES (?,'en',?)").bind(target, i));
      seed.push(db.prepare("INSERT INTO outbox (msg_id,target,lang,created_at) VALUES (?,?,'en',?)").bind(i < 10 ? "final" : "pending", target, Date.now()));
    }
    await db.batch(seed);
  }
  const now = Date.now();
  due = now + offset;
  const add = db.prepare("INSERT INTO reminders(user_id,song,lang,lead_min,repeat,next_at,created_at) VALUES (?,'sample','en',1,0,?,?)");
  if (recipients) await db.batch(Array.from({ length: recipients }, (_, i) => add.bind(String(i + 1), due, now)));
  if (offset) assert.ok(Date.now() < due);
  if (early) {
    const queue = await mf.getQueueProducer(producer.binding);
    await queue.send(1);
  } else {
    const result = await worker.scheduled({ scheduledTime: now, cron: "* * * * *" });
    assert.equal(result.outcome, "ok");
  }
  const count = async () => (await db.prepare("SELECT (SELECT count(*) FROM reminders) + (SELECT count(*) FROM outbox) AS n").first()).n;
  const polls = outbox === "slow" ? 260 : 100;
  for (let i = 0; i < polls && await count(); i++) await sleep(100);
  assert.equal(await count(), 0);
  if (outbox) {
    const mappings = () => db.prepare("SELECT count(*) AS n FROM posts").first("n");
    for (let i = 0; i < 30 && await mappings() < 10; i++) await sleep(100);
    assert.equal(await mappings(), 10);
    assert.equal(await db.prepare("SELECT count(*) AS n FROM posts WHERE msg_id='pending'").first("n"), 10);
    assert.equal(broadcasts.length, 20);
    assert.equal(new Set(broadcasts).size, 20);
  }
  if (early) assert.ok(firstLoad < due);
  assert.deepEqual(unexpected, []);
  assert.equal(opened.length, recipients);
  assert.equal(posts.length, recipients);
  assert.equal(new Set(posts.map(p => p.path)).size, recipients);
  assert.equal(new Set(posts.map(p => p.nonce)).size, recipients);
  assert.ok(posts.every(p => p.postedAt >= due && p.postedAt < due + 60000));
  if (offset) t.diagnostic("Mock DM posted " + (posts[0].postedAt - due) + " ms after due time");
  assert.ok(posts.every(p => p.enforce_nonce));
});
