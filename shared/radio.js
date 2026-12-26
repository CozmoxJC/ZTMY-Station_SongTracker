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
  const NAME_JA = { "傳雷歌單": "文禍伝雷 プレイリスト", "開會式": "開会式", "備菜": "下ごしらえ", "切菜": "野菜カット", "開吃": "いただきます", "烤肉(菜)": "焼き野菜串", "烤肉(菜": "焼き野菜串", "[外送Pizza]": "[出前ピザ]", "序 (走路)": "序（歩く）", "序(走進場)": "序（入場）" };

  // For matching: full-width to half-width, lower case, strip spaces and punctuation
  const nS = x => String(x || "").normalize("NFKC").toLowerCase().replace(/[\s『』「」()（）\[\]【】・\-–—_.,，。:：]/g, "");
  // Segment names that are not songs (matched against nS(name)); a track can also be marked "kind": "other" in data.json
  const NON_SONG = /^(mc|ナビゲータ|ナレーション|開幕|終幕|閉幕|開会|閉会|オープニング|エンディング|トーク|間奏)|(開幕|終幕)$|aboutsongwriting|^(序|終|焼き野菜串)$/;
  // Whether a track is a song (false for intros, MC, interludes and anything marked "kind": "other")
  const isSong = t => t.kind !== "other" && !NON_SONG.test(nS(t.song || t.name));
  // Segment names (not songs) in each display language; song names are never translated.
  // Keyed by the default (Japanese) name; a trailing circled number (MC①) and an English echo (" - MC1") are handled in segLabel.
  // Order of each entry: [zh-TW, zh-CN, en, ja, ko]. A name missing here is shown as it is.
  const SEG = {
    "OPENING": ["開場", "开场", "Opening", "OPENING", "오프닝"],
    "ENDING": ["結尾", "结尾", "Ending", "ENDING", "엔딩"],
    "MC": ["MC", "MC", "MC", "MC", "MC"],
    "MC (小声)": ["MC（小聲）", "MC（小声）", "MC (whispered)", "MC (小声)", "MC (작은 목소리)"],
    "ナレーション": ["旁白", "旁白", "Narration", "ナレーション", "내레이션"],
    "ナビゲーター": ["旁白", "旁白", "Narration", "ナビゲーター", "내레이션"],
    "開会式": ["開幕式", "开幕式", "Opening ceremony", "開会式", "개회식"],
    "閉会式（威風堂々）": ["閉幕式（威風堂堂）", "闭幕式（威风堂堂）", "Closing ceremony (Pomp and Circumstance)", "閉会式（威風堂々）", "폐회식 (위풍당당)"],
    "序": ["序幕", "序幕", "Intro", "序", "서막"],
    "序（歩く）": ["序幕（走路）", "序幕（走路）", "Intro (walking)", "序（歩く）", "서막 (걷기)"],
    "序（入場）": ["序幕（進場）", "序幕（进场）", "Intro (entrance)", "序（入場）", "서막 (입장)"],
    "終": ["終幕", "终幕", "Outro", "終", "종막"],
    "終(Ending Credit)": ["終幕（片尾名單）", "终幕（片尾字幕）", "Outro (end credits)", "終（エンドクレジット）", "종막 (엔딩 크레딧)"],
    "間奏": ["間奏", "间奏", "Interlude", "間奏", "간주"],
    "間奏(JAM SESSION)": ["間奏（即興合奏）", "间奏（即兴合奏）", "Interlude (jam session)", "間奏（ジャムセッション）", "간주 (잼 세션)"],
    "出前ピザ": ["外送披薩", "外卖披萨", "Pizza delivery", "出前ピザ", "피자 배달"],
    "[出前ピザ]": ["外送披薩", "外卖披萨", "Pizza delivery", "出前ピザ", "피자 배달"],
    "野菜カット": ["切菜", "切菜", "Cutting vegetables", "野菜カット", "채소 썰기"],
    "下ごしらえ": ["備料", "备料", "Prep", "下ごしらえ", "밑손질"],
    "焼き野菜串": ["烤蔬菜串", "烤蔬菜串", "Grilled vegetable skewers", "焼き野菜串", "채소 꼬치구이"],
    "いただきます": ["開動", "开动", "Let's eat", "いただきます", "잘 먹겠습니다"],
    "叢雲開幕": ["叢雲・開幕", "丛云・开幕", "Murakumo: opening", "叢雲開幕", "무라쿠모 개막"],
    "叢雲終幕": ["叢雲・終幕", "丛云・终幕", "Murakumo: finale", "叢雲終幕", "무라쿠모 종막"],
  };
  const SEG_LANGS = ["zh-TW", "zh-CN", "en", "ja", "ko"];
  // Display name of a segment in `lang` (e.g. segLabel("MC② - MC2", "en") = "MC②"); unknown names come back unchanged
  function segLabel(name, lang) {
    const s = String(name || "").trim(), base = s.replace(/\s*-\s*[A-Za-z]+\d*$/, ""), m = base.match(/^(.*?)\s*([①-⑳])$/);
    const key = m ? m[1] : base, num = m ? m[2] : "", e = SEG[key], li = SEG_LANGS.indexOf(lang);
    return e ? e[li < 0 ? 2 : li] + num : (base !== s ? base : s);
  }

  // A part of a song ("part" in data.json), shown after the song's name. "band": the band introduction in a live video's
  // last song (each instrument's solo in turn, then the song goes on). The song is split into entries with the same
  // "song": before, the part, after. Order as in SEG.
  const PART = { band: ["（樂團介紹）", "（乐团介绍）", " (band intro)", "（バンド紹介）", " (밴드 소개)"] };
  const partLabel = (t, lang) => { const e = t && PART[t.part]; if (!e) return ""; const li = SEG_LANGS.indexOf(lang); return e[li < 0 ? 2 : li]; };
  // the entry goes on with the song of the entry before it (a part was split off): not another song
  const isCont = (v, k) => k > 0 && !!v.tracks[k].song && nS(v.tracks[k - 1].song) === nS(v.tracks[k].song);
  // the rest of a song after its part: no new start to announce ("next: 正義" again would mislead), so "what comes next" skips it
  const isRest = (v, k) => isCont(v, k) && !v.tracks[k].part;

  // Live delay assumed when nothing better is known (a typical YouTube player shows the stream about 15 s late).
  // A broadcast-based anchor ("basis": "broadcast" in data.json) is shifted by this much so times match what viewers see.
  const DEFAULT_DELAY_S = 15;
  // Lengths measured on the radio itself (start of one video to the start of the next, gaps included) replace the YouTube lengths.
  // They are kept in their own field, radio_duration, so the weekly refresh of the YouTube data never overwrites them.
  const useRadioDurations = D => D.videos.forEach(v => { if (v.radio_duration > 0) v.duration = v.radio_duration; });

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

  // The index stores the first segment of each performance, including split live songs.
  function playingOccurrence(c, o) {
    if (!c || c.v.id !== o.v.id || c.k < 0) return false;
    let k = c.k;
    while (isCont(c.v, k)) k--;
    return k === o.k;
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
      if (isCont(v, k)) return;   // the same song going on after a part (band intro): one place, the song's first entry
      // a talk about a song ("About Songwriting") is not that song: it keeps its own name
      const key = isSong(t) ? canon(raw) : raw; if (!m.has(key)) m.set(key, []); m.get(key).push({ v, t, k });
    }));
    return m;
  }

  // From data.json as downloaded to R = { D, TOTAL, ANCH }: the view of a visitor without their own records
  // (estimate missing durations, default names, loop offsets, reference point). Used by the Worker.
  function prepare(raw, delayS) {
    const D = JSON.parse(JSON.stringify(raw));
    useRadioDurations(D);
    estimateMissing(D, raw.loop || 0);
    localizeNames(D);
    const TOTAL = layout(D), ANCH = anchorOf(D, D.anchor, 0);
    if (D.anchor && D.anchor.basis === "broadcast") ANCH.ms += (delayS ?? DEFAULT_DELAY_S) * 1000;   // as seen on a typical player
    return { D, TOTAL, ANCH };
  }

  globalThis.ZTMYRadio = { NAME_JA, nS, NON_SONG, isSong, isOnly, SEG, PART, partLabel, isCont, isRest, segLabel, DEFAULT_DELAY_S, useRadioDurations, mod, localizeNames, estimateMissing, layout, anchorOf, pos, pickTrack, locate, nextAt, playingOccurrence, songIndex, prepare };
})();
