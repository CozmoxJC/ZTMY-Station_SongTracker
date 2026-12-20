const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
require("../shared/radio.js");
const R = globalThis.ZTMYRadio;
const source = fs.readFileSync(path.join(__dirname, "../shared/station-ui.js"), "utf8");
const radio = R.prepare(require("../data.json"));
const ui = vm.runInNewContext(source + "\nStationUI", {
  RADIO: R, LANG: "en", T: key => key, segLabel: name => R.segLabel(name, "en"),
  locate: ms => R.locate(radio, ms)
});

function checkRange(start, end) {
  const rows = ui.segments(start, end);
  let cursor = start;
  for (const row of rows) {
    assert.equal(row.start, cursor);
    assert.ok(row.end > cursor);
    assert.equal(row.video.id, R.locate(radio, cursor + 1).v.id);
    if (row.end - cursor > 3) {
      const last = R.locate(radio, row.end - 1);
      assert.equal(last.v.id, row.video.id);
      assert.equal(last.k, row.trackIndex);
    }
    cursor = row.end;
  }
  assert.equal(cursor, end);
  return rows;
}

test("the next hour reaches the end across every video and track boundary", () => {
  for (const video of radio.D.videos) {
    for (const offset of [0, ...video.tracks.map(t => t.start).filter(Number.isFinite)]) {
      const ms = Math.round(R.nextAt(radio, radio.ANCH.ms, video.off + offset));
      checkRange(ms - 1234, ms - 1234 + 3600000);
    }
  }
});

test("the card and list agree around fractional second boundaries", () => {
  const view = vm.runInNewContext(source + "\nStationUI", { hms: s => s });
  assert.equal(view.remainingTime(105.00000001), 105);
  assert.equal(view.remainingTime(104.99999999), 105);
  assert.equal(view.remainingTime(0.8), 1);
  assert.equal(view.remainingTime(-1), 0);
});

test("edition badges distinguish releases without assuming every source is live", () => {
  assert.equal(ui.edition("『Example』MV (Example)"), "MV");
  assert.equal(ui.edition("『Example』(from ROAD GAME『Tour』)"), "LIVE");
  assert.equal(ui.edition("『Example』（Audio Track）"), "Audio Track");
  assert.equal(ui.edition("『Example』Lyric Video"), "Lyric Video");
  assert.equal(ui.edition("『Example』 (from an album)"), "");
  assert.equal(ui.edition("『Example』"), "");
});

test("the timeline includes the entire loop even across fractional boundaries", () => {
  const start = Math.round(R.nextAt(radio, radio.ANCH.ms, 0));
  const rows = checkRange(start, start + Math.round(radio.TOTAL * 1000));
  const videos = [...new Set(rows.map(row => row.video.id))];
  assert.deepEqual(videos, radio.D.videos.map(v => v.id));
});

test("daily schedule covers short, regular and long local days", () => {
  for (const hours of [23, 24, 25]) {
    const start = Date.UTC(2026, 2, 8, 5);
    checkRange(start, start + hours * 3600000);
  }
  assert.equal(ui.shiftDate("2028-03-01", -1), "2028-02-29");
  assert.equal(ui.shiftDate("2026-12-31", 1), "2027-01-01");
});

test("unknown starts stay unlabelled until a known boundary", () => {
  for (const [starts, expected] of [
    [[null, null], ["unknown"]],
    [[null, 45], ["unknown", "Track 2"]],
    [[0, null, 60], ["unknown", "Track 3"]]
  ]) {
    const tracks = starts.map((start, i) => ({ start, name: "Track " + (i + 1) }));
    const schedule = {
      ANCH: { ms: 0, off: 0 }, TOTAL: 90,
      D: { videos: [{ id: 1, duration: 90, off: 0, tracks }] }
    };
    const view = vm.runInNewContext(source + "\nStationUI", {
      RADIO: R, LANG: "en", T: key => key === "曲目起點未知" ? "unknown" : key,
      locate: ms => R.locate(schedule, ms)
    });
    const rows = view.segments(0, 90000);
    assert.deepEqual(Array.from(rows, r => r.name), expected);
    assert.equal(rows.at(-1).end, 90000);
    if (rows.length > 1) assert.equal(rows[1].start, starts.at(-1) * 1000);
  }
});

test("public thumbnails load lazily without sending the page URL", () => {
  const view = vm.runInNewContext(source + "\nStationUI", {watchMode: "acc"});
  const html = view.thumb({id: 7, youtube_id: "aB12_cD3-ef"});
  assert.ok(html.includes('src="https://i.ytimg.com/vi/aB12_cD3-ef/mqdefault.jpg"'));
  assert.ok(html.includes('loading="lazy"'));
  assert.ok(html.includes('referrerpolicy="no-referrer"'));
});

test("private mode stays local and missing or invalid IDs use the station cover in standard mode", () => {
  const ctx = {watchMode: "nc", STATION_ID: "station1234", Blob, URL};
  const view = vm.runInNewContext(source + "\nStationUI", ctx);
  const video = {id: 1, youtube_id: "aB12_cD3-ef"};
  const local = view.thumb(video);
  assert.ok(local.includes('src="blob:'));
  assert.ok(!local.includes("ytimg"));
  assert.equal(view.thumb({id: 1}), local);
  ctx.watchMode = "acc";
  for (const youtube_id of [null, "", "bad", 'a" onerror="x', "aB12_cD3-ef/"]) {
    assert.ok(view.thumb({id: 1, youtube_id}).includes('src="https://i.ytimg.com/vi/station1234/hqdefault.jpg"'));
  }
  assert.notEqual(view.thumb(video), local);
  view.invalidate();
});

test("thumbnail URLs are shared per video and released on invalidation", () => {
  const active = new Set();
  let index = 0;
  const view = vm.runInNewContext(source + "\nStationUI", {
    watchMode: "nc", STATION_ID: "station1234", Blob, URL: {
      createObjectURL(blob) {
        assert.equal(blob.type, "image/svg+xml");
        const url = "blob:test-" + ++index;
        active.add(url);
        return url;
      },
      revokeObjectURL(url) { assert.ok(active.delete(url)); }
    }
  });
  const html = view.thumb({id:1});
  assert.ok(html.length < 150);
  assert.equal(view.thumb({id:1}), html);
  assert.notEqual(view.thumb({id:2}), html);
  assert.equal(active.size, 2);
  view.invalidate();
  assert.equal(active.size, 0);
  assert.notEqual(view.thumb({id:1}), html);
});
