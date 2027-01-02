// A list the radio plays already but data.json does not have yet (/api/live), and what a browser stored under earlier numbers
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const root = path.resolve(__dirname, ".."), app = fs.readFileSync(path.join(root, "app.js"), "utf8").replace(/\r\n/g, "\n");
const code = head => { const i = app.indexOf(head); assert.ok(i >= 0, head); return app.slice(i, app.indexOf("\n}\n", i) + 3); };
const videos = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, key: i + 1, title: "video " + (i + 1), duration: 200, radio_duration: 200.5, tracks: [{ name: "a", song: "a", start: 0 }] }));

const DAY = 864e5, T0 = Date.parse("2027-01-02T00:00:00Z"), WORKER = "https://worker";
// One open page: its list, its records and what the website and the Worker answer. on.live and on.data: null = no answer
function page(data, on, S = { ztmy_ids: data.renumbered }) {
  const ctx = vm.createContext({ RAW0: data, RAW: data, LIVE: null, PAUSE: null, FPNOW: null, liveSig: "", liveRequest: 0, WORKER, AbortSignal, Object, console, T: s => s, openV: new Set([3]), prevLists: { x: 1 },
    localStorage: { getItem: k => S[k] ?? null, setItem: (k, v) => { S[k] = v; }, removeItem: k => { delete S[k]; } },
    fetch: async u => { const x = String(u).startsWith(WORKER) ? on.live : (on.asked = (on.asked || 0) + 1, on.data); if (!x) throw Error("offline"); return Response.json(x); } });
  const i = app.indexOf("const baseOf = D =>"); vm.runInContext("var " + app.slice(i + 6, app.indexOf("\n", i)) + "\n" + ["function migrateIds(raw) {", "async function newerData(j) {", "async function loadLive() {"].map(code).join("\n"), ctx); ctx.S = S; return ctx;
}
const base = D => [D.renumbered || "", D.videos.length, D.anchor.start].join("|"), titles = c => [...c.RAW.videos].map(v => v.title);

test("a known video with another length and a new one are in use before data.json has them", async () => {
  const RAW0 = { videos, anchor: { video_id: 1, start: "2027-01-01T00:00:00Z", basis: "broadcast" }, loop: 2406 }, list = videos.map(v => ({ id: v.id })); list[4] = { id: 5, len: 231.2 }; list.splice(8, 0, { n: 1, len: 300, cuts: [0] });
  const ctx = page(RAW0, { live: { active: true, mode: "confirmed", confirmed_at: T0, base: base(RAW0), list, anchor: { index: 0, start: T0 - DAY / 2 } } }); assert.equal(await ctx.loadLive(), true);
  assert.equal(ctx.RAW.videos[4].radio_duration, 231.2); assert.equal(ctx.RAW.videos[4].title, "video 5"); assert.equal(ctx.RAW.videos[8].radio_duration, 300); assert.equal(ctx.RAW.videos[5].radio_duration, 200.5);
  assert.ok(Math.abs(ctx.RAW.loop - (11 * 200.5 + 231.2 + 300)) < 1e-6); assert.equal(RAW0.videos[4].radio_duration, 200.5);
});

test("records move to the numbers of today, also when a change of the list was missed", () => {
  // A: 1 to 12 in order. B: a new video (13) in front. C, today: 7 is gone, and 14 is new at place 3
  const A = videos.map(v => v.key), B = [13, ...A], C = B.filter(k => k !== 7); C.splice(2, 0, 14);
  const raw = { renumbered: "C", numbers: { A, B }, videos: C.map((k, i) => ({ id: i + 1, key: k, ...(B.includes(k) ? { old_id: B.indexOf(k) + 1 } : {}) })) };
  const moved = (from, raw_ = raw) => { const S = { ztmy_ids: from, ztmy_patch: JSON.stringify({ t: { "3.0": 5, "7.0": 6 }, d: { 8: 210 } }) }, ctx = vm.createContext({ localStorage: { getItem: k => S[k] ?? null, setItem: (k, v) => { S[k] = v; }, removeItem: k => { delete S[k]; } }, console, Object });
    vm.runInContext(code("function migrateIds(raw) {"), ctx); ctx.migrateIds(raw_); assert.equal(S.ztmy_ids, raw_.renumbered); assert.ok(S["ztmy_patch_before_" + raw_.renumbered]); return JSON.parse(S.ztmy_patch); };
  const now = k => C.indexOf(k) + 1;
  assert.deepEqual(moved("A"), { t: { [now(3) + ".0"]: 5 }, d: { [now(8)]: 210 } });
  // in B number 3 was video 2, number 7 video 6 and number 8 video 7, which is gone
  assert.deepEqual(moved("B"), { t: { [now(2) + ".0"]: 5, [now(6) + ".0"]: 6 }, d: {} });
  // a list that is in no table: dropped, the records as they were are kept; without any table old_id is right
  assert.deepEqual(moved("2026-01-01"), { t: {}, d: {} }); assert.deepEqual(moved("B", { ...raw, numbers: undefined }), moved("B"));
  // the two lists before the tables began, with the real numbers of today
  const real = require("../data.json"), D = { ...real, renumbered: "later", numbers: { [real.renumbered]: real.videos.map(v => v.key) } }, id = key => (D.videos.find(v => v.key === key) || {}).id, has = (o, end) => Object.fromEntries(Object.entries(o).filter(([k]) => id(+k)).map(([k, x]) => [id(+k) + end, x]));   // (a video may leave the list)
  assert.deepEqual(moved("2026-12-25", D), { t: has({ 66: 5, 6: 6 }, ".0"), d: has({ 7: 210 }, "") }); assert.deepEqual(moved("2026-12-02", D), { t: has({ 3: 5, 7: 6 }, ".0"), d: has({ 8: 210 }, "") }); assert.deepEqual(moved(real.renumbered, D).d, { 8: 210 });
});

test("one open page: the change, the new list, data.json with it, and the undo", async () => {
  const A = { renumbered: "A", list_confirmed: "2026-12-01T00:00:00Z", videos, anchor: { video_id: 1, start: "2027-01-01T00:00:00Z", basis: "broadcast" }, loop: 2406 };
  // B: video 13 in front, video 7 gone
  const keys = [13, ...videos.map(v => v.key).filter(k => k !== 7)], B = { renumbered: "B", list_confirmed: new Date(T0).toISOString(), numbers: { A: videos.map(v => v.key) }, anchor: { video_id: 2, start: "2027-01-02T00:00:00Z", basis: "broadcast" }, videos: keys.map((k, i) => ({ ...(videos[k - 1] || { ...videos[0], title: "video 13" }), id: i + 1, key: k })) };
  const list = [{ n: 1, len: 200.5, title: "video 13" }, ...videos.filter(v => v.id !== 7).map(v => ({ id: v.id }))], on = { live: { active: false }, data: A };
  const c = page(A, on, { ztmy_ids: "A", ztmy_patch: JSON.stringify({ d: { 3: 210, 9: 220 } }) }), d = () => JSON.parse(c.S.ztmy_patch).d; await c.loadLive(); assert.equal(on.asked, undefined);
  on.live = { active: true, mode: "observing", base: base(A), updated: 1, now: { id: 3 } }; assert.equal(await c.loadLive(), true); assert.ok(c.PAUSE); assert.equal(c.FPNOW.id, 3);
  const used = on.live = { active: true, mode: "confirmed", confirmed_at: T0, base: base(A), list, anchor: { index: 1, start: T0 } }; assert.equal(await c.loadLive(), true); assert.ok(c.LIVE); assert.deepEqual(titles(c), B.videos.map(v => v.title));
  // written. The website does not answer, then still has the earlier file: the list in use stays
  on.live = { active: false, done: T0, auto: "list", base: base(B) }; for (const x of [null, A, { busy: 1 }]) { on.data = x; assert.equal(await c.loadLive(), undefined); assert.ok(c.LIVE); assert.equal(c.RAW0, A); }
  on.data = B; assert.equal(await c.loadLive(), true); assert.equal(c.LIVE, null); assert.equal(c.RAW, c.RAW0); assert.deepEqual(titles(c), B.videos.map(v => v.title)); assert.deepEqual(d(), { 4: 210, 9: 220 }, "records on the same videos"); assert.equal(c.openV.size, 0); assert.deepEqual(Object.keys(c.prevLists), []);
  const n = on.asked; assert.equal(await c.loadLive(), false); assert.equal(on.asked, n, "read once");
  // the Worker has an older copy for some minutes: nothing goes back
  on.live = used; await c.loadLive(); assert.equal(c.LIVE, null); assert.deepEqual(titles(c), B.videos.map(v => v.title));
  // undo: nothing until the files are back
  on.live = { active: false, done: T0, undo: T0 + 5, base: base(B) }; await c.loadLive(); assert.equal(c.RAW0.renumbered, "B");
  const U = { ...A, renumbered: "C", undone: "B", numbers: { ...B.numbers, B: keys } }; on.live = { active: false, undone: T0, base: base(U) }; assert.equal(await c.loadLive(), undefined); on.data = U; assert.equal(await c.loadLive(), true); assert.deepEqual(titles(c), titles({ RAW: A })); assert.deepEqual(d(), { 3: 210, 9: 220 });
  // the next change begins while data.json cannot be read: paused all the same, and no video by a number of another list
  on.data = null; on.live = { active: true, mode: "observing", base: "other", updated: 9, now: { id: 3 } }; assert.equal(await c.loadLive(), true); assert.ok(c.PAUSE); assert.equal(c.FPNOW, null);
  // a list whose numbers are of a data.json this page cannot get is not used
  on.data = U; on.live = { ...used, confirmed_at: T0 + DAY, base: "other" }; assert.equal(await c.loadLive(), undefined); assert.equal(c.LIVE, null);
});
