// Content that a person writes by hand, checked against the list in data.json: introductions, original artists, links.
// Not named *.test.cjs on purpose: the program that writes an automatically found list into data.json runs only those.
// A new video has no introduction yet, and that must not keep the list from being published.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
require("../shared/radio.js");
const source = fs.readFileSync(require.resolve("../app.js"), "utf8");
// Videos in which a song is explained, not played
const TALK = /About Songwriting/;
// Neither a song of the band nor a cover with an original artist
const OTHER = ["Reせんとくん 平城京召喚"];

function section(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}

test("every video has an introduction, and every introduction a video", () => {
  const c = { esc: String, T: String }; vm.runInNewContext(section("const SHOWS = [", "const ytLink") + ";globalThis.SHOWS = SHOWS", c);
  const own = c.SHOWS.flatMap(s => s[0]), keys = require("../data.json").videos.map(v => v.key), missing = keys.filter(k => !own.includes(k)); assert.deepEqual(missing, []); assert.ok(own.every(k => k >= 1 && k <= require("../data.json").last_key)); assert.equal(new Set(own).size, own.length);
});

test("covers name the original artist, and songs the radio does not play link to an official upload", () => {
  const D = require("../data.json"), seen = new Set(require("../seen_uploads.json")), nS = s => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  const outside = D.videos.flatMap(v => v.tracks.filter(t => t.name && globalThis.ZTMYRadio.isSong(t)).map(t => t.song || t.name)).filter(n => !D.known_songs.includes(n) && !TALK.test(n) && !OTHER.includes(n));
  const namesOf = L => L.videos.flatMap(v => v.tracks.map(t => t.song || t.name || "")), names = namesOf(D);
  // Videos that left the radio keep their texts here, in case they come back
  const ever = [...names, ...D.previous_lists.flatMap(l => namesOf(require("../" + l.file)))];
  for (const LANG of ["zh-Hant", "zh-CN", "en", "ja", "ko"]) {
    const words = LANG === "zh-Hant" ? null : require(`../i18n/${LANG}.json`);
    const c = { esc: String, nS, T: (k, p = {}) => { if (words) assert.ok(words[k], `${LANG}: ${k}`); return (words ? words[k] : k).replace(/\{(\w+)\}/g, (_, x) => p[x]); } };
    vm.runInNewContext(section("const COVERS = {", "const ytLink") + ";Object.assign(globalThis, { COVERS, SONG_VIDEOS, coverInfo, officialLink })", c);
    for (const [song, [artist, id]] of Object.entries(c.COVERS)) {
      assert.ok(ever.some(n => nS(n).includes(nS(song))), song);
      assert.ok(c.coverInfo(song).includes(artist)); assert.equal(c.coverInfo(song).includes("youtu.be"), !!id);
    }
    // "Find a song" lists a song outside known_songs as a cover: it is one, or it was forgotten there
    for (const n of outside) assert.ok(c.coverInfo(n), `${n}: add it to known_songs, or its original artist to COVERS`);
    assert.equal(c.coverInfo("ultra魂"), ""); assert.equal(c.coverInfo(""), ""); assert.equal(c.officialLink(), "");
    for (const [song, [id]] of Object.entries(c.SONG_VIDEOS)) {
      assert.ok(seen.has(id), song); assert.ok(D.known_songs.some(k => (k.name || k) === song), song);
      assert.ok(!names.some(n => nS(n) === nS(song)), song);
    }
  }
});

test("songs that are only talked about, or not played at all, have a link", () => {
  const R = globalThis.ZTMYRadio, D = require("../data.json"), m = R.songIndex(D, { seedKnown: true });
  const c = { esc: String, T: String }; vm.runInNewContext(section("const COVERS = {", "const ytLink") + ";globalThis.SONG_VIDEOS = SONG_VIDEOS", c);
  assert.deepEqual(D.known_songs.filter(n => !m.get(n).length && !R.NON_SONG.test(R.nS(n))).sort(), Object.keys(c.SONG_VIDEOS).sort());
  assert.ok(m.get("海馬成長痛").length >= 4); assert.equal(m.get("Blues In The Closet").length, 0);
});

test("every song of the band has an official English name, and every name a song", () => {
  require("../shared/song-names.js"); const { NAMES, songName } = globalThis.ZTMYSongNames, D = require("../data.json"), R = globalThis.ZTMYRadio;
  const covers = ["琥珀色の街、上海蟹の朝", ...OTHER], songs = new Set([...D.known_songs, ...D.videos.flatMap(v => v.tracks.filter(t => t.name && R.isSong(t)).map(t => t.song || t.name))].filter(s => !TALK.test(s)));
  assert.deepEqual([...songs].filter(s => !NAMES.en[s] && !covers.includes(s)), []);
  assert.deepEqual(Object.keys(NAMES["zh-TW"]).sort(), Object.keys(NAMES["zh-CN"]).sort());
  for (const l in NAMES) assert.deepEqual(Object.keys(NAMES[l]).filter(s => !songs.has(s)), [], l);
  assert.equal(songName("残機", "en"), "Time Left"); assert.equal(songName("残機", "zh-TW"), "殘機"); assert.equal(songName("残機", "ja"), "");
  assert.equal(songName("勘ぐれい", "ko"), "감 그레이"); assert.equal(songName("はゔぁ", "ko"), "Have A"); assert.equal(songName("正義", "zh-TW"), ""); assert.equal(songName("正義", "zh-CN"), ""); assert.equal(songName("TAIDADA", "en"), "");
  assert.equal(songName("秒針を噛む", "en", "秒針を噛む - Byoushinwo Kamu"), ""); assert.equal(songName("残機", "es"), "Time Left"); assert.equal(songName("新しい曲", "en"), "");
});
