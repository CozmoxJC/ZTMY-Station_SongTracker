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

function fixture(TOTAL = 120.125) {
  // The first track is active both at epoch zero and at the simulated page load.
  const ANCH = {ms: 0, off: 0};
  const start = Math.floor(1801875000 / TOTAL) * TOTAL * 1000;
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
    T: k => k, esc: String, tfmt: String, splitLook: () => false, nm: () => "", segName: t => t.name, onlyTag: () => "", showInfo: v => v.show ? "<p>intro</p>" : "", coverInfo: () => "", showMore: (v, open) => v.show ? `<details class="show-more" data-board="show-${v.id}"${open.has("show-" + v.id) ? " open" : ""}></details>` : "",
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

test("the next part's name follows the page language; song names stay as they are", () => {
  const tracks = [{name: "MILABO", start: 0}, {name: "焼き野菜串", start: 60, kind: "other"}, {name: "彷徨い酔い温度", start: 120}];
  const v = {id: 1, title: "Example", duration: 180, tracks}, c = {RADIO: R, LANG: "en", D: {videos: [v]}, T: k => k, esc: String};
  vm.runInNewContext(section("const nmRaw", "const cut8") + section("function syncSeg(", "\n}") + "\n}\nthis.syncSeg = syncSeg;", c);
  const next = (lang, k) => { c.LANG = lang; return c.syncSeg({v, i: 0, k, within: tracks[k].start + 5}).name; };
  assert.equal(next("en", 0), "Grilled vegetable skewers");
  assert.equal(next("zh-TW", 0), "烤蔬菜串");
  assert.equal(next("ja", 0), "焼き野菜串");
  assert.equal(next("en", 1), "彷徨い酔い温度");
});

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

test("song airings list every play in the window, merged across versions", () => {
  const src = require("node:fs").readFileSync(require.resolve("../app.js"), "utf8");
  const i = src.indexOf("function airingTimes("), j = src.indexOf("function airingsHtml(");
  const c = {};
  require("node:vm").runInNewContext(src.slice(i, j) + "\nthis.airingTimes = airingTimes; this.airingNext = airingNext;", c);
  const L = 1000, a = {id: "a"}, b = {id: "b"};
  // a: playing now (started at 900, next at 1900); b: next at 1300
  const rows = c.airingTimes([{o: a, nx: 1900, now: true}, {o: b, nx: 1300, now: false}], 1000, 3500 / 3600000, L);
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map(r => [r.o.id, r.ms, r.now]))),
    [["a", 900, true], ["b", 1300, false], ["a", 1900, false], ["b", 2300, false], ["a", 2900, false], ["b", 3300, false], ["a", 3900, false], ["b", 4300, false]]);
  // exactly at the start millisecond nextAt returns now, which is the playing airing
  const edge = c.airingTimes([{o: a, nx: 1000, now: true}], 1000, 2500 / 3600000, L);
  assert.deepEqual(JSON.parse(JSON.stringify(edge.map(r => [r.ms, r.now]))), [[1000, true], [2000, false], [3000, false]]);
  // the real 48 h window lists about four plays of a single-version song
  const four = c.airingTimes([{o: a, nx: 5000, now: false}], 0, 48, 43355010);
  assert.equal(four.length, 4);
  assert.ok(four.every(r => r.ms < 48 * 3600000));
  // the first airing outside the window is the next one a longer window would add
  const items = [{o: a, nx: 1900, now: true}, {o: b, nx: 1300, now: false}];
  for (const span of [3500, 4300, 4301, 4900]) {
    const next = c.airingNext(items, 1000, span / 3600000, L);
    const longer = c.airingTimes(items, 1000, (span + 5000) / 3600000, L).filter(r => r.ms >= 1000 + span);
    assert.equal(next, longer[0].ms);
  }
  assert.equal(c.airingNext([], 1000, 1, L), Infinity);
});

for (const selection of ["song", "video"]) {
  test("live " + selection + " countdowns tick in place, freeze in preview and rebuild at a transition", () => {
    const c = fixture(43200);
    const nodes = {q: {setAttribute(k, v) { this[k] = v; }}, airh: {id: "airh", focus() { focused++; }}};
    let rows, renders = 0, focused = 0;
    let next;
    nodes.songres = {
      querySelector: s => s === ".airings" ? {dataset: {next}} : s === "#airh" ? nodes.airh : null,
      contains: n => n === nodes.airh,
      set innerHTML(html) {
      renders++;
      next = html.match(/data-next="([^"]+)"/)?.[1];
      rows = [...html.matchAll(/data-air-at="([\d.]+)"( data-loop-end)?>([^<]+)/g)].map(m => ({
        dataset: {airAt: m[1]}, hasAttribute: k => k === "data-loop-end" && !!m[2], textContent: m[3]
      }));
    }};
    Object.assign(c, {
      tab: "songs", qms: c.time, selSong: selection === "song" ? "Track" : null,
      selVid: selection === "video" ? 2 : null, songQ: "", showOther: false, NON_SONG: /^$/,
      $: id => nodes[id], nS: String, songIndex: () => R.songIndex(c.D), ytLink: () => "", showInfo: () => "",
      T: (key, v) => key.replace(/\{(\w+)\}/g, (_, k) => v[k]), fmt: String, hms: String,
      matchMedia: () => ({matches: true})
    });
    c.document.querySelectorAll = s => s === "#songres [data-air-at]" ? rows : [];
    c.document.activeElement = nodes.airh;
    vm.runInNewContext(section("function occHtml(", "// \"Calibrate\" tab"), c);
    c.updateSongs();
    const before = rows.map(r => r.textContent);
    assert.ok(before.includes("本輪接下來（本輪還剩 43190）"));
    assert.equal(before.filter(t => t === "50 後").length, 2);
    c.time += 30000;
    c.tick();
    assert.equal(renders, 1);
    assert.equal(focused, 0);
    const after = rows.map(r => r.textContent);
    assert.deepEqual(after, before.map(t => t.replace(/\d+/, n => Number(n) - 30)));
    c.isLive = false;
    c.time += 30000;
    c.tick();
    assert.deepEqual(rows.map(r => r.textContent), after);
    c.isLive = true;
    c.PAUSE = {};
    c.tick();
    assert.equal(renders, 1);
    c.PAUSE = null;
    c.tick();
    assert.equal(renders, 2);
    assert.equal(focused, 1);
    assert.ok(!rows.some(r => r.textContent === "20 後"));
    // a later airing entering the window rebuilds the list without waiting for the next track
    assert.ok(Number(next) > c.time + 48 * 3600000);
    c.time += 1000;
    c.tick();
    assert.equal(renders, 2);
    next = String(c.time + 48 * 3600000 + 1000);
    c.time += 1000;
    c.tick();
    assert.equal(renders, 3);
    assert.equal(focused, 2);
  });
}

test("every show introduction is translated, with readable dates", () => {
  for (const [LANG, LOCALE, range] of [["zh-Hant", "zh-TW", "2023年1月14日～1月15日"], ["zh-CN", "zh-CN", "2023年1月14日～1月15日"], ["en", "en-US", /^January 14\s*–\s*15, 2023$/], ["ja", "ja-JP", "2023年1月14日～1月15日"], ["ko", "ko-KR", /2023년 1월 14일.*15일/]]) {
    const words = LANG === "zh-Hant" ? null : require(`../i18n/${LANG}.json`), c = { LOCALE, esc: String, T: k => { if (words) assert.ok(words[k], `${LANG}: ${k}`); return words ? words[k] : k; } };
    vm.runInNewContext(section("const SHOWS = [", "const ytLink") + ";Object.assign(globalThis, { SHOWS, showDate, showInfo })", c);
    const own = c.SHOWS.flatMap(s => s[0]); assert.equal(new Set(own).size, own.length);
    for (const k of own) assert.match(c.showInfo({ key: k }), /show-info/);
    assert.equal(c.showInfo({ key: 999 }), "");
    const keys = require("../data.json").videos.map(v => v.key), missing = keys.filter(k => !own.includes(k)); assert.deepEqual(missing, []); assert.ok(own.every(k => keys.includes(k)));
    for (const s of c.SHOWS) { const h = c.showInfo({ key: s[0][0] }); assert.equal(h.includes("<b "), !!s[1]); assert.equal(h.includes("mute"), s[2].length > 0); }
    const d = c.showDate(["2023-01-14", "2023-01-15"]); typeof range === "string" ? assert.equal(d, range) : assert.match(d, range);
  }
});

test("covers name the original artist, and songs the radio does not play link to an official upload", () => {
  const D = require("../data.json"), seen = new Set(require("../seen_uploads.json")), nS = s => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  const names = D.videos.flatMap(v => v.tracks.map(t => t.song || t.name || ""));
  for (const LANG of ["zh-Hant", "zh-CN", "en", "ja", "ko"]) {
    const words = LANG === "zh-Hant" ? null : require(`../i18n/${LANG}.json`);
    const c = { esc: String, nS, T: (k, p = {}) => { if (words) assert.ok(words[k], `${LANG}: ${k}`); return (words ? words[k] : k).replace(/\{(\w+)\}/g, (_, x) => p[x]); } };
    vm.runInNewContext(section("const COVERS = {", "const ytLink") + ";Object.assign(globalThis, { COVERS, SONG_VIDEOS, coverInfo, officialLink })", c);
    for (const [song, [artist, id]] of Object.entries(c.COVERS)) {
      assert.ok(names.some(n => nS(n).includes(nS(song))), song);
      assert.ok(c.coverInfo(song).includes(artist)); assert.equal(c.coverInfo(song).includes("youtu.be"), !!id);
    }
    assert.equal(names.filter(n => c.coverInfo(n)).length, 3);
    assert.equal(c.coverInfo("ultra魂"), ""); assert.equal(c.coverInfo(""), ""); assert.equal(c.officialLink(), "");
    for (const [song, [id]] of Object.entries(c.SONG_VIDEOS)) {
      assert.ok(seen.has(id), song); assert.ok(D.known_songs.some(k => (k.name || k) === song), song);
      assert.ok(!names.some(n => nS(n) === nS(song)), song);
    }
  }
});

test("Up next offers the introduction of a single-track show video and keeps it open", () => {
  for (const LANG of ["zh-Hant", "zh-CN", "en", "ja", "ko"]) {
    const words = LANG === "zh-Hant" ? null : require(`../i18n/${LANG}.json`);
    const c = { LOCALE: "en-US", esc: String, T: k => { if (words) assert.ok(words[k], `${LANG}: ${k}`); return words ? words[k] : k; } };
    vm.runInNewContext(section("const SHOWS = [", "const ytLink") + ";Object.assign(globalThis, { showMore, SHOWS })", c);
    const v = { id: 9, key: c.SHOWS[0][0][0] };
    assert.match(c.showMore(v, new Set()), /<details class="show-more" data-board="show-9"><summary>[^<]+<\/summary><div class="show-info">/);
    assert.match(c.showMore(v, new Set(["show-9"])), /data-board="show-9" open>/);
    assert.equal(c.showMore({ id: 1, key: 999 }, new Set()), "");
  }
});

test("a talk about a song does not hide the song in the song list", () => {
  require("../shared/radio.js"); const R = globalThis.ZTMYRadio, D = require("../data.json"), m = R.songIndex(D, { seedKnown: true });
  for (const n of D.known_songs) assert.ok((m.get(n) || []).every(o => R.isSong(o.t)) || R.NON_SONG.test(R.nS(n)), n);
  const c = { esc: String, T: String }; vm.runInNewContext(section("const COVERS = {", "const ytLink") + ";globalThis.SONG_VIDEOS = SONG_VIDEOS", c);
  assert.deepEqual(D.known_songs.filter(n => !m.get(n).length && !R.NON_SONG.test(R.nS(n))).sort(), Object.keys(c.SONG_VIDEOS).sort());
  assert.ok(m.get("海馬成長痛").length >= 4); assert.equal(m.get("Blues In The Closet").length, 0);
});
