const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../app.js"), "utf8");
function functions(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}

function fixture(delayed = true) {
  let time = 1800000000000, state = 1, ref;
  const writes = [];
  const c = {
    ANCH: {ms: 0, delayed}, DELAY_MS: 15000, delayLive: false, delayKnown: true,
    now: () => time, delaySamples: [], tick() {},
    localStorage: {setItem: (key, value) => writes.push(JSON.parse(value).ms)},
    ytPlayer: {getPlayerState: () => state, getMediaReferenceTime: () => ref},
    writes
  };
  vm.runInNewContext(functions("function setDelay(", "function loadYtApi("), c);
  c.sample = (delay, playing = true, interval = 2000) => {
    time += interval;
    state = playing ? 1 : 3;
    ref = delay === null ? 0 : (time - delay) / 1000;
    c.measureDelay();
  };
  return c;
}

test("live delay uses the median of three consistent readings", () => {
  const c = fixture();
  c.sample(18100); c.sample(17900);
  assert.deepEqual(c.writes, []);
  c.sample(18000);
  assert.deepEqual(c.writes, [18000]);
  assert.equal(c.ANCH.ms, 3000);
  for (const ms of [42000,42000,18000,18000,18000]) c.sample(ms);
  assert.deepEqual(c.writes, [18000]);
});

test("invalid timestamps, buffering and gaps break a pending correction", () => {
  for (const gap of [[null], [NaN], [180000], [-1], [25000,false], [25000,true,10000]]) {
    const c = fixture();
    c.sample(25000); c.sample(25000);
    c.sample(...gap); c.sample(25000);
    assert.deepEqual(c.writes, []);
    c.sample(25000); c.sample(25000);
    assert.deepEqual(c.writes, [25000]);
  }
});

test("a frozen media reference cannot keep increasing the delay", () => {
  const c = fixture();
  for (let ms = 16000; ms < 50000; ms += 2000) c.sample(ms);
  assert.deepEqual(c.writes, []);
});

test("a visitor's manual anchor does not shift with measured delay", () => {
  const c = fixture(false);
  for (let i = 0; i < 3; i++) c.sample(24000);
  assert.equal(c.DELAY_MS, 24000);
  assert.equal(c.ANCH.ms, 0);
});

test("switching privacy while loading keeps only the latest player", async () => {
  const hosts = [];
  const c = {
    STATION_ID: "mock", location: {origin:"https://example.test"},
    closePlayer() {}, clearInterval() {}, setInterval() {}, measureDelay() {},
    delaySamples: [], delayTimer: null, ytPlayer: null,
    loadYtApi: async () => ({ Player: function(id, opts) { hosts.push(opts.host); } })
  };
  vm.runInNewContext(functions("const plainPlayer =", "function closePlayer(") + "\nthis.fallback = plainPlayer", c);
  const box = {set innerHTML(html) { this.firstElementChild = {html}; }};
  await Promise.all([c.createPlayer(box,"acc"), c.createPlayer(box,"nc")]);
  assert.deepEqual(hosts, ["https://www.youtube-nocookie.com"]);
  await c.createPlayer(box,"acc");
  assert.equal(hosts.at(-1), "https://www.youtube.com");
  assert.match(c.fallback("acc"), /www\.youtube\.com\/embed/);
  assert.match(c.fallback("nc"), /www\.youtube-nocookie\.com\/embed/);
});

test("Card clock follows the selected instant, hour cycle and fractional zone offsets", () => {
  const c = {};
  vm.runInNewContext(functions("function tzOffset(", "function parseInTZ(") +
    functions("function cardTime(", "function renderStick("), c);
  const show = (zone, twelve=false, month=0) => c.cardTime(Date.UTC(2026,month,1,16,0,5),zone,"en-US",twelve);
  assert.equal(show("Asia/Taipei").time,"00:00:05");
  assert.match(show("Asia/Taipei",true).time,/12:00:05\sAM/);
  assert.equal(show("Asia/Kathmandu").label,"GMT+5:45");
  assert.equal(show("America/St_Johns").label,"GMT−3:30");
  assert.equal(show("America/St_Johns",false,6).label,"GMT−2:30");
});

test("split looks shrink the card only while the list sits below it; phones once the card has scrolled away", () => {
  const run = (width, look = "player", syncOpen = false, stripTop = 200) => {
    const classes = new Set(["hasp"]);
    const pin = {
      classList: {contains: c => classes.has(c), toggle: (c, on) => on ? classes.add(c) : classes.delete(c)},
      dataset: {}, offsetHeight: 600, getBoundingClientRect: () => ({top: 0})
    };
    const els = {
      pin, pinsent: {getBoundingClientRect: () => ({top: -200})},
      compactSong: {getBoundingClientRect: () => ({top: stripTop})},
      wplayer: {getBoundingClientRect: () => ({bottom: 200})},
      "stk-sync": {open:syncOpen, closest:()=>null},
      stage: {classList: {contains: () => false}}, program: {style: {}}
    };
    const c = {
      $: id => els[id], innerWidth: width, innerHeight: 900, scrollY: 800,
      document: {documentElement: {dataset: {look}, scrollHeight: 5000, style: {getPropertyValue: () => "0px"}}},
      getComputedStyle: () => ({top: "0"}), requestAnimationFrame() {}, window: {scrollTo() {}}
    };
    vm.runInNewContext(source.slice(source.indexOf("const splitLook"), source.indexOf("\n", source.indexOf("const splitLook"))) + "\n" +
      functions("let shrinkY = null", "function renderWatch("), c);
    c.updateShrink();
    return classes.has("shrunk");
  };
  assert.equal(run(1280), false);
  for (const look of ["classic","obs","fusion","player"]) {
    assert.equal(run(375,look,true,480), false);
    assert.equal(run(375,look,false,480), false);
    assert.equal(run(375,look,true), true);
    assert.equal(run(375,look,false), true);
  }
  assert.equal(run(960, "fusion"), false);
  assert.equal(run(959), true);
  assert.equal(run(959,"player",true), false);
  assert.equal(run(900, "fusion"), true);
  assert.equal(run(375, "classic"), true);
  assert.equal(run(1280, "classic"), false);
});
