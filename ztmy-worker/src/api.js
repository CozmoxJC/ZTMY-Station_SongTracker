// Public JSON API for other programs (Discord bots, widgets...). Same schedule maths as the site and the bot (radio.js).
// All times are ISO 8601 in UTC; the caller converts them to its own time zone.
import { loadRadio, locate, nextAt, playingOccurrence, songIndex, findSongs, isOnly, isSong, isRest, DEFAULT_DELAY_S } from "./radio.js";


const iso = ms => new Date(Math.round(ms)).toISOString();
const vInfo = v => ({ id: v.id, title: v.title, group: v.group || null, youtube_id: v.youtube_id || null, radio_only: isOnly(v), duration: v.duration, duration_estimated: !!v.est, tracks: v.tracks.length });

export const API_INDEX = {
  name: "ZTMY TV radio schedule API (unofficial, fan-made)",
  note: "A calculated schedule, not live data from YouTube; the live stream itself is delayed by seconds to about a minute. Times are UTC (ISO 8601). While the radio's list is changing, /api/now, /api/next and /api/list answer { paused: true, mode, since, note } instead of times.",
  endpoints: {
    "/api/now": "what is playing now, and what comes next",
    "/api/next?song=NAME&count=3": "the next times a song plays (count 1-10)",
    "/api/songs?q=TEXT": "song names matching TEXT (for autocomplete)",
    "/api/list": "the whole loop, starting from the current video",
    "/api/time": "the server's clock in ms ({ now }), never cached: lets a page measure how far its computer's clock is off",
    "/api/quota": "the YouTube Data API units the Worker has spent today, by its own count (the quota day starts at midnight Pacific time): { day, used, limit, viewers_stop }",
    "/api/viewers": "the stream's concurrent viewer count (updated every minute, every 2 minutes late in a quota day, and paused near its end to leave the quota for the chat): { viewers, at, paused, every_min }",
    "/api/checks": "for the site's edit mode: points in long videos the observer asks the maintainer to check (a possibly missing or misplaced track start), each with when it plays next",
    "/api/owner-messages": "messages from the ZTMY TV channel account (ACAね) in the live chat, last 30 days",
    "/api/live": "the radio's list is changing: mode \"observing\" (the site pauses its schedule; now = what audio fingerprinting says is playing, if fresh: { id, at, bt } or { unknown: true }) or \"confirmed\" (the new list the maintainer confirmed); active: false otherwise",
  },
  source: "https://github.com/CozmoxJC/ZTMY-Station_SongTracker",
};

// GET /api/now
export async function apiNow(env) {
  const R = await loadRadio(env), now = Date.now(), c = locate(R, now), v = c.v, D = R.D;
  const videoStart = now - c.within * 1000;
  const song = c.track ? { index: c.k + 1, name: c.track.name || null, is_song: isSong(c.track), part: c.track.part || null, started_at: c.track.start != null ? iso(videoStart + c.track.start * 1000) : null } : null;
  const ni = c.k >= 0 ? v.tracks.findIndex((x, j) => j > c.k && x.start != null && !isRest(v, j)) : -1;
  const nv = D.videos[(c.i + 1) % D.videos.length];
  const next = ni >= 0
    ? { type: "song", index: ni + 1, name: v.tracks[ni].name || null, is_song: isSong(v.tracks[ni]), part: v.tracks[ni].part || null, starts_at: iso(videoStart + v.tracks[ni].start * 1000) }
    : { type: "video", video: vInfo(nv), starts_at: iso(videoStart + v.duration * 1000) };
  return {
    now: iso(now), assumed_delay_s: DEFAULT_DELAY_S,
    video: { ...vInfo(v), position: c.i + 1, of: D.videos.length, started_at: iso(videoStart), elapsed: Math.round(c.within) },
    song,
    next,
    loop: { length: R.TOTAL, position: Math.round(v.off + c.within) },
  };
}

// GET /api/next?song=...&count=...
export async function apiNext(env, query, count) {
  const R = await loadRadio(env), now = Date.now();
  const name = findSongs(R, query)[0];
  if (!name) return null;
  const c = locate(R, now), L = R.TOTAL * 1000, playing = [], upcoming = [];
  for (const o of songIndex(R).get(name)) {
    const start = o.t.start ?? 0, exact = !(o.v.tracks.length > 1 && o.t.start == null);
    const row = at => ({ at: iso(at), video: vInfo(o.v), track: o.k + 1, exact });   // exact=false: song start unknown, time is the video start
    if (playingOccurrence(c, o)) playing.push(row(now - (c.within - start) * 1000));
    const first = nextAt(R, now, o.v.off + start);
    for (let j = 0; j < count; j++) upcoming.push(row(first + j * L));
  }
  upcoming.sort((a, b) => a.at.localeCompare(b.at));
  return { song: name, query, now: iso(now), playing_now: playing, upcoming: upcoming.slice(0, count) };
}

// GET /api/songs?q=...
export async function apiSongs(env, q) {
  const R = await loadRadio(env);
  return { query: q, songs: findSongs(R, q).slice(0, 50) };
}

// GET /api/list
export async function apiList(env) {
  const R = await loadRadio(env), now = Date.now(), D = R.D, c = locate(R, now), out = [];
  for (let j = 0; j < D.videos.length; j++) {
    const v = D.videos[(c.i + j) % D.videos.length];
    out.push({ ...vInfo(v), playing: j === 0, starts_at: iso(j === 0 ? now - c.within * 1000 : nextAt(R, now, v.off)) });
  }
  return { now: iso(now), loop_length: R.TOTAL, videos: out };
}
