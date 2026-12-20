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
