// Changes of the radio's list, decided with buttons in the maintainer's DM. Pure functions only: times in, plans out.
// (The database, Discord and the current list are handled in index.js.)
//
// A list is [{ id } | { n, len, after, cuts, title, tracks }], the format of /observer/live. anchor = { index, start }:
// the video at `index` started at `start` (broadcast time, ms). { id, len }: a known video that has another length by now.
// trial = the change was heard once: { at, old, alt, heard, len }. One loop later, at `at`, the radio either plays the
// new video again (heard "new") / skips to `heard`, or goes back to `alt`, the video of the old list in that place.

export const PRESS_LATE_MS = 20000;            // a press may come this much before the scheduled switch
export const PRESS_MAX_MS = 15 * 60000;        // "a new video started" pressed later than this after the last switch: cannot tell where it went in
export const LEN_MIN_S = 20, LEN_MAX_S = 6 * 3600;

export const lenOf = (x, byId) => x.n != null || x.len > 0 ? x.len : (v => v ? v.radio_duration || v.duration : NaN)(byId.get(x.id));
export const sumLen = (list, byId) => list.reduce((a, x) => a + lenOf(x, byId), 0);

// The entry playing at t: { index, start (ms, latest start at or before t) }
export function entryAt(list, anchor, byId, t) {
  const loop = sumLen(list, byId) * 1000; if (!(loop > 0)) return null;
  let off = 0; for (let k = 0; k < anchor.index; k++) off += lenOf(list[k], byId) * 1000;
  const pos = (((t - anchor.start + off) % loop) + loop) % loop; let acc = 0;
  for (let k = 0; k < list.length; k++) { const d = lenOf(list[k], byId) * 1000; if (pos < acc + d) return { index: k, start: t - (pos - acc) }; acc += d; }
  return { index: list.length - 1, start: t - pos };
}
// "A new video started" pressed at t (broadcast): it began where the schedule last switched
export function pressStart(list, anchor, byId, t) {
  const e = entryAt(list, anchor, byId, t + PRESS_LATE_MS); if (!e) return { error: "list" };
  if (t - e.start > PRESS_MAX_MS) return { error: "late", minutes: Math.round((t - e.start) / 60000) };
  return { start: Math.round(e.start), next: e.index };
}
// The new video ended at t and the list went on with entry `next`
export function planInsert(list, byId, press, t) {
  const len = +((t - press.start) / 1000).toFixed(1);
  if (len < LEN_MIN_S || len > LEN_MAX_S) return { error: "len", len };
  const prev = list[(press.next - 1 + list.length) % list.length], n = Math.max(0, ...list.map(x => x.n || 0)) + 1;
  const out = list.slice(); out.splice(press.next, 0, { n, len, after: prev.id ?? null, cuts: [0] });
  const loop = sumLen(out, byId);
  return { list: out, anchor: { index: press.next + 1, start: t }, loop_s: +loop.toFixed(2),
    trial: { at: Math.round(press.start + loop * 1000), old: list, alt: press.next, heard: "new", len } };
}
// Entry `index` started at t: how many ms the radio is behind the schedule (minus = ahead), within half a loop
export function lateAt(list, anchor, byId, index, t) {
  const e = entryAt(list, anchor, byId, t); if (!e) return null;
  const loop = sumLen(list, byId) * 1000; let a = 0, b = 0;
  for (let k = 0; k < e.index; k++) a += lenOf(list[k], byId) * 1000; for (let k = 0; k < index; k++) b += lenOf(list[k], byId) * 1000;
  const late = ((a + (t - e.start) - b) % loop + loop) % loop; return late > loop / 2 ? late - loop : late;
}
// Only the time is known: entry `index` started at t, nothing about what was put in before it
export function planShift(list, anchor, byId, index, t) {
  const late = lateAt(list, anchor, byId, index, t); if (late == null) return { error: "list" };
  return { list, anchor: { index, start: t }, loop_s: +sumLen(list, byId).toFixed(2), late_s: Math.round(late / 1000), shift: true };
}
// One new video was on from `from`, where one of the list had ended, until t, when entry `index` began: what the list has between
// the two was not played. null when that cannot be: `from` is no such place, or too much would be missing
export function planPut(list, anchor, byId, index, t, from) {
  const e = entryAt(list, anchor, byId, from + 1000), late = lateAt(list, anchor, byId, index, t), len = +((t - from) / 1000).toFixed(1), m = list.length; if (!e || late == null || Math.abs(from - e.start) > 1500 || !(len >= LEN_MIN_S && len <= LEN_MAX_S)) return null;
  const gone = (index - e.index + m) % m; if (gone > 8 || gone > m / 4) return null;
  const out = new Set(Array.from({ length: gone }, (_, k) => list[(e.index + k) % m])), x = { n: Math.max(0, ...list.map(x => x.n || 0)) + 1, len, after: list[(e.index - 1 + m) % m].id ?? null, cuts: [0] };
  // (when the last ones of the list are the ones that are gone, the new one comes last)
  const next = list[index], rest = list.filter(x => !out.has(x)), at = index < e.index ? rest.length : rest.indexOf(next); rest.splice(at, 0, x);
  return { list: rest, anchor: { index: rest.indexOf(next), start: t }, loop_s: +sumLen(rest, byId).toFixed(2), late_s: Math.round(late / 1000), gone: [...out] };
}
// The change was not played again: the old list, going on from the place it went back to
export const planBack = trial => ({ list: trial.old, anchor: { index: trial.alt, start: trial.last || trial.at } });

// What the observer's fingerprints say about a trial: "back" (the radio plays what the old list has there) or null. They hear
// one moment, and that cannot say that the change is the same: a new video may stand one place earlier or later by now
export function trialVerdict(trial, now) {
  if (!now || !now.verified || !(now.bt > trial.at + 20000) || now.bt > trial.at + 40 * 60000 || trial.heard === "new" && now.bt > trial.at + trial.len * 1000 - 5000) return null;
  const alt = trial.old[trial.alt]; return alt && alt.id != null && now.id === alt.id ? "back" : null;
}
// When to look for that verdict: well inside the new video, at the latest 7 minutes after its start
export const trialProbeMs = trial => trial.at + Math.min(420, Math.max(60, trial.len ? trial.len / 2 : 120)) * 1000 + 15000;

// ---- a list from the listener, which heard a whole loop: used without a press ----
const sameVideo = (x, y) => x.n != null ? y.n != null && Math.abs(x.len - y.len) <= 5 : y.n == null && x.id === y.id;
const sameEntry = (x, y) => sameVideo(x, y) && (x.n != null || Math.abs((x.len || 0) - (y.len || 0)) <= 1.5);
// New videos next to each other as one: whoever heard them may have cut that block elsewhere, or not at all
const inBlocks = L => {
  const k = L.findIndex(x => x.n == null), out = []; if (k < 0) return L;
  for (let i = 0; i < L.length; i++) { const x = L[(k + i) % L.length], last = out.at(-1); if (x.n != null && last.n != null) out[out.length - 1] = { ...last, len: last.len + x.len }; else out.push(x); }
  return out;
};
// The same videos in the same order, whichever of them the list begins with
export function sameLoop(A, B) {
  const a = inBlocks(A), b = inBlocks(B), n = a.length; if (!n || n !== b.length) return false;
  for (let r = 0; r < n; r++) if (a.every((x, i) => sameEntry(x, b[(i + r) % n]))) return true;
  return false;
}
// What is different in `list`: { news, moved, lens (another length): indexes in `list`, gone: indexes in `old` }
export function changes(old, list) {
  const has = (L, x) => L.some(y => sameVideo(x, y)), pick = (L, no) => L.flatMap((x, i) => has(no, x) ? [] : [i]);
  // the longest run that kept its order has stayed, the rest moved. The lists are loops, so a few starting points are tried
  const at = new Map(old.map((x, i) => [x.id, i]).filter(([id]) => id != null)), K = list.map((x, i) => [at.get(x.id), i]).filter(([o]) => o != null); let best = [];
  for (let r = 0; r < K.length; r += Math.max(1, Math.floor(K.length / 8))) {
    const R = K.slice(r).concat(K.slice(0, r)), p = R.map(([o]) => (o - R[0][0] + old.length) % old.length), len = [], from = []; let end = 0;
    p.forEach((v, i) => { len[i] = 1; from[i] = -1; for (let j = 0; j < i; j++) if (p[j] < v && len[j] >= len[i]) { len[i] = len[j] + 1; from[i] = j; } if (len[i] > len[end]) end = i; });
    if (len[end] > best.length) { best = []; for (let i = end; i >= 0; i = from[i]) best.push(R[i][1]); }
  }
  const stayed = new Set(best);
  return { news: pick(list, old), gone: pick(old, list), moved: K.map(([, i]) => i).filter(i => !stayed.has(i)), lens: K.filter(([o, i]) => !sameEntry(old[o], list[i])).map(([, i]) => i) };
}
// The places in the loop after t (broadcast, ms) where `list` goes another way than `old`, soonest first: { at: when it
// comes, alt: the entry of `old` whose turn it would have been there }
export function changePlaces(old, list, anchor, byId, t) {
  const e = entryAt(list, anchor, byId, t), n = list.length, m = old.length, out = []; if (!e || !m) return out; let at = e.start;
  for (let k = 0; k < n; k++) {
    const x = list[(e.index + k) % n], next = list[(e.index + k + 1) % n], i = old.findIndex(y => sameEntry(x, y)); at += lenOf(x, byId) * 1000;
    if (i >= 0 && !sameEntry(old[(i + 1) % m], next)) out.push({ at: Math.round(at), alt: (i + 1) % m });
  }
  return out;
}
