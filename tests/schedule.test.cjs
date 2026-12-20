const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
require("../shared/radio.js");
const R = globalThis.ZTMYRadio;
const source = fs.readFileSync(require.resolve("../app.js"), "utf8");

function section(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}

function fixture() {
  // The first track is active both at epoch zero and at the simulated page load.
  const TOTAL = 120.125, ANCH = {ms: 0, off: 0};
  const start = 15000000 * TOTAL * 1000;
  const D = {anchor: {start: new Date(0).toISOString()}, videos: [0, 60.125].map((off, i) => ({
    id: i + 1, off, title: "Example", tracks: [{name: "Track", start: 0}]
  }))};
  const radio = {D, TOTAL, ANCH};
  const nodes = {nextlist: {dataset: {}}, nextN: {}, "nx-a": {}, "nx-b": {}, nextAll: {}};
  const noop = () => {};
  const c = {
    now: () => c.time, time: start + 10000, start, TOTAL, ANCH, RAW: D, D, RADIO: R,
    qms: 0, tab: "next", isLive: true, EDIT: false, PAUSE: null, ready: () => true,
    locate: ms => R.locate(radio, ms), nextAt: (ms, off) => R.nextAt(radio, ms, off),
    localStorage: {getItem: () => null}, getP: () => ({}), applyPatch: () => D, build: noop,
    document: {documentElement: {dataset: {look: "fusion"}}, querySelectorAll: () => []},
    $: id => nodes[id], getNextN: () => 1, tz: "UTC", LANG: "en", LOCALE: "en", HOUR12: false,
    StationUI: {invalidate: noop, edition: () => "", remainingTime: String, thumb: () => ""},
    renderBanner: noop, renderFoot: noop, renderStick: noop, viewersTick: noop,
    renderList: noop, renderSongs: noop, renderCal: noop, renderFix: noop, renderOwner: noop,
    T: k => k, esc: String, tfmt: String, splitLook: () => false, nm: () => "", onlyTag: () => "",
    board: nodes.nextlist
  };
  vm.runInNewContext([
    section("function init()", "/* ===== Notices"),
    section("function render()", "/* ===== Viewer count"),
    section("function renderNext()", "// (v66)"),
    section("function boardCountdown(", "// Pinned")
  ].join("\n"), c);
  c.check = expected => {
    for (const attr of ["data-at", "data-t"]) {
      const actual = Number(c.board.innerHTML.split(attr + '="')[1].split('"')[0]);
      assert.equal(actual, expected, attr);
    }
  };
  return c;
}

test("both lists group contiguous playlist runs without reordering or merging across gaps", () => {
  const c = fixture();
  c.T = name => name === "raw" ? "Localized" : name;
  const videos = ["raw", "raw", null, "raw", "other", null].map((group, id) => ({group, id}));
  for (const list of [true, false]) {
    const html = c.playlistHtml(videos, v => `[item${v.id}]`, list);
    assert.equal((html.match(/class="playlist"/g) || []).length, 3);
    assert.equal((html.match(/aria-label="Localized"/g) || []).length, 2);
    assert.ok(html.includes("[item0][item1]"));
    assert.equal(html.replace(/<[^>]+>/g, "").match(/\[item\d\]/g).join(""), videos.map(v => `[item${v.id}]`).join(""));
    assert.equal(c.playlistHtml([], () => "", list), "");
  }
});

test("a partial playlist still has a heading, full title and active preview target", () => {
  const c = fixture();
  c.D.videos.forEach(v => { v.group = "Playlist"; });
  c.D.videos[1].title = "Example (Full concert performance) (Audio Track)";
  c.StationUI.edition = () => "Audio Track";
  c.onlyTag = () => "Only here";
  c.tick();
  const html = c.board.innerHTML;
  assert.ok(html.includes('aria-label="Playlist"'));
  assert.ok(html.includes('class="video-title">#2 · ' + c.D.videos[1].title + '</span>'));
  assert.equal((html.match(/data-at=/g) || []).length, 1);
  c.check(c.start + 60125);
});

test("Up next collapses a concert but keeps single videos and preserves an expanded group", () => {
  const c = fixture();
  const concert = c.D.videos[1];
  concert.tracks.push({name: "Second", start: 15});
  c.tick();
  const html = c.board.innerHTML;
  assert.ok(html.includes('<details data-board="2"><summary'));
  assert.equal((html.match(/data-at=/g) || []).length, 2);
  assert.ok(html.includes('data-at="' + (c.start + 75125) + '"'));
  c.document.querySelectorAll = () => [{dataset: {board: "2"}}];
  c.time = c.start + 61000;
  c.tick();
  assert.ok(c.board.innerHTML.includes('<details data-board="2" open>'));
  assert.equal((c.board.innerHTML.match(/<details/g) || []).length, 1);
  assert.ok(c.board.innerHTML.split("</details>")[1].includes('data-at="' + (c.start + 120125) + '"'));
});

test("a collapsed concert spanning midnight cannot hide the next day's label", () => {
  const c = fixture();
  const video = c.D.videos[0];
  const start = Date.UTC(2026, 11, 20, 23, 59, 30);
  c.ANCH.ms = start;
  c.time = start + 10000;
  video.tracks.push({name: "After midnight", start: 40});
  c.tick();
  const [inside, after] = c.board.innerHTML.split("</details>");
  assert.ok(inside.includes('class="bd"'));
  assert.ok(after.includes('class="bd"'));
});

test("first live render uses the current occurrence before the first timer tick", () => {
  const c = fixture();
  c.init();
  c.check(c.start + 60125);
  c.tick();
  c.check(c.start + 60125);
});

test("resuming on the same track in a later loop refreshes preview and countdown targets", () => {
  const c = fixture();
  c.tick();
  c.check(c.start + 60125);
  c.time += 2 * c.TOTAL * 1000;
  c.tick();
  c.check(c.start + 2 * c.TOTAL * 1000 + 60125);
});

test("a live tick within the same occurrence keeps the existing rows", () => {
  const c = fixture();
  c.tick();
  const html = c.board.innerHTML;
  Object.defineProperty(c.board, "innerHTML", {
    get: () => html, set: () => assert.fail("unexpected row rebuild")
  });
  c.time += 1000;
  c.tick();
  c.check(c.start + 60125);
});

test("reinitializing in preview retains the selected time until live mode resumes", () => {
  const c = fixture();
  c.isLive = false;
  c.qms = 10000;
  c.init();
  c.tick();
  c.check(60125);
  c.isLive = true;
  c.tick();
  c.check(c.start + 60125);
});

function catalog() {
  const c = fixture();
  vm.runInNewContext(section("function songPreview(", "function updateSongs("), c);
  const occ = c.D.videos.map(v => ({v, k: 0, t: v.tracks[0]}));
  return { c, occ };
}

test("catalog pairs the next time with the right video across a loop boundary", () => {
  const { c, occ } = catalog();
  const current = {v: {id: 99}, k: 0};
  const next = c.songPreview(occ, current, c.time);
  assert.equal(next.video, occ[1].v);
  assert.equal(next.ms, c.start + 60125);
  const wrapped = c.songPreview(occ, current, c.start + 70000);
  assert.equal(wrapped.video, occ[0].v);
  assert.equal(wrapped.ms, c.start + 120125);
});

test("the current version takes priority over a future one", () => {
  const { c, occ } = catalog();
  const row = c.songPreview(occ.reverse(), c.locate(c.time), c.time);
  assert.equal(row.playing, true);
  assert.equal(row.video, c.D.videos[0]);
  assert.equal(row.ms, undefined);
});

test("unscheduled songs and unknown concert starts have no invented time", () => {
  const { c, occ } = catalog();
  occ[0].v.tracks.push({name: "Other", start: 35});
  occ[0].t.start = null;
  const current = c.locate(c.time);
  assert.equal(c.songPreview([], current, c.time).video, undefined);
  assert.equal(c.songPreview([occ[0]], current, c.time).ms, undefined);
  assert.equal(c.songPreview(occ, current, c.time).video, occ[1].v);
  assert.equal(c.songPreview(occ, null, c.time).ms, undefined);
});
