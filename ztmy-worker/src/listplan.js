// Changes of the radio's list, decided with buttons in the maintainer's DM. Pure functions only: times in, plans out.
// (The database, Discord and the current list are handled in index.js.)
//
// A list is [{ id } | { n, len, after, cuts, title, tracks }], the format of /observer/live. anchor = { index, start }:
// the video at `index` started at `start` (broadcast time, ms).
// trial = the change was heard once: { at, old, alt, heard, len }. One loop later, at `at`, the radio either plays the
// new video again (heard "new") / skips to `heard`, or goes back to `alt`, the video of the old list in that place.

export const PRESS_LATE_MS = 20000;            // a press may come this much before the scheduled switch
export const PRESS_MAX_MS = 15 * 60000;        // "a new video started" pressed later than this after the last switch: cannot tell where it went in
export const LEN_MIN_S = 20, LEN_MAX_S = 6 * 3600;

export const lenOf = (x, byId) => x.n != null ? x.len : (v => v ? v.radio_duration || v.duration : NaN)(byId.get(x.id));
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
// Only the time is known: entry `index` started at t, nothing about what was put in before it
export function planShift(list, anchor, byId, index, t) {
  const e = entryAt(list, anchor, byId, t); if (!e) return { error: "list" };
  const loop = sumLen(list, byId) * 1000; let a = 0, b = 0;
  for (let k = 0; k < e.index; k++) a += lenOf(list[k], byId) * 1000; for (let k = 0; k < index; k++) b += lenOf(list[k], byId) * 1000;
  let late = ((a + (t - e.start) - b) % loop + loop) % loop; if (late > loop / 2) late -= loop;   // + = the radio is behind the schedule
  return { list, anchor: { index, start: t }, loop_s: +(loop / 1000).toFixed(2), late_s: Math.round(late / 1000), shift: true };
}
// The change was not played again: the old list, going on from the place it went back to
export const planBack = trial => ({ list: trial.old, anchor: { index: trial.alt, start: trial.last || trial.at } });
export const sameList = (a, b) => a.length === b.length && a.every((x, i) => x.n != null ? b[i].n != null && Math.abs(x.len - b[i].len) <= 5 : x.id === b[i].id);

// What the observer's fingerprints say about a trial: "same" | "back" | null (cannot tell). now = its last report.
export function trialVerdict(trial, now) {
  if (!now || !(now.bt > trial.at + 20000) || now.bt > trial.at + 40 * 60000) return null;
  const alt = trial.old[trial.alt] && trial.old[trial.alt].id;
  if (trial.heard === "new") { if (now.bt > trial.at + trial.len * 1000 - 5000) return null; return now.unknown ? "same" : now.verified && now.id === alt ? "back" : null; }
  return !now.verified ? null : now.id === trial.heard ? "same" : now.id === alt ? "back" : null;
}
// When to look for that verdict: well inside the new video, at the latest 7 minutes after its start
export const trialProbeMs = trial => trial.at + Math.min(420, Math.max(60, trial.len ? trial.len / 2 : 120)) * 1000 + 15000;
