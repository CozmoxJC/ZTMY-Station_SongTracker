const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { worker, data } = require("./worker-fixture.cjs");

const now = Date.parse("2099-01-01T00:00:00Z");
const pending = { anchor: { index: 0, start: now }, list: [{ n: 1, len: 100 }], loop_s: 100 };
const observing = { active: true, mode: "observing", pending };
const confirmed = { active: true, mode: "confirmed", confirmed_at: now, ...pending };

// the data.json the observer page's numbers are from
const numbers = [data.renumbered || "", data.videos.length, data.anchor.start].join("|");
function setup(t) {
  const { db, ctx, env, api } = worker();
  t.after(() => db.close());
  ctx.now = now;
  env.NOTIFY_USER_ID = "owner";
  env.OBSERVER_TOKEN = randomUUID();
  const save = value => db.prepare("INSERT OR REPLACE INTO state VALUES ('liveList', ?)").run(JSON.stringify(value, null, 1));
  const read = () => JSON.parse(db.prepare("SELECT v FROM state WHERE k='liveList'").get().v);
  const report = body => api.default.fetch(new Request("http://localhost/observer/live", {
    method: "POST", headers: { Authorization: "Bearer " + env.OBSERVER_TOKEN }, body: JSON.stringify({ base: numbers, ...body })
  }), env);
  const command = name => api.cmdRadio(env, { user: { id: "owner" }, data: { options: [{ name }] } }, "zh-TW");
  function race(next) {
    const prepare = env.DB.prepare;
    env.DB.prepare = sql => {
      if (/^(INSERT OR IGNORE INTO state|UPDATE state SET v)/.test(sql)) {
        env.DB.prepare = prepare;
        save(next);
      }
      return prepare(sql);
    };
  }
  return { ctx, save, read, report, command, race };
}

for (const existing of [false, true]) test("observer cannot overwrite a concurrent confirmation, existing=" + existing, async t => {
  const w = setup(t);
  if (existing) w.save(observing);
  w.race(confirmed);
  const response = await w.report(observing);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).kept, "confirmed");
  assert.deepEqual(w.read(), confirmed);
});

test("observer clear returns 409 if the state changed", async t => {
  const w = setup(t);
  w.save(observing);
  const next = { ...observing, since: now + 1 };
  w.race(next);
  assert.equal((await w.report({ active: false })).status, 409);
  assert.deepEqual(w.read(), next);
});

test("a real observer update during upload matching prevents stale /radio confirm", async t => {
  const w = setup(t);
  await w.report(observing);
  let updated;
  w.ctx.fetch = async u => {
    if (String(u).includes("data.json")) return Response.json(data);
    updated = await w.report({ ...observing, pending: { ...pending, list: [{ id: 9 }] } });
    return Response.json({ items: [] });
  };
  assert.match(await w.command("confirm"), /radio status/);
  assert.equal(updated.status, 200);
  assert.equal(w.read().mode, "observing");
  assert.deepEqual(w.read().pending.list, [{ id: 9 }]);
});

for (const command of ["pause", "resume"]) test("a concurrent confirmation wins over /radio " + command, async t => {
  const w = setup(t);
  w.save(observing);
  w.race(confirmed);
  assert.match(await w.command(command), /radio status/);
  assert.deepEqual(w.read(), confirmed);
});

test("losing the cleanup race cannot clear a new pause in the same request", async t => {
  const w = setup(t);
  w.save({ ...confirmed, confirmed_at: 100000 });
  w.ctx.fetch = async () => {
    w.save(observing);
    return Response.json({ ...data, list_confirmed: new Date(100000).toISOString() });
  };
  assert.match(await w.command("resume"), /radio status/);
  assert.deepEqual(w.read(), observing);
});

test("manual pause, observer report, confirmation and explicit resume still work", async t => {
  const w = setup(t);
  await w.command("pause");
  assert.equal(w.read().manual, true);
  assert.equal((await w.report({ ...observing, pending: { ...pending, list: [{ id: 1 }] } })).status, 200);
  await w.command("confirm");
  assert.equal(w.read().mode, "confirmed");
  assert.deepEqual(w.read().list, [{ id: 1 }]);
  assert.equal((await (await w.report(observing)).json()).kept, "confirmed");
  await w.command("resume");
  assert.equal(w.read().active, false);
});
