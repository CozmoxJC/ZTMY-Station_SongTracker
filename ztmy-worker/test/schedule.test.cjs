// Run with Node 24 and the Worker's local esbuild installation.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { worker, app, data } = require("./worker-fixture.cjs");

test("live status preserves the last pause on failures and ignores late responses", async () => {
  const ctx = vm.createContext({ RAW0: data, AbortSignal, WORKER: "", liveSig: "", PAUSE: null, LIVE: null, RAW: data, FPNOW: null });
  vm.runInContext(app.match(/let liveRequest = 0;[\s\S]*?async function loadLive\(\) \{[\s\S]*?\n}/)[0], ctx);
  ctx.fetch = async () => Response.json({ active: true, mode: "observing", now: { id: 1 } });
  await ctx.loadLive();
  const pause = ctx.PAUSE;
  assert.ok(pause);
  for (const response of [Response.json({ error: "failed" }, { status: 503 }), Response.json({}),
    new Response("bad"), Response.json({ active: true, mode: "confirmed" }), null]) {
    ctx.fetch = async () => { if (!response) throw Error("offline"); return response; };
    await ctx.loadLive();
    assert.equal(ctx.PAUSE, pause);
    assert.equal(ctx.FPNOW.id, 1);
  }
  let finish;
  ctx.fetch = () => new Promise(resolve => { finish = resolve; });
  const old = ctx.loadLive();
  ctx.fetch = async () => Response.json({ active: true, mode: "observing", since: 123 });
  await ctx.loadLive();
  finish(Response.json({ active: false }));
  await old;
  assert.equal(ctx.PAUSE.since, 123);
  ctx.fetch = async () => Response.json({ active: false });
  await ctx.loadLive();
  assert.equal(ctx.PAUSE, null);
  const confirmed = { active: true, mode: "confirmed", confirmed_at: Date.parse("2099-01-01"),
    list: data.videos.map(({ id }) => ({ id })), anchor: { index: 0, start: Date.now() } };
  ctx.fetch = async () => Response.json(confirmed);
  await ctx.loadLive();
  assert.equal(ctx.LIVE.confirmed_at, confirmed.confirmed_at);
  const valid = ctx.RAW;
  ctx.fetch = async () => Response.json({ active: false }, { status: 503 });
  await ctx.loadLive();
  assert.equal(ctx.RAW, valid);
  assert.equal(ctx.LIVE.confirmed_at, confirmed.confirmed_at);
});

test("an incorporated confirmation survives renumbering, newer unknown IDs still keep the pause", async () => {
  const at = Date.parse("2026-12-01T00:00:00Z");
  const ctx = vm.createContext({ RAW0: { ...data, list_confirmed: new Date(at).toISOString() },
    AbortSignal, WORKER: "", liveSig: "", PAUSE: null, LIVE: null, RAW: data, FPNOW: null, T: String });
  vm.runInContext(app.match(/let liveRequest = 0;[\s\S]*?async function loadLive\(\) \{[\s\S]*?\n}/)[0], ctx);
  const load = async value => {
    ctx.fetch = async () => Response.json(value);
    await ctx.loadLive();
  };
  await load({ active: true, mode: "observing" });
  const stale = { active: true, mode: "confirmed", confirmed_at: at, anchor: { index: 0, start: at },
    list: data.videos.map(v => ({ id: v.id + 10000 })) };
  await load({ ...stale, confirmed_at: at + 120000 });
  assert.ok(ctx.PAUSE);
  await load({ ...stale, confirmed_at: 0 });
  assert.ok(ctx.PAUSE);
  await load(stale);
  assert.equal(ctx.PAUSE, null);
  assert.equal(ctx.RAW, ctx.RAW0);
  await load({ ...stale, confirmed_at: at + 120000,
    list: [{ n: 1, len: 20, tracks: ["Intro"] }, ...data.videos.map(v => ({ id: v.id }))] });
  assert.equal(ctx.RAW.videos[0].live_new, true);
});

for (const race of [false, true]) test("clear only the observed confirmation, race=" + race, async () => {
  const { db, env, api, ctx } = worker();
  const save = obj => db.prepare("INSERT OR REPLACE INTO state VALUES ('liveList', ?)").run(JSON.stringify(obj));
  save({ active: true, mode: "confirmed", confirmed_at: 100000 });
  ctx.fetch = async () => {
    if (race) save({ active: true, mode: "observing" });
    return Response.json({ ...data, list_confirmed: new Date(100000).toISOString() });
  };
  assert.equal((await api.liveNow(env)).active, race);
  assert.equal(JSON.parse(db.prepare("SELECT v FROM state").get().v).active, race);
  db.close();
});

test("search, Discord and API match all three segments of a split performance", async () => {
  const { api, ctx, env, db } = worker();
  const R = await api.loadRadio(env), z = ctx.ZTMYRadio;
  const index = z.songIndex(R.D, { skipOther: true });
  const identity = x => x;
  const page = vm.createContext({ RADIO: z, ready: () => true, EDIT: false, TOTAL: R.TOTAL,
    StationUI: { thumb: video => `<img data-video="${video.id}">`, edition: () => "" },
    tfmt: identity, localStorage: { getItem: () => null },
    locate: ms => z.locate(R, ms), nextAt: (ms, p) => z.nextAt(R, ms, p),
    T: identity, hms: identity, fmt: identity, esc: identity, segName: t => t.name, onlyTag: () => "", ytLink: () => "" });
  vm.runInContext(app.match(/function occHtml\(occ\)[\s\S]*?\n}/)[0], page);
  vm.runInContext(app.slice(app.indexOf("const AIR_HOURS"), app.indexOf("// Match the thumbnail")), page);
  let checked = 0, expected = 0;
  // a video may be shorter on the radio now than when its tracks were timed: what starts after its end is not played
  const played = (v, j) => v.tracks[j].start + 1 < v.duration;
  for (const v of R.D.videos) for (const [k, track] of v.tracks.entries()) {
    if (track.part !== "band" || !played(v, k)) continue;
    expected += played(v, k + 1) ? 3 : 2;
    const [name, occ] = [...index].find(([, rows]) => rows.some(o => o.v === v && o.k === k - 1));
    const at = j => R.ANCH.ms + (v.off + v.tracks[j].start - R.ANCH.off) * 1000;
    for (const j of [k - 1, k, k + 1].filter(j => played(v, j))) {
      ctx.now = page.qms = at(j) + 1000;
      const html = page.occHtml(occ);
      assert.ok(html.includes(`class="nowitem"><img data-video="${v.id}">`));
      assert.ok(html.includes(`class="nowitem"><b>▶ 正在播放（{t} 開始）</b>`));
      const playing = (await api.apiNext(env, name, 1)).playing_now;
      assert.equal(playing.length, 1);
      assert.equal(playing[0].at, new Date(Math.round(at(k - 1))).toISOString());
      assert.match(await api.cmdNext(env, "en", name, 1), /<t:\d+:t>/);
      checked++;
    }
    page.qms = at(k - 1) - 1000;
    assert.doesNotMatch(page.occHtml(occ), /nowitem/);
  }
  assert.equal(checked, expected);   // however many the present list has
  db.close();
});

test("overlapping reminder windows keep the second performance distinct", async () => {
  const { api, ctx, env, db } = worker();
  const sent = [];
  api.mock(async (_, user, message) => sent.push(message));
  ctx.fetch = async () => Response.json({
    anchor: { video_id: 1, start: new Date(300000).toISOString() },
    videos: [1, 2].map(id => ({ id, duration: 180, title: "show " + id,
      tracks: [{ name: "sample", song: "sample", start: 0 }] }))
  });
  db.exec("INSERT INTO reminders (id,user_id,song,lang,lead_min,repeat,next_at,created_at) VALUES (1,'user','sample','en',5,1,0,0)");
  await api.sendReminders(env);
  ctx.now = 180000;
  await api.sendReminders(env);
  assert.equal(sent.length, 2);
  assert.match(sent[0], /<t:300:t>/);
  assert.match(sent[1], /<t:480:t>/);
  db.close();
});

for (const repeat of [0, 1]) for (const start of [5, 8, 4, -2]) {
  test("reminder repeat=" + repeat + " play in minutes=" + start, async () => {
    const { api, ctx, env, db } = worker();
    const m = 60000;
    ctx.fetch = async () => Response.json({
      anchor: { video_id: 1, start: new Date(start * m).toISOString() },
      videos: [{ id: 1, duration: 3600, title: "test", tracks: [{ name: "sample", song: "sample", start: 0 }] }]
    });
    const sent = [];
    api.mock(async (_, user, message) => sent.push(message));
    db.prepare("INSERT INTO reminders (id,user_id,song,lang,lead_min,repeat,next_at,created_at) VALUES (1,'user','sample','en',5,?,0,0)").run(repeat);
    const due = () => db.prepare("SELECT next_at FROM reminders").get()?.next_at;
    db.prepare("INSERT INTO state VALUES ('liveList', ?)").run(JSON.stringify({ active: true, mode: "observing" }));
    await api.sendReminders(env);
    assert.equal(due(), 0);
    assert.equal(sent.length, 0);
    db.exec("DELETE FROM state");
    await api.sendReminders(env);
    const play = start < 0 ? start + 60 : start;
    if (play > 5) {
      assert.equal(sent.length, 0);
      assert.equal(due(), (play - 5) * m);
      ctx.now = due();
      await api.sendReminders(env);
    }
    await api.sendReminders(env);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].includes("<t:" + play * 60 + ":t>"));
    assert.equal(due(), repeat ? (play + 55) * m : undefined);
    db.close();
  });
}

test("the maintainer's DM names the video and then the song or the talk part", async () => {
  const w = worker(), R = await w.api.loadRadio(w.env), { locate } = w.api;
  const say = async t => w.api.playingThen(w.env, new Date(t).toISOString()), seen = {}, done = new Set();
  // the whole loop, whatever the time is now: every kind four times, every part with a name of its own once
  for (let t = Date.now(), end = t + R.TOTAL * 1000; t < end; t += 20000) {
    const c = locate(R, t), v = c.v, k = c.track, kind = v.tracks.length === 1 ? "single" : c.fuzzy || !k?.name ? "unsure" : k.part ? "part" : /^MC/.test(k.name) ? "mc" : "song";
    if (kind === "part" ? done.has(k.name) : seen[kind] > 3) continue;
    done.add(k?.name);
    seen[kind] = (seen[kind] || 0) + 1;
    const s = await say(t);
    assert.ok(s.startsWith("♪ 推算當時播放：#" + v.id + " "), s);
    assert.match(s, /（\d+:\d\d \/ \d+:\d\d）$/);
    if (kind !== "single") assert.ok(s.includes(" " + v.title), s);
    // what is not a song goes by its name in Chinese
    if (kind === "song" || kind === "mc" || kind === "part") assert.ok([k.name, w.api.segLabel(k.name, "zh-TW")].some(n => s.includes(v.title + "｜" + n)), s);
    if (kind === "unsure") assert.ok(!s.includes("｜" + (k?.name || "?")), s);
    if (kind === "part") assert.match(s, /樂團介紹|（/);
  }
  assert.ok(seen.single && seen.song && seen.mc, JSON.stringify(seen));
});
