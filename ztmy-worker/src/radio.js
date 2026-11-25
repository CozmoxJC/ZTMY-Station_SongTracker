// Radio schedule maths for the Discord bot. A port of the website's app.js (build / locate / pickTrack / nextAt /
// songIndex), so the bot and the site always give the same answer from the same data.json.

const DATA_URL = "https://cozmoxjc.github.io/ZTMY-Station_SongTracker/data.json";
const CACHE_MS = 5 * 60 * 1000;   // re-read data.json at most every 5 minutes
let cache = null;                 // { at, R } kept while this Worker instance stays warm

// Same Japanese names as the site (NAME_JA in app.js)
const NAME_JA = { "傳雷歌單": "文禍伝雷 プレイリスト", "開會式": "開会式", "備菜": "下ごしらえ", "切菜": "野菜カット", "開吃": "いただきます", "烤肉(菜": "焼き野菜", "[外送Pizza]": "[出前ピザ]", "序 (走路)": "序（歩く）", "序(走進場)": "序（入場）" };
const NON_SONG = /^(mc|ナビゲータ|ナレーション|開幕|終幕|閉幕|開会|閉会|オープニング|エンディング|トーク|間奏)|aboutsongwriting|^(序|終)$/;
export const nS = x => String(x || "").normalize("NFKC").toLowerCase().replace(/[\s『』「」()（）\[\]【】・\-–—_.,，。:：]/g, "");
const mod = (a, n) => ((a % n) + n) % n;

export async function loadRadio(env) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.R;
  const r = await fetch((env && env.DATA_URL) || DATA_URL, { cf: { cacheTtl: 300 } });
  if (!r.ok) throw new Error(`data.json ${r.status}`);
  const R = prepare(await r.json());
  cache = { at: Date.now(), R };
  return R;
}

// Same steps as the site for a visitor without local records: estimate missing durations, localize names, offsets.
export function prepare(raw) {
  const D = JSON.parse(JSON.stringify(raw)), loop = raw.loop || 0;
  const unk = D.videos.filter(v => !(v.duration > 0)), ks = D.videos.reduce((a, v) => a + (v.duration > 0 ? v.duration : 0), 0);
  const wt = v => Math.max(1, v.tracks.length), W = unk.reduce((a, v) => a + wt(v), 0);
  unk.forEach(v => { v.est = true; v.duration = v.duration_est || (loop && loop > ks ? Math.round((loop - ks) * wt(v) / W) : 600 * wt(v)); });
  D.videos.forEach(v => {
    if (v.group && NAME_JA[v.group]) v.group = NAME_JA[v.group];
    v.tracks.forEach(t => { const k = (t.name || "").trim(); if (NAME_JA[k]) { if (t.song === t.name) t.song = NAME_JA[k]; t.name = NAME_JA[k]; } });
  });
  let t = 0;
  D.videos.forEach(v => { v.off = t; t += v.duration; });
  const a = D.anchor, av = D.videos.find(v => v.id === a.video_id);
  return { D, TOTAL: t, ANCH: { ms: Date.parse(a.start), off: av ? av.off : 0 } };
}

export function locate(R, ms) {
  const { D, TOTAL, ANCH } = R, p = mod((ms - ANCH.ms) / 1000 + ANCH.off, TOTAL);
  let i = D.videos.length - 1;
  while (D.videos[i].off > p) i--;
  const v = D.videos[i], within = p - v.off, k = pickTrack(v, within);
  return { i, v, within, k, track: k >= 0 ? v.tracks[k] : null };
}

function pickTrack(v, w) {
  if (v.tracks.length === 1) return 0;
  const known = []; v.tracks.forEach((t, i) => { if (t.start != null) known.push(i); });
  if (!known.length) return -1;
  let best = -1; known.forEach(i => { if (v.tracks[i].start <= w) best = i; });
  return best < 0 ? 0 : best;
}

// Next time (ms) at or after `ms` that loop position `loopOff` (seconds) plays.
export function nextAt(R, ms, loopOff) {
  const base = R.ANCH.ms + (loopOff - R.ANCH.off) * 1000, L = R.TOTAL * 1000;
  return base + Math.ceil((ms - base) / L) * L;
}

// Whether a track is a song (false for intros, MC, interludes and anything marked "kind": "other" in data.json).
export const isSong = t => t.kind !== "other" && !NON_SONG.test(nS(t.song || t.name));

export const isOnly = v => !v.youtube_id || v.station_only === true;

// Song index like the site: a name containing a known song is grouped under that song.
export function songIndex(R) {
  if (R.songs) return R.songs;
  const D = R.D, hasCJK = k => /[^\x00-\x7f]/.test(k);
  const kn = (D.known_songs || []).map(x => [x, nS(x)]).filter(([, k]) => hasCJK(k) ? k.length >= 2 : k.length >= 5).sort((p, q) => q[1].length - p[1].length);
  const canon = name => { const n = nS(name), hit = kn.find(([, k]) => n === k || n.includes(k)); return hit ? hit[0] : name; };
  const m = new Map();
  D.videos.forEach(v => v.tracks.forEach((t, k) => {
    const raw = t.song || t.name; if (!raw || t.kind === "other" || NON_SONG.test(nS(raw))) return;
    const key = canon(raw); if (!m.has(key)) m.set(key, []); m.get(key).push({ v, t, k });
  }));
  R.songs = m;
  return m;
}

// Songs whose name matches the query: exact match first, then names starting with it, then containing it.
export function findSongs(R, q) {
  const n = nS(q), all = [...songIndex(R).keys()];
  if (!n) return all;
  const rank = s => { const k = nS(s); return k === n ? 0 : k.startsWith(n) ? 1 : k.includes(n) ? 2 : 3; };
  return all.filter(s => rank(s) < 3).sort((a, b) => rank(a) - rank(b) || a.length - b.length);
}
