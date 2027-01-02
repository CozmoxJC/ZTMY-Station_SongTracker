// List changes decided with buttons, replayed with the real times of 2026-12-24: the new video (now #3) went in after #2 at
// 20:38:35.6 Taiwan time and lasted 786.4 s. Whatever data.json holds now: its third video plays the new one's part, and the
// list before it is made by taking that video out.
const test = require("node:test"), assert = require("node:assert/strict");
// a fixed list: these tests do not follow data.json
const { worker } = require("./worker-fixture.cjs"), real = require("./list-2026-12-25.json");
const data = JSON.parse(JSON.stringify(real));
// the evening of 12-24 as it was handled then: one new video of 786.4 s (it is four in data.json: keys 66 to 69)
data.videos = data.videos.filter(v => !(v.key > 66 && v.key <= 69)); { const no = new Map(data.videos.map((v, i) => [v.id, i + 1])); data.videos.forEach(v => { v.id = no.get(v.id); }); data.anchor.video_id = no.get(data.anchor.video_id); }
data.videos[2].radio_duration = 786.4; data.loop = +data.videos.reduce((a, v) => a + (v.radio_duration || v.duration), 0).toFixed(3); const N = data.videos.length - 1;
const START = Date.parse("2026-12-24T12:38:35.600Z"), LEN = 786.4, END = START + LEN * 1000, OLD_LOOP = data.loop - LEN, SEEN = 15000;
const old = (() => { const D = JSON.parse(JSON.stringify(data)); D.videos = D.videos.filter(v => v.id !== 3); D.loop = OLD_LOOP; D.anchor = { video_id: 4, start: new Date(START).toISOString(), basis: "broadcast" }; D.list_confirmed = "2026-12-03T00:00:00Z"; return D; })();
const snow = ms => String((BigInt(Math.round(ms)) - 1420070400000n) << 22n);
function setup() {
  const w = worker(), sent = []; w.D = old; w.ctx.console = { log() {}, error() {} };
  Object.assign(w.env, { NOTIFY_USER_ID: "owner", OBSERVER_TOKEN: "t", DISCORD_TOKEN: "x" });
  w.ctx.fetch = async (u, o) => { u = String(u); if (u.includes("data.json")) return Response.json(w.D);
    if (u.includes("discord.com")) { if (w.down) return new Response("{}", { status: 500 }); sent.push(o && o.body ? JSON.parse(o.body) : {}); return Response.json({ id: String(sent.length) }); }
    return new Response("{}", { status: 404 }); };
  w.db.prepare("INSERT INTO state (k, v) VALUES ('dmChannel', 'c')").run();
  const get = k => { const r = w.db.prepare("SELECT v FROM state WHERE k = ?").get(k); return r ? JSON.parse(r.v || "null") : null; }, put = (k, v) => w.db.prepare("INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, typeof v === "string" ? v : JSON.stringify(v));
  const at = ms => { w.ctx.now = Math.round(ms); }, ids = m => (m.components || []).flatMap(r => r.components).map(b => b.custom_id);
  const press = (id, ms, values) => { at(ms); const [k, x] = id.split(":"); return w.api.listButton(w.env, { id: snow(ms), message: { content: "" }, data: { custom_id: id, values } }, k, x); };
  const last = () => sent.at(-1), live = () => get("liveList");
  return { ...w, w, sent, get, put, at, ids, press, last, live, setData: D => { w.D = D; } };
}
// where a list says the radio is at t: [entry, seconds in]
const place = (live, D, t) => { const len = x => x.n != null ? x.len : D.videos.find(v => v.id === x.id).radio_duration || D.videos.find(v => v.id === x.id).duration; const L = live.list.reduce((a, x) => a + len(x), 0);
  let off = 0; for (let k = 0; k < live.anchor.index; k++) off += len(live.list[k]); let p = (((t - live.anchor.start) / 1000 + off) % L + L) % L; for (const x of live.list) { if (p < len(x)) return [x.id ?? "new", p]; p -= len(x); } };
const NEWLOOP = data.loop * 1000;
async function applied(s, late = 200000) {   // the evening of 12-24 from the phone: started pressed `late` ms after the start, ended 1.2 s late
  await s.press("lst:0", START + SEEN + late); const end = s.ids(s.last())[0]; const m = await s.press(end, END + SEEN + 1200); const ok = s.ids(m)[0]; await s.press(ok, END + 60000); return { end, ok, m }; }

test("12-24 from the phone: two presses and Apply give the right place, length and times", async () => {
  const s = setup(), r = await applied(s), L = s.live();
  assert.equal(L.mode, "confirmed"); const k = L.list.findIndex(x => x.n != null);
  assert.equal(L.list[k - 1].id, 2); assert.equal(L.list[k + 1].id, 4); assert.ok(Math.abs(L.list[k].len - LEN) < 2, String(L.list[k].len));
  assert.match(r.m.content, /#2 .*長 13:0[678]/s);
  for (const h of [0.2, 3, 9]) { const t = END + h * 3600e3, truth = place({ list: data.videos.map(v => ({ id: v.id })), anchor: { index: 3, start: END } }, data, t), got = place(L, old, t); assert.equal(got[0], truth[0]); assert.ok(Math.abs(got[1] - truth[1]) < 2); }
  assert.ok(Math.abs(L.trial.at - (START + NEWLOOP)) < 2000);
});
test("pressing the start 14 minutes late still finds the switch; much later it only pauses", async () => {
  const s = setup(); await s.press("lst:0", START + SEEN + 6 * 60000); assert.equal(s.get("press").start, START); assert.equal(s.live().mode, "observing");
  const q = setup(), m = await q.press("lst:0", START + SEEN - 40 * 60000); assert.match(m.content, /沒辦法判斷/); assert.equal(q.live().active, true); assert.equal(q.get("press"), null);
});
test("next loop: played again, played no more, and nobody listening", async () => {
  for (const kind of ["unknown", "back", "ask"]) {
    const s = setup(); await applied(s); const n = s.sent.length, T = s.live().trial.at; s.at(T + 60000); await s.api.planWatch(s.env); assert.equal(s.sent.length, n);
    if (kind !== "ask") s.put("fpNow", kind === "unknown" ? { unknown: true, bt: T + 300000, sent: T + 300000 } : { id: 4, at: 300, bt: T + 300000, sent: T + 300000, verified: true, base: s.live().base });
    s.at(T + 11 * 60000); await s.api.planWatch(s.env); assert.equal(s.sent.length, n + 1);
    assert.match(s.last().content, kind === "back" ? /沒有再出現/ : /看一眼/); await s.api.planWatch(s.env); assert.equal(s.sent.length, n + 1, "asked once per loop");
    const [yes, no] = s.ids(s.last());
    if (kind !== "back") { assert.equal(s.live().sure, undefined, "not recognised says nothing about which video it is, or how long"); await s.press(yes, T + 20 * 60000); assert.equal(s.live().trial, undefined); assert.ok(s.live().list.some(x => x.n != null)); continue; }
    await s.press(no, T + 20 * 60000); const L = s.live(); assert.equal(L.list.length, N); assert.ok(!L.list.some(x => x.n != null)); assert.deepEqual([L.trial, L.back], [undefined, true]);
    const p = place(L, old, T + 100000); assert.equal(p[0], 4); assert.ok(Math.abs(p[1] - 100) < 1);
  }
});
test("an unanswered question comes back next loop, four times at most", async () => {
  const s = setup(); await applied(s); const n = s.sent.length, T = s.live().trial.at; for (let k = 0; k < 6; k++) { s.at(T + k * NEWLOOP + 11 * 60000); await s.api.planWatch(s.env); } assert.equal(s.sent.length - n, 4);
});
test("the insertion was missed: choosing the video that just started shifts the schedule", async () => {
  const s = setup(); s.at(END + SEEN); const rows = await s.api.reportButtons(s.env), menu = rows[1].components[0]; assert.equal(menu.options.length, 25);
  const o = menu.options.find(x => x.label.startsWith("#4 ")); assert.ok(o); const m = await s.press(menu.custom_id, END + SEEN + 800, [o.value]); assert.match(m.content, /晚 13:0[67]/);
  await s.press(s.ids(m)[0], END + 60000); const L = s.live(), p = place(L, old, END + 200000); assert.equal(p[0], 4); assert.ok(Math.abs(p[1] - 200) < 1.5); assert.equal(L.shift, true); assert.equal(L.trial, undefined);
});
// base: the data.json the observer page has its numbers from
const obs = (extra = {}) => ({ base: [old.renumbered || "", old.videos.length, old.anchor.start].join("|"), key: "a", stage: "trial", list: [...old.videos.slice(0, 2).map(v => ({ id: v.id })), { n: 1, len: LEN, title: "リハ" }, ...old.videos.slice(2).map(v => ({ id: v.id }))], anchor: { index: 3, start: END }, loop_s: data.loop, sheet: "s", trial: { at: START + NEWLOOP, alt: 2, heard: "new", len: LEN }, ...extra });
test("observer: one DM per change, applied with one press; a whole loop from the page does not end the trial", async () => {
  const s = setup(); s.at(END + 400000); assert.ok((await s.api.observerPlan(s.env, obs(), END + 400000)).plan); assert.equal(s.sent.length, 1); assert.match(s.last().content, /リハ/);
  assert.equal((await s.api.observerPlan(s.env, obs(), END + 400000)).duplicate, true); assert.equal(s.sent.length, 1);
  await s.press(s.ids(s.last())[0], END + 500000); assert.equal(s.live().trial.old.length, N);
  s.at(END + NEWLOOP); assert.equal((await s.api.observerPlan(s.env, obs({ key: "b", stage: "full", trial: undefined }), END + NEWLOOP)).same, true);
  // that loop can be over before the radio comes to the changed place again (r7, P1-1): it is no second hearing
  assert.ok(s.live().trial); assert.equal(s.live().sure, undefined); assert.equal(s.sent.length, 1);
});
test("observer: a failed DM is sent again, unknown numbers are refused", async () => {
  const s = setup(); s.at(END); s.w.down = true; s.setData(old); const bad = obs(); bad.list = [...bad.list, { id: 777 }]; assert.match((await s.api.observerPlan(s.env, bad, END)).error, /unknown/);
  s.ctx.fetch = (f => async (u, o) => String(u).includes("discord.com") ? new Response("{}", { status: 500 }) : f(u, o))(s.ctx.fetch); await assert.rejects(s.api.observerPlan(s.env, obs(), END)); assert.equal(s.get("chg:plan:a"), null);
});
test("an overhaul (many new, moved and removed videos) is applied from a whole loop", async () => {
  const s = setup(); s.at(END); const v = old.videos.map(x => ({ id: x.id })), list = [{ n: 1, len: 2593 }, ...v.slice(20, 60).reverse(), ...v.slice(0, 15), { n: 2, len: 240 }, { n: 3, len: 300 }];
  await s.api.observerPlan(s.env, obs({ key: "big", stage: "full", list, anchor: { index: 0, start: END }, trial: undefined }), END); await s.press(s.ids(s.last())[0], END + 1000); assert.equal(s.live().list.length, 58); assert.equal(s.live().trial, undefined);
});
test("a second change after an applied list pauses the site and replaces the old plan", async () => {
  const s = setup(); s.at(END); await s.api.observerPlan(s.env, obs(), END); const first = s.ids(s.last())[0]; await s.press(first, END + 1000);
  const two = obs({ key: "c" }); two.list = [...two.list.slice(0, 10), { n: 2, len: 100 }, ...two.list.slice(10)]; two.trial = { at: END + 9e6, alt: 9, heard: "new", len: 100 }; s.at(END + 9000); await s.api.observerPlan(s.env, two, END + 9000);
  assert.equal(s.live().mode, "observing"); const m = await s.press(first, END + 9500); assert.match(m.content, /取代/); assert.equal(s.live().mode, "observing");
});
test("decline, double press, cancel and an impossible length change nothing on the site", async () => {
  const s = setup(); s.at(END); await s.api.observerPlan(s.env, obs(), END); const [ok, no] = s.ids(s.last()); await s.press(no, END); assert.equal(s.live(), null); assert.match((await s.press(ok, END)).content, /先不要/);
  const q = setup(); await q.press("lst:0", START + SEEN + 5000); const [end, cancel] = q.ids(q.last()); assert.match((await q.press(end, START + SEEN + 6000)).content, /不合理/); assert.match((await q.press(cancel, START + SEEN + 7000)).content, /過期/); assert.equal(q.live().mode, "observing");
});
test("data.json carries the list: the Worker lets go of it and says so once; unwritten for 36 h: one warning", async () => {
  const s = setup(); await applied(s); const L = s.live(); s.put("liveList", { ...L, trial: undefined }); s.setData(old); s.at(L.confirmed_at + 37 * 3600e3); let n = s.sent.length; await s.api.planWatch(s.env); await s.api.planWatch(s.env); assert.equal(s.sent.length, n + 1); assert.match(s.last().content, /36 小時/);
  s.setData({ ...data, list_confirmed: new Date(L.confirmed_at).toISOString() }); s.at(L.confirmed_at + 38 * 3600e3); await s.api.liveNow(s.env); assert.equal(s.live().active, false); n = s.sent.length; await s.api.planWatch(s.env); await s.api.planWatch(s.env); assert.equal(s.sent.length, n + 1); assert.match(s.last().content, /已寫進/);
});
const rep = (s, visitor, ip, body) => s.api.visitorReport(new Request("https://w/api/report", { method: "POST", headers: { "CF-Connecting-IP": ip }, body: body || JSON.stringify({ visitor, video: 4 }) }), s.env);
test("visitor reports: three different networks make one DM, no address is stored", async () => {
  const s = setup(); s.at(END); await rep(s, "visitor-aaa", "1.1.1.1"); await rep(s, "visitor-aaa", "9.9.9.9"); await rep(s, "visitor-bbb", "1.1.1.1"); await rep(s, "visitor-ccc", "2.2.2.2"); assert.equal(s.sent.length, 0);
  await rep(s, "visitor-ddd", "3.3.3.3"); assert.equal(s.sent.length, 1); assert.match(s.last().content, /3 位訪客/); await rep(s, "visitor-eee", "4.4.4.4"); assert.equal(s.sent.length, 1);
  assert.ok(!JSON.stringify(s.db.prepare("SELECT * FROM sync_reports").all()).includes("1.1.1.1")); assert.equal((await rep(s, "x", "5.5.5.5")).status, 400); assert.equal((await rep(s, "", "5.5.5.5", "x".repeat(400))).status, 400);
  const q = setup(); q.at(END); q.put("liveList", { active: true, mode: "observing", updated: 1 }); for (const k of [1, 2, 3, 4]) await rep(q, "visitor-" + k + k + k, k + ".1.1.1"); assert.equal(q.sent.length, 0);
});
test("observer: two changes in one loop: neither the page nor a press settles the later one alone", async () => {
  const s = setup(); s.at(END); const two = obs({ key: "two" }), first = two.list; two.list = [...first.slice(0, 10), { n: 2, len: 100 }, ...first.slice(10)]; two.loop_s = data.loop + 100; two.trial = { at: END + 9e6, alt: 10, heard: "new", len: 100, old: first };
  assert.equal((await s.api.observerPlan(s.env, { ...two, key: "bad", trial: { ...two.trial, old: [{ id: 999 }] } }, END)).error, "trial list");
  await s.api.observerPlan(s.env, two, END); await s.press(s.ids(s.last())[0], END + 1000); const L = s.live(); assert.equal(L.list.length, N + 2); assert.deepEqual([L.sure, L.trial.by, L.trial.old.length, L.trial.places.length], [undefined, "listener", N, 2], "both are heard again, not only the later one");
  const T = END + 9e6, n = s.sent.length; s.put("fpNow", { id: first[10].id, at: 60, bt: T + 60000, sent: T + 60000, verified: true, base: L.base }); s.at(T + 11 * 60000); await s.api.planWatch(s.env); assert.equal(s.sent.length, n); assert.deepEqual(s.live(), L, "left to the listener");
});
