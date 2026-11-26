// Radio schedule maths shared by the website (app.js) and the Cloudflare Worker (Discord bot and API).
// One copy, so the site, the bot and the API always give the same answer from the same data.json.
//
// Written as a plain script that puts everything on globalThis.ZTMYRadio, so it works both ways:
//   - the website loads it with <script src="shared/radio.js"> before app.js;
//   - the Worker imports it (import "../../shared/radio.js") and wrangler bundles it.
// Idea: the radio loops in a fixed order. position = (time - reference time) mod loop length,
// then the cumulative video durations tell which video (and which track) that is.
(function () {
  // Default (Japanese) names for the group and for segment names that were typed in Chinese.
  // To add more, put "name as typed": "default name" here.
  const NAME_JA = { "傳雷歌單": "文禍伝雷 プレイリスト", "開會式": "開会式", "備菜": "下ごしらえ", "切菜": "野菜カット", "開吃": "いただきます", "烤肉(菜": "焼き野菜", "[外送Pizza]": "[出前ピザ]", "序 (走路)": "序（歩く）", "序(走進場)": "序（入場）" };

  // For matching: full-width to half-width, lower case, strip spaces and punctuation
  const nS = x => String(x || "").normalize("NFKC").toLowerCase().replace(/[\s『』「」()（）\[\]【】・\-–—_.,，。:：]/g, "");
  // Segment names that are not songs (matched against nS(name)); a track can also be marked "kind": "other" in data.json
  const NON_SONG = /^(mc|ナビゲータ|ナレーション|開幕|終幕|閉幕|開会|閉会|オープニング|エンディング|トーク|間奏)|aboutsongwriting|^(序|終)$/;
  // Whether a track is a song (false for intros, MC, interludes and anything marked "kind": "other")
  const isSong = t => t.kind !== "other" && !NON_SONG.test(nS(t.song || t.name));
  // Radio only = played only on the radio and not public on the YouTube channel (no youtube_id, or "station_only": true)
  const isOnly = v => !v.youtube_id || v.station_only === true;
  const mod = (a, n) => ((a % n) + n) % n;

  // Applies the default Japanese names to groups and segment names (changes D in place).
  function localizeNames(D) {
    D.videos.forEach(v => {
      if (v.group && NAME_JA[v.group]) v.group = NAME_JA[v.group];
      v.tracks.forEach(t => { const k = (t.name || "").trim(); if (NAME_JA[k]) { if (t.song === t.name) t.song = NAME_JA[k]; t.name = NAME_JA[k]; } });
    });
  }

  // Videos whose duration is still unknown get an estimate: "loop length − known durations" split by track count
  // (multi-track videos are usually longer). Marks them est: true. Changes D in place.
  function estimateMissing(D, loop) {
    const unk = D.videos.filter(v => !(v.duration > 0)), ks = D.videos.reduce((a, v) => a + (v.duration > 0 ? v.duration : 0), 0);
    const wt = v => Math.max(1, v.tracks.length), W = unk.reduce((a, v) => a + wt(v), 0);
    unk.forEach(v => { v.est = true; v.duration = v.duration_est || (loop && loop > ks ? Math.round((loop - ks) * wt(v) / W) : 600 * wt(v)); });
  }

  // Each video's start within the loop (v.off, seconds); returns the loop length.
  function layout(D) {
    let t = 0;
    D.videos.forEach(v => { v.off = t; t += v.duration || 0; });
    return t;
  }

  // Reference point: the time (ms) at which loop position `off` played. nudgeS = manual fine-tuning in seconds.
  function anchorOf(D, a, nudgeS) {
    const av = D.videos.find(v => v.id === a.video_id);
    return { ms: Date.parse(a.start) - (nudgeS || 0) * 1000, off: av ? av.off : 0, vid: a.video_id };
  }

  // R = { D, TOTAL, ANCH }. Position in the loop (seconds) at time ms.
  const pos = (R, ms) => mod((ms - R.ANCH.ms) / 1000 + R.ANCH.off, R.TOTAL);

  // Picks "which track is playing" inside a video. Only tracks with a known start are used; if an unknown-start segment
  // follows, the result is flagged fuzzy (it may be a later segment).
  function pickTrack(v, w) {
    if (v.tracks.length === 1) return { k: 0, fuzzy: false };
    const known = []; v.tracks.forEach((t, i) => { if (t.start != null) known.push(i); });
    if (!known.length) return { k: -1, fuzzy: false };
    let best = -1; known.forEach(i => { if (v.tracks[i].start <= w) best = i; });
    if (best < 0) return { k: 0, fuzzy: known[0] > 0 };        // before the first known start
    const nxt = known.find(i => i > best), end = nxt == null ? v.tracks.length : nxt;
    return { k: best, fuzzy: end - best > 1 };
  }

  // Given a time, returns which video is playing (index i, video v), how many seconds in, and which track.
  function locate(R, ms) {
    const p = pos(R, ms), V = R.D.videos; let i = V.length - 1;
    while (V[i].off > p) i--;
    const v = V[i], within = p - v.off, r = pickTrack(v, within);
    return { i, v, within, k: r.k, track: r.k >= 0 ? v.tracks[r.k] : null, fuzzy: r.fuzzy };
  }

  // Next time (ms) at or after `ms` that loop position `loopOff` (seconds) plays.
  function nextAt(R, ms, loopOff) {
    const base = R.ANCH.ms + (loopOff - R.ANCH.off) * 1000, L = R.TOTAL * 1000;
    return base + Math.ceil((ms - base) / L) * L;
  }

  // Song index: a name that contains a known song name (e.g. "秒針を噛む-Byoushinwo Kamu") is grouped under that song;
  // the rest keep their own name. Map: song name -> [{ v, t, k }] (every place it plays).
  //   seedKnown: also list known songs that the radio does not play (empty list)   — the website's "Find a song"
  //   skipOther: leave out segments that are not songs                              — the bot and the API
  function songIndex(D, opt) {
    opt = opt || {};
    const hasCJK = k => /[^\x00-\x7f]/.test(k);
    const kn = (D.known_songs || []).map(x => [x, nS(x)]).filter(([, k]) => hasCJK(k) ? k.length >= 2 : k.length >= 5).sort((p, q) => q[1].length - p[1].length);
    const canon = name => { const n = nS(name), hit = kn.find(([, k]) => n === k || n.includes(k)); return hit ? hit[0] : name; };
    const m = new Map(opt.seedKnown ? (D.known_songs || []).map(x => [x, []]) : []);
    D.videos.forEach(v => v.tracks.forEach((t, k) => {
      const raw = t.song || t.name; if (!raw) return;
      if (opt.skipOther && !isSong(t)) return;
      const key = canon(raw); if (!m.has(key)) m.set(key, []); m.get(key).push({ v, t, k });
    }));
    return m;
  }

  // From data.json as downloaded to R = { D, TOTAL, ANCH }: the view of a visitor without their own records
  // (estimate missing durations, default names, loop offsets, reference point). Used by the Worker.
  function prepare(raw) {
    const D = JSON.parse(JSON.stringify(raw));
    estimateMissing(D, raw.loop || 0);
    localizeNames(D);
    const TOTAL = layout(D);
    return { D, TOTAL, ANCH: anchorOf(D, D.anchor, 0) };
  }

  globalThis.ZTMYRadio = { NAME_JA, nS, NON_SONG, isSong, isOnly, mod, localizeNames, estimateMissing, layout, anchorOf, pos, pickTrack, locate, nextAt, songIndex, prepare };
})();
