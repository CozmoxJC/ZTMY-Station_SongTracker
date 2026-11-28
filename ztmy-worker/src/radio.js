// Radio schedule for the Discord bot and the public API. The maths lives in ../../shared/radio.js, the same file the
// website loads, so the bot, the API and the site always give the same answer from the same data.json.
// This file only adds what the Worker needs on top: downloading data.json (with a short cache) and song search.
import "../../shared/radio.js";   // defines globalThis.ZTMYRadio (wrangler bundles it into the Worker)

const Z = globalThis.ZTMYRadio;
export const { nS, isSong, isOnly, locate, nextAt, prepare, segLabel, DEFAULT_DELAY_S } = Z;

const DATA_URL = "https://cozmoxjc.github.io/ZTMY-Station_SongTracker/data.json";
const CACHE_MS = 5 * 60 * 1000;   // re-read data.json at most every 5 minutes
let cache = null;                 // { at, R } kept while this Worker instance stays warm

export async function loadRadio(env) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.R;
  const r = await fetch((env && env.DATA_URL) || DATA_URL, { cf: { cacheTtl: 300 } });
  if (!r.ok) throw new Error(`data.json ${r.status}`);
  const R = prepare(await r.json());
  cache = { at: Date.now(), R };
  return R;
}

// Song index without intros / MC / interludes (computed once per loaded data.json).
export function songIndex(R) {
  return R.songs || (R.songs = Z.songIndex(R.D, { skipOther: true }));
}

// Songs whose name matches the query: exact match first, then names starting with it, then containing it.
export function findSongs(R, q) {
  const n = nS(q), all = [...songIndex(R).keys()];
  if (!n) return all;
  const rank = s => { const k = nS(s); return k === n ? 0 : k.startsWith(n) ? 1 : k.includes(n) ? 2 : 3; };
  return all.filter(s => rank(s) < 3).sort((a, b) => rank(a) - rank(b) || a.length - b.length);
}
