// Lists that the listener heard and that are used without a press, with the real times of 2026-12-24: the new video went in
// after #2 at 20:38:35.6 Taiwan time and lasted 786.4 s. As in list-plan.test.cjs, data.json's own #3 to #6 play its part.
const test = require("node:test"), assert = require("node:assert/strict");
// a fixed list: these tests do not follow data.json
const { worker } = require("./worker-fixture.cjs"), real = require("./list-2026-12-25.json");
const len = v => v.radio_duration || v.duration, clone = x => JSON.parse(JSON.stringify(x)), H = 3600e3;
const START = Date.parse("2026-12-24T12:38:35.600Z"), LEN = 786.4, END = START + LEN * 1000;
const old = clone(real); old.videos = old.videos.filter(v => !(v.key > 65 && v.key <= 69)); { const no = new Map(old.videos.map((v, i) => [v.id, i + 1])); old.videos.forEach(v => { v.id = no.get(v.id); }); }
old.loop = +old.videos.reduce((a, v) => a + len(v), 0).toFixed(3); old.anchor = { video_id: 3, start: new Date(START).toISOString(), basis: "broadcast" }; old.list_confirmed = "2026-12-03T00:00:00Z"; old.renumbered = "2026-12-03";
const N = old.videos.length, LOOP = (old.loop + LEN) * 1000, base = D => [D.renumbered || "", D.videos.length, D.anchor.start].join("|");
const snow = ms => String((BigInt(Math.round(ms)) - 1420070400000n) << 22n), ids = D => D.videos.map(v => ({ id: v.id }));
function setup(D = old) {
  const w = worker(), sent = []; w.D = clone(D); w.ctx.console = { log() {}, error() {} }; Object.assign(w.env, { NOTIFY_USER_ID: "owner", OBSERVER_TOKEN: "t", DISCORD_TOKEN: "x" });
  w.ctx.fetch = async (u, o) => { u = String(u); if (u.includes("data.json")) return Response.json(w.D); if (u.includes("discord.com")) { if (w.down) return new Response("{}", { status: 500 }); sent.push(o && o.body ? JSON.parse(o.body) : {}); return Response.json({ id: String(sent.length) }); } return new Response("{}", { status: 404 }); };
  w.db.prepare("INSERT INTO state (k, v) VALUES ('dmChannel', 'c')").run();
  const get = k => { const r = w.db.prepare("SELECT v FROM state WHERE k = ?").get(k); return r ? JSON.parse(r.v || "null") : null; }, at = ms => { w.ctx.now = Math.round(ms); };
  const say = async (body, ms, { token = "t", origin = "http://localhost:8027" } = {}) => { at(ms); const r = await w.api.default.fetch(new Request("https://w/observer/listener", { method: "POST", headers: { Authorization: "Bearer " + token, Origin: origin }, body: JSON.stringify({ base: base(w.D), ...body }) }), w.env); return { status: r.status, cors: r.headers.get("Access-Control-Allow-Origin"), ...await r.json() }; };
  const buttons = m => (m.components || []).flatMap(r => r.components).map(b => b.custom_id), press = (id, ms) => { at(ms); const [k, x] = id.split(":"); return w.api.listButton(w.env, { id: snow(ms), message: { content: "" }, data: { custom_id: id } }, k, x); };
  const minute = async ms => { at(ms); await w.api.default.scheduled({ scheduledTime: Math.round(ms) }, w.env, { waitUntil: p => w.busy = p }); await w.busy; };
  const site = async ms => { at(ms); return (await w.api.default.fetch(new Request("https://w/api/live"), w.env)).json(); };
  return { w, sent, get, at, say, buttons, press, minute, site, live: () => get("liveList"), last: () => sent.at(-1), text: () => sent.at(-1).content, setData: d => { w.D = clone(d); } };
}
// what a list in use says is on at t: [id or "new", seconds in]
const place = (L, D, t) => { const l = x => x.len > 0 ? x.len : len(D.videos.find(v => v.id === x.id)), all = L.list.reduce((a, x) => a + l(x), 0); let p = (t - L.anchor.start) / 1000; for (let k = 0; k < L.anchor.index; k++) p += l(L.list[k]); p = (p % all + all) % all; for (const x of L.list) { if (p < l(x)) return [x.id ?? "new", p]; p -= l(x); } };
const newList = (D = old) => [...ids(D).slice(0, 2), { n: 1, len: LEN, cuts: [0, 481.4, 589.6] }, ...ids(D).slice(2)], loopS = (L, D = old) => +L.reduce((a, x) => a + (x.n != null ? x.len : len(D.videos[x.id - 1])), 0).toFixed(2);
// the first video of the list, one loop after the change
const first = START + LOOP - (len(old.videos[0]) + len(old.videos[1])) * 1000, READY = END + LOOP + 10 * 60000;
const plan = (over = {}) => { const list = over.list || newList(); return { event: "plan", run: "r1", key: over.key || "k1", last_ok: START - 9 * 60000, plan: { list, anchor: over.anchor || { index: 0, start: first }, loop_s: over.loop_s || loopS(list) } }; };
// without `until` the times cannot be moved on by themselves (when the place comes again is not known): paused, with a button
const moved = (s, over = {}) => s.say({ event: "moved", run: "r1", id: 3, start: END, eta: READY, ...over }, END + 15 * 60000);
// with it a provisional timetable is used at once; put = where the new video went in, when that is certain
const guessed = (s, over = {}, ms) => s.say({ event: "moved", run: "r1", id: 3, start: END, eta: READY, until: START + LOOP, ...over }, ms || END + 15 * 60000);
const third = START + 2 * LOOP;   // when the changed place comes for the third time: the second hearing after the list was applied

test("who may call: the right key and the listener's own page; the browser's permission question is answered", async () => {
  const s = setup(); assert.equal((await s.say({}, END, { token: "wrong" })).status, 401); const r = await s.say({}, END); assert.deepEqual([r.status, r.cors, r.ok, r.live], [200, "http://localhost:8027", true, null]); assert.notEqual((await s.say({}, END, { origin: "https://evil.example" })).cors, "https://evil.example");
  assert.equal((await s.say({ event: "nonsense" }, END)).status, 400); assert.equal((await s.say({ event: "moved", run: "x", base: "other" }, END)).status, 409); assert.equal(s.live(), null); assert.equal(s.sent.length, 0);
});
test("12-24 without a press: paused, the new list on the site by itself, heard again, in data.json", async () => {
  const s = setup(); await moved(s); assert.equal(s.live().mode, "observing"); assert.match(s.text(), /#3 .*晚 13:06/s); assert.match(s.text(), /自動套用/); await moved(s); assert.equal(s.sent.length, 1, "told once");
  // while it is paused the website still learns what is on
  await s.say({ now: { id: 7, at: 12, bt: END + 3 * H, verified: true } }, END + 3 * H); assert.equal((await s.site(END + 3 * H + 1000)).now.id, 7);
  const r = await s.say(plan(), READY); assert.equal(r.applied, READY); const L = s.live(); assert.deepEqual([L.mode, L.auto, L.by], ["confirmed", "list", "listener"]); assert.equal(s.sent.length, 2);
  assert.match(s.text(), /自動套用到網站/); assert.match(s.text(), /新增：新影片 1，接在 #2 .*長 13:06（可能不只一支）/); assert.doesNotMatch(s.text(), /不再播|換位置/); assert.match(s.text(), new RegExp(`共 ${N + 1} 支`)); assert.deepEqual(s.buttons(s.last()), ["lun:" + READY]);
  assert.ok(Math.abs(L.trial.at - third) < 1500, "the same place in the next loop: off by " + (L.trial.at - third)); assert.ok(Math.abs(L.since - START) < 1500, "the moment of the change"); assert.equal(L.trial.old.length, N); assert.deepEqual(L.trial.places, [{ at: L.trial.at, alt: 2 }]);
  for (const h of [0.2, 3, 9]) { const p = place(L, old, END + LOOP + h * H), q = place({ list: newList(), anchor: { index: 3, start: END } }, old, END + LOOP + h * H); assert.equal(p[0], q[0]); assert.ok(Math.abs(p[1] - q[1]) < 1.5); }
  assert.deepEqual([(await s.say(plan(), READY + 60000)).applied, s.sent.length], [READY, 2], "sent twice, done once");
  // nobody is asked at the changed place; the listener answers
  for (const m of [5, 11, 40, 90]) { await s.say({}, third + (m - 1) * 60000); await s.minute(third + m * 60000); } assert.equal(s.sent.length, 2); await s.say({ event: "heard", id: READY, result: "same" }, third + 95 * 60000); assert.equal(s.live().trial, undefined); assert.equal(s.sent.length, 2);
  // the computer writes data.json
  const D = clone(old); D.videos.splice(2, 0, { id: 0, key: 99, title: "x", duration: 786, radio_duration: LEN, tracks: [] }); D.videos.forEach((v, i) => { v.id = i + 1; }); Object.assign(D, { list_confirmed: new Date(READY).toISOString(), renumbered: "2026-12-25", anchor: { video_id: 4, start: new Date(END).toISOString(), basis: "broadcast" } });
  s.setData(D); await s.minute(third + 110 * 60000); assert.equal(s.live().active, false); await s.minute(third + 111 * 60000); await s.minute(third + 112 * 60000); assert.equal(s.sent.length, 3); assert.match(s.text(), /已寫進 data\.json 並部署/); assert.deepEqual(s.buttons(s.last()), ["lun:" + READY]);
});
test("played only once: the site goes back by itself, on time", async () => {
  const s = setup(); await moved(s); await s.say(plan(), READY); const T = third + 20 * 60000, e = place({ list: ids(old), anchor: { index: 2, start: third } }, old, T); await s.say({ event: "heard", id: READY, result: "back", video: e[0], start: T - e[1] * 1000 }, T + 30000);
  const L = s.live(); assert.deepEqual([L.list.length, L.back, L.trial, L.auto], [N, true, undefined, "time"]); assert.match(s.text(), /只播了一次/); const p = place(L, old, T + 5 * H), q = place({ list: ids(old), anchor: { index: 2, start: third } }, old, T + 5 * H); assert.equal(p[0], q[0]); assert.ok(Math.abs(p[1] - q[1]) < 0.01);
  assert.equal((await s.say({ event: "heard", id: READY, result: "same" }, T + H)).over, true, "an answer about the list before is ignored");
});
test("undo before it is in data.json: the site as before, nothing by itself until data.json changes, and back again with one press", async () => {
  const s = setup(); await moved(s); await s.say(plan(), READY); const m = await s.press("lun:" + READY, READY + 60000); assert.equal(s.live().active, false); assert.match(m.content, /已還原/);
  assert.equal((await s.say({}, READY + 2 * H)).hold, true); await s.say({ event: "moved", run: "r2", id: 5, start: READY }, READY + 2 * H); assert.equal(s.live().active, false, "not paused again"); const n = s.sent.length;
  assert.equal((await s.say({ ...plan({ key: "k2" }), run: "r2" }, READY + 3 * H)).held, true); assert.equal(s.live().active, false); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /按過「還原」/); assert.equal((await s.say({ ...plan({ key: "k2" }), run: "r2" }, READY + 3 * H)).held, true); assert.equal(s.sent.length, n + 1);
  // apply again
  const q = setup(); await q.say(plan(), READY); const u = await q.press("lun:" + READY, READY + 60000), back = q.buttons(u)[0]; assert.match(back, /^lre:/); const r = await q.press(back, READY + 120000); assert.match(r.content, /自動套用到網站/); assert.equal(q.live().list.length, N + 1); assert.equal(q.live().trial.old.length, N); assert.equal((await q.say({}, READY + H)).hold, undefined);
  // data.json changes: the hold is over
  const D = clone(old); D.renumbered = "2026-12-30"; s.setData(D); assert.equal((await s.say({}, READY + 5 * H)).hold, undefined);
});
test("undo after it is in data.json: the computer is asked, and the site says when it is done", async () => {
  const s = setup(); await s.say(plan(), READY); await s.say({ event: "heard", id: READY, result: "same" }, third + H); const D = clone(old); D.list_confirmed = new Date(READY).toISOString(); D.renumbered = "2026-12-25"; s.setData(D); await s.minute(third + 2 * H); await s.minute(third + 2 * H + 60000);
  const T = third + 3 * H, m = await s.press("lun:" + READY, T); assert.match(m.content, /已記下/); assert.equal((await s.site(T)).undo, T); assert.equal((await s.say({}, T + 60000)).hold, true); const n = s.sent.length; await s.minute(T + 11 * 60000); assert.equal(s.sent.length, n, "not yet");
  s.setData(old); await s.minute(T + 21 * 60000); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /都已改回/); assert.equal(s.live().undo, undefined); await s.minute(T + 22 * 60000); assert.equal(s.sent.length, n + 1); assert.equal((await s.say({}, T + H)).hold, true, "still held: data.json is the earlier one"); s.setData({ ...old, renumbered: "2026-12-31" }); assert.equal((await s.say({}, T + 2 * H)).hold, undefined);
});
test("after an undo: another list waits for a press, the times of the list before are set again by themselves", async () => {
  const s = setup(); await s.say(plan(), READY); await s.press("lun:" + READY, READY + 60000); assert.equal(s.live().active, false); const n = s.sent.length;
  const other = { ...plan(), key: "k2" }; assert.equal((await s.say(other, READY + 13 * H)).held, true); assert.match(s.text(), /你按過「還原」/); assert.deepEqual(s.buttons(s.last()).map(x => x.slice(0, 3)), ["lok", "lno"]); await s.say(other, READY + 13 * H + 60000); assert.equal(s.sent.length, n + 1, "told once"); assert.equal(s.live().active, false);
  const back = plan({ list: ids(old), anchor: { index: 0, start: READY + 20 * H }, loop_s: old.loop }); back.key = "k3"; const r = await s.say(back, READY + 26 * H); assert.equal(r.applied, READY + 26 * H); assert.equal(s.live().auto, "time"); assert.match(s.text(), /時間重新對準/); assert.equal((await s.site(READY + 26 * H + 1000)).anchor.start, READY + 20 * H);
});
test("the times move on by themselves until the changed place comes again, and say that they are provisional", async () => {
  const s = setup(); await guessed(s); assert.deepEqual(s.buttons(s.last()), []); assert.match(s.text(), /暫定時刻表.*晚 13:06.*只平移時間/s); assert.equal((await s.site(END + 15 * 60000)).provisional, 1); let L = s.live(); assert.deepEqual([L.mode, L.shift, L.by], ["confirmed", true, "listener"]); const p = place(L, old, END + 4 * H), q = place({ list: newList(), anchor: { index: 3, start: END } }, old, END + 4 * H); assert.equal(p[0], q[0]); assert.ok(Math.abs(p[1] - q[1]) < 1);
  await s.minute(START + LOOP - 60000); assert.equal(s.live().mode, "confirmed"); await s.minute(START + LOOP + 60000); assert.equal(s.live().mode, "observing"); await s.say(plan(), READY); assert.equal(s.live().list.length, N + 1); assert.equal(s.live().prev, undefined);
  // the times moved on, then another change: paused again, told once more
  const t = setup(); await guessed(t); const n = t.sent.length; await t.say({ event: "moved", run: "r1", id: 20, start: END + 5 * H }, END + 5 * H + 60000); assert.equal(t.live().mode, "observing"); assert.equal(t.sent.length, n + 1); assert.match(t.text(), /不只一處/); assert.deepEqual(t.buttons(t.last()), []);
});
test("a provisional timetable with the new video in its place: as the whole loop has it, and never in data.json", async () => {
  const s = setup(), T = START + 13 * 60000; await s.say({ event: "moved", run: "r1", unknown: true, last_ok: START - 9 * 60000, eta: READY }, T); assert.equal(s.live().mode, "observing");
  const r = await guessed(s, { put: START }); assert.equal(r.live.provisional, 1); let L = s.live(); assert.deepEqual([L.mode, L.provisional, L.shift, L.sure, L.trial, L.list.length], ["confirmed", 1, true, undefined, undefined, N + 1]); assert.match(s.text(), /播完了，接著播 #3 .*新影片：接在 #2 .*長 13:06/s); assert.doesNotMatch(s.text(), /沒有播/);
  for (const h of [.5, 3, 9, 14, 20, 27]) { const p = place(L, old, END + h * H), q = place({ list: newList(), anchor: { index: 3, start: END } }, old, END + h * H); assert.equal(p[0], q[0], h + " h"); assert.ok(Math.abs(p[1] - q[1]) < 1); }
  // it does not end at the changed place, and the whole loop replaces it: that is the first hearing
  await s.minute(START + LOOP + 60000); assert.equal(s.live().mode, "confirmed"); assert.equal((await s.say(plan(), READY)).applied, READY); L = s.live(); assert.deepEqual([L.provisional, L.shift, L.sure, L.trial.old.length], [undefined, undefined, undefined, N]); assert.match(s.text(), /自動套用到網站/);
  // the loop breaks off and nothing comes any more: not for ever
  const q = setup(); await guessed(q, { put: START }); await q.minute(END + 35 * H); assert.equal(q.live().mode, "confirmed"); await q.minute(END + 37 * H); assert.equal(q.live().mode, "observing");
});
test("a provisional timetable: videos that were not played are left out; a place that cannot be is not used", async () => {
  const s = setup(), t = END + 5000; await guessed(s, { put: START, id: 7, start: t }); let L = s.live(); assert.deepEqual(L.list.slice(0, 4).map(x => x.id ?? "new"), [1, 2, "new", 7]); assert.equal(L.list.length, N - 3); assert.match(s.text(), /沒有播：#3 .*#6 /s); assert.deepEqual(place(L, old, t + 1000).map(Math.round), [7, 1]);
  // not where a video ended; more than eight gone: only the times
  for (const over of [{ put: START + 20000 }, { put: START, id: 13 }]) { const q = setup(); await guessed(q, over); L = q.live(); if (L.mode === "confirmed") assert.equal(L.list.length, N); }
  // at the end of the list
  const q = setup(), e = START - (len(old.videos[0]) + len(old.videos[1])) * 1000; await guessed(q, { put: e - len(old.videos.at(-1)) * 1000, id: 1, start: e, until: e + LOOP }); L = q.live(); if (L.mode === "confirmed") { assert.equal(L.list.at(-1).n, 1); assert.equal(L.list.at(-2).id, N - 1); assert.equal(place(L, old, e + 1000)[0], 1); }
});
test("the second mismatch hides a provisional timetable, and there is none again in that loop", async () => {
  for (const wrong of [{ start: END + 6000, put: undefined }, { unknown: true, id: undefined, start: undefined }, { id: 20 }]) {
    const s = setup(); await guessed(s, { put: START }); const n = s.sent.length; await guessed(s, {}, END + 20 * 60000); assert.equal(s.live().provisional, 1, "on time"); assert.equal(s.sent.length, n);
    await guessed(s, wrong, END + H); assert.equal(s.live().mode, "observing"); assert.equal(s.live().provisional, undefined); assert.match(s.text(), /暫定時刻表又對不上/); assert.equal(s.sent.length, n + 1);
    await guessed(s, { start: END + 9000 }, END + 2 * H); assert.equal(s.live().mode, "observing"); await guessed(s, { run: "r2", start: END + 9000, until: END + 20 * H }, END + 3 * H); assert.equal(s.live().mode, "observing", "another run in the same loop"); await guessed(s, { run: "r3", start: END + 9000, until: END + 30 * H, eta: END + 30 * H }, END + 15 * H); assert.equal(s.live().provisional, 1, "a loop later");
  }
});
test("no provisional timetable over a pause by hand, after an undo, or when the place comes at once; a button instead, or nothing", async () => {
  const s = setup(); s.at(END); await s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name: "pause" }] } }, "zh-TW"); await guessed(s); assert.equal(s.live().manual, true); assert.match(s.buttons(s.last())[0], /^lok:/);
  const q = setup(); await guessed(q, { until: END + 20 * 60000 }); assert.equal(q.live().mode, "observing"); assert.match(q.buttons(q.last())[0], /^lok:/);
  const u = setup(); await u.say(plan(), READY); await u.press(u.buttons(u.last())[0], READY + 60000); await u.minute(READY + 120000); const was = JSON.stringify(u.live()), n = u.sent.length; await guessed(u, { eta: READY + 20 * H, until: READY + 9 * H }, READY + H); assert.equal(JSON.stringify(u.live()), was); assert.equal(u.sent.length, n);
});
test("a provisional timetable over a list that waits for its second hearing, and over the observer page's pause", async () => {
  // what was there before comes back when the loop says that nothing has changed
  const s = setup(); await s.say(plan(), READY); const was = s.live(), t = READY + H, e = place(was, old, t), k = was.list.findIndex(x => (x.id ?? "new") === e[0]); await s.say({ event: "moved", run: "r9", id: was.list[k + 1].id, start: t, eta: t + 14 * H, until: t + 13 * H }, t + 60000); assert.equal(s.live().provisional, 1); assert.equal(s.live().prev.confirmed_at, was.confirmed_at); await s.say({ event: "same", run: "r9" }, t + 14 * H); assert.equal(s.live().confirmed_at, was.confirmed_at); assert.ok(s.live().trial);
  // the page paused the website for something this loop does not disprove: paused again, as the page's own
  const q = setup(); q.at(END); await q.w.api.default.fetch(new Request("https://w/observer/live", { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ mode: "observing", since: END - 60000, facts: { news: 1 } }) }), q.w.env); assert.equal(q.live().mode, "observing"); await guessed(q); assert.equal(q.live().provisional, 1); await q.say({ event: "same", run: "r1" }, READY); assert.equal(q.live().mode, "observing"); assert.equal(q.live().provisional, undefined); assert.equal(q.live().by, undefined);
});
test("a provisional timetable and the observer page: its list does not pause it while both have the same on, and a cleared change does not end it", async () => {
  const s = setup(), t = END + 20 * 60000, page = async (body, ms, p = "plan") => { s.at(ms); return (await s.w.api.default.fetch(new Request("https://w/observer/" + p, { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ base: base(s.w.D), ...body }) }), s.w.env)).json(); };
  // its plan waits for a press already: that does not hold the timetable back
  const trial = { at: START + LOOP, old: ids(old), alt: 2, heard: "new", len: LEN }, list = newList(); await page({ key: "a", stage: "trial", list, anchor: { index: 3, start: END }, loop_s: loopS(list), trial }, t - 60000); await guessed(s, {}, t); assert.equal(s.live().provisional, 1);
  await page({ mode: "observing", since: START, facts: { news: 1 } }, t + 60000, "live"); await page({ active: false }, t + 70000, "live"); assert.equal(s.live().provisional, 1);
  await page({ key: "b", stage: "trial", list, anchor: { index: 3, start: END + 2000 }, loop_s: loopS(list), trial }, t + 120000); assert.equal(s.live().provisional, 1); assert.match(s.buttons(s.last())[0], /^lok:/);
  await page({ key: "c", stage: "trial", list, anchor: { index: 3, start: END + 60000 }, loop_s: loopS(list), trial }, t + 180000); assert.equal(s.live().mode, "observing");
});
test("times moved on with a button: heard as right they stay, whoever moved them; the next change pauses again", async () => {
  // the listener's own button, and the listener starting over with the same run
  const s = setup(); await moved(s); await s.press(s.buttons(s.last())[0], END + 16 * 60000); const n = s.sent.length; await moved(s); assert.equal(s.live().shift, true); assert.equal(s.sent.length, n);
  await moved(s, { start: END + 100000 }); assert.equal(s.live().mode, "observing"); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /變動不只一處/); assert.deepEqual(s.buttons(s.last()), []);
  // moved on by hand from the phone before the listener noticed
  for (const [off, stays] of [[0, true], [60000, false]]) { const q = setup(); await q.minute(END); q.at(END + 60000); const c = await q.w.api.currentList(q.w.env), menu = (await q.w.api.reportButtons(q.w.env))[1].components[0], r = await q.w.api.listButton(q.w.env, { id: snow(END + 15000), message: { content: "" }, data: { custom_id: menu.custom_id, values: ["2"] } }, "lsh", menu.custom_id.slice(4)); await q.press(q.buttons(r)[0], END + 90000);
    assert.equal(q.live().shift, true); assert.notEqual(q.live().by, "listener"); const k = q.sent.length; await moved(q, { start: END + off }); assert.equal(q.sent.length, k + 1); assert.equal(q.live().mode, stays ? "confirmed" : "observing"); if (stays) { assert.match(q.text(), /照你平移過的時間/); assert.deepEqual(q.buttons(q.last()), []); }
    const x = await q.say(plan(), READY); assert.equal(x.applied, READY); assert.equal(q.live().shift, undefined); assert.equal(q.live().list.length, N + 1); }
});
test("a list applied from the phone while the listener is on it: not paused again, and confirmed by the loop", async () => {
  const s = setup(), T = START + 5 * 60000; s.at(T); await s.press("lst:0", START + 15000); await s.press(s.buttons(s.last())[0], END + 17000); const p = s.get("plan"); await s.press("lok:" + p.id, END + 60000); const l = s.live(); assert.equal(l.mode, "confirmed"); assert.ok(l.trial); assert.ok(Math.abs(l.list[2].len - LEN) <= 3); const n = s.sent.length;
  await moved(s); assert.equal(s.live().mode, "confirmed", "the site is right"); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /也聽到變動了.*你套用的清單/s); assert.deepEqual(s.buttons(s.last()), []); await moved(s); assert.equal(s.sent.length, n + 1);
  // the listener's loop went over the changed place again
  const r = await s.say({ ...plan(), heard: [END + 5 * 60000, READY - 60000] }, READY); assert.equal(r.applied, READY); assert.equal(s.live().trial, undefined); assert.equal(s.live().list[2].len, LEN); assert.equal(s.live().auto, "list"); assert.match(s.text(), /新清單已確認/); assert.deepEqual(s.buttons(s.last()), ["lun:" + READY]);
  await s.press("lun:" + READY, READY + 60000); assert.equal(s.live().active, false);
  // it did not: the second hearing is still to come
  const q = setup(); await q.press("lst:0", START + 15000); await q.press(q.buttons(q.last())[0], END + 17000); await q.press("lok:" + q.get("plan").id, END + 60000); await q.say({ ...plan(), heard: [START + LOOP + 3600e3, READY] }, READY); assert.ok(q.live().trial); assert.equal(q.live().list[2].len, LEN); assert.match(q.text(), /下一輪再聽到一次/);
  // the next change comes while that list is in use
  const u = setup(); await u.press("lst:0", START + 15000); await u.press(u.buttons(u.last())[0], END + 17000); await u.press("lok:" + u.get("plan").id, END + 60000); await moved(u); await u.say({ event: "moved", run: "r1", id: 9, start: END + 5 * H, eta: READY }, END + 5 * H + 60000); assert.equal(u.live().mode, "observing"); assert.match(u.text(), /變動不只一處/);
});
test("a false alarm: the schedule comes back; one that never paused the site is not mentioned", async () => {
  const s = setup(); await moved(s); await s.say({ event: "same", run: "r1" }, READY); assert.equal(s.live().active, false); assert.match(s.text(), /沒有變/); const q = setup(); await q.say({ event: "same", run: "r9" }, READY); assert.equal(q.sent.length, 0); assert.equal(q.live(), null);
  // paused by hand: the listener leaves that alone
  const m = setup(); m.at(END); await m.w.api.cmdRadio(m.w.env, { user: { id: "owner" }, data: { options: [{ name: "pause" }] } }, "zh-TW"); await moved(m); await m.say({ event: "same", run: "r1" }, READY); assert.equal(m.live().mode, "observing"); assert.equal(m.live().manual, true);
});
test("the same list, a few seconds late: only the times are set again", async () => {
  const s = setup(), T = END + 40 * H, e = place({ list: ids(old), anchor: { index: 2, start: START } }, old, T), at0 = T - e[1] * 1000 + 3400, index = e[0] - 1; await s.say(plan({ list: ids(old), loop_s: old.loop, anchor: { index, start: at0 } }), T + H);
  const L = s.live(); assert.deepEqual([L.auto, L.trial, L.list.length], ["time", undefined, N]); assert.match(s.text(), /晚 3\.4 秒/); const q = setup(); await q.say(plan({ list: ids(old), loop_s: old.loop, anchor: { index, start: at0 - 2000 } }), T + H); assert.equal(q.live(), null, "1.4 s is nothing"); assert.equal(q.sent.length, 0);
});
test("an overhaul: many new, gone and moved videos", async () => {
  const s = setup(), v = ids(old), list = [...v.slice(0, 15), { n: 1, len: 2593, cuts: [0] }, { n: 2, len: 240, cuts: [0] }, ...v.slice(30, 60), ...v.slice(15, 20)]; await s.say(plan({ list, anchor: { index: 0, start: READY - 9 * H } }), READY);
  const t = s.text(); assert.equal(s.live().list.length, list.length); assert.match(t, /新增：新影片 1，接在 #15 /); assert.match(t, /不再播：#21 /); assert.match(t, /另外 1\d 支/); assert.match(t, /換位置：#16 .*接在 #60 /); assert.ok(t.length < 1900); assert.ok(s.live().trial.at > READY);
});
test("a video nobody knows has been on for a while: paused and told, and told once more when it is over", async () => {
  const s = setup(), T = START + 13 * 60000; await s.say({ event: "moved", run: "u", unknown: true, last_ok: START - 9 * 60000, eta: READY }, T); assert.equal(s.live().mode, "observing"); assert.match(s.text(), /沒聽過的影片/); assert.match(s.text(), /對得上是 12\/24 20:29/); assert.deepEqual(s.buttons(s.last()), []);
  await s.say({ now: { unknown: true, bt: T } }, T); assert.equal((await s.site(T + 1000)).now.unknown, true); await s.say({ event: "moved", run: "u", unknown: true, eta: READY }, T + 60000); assert.equal(s.sent.length, 1);
  await moved(s, { run: "u" }); assert.equal(s.sent.length, 2); assert.match(s.text(), /播完了.*晚 13:06/s); const b = s.buttons(s.last()); assert.match(b[0], /^lok:/); await moved(s, { run: "u" }); assert.equal(s.sent.length, 2); await s.press(b[0], END + 20 * 60000); assert.equal(s.live().shift, true);
  // it was only an interruption
  const q = setup(); await q.say({ event: "moved", run: "u", unknown: true, eta: READY }, T); await q.say({ event: "same", run: "u" }, T + H); assert.equal(q.live().active, false); assert.match(q.text(), /清單沒有變/);
});
test("a known video that has another length by now", async () => {
  const s = setup(), short = len(old.videos[19]) - 30, L = ids(old); L[19] = { id: 20, len: short }; const r = await s.say(plan({ list: L, anchor: { index: 20, start: START }, loop_s: +(old.loop - 30).toFixed(2) }), READY); assert.equal(r.applied, READY); assert.match(s.text(), /長度改變：#20 .*4:01 → 3:31/); assert.doesNotMatch(s.text(), /新增|不再播|換位置/);
  const l = s.live(); assert.equal(l.auto, "list"); assert.equal(l.list[19].len, short); assert.equal(l.trial.places.length, 1); assert.equal(l.trial.alt, 19); assert.ok(Math.abs((l.trial.at - (START - short * 1000)) % ((old.loop - 30) * 1000)) < 5, "from the beginning of the video on");
  const p = place(L.length ? l : l, old, START + 3 * H), q = place({ list: L, anchor: { index: 20, start: START } }, old, START + 3 * H); assert.deepEqual(p, q); assert.equal((await s.site(READY + 1000)).list[19].len, short);
  await s.say({ event: "heard", id: READY, result: "back", video: 21, start: READY + 2 * H }, READY + 3 * H); assert.equal(s.live().list[19].len, undefined);
  assert.equal((await setup().say(plan({ list: L.map((x, i) => i === 19 ? { id: 20, len: 3 } : x), loop_s: +(old.loop - len(old.videos[19]) + 3).toFixed(2) }), READY)).status, 400);
});
test("lists that cannot be right are refused", async () => {
  const v = ids(old), bad = [plan({ list: [...v, { id: 999 }], loop_s: old.loop }), plan({ list: [...v, { id: 5 }] }), plan({ loop_s: 30000 }), plan({ anchor: { index: 0, start: READY + 9 * H } }), plan({ list: newList().slice(0, 9) }), plan({ list: [{ n: 1, len: 3 }, ...v] }), plan({ anchor: { index: 400, start: first } }), { event: "plan", run: "r", key: "x" }];
  const s = setup(); for (const b of bad) assert.equal((await s.say(b, READY)).status, 400); assert.equal(s.live(), null); assert.equal(s.sent.length, 0);
});
test("a second change before the first is in data.json", async () => {
  const s = setup(); await s.say(plan(), READY); const T = READY + 3 * H; await s.say({ event: "moved", run: "r2", id: 30, start: T - 60000 }, T); assert.equal(s.live().mode, "observing"); assert.equal(s.live().prev.list.length, N + 1);
  const two = newList(); two.splice(20, 0, { n: 2, len: 100, cuts: [0] }); await s.say({ ...plan({ list: two, key: "k2" }), run: "r2", last_ok: T - H }, T + 13 * H); const L = s.live(); assert.equal(L.list.length, N + 2); assert.match(s.text(), /新增：新影片 2/); assert.doesNotMatch(s.text(), /新影片 1，/); assert.equal(L.prev.list.length, N + 1); assert.equal(L.prev.prev, undefined);
  await s.press("lun:" + L.confirmed_at, T + 14 * H); assert.equal(s.live().list.length, N + 1, "undo goes one step back"); assert.equal(s.live().confirmed_at, READY);
});
test("Discord out of reach: the list is applied all the same and the message comes later, once", async () => {
  const s = setup(); s.w.down = true; await s.say(plan(), READY); assert.equal(s.live().mode, "confirmed"); await s.minute(READY + 60000); assert.equal(s.sent.length, 0); s.w.down = false; await s.minute(READY + 120000); await s.minute(READY + 180000); assert.equal(s.sent.length, 1); assert.match(s.text(), /自動套用到網站/); assert.deepEqual(s.buttons(s.last()), ["lun:" + READY]);
});
test("alarms: silent, back again, nothing recognised; the observer page may be closed", async () => {
  const s = setup(); await s.say({}, END); await s.minute(END + H); assert.equal(s.sent.length, 0); await s.minute(END + 2.1 * H); await s.minute(END + 9 * H); assert.equal(s.sent.length, 1); assert.match(s.text(), /短聽程式超過 2 小時/); await s.say({}, END + 10 * H); assert.equal(s.sent.length, 2); assert.match(s.text(), /恢復回報/);
  for (let k = 1; k <= 8; k++) { await s.say({ ok: false }, END + (10 + k / 2) * H); await s.minute(END + (10 + k / 2) * H + 60000); } assert.equal(s.sent.length, 3); assert.match(s.text(), /認不出/); await s.say({ ok: true }, END + 15 * H); assert.equal(s.sent.length, 4);
  const q = setup(); q.at(END); q.w.db.prepare("INSERT INTO state (k, v) VALUES ('obsBeat', ?)").run(String(END)); await q.say({}, END + 3 * H); await q.minute(END + 3 * H + 60000); assert.equal(q.sent.length, 0, "the listener has taken over"); assert.equal(q.w.db.prepare("SELECT v FROM state WHERE k='obsBeat'").get().v, "off");
});
test("a loop that gave no list, and a computer that cannot write data.json, are told", async () => {
  const s = setup(); await moved(s); for (let k = 0; k < 4; k++) await s.say({ event: "failed", run: "r1", why: "有幾段沒聽清楚" }, READY + k * 13 * H); assert.equal(s.sent.length, 3); assert.match(s.text(), /沒聽清楚/); assert.equal(s.live().mode, "observing");
  const w = { key: READY, state: "failed", why: "tests failed" }; await s.say({ writer: w }, READY); await s.say({ writer: w }, READY); assert.equal(s.sent.length, 4); assert.match(s.text(), /還沒寫進/);
  const q = setup(); await q.say(plan(), READY); await q.minute(READY + 37 * H); await q.minute(READY + 38 * H); assert.equal(q.sent.filter(m => /36 小時/.test(m.content)).length, 1);
});
test("the public endpoint does not show the list before; /radio status says what the listener does", async () => {
  const s = setup(); await s.say(plan(), READY); const L = await s.site(READY + 1000); assert.deepEqual(["prev" in L, "key" in L, L.mode], [false, false, "confirmed"]); s.at(READY + 1000); const t = await s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name: "status" }] } }, "zh-TW"); assert.match(t, /自動套用/); assert.match(t, /短聽程式最後回報/); assert.match(t, /再聽一次/);
});
test("a phone trial is left to the listener while it is running", async () => {
  const s = setup(); s.at(END); const T = START + LOOP; s.w.db.prepare("INSERT INTO state (k, v) VALUES ('liveList', ?)").run(JSON.stringify({ active: true, mode: "confirmed", base: base(old), confirmed_at: END, list: newList(), anchor: { index: 3, start: END }, loop_s: loopS(newList()), trial: { at: T, old: ids(old), alt: 2, heard: "new", len: LEN } }));
  await s.say({}, T + 10 * 60000); await s.minute(T + 12 * 60000); assert.equal(s.sent.length, 0); await s.say({ event: "heard", id: END, result: "same" }, T + 25 * 60000); assert.equal(s.live().trial, undefined);
  // while it hears a whole loop its list will answer that; when it does not listen at all, the maintainer is asked
  const q = setup(); await q.press("lst:0", START + 15000); await q.press(q.buttons(q.last())[0], END + 17000); await q.press("lok:" + q.get("plan").id, END + 60000); await moved(q); const n = q.sent.length, at = q.live().trial.at; await q.say({}, at + 3 * H); await q.minute(at + 3 * H + 60000); assert.equal(q.sent.length, n); await q.minute(at + 5 * H); assert.match(q.text(), /請幫忙看一眼|沒有回報/); await q.minute(at + 5 * H + 60000); assert.ok(q.sent.some(m => /請幫忙看一眼/.test(m.content)));
});
test("the observer page running as well: its reports change nothing that the listener did", async () => {
  const s = setup(), observer = async (path, body, ms) => { s.at(ms); const r = await s.w.api.default.fetch(new Request("https://w/observer/" + path, { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ base: base(old), ...body }) }), s.w.env); return { status: r.status, ...await r.json() }; };
  await s.say(plan(), READY); const list = s.live(), n = s.sent.length;
  // the same loop, begun with another video and cut into two: neither a pause nor a message
  const [a, b, x, ...rest] = newList(), cutUp = [...rest.slice(5), a, b, { ...x, len: 481.4 }, { n: 2, len: LEN - 481.4, cuts: [0] }, ...rest.slice(0, 5)];
  assert.equal((await observer("plan", { stage: "full", key: "o1", list: cutUp, anchor: { index: 0, start: READY }, loop_s: loopS(newList()) }, READY + 60000)).same, true); assert.equal((await observer("live", { active: true, mode: "observing", facts: {} }, READY + 60000)).kept, "confirmed"); assert.deepEqual([s.live().confirmed_at, s.sent.length], [READY, n]); assert.equal(list.trial.by, "listener"); assert.deepEqual(s.live(), list, "the same loop twice is not a second hearing");
  // both see a further change; the earlier list is not lost
  const q = setup(); await q.say(plan(), READY); await q.say({ event: "moved", run: "r2", id: 30, start: READY + H }, READY + 2 * H); q.at(READY + 2 * H); await q.w.api.default.fetch(new Request("https://w/observer/live", { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ active: true, mode: "observing", facts: { news: 1 } }) }), q.w.env); assert.equal(q.live().prev.list.length, N + 1);
});
test("what is noted for an undo stays when the observer page or /radio resume says all is well", async () => {
  const s = setup(); await s.say(plan(), READY); const D = clone(old); D.list_confirmed = new Date(READY).toISOString(); D.renumbered = "2026-12-25"; s.setData(D); await s.minute(READY + 60 * 60000); await s.press("lun:" + READY, READY + 70 * 60000); assert.equal(s.live().undo, READY + 70 * 60000);
  s.at(READY + 71 * 60000); await s.w.api.default.fetch(new Request("https://w/observer/live", { method: "POST", headers: { Authorization: "Bearer t" }, body: '{"active":false}' }), s.w.env); assert.equal(s.live().undo, READY + 70 * 60000); await s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name: "resume" }] } }, "zh-TW"); assert.equal(s.live().undo, READY + 70 * 60000);
  // a newer list came into data.json by hand meanwhile: nothing left to undo, and the listener may work again
  const n = s.sent.length; s.setData({ ...D, renumbered: "2026-12-26", list_confirmed: new Date(READY + 2 * H).toISOString() }); assert.equal((await s.say({}, READY + 2.9 * H)).hold, true); await s.minute(READY + 3 * H); assert.equal(s.live().undo, undefined); assert.equal((await s.say({}, READY + 3 * H)).hold, undefined); assert.equal(s.sent.length, n);
});
test("/radio resume while an automatic list is in use counts as an undo; the same list sent again is not announced", async () => {
  const s = setup(); await s.say(plan(), READY); s.at(READY + H); const t = await s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name: "resume" }] } }, "zh-TW"); assert.match(t, /不會再自動套用/); assert.equal(s.live().active, false); const n = s.sent.length; assert.equal((await s.say(plan(), READY + 2 * H)).held, true); assert.deepEqual([s.live().active, s.sent.length], [false, n]);
});
test("what is on now is only taken with the numbers of the data.json the website has", async () => {
  const s = setup(); await s.say({ now: { id: 5, at: 1, bt: END }, base: "older" }, END); assert.equal(s.get("fpNow"), null); await s.say({ now: { unknown: true, bt: END }, base: "older" }, END); assert.equal(s.get("fpNow").unknown, true); await s.say({ now: { id: 5, at: 1, bt: END } }, END); assert.equal(s.get("fpNow").id, 5);
});
test("over the web with the real addresses: a press on the message, and the browser's question first", async () => {
  const s = setup(); s.at(END); const o = await s.w.api.default.fetch(new Request("https://w/observer/listener", { method: "OPTIONS", headers: { Origin: "http://localhost:8027" } }), s.w.env); assert.deepEqual([o.status, o.headers.get("Access-Control-Allow-Origin")], [204, "http://localhost:8027"]); assert.match(o.headers.get("Access-Control-Allow-Headers"), /Authorization/);
});

// ---- after the review of 2026-12-29 ----
const observer = async (s, path, body, ms) => { s.at(ms); const r = await s.w.api.default.fetch(new Request("https://w/observer/" + path, { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ base: base(old), ...body }) }), s.w.env); return { status: r.status, ...await r.json() }; };
const sure = s => { const L = s.live(); return !!(L.active && L.mode === "confirmed" && !L.trial && L.sure); };   // what the program that writes data.json asks for
const less = (D, k) => { const L = ids(D); L.splice(k, 1); return L; };
// the list of READY in data.json, as the program on the computer writes it
const inData = key => { const D = clone(old); D.videos.splice(2, 0, { id: 0, key: 99, title: "x", duration: 786, radio_duration: LEN, tracks: [] }); D.videos.forEach((v, i) => { v.old_id = v.id || undefined; v.id = i + 1; }); return Object.assign(D, { list_confirmed: new Date(key).toISOString(), renumbered: "2026-12-25", anchor: { video_id: 4, start: new Date(END).toISOString(), basis: "broadcast" }, loop: +(old.loop + LEN).toFixed(3) }); };
async function written() { const s = setup(); await s.say(plan(), READY); await s.say({ event: "heard", id: READY, result: "same" }, third + 2 * H); const D = inData(READY); s.setData(D); await s.minute(third + 2 * H + 10 * 60000); await s.minute(third + 2 * H + 11 * 60000); return { s, D, t: third + 3 * H }; }
async function undoing() { const x = await written(); await x.s.press("lun:" + READY, x.t); return x; }

test("the mark that lets a list into data.json: only a second hearing, new times, or the maintainer's word", async () => {
  const s = setup(); await s.say(plan(), READY); assert(!sure(s)); assert.equal((await s.site(READY + 1000)).sure, undefined);
  assert.equal((await s.say({ event: "heard", id: READY, result: "same" }, READY + 1000)).early, true); assert(!sure(s), "not before the changed place has come again");
  await s.say({ event: "heard", id: READY, result: "same" }, third + H); assert(sure(s)); assert.equal((await s.site(third + H)).sure, 1);
  // new times only
  const q = setup(); await q.say(plan({ list: ids(old), anchor: { index: 2, start: END } }), READY); assert.equal(q.live().auto, "time"); assert(sure(q));
  // no place where the two lists part (every video has another length): stays in use, is never written
  const w = setup(), L = ids(old).map((x, i) => ({ id: x.id, len: +(len(old.videos[i]) + 5).toFixed(2) })); await w.say(plan({ list: L, loop_s: +L.reduce((a, x) => a + x.len, 0).toFixed(2) }), READY); assert.equal(w.live().mode, "confirmed"); assert(!sure(w)); await w.minute(READY + 37 * H); assert.match(w.text(), /不會自動寫進去/);
  // the maintainer: on the observer page, and with /radio confirm
  const o = setup(); await observer(o, "live", { active: true, mode: "confirmed", list: newList(), anchor: { index: 3, start: END }, loop_s: loopS(newList()) }, END + H); assert(sure(o));
  const f = setup(); await observer(f, "plan", { stage: "full", key: "o1", list: newList(), anchor: { index: 3, start: END }, loop_s: loopS(newList()) }, END + H); await f.press(f.buttons(f.last())[0], END + H + 60000); assert(sure(f));
});
test("back to the list before: written only when that one is in data.json or was sure", async () => {
  const s = setup(); await s.say(plan(), READY); await s.say({ event: "heard", id: READY, result: "back", video: 3, start: third }, third + H); assert.equal(s.live().auto, "time"); assert(sure(s));
  // B waits for its second hearing, C comes and does not come again: B waits on
  const q = setup(); await q.say(plan(), READY); const C = newList().filter(x => x.id !== 40), t = READY + 2 * H; const r = await q.say(plan({ key: "k2", list: C }), t); assert.equal(r.applied, t); const T = q.live().trial, k = T.old[T.alt]; await q.say({ event: "heard", id: t, result: "back", video: k.id, start: T.at }, T.at + H);
  const L = q.live(); assert.equal(L.list.length, N + 1); assert(!sure(q)); assert.equal(L.trial.old.length, N); assert(Math.abs(L.trial.at - third) < 60000 || L.trial.at > T.at); await q.say({ event: "heard", id: L.confirmed_at, result: "same" }, L.trial.until + H); assert(sure(q));
});
test("another whole loop with the same list: a second hearing only when all of it was heard after the list was applied", async () => {
  const again = async (from, to) => { const s = setup(); await s.say(plan(), READY); await s.say({ ...plan({ key: "k2" }), run: "r2", heard: [from, to] }, to + 60000); return { s, sure: sure(s) }; }, a = READY + 30 * 60000;
  { const { s, sure } = await again(a, a + LOOP + 5 * 60000); assert(sure); assert.match(s.text(), /新清單已確認/); assert.equal(s.live().list.length, N + 1); }
  { const { s, sure } = await again(READY - 60000, READY + LOOP - 40 * 60000); assert(!sure, "begun before it was applied, over before the place came again"); assert.equal(s.live().mode, "confirmed"); }
  { const { sure } = await again(a, a + LOOP / 2); assert(!sure, "not a whole loop"); }
});
test("a held list applied with the button is heard a second time too; a button for other numbers does nothing", async () => {
  const held = async () => { const s = setup(); await s.say(plan(), READY); await s.press("lun:" + READY, READY + 60000); const L = less(old, 20); await s.say(plan({ key: "k2", list: L, anchor: { index: 0, start: READY + 5 * H } }), READY + 14 * H); return { s, b: s.buttons(s.last())[0] }; };
  { const { s, b } = await held(); assert.match(b, /^lok:/); const m = await s.press(b, READY + 14 * H + 60000); assert.match(m.content, /下一輪/); assert.deepEqual([...s.buttons(m)], ["lun:" + (READY + 14 * H + 60000)]); assert.equal(s.live().trial.by, "listener"); assert(!sure(s)); assert.equal(s.live().list.length, N - 1); assert.equal(s.get("lisHold"), null); }
  { const { s, b } = await held(), D = clone(old); D.videos = [...D.videos.slice(30), ...D.videos.slice(0, 30)].map((v, i) => ({ ...v, id: i + 1 })); D.renumbered = "2026-12-26"; D.list_confirmed = new Date(READY + 15 * H).toISOString(); s.setData(D); const m = await s.press(b, READY + 16 * H); assert.match(m.content, /編號已經換過/); assert.equal(s.live().active, false); }
});
test("while an undo waits for data.json no report writes over it", async () => {
  const { s, D, t } = await undoing(), same = plan({ key: "k9", list: ids(D), anchor: { index: 3, start: END + 2 * D.loop * 1000 + 8000 }, loop_s: D.loop });
  assert.equal((await s.say(same, t + 60000)).status, 409, "sent again later"); assert.equal((await s.say({ event: "same", run: "r1" }, t + 90000)).status, 200); await s.say({ event: "moved", run: "r8", id: 30, start: t }, t + 100000);
  assert.equal((await observer(s, "live", { active: true, mode: "observing", facts: { news: 1 } }, t + 2 * 60000)).status, 409); await observer(s, "live", { active: false }, t + 3 * 60000); assert.equal(s.live().undo, t);
  // by hand: a pause and the end of it keep it going
  const cmd = async (name, ms) => { s.at(ms); return s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name }] } }, "zh-TW"); };
  if (s.w.api.cmdRadio) { await cmd("pause", t + 4 * 60000); assert.equal((await s.site(t + 4 * 60000)).mode, "observing"); assert.match(await cmd("resume", t + 5 * 60000), /還在進行/); assert.deepEqual([s.live().active, s.live().done, s.live().undo], [false, READY, t]); assert.equal(s.get("lisHold").wait, true); }
  await s.minute(t + 12 * 60000); assert.equal(s.live().undo, t, "data.json still has it"); s.setData(old); await s.minute(t + 20 * 60000); assert.equal(s.live().undone, READY); assert.match(s.text(), /已改回原本的清單/); assert.equal((await s.say({}, t + 11 * H)).hold, true);
  // a copy of data.json that is some minutes old does not end the hold
  s.setData(D); assert.equal((await s.say({}, t + 12 * H)).hold, true); s.setData(old); assert.equal((await s.say({}, t + 13 * H)).hold, true);
});
test("the undo is done when the website itself says so, not a copy", async () => {
  const { s, t } = await undoing(), cold = setup(); for (const r of s.w.db.prepare("SELECT k, v FROM state").all()) cold.w.db.prepare("INSERT OR REPLACE INTO state (k, v) VALUES (?, ?)").run(r.k, r.v);
  const f = cold.w.ctx.fetch; cold.w.ctx.fetch = async (u, o) => String(u).includes("data.json") ? new Response("x", { status: 503 }) : f(u, o); await cold.minute(t + 11 * 60000); assert.equal(cold.live().undo, t); assert.equal(cold.sent.length, 0); assert.equal((await cold.say({}, t + 12 * 60000)).hold, true);
});
test("undo pressed in the middle of a report: the report does not put a list back", async () => {
  for (const stop of ["lisHold", "liveList"]) {
    const { s, D, t } = await written(), DB = s.w.env.DB, prep = DB.prepare.bind(DB); let gate, open, hit = false; const wait = new Promise(r => open = r), reached = new Promise(r => gate = r);
    // the report comes to a halt right after it has read this value
    DB.prepare = sql => { const p = prep(sql); return { ...p, bind: (...a) => { const b = p.bind(...a); return hit || !a.includes(stop) || !/^SELECT/i.test(sql) ? b : { ...b, first: async () => { const v = await b.first(); if (!hit) { hit = true; gate(); await wait; } return v; } }; } }; };
    const L = less(D, 20), p = s.say(plan({ key: "k9", list: L, anchor: { index: 3, start: END + 2 * D.loop * 1000 }, loop_s: loopS(L, D) }), t); await reached; await s.press("lun:" + READY, t + 1000); open(); await p; assert.equal(s.live().undo, t + 1000, stop); assert.equal(s.get("lisHold").wait, true, stop);
  }
});
test("late reports: the end of an earlier change, and the beginning of one that is over", async () => {
  const s = setup(); await moved(s, { run: "r2" }); const n = s.sent.length; for (const event of ["same", "failed"]) assert.equal((await s.say({ event, run: "r1", why: "x" }, END + 20 * 60000)).over, true); assert.equal(s.live().mode, "observing"); assert.equal(s.get("lisRun").run, "r2"); assert.equal(s.sent.length, n); await s.say({ event: "same", run: "r2" }, END + 30 * 60000); assert.equal(s.live().active, false);
  const q = setup(); assert.equal((await q.say({ event: "moved", run: "r1", id: 3, start: END, eta: END + 13 * H }, END + 48 * H)).old, true); assert.equal(q.live(), null); assert.equal(q.sent.length, 0);
});
test("messages kept for later: none is lost and none comes twice", async () => {
  const s = setup(); s.w.down = true; await moved(s); assert.equal(s.get("owed").length, 1); s.w.down = false; const f = s.w.ctx.fetch; let gate, open, n = 0; const wait = new Promise(r => open = r), reached = new Promise(r => gate = r);
  s.w.ctx.fetch = async (u, o) => { if (String(u).includes("/messages")) { n++; if (n === 1) { gate(); await wait; return f(u, o); } if (n === 2) return new Response("{}", { status: 500 }); } return f(u, o); };
  // while the first is on its way a second one fails and is kept, and the next minute begins
  const p = s.minute(END + 40 * 60000); await reached; await s.say({ event: "failed", run: "r1", why: "no parts" }, END + 40 * 60000 + 500); assert.equal(s.get("owed").length, 2); open(); await p; await s.minute(END + 44 * 60000); await s.minute(END + 48 * 60000);
  const said = s.sent.map(m => m.content.split("\n")[0]); assert.equal(said.length, 2); assert.match(said[0], /對不上/); assert.match(said[1], /算不出/); assert.deepEqual(s.get("owed"), []);
  // two runs of one minute, for a kept message and for the last one
  const two = async (q, ms) => { q.at(ms); const go = async () => { let w; await q.w.api.default.scheduled({ scheduledTime: ms }, q.w.env, { waitUntil: p => w = p }); await w; }; await Promise.all([go(), go()]); };
  const k = setup(); k.w.down = true; await moved(k); k.w.down = false; await two(k, END + 40 * 60000); assert.equal(k.sent.length, 1);
  const q = setup(); await q.say(plan(), READY); await q.say({ event: "heard", id: READY, result: "same" }, third + H); q.setData(inData(READY)); const m = q.sent.length; await two(q, third + 2 * H + 60000); assert.equal(q.sent.length - m, 1); assert.match(q.text(), /已寫進/);
});
test("a computer that could not put everything back says so", async () => {
  const s = setup(); await s.say({ writer: { key: 5, state: "failed", why: "deploy failed", open: "這些檔案中途又被改過，需要人工核對：data.json" } }, END); assert.match(s.text(), /沒有順利完成/); assert.match(s.text(), /人工核對/); assert.doesNotMatch(s.text(), /都已經放回原樣/);
});

// ---- after the review of 2026-12-30 ----
const again = async s => { const m = await s.press("lun:" + READY, READY + 60000); return s.buttons(m)[0]; };   // undone: the button "apply again"
test("apply again, pressed twice or by two at once: the list still has to be heard a second time", async () => {
  const s = setup(); await s.say(plan(), READY); const b = await again(s), t = READY + 120000; await s.press(b, t); const L = s.live(); assert(!sure(s)); const m = await s.press(b, t + 1500); assert(!sure(s)); assert.deepEqual(s.live(), L, "nothing changed"); assert.match(m.content, /已經在用了/); assert.deepEqual([...s.buttons(m)], ["lun:" + t]);
  // both have read the state before either has written, and the second reads it in between
  const q = setup(); await q.say(plan(), READY); const c = await again(q); await Promise.all([q.press(c, t), q.press(c, t)]); assert(!sure(q)); assert.equal(q.live().trial.old.length, N); await q.press(c, t + 5000); assert(!sure(q));
  // once the site is paused again and offers new times, that button is of no use any more
  const w = setup(); await w.say(plan(), READY); const d = await again(w); await w.press(d, t); await moved(w, { run: "r2", start: END + 3 * LOOP + 100000, eta: READY + 40 * H }); assert.equal(w.live().mode, "observing"); assert.match((await w.press(d, t + 5 * 60000)).content, /不能用了/); assert(!sure(w));
  // the second hearing still works
  await s.say({ event: "heard", id: t, result: "same" }, third + H); assert(sure(s));
});
test("paused over a list that waits, then a whole loop with the same list: sure only when that loop counts", async () => {
  for (const [heard, want] of [[true, true], [false, false]]) { const s = setup(); await s.say(plan(), READY); const t = READY + H; await s.say({ event: "moved", run: "r2", id: 5, start: t - 400000, eta: t + 14 * H }, t); assert.equal(s.live().mode, "observing"); assert(s.live().prev.trial);
    const a = t + 60000, e = a + LOOP + 5 * 60000; await s.say({ ...plan({ key: "k2", anchor: { index: 0, start: first + LOOP + 20000 } }), run: "r2", heard: heard ? [a, e] : undefined }, e + 60000); const L = s.live(); assert.equal(L.mode, "confirmed"); assert.equal(sure(s), want); assert.equal(!!L.trial, !want); if (!want) { assert.equal(L.trial.old.length, N); assert(L.trial.at > e); assert.match(s.text(), /下一輪再聽到一次/); } }
});
test("undo while the list is being written, or just after, before it is seen here: taken back all the same", async () => {
  const ready = async () => { const s = setup(); await s.say(plan(), READY); await s.say({ event: "heard", id: READY, result: "same" }, third + 95 * 60000); return s; }, T = third + 110 * 60000;
  // first: online = data.json is out before the press; else after it. slow: the computer takes the list back late, over an hour
  for (const online of [true, false]) for (const slow of [false, true]) { const s = await ready(), what = JSON.stringify({ online, slow }); await s.minute(T); if (online) s.setData(inData(READY)); const m = await s.press("lun:" + READY, T + 2 * 60000); assert.match(m.content, /已還原/, what); assert.equal(s.live().active, false); s.setData(inData(READY)); const n = s.sent.length;
    for (let k = 3; k < 13; k++) await s.minute(T + k * 60000); assert(s.live().undo, what); assert.equal(s.live().done, READY); assert.equal((await s.say({}, T + 13 * 60000)).hold, true); const L = await s.site(T + 13 * 60000); assert.deepEqual([L.active, L.done, !!L.undo], [false, READY, true], "what the computer looks at");
    if (slow) { for (let k = 14; k < 80; k += 3) await s.minute(T + k * 60000); assert(s.live().undo, what); assert.equal(s.sent.length, n); }
    s.setData(old); for (let k = 80; k < 100; k++) await s.minute(T + k * 60000); assert.equal(s.live().undone, READY, what); assert.equal(s.sent.length, n + 1, "one message"); assert.match(s.text(), /都已改回/); assert.equal((await s.say({}, T + 3 * H)).hold, true); }
  // the computer took it back by itself at once: nothing more to do, and other lists wait
  const q = await ready(); await q.press("lun:" + READY, T); for (let k = 1; k < 30; k++) await q.minute(T + k * 60000); assert.equal(q.live().undo, undefined); assert.equal((await q.say({}, T + H)).hold, true);
  // /radio resume counts as an undo, also here
  const r = await ready(); await r.minute(T); r.setData(inData(READY)); r.at(T + 60000); await r.w.api.cmdRadio(r.w.env, { user: { id: "owner" }, data: { options: [{ name: "resume" }] } }, "zh-TW"); for (let k = 2; k < 13; k++) await r.minute(T + k * 60000); assert(r.live().undo);
  // "apply again" takes the undo back
  const a = await ready(); await a.minute(T); const b = await again(a); await a.press(b, T + 60000); a.setData(inData(READY)); for (let k = 2; k < 13; k++) await a.minute(T + k * 60000); assert.equal(a.live().undo, undefined);
});
test("a run that ends while Discord is being asked: the message comes a little later, once", async () => {
  const hang = async (s, go) => { const f = s.w.ctx.fetch; let hit, asked = new Promise(r => hit = r); s.w.ctx.fetch = (u, o) => String(u).includes("/messages") ? (hit(), new Promise(() => {})) : f(u, o); go(); await asked; s.w.ctx.fetch = f; };
  // the list is in use, the listener got no answer and sends it again
  const s = setup(); await hang(s, () => s.say(plan(), READY)); assert.equal(s.sent.length, 0); assert.equal((await s.say(plan(), READY + 30000)).applied, READY); for (let k = 1; k < 8; k++) await s.minute(READY + k * 60000); assert.equal(s.sent.length, 1); assert.match(s.text(), /自動套用到網站/); assert.deepEqual(s.buttons(s.last()), ["lun:" + READY]); assert.deepEqual(s.get("owed"), []);
  // it is in data.json
  const q = setup(); await q.say(plan(), READY); await q.say({ event: "heard", id: READY, result: "same" }, third + H); q.setData(inData(READY)); const n = q.sent.length; q.at(third + 2 * H); await hang(q, () => q.w.api.planWatch(q.w.env)); for (let k = 1; k < 8; k++) await q.minute(third + 2 * H + k * 60000); assert.equal(q.sent.length, n + 1); assert.match(q.text(), /已寫進/);
});
test("a list keeps the data.json its numbers belong to", async () => {
  const s = setup(); await s.say(plan(), READY); await s.say({ event: "heard", id: READY, result: "same" }, third + H); const D = clone(old); D.videos.reverse(); D.videos.forEach((v, i) => { v.id = i + 1; }); D.renumbered = "by hand"; s.setData(D); const L = await s.site(third + 2 * H); assert.equal(L.sure, 1); assert.equal(L.base, base(old)); assert.notEqual(L.base, base(D));
  const p = setup(); await moved(p); assert.equal((await p.site(END + H)).base, base(old)); p.setData(D); assert.equal((await p.site(END + 2 * H)).base, base(D), "paused: what is on now is in the numbers of today");
  const o = setup(); await observer(o, "live", { active: true, mode: "confirmed", list: newList(), anchor: { index: 3, start: END }, loop_s: loopS(newList()) }, END + H); assert.equal(o.live().base, base(old));
  const f = setup(); await observer(f, "plan", { stage: "full", key: "o1", list: newList(), anchor: { index: 3, start: END }, loop_s: loopS(newList()) }, END + H); await f.press(f.buttons(f.last())[0], END + H + 60000); assert.equal(f.live().base, base(old));
});

// ---- after the review of 2026-12-31 ----
const cmd = (s, name, ms) => { s.at(ms); return s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name }] } }, "zh-TW"); };
const LATE = third + 110 * 60000, sureList = async () => { const s = setup(); await s.say(plan(), READY); await s.say({ event: "heard", id: READY, result: "same" }, third + 95 * 60000); await s.minute(LATE); return s; };
const seen = (over = {}) => ({ active: true, mode: "observing", facts: { news: 1, closed: true }, pending: { list: newList(), anchor: { index: 3, start: END }, loop_s: loopS(newList()), sheet: "x" }, ...over });
const minutes = async (s, from, to, step = 1) => { for (let k = from; k < to; k += step) await s.minute(LATE + k * 60000); };
test("undo, then the observer pauses the site by itself, then the list gets into data.json: taken back, told once", async () => {
  for (const pending of [undefined, seen().pending]) { const s = await sureList(); await s.press("lun:" + READY, LATE + 60000); assert.equal((await observer(s, "live", seen({ pending }), LATE + 90000)).status, 200); assert.equal(s.live().mode, "observing"); const n = s.sent.length;
    s.setData(inData(READY)); await minutes(s, 2, 14); const L = await s.site(LATE + 14 * 60000); assert.deepEqual([L.active, L.done, !!L.undo], [false, READY, true], "what the computer needs to see"); assert.equal(s.live().pending, undefined);
    // the observer goes on reporting; nothing can be confirmed in the middle of it
    assert.equal((await observer(s, "live", seen({ pending }), LATE + 15 * 60000)).status, 409); assert.match(await cmd(s, "confirm", LATE + 16 * 60000), /正在還原/); assert.deepEqual([s.live().active, s.live().done, !!s.live().undo, s.live().sure], [false, READY, true, undefined]);
    await minutes(s, 17, 40); assert.equal(s.sent.length, n, "nothing is said before it is done"); s.setData(old); await minutes(s, 40, 85); assert.equal(s.live().undone, READY); assert.equal(s.live().undo, undefined); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /都已改回/);
    // the radio does play something else: from here on the site can be paused again
    assert.equal((await observer(s, "live", seen({ pending }), LATE + 86 * 60000)).status, 200); assert.equal(s.live().mode, "observing"); await minutes(s, 87, 100); assert.equal(s.live().mode, "observing"); assert.equal(s.sent.length, n + 1); }
});
test("undo, then the maintainer pauses the site: it stays paused until the pause is ended, and then the undo goes on", async () => {
  const s = await sureList(); await s.press("lun:" + READY, LATE + 60000); await cmd(s, "pause", LATE + 90000); const n = s.sent.length; s.setData(inData(READY)); await minutes(s, 2, 60, 3); let L = await s.site(LATE + 60 * 60000);
  assert.deepEqual([L.active, L.mode, L.manual, L.done, !!L.undo], [true, "observing", true, READY, true]); assert.equal((await observer(s, "live", { active: false }, LATE + 61 * 60000)).status, 409); assert.match(await cmd(s, "confirm", LATE + 62 * 60000), /正在還原/); assert.equal(s.live().mode, "observing"); assert.equal(s.live().sure, undefined);
  assert.match(await cmd(s, "resume", LATE + 63 * 60000), /還在進行/); L = await s.site(LATE + 63 * 60000); assert.deepEqual([L.active, L.done, !!L.undo], [false, READY, true]); s.setData(old); await minutes(s, 64, 90); assert.equal(s.live().undone, READY); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /都已改回/);
});
test("undo, then a newer list is confirmed before the old one gets into data.json: the confirmed one stays", async () => {
  const s = await sureList(); await s.press("lun:" + READY, LATE + 60000); await observer(s, "live", seen(), LATE + 90000); assert.match(await cmd(s, "confirm", LATE + 100000), /已確認新清單/); s.setData(inData(READY)); await minutes(s, 2, 30); const L = s.live(); assert.deepEqual([L.active, L.mode, L.sure, L.undo, L.done, L.confirmed_at, L.base], [true, "confirmed", 1, undefined, undefined, LATE + 100000, base(old)]);
});
// numbers 5 and 6 change places
const swapped = () => { const D = clone(old), V = D.videos; [V[4], V[5]] = [V[5], V[4]]; V.forEach((v, i) => { v.id = i + 1; }); D.renumbered = "2026-12-27"; return D; };
// what the observer page sends: a list with the numbers of the data.json it has read, and which one that is
const sends = (list, over = {}) => seen({ pending: { ...seen().pending, list }, ...over }), direct = o => ({ ...o, mode: "confirmed", ...o.pending, pending: undefined }), asPlan = (o, key) => ({ ...direct(o), stage: "full", key });
test("a list that waits for /radio confirm: refused once data.json has other numbers", async () => {
  const s = setup(), D = swapped(), T = END + 14 * H; await observer(s, "live", seen(), T); assert.equal(s.live().pending.base, base(old)); s.setData(D); await s.minute(T + 12 * 60000); assert.equal((await s.site(T + 12 * 60000)).base, base(D)); const was = s.live();
  assert.match(await cmd(s, "confirm", T + 13 * 60000), /編號/); assert.deepEqual(s.live(), was, "nothing changed");
});
test("a list with the numbers of another data.json is never used, however late and by whichever way it comes", async () => {
  const D = swapped(), moved = newList().map(x => x.id === 5 ? { id: 6 } : x.id === 6 ? { id: 5 } : x);
  // the page has not read the new data.json yet, or never can; a page from before it said which one it has (no base)
  for (const from of [base(old), undefined, "", 7]) for (const first of [true, false]) {
    const s = setup(), T = END + 14 * H, old5 = sends(newList(), { base: from }); if (first) await observer(s, "live", old5, T - 60000); s.setData(D); const n = s.sent.length;
    for (const m of [3, 15, 31, 51, 95, 600]) { const t = T + m * 60000; assert.equal((await observer(s, "live", old5, t)).status, 200, "the site is paused all the same"); assert.match(await cmd(s, "confirm", t + 1000), /編號/, `${from} ${m} min`);
      const was = s.live(); for (const [path, body] of [["live", direct(old5)], ["plan", asPlan(old5, "p" + m)]]) { const r = await observer(s, path, body, t + 2000); assert.equal(r.status, 400); assert.match(r.error, /編號/); }
      assert.deepEqual(s.live(), was); assert.equal(was.mode, "observing"); assert.equal(s.get("plan"), null); assert.equal(s.sent.length, n); }
    // the page has the new one by now
    const t = T + 601 * 60000, now = sends(moved, { base: base(D) }); await observer(s, "live", now, t); assert.match(await cmd(s, "confirm", t + 1000), /已確認新清單/); right(await s.site(t + 60000)); }
  function right(L) { assert.deepEqual([L.mode, L.sure, L.base], ["confirmed", 1, base(D)]); assert.deepEqual(L.list.filter(x => x.id).map(x => D.videos[x.id - 1].key), old.videos.map(v => v.key), "the videos that were heard"); }
  const T = END + 14 * H, now = sends(moved, { base: base(D) }); { const s = setup(); s.setData(D); assert.equal((await observer(s, "live", direct(now), T)).status, 200); right(await s.site(T + 60000)); }
  { const s = setup(); s.setData(D); assert.equal((await observer(s, "plan", asPlan(now, "p"), T)).status, 200); await s.press(s.buttons(s.last())[0], T + 60000); right(await s.site(T + 120000)); }
});
test("/radio confirm: the same data.json works; a list from before this was noted does not, until it is reported again", async () => {
  const s = setup(), T = END + 14 * H; await observer(s, "live", seen(), T); await observer(s, "live", seen(), T + 10 * 60000); assert.match(await cmd(s, "confirm", T + 11 * 60000), /已確認新清單/); const L = s.live(); assert.deepEqual([L.sure, L.base, L.pending, L.list.length], [1, base(old), undefined, N + 1]);
  // confirmed first, renumbered later: it keeps its own
  s.setData(swapped()); await s.minute(T + 30 * 60000); const l = await s.site(T + 30 * 60000); assert.deepEqual([l.mode, l.base], ["confirmed", base(old)]);
  const q = setup(); await observer(q, "live", seen(), T); const live = q.live(); delete live.pending.base; q.w.db.prepare("UPDATE state SET v = ? WHERE k = 'liveList'").run(JSON.stringify(live)); assert.match(await cmd(q, "confirm", T + 60000), /編號/); assert.deepEqual(q.live(), live); await observer(q, "live", seen(), T + 10 * 60000); assert.match(await cmd(q, "confirm", T + 11 * 60000), /已確認新清單/); assert(sure(q));
});
// ---- after the review of 2026-12-31, second part ----
// An applied list has the numbers of one data.json. Then data.json gets other numbers (5 and 6 change places) while that list is
// still in use: `crossed` = with the earlier numbers, else with today's. The order on the radio is the same in both
async function inUseWhileRenumbered(crossed) {
  const D = swapped(), T = END + 14 * H, s = setup(), n = crossed ? D.videos.map(v => ({ id: old.videos.findIndex(x => x.key === v.key) + 1 })) : ids(D), anchor = { index: 2, start: T - 20 * 60000 }; if (!crossed) s.setData(D);
  assert.equal((await observer(s, "live", { ...direct(sends(n, { base: base(crossed ? old : D) })), anchor, loop_s: D.loop }, T)).status, 200); s.setData(D); const L = await s.site(T + 12 * 60000); assert.deepEqual([L.mode, L.sure, L.base], ["confirmed", 1, base(crossed ? old : D)]);
  const keys = L => L.list.filter(x => x.id).map(x => D.videos[x.id - 1].key), order = D.videos.map(v => v.key), good = async (ms, n) => { const L = await s.site(ms); assert.deepEqual([L.mode, L.sure, L.base, L.trial, L.shift, L.list.length], ["confirmed", 1, base(D), undefined, undefined, n]); assert.deepEqual(keys(L), order, "the videos the radio plays"); };
  return { s, D, T, keys, order, good };
}
const newAt2 = D => { const l = ids(D); l.splice(2, 0, { n: 1, len: 300, after: 2, cuts: [0] }); return l; };
test("undo, or the usual order heard: a list from before that has the numbers of an earlier data.json does not come back", async () => {
  for (const crossed of [true, false]) for (const undo of [true, false]) {
    const s = setup(), T = END + 14 * H, n = less(old, 20); await observer(s, "live", { ...direct(sends(n)), anchor: { index: 2, start: T - 20 * 60000 }, loop_s: loopS(n) }, T); const was = s.live(), l = [...n.slice(0, 2), { n: 1, len: 300, cuts: [0] }, ...n.slice(2)], t = T + 15 * H;
    if (undo) assert.equal((await s.say({ event: "plan", run: "r", key: "k", last_ok: t - 13 * H, heard: [t - 13 * H, t], plan: { list: l, anchor: { index: 0, start: t - H }, loop_s: loopS(l) } }, t)).applied, t); else { await s.say({ event: "moved", run: "r", id: 3, start: T + H, eta: t }, t); assert.equal(s.live().mode, "observing"); }
    assert.deepEqual(s.live().prev.list, was.list); if (crossed) s.setData(swapped()); const u = t + 20 * 60000; if (undo) await s.press("lun:" + t, u); else await s.say({ event: "same", run: "r" }, u);
    const L = s.live(); if (crossed) assert.equal(L.active, false); else assert.deepEqual([L.mode, L.list, L.sure], ["confirmed", was.list, 1]); }
});
for (const crossed of [true, false]) {
  const how = crossed ? "with the numbers of an earlier data.json" : "with today's numbers";
  test(`a list in use ${how}, then a new video that the observer page heard once: taken back, or kept`, async () => {
    for (const answer of [1, 0]) { const { s, D, T, good, keys, order } = await inUseWhileRenumbered(crossed), at = T + 16 * 60000, again = T + 10 * 60000 + (D.loop + 300) * 1000;
      const r = await observer(s, "plan", { base: base(D), key: "t", stage: "trial", list: newAt2(D), anchor: { index: 3, start: T + 15 * 60000 }, loop_s: D.loop + 300, trial: { at: again, alt: 2, heard: "new", len: 300 } }, at); assert.ok(r.plan, JSON.stringify(r)); assert.deepEqual(keys({ list: s.get("plan").trial.old }), order);
      await s.press(s.buttons(s.last())[0], at + 60000); await s.minute(again + 10 * 60000); const b = s.buttons(s.last()); assert.deepEqual(b.map(x => x.split(":")[0]), ["lsame", "lback"]); await s.press(b[answer], again + 11 * 60000); await good(again + 12 * 60000, answer ? N : N + 1); }
  });
  test(`a list in use ${how}, then a new video by the buttons on the phone`, async () => {
    const { s, D, T, good, keys, order } = await inUseWhileRenumbered(crossed), t0 = T + 12 * 60000; await s.press("lst:0", t0); assert.deepEqual([s.get("press").base, keys(s.get("press"))], [base(D), order]); await s.press(s.buttons(s.last())[0], t0 + 300000);
    const p = s.get("plan"); assert.deepEqual([p.base, keys(p), keys({ list: p.trial.old })], [base(D), order, order]); await s.press("lok:" + p.id, t0 + 360000); const t1 = p.trial.at + 10 * 60000; await s.minute(t1); await s.press(s.buttons(s.last())[0], t1 + 60000); await good(t1 + 120000, N + 1);
  });
  test(`a list in use ${how}, then the menu on the phone: the videos in it, and the times moved on`, async () => {
    const { s, D, T, keys, order } = await inUseWhileRenumbered(crossed), t = T + 12 * 60000; s.at(t); const menu = (await s.w.api.reportButtons(s.w.env))[1].components[0], k = +menu.options[9].value; for (const o of menu.options) assert.equal(o.label, `#${+o.value + 1} ${D.videos[o.value].title}`.slice(0, 100));
    await s.w.api.listButton(s.w.env, { id: snow(t), message: { content: "" }, data: { custom_id: menu.custom_id, values: [String(k)] } }, "lsh", menu.custom_id.split(":")[1]); const p = s.get("plan"); assert.deepEqual([p.shift, p.base, keys(p), p.anchor.index], [true, base(D), order, k]);
  });
  test(`a list in use ${how}, then the listener hears a change, and then the earlier order again`, async () => {
    const { s, D, T, keys, order, good } = await inUseWhileRenumbered(crossed), t = T + 15 * H, loop_s = +(D.loop + 300).toFixed(2); await s.say({ event: "moved", run: "r", id: 3, start: T + H, eta: t }, T + H + 60000); assert.equal(s.live().mode, "observing");
    const say = { event: "plan", run: "r", key: "k", last_ok: T + 30 * 60000, heard: [t - loop_s * 1000 - 60000, t], plan: { list: newAt2(D), anchor: { index: 3, start: t - H }, loop_s } }; assert.equal((await s.say(say, t)).applied, t); let L = s.live(); assert.deepEqual([L.base, L.sure, keys(L), keys({ list: L.trial.old })], [base(D), undefined, order, order]); assert.match(s.text(), /新增：新影片 1/); assert.doesNotMatch(s.text(), /換位置|不再播/);
    await s.say({ event: "heard", id: t, result: "back", video: 3, start: L.trial.at }, L.trial.at + 20 * 60000); await good(L.trial.at + 21 * 60000, N);
  });
}
// Whatever keeps a number of a video says which data.json it is from: what was given out or heard before a renumbering means other
// videos afterwards. (A list, a plan and a press: above)
test("the menu on the phone from before a renumbering is not taken any more", async () => {
  for (const crossed of [true, false]) {
    const s = setup(), T = END + 3 * H; await s.minute(T); const menu = (await s.w.api.reportButtons(s.w.env))[1].components[0], k = menu.options[9].value; if (crossed) s.setData(swapped()); const t = T + 12 * 60000; s.at(t);
    const r = await s.w.api.listButton(s.w.env, { id: snow(t), message: { content: "" }, data: { custom_id: menu.custom_id, values: [k] } }, "lsh", menu.custom_id.split(":")[1]);
    if (crossed) { assert.match(r.content, /重新輸入/); assert.equal(s.get("plan"), null); } else assert.equal(s.get("plan").anchor.index, +k); }
});
test("what was heard with the numbers of another data.json proves nothing about a trial, and is not shown", async () => {
  const D = swapped(), gone = 5, T = END + 14 * H, at = T + (D.loop - len(D.videos[gone])) * 1000, l = less(D, gone), next = gone + 2;
  // via: who heard it. from: the data.json its number is from. The radio plays D's `heard` in the next loop
  const run = async (via, from, id, late = 0) => { const s = setup(D);
    const say = async ms => via === "page" ? observer(s, "now", { base: from, id, at: 60, bt: ms, verified: true }, ms + 15000) : s.say({ now: { id, at: 60, bt: ms, verified: true }, ...(from ? { base: from } : {}) }, ms + 15000);
    const r = await observer(s, "plan", { base: base(D), key: "t", stage: "trial", list: l, anchor: { index: gone, start: T }, loop_s: loopS(l, D), trial: { at, alt: gone, heard: next, len: 0 } }, T + 90000); assert.ok(r.plan, JSON.stringify(r)); await s.press("lok:" + r.plan, T + 120000);
    await say(at + 60000 + late * 1000); for (const m of [2, 4, 6, 50]) await s.minute(at + late * 1000 + m * 60000); return s; };
  const asked = (s, what) => { assert.equal(sure(s), false); assert.ok(s.live().trial); assert.deepEqual(s.buttons(s.last()).map(x => x.split(":")[0]), ["lsame", "lback"]); assert.match(s.text(), what); };
  // the video after the one that was left out, in its place or later: one moment does not say that the change is the same
  for (const via of ["page", "listener"]) for (const late of [0, len(D.videos[gone])]) asked(await run(via, base(D), next, late), /請幫忙看一眼/);
  // the video that was left out: it went back. The same number from a page that still has the earlier data.json, or does not say, is another video
  for (const via of ["page", "listener"]) asked(await run(via, base(D), gone + 1), /這一輪沒有再出現/);
  for (const from of [base(old), "", undefined]) asked(await run("page", from, gone + 1), /請幫忙看一眼/);
  // heard while the earlier data.json was in use, looked at after the renumbering: only the website's "now playing" while it is paused
  const s = setup(); await moved(s); const u = END + 20 * 60000; await observer(s, "now", { id: 5, at: 60, bt: u, verified: true }, u); assert.equal((await s.site(u + 60000)).now.id, 5); const status = async () => s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name: "status" }] } }, "zh-TW"); assert.match(await status(), /現在在播 #5/);
  s.setData(D); const v = await s.site(u + 11 * 60000); assert.deepEqual([v.mode, v.base, v.now], ["observing", base(D), undefined]); assert.doesNotMatch(await status(), /現在在播/);
  await observer(s, "now", { unknown: true, bt: u + 12 * 60000 }, u + 12 * 60000); assert.equal((await s.site(u + 13 * 60000)).now.unknown, true, "no number: right with every data.json");
});
test("the answer of the listener about a list with the numbers of an earlier data.json changes nothing", async () => {
  for (const result of ["same", "back"]) { const s = setup(); await s.say(plan(), READY); const was = JSON.stringify(s.live()); s.setData(swapped()); await s.minute(third - H); const r = await s.say({ event: "heard", id: READY, result, video: 3, start: third }, third + 20 * 60000); assert.equal(r.over, true); assert.equal(JSON.stringify(s.live()), was); assert.equal(sure(s), false); }
});
const names = L => L.map(x => x.n != null ? "new" : x.id), heard = (s, ms, x) => s.say({ event: "heard", id: s.live().confirmed_at, ...x }, ms);
test("gone back to the list from before: it is sure only when that very list was, not one of another data.json with the same numbers", async () => {
  for (const [from, sureBefore] of [[old, 1], [swapped(), 1], [swapped(), undefined]]) {
    const s = setup(swapped()), D = s.w.D, was = less(D, 5), l = was.filter(x => x.id !== 8), T = END + 14 * H, at = T + loopS(l, D) * 1000;
    s.w.db.prepare("INSERT INTO state (k, v) VALUES ('liveList', ?)").run(JSON.stringify({ active: true, mode: "confirmed", by: "listener", auto: "list", loop_s: loopS(was, D), confirmed_at: T - 20 * H, updated: T - 20 * H, anchor: { index: 6, start: T - 2 * loopS(was, D) * 1000 }, base: base(from), list: was, sure: sureBefore }));
    const own = base(from) === base(D), known = own && !!sureBefore; await s.say(plan({ list: l, anchor: { index: 6, start: T } , loop_s: loopS(l, D) }), T + 1000); const t = s.live().trial; assert.deepEqual([t.old, t.places.length, t.sure], [own ? was : ids(D), own ? 1 : 2, known || !own ? 1 : undefined]);
    if (!own) { await heard(s, at + 20 * 60000, { result: "back", video: 8, start: at }); assert.deepEqual(s.live().list, ids(D), "the list of data.json"); assert.ok(sure(s)); continue; }
    await heard(s, at + 20 * 60000, { result: "back", video: 8, start: at }); const L = s.live(); assert.deepEqual([L.mode, L.base, L.list, !!L.trial, sure(s)], ["confirmed", base(D), was, !known, known]); if (!known) assert.deepEqual(L.trial.old, ids(D)); }
});
test("one more change on top of a list that waits: heard again itself, it does not make the earlier change sure", async () => {
  const s = setup(), C = newList().filter(x => x.id !== 40), t = READY + 2 * H; await s.say(plan(), READY); assert.equal((await s.say(plan({ key: "k2", list: C }), t)).applied, t); const T = s.live().trial; assert.deepEqual([T.places.length, T.old.length, T.sure], [1, N + 1, undefined]);
  const n = s.sent.length; await heard(s, T.until + H, { result: "same" }); const L = s.live(); assert.deepEqual([sure(s), L.mode, names(L.list), L.trial.places.length, L.trial.old.length], [false, "confirmed", names(C), 2, N]); assert.ok(L.confirmed_at > t && L.trial.at > T.until + H); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /2 個地方不同/); assert.deepEqual(s.buttons(s.last()), ["lun:" + L.confirmed_at]);
  await heard(s, L.trial.until + H, { result: "same" }); assert.ok(sure(s)); assert.deepEqual(names(s.live().list), names(C));
  // but when the loop C was made from was begun after B had been applied, it heard all the rest of B again: only their difference is left
  for (const known of [true, false]) { const q = setup(), u = READY + LOOP + 4 * H; await q.say(plan(), READY); const from = known ? READY + 60000 : q.live().trial.at - loopS(C) * 1000; assert.ok(known || from < READY, "over just before B is on again"); await q.say({ ...plan({ key: "k2", list: C }), heard: [from, from + loopS(C) * 1000] }, u); const x = q.live().trial; assert.deepEqual([x.places.length, x.sure, !!x.rest, sure(q)], [1, undefined, known, false]); await heard(q, x.until + H, { result: "same" }); assert.equal(sure(q), known); }
  // the same with whole loops: one that goes over the last place again is not enough, one after the list was applied is
  for (const [from, ok] of [[t - 60000, false], [t + 60000, true]]) { const q = setup(); await q.say(plan(), READY); await q.say(plan({ key: "k2", list: C }), t); const c = q.live().trial.until; await q.say({ ...plan({ key: "k3", list: C }), run: "r3", heard: [from, Math.max(from + loopS(C) * 1000, c + 120000)] }, t + LOOP + 5 * H); assert.equal(sure(q), ok); }
});
test("two changes applied by hand, and a whole loop after that finds one of them gone: the list before is not sure because of it", async () => {
  const s = setup(), T = END + 3 * H, C = less(old, 7), A = [...C.slice(0, 8), { n: 1, len: 253.02, after: C[7].id, cuts: [0] }, ...C.slice(8)], at = T + loopS(A) * 1000, r = await observer(s, "plan", { key: "a", stage: "trial", list: A, anchor: { index: 9, start: T }, loop_s: loopS(A), trial: { at, alt: 8, heard: "new", len: 253.02, old: C } }, T + 60000); await s.press("lok:" + r.plan, T + 120000); const t = T + 180000, u = t + loopS(C) * 1000 + 600000;
  await s.say({ ...plan({ key: "k", list: C, anchor: { index: 0, start: t + H }, loop_s: loopS(C) }), heard: [t, t + loopS(C) * 1000] }, u); const x = s.live().trial; assert.deepEqual([names(s.live().list), names(x.old), x.sure, sure(s)], [names(C), names(A), undefined, false]);
  await heard(s, x.until + H, { result: "back", video: C[8].id, start: x.at }); const l = s.live(); assert.equal(sure(s), false, "the new video was on once"); assert.deepEqual([names(l.list), names(l.trial.old), l.trial.places.length], [names(A), ids(old).map(v => v.id), 2]);
});
test("a list applied by hand was wrong and the loop finds the list of data.json: once heard again, its times are written", async () => {
  const s = setup(), T = END + 3 * H, l = less(old, 20), r = await observer(s, "plan", { key: "a", stage: "trial", list: l, anchor: { index: 19, start: T }, loop_s: loopS(l), trial: { at: T + loopS(l) * 1000, alt: 19, heard: l[19].id, len: 0 } }, T + 60000); await s.press("lok:" + r.plan, T + 120000); assert.equal(s.live().trial.by, undefined);
  const t = T + 14 * H; await s.say(plan({ list: ids(old), anchor: { index: 0, start: t - H }, loop_s: loopS(ids(old)) }), t); const L = s.live(); assert.deepEqual([L.list, L.sure, L.trial.places.length, L.trial.sure], [ids(old), undefined, 1, undefined]); await heard(s, L.trial.until + H, { result: "same" }); assert.ok(sure(s)); assert.deepEqual(s.live().list, ids(old));
});
// The rule: into data.json only what was heard in two loops. A trial about the latest change says nothing about one before it
test("a new video by the phone on top of a list that waits for its second hearing: every place is heard again before it is sure", async () => {
  for (const result of ["same", "back"]) {
    const s = setup(); await s.say(plan(), READY); assert.equal(sure(s), false); const t = READY + 2 * H; await s.press("lst:0", t); await s.press(s.buttons(s.last())[0], t + 300000); const p = s.get("plan"); assert.equal(p.trial.old.length, N + 1); await s.press("lok:" + p.id, t + 360000);
    const L = s.live(), T = L.trial; assert.deepEqual([L.list.length, L.sure, T.by, T.old.length, T.places.length], [N + 2, undefined, "listener", N, 2]); assert.ok(T.places.every(x => x.at > t + 360000 && x.at <= t + 360000 + L.loop_s * 1000)); assert.ok(T.places.some(x => Math.abs(x.at - p.trial.at) < 2000)); assert.equal(T.places.filter(x => x.alt === 2).length, 1, "the place of the first change");
    const n = s.sent.length; await s.minute(p.trial.at + 10 * 60000); assert.ok(!s.sent.slice(n).some(m => s.buttons(m).some(b => /^l(same|back)/.test(b))), "no question that would settle both"); assert.equal(sure(s), false);
    if (result === "same") { assert.equal((await heard(s, T.until - 60000, { result })).early, true); await heard(s, T.until + H, { result }); assert.ok(sure(s)); assert.equal(s.live().list.length, N + 2); }
    else { await heard(s, T.until + H, { result, video: 3, start: T.places.find(x => x.alt === 2).at }); assert.ok(sure(s)); assert.deepEqual(s.live().list, ids(old), "the list of data.json"); } }
});
test("on top of a confirmed list, or of data.json, the latest change is all there is to check", async () => {
  for (const confirmed of [true, false]) {
    const s = setup(), T = END + 14 * H, l = less(old, 20); if (confirmed) { await observer(s, "live", { ...direct(sends(l)), anchor: { index: 2, start: T - 20 * 60000 }, loop_s: loopS(l) }, T); assert.ok(sure(s)); }
    await s.press("lst:0", T + 12 * 60000); await s.press(s.buttons(s.last())[0], T + 17 * 60000); await s.press("lok:" + s.get("plan").id, T + 18 * 60000); const t = s.live().trial; assert.deepEqual([t.by, t.old.length], [undefined, confirmed ? N - 1 : N]); await s.minute(t.at + 10 * 60000); const b = s.buttons(s.last()); assert.equal(b[0].split(":")[0], "lsame"); await s.press(b[0], t.at + 11 * 60000); assert.ok(sure(s)); }
});
test("the observer page: two changes in one loop, or one more on top of a list that waits: both are heard again", async () => {
  for (const stacked of [false, true]) {
    const s = setup(), T = END + 3 * H, a = less(old, 20), l = a.filter(x => x.id !== 40), send = (list, was, k, ms, key) => observer(s, "plan", { key, stage: "trial", list, anchor: { index: k, start: ms }, loop_s: loopS(list), trial: { at: ms + loopS(list) * 1000, alt: k, heard: list[k].id, len: 0, old: was } }, ms + 60000);
    if (stacked) { const r = await send(a, undefined, 20, T - 2 * H, "one"); await s.press("lok:" + r.plan, T - H); assert.deepEqual([s.live().trial.by, s.live().trial.old.length], [undefined, N], "the first one alone"); }
    const r = await send(l, a, 38, T, "two"); assert.ok(r.plan, JSON.stringify(r)); await s.press("lok:" + r.plan, T + 120000); const L = s.live(); assert.deepEqual([L.sure, L.trial.by, L.trial.old, L.trial.places.length], [undefined, "listener", ids(old), 2]);
    // the page hears the second one again: that is not the first one
    await observer(s, "now", { id: 41, at: 60, bt: L.trial.at + 60000, verified: true }, L.trial.at + 70000); await s.minute(L.trial.at + 5 * 60000); assert.equal(sure(s), false); await heard(s, L.trial.until + H, { result: "same" }); assert.ok(sure(s)); }
});
test("the observer page: a removal and an insertion heard at once, or a list with several changes called one: every place is heard again", async () => {
  // r7, P1-2: #59 comes after a new video, #60 is left out, and later #65 too. The page's trial names the last place only
  const gone = [60, 65], i = old.videos.findIndex(v => v.id === 59), l = ids(old); l.splice(i, 0, { n: 1, len: 237.6, after: 58, cuts: [0] }); const list = l.filter(x => !gone.includes(x.id)), was = l.filter(x => x.id !== 60), T = END + 3 * H, U = T + loopS(list) * 1000;
  for (const claimed of [was, ids(old)]) for (const late of [false, true]) {
    const s = setup(), r = await observer(s, "plan", { key: "x", stage: "trial", list, anchor: { index: list.findIndex(x => x.id === 66), start: T }, loop_s: loopS(list), trial: { at: U, alt: claimed.findIndex(x => x.id === 65), heard: 66, len: 0, old: claimed } }, T + 5000); assert.ok(r.plan, JSON.stringify(r));
    const apply = async t => { const m = await s.press("lok:" + r.plan, t), k = s.live().trial; assert.match(m.content, /3 個地方/); assert.deepEqual([k.by, k.old, k.places.length, k.sure], ["listener", ids(old), 3, 1]); };
    if (late) await observer(s, "live", { active: true, mode: "observing", facts: {} }, U + 24000); else { await apply(T + 30000); assert.equal((await heard(s, U - H, { result: "same" })).early, true); }
    await observer(s, "now", { id: 66, at: 70, bt: U + 70000, verified: true }, U + 82000); if (late) await apply(U + 95000); const n = s.sent.length; await s.minute(U + 150000); await s.minute(U + 12 * 60000); assert.equal(sure(s), false); assert.equal(s.sent.length, n, "no question about one place either"); }
});
test("going back to a list that was never confirmed itself: its own changes are heard again, and only then it is sure", async () => {
  const s = setup(), D = s.w.D, T = END + 14 * H, was = less(D, 5), l = was.filter(x => x.id !== 8), at = T + loopS(l, D) * 1000;
  s.w.db.prepare("INSERT INTO state (k, v) VALUES ('liveList', ?)").run(JSON.stringify({ active: true, mode: "confirmed", by: "listener", auto: "list", loop_s: loopS(l, D), confirmed_at: T, updated: T, anchor: { index: 6, start: T }, base: base(D), list: l, trial: { at, alt: 6, places: [{ at, alt: 6 }], until: at, old: was, by: "listener" } }));
  await heard(s, at + 20 * 60000, { result: "back", video: 8, start: at }); const L = s.live(); assert.deepEqual([L.list, L.sure, L.trial.old, L.trial.places.length], [was, undefined, ids(D), 1]); await heard(s, L.trial.until + H, { result: "same" }); assert.ok(sure(s)); assert.deepEqual(s.live().list, was);
});
test("a loop is measured to a few tenths of a second: it is a whole one all the same", async () => {
  for (const [short, ok] of [[900, true], [60000, false]]) { const s = setup(); await s.say(plan(), READY); const a = s.live().trial.until + 30 * 60000; await s.say({ ...plan({ key: "k2" }), run: "r2", heard: [a, a + loopS(newList()) * 1000 - short] }, a + LOOP + H); assert.equal(sure(s), ok); }
});
test("a list with an entry that is no video is refused as a whole, not used without it", async () => {
  for (const bad of [{ id: null }, { id: 0 }, {}, { n: 1, len: 0 }]) {
    const s = setup(), l = ids(old); l[20] = bad; const body = sends(l); assert.equal((await observer(s, "live", direct(body), END + H)).status, 400); assert.equal((await observer(s, "plan", asPlan(body, "k"), END + H)).status, 400); assert.equal(s.live(), null); assert.equal(s.get("plan"), null);
    assert.equal((await observer(s, "live", body, END + H)).status, 200); assert.deepEqual([s.live().mode, s.live().pending], ["observing", undefined], "paused all the same");
    assert.equal((await s.say(plan({ list: l, loop_s: old.loop }), READY)).status, 400); }
});

// ---- 2026-12-31 14:47: the observer page, just reloaded, took one place of its earlier record for a change of order, and after
// the next whole loop it sent the list the website uses already, as a new one with an "Apply" button ----
const wholeLoop = (list, start, over = {}) => { const loop_s = +(loopS(list) - 0.1).toFixed(2), sheet = [`一圈 12:15:41（原本 12:15:41，差 -0.1 秒），共 ${list.length} 支`, `新影片 ${over.news || 0} 支${over.news ? "：" : ""}`, over.moved ? "順序變動 1 處：" : "順序沒有其他變動", over.gone ? "這一圈沒聽到的舊影片（可能被刪掉）：#7" : "舊影片都還在", "✔ 兩圈的順序完全一樣，可以確認"];
  return [["change", { key: `loop:${Math.round(loop_s) + (over.round || 0)}`, kind: "summary", title: "新清單繞完第 4 圈", detail: [...sheet, "", "沒問題的話，在 Discord 輸入 /radio confirm"].join("\n") }], ["plan", { key: `loop:${Math.round(start / 60000)}:${Math.round(loop_s)}`, stage: "full", list, anchor: { index: 0, start }, loop_s, sheet: sheet.join("\n") }]]; };
const tellLoop = async (s, list, start, ms, over) => { const n = s.sent.length, R = []; for (const [path, body] of wholeLoop(list, start, over)) R.push(await observer(s, path, body, ms)); assert.deepEqual(R.map(r => r.status), [200, 200]); return { n: s.sent.length - n, R }; };
const turned = (L, k) => [...L.slice(k), ...L.slice(0, k)], startOf = (k, loops = 3) => START + loops * old.loop * 1000 + (k >= 2 ? 1 : -1) * old.videos.slice(Math.min(k, 2), Math.max(k, 2)).reduce((a, v) => a + len(v), 0) * 1000;
test("a whole loop with the list and the times the website uses already: no message and no button, loop after loop", async () => {
  const s = setup(), L = ids(old); for (const [k, off, round] of [[0, 0, 0], [35, 1100, 1], [2, -900, 0], [64, 4000, -1]]) { const t = startOf(k), r = await tellLoop(s, turned(L, k), t + off, t + old.loop * 1000, { round }); assert.equal(r.n, 0, `from place ${k}`); assert.equal(r.R[1].same, true); }
  assert.equal(s.get("plan"), null); assert.equal(s.live(), null); assert.equal((await s.site(END + 60 * H)).active, false);
});
test("a whole loop that does differ, or comes while the timetable is hidden, is told as before", async () => {
  const L = ids(old), t = startOf(0), late = t + old.loop * 1000, swap = turned(L, 0); [swap[9], swap[20]] = [swap[20], swap[9]];
  for (const [name, list, start, over, n] of [["a new video", newList(), t, { news: 1 }, 2], ["ten new ones in the sheet", newList(), t, { news: 10 }, 2], ["another order", swap, t, { moved: 1 }, 2], ["one is gone", less(old, 6), t, { gone: 1 }, 2],
    ["the same list four minutes later", L, t + 240000, {}, 1], ["one video is 8 s longer", L.map(x => x.id === 5 ? { id: 5, len: len(old.videos[4]) + 8 } : x), t, { round: 8 }, 2]]) {
    const s = setup(), r = await tellLoop(s, list, start, late, over); assert.equal(r.n, n, name); assert.equal(s.buttons(s.last()).length, 2, name); assert(s.get("plan"), name); }
  // hidden by hand or by the page: the list is what brings the timetable back
  const p = setup(); await cmd(p, "pause", late - H); assert.equal((await tellLoop(p, L, t, late)).n, 2); await p.press(p.buttons(p.last())[0], late + 60000); assert.equal((await p.site(late + 120000)).mode, "confirmed");
  // another list is in use, and the radio plays the one of data.json again
  const q = setup(); await q.say(plan(), READY); assert((await tellLoop(q, L, READY + H, READY + 14 * H)).n >= 1); assert(q.get("plan"));
});

// ---- after the review r11 of 2026-12-31: the website was paused while a list waited for its second hearing, and then the same
// list was heard again. "Undo" has to go back to the list before it, not to that very list ----
const listNow = async (s, ms) => { const L = await s.site(ms); return L.active && L.mode === "confirmed" ? L.list.map(x => x.n != null ? "new" : x.id).join() : L.active ? L.mode : "data.json"; };
test("undo after a pause during the second hearing: back to data.json, and the same list is not used again without a press", async () => {
  for (const [name, heard] of [["heard twice by now", [READY + 60000, READY + LOOP + 120000]], ["not yet", undefined]]) {
    const s = setup(); await s.say(plan(), READY); const L = await listNow(s, READY + 1000); assert.match(L, /new/); await s.say({ event: "moved", run: "r2", unknown: true, eta: READY + 14 * H }, READY + 3 * H); assert.equal(s.live().mode, "observing");
    const t = READY + LOOP + 3 * 60000, twice = { ...plan({ key: "k2", anchor: { index: 0, start: first + LOOP } }), run: "r2", heard }; await s.say(twice, t); assert.equal(await listNow(s, t + 1000), L, name); assert.equal(sure(s), !!heard, name);
    const r = await s.press("lun:" + s.live().confirmed_at, t + 60000); assert.match(r.content, /已還原/); assert.equal(await listNow(s, t + 61000), "data.json", name);
    // one more loop of it: only asked about
    const n = s.sent.length, again = await s.say({ ...twice, plan: { ...twice.plan, anchor: { index: 0, start: first + 2 * LOOP } }, key: "k3", run: "r3", heard: [t + 120000, t + 120000 + LOOP + 60000] }, t + LOOP + 5 * 60000); assert.equal(again.held, true, name); assert.equal(await listNow(s, t + LOOP + 6 * 60000), "data.json", name); assert.equal(s.sent.length, n + 1); assert(!sure(s), name); }
});
test("undo after such a pause goes back to the list that was in use before, when that was not data.json", async () => {
  const s = await sureList(), A = await listNow(s, LATE + 1000), two = less(old, 20), B2 = [...two.slice(0, 2), { n: 1, len: LEN, cuts: [0, 481.4, 589.6] }, ...two.slice(2)], loop2 = loopS(B2), t = LATE + 20 * H, at = i => ({ index: 0, start: t - loop2 * 1000 - i * 60000 });
  await s.say({ ...plan({ key: "b1", list: B2, anchor: at(1), loop_s: loop2 }), run: "r5" }, t); const B = await listNow(s, t + 1000); assert.notEqual(B, A); await s.say({ event: "moved", run: "r6", unknown: true, eta: t + 14 * H }, t + 2 * H); assert.equal(s.live().mode, "observing");
  await s.say({ ...plan({ key: "b2", list: B2, anchor: { index: 0, start: at(1).start + loop2 * 1000 }, loop_s: loop2 }), run: "r6", heard: [t + 60000, t + 120000 + loop2 * 1000] }, t + loop2 * 1000 + 180000); assert.equal(await listNow(s, t + loop2 * 1000 + 181000), B);
  await s.press("lun:" + s.live().confirmed_at, t + loop2 * 1000 + 240000); assert.equal(await listNow(s, t + loop2 * 1000 + 241000), A); assert(sure(s), "that one had been heard twice");
});

// ---- after the review r12 of 2026-12-31: the observer page paused the website, and nobody pressed anything. It never forgets a
// change it saw, and says so every ten minutes; the whole loop of the listener is what counts ----
const page = async (s, ms, body) => { s.at(ms); return (await s.w.api.default.fetch(new Request("https://w/observer/live", { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ base: base(s.w.D), mode: "observing", facts: {}, ...body }) }), s.w.env)).json(); };
const T1 = START - 2 * old.loop * 1000, unchanged = (from, over = {}) => ({ event: "plan", run: "s1", key: "same", sounds: T1 - 30 * 86400e3, heard: [from, from + old.loop * 1000 + 30000], plan: { list: ids(old), anchor: { index: 2, start: START - old.loop * 1000 }, loop_s: loopS(ids(old)) }, ...over });
test("a pause by the observer page: a whole loop with the list of data.json ends it, and the page does not begin it again", async () => {
  const s = setup(), seen = T1 - 3 * 60000, t = T1 + old.loop * 1000 + 60000; await page(s, T1, { since: seen }); assert.equal(s.live().mode, "observing"); await s.say({ event: "same", run: "s0" }, T1 + 60000); assert.equal(s.live().active, true, "nothing says when that loop was heard");
  await s.say(unchanged(T1 - old.loop * 1000 - 3600e3), T1 + 2 * 60000); assert.equal(s.live().active, true, "a loop that was over before the page saw the change"); await s.say({ ...unchanged(T1 + 10000), heard: undefined }, t - 1000); assert.equal(s.live().active, true, "a loop with a gap");
  const n = s.sent.length; await s.say(unchanged(T1 + 10000), t); assert.equal(s.live().active, false); assert.equal(s.sent.length, n + 1); assert.match(s.text(), /清單沒有變/);
  for (const m of [8, 18, 28]) { await s.say({}, t + (m - 1) * 60000); assert.equal((await page(s, t + m * 60000, { since: seen })).kept, "same"); } assert.equal(s.live().active, false); assert.equal(s.sent.length, n + 1);
  await page(s, t + 40 * 60000, { since: t + 38 * 60000 }); assert.equal(s.live().mode, "observing", "a change seen afterwards is another one");
});
test("the page's old change counts again when the listener is not there any more", async () => { const s = setup(), seen = T1 - 60000, t = T1 + old.loop * 1000 + 60000; await page(s, T1, { since: seen }); await s.say(unchanged(T1 + 10000), t); assert.equal(s.live().active, false); await page(s, t + 3 * H, { since: seen }); assert.equal(s.live().mode, "observing"); });
test("a pause by hand stays, also when the page has reported meanwhile", async () => {
  const s = setup(); s.at(T1); await s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name: "pause" }] } }, "zh-TW"); assert.equal(s.live().manual, true); await page(s, T1 + 60000, { since: T1 }); assert.equal(s.live().manual, true); await s.say(unchanged(T1 + 120000), T1 + old.loop * 1000 + 180000); assert.deepEqual([s.live().active, s.live().manual], [true, true]);
});
test("a pause by the listener stays its own when the page reports the same change: its loop still ends it", async () => {
  const s = setup(); await s.say(plan(), READY); const L = await listNow(s, READY + 1000); await s.say({ event: "moved", run: "r2", unknown: true, eta: READY + 14 * H }, READY + 3 * H); await page(s, READY + 3 * H + 60000, { since: READY + 3 * H }); assert.equal(s.live().by, "listener"); assert.equal("page" in await s.site(READY + 3 * H + 90000), false); await s.say({ event: "same", run: "r2", sounds: READY, heard: [READY + 3 * H - 60000, READY + 16 * H - 60000] }, READY + 16 * H); assert.equal(await listNow(s, READY + 16 * H + 1000), L);
});
// ---- after the review r13: whatever is not certain leaves the pause as it is ----
test("a late \"same\" says nothing about what the page saw after that loop: the website stays paused, and from then on it is the page's pause", async () => {
  const s = setup(); await s.say({ event: "moved", run: "r1", unknown: true, eta: T1 + 14 * H }, T1); assert.equal(s.live().by, "listener"); await page(s, T1 + 24 * 60000, { since: T1 + 23 * 60000 }); assert.equal(s.live().by, "listener");
  for (const heard of [undefined, [T1 - 14 * H, T1 + 60000]]) { const q = setup(); await q.say({ event: "moved", run: "r1", unknown: true, eta: T1 + 14 * H }, T1); await page(q, T1 + 24 * 60000, { since: T1 + 23 * 60000 }); await q.say({ event: "same", run: "r1", heard }, T1 + 30 * 60000); assert.deepEqual([q.live().active, q.live().mode, q.live().by], [true, "observing", undefined]); assert.equal(q.sent.length, 1);
    await page(q, T1 + 34 * 60000, { since: T1 + 23 * 60000 }); assert.equal(q.live().active, true, "said again, not ignored"); await q.say(unchanged(T1 + 40 * 60000), T1 + 40 * 60000 + old.loop * 1000 + 60000); assert.equal(q.live().active, false, "a whole loop later it is disproved"); }
  const n = setup(); await n.say({ event: "moved", run: "r1", unknown: true, eta: T1 + 14 * H }, T1); await n.say({ event: "same", run: "r1" }, T1 + 30 * 60000); assert.equal(n.live().active, false, "without the page it is enough"); await page(n, T1 + 34 * 60000, { since: T1 + 10 * 60000 }); assert.equal(n.live().mode, "observing", "a loop broken off proves nothing against the page");
});
test("a pause by hand during a loop that was heard only because of the page: nothing from that loop ends it. A radio that is elsewhere, or another list, does as before", async () => {
  const hand = async s => { s.at(T1 + H); await s.w.api.cmdRadio(s.w.env, { user: { id: "owner" }, data: { options: [{ name: "pause" }] } }, "zh-TW"); }, late = ms => { const u = unchanged(T1 + 10000); return { ...u, plan: { ...u.plan, anchor: { index: 2, start: u.plan.anchor.start + ms } } }; }, t = T1 + old.loop * 1000 + 60000;
  for (const ev of [late(0), late(2000), late(3000), late(-3200), late(60000), { ...plan(), heard: [T1 + 10000, t] }]) { const a = setup(); await page(a, T1, { since: T1 - 60000 }); await hand(a); assert.equal((await a.say({ ...ev, page: true }, Math.max(t, ev.key === "k1" ? READY : 0))).same, true); assert.deepEqual([a.live().mode, a.live().manual], ["observing", true]); assert.equal(a.sent.length, 0); }
  const b = setup(); await hand(b); await b.say(late(60000), t); assert.deepEqual([b.live().mode, b.live().auto], ["confirmed", "time"]); const c = setup(); await hand(c); await c.say(plan(), READY); assert.equal(c.live().list.length, N + 1);
  const d = setup(); await page(d, T1, { since: T1 - 60000 }); await d.say({ ...late(2000), heard: undefined, page: true }, t); assert.equal(d.live().mode, "observing", "new times from a loop that is not certain"); await d.say({ ...late(2000), page: true }, t + 60000); assert.deepEqual([d.live().mode, d.live().auto], ["confirmed", "time"]);
  // (Codex, r17) the listener had begun the loop by itself, because the radio was off the schedule
  for (const more of [{}, { heard: undefined }, { sounds: null }, { sounds: undefined }]) { const e = setup(); await page(e, T1, { since: T1 - 60000 }); await e.say({ ...late(10000), ...more }, t); assert.deepEqual([e.live().mode, e.live().auto, e.live().sure], ["confirmed", "time", 1], JSON.stringify(more)); await page(e, t + 60000, { since: T1 - 60000 }); assert.equal(e.live().mode, "confirmed"); }
});
test("a sound that was learnt after the page saw the change proves nothing against it (r15); one that is missing neither", async () => {
  const t = T1 + old.loop * 1000 + 60000, seen = T1 - 60000; for (const [sounds, ends] of [[undefined, false], [null, false], [seen + 1, false], [T1, false], [seen, true], [seen - H, true]]) { const s = setup(); await page(s, T1, { since: seen }); await s.say(unchanged(T1 + 10000, { sounds }), t); assert.equal(s.live().active, !ends, String(sounds)); await s.say({}, t + 60000); await page(s, t + 9 * 60000, { since: seen }); assert.equal(s.live().active, !ends, "said again, " + sounds); }
  // a pause of its own, before the page had said anything: what the page saw before all sounds were known is not ignored afterwards
  const s = setup(); await s.say({ event: "moved", run: "r1", unknown: true, eta: T1 + 14 * H }, T1); await s.say({ event: "same", run: "r1", sounds: T1 - H, heard: [T1 + 1000, t - 60000] }, t); assert.equal(s.live().active, false); await page(s, t + 60000, { since: T1 + H }); assert.equal(s.live().active, false); await page(s, t + 120000, { since: T1 - 2 * H }); assert.equal(s.live().mode, "observing");
});
