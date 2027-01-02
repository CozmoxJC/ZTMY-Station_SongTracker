// Radio schedule for the Discord bot and the public API. The maths lives in ../../shared/radio.js, the same file the
// website loads, so the bot, the API and the site always give the same answer from the same data.json.
// This file only adds what the Worker needs on top: downloading data.json (with a short cache) and song search.
import "../../shared/radio.js";   // defines globalThis.ZTMYRadio (wrangler bundles it into the Worker)
import BUNDLED from "../../data.json";   // the copy of data.json at deploy time, used when the site cannot be reached

const Z = globalThis.ZTMYRadio;
export const { nS, isSong, isOnly, isCont, isRest, locate, nextAt, playingOccurrence, prepare, segLabel, partLabel, DEFAULT_DELAY_S } = Z;

const DATA_URL = "https://ztmy-station.pages.dev/data.json";
const CACHE_MS = 5 * 60 * 1000;   // re-read data.json at most every 5 minutes
const RETRY_MS = 60 * 1000;       // after a failed read, try the site again after a minute
let cache = null;                 // { at, R } kept while this Worker instance stays warm

// The site's data.json comes first (it can change without redeploying the Worker). If the site is down,
// keep the last copy read, or fall back to the copy bundled at deploy time, so the bot and the API keep working.
export async function loadRadio(env) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.R;
  try {
    const r = await fetch((env && env.DATA_URL) || DATA_URL, { cf: { cacheTtl: 300 } });
    if (!r.ok) throw new Error(`data.json ${r.status}`);
    const R = prepare(await r.json());
    cache = { at: Date.now(), R };
    return R;
  } catch (e) {
    console.log("data.json from the site failed, using " + (cache ? "the last copy" : "the bundled copy") + ": " + e.message);
    const R = cache ? cache.R : { ...prepare(JSON.parse(JSON.stringify(BUNDLED))), bundled: true };
    cache = { at: Date.now() - CACHE_MS + RETRY_MS, R };
    return R;
  }
}

// data.json as the website has it at this moment. Throws when it does not answer: no older copy instead
export async function freshData(env) {
  const r = await fetch(`${(env && env.DATA_URL) || DATA_URL}?t=${Date.now()}`, { cf: { cacheTtl: 0 } }); if (!r.ok) throw new Error(`data.json ${r.status}`);
  const D = await r.json(); if (!D || !Array.isArray(D.videos)) throw new Error("data.json has no videos"); return D;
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
