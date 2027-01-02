// Version: v54
/*
 * ZTMY TV Radio Schedule — app logic (app.js)
 *
 * Suggested reading order:
 *   1. shared/radio.js: the schedule maths shared with the Discord bot and the API (which video plays at a given time).
 *      The CORE block below (between the CORE and ENDCORE markers) wraps it for this page.
 *   2. solveObs / applyPatch: derive missing video durations from the times you recorded.
 *   3. Functions starting with render: draw the data into each tab.
 *   4. init combines data.json + your records + calibration; main is what the page does on load.
 * Data: data.json (videos, tracks, durations). Your records live in the browser's localStorage: ztmy_patch (records), ztmy_anchor (calibration), ztmy_undo (undo history).
 * When the radio's list changes, data.json may be renumbered in play order ("renumbered": date; each video keeps its earlier
 * id as old_id): migrateIds() then moves everything stored by video id to the new ids, once per renumbering.
 * Idea: the radio loops in a fixed order. position = (now − reference time) mod loop length, then the cumulative video durations tell which video that is.
 */
/* ===== core (pure functions, testable on their own) ===== */
//CORE
const RADIO = globalThis.ZTMYRadio;   // shared/radio.js, loaded by index.html before this file
// shared/song-names.js did not load: only the small names are missing, the timetable works
globalThis.ZTMYSongNames ??= { english: () => "", songName: () => "" };
// v53 re-measured every start and the loop length on the broadcast itself. Calibration saved by earlier versions (sync presses,
// manual nudges, a calibrated anchor, hand-entered lengths of videos that now have a measured one) was relative to the old
// reference and would now pull the page off, so it is cleared once.
(() => { try {
  if (localStorage.getItem("ztmy_calib_v") === "53") return;
  ["ztmy_nudge", "ztmy_anchor", "ztmy_nudge_v"].forEach(k => localStorage.removeItem(k));
  const p = JSON.parse(localStorage.getItem("ztmy_patch") || "{}"); delete p.o; delete p.y; delete p.s; delete p.d; delete p.loop;
  localStorage.setItem("ztmy_patch", JSON.stringify(p)); localStorage.setItem("ztmy_calib_v", "53");
} catch (e) {} })();
let D, TOTAL = 0, ANCH = null, NUDGE_S = 0;   // NUDGE_S: manual fine-tuning (seconds) accumulated by the "Adjust ±N s" buttons (stored only in this browser)
const parseHMS = x => { x = String(x).trim(); if (!/^\d+(:\d{1,2}){0,2}$/.test(x)) return null; return x.split(":").reduce((a, n) => a * 60 + +n, 0); };
// Builds simultaneous equations from the reference point + the video start times you recorded + the loop length, and solves for the videos with missing durations.
// As soon as a video's duration is uniquely determined it is solved (no need to wait until everything is known).
function solveObs(vs, anchor, obs, Lest, loop) {
  const U = vs.filter(v => !(v.duration > 0)), n = U.length; if (!n) return null;
  const K = vs.reduce((a, v) => a + (v.duration > 0 ? v.duration : 0), 0);
  const L0 = loop || Lest || 42000, est = Math.max(60, (L0 - K) / n);
  const idx = new Map(vs.map((v, i) => [v.id, i]));
  const cum = i => { let k = 0, e = 0; const c = U.map(() => 0); vs.slice(0, i).forEach(v => { if (v.duration > 0) { k += v.duration; e += v.duration; } else { e += est; c[U.indexOf(v)] = 1; } }); return { k, e, c }; };
  const all = [{ v: anchor.video_id, ms: Date.parse(anchor.start) }, ...obs];
  const A = [], b = [];
  if (idx.has(all[0].v)) {
    const base = cum(idx.get(all[0].v));
    all.slice(1).forEach(o => {
      if (!idx.has(o.v)) return;
      const c = cum(idx.get(o.v)), dT = (o.ms - all[0].ms) / 1000, nn = Math.round((dT - (c.e - base.e)) / L0);
      A.push(c.c.map((x, k) => x - base.c[k] + nn)); b.push(dT - (c.k - base.k) - nn * K);
    });
  }
  if (loop) { A.push(U.map(() => 1)); b.push(loop - K); }
  const M = U.map((_, i) => [...U.map((_, j) => A.reduce((s, r) => s + r[i] * r[j], 0)), A.reduce((s, r, q) => s + r[i] * b[q], 0)]);
  let rank = 0; const pcols = [];
  for (let col = 0; col < n; col++) {
    let piv = rank; for (let r = rank + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (!M[piv] || Math.abs(M[piv][col]) < 1e-6) continue;
    [M[rank], M[piv]] = [M[piv], M[rank]];
    for (let r = 0; r < n; r++) if (r !== rank) { const f = M[r][col] / M[rank][col]; for (let c = col; c <= n; c++) M[r][c] -= f * M[rank][c]; }
    pcols.push(col); rank++;
  }
  // As soon as a video's duration is uniquely determined by the records it is solved (no need to wait until every unknown is known)
  const free = [...Array(n).keys()].filter(c => !pcols.includes(c)), sol = {};
  pcols.forEach((c, r) => { if (free.every(f => Math.abs(M[r][f]) < 1e-6)) sol[U[c].id] = Math.round(M[r][n] / M[r][c]); });
  return { rank, n, sol };
}
// Applies your extra data (manual durations, track starts, track order, records) to a copy of data.json; durations that cannot be derived get an estimate.
// Default Japanese names (NAME_JA) are in shared/radio.js; they apply to every name shown or exported, including names typed in "Edit data".
function applyPatch(raw, p, anchor) {
  const D2 = JSON.parse(JSON.stringify(raw)); p = p || {};
  RADIO.useRadioDurations(D2);   // lengths measured on the radio (gaps included) win over the YouTube lengths
  D2.videos.forEach(v => {
    if (p.tr && p.tr[v.id]) v.tracks = JSON.parse(JSON.stringify(p.tr[v.id]));
    if (p.d && p.d[v.id] > 0) { v.duration = p.d[v.id]; v.manual = true; }
    else if (p.d && p.d[v.id] === -1) { v.duration = null; v.manual = false; }   // The user left the duration blank = treat it as unknown
    v.tracks.forEach((t, k) => { const s = p.t && p.t[v.id + "." + k]; if (s != null) t.start = s; });
  });
  const loop = p.loop || raw.loop || 0; D2.loopUsed = loop;
  const r = solveObs(D2.videos, anchor || raw.anchor, p.o || [], raw.loop_est, loop);
  D2.solveInfo = r ? { rank: r.rank, n: r.n, solved: 0 } : null;
  if (r) D2.videos.forEach(v => { const x = r.sol[v.id]; if (x > 0 && x < 86400) { v.duration = x; v.solved = true; D2.solveInfo.solved++; } });
  RADIO.estimateMissing(D2, loop);   // videos that still cannot be derived get an estimate
  RADIO.localizeNames(D2); return D2;
}
const mod = RADIO.mod;
// Computes each video's start within the loop (off) and the loop length (TOTAL), and sets the reference point (ANCH).
function build(data, override) {
  D = data; TOTAL = RADIO.layout(D);
  ANCH = RADIO.anchorOf(D, override || D.anchor, NUDGE_S);
  // data.json's anchor is broadcast time; the page shows the radio as it is on this visitor's screen, DELAY_MS later.
  // A calibration or a sync press was made by watching a screen, so it already contains the delay.
  ANCH.delayed = !override && !!D.anchor && D.anchor.basis === "broadcast"; if (ANCH.delayed) ANCH.ms += DELAY_MS;
}
const ready = () => D.videos.every(v => v.duration > 0);
const curR = () => ({ D, TOTAL, ANCH });   // the current state, in the shape shared/radio.js expects
function pos(ms) { return RADIO.pos(curR(), ms); }
// Given a time, returns which video is playing, how many seconds in, and which track.
function locate(ms) { return RADIO.locate(curR(), ms); }
// Picks "which track is playing now" inside a video. Only tracks with a known start are used; if an unknown-start segment follows, the result is flagged fuzzy (it may be a later segment).
// For the one-tap sync: the segment playing now (a track with a known start in a multi-song video, otherwise the whole video) and the next one.
// cur / next are seconds from the start of the current video.
const sp = () => /^(zh|ja)/.test(LANG) ? "" : " ";   // sentence gap: none in Chinese / Japanese
function syncSeg(L) {
  const v = L.v, t = L.k >= 0 ? v.tracks[L.k] : null, multi = v.tracks.length > 1 && t && t.start != null && t.start <= L.within;
  const ni = multi ? v.tracks.findIndex((x, i) => i > L.k && x.start != null && !RADIO.isRest(v, i)) : -1;
  if (ni >= 0) return { multi, cur: t.start, next: v.tracks[ni].start, nextSong: true, name: segName(v.tracks[ni]) + RADIO.partLabel(v.tracks[ni], LANG), tr: RADIO.isSong(v.tracks[ni]) ? trName(v.tracks[ni].song || v.tracks[ni].name, v.tracks[ni].name) : "" };
  const nx = D.videos[(L.i + 1) % D.videos.length];
  return { multi, cur: multi ? t.start : 0, next: v.duration, nextSong: false, name: "#" + nx.id + " " + nx.title };
}
const pickTrack = RADIO.pickTrack;
const nextAt = (ms, loopOff) => RADIO.nextAt(curR(), ms, loopOff);
function tzOffset(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(ms)).map(x => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
function parseInTZ(s, tz) { const g = Date.parse(s.length === 16 ? s + ":00Z" : s + "Z"); const r = g - tzOffset(g, tz); return g - tzOffset(r, tz); }
function toInput(ms, tz) { return new Date(ms + tzOffset(ms, tz)).toISOString().slice(0, 19); }
// Date + time fields. The browser's own datetime-local box shows AM/PM in the browser's language and cannot follow the site language, so we use a date field plus a time text field.
// 24-hour mode: HH:MM:SS. 12-hour mode: hh:mm:ss plus an AM/PM select whose labels come from Intl (上午/下午, 午前/午後, AM/PM, 오전/오후 ...).
// The value is the same "YYYY-MM-DDTHH:MM:SS" string that datetime-local used, so parseInTZ / toInput keep working.
let HOUR12 = localStorage.getItem("ztmy_h12") === "1";
function dayPeriods() {   // [AM label, PM label] in the current language
  try { const f = h => new Intl.DateTimeFormat(LOCALE, { hour: "numeric", hour12: true, timeZone: "UTC" }).formatToParts(new Date(Date.UTC(2000, 0, 1, h))).find(p => p.type === "dayPeriod"); return [f(1).value, f(13).value]; } catch (e) { return ["AM", "PM"]; }
}
const dtHtml = id => `<span class="dtf" id="${id}"><input type="date" class="dd" aria-label="${T("日期與時間")}"><input type="text" class="tt" inputmode="numeric" maxlength="8" size="8" autocomplete="off" aria-label="${T("日期與時間")}"><select class="ap" aria-label="AM/PM"></select></span>`;
function dtUi(id) {   // Refresh placeholder, AM/PM select and its labels for the current mode and language
  const el = $(id); if (!el) return;
  const ap = el.querySelector(".ap"), cur = ap.value || "0", [am, pm] = dayPeriods();
  ap.innerHTML = `<option value="0">${esc(am)}</option><option value="1">${esc(pm)}</option>`; ap.value = cur; ap.hidden = !HOUR12;
  el.querySelector(".tt").placeholder = HOUR12 ? "hh:mm:ss" : "HH:MM:SS";
  el.querySelectorAll("input").forEach(i => i.setAttribute("aria-label", T("日期與時間")));
}
function dtGet(id) {
  const el = $(id); if (!el) return "";
  const d = el.querySelector(".dd").value, m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(el.querySelector(".tt").value.trim());
  if (!d || !m || +m[1] > 23 || +m[2] > 59 || +(m[3] || 0) > 59) return "";
  let h = +m[1];
  if (HOUR12 && h <= 12) h = (h % 12) + (el.querySelector(".ap").value === "1" ? 12 : 0);   // typing 13-23 in 12-hour mode is taken as 24-hour
  const p2 = n => String(n).padStart(2, "0");
  return `${d}T${p2(h)}:${p2(+m[2])}:${p2(+(m[3] || 0))}`;
}
function dtSet(id, v, force) {
  const el = $(id); if (!el || (!force && el.contains(document.activeElement))) return;   // do not overwrite while the visitor is typing
  el.querySelector(".dd").value = v.slice(0, 10);
  const h = +v.slice(11, 13), tt = v.slice(13, 19);
  if (HOUR12) { el.querySelector(".tt").value = String(h % 12 || 12).padStart(2, "0") + tt; el.querySelector(".ap").value = h >= 12 ? "1" : "0"; }
  else el.querySelector(".tt").value = v.slice(11, 19);
}
function dtLabel(id) { dtUi(id); }
function setHour12(on) {   // Switch 12/24-hour display and keep the values already typed in the date/time fields
  const vals = [...document.querySelectorAll(".dtf")].map(e => [e.id, dtGet(e.id)]);
  HOUR12 = on; try { localStorage.setItem("ztmy_h12", on ? "1" : "0"); } catch (e) {}
  vals.forEach(([id, v]) => { dtUi(id); if (v) dtSet(id, v, true); });
}
//ENDCORE
/* ===== UI ===== */
/* ===== Automatic clock sync: get the standard time from public time servers to correct the device clock error ===== */
let clockOff = 0;                       // standard time − device time (milliseconds)
const now = () => Date.now() + clockOff;
// ---- Live delay ----
// Require three consecutive consistent live references before shifting the schedule.
// A gap, pause or invalid reference discards pending evidence but keeps the last good delay.
// The value is remembered in this browser for
// 6 hours (YouTube reloads the player about that often and the delay jumps by a few seconds when it does).
// Otherwise, and for visitors who never opened the player here, RADIO.DEFAULT_DELAY_S (15 s, typical for YouTube live).
const DELAY_KEEP_MS = 6 * 3600e3;
const storedDelay = (() => { try {
  localStorage.removeItem("ztmy_delay");   // the value v50 kept, with no date: never used again
  const s = JSON.parse(localStorage.getItem("ztmy_delay2") || "null");
  return s && s.ms > 0 && Date.now() - s.at < DELAY_KEEP_MS ? s.ms : null;
} catch (e) { return null; } })();
let DELAY_MS = storedDelay || RADIO.DEFAULT_DELAY_S * 1000;
let delayLive = false, delayKnown = !!storedDelay, ytPlayer = null, delayTimer = null, ytApi = null;
const delaySamples = [];
function setDelay(ms) {
  if (ANCH && ANCH.delayed) ANCH.ms += ms - DELAY_MS;   // move the schedule with the delay; a sync press already contains it
  DELAY_MS = ms; delayKnown = true; try { localStorage.setItem("ztmy_delay2", JSON.stringify({ ms: Math.round(ms), at: Date.now() })); } catch (e) {}
}
function resetSamples() {
  delaySamples.length = 0;
  delayLive = false;
}
function measureDelay() {
  try {
    if (!ytPlayer || typeof ytPlayer.getMediaReferenceTime !== "function" || ytPlayer.getPlayerState() !== 1) return resetSamples();
    const ref = ytPlayer.getMediaReferenceTime(), at = now(), d = at - ref * 1000;
    if (!(ref > 1e9 && d > 0 && d < 180000)) return resetSamples();
    const prev = delaySamples.at(-1);
    if (prev && (at - prev.at > 6000 || ref <= prev.ref)) resetSamples();
    delaySamples.push({at, ref, d});
    if (delaySamples.length > 3) delaySamples.shift();
    if (delaySamples.length < 3) return;
    const [lo, median, hi] = delaySamples.map(x => x.d).sort((a,b) => a-b);
    if (hi - lo > 750) return;
    const changed = !delayKnown || Math.abs(median - DELAY_MS) >= 250;
    if (!delayLive || changed) {
      delayLive = true;
      if (changed) setDelay(median);
      tick();
    }
  } catch (e) { resetSamples(); }
}
function loadYtApi() {   // the official IFrame Player API, loaded only when the visitor opens the player
  if (!ytApi) ytApi = new Promise(res => {
    if (window.YT && window.YT.Player) return res(window.YT);
    window.onYouTubeIframeAPIReady = () => res(window.YT);
    const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.onerror = () => res(null); document.head.appendChild(s);
  });
  return ytApi;
}
const plainPlayer = mode => `<iframe src="https://${mode === "acc" ? "www.youtube.com" : "www.youtube-nocookie.com"}/embed/${STATION_ID}?autoplay=1&rel=0&playsinline=1" title="ZTMY TV" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
async function createPlayer(box, mode) {
  closePlayer(); box.innerHTML = '<div id="ytp"></div>';
  const target = box.firstElementChild;
  const YT = await loadYtApi();
  if (box.firstElementChild !== target) return;
  if (!YT) { box.innerHTML = plainPlayer(mode); return; }        // API blocked: plain player, no delay measurement
  ytPlayer = new YT.Player("ytp", {
    host: mode === "acc" ? "https://www.youtube.com" : "https://www.youtube-nocookie.com", videoId: STATION_ID, width: "100%", height: "100%",
    playerVars: { autoplay: 1, rel: 0, playsinline: 1, origin: location.origin },
    events: { onReady: e => { const f = e.target.getIframe(); f.title = "ZTMY TV"; f.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen"); f.setAttribute("allowfullscreen", ""); } },
  });
  delaySamples.length = 0; clearInterval(delayTimer); delayTimer = setInterval(measureDelay, 2000);
}
function closePlayer() {
  clearInterval(delayTimer); delayTimer = null; delayLive = false;
  try { if (ytPlayer) ytPlayer.destroy(); } catch (e) {}
  ytPlayer = null;
}
// Asks a time server for the standard time and subtracts the network round trip to estimate the device clock error.
// (v67) The Worker's own /api/time first (Cloudflare's clock, never cached; the observer uses it too), Cloudflare's trace as
// a fallback. A sample whose round trip took over 1.5 s is not used (half the round trip is the error bound), and a source
// with no usable sample is skipped; worldtimeapi.org and timeapi.io were dropped (often several seconds slow to answer).
async function syncClock() {
  const srcs = [
    async () => +(await (await fetch(WORKER + "/api/time", { cache: "no-store" })).json()).now,
    async () => +/ts=([\d.]+)/.exec(await (await fetch("https://cloudflare.com/cdn-cgi/trace", { cache: "no-store" })).text())[1] * 1000,
  ];
  for (const f of srcs) {
    const got = [];
    try {
      for (let i = 0; i < 5; i++) { const t0 = Date.now(), srv = await f(), t1 = Date.now(); if (!isFinite(srv)) throw 0; if (t1 - t0 <= 1500) got.push({ rtt: t1 - t0, off: srv - (t0 + t1) / 2 }); }
    } catch (e) {}
    if (got.length) { got.sort((a, b) => a.rtt - b.rtt); const r = got[0]; if (Math.abs(r.off) <= r.rtt / 2) r.off = 0; return r; }   // an error inside the bound is not corrected
  }
  return null;
}
let SYNC = null, syncDone = false;
function showClk() {
  const r = SYNC, el = $("clk"); if (!el) return;
  // (v77) One short line; the measured offset opens on request. Nothing claims success before the first check ends.
  if (!syncDone) { el.textContent = T("正在校時…"); return; }
  const ck = $("stk-ck"); if (ck) ck.textContent = r ? "" : " · " + T("校時失敗");   // (v72, F24)
  if (!r) { el.textContent = T("校時失敗，使用電腦時鐘"); return; }
  const open = !!el.querySelector("details[open]");
  el.innerHTML = `<details${open ? " open" : ""}><summary>${esc(T("時間已校正"))}</summary>${esc(T(r.off <= 0 ? "校時：電腦時鐘快 {n} 秒，已自動補正（±{e}ms）" : "校時：電腦時鐘慢 {n} 秒，已自動補正（±{e}ms）", { n: (Math.abs(r.off) / 1000).toFixed(1), e: Math.round(r.rtt / 2) }))}</details>`;
}
async function doSync() {
  const r = await syncClock();
  if (r) clockOff = r.off;
  SYNC = r; syncDone = true; showClk();
  tick();
}
/* ===== Edit mode: always on locally (localhost); on the public site "Calibrate" and "Edit data" are hidden. It is switched on and off with
   Ctrl+Shift+E followed by typing "ztmy", or by tapping the version number at the foot of the page 5 times (v59; the #edit address is gone) ===== */
const VERSION = "v77";
const BUILD = "77";   // cache key for i18n/*.json; keep it equal to the ?v= in index.html and raise both whenever a file changes, or browsers keep the old copy
// ===== Multi-language: keys are the original Traditional Chinese text; untranslated strings fall back to the original. Song and video titles are not translated. To add a language, add another block in the same format as en / ja =====
// Translations live in i18n/<language>.json (keys are the original Traditional Chinese text; a missing key falls back to it).
// Only the language in use is downloaded (loadLang). Song and video titles are not translated.
const I18N = { "zh-TW": { "文禍伝雷 プレイリスト": "文禍傳雷歌單" } };
let LANG = "zh-TW", LOCALE = "zh-TW";
// Theme: "auto" follows the device (prefers-color-scheme), or the visitor picks dark / light. Set early to avoid a flash of the wrong colours.
let THEME = "dark";
const mqDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
/* ===== Time zone: a short menu of common zones by UTC offset, plus a search by country / city ===== */
// One representative zone per common offset (several where the same offset covers very different places); names come from the browser, in the page language
const TZ_MENU = ["Pacific/Honolulu", "America/Anchorage", "America/Los_Angeles", "America/Denver", "America/Phoenix", "America/Chicago", "America/Mexico_City", "America/New_York", "America/Bogota", "America/Halifax", "America/Santiago", "America/St_Johns", "America/Sao_Paulo", "America/Argentina/Buenos_Aires", "Atlantic/Azores", "UTC", "Europe/London", "Europe/Paris", "Africa/Lagos", "Europe/Athens", "Africa/Cairo", "Africa/Johannesburg", "Europe/Istanbul", "Europe/Moscow", "Asia/Riyadh", "Asia/Tehran", "Asia/Dubai", "Asia/Karachi", "Asia/Kolkata", "Asia/Kathmandu", "Asia/Dhaka", "Asia/Yangon", "Asia/Bangkok", "Asia/Jakarta", "Asia/Taipei", "Asia/Shanghai", "Asia/Hong_Kong", "Asia/Singapore", "Asia/Manila", "Australia/Perth", "Asia/Tokyo", "Asia/Seoul", "Australia/Darwin", "Australia/Adelaide", "Australia/Brisbane", "Australia/Sydney", "Pacific/Auckland"];
const tzPart = (z, type, loc) => { try { return new Intl.DateTimeFormat(loc || LOCALE, { timeZone: z, timeZoneName: type }).formatToParts(Date.now()).find(p => p.type === "timeZoneName").value; } catch (e) { return ""; } };
const tzOff = z => { const s = tzPart(z, "longOffset", "en"), m = s.match(/([+-])(\d\d):(\d\d)/); return m ? (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0; };   // minutes east of UTC, now (daylight saving included)
const tzOffTxt = z => { const o = tzOff(z), a = Math.abs(o); return `UTC${o < 0 ? "−" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`; };
const tzName = z => z === "UTC" ? "UTC" : tzPart(z, "longGeneric") || z;
function tzMenu() {
  const sel = $("tz"); if (!sel) return;
  const list = TZ_MENU.filter(tzOk); if (!list.includes(tz)) list.push(tz);
  const named = list.map(z => ({ z, o: tzOff(z), n: tzName(z) }));
  const dup = new Set(named.map(x => x.n).filter((n, i, a) => a.indexOf(n) !== i));   // same name twice: add the city to tell them apart
  named.sort((a, b) => a.o - b.o);
  const pref = tzPref();
  sel.innerHTML = `<option value="auto" ${pref === "auto" ? "selected" : ""}>${esc(T("自動"))}（${esc(tzOffTxt(TZ_DEV))} ${esc(tzName(TZ_DEV))}）</option>`
    + named.map(x => `<option value="${x.z}" ${pref !== "auto" && x.z === tz ? "selected" : ""}>${tzOffTxt(x.z)}　${esc(x.n)}${dup.has(x.n) ? `（${esc(x.z.split("/").pop().replace(/_/g, " "))}）` : ""}</option>`).join("");
}
function setTz(z) {
  try { localStorage.setItem("ztmy_tz", z); } catch (e) {}
  tz = z === "auto" ? TZ_DEV : z; if (!$("qbox").hidden) dtSet("dt", toInput(isLive ? now() : qms, tz), true); applyLang(); if (RAW) { init(); tick(); }
}
// Search: zone → country table (tz.json, from the IANA time zone database), downloaded the first time the box is used
let TZC = null, tzIdx = null;
async function tzSearch(q) {
  const box = $("tzr"); if (!box) return;
  const tn = s => nS(s).replace(/臺/g, "台");   // 臺灣 = 台灣
  const n = tn(q); if (!n) { box.innerHTML = ""; return; }
  if (!TZC) { try { TZC = await (await fetch("tz.json")).json(); } catch (e) { box.innerHTML = `<p class="mute">${esc(T("讀取失敗，請稍後再試。"))}</p>`; return; } }
  if (!tzIdx || tzIdx.lang !== LANG) {   // country names in every page language (so 日本, Japan and 일본 all work), the city, and the zone's name
    const dn = ["zh-TW", "zh-CN", "en", "ja", "ko"].map(l => { try { return new Intl.DisplayNames([l], { type: "region" }); } catch (e) { return null; } }).filter(Boolean);
    const loc = (() => { try { return new Intl.DisplayNames([LOCALE], { type: "region" }); } catch (e) { return null; } })();
    tzIdx = { lang: LANG, rows: Object.entries(TZC).filter(([z]) => tzOk(z)).map(([z, cc]) => ({ z, cc, country: loc ? loc.of(cc) : cc,
      own: dn.map(d => tn(d.of(cc))), keys: [z.replace(/_/g, " "), cc, ...dn.map(d => d.of(cc)), tzName(z), tzPart(z, "longGeneric", "en")].map(tn) })) };
  }
  // exact country name first (美國 before 美國本土外小島嶼), then names that start with the query, then the rest; west to east within each
  const rank = r => r.own.includes(n) ? 0 : r.keys.some(k => k.startsWith(n)) ? 1 : 2;
  const hit = tzIdx.rows.filter(r => r.keys.some(k => k.includes(n))).map(r => ({ r, k: rank(r), o: tzOff(r.z) })).sort((a, b) => a.k - b.k || a.o - b.o).slice(0, 12).map(x => x.r);
  box.innerHTML = hit.length ? `<ul class="rows">${hit.map(r => `<li><button class="row" data-tz="${r.z}"><b>${esc(r.country)}</b> · ${esc(r.z.split("/").pop().replace(/_/g, " "))}<br><span class="mute">${tzOffTxt(r.z)}　${esc(tzName(r.z))}</span></button></li>`).join("")}</ul>`
    : `<p class="mute">${esc(T("找不到符合的時區"))}</p>`;
}
function tzSearchUi() {
  if ($("tzq")) return;
  const w = document.createElement("div"); w.className = "srow tzs";
  w.innerHTML = `<input id="tzq" type="search" autocomplete="off"><div id="tzr"></div>`;
  $("tz").closest("label").after(w);
  $("tzq").oninput = e => tzSearch(e.target.value);
  $("tzr").onclick = e => { const b = e.target.closest("[data-tz]"); if (!b) return; setTz(b.dataset.tz); $("tzq").value = ""; $("tzr").innerHTML = ""; };
}
// Tab bar at the bottom (default) or the top of the screen; --navt is how much the top of the page is covered by it
// (v72) Not chosen yet: the "obs" style on a computer puts it at the top, as a row of tabs (the bottom elsewhere)
const navPos = () => { let v = null; try { v = localStorage.getItem("ztmy_navpos"); } catch (e) {} if (v === "top" || v === "bottom") return v;
  return document.documentElement.dataset.look === "obs" && innerWidth >= 760 ? "top" : "bottom"; };
function applyNavPos() {
  const top = navPos() === "top", n = document.querySelector("nav");
  document.body.classList.toggle("navtop", top);
  barH = top && n ? n.offsetHeight : 0;
  document.documentElement.style.setProperty("--bar-h", barH + "px");
  const ns = $("navpos"); if (ns) ns.value = top ? "top" : "bottom";   // turning a phone can move the bar
  setHead();
}
// The header hides while scrolling down and returns after a few pixels up. --navt is what covers the top of the page:
// the tab bar (when it is up there) and the header while it shows.
let barH = 0, headOff = false, headY = 0, headTurn = 0;
// Wide windows with the list beside the card: the header, the button row, the card and the tabs all stay where they are and only the
// right side scrolls. "rows": header and buttons one above the other; "row": side by side, for low windows; "": the header hides as
// everywhere else (too narrow or too low for the card).
function fixedMode(h) {
  const w = $("watch");
  if (!w || !splitLook() || innerWidth < 960) return "";
  if (innerHeight >= (innerWidth < 1100 ? 820 : 760)) return "rows";
  const wide = q => [...document.querySelectorAll(q)].reduce((s, x) => s + x.offsetWidth + 8, 0);
  return innerHeight >= (innerWidth < 1100 ? 740 : 640) && wide("header.top h1, header.top .tools, #watch .wbar>*") + 40 <= h.offsetWidth ? "row" : "";
}
function fixSides(h) {   // returns what covers the top of the page while fixed, or 0
  const root = document.documentElement, main = document.querySelector("main"), w = $("watch"), foot = $("foot"), mode = fixedMode(h);
  if (mode !== (root.dataset.fixed || "")) {
    if (mode) root.dataset.fixed = mode; else delete root.dataset.fixed;
    // The notes at the foot end the right side; below both columns they would push the card up.
    if (mode) $("program").append(foot); else main.after(foot);
    // Side by side with the header, the buttons come before the notices
    const b = $("banner"); if (w && b) mode === "row" ? b.before(w) : b.after(w);
  }
  if (!mode) return 0;
  const y = main.offsetTop + parseFloat(getComputedStyle(main).paddingTop) + parseFloat(getComputedStyle(h).marginTop);
  const wy = mode === "row" ? y : y + h.offsetHeight + parseFloat(getComputedStyle(h).marginBottom);
  root.style.setProperty("--fx-h", y + "px"); root.style.setProperty("--fx-w", wy + "px");
  root.style.setProperty("--fx-l", h.querySelector("h1").offsetWidth + 16 + "px"); root.style.setProperty("--fx-r", h.querySelector(".tools").offsetWidth + 16 + "px");
  return wy + (mode === "row" ? h.offsetHeight + 4 : w.offsetHeight + 2);
}
function setHead(off = headOff) {
  const h = document.querySelector("header.top"); if (!h) return;
  const fixed = fixSides(h);
  if (fixed) off = false;
  headOff = off;
  const size = h.offsetHeight, css = document.documentElement.style;
  h.classList.toggle("away", off);
  css.setProperty("--hdr-h", size + "px");
  css.setProperty("--hd-off", (off ? size : 0) + "px");
  css.setProperty("--navt", (fixed || barH + (off ? 0 : size)) + "px");
}
function headScroll() {
  const h = document.querySelector("header.top"); if (!h) return;
  const y = Math.max(0, Math.min(scrollY, document.documentElement.scrollHeight - innerHeight));   // iOS scrolls past both ends
  if (document.documentElement.dataset.fixed) { h.classList.toggle("stuck", y > 1); headY = headTurn = y; return; }
  const home = document.querySelector("main").offsetTop + 16 - barH;   // where it lies in the page
  if ((y - headY) * (headY - headTurn) < 0) headTurn = headY;
  headY = y;
  h.classList.toggle("stuck", y > home);
  let off = headOff;
  if (y <= home + h.offsetHeight) off = false;
  else if (narrowChat() && chatOpen) off = true;   // live chat on a phone needs the whole screen
  else if (y - headTurn > 8) off = true;
  else if (headTurn - y > 8) off = false;
  if (off !== headOff) { setHead(off); updateShrink(); }
}
function resolveTheme() { const p = localStorage.getItem("ztmy_theme") || (document.documentElement.dataset.look === "player" ? "light" : document.documentElement.dataset.look === "fusion" ? "dark" : "auto"); return p === "auto" ? (mqDark && !mqDark.matches ? "light" : "dark") : p; }
THEME = resolveTheme(); document.documentElement.dataset.theme = THEME;
// Preserve explicit legacy choices. New visitors start with Fusion.
const lookPref = () => {
  try {
    const v = localStorage.getItem("ztmy_look");
    if (v === "glow") return "obs";
    if (["classic","player","obs","fusion"].includes(v)) return v;
  } catch {}
  return "fusion";
};
const splitLook = () => ["player","fusion"].includes(document.documentElement.dataset.look);
const isObs = () => document.documentElement.dataset.look === "obs";
function applyLook() {
  document.documentElement.dataset.look = lookPref();
  const g = isObs();
  if (g && !document.getElementById("obsfont")) { const l = document.createElement("link"); l.id = "obsfont"; l.rel = "stylesheet"; l.href = "https://fonts.googleapis.com/css2?family=M+PLUS+1+Code:wght@400;600&family=Zen+Kaku+Gothic+New:wght@400;700;900&display=swap"; document.head.appendChild(l); }
  const ts = document.getElementById("theme"); if (ts) ts.disabled = g;   // "obs" has a dark version only
}
applyLook();
applyTheme();
async function loadLang(l) {   // downloads i18n/<l>.json once; on failure the page stays in Traditional Chinese
  if (l === "zh-TW" || I18N[l]) return;
  try { I18N[l] = await (await fetch(`i18n/${l}.json?v=${BUILD}`)).json(); } catch (e) { I18N[l] = {}; }
}
const T = (k, v) => { let r = (I18N[LANG] && I18N[LANG][k]) || k; if (v) for (const x in v) r = r.split("{" + x + "}").join(v[x]); return r; };
// Pick the language from the time zone: Japan → Japanese; Korea → Korean; mainland China → Simplified Chinese; Taiwan / Hong Kong / Macau → Traditional Chinese; otherwise English
// Each language has its own address (/en, made by shared/language-pages.mjs), so that a copied link opens in it and its preview card is
// in it too. The address comes first, then the reader's own choice. A local server (it has a port) has no such files: ?lang=en there.
const LANG_CODES = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const urlLang = () => [location.pathname.slice(location.pathname.lastIndexOf("/") + 1).replace(/\.html$/, ""), new URLSearchParams(location.search).get("lang")].find(q => LANG_CODES.includes(q)) || null;
const langUrl = (page, l) => l === "auto" ? page || "./" : location.port ? (page || "./") + "?lang=" + l : page ? page.replace(/(\.html)?$/, "-" + l) : l;
const setUrlLang = l => { const u = new URL(langUrl("", l), location.href), q = new URLSearchParams(location.search); q.delete("lang"); for (const [k, v] of q) u.searchParams.append(k, v); u.hash = location.hash; if (u.href !== location.href && location.protocol !== "file:") history.replaceState(history.state, "", u); };
// A language chosen while the phone's chat is open: the entry that Back returns to still has the old address.
let langChosen = null;
const onBack = () => { if (langChosen) setUrlLang(langChosen); chatBack(); };
const botUrl = () => langUrl("bot.html", urlLang() || "auto");
const wantLang = () => { const p = urlLang() || localStorage.getItem("ztmy_lang") || "auto"; return p === "auto" ? autoLang(tz) : p; };
const autoLang = z => /^Asia\/Tokyo$|^Japan$/.test(z) ? "ja" : /^Asia\/Seoul$|^ROK$/.test(z) ? "ko" : /^Asia\/(Shanghai|Chongqing|Harbin|Urumqi)$|^PRC$/.test(z) ? "zh-CN" : /^Asia\/(Taipei|Hong_Kong|Macau)$/.test(z) ? "zh-TW" : "en";

// Background colour for the playing item in "All tracks". Kept in app.js so it still shows even if style.css was not updated.
(function () {
  const st = document.createElement("style");
  // (v72) no side stripe on the playing video (design review F39), and the playing track takes the style's accent, not a fixed mint
  st.textContent = `#list > ul > li.playing{background:var(--hl3)!important;padding-left:10px;border-radius:6px}
#list > ul > li.playing > details > summary{font-weight:700}
#list ol li.playing{background:var(--acc)!important;color:var(--on-acc)!important;font-weight:700;border-radius:6px;padding:2px 8px!important}
#list ol li.playing *{color:var(--on-acc)!important}`;
  document.head.appendChild(st);
})();
let EDIT = false;
function setEdit(on) { localStorage.setItem("ztmy_edit", on ? "1" : "0"); history.replaceState(null, "", location.pathname + location.search); location.reload(); }
function calcEdit() {
  // On localhost the page opens in edit mode unless "Leave edit mode" (or the shortcut) stored "0" (to test what visitors see)
  const ed = localStorage.getItem("ztmy_edit");
  EDIT = ed === "1" || (["localhost", "127.0.0.1"].includes(location.hostname) && ed !== "0");
  document.querySelectorAll(".edit-only").forEach(b => b.hidden = !EDIT);
}
const $ = id => document.getElementById(id);
const hms = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0"); };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nmRaw = t => (t.name ? esc(t.name) : `<span class="unk">${T("（未知）")}</span>`) + (t.guess ? ` <span class="unk">${T("（推測，待確認）")}</span>` : "");
// Segment names (intro, MC, interlude...) follow the page language; song names stay in their original language. "Edit data" keeps the raw names (nmRaw).
const segLabel = n => RADIO.segLabel(n, LANG);
// The song's name in the page language, small, beside the original one (shared/song-names.js)
const trName = (song, shown) => { const n = ZTMYSongNames.songName(song, LANG, shown); return n ? ` <span class="tr-name">${esc(n)}</span>` : ""; };
const nm = t => t.name && !RADIO.isSong(t) ? esc(segLabel(t.name)) + (t.guess ? ` <span class="unk">${T("（推測，待確認）")}</span>` : "") : nmRaw(t) + partTag(t) + (t.name ? trName(t.song || t.name, t.name) : "");
const partTag = t => t && t.part ? `<span class="part">${esc(RADIO.partLabel(t, LANG))}</span>` : "";   // (v60) "（樂團介紹）" after a song part
const trNo = (v, k) => v.tracks.slice(0, k + 1).filter((_, j) => !RADIO.isCont(v, j)).length;   // track number, a song split by a part counted once   // guess: name taken from the video title, not confirmed yet
let ANCHOR0 = null;
let fixRecsOpen = false;
let fixSel = { v: "", k: "-1" }, fixMsg = "";
const TZ_DEV = Intl.DateTimeFormat().resolvedOptions().timeZone;   // the device's own time zone ("Automatic")
const tzOk = z => { try { new Intl.DateTimeFormat("en", { timeZone: z }); return true; } catch (e) { return false; } };
const tzPref = () => { try { const z = localStorage.getItem("ztmy_tz"); return z && tzOk(z) ? z : "auto"; } catch (e) { return "auto"; } };
let RAW, RAW0, LIVE = null, PAUSE = null, FPNOW = null, liveSig = "", tz = tzPref() === "auto" ? TZ_DEV : tzPref(), tab = "next", isLive = true, qms = 0, selSong = null;
const fmt = ms => new Intl.DateTimeFormat(LOCALE, { timeZone: tz, month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: HOUR12 ? "h12" : "h23" }).format(ms);
// Radio only = played only on the radio and not public on the YouTube channel (no youtube_id, or set "station_only": true by hand in data.json)
const isOnly = RADIO.isOnly;
const onlyTag = v => v.live_new ? ` <span class="only" title="${T("電台改版後新出現的影片，名稱還沒確認")}">${T("新")}</span>` : isOnly(v) ? ` <span class="only" title="${T("只有電台播放，YouTube 頻道沒有公開這支影片")}">${T("電台限定")}</span>` : "";
const onlyMark = v => v.live_new ? "【" + T("新") + "】" : isOnly(v) ? "【" + T("電台限定") + "】" : "";   // For places that only accept plain text, such as dropdowns
const tfmt = ms => new Intl.DateTimeFormat(LOCALE, { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: HOUR12 ? "h12" : "h23" }).format(ms);
const getNextN = () => { const mx = D ? D.videos.length - 1 : 70, raw = localStorage.getItem("ztmy_nextN"), n = raw === "all" ? mx : parseInt(raw); return Math.min(Math.max(n || 10, 1), mx); };
const resetNudge = () => { NUDGE_S = 0; localStorage.removeItem("ztmy_nudge"); };   // After a new record the old manual nudge is no longer needed
// Where a video comes from: a concert, a broadcast or a release, and what a music video was made for. By the video's permanent number (key), so renumbering does not matter.
// Facts checked 2026-12-25 and 26 against the official site and news reports; the texts are our own.
const SHOWS = [
  [[2], "EXPO2025 大阪・関西万博 自主制作単独公演「名巧は愚なるが如し」", ["2025-09-02"], "在大阪・關西萬博會場的 EXPO Arena「Matsuri」舉行，是樂團自己製作的免費演出，也是 2025 年體育館巡迴的完結篇。"],
  [[70], "FUJI ROCK FESTIVAL '26 PYRAMID GARDEN", ["2026-07-25"], "在新潟苗場的音樂祭 FUJI ROCK FESTIVAL '26 演出，晚上 11 點在 PYRAMID GARDEN 舞台登場。編制是「スパイシーズ」：ACAね 和 Open Reel Ensemble 的成員，幾乎只用盤式錄音機演奏，這次還加了鼓。這個組合 2023 年只演過一晚，相隔三年再次登台。影片在跨年夜公開。"],
  [[3, 23], "ZUTOMAYO INTENSE II「坐・ZOMBIE CRAB LABO」", ["2026-02-28", "2026-06-18"], "日本與亞洲巡迴，從日本武道館開始，在神戶結束，途中也到了首爾、新加坡、曼谷、台北和香港。"],
  [[5, 7, 22, 33, 51], "ROAD GAME『テクノプア』～叢雲のつるぎ～", ["2023-01-14", "2023-01-15"], "在東京國立代代木競技場第一體育館的兩天演出。Mori Calliope 以來賓身分登場，一起唱『綺羅キラー』。"],
  [[8, 10, 47, 61, 62, 64], "YAKI YAKI YANKEE TOUR 続「名巧は愚なるが如し」", ["2025-03-29", "2025-05-18"], "以 1970 年萬博為主題的體育館巡迴，6 個場館共 12 場。影片標題裡的「永遠深夜万博」也是指這個巡迴。"],
  [[11, 31], "CLEANING LABO「温れ落ち度」", ["2021-05-15", "2021-05-16"], "在千葉幕張展覽館活動廳，兩天共四場。最後一場收錄成他們的第一張演唱會 Blu-ray。"],
  [[13, 24, 36, 48], "ZUTOMAYO FACTORY「鷹は飢えても踊り忘れず」", ["2022-04-16", "2022-04-17"], "在埼玉超級競技場的兩天演出，是當時觀眾最多的單獨公演。"],
  [[25, 49], "本格中華喫茶・愛のペガサス ～羅武の香辛龍～", ["2024-05-04", "2024-05-05"], "在 K-Arena 橫濱的兩天演出，為全國巡迴「喫茶・愛のペガサス」作總結，兩天約 2 萬人到場。"],
  [[28], "LEGACY ZOMBIE LABO「文禍伝雷」奈良・平城京", ["2026-10-10", "2026-10-11"], "在奈良平城宮跡歷史公園的戶外演出，兩天約 6 萬 5 千人到場。這裡是第一次舉辦這種規模的音樂會。"],
  [[16], "LEGACY ZOMBIE LABO「文禍伝雷」奈良・平城京", ["2026-10-10", "2026-10-11"], "奈良公演「文禍伝雷」的名場面：『猫リセット』唱到一半，ACAね 喊出奈良縣吉祥物「せんとくん」，歌曲接進它的主題曲『せんとくんなら知っている』，它也上台跳舞。這是せんとくん第一次和民間活動合作。"],
  [[35], "やきやきヤンキーツアー（炙りと燻製編）", ["2020-11-29"], "2020 年 11 月到 2021 年 1 月、在 3 個地方舉行的巡迴。這段影片錄自東京花園劇場的公演。"],
  [[38], "オンラインライブ NIWA TO NIRA", ["2020-08-06"], "他們的第一場線上演唱會。原本要在幕張舉行的公演因疫情延期，那天改成在網路上演出。"],
  [[39], "ZUTOMAYO 8bit Vol.1", ["2021-02-10"], "10 首歌的 8bit（紅白機風格）版本。這 10 首原本是專輯『ぐされ』的店鋪特典 CD，每家店 2 首；上面是專輯的發行日。"],
  [[46], "MTV Unplugged: ZUTOMAYO", ["2021-12-04"], "日本 MTV 的不插電演出節目，2021 年 12 月 4 日晚上 9 點在電視上首播，長一小時。YouTube 上沒有公開。ACAね 說這次是「不插電（？）的類比樂團編制」，也很高興能在一直憧憬的地方演奏。歌單裡還有翻唱くるり的『琥珀色の街、上海蟹の朝』。"],
  [[63], "Spotify “Go Stream” Live", ["2022-07-20"], "Spotify 在日本推出的現場演奏影片系列，這天開始，他們和 Vaundy 是第一波。內容是三首歌的現場版，前後各有一段序曲和尾聲；原本拍成直式影片，也剪成了 Spotify 的電視廣告。"],
  // Everything else has no name of its own here: the video's title already says it. The date is the day it came out; for songs without a video, the album's.
  [[66], "", [], "2026 年 12 月 24 日加進電台的聖誕影片。「アピクラ」是全國巡迴「アピクラ電機」的簡稱，巡迴從 2027 年 1 月開始，共 36 場；從片名看，這是彩排的影片。"],
  [[67], "", [], "2026 年 12 月 24 日加進電台的聖誕短片，唱的是『正しくなれない』。"],
  [[68], "", [], "2026 年 12 月 24 日加進電台的短片，翻唱 supercell 2009 年的單曲，也就是動畫『化物語』的片尾曲。"],
  [[69], "", [], "2026 年 12 月 24 日加進電台的自彈自唱短片，翻唱山下達郎的聖誕名曲。ACAね 在 2018 年 12 月 24 日也在 X 發過這首歌的自彈自唱。"],
  [[29], "", ["2023-06-29"], "把歌曲的演奏段落接成約 10 分鐘的純音樂串燒，配上動畫。在第三張專輯『沈香学』發行的同一個月公開。"],
  [[50], "", ["2024-08"], "談『Blues in the Closet』怎麼寫成的影片，有字幕。這首歌是動畫電影『好きでも嫌いなあまのじゃく』的插曲。"],
  [[57], "", ["2024-09"], "談『海馬成長痛』怎麼寫成的影片，有字幕，在 MV 公開約兩週後推出。"],
  [[1], "", ["2018-06-04"], "他們的第一支作品，活動就從這支 MV 開始。動畫由 Waboku 製作，歌曲收錄在第一張迷你專輯『正しい偽りからの起床』。"],
  [[4], "", ["2026-03-25"], "第四張專輯『形藻土』的開場曲，只有 1 分 07 秒。"],
  [[6], "", ["2019-10-18"], "第一張專輯『潜潜話』的收錄曲，在專輯發行前先公開。動畫由 Waboku 製作。"],
  [[9], "", ["2026-03-25"], "第四張專輯『形藻土』的收錄曲，排在第 12 首，緊接在『ultra魂』後面。"],
  [[12], "", ["2020-12-17"], "真人電影『約束のネバーランド』的主題歌，在電影上映前一天公開。影像由安田現象製作。"],
  [[14], "", ["2020-07-13"], "第三張迷你專輯『朗らかな皮膚とて不服』的收錄曲，後來也收錄在第二張專輯『ぐされ』。動畫由 Waboku 製作。"],
  [[15], "", ["2021-12-02"], "和求職網站 Indeed 合作的 MV，部分製作人員真的是從網站上徵求來的。導演是 YP，共有 12 位創作者參加。"],
  [[17, 18], "", ["2026-04-01"], "愚人節企劃：標題寫「TVアニメOP」，其實是一部不存在的 90 年代動畫『ZUTOMAYO CARD -THE BATTLE BEGINS-』的片頭。卡牌遊戲 ZUTOMAYO CARD 則真的有。導演是 G子。"],
  [[19], "", ["2022-04-07"], "收錄在第三張專輯『沈香学』。動畫由住在瑞士的插畫家 TV♡CHANY 製作。"],
  [[20], "", ["2026-07-06"], "TV 動畫『スーパーの裏でヤニ吸うふたり』的片頭曲。導演是 G子，和『ultra魂』同一位。"],
  [[21], "", ["2022-09-15"], "動畫電影『雨を告げる漂流団地』的插曲。影片裡，他們的角色「にらちゃん」透過相機窺看電影的世界。"],
  [[26], "", ["2026-03-25"], "第四張專輯『形藻土』的最後一首，長 10 分 40 秒，是他們第一首超過 10 分鐘的歌。"],
  [[27, 37, 65], "", ["2026-10-08"], "為奈良平城京公演「文禍伝雷」寫的主題曲，在公演前兩天沒有預告就公開。動畫由 TV♡CHANY 製作。"],
  [[30], "", ["2020-05-14"], "第三張迷你專輯『朗らかな皮膚とて不服』的收錄曲，後來也收錄在第二張專輯『ぐされ』。動畫由はなぶし製作。"],
  [[32], "", ["2022-10-20"], "TV 動畫『チェンソーマン』第 2 集的片尾曲；這部動畫每集的片尾曲都不同。動畫由 TV♡CHANY 製作。"],
  [[34], "", ["2019-05-08"], "第二張迷你專輯『今は今で誓いは笑みで』的收錄曲，也收錄在第一張專輯『潜潜話』。影像由革蝉製作。"],
  [[40], "", ["2021-01-20"], "電影『さんかく窓の外側は夜』的主題歌。動畫由はなぶし製作，在 MTV VMAJ 2021 得到最佳另類音樂錄影帶獎。"],
  [[41], "", ["2026-01-29"], "第四張專輯『形藻土』的先行曲。歌名是西班牙文的「午夜」。動畫由 TV♡CHANY 製作。"],
  [[42], "", ["2024-12-05"], "TV 動畫『ダンダダン』片尾曲的 MV，像官方自己做的 MAD：用了部分片尾動畫的原畫，讓「ターボババア」和他們的角色一起演出新的故事。導演是ゴル。"],
  [[43], "", ["2021-06-18"], "和線上遊戲『PSO2 ニュージェネシス』合作的歌，也用在 Spotify 的電視廣告。動畫由えいりな刃物製作。"],
  [[44], "", ["2022-12-15"], "他們第一首有客座歌手的歌，來賓是 hololive English 的 Mori Calliope，也用在 Spotify 的電視廣告。動畫由こむぎこ2000 製作。"],
  [[45], "", ["2024-08-29"], "在 FUJI ROCK FESTIVAL '24 首次演唱的歌，後來收錄在迷你專輯『虚仮の一念海馬に託す』。動畫由 TV♡CHANY 製作。"],
  [[52], "", ["2026-03-05"], "Hulu 影集『時計館の殺人』的片頭曲，改編自綾辻行人的推理小說。同系列的前一部『十角館の殺人』用的是他們的『低血ボルト』。"],
  [[53], "", ["2025-06-12"], "電影『ドールハウス』的主題歌，在上映前一天公開。MV 裡也有人偶，和電影互相呼應。導演是のをか。"],
  [[54], "", ["2025-05-22"], "NHK 兒童新聞節目『週刊情報チャージ！チルシル』的主題曲。MV 裡藏了許多過去作品的角色和物件，可以邊看邊找。動畫由 TV♡CHANY 製作。"],
  [[55], "", ["2025-04-18"], "TV 動畫『阿波連さんははかれない season2』的片頭曲。動畫由ゴル製作。"],
  [[56], "", ["2025-02-28"], "富士電視台連續劇『アイシー～瞬間記憶捜査・柊班～』的主題歌，是他們第一次唱黃金時段連續劇的主題歌。影像由革蝉製作。"],
  [[58], "", ["2024-10-23"], "和迷你專輯『虚仮の一念海馬に託す』同一天公開。Waboku 隔了約四年再次製作他們的 MV，畫面裡有讓人想起『秒針を噛む』的角色和時鐘。"],
  [[59], "", ["2024-05-23"], "動畫電影『好きでも嫌いなあまのじゃく』的主題歌，在電影公開前一天推出。動畫由はなぶし製作。"],
  [[60], "", ["2020-03-06"], "第一張迷你專輯裡『サターン』的吉他版，編曲和吉他是 Tatsuro Shibayama，插畫和動畫由 Waboku 製作。"],
]; // [keys, original name, first and last day, text]
const SHOW_OF = new Map(SHOWS.flatMap(s => s[0].map(k => [k, s])));
function showDate(d) {
  const day = d[0].length > 7, f = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", year: "numeric", month: "long", ...(day && { day: "numeric" }) }), t = d.map(x => new Date(x + (day ? "" : "-01") + "T00:00:00Z"));
  // Chinese and Japanese ranges come out as "2023/1/14至2023/1/15": write the second day out without its year instead
  if (d[1] && /^(zh|ja)/.test(LOCALE)) return f.format(t[0]) + "～" + new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", month: "long", day: "numeric" }).format(t[1]);
  return d[1] ? f.formatRange(t[0], t[1]) : f.format(t[0]);
}
function showInfo(v) {
  const s = SHOW_OF.get(v.key);
  if (!s) return "";
  const date = s[2].length ? showDate(s[2]) : "", head = s[1] ? `<b lang="ja">${esc(s[1])}</b> <span class="mute">${esc(date)}</span>` : date && `<span class="mute">${esc(T("{d} 公開", { d: date }))}</span>`;
  return `<div class="show-info">${head}<p>${esc(T(s[3]))}</p></div>`;
}
// "Up next": a video with a single track has nothing to open, so its introduction gets a small fold of its own
function showMore(v, open) {
  const key = "show-" + v.id, info = showInfo(v);
  return info ? `<details class="show-more" data-board="${key}"${open.has(key) ? " open" : ""}><summary>${esc(T(SHOW_OF.get(v.key)[1] ? "演出介紹" : "影片介紹"))}</summary>${info}</details>` : "";
}
// Songs of others that the radio plays: who sang the original, and its official video
const COVERS = { "君の知らない物語": ["supercell", "jpV5jeFlt_E"], "クリスマスイヴ": ["山下達郎", "1-xwxyHOyVw"], "琥珀色の街、上海蟹の朝": ["くるり", "NyddMMiViZc"] };
// Songs the radio does not play: an official video on the band's channel, and what kind it is
const SONG_VIDEOS = {
  "こんなこと騒動": ["mlA-Z7zSLHU", "MV"], "Blues In The Closet": ["E8RMWLoAsa0", "MV"],
  "またね幻": ["6PpOOKEGX-4", "Audio Track"], "間人間": ["Pd2HGnmkJ20", "Audio Track"], "グラスとラムレーズン": ["8FH4cBJ1y-E", "Audio Track"],
  "優しくLAST SMILE": ["00GDulz0q8w", "Audio Track"], "はゔぁ": ["Ws4OaBFAa_s", "Audio Track"], "繰り返す収穫": ["AIB36neGqt4", "Audio Track"],
  "過眠": ["4tDBohUTYAk", "Audio Track"], "奥底に眠るルーツ": ["o7jp25p-ZWU", "Audio Track"], "夜中のキスミ": ["zruIvqmwSIs", "Audio Track"],
  "蟹しゃぶふぁんく": ["UHQJ1b-zYDM", "Audio Track"] };
const officialLink = (id, kind) => id ? `<a href="https://youtu.be/${id}" target="_blank" rel="noopener">▶ ${esc(T("官方影片"))}${kind ? ` (${kind})` : ""}</a>` : "";
function coverInfo(name) {
  const n = nS(name || ""), k = n && Object.keys(COVERS).find(k => n.includes(nS(k)));
  return k ? `<span class="song-info">${esc(T("原唱：{a}", { a: COVERS[k][0] }))} ${officialLink(COVERS[k][1])}</span>` : "";
}
const ytLink = v => v.youtube_id ? ` <a class="mute" href="https://youtu.be/${v.youtube_id}" target="_blank" rel="noopener">▶</a>` : "";

// "Now playing" tab
// "Up next" tab: upcoming videos (with each track of multi-track videos and the expected time); the count is selectable, up to "All"
function renderNext() {
  if (PAUSE) { $("next").innerHTML = ""; return; }
  if (!ready()) { $("next").innerHTML = `<p class="mute">${T("缺少影片時長，無法推算。")}</p>`; return; }
  if (!$("nextN")) $("next").innerHTML = `<div class="bar"><label class="mute"><span id="nx-a"></span> <input type="number" id="nextN" min="1" max="${D.videos.length - 1}" value="${getNextN()}" style="width:4em"> <span id="nx-b"></span></label><button id="nextAll"></button></div><div id="nextlist"></div>`;
  $("nx-a").textContent = T("顯示接下來"); $("nx-b").textContent = T("支影片"); $("nextAll").textContent = T("全部");
  const L = locate(qms), curStart = qms - L.within * 1000, N = getNextN();
  // Distinguish later occurrences of the same track without rebuilding on every tick.
  const key = [L.i, L.k, Math.round(curStart), N, ANCH.ms, tz, TOTAL, document.documentElement.dataset.look, LANG, HOUR12, isLive ? "live" : qms].join("|"), box = $("nextlist");
  if (box.dataset.key === key) { boardTick(); return; }
  box.dataset.key = key;
  const v = L.v;
  const rest = v.tracks.length > 1 && L.k >= 0 ? v.tracks.filter((_, j) => j > L.k && !RADIO.isRest(v, j)) : [];
  box.innerHTML = boardHtml(L, v, rest, curStart, N);
}
// (v66) The "one loop" ring: one segment per video at its real length, the video playing lifted out of the ring with the part
// already played lit, a line at now, and (when a song is picked in "Find a song") a triangle outside for each of its versions,
// the next one filled. Colours come from CSS (--rg-*), so both styles and both themes share it. The centre counts down to the
// picked song, or else to the next song / video.
let ringOcc = { k: null, offs: [] };
function songOffs(name) {
  const k = name + "|" + TOTAL; if (ringOcc.k === k) return ringOcc.offs;
  const occ = songIndex().get(name) || []; ringOcc = { k, offs: occ.map(o => o.v.off + (o.t.start ?? 0)) }; return ringOcc.offs;
}
// (v70) Phones (card under 521px): no ring (it squeezed the card's text to half its width and its centre text could not be
// read); the loop length and the position in it go on a line of their own under the song's time instead.
function loopCap() { return `<div class="lscap num mute"><span>${T("一輪 {L}", { L: hms(TOTAL) })}</span><span>${T("輪內 {p}", { p: hms(pos(qms)) })}</span></div>`; }
function ringSvg(L, c) {
  const obs = isObs(), TAU = Math.PI * 2, C = 80, p = pos(qms) / TOTAL, n = x => x.toFixed(2);
  const pt = (f, r, dx = 0, dy = 0) => { const a = f * TAU - Math.PI / 2; return [C + dx + r * Math.cos(a), C + dy + r * Math.sin(a)]; };
  const seg = (f0, f1, cls, r0, r1, dx = 0, dy = 0, g = 0.0015) => { f0 += g; f1 -= g; if (f1 <= f0) f1 = f0 + 0.0005;
    const la = f1 - f0 > 0.5 ? 1 : 0, [x0, y0] = pt(f0, r1, dx, dy), [x1, y1] = pt(f1, r1, dx, dy), [x2, y2] = pt(f1, r0, dx, dy), [x3, y3] = pt(f0, r0, dx, dy);
    return `<path class="${cls}" d="M${n(x0)} ${n(y0)}A${r1} ${r1} 0 ${la} 1 ${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}A${r0} ${r0} 0 ${la} 0 ${n(x3)} ${n(y3)}Z"></path>`; };
  const arc = (f0, f1, r, cls) => { if (f1 - f0 >= 0.9999) f1 = f0 + 0.9999; const [x0, y0] = pt(f0, r), [x1, y1] = pt(f1, r); return `<path class="${cls}" d="M${n(x0)} ${n(y0)}A${r} ${r} 0 ${f1 - f0 > 0.5 ? 1 : 0} 1 ${n(x1)} ${n(y1)}"></path>`; };
  const f0 = L.v.off / TOTAL, f1 = (L.v.off + L.v.duration) / TOTAL;
  let out = "", rIn, rMark;
  if (obs) {   // (v69) "obs": a thinner band of videos (the part already played dim), the video playing in amber, an hour scale
    // outside (no sweep: the loop is known, nothing is being searched for), a red line at now; the centre names what plays next
    const R0 = 52, R1 = 64; rIn = R0; rMark = R1 + 13;
    for (const v of D.videos) if (v !== L.v) { const e = (v.off + v.duration) / TOTAL; out += seg(v.off / TOTAL, e, e <= p ? "rg-p" : "rg-u", R0, R1); }
    out += seg(f0, f1, "rg-c", R0 - 1, R1 + 2);
    for (let h = 0; h * 3600 < TOTAL; h++) { const f = h * 3600 / TOTAL, [x0, y0] = pt(f, R1 + 4), [x1, y1] = pt(f, R1 + (h % 3 ? 7 : 10)); out += `<line class="rg-tk" x1="${n(x0)}" y1="${n(y0)}" x2="${n(x1)}" y2="${n(y1)}"></line>`; }
    const [xa, ya] = pt(p, R0 - 5), [xb, yb] = pt(p, R1 + 5); out += `<line class="rg-n" x1="${n(xa)}" y1="${n(ya)}" x2="${n(xb)}" y2="${n(yb)}"></line>`;
  } else {   // classic: one block per video at its real length; the video playing is lit and lifted a little out of the band
    const R0 = 46, R1 = 72; rIn = R0; rMark = R1 + 7;
    for (const v of D.videos) if (v !== L.v) { const e = (v.off + v.duration) / TOTAL; out += seg(v.off / TOTAL, e, e <= p ? "rg-p" : "rg-u", R0, R1); }
    const a = (f0 + f1) / 2 * TAU - Math.PI / 2, dx = 2 * Math.cos(a), dy = 2 * Math.sin(a);
    out += `<g filter="url(#rgLift)">${seg(f0, f1, "rg-c", R0 - 1, R1 + 3, dx, dy)}</g>`;
    const [xa, ya] = pt(p, R0 - 6, dx, dy), [xb, yb] = pt(p, R1 + 6, dx, dy); out += `<line class="rg-n" x1="${n(xa)}" y1="${n(ya)}" x2="${n(xb)}" y2="${n(yb)}"></line>`;
  }
  (c.marks || []).forEach(m => { const [x, y] = pt(m.f, rMark); out += `<path class="rg-s${m.next ? " nx" : ""}" d="M0 -4L4 4L-4 4Z" transform="translate(${n(x)} ${n(y)}) rotate(${(m.f * 360 + 180).toFixed(1)}) scale(${m.next ? 1.4 : 1})"></path>`; });
  // the song's name fits inside the ring: one line up to 6 characters, else two lines of up to 6 (longer names are cut)
  // (v72) The centre, both styles: a small label, the name on one or two lines, the time left. The name is fitted by width
  // (a CJK character counts 1, a Latin letter about 0.6): one line if it fits, else broken at a space or between scripts,
  // never inside a Latin word ("TAIDADA" stays whole, in a smaller size if needed); a line still too long ends in "…".
  const inner = obs ? 7.6 : 6.6, lines = ringLines(c.name || "", inner), fsz = lines.fs, tw = lines.l.length > 1;
  const mid = `<text class="rg-lab" x="80" y="${tw ? 61 : 67}" text-anchor="middle">${esc(c.label || "")}</text><text class="rg-name" x="80" y="${tw ? 79 : 87}" font-size="${fsz}" text-anchor="middle">${esc(lines.l[0])}</text>`
    + (tw ? `<text class="rg-name" x="80" y="94" font-size="${fsz}" text-anchor="middle">${esc(lines.l[1])}</text>` : "") + `<text class="rg-sub obs${c.song ? " song" : ""}" x="80" y="${tw ? 113 : 108}" text-anchor="middle">${esc(c.sub)}</text>`;
  return `<svg class="ring" viewBox="-6 -6 172 172" role="img" aria-label="${esc(c.aria)}"><defs><filter id="rgLift" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#000" flood-opacity="0.6"></feDropShadow></filter></defs>${out}${mid}</svg>`;
}
const emW = ch => /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u30FF]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.66 : ch === " " ? 0.3 : 0.55;
function ringLines(name, max) {   // -> { l: [one or two lines], fs: font size }
  const ch = [...name], w = a => a.reduce((t, c) => t + emW(c), 0), clip = a => { let o = [], t = 0; for (const c of a) { if (t + emW(c) > max - 0.6) return o.join("") + "…"; o.push(c); t += emW(c); } return o.join(""); };
  const W = w(ch); if (W <= max) return { l: [name], fs: 13 };
  if (!/\s/.test(name) && !/[\u2E80-\u9FFF\u3000-\u30FF\uAC00-\uD7AF]/.test(name)) return { l: [W <= max * 1.4 ? name : clip(ch)], fs: Math.max(9, Math.floor(13 * Math.min(1, max / W))) };   // one Latin word: smaller, never broken
  // a break point: a space (preferred), or between characters that are not both Latin letters/digits, not after an opening
  // bracket and not before a closing bracket or punctuation
  let best = -1, bd = Infinity, run = 0;
  const spaced = /\s/.test(name);
  for (let k = 1; k < ch.length; k++) { run += emW(ch[k - 1]); const a = ch[k - 1], b = ch[k];
    const ok = spaced ? (a === " " || b === " ") : !(/[A-Za-z0-9]/.test(a) && /[A-Za-z0-9]/.test(b)) && !/[(（「『【\[]/.test(a) && !/[)）」』】\]、。，・!?！？ー]/.test(b);
    if (ok && run <= max && Math.abs(run - W / 2) < bd) { bd = Math.abs(run - W / 2); best = k; } }
  if (best < 0) return { l: [clip(ch)], fs: 13 };
  const l1 = ch.slice(0, best).join("").trim(), r = [...ch.slice(best).join("").trim()];
  return { l: [l1, w(r) <= max ? r.join("") : clip(r)], fs: 13 };
}
// The same names as plain text (labels, titles, what screen readers say)
const segName = t => t && t.name ? (RADIO.isSong(t) ? t.name : segLabel(t.name)) : T("（未知）");
const cut8 = (s, n = 8) => (s = String(s || "")).length > n ? s.slice(0, n - 1) + "…" : s;
function ringCenter(L, sg, left) {
  const loopT = T("一圈 {L}，現在在 {p}", { L: hms(TOTAL), p: hms(pos(qms)) }), tn = t => t.name && !RADIO.isSong(t) ? segLabel(t.name) : (t.song || t.name || ""), c0 = L.track ? tn(L.track) : L.v.tracks.length === 1 ? (tn(L.v.tracks[0]) || L.v.title) : "";   // (v67) the centre names the song playing
  if (selSong) { const offs = songOffs(selSong); if (offs.length) {
    const nx = offs.map(o => ({ o, t: nextAt(qms, o) })).sort((x, y) => x.t - y.t)[0], d = Math.max(0, Math.round((nx.t - qms) / 1000));
    return { song: true, label: T("你選的歌"), name: selSong, sub: hms(d), marks: offs.map(o => ({ f: o / TOTAL, next: o === nx.o })),
      aria: loopT + "。" + T("「{s}」有 {n} 個版本，下一個在 {d} 後", { s: selSong, n: offs.length, d: hms(d) }) }; } }
  {   // (v72) both styles name what plays next; the next video by its first song when it opens with one (a title is too long for the centre)
    const nv = D.videos[(L.i + 1) % D.videos.length], ft = nv.tracks.find((t, i) => !RADIO.isRest(nv, i)), fs = !sg.nextSong && ft && ft.name && RADIO.isSong(ft) && !ft.start;
    return { label: sg.nextSong || fs ? T("下一首") : T("下一支"), name: sg.nextSong ? sg.name : fs ? (ft.song || ft.name) : nv.title, sub: hms(left), aria: loopT + "。" + (sg.nextSong ? T("下一首：{t}", { t: sg.name }) : T("下一支：{t}", { t: sg.name })) + T("（{d} 後）", { d: hms(left) }) }; }
}
// Each upcoming segment has one preview target and one independently ticking countdown.
function boardCountdown(ms) {
  return T("{t} 後", {t:StationUI.remainingTime((ms - qms) / 1000)});
}
// Group adjacent videos only. A partial loop may start or end inside a playlist.
function playlistHtml(videos, renderVideo, list = false) {
  const parts = [];
  for (let i = 0; i < videos.length;) {
    const name = videos[i].group || "";
    let end = i + 1;
    while (end < videos.length && (videos[end].group || "") === name) end++;
    const content = videos.slice(i, end).map(renderVideo).join("");
    if (name) {
      const label = esc(T(name));
      const heading = `<h3 class="playlist-title"><span aria-hidden="true">♫</span>${label}</h3>`;
      parts.push(list
        ? `<ul class="playlist" aria-label="${label}"><li role="presentation" class="playlist-heading">${heading}</li>${content}</ul>`
        : `<div class="playlist" role="group" aria-label="${label}">${heading}${content}</div>`);
    } else parts.push(list ? `<ul>${content}</ul>` : content);
    i = end;
  }
  return parts.join("");
}
function boardHtml(L, v, rest, curStart, N) {
  const day = ms => new Intl.DateTimeFormat(LOCALE, { timeZone: tz, month: "numeric", day: "numeric", weekday: "short" }).format(ms);
  const rows = []; let lastDay = day(qms);
  const dayRow = ms => { if (ms == null) return; const d = day(ms); if (d !== lastDay) { rows.push(`<div class="bd">${esc(d)}</div>`); lastDay = d; } };
  const expanded = new Set(Array.from(document.querySelectorAll("#nextlist details[open][data-board]"), el => el.dataset.board));
  const row = (ms, t, video) => {
    dayRow(ms);
    const single = video.tracks.length === 1;
    const song = RADIO.isSong(t);
    const edition = single ? StationUI.edition(video.title) : "";
    const badge = edition ? `<b class="edition">${esc(edition)}</b>` : "";
    const meta = single ? `<small>${badge}${onlyTag(video)}<span class="video-title">#${video.id} · ${esc(video.title)}</span></small>` : "";
    const when = ms == null ? `<span class="unk">${esc(T("起點未知"))}</span>` :
      `<button class="bt num" data-at="${ms}" title="${esc(T("預覽這個時刻"))}" aria-label="${esc(T("預覽這個時刻") + " · " + tfmt(ms) + " · " + (t.name ? segName(t) : video.title))}">${tfmt(ms)}</button>`;
    const left = ms == null ? "" : `<span class="bl num" data-t="${ms}">${esc(boardCountdown(ms))}</span>`;
    const origin = single && t.start == null ? `<span class="mute">${esc(T("影片開始"))}</span>` : "";
    rows.push(`<div class="br${song ? "" : " seg"}"><div class="slot"><div>${when}${origin}</div>${left}</div><div class="entry">${single ? StationUI.thumb(video) : ""}<div class="bn">${nm(t)}${song || single ? "" : T("（片段）")}${meta}${coverInfo(t.song || t.name)}${single ? showMore(video, expanded) : ""}</div></div></div>`);
  };
  const group = (video, tracks, start, current) => {
    if (!current) dayRow(start);
    const outerDay = lastDay;
    const label = current ? esc(T("這支影片接下來的曲目")) : `#${video.id} · ${esc(video.title)}${onlyTag(video)}`;
    const time = current ? "" : esc(T("{t} 起", {t: tfmt(start)})) + " · ";
    const key = String(video.id);
    rows.push(`<details data-board="${key}"${expanded.has(key) ? " open" : ""}><summary class="bg">${StationUI.thumb(video)}<span class="bgv">${label}<span class="num bgt">${time}${esc(T("{n} 項", {n: tracks.length}))}</span></span></summary>${showInfo(video)}`);
    for (const t of tracks) row(t.start != null ? start + t.start * 1000 : null, t, video);
    rows.push("</details>");
    // A date change inside a collapsed group must still appear outside it.
    lastDay = outerDay;
  };
  const videos = Array.from({length: N}, (_, j) => D.videos[(L.i + j + 1) % D.videos.length]);
  if (rest.length) videos.unshift(v);
  const content = playlistHtml(videos, w => {
    rows.length = 0;
    const st = w === v ? curStart : nextAt(qms, w.off);
    if (w === v) group(v, rest, curStart, true);
    else if (w.tracks.length !== 1) group(w, w.tracks.filter((_, k) => !RADIO.isRest(w, k)), st, false);
    else row(st + (w.tracks[0].start ?? 0) * 1000, w.tracks[0], w);
    return rows.join("");
  });
  return `<div class="board">${content}</div>`;
}
function boardTick() {
  for (const e of document.querySelectorAll("#nextlist .bl[data-t]")) {
    const text = boardCountdown(+e.dataset.t);
    if (e.textContent !== text) e.textContent = text;
  }
}
// Pinned "Now playing" row (the "Now playing" and "Edit data" tabs already have their own, so it is hidden there); includes the "Adjust ±s" nudge
function cardTime(ms, zone, locale, twelve) {
  const time = new Intl.DateTimeFormat(locale, {timeZone:zone, hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:twelve ? "h12" : "h23"}).format(ms);
  const offset = tzOffset(ms, zone) / 60000;
  const minutes = Math.abs(offset) % 60;
  const suffix = minutes ? ":" + String(minutes).padStart(2, "0") : "";
  return {time, label:"GMT" + (offset < 0 ? "−" : "+") + Math.floor(Math.abs(offset)/60) + suffix};
}
function renderStick() {
  StationUI.refresh();
  chatSync(); reportState();
  const st = $("stick"); if (!st) return;
  const dl = $("stk-dl");   // the live delay in use and where it comes from; (v65) inside "Time off?", not on the card every visitor glances at
  if (dl) { const t = !ANCH || !ANCH.delayed ? T("以你按的對時為準") : T("播放延遲 {s} 秒（{src}）", { s: (DELAY_MS / 1000).toFixed(1), src: delayLive ? T("播放器即時量測") : delayKnown ? T("上次量到的值") : T("預設值") }); if (dl.textContent !== t) dl.textContent = t; }
  if (!ready()) { st.hidden = true; return; }
  st.classList.toggle("paused", !!PAUSE); document.body.classList.toggle("offair", !!PAUSE);
  // (v72) obs: the radio is still on air while the list is checked
  const tp = document.querySelector(".top"); if (tp) { if (PAUSE) tp.dataset.pause = T("時刻表暫停"); else delete tp.dataset.pause; }
  const mb0 = $("minibar"), ndg = st.querySelector(".nudge"); if (ndg) ndg.hidden = !!PAUSE;   // no syncing while paused
  if (PAUSE) { $("cardHead").hidden = true; st.classList.remove("bigring"); const rp = $("stk-ring"); if (rp) { rp.hidden = true; rp.innerHTML = ""; }
    st.hidden = false; const fp = pausedNow(), key = fp ? fp.key : "1";
    if ($("stk-card").dataset.p !== key) { $("stk-card").dataset.p = key; $("cardBody").innerHTML = fp ? fp.html : `<div class="trk">${T("播放清單變動中，確認前不顯示正在播什麼。")}</div><div class="mute">${T("可以按上面的「收看電台」直接看直播。")}</div>`; }
    if (mb0) mb0.innerHTML = ""; document.documentElement.style.setProperty("--stick-h", ($("pin") || st).offsetHeight + "px"); return; }
  delete $("stk-card").dataset.p;
  const L = locate(qms), v = L.v, min = localStorage.getItem("ztmy_stk_min") === "1"; st.hidden = false;
  // (v71) Wide cards (v72: also beside a pinned player, from 560 px): the ring gets a column of its own, as tall as the card (it was the height of the title
  // only, beside empty space); phones (v70) show no ring; a collapsed card none either
  const big = !min && !splitLook() && st.clientWidth >= ($("pin").classList.contains("hasp") ? 560 : 720);
  st.classList.toggle("bigring", big);
  st.classList.toggle("min", min);
  const sg = syncSeg(L), sc = $("stk-sc"), sn = $("stk-sn"), nxl = $("stk-nx");
  // Button labels stay short (a long title used to be cut off); the full name of the next video / song is shown below the buttons
  const scT = sg.multi ? T("⏱ 剛換到這首") : T("⏱ 剛換到這支"), snT = sg.nextSong ? T("⏱ 剛換到下一首") : T("⏱ 剛換到下一支");
  // how long until it: seconds under a minute, otherwise m:ss (counted on this visitor's screen, live delay included)
  const left = Math.max(0, Math.round((sg.next ?? 0) - L.within)), inT = left < 60 ? T("（{s} 秒後）", { s: left }) : T("（{d} 後）", { d: hms(left) });
  const nxT = (sg.nextSong ? T("下一首：{t}", { t: esc(sg.name) + sg.tr }) : T("下一支：{t}", { t: esc(sg.name) })) + (isLive ? sp() + inT : "");
  if (sc && sc.textContent !== scT) sc.textContent = scT; if (sn && sn.textContent !== snT) sn.textContent = snT; if (nxl && nxl._html !== nxT) nxl.innerHTML = nxl._html = nxT;   // labels follow the card (song or video)
  // When a time other than "now" was picked, say so and offer a way back to live
  const preview = isLive ? "" : min ? fmt(qms) : new Intl.DateTimeFormat(LOCALE, {
    timeZone: tz, month: "numeric", day: "numeric", weekday: "short"
  }).format(qms);
  const vw = isLive ? "" : `<div class="viewing">⏱ ${esc(T("查詢中：{t}", { t: preview }))} <button data-live="1">${esc(T("回到現在"))}</button>${watchOpen ? `<small>${esc(T("預覽時刻不會改變直播"))}</small>` : ""}</div>`;
  const trk = L.track ? nm(L.track) + (L.fuzzy ? ` <small class="unk">${T("（或其後起點未記錄的片段）")}</small>` : "") : (v.tracks.length > 1 ? `<span class="unk">${T("曲目起點未知")}</span>` : nm(v.tracks[0]));
  const partShown = L.track || (v.tracks.length > 1 ? null : v.tracks[0]);   // talk, interludes and other parts that are not songs get a smaller title
  // Keep the clock button mounted across ticks so focus and taps survive a redraw.
  $("cardHead").hidden = min;
  if (!min) {
    const clock = cardTime(isLive ? now() : qms, tz, LOCALE, HOUR12);
    $("cardTag").innerHTML = `${isLive ? T("▶ 現在播放") : T("▶ 這個時間播放")}${LIVE?.provisional ? ` <span class="prov">${T("暫定")}</span>` : ""}${v.group ? "｜" + esc(T(v.group)) : ""}${EDIT ? "　" + T("第 {a}/{b} 支影片（#{id}）", { a: L.i + 1, b: D.videos.length, id: v.id }) : ""}`;
    $("cardTime").textContent = clock.time;
    $("cardZone").textContent = clock.label;
    $("cardClock").classList.toggle("preview", !isLive);
    $("cardClock").title = T("時區") + " · " + tz;
  }
  $("cardBody").innerHTML = min
    ? `${vw}<span class="tag">▶${EDIT ? " #" + v.id : ""}</span> <b>${trk}</b> <span class="num mute">${hms(L.within)}/${hms(v.duration)}</span>`
    : `${vw}<div class="cardrow"><div class="cardtxt">
    <div class="trk${partShown?.name && !RADIO.isSong(partShown) ? " notsong" : ""}">${trk}</div>
    <div>${esc(v.title)}${onlyTag(v)}${ytLink(v)}${v.est ? ` <span class="unk">${T("（時長為估計值）")}</span>` : ""}</div></div>${big ? "" : ringSvg(L, ringCenter(L, sg, left))}</div>
    <div class="prog"><i style="width:${L.within / v.duration * 100}%"></i></div>
    ${D.effAnchor ? `<div class="mute">${T("以你最近一次記錄（{t}，#{id}）為基準推算", { t: fmt(D.effAnchor.press), id: D.effAnchor.video_id })}</div>` : ""}<div class="num mute">${hms(L.within)} / ${hms(v.duration)}<span class="lpos">　${T("（一輪 {L}，輪內位置 {p}）", { L: hms(TOTAL), p: hms(pos(qms)) })}</span></div>${loopCap()}`;   // (v66) loop length and position for everyone
  // (v72, design review F29) screen readers hear the song when it changes (a polite live region, not every second)
  const sy = $("stk-sync"); if (sy) sy.hidden = !isLive;   // (v72, F25)
  const sr = $("srnow"), srT = isLive ? (L.track ? (L.track.name ? segName(L.track) : "") : v.title) : ""; if (sr && sr.dataset.k !== LANG + srT) { sr.dataset.k = LANG + srT; sr.textContent = srT ? T("現在播放") + "：" + srT : ""; }
  // (v72, F21) the song picked in "Find a song": marked on the ring. (v73) Where the card has no ring (phones, card
  // <= 520 px, style.css), the line says when it plays next instead, counting down like the ring's centre; redrawn
  // when the song or the language changes
  const tke = $("stk-trk"); if (tke) { const k = selSong && isLive ? selSong : "", kk = k && k + "|" + LANG; if (tke.dataset.k !== kk) { tke.dataset.k = kk; tke.hidden = !k; tke.innerHTML = k ? `<span class="trk-ring">🎯 ${esc(T("環上標示：{s}", { s: k }))}</span><span class="trk-cap">🎯 ${esc(T("你選的歌：{s}", { s: k }))}　<span class="num" data-nx></span></span> <button data-n="untrack" aria-label="${esc(T("取消標示"))}">✕</button>` : ""; }
    const nxs = k && tke.querySelector("[data-nx]"), offs = nxs ? songOffs(k) : [];
    if (nxs) { const t = offs.length ? Math.min(...offs.map(o => nextAt(qms, o))) : null;
      nxs.textContent = t === null ? "" : T("下次 {t}（還有 {d}）", { t: new Intl.DateTimeFormat(LOCALE, { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: HOUR12 ? "h12" : "h23" }).format(t), d: hms(Math.max(0, Math.round((t - qms) / 1000))) }); } }
  const rgb = $("stk-ring"); if (rgb) { rgb.hidden = !big; rgb.innerHTML = big ? ringSvg(L, ringCenter(L, sg, left)) + `<div class="rg-leg mute">${esc(T("一圈＝整份清單 {L}；亮的一段＝現在這支，線＝現在", { L: hms(TOTAL) }))}</div>` : ""; }   // (v72, F20) a legend
  $("stk-n").textContent = (NUDGE_S >= 0 ? "+" : "−") + Math.abs(NUDGE_S); $("stk-nv").hidden = !NUDGE_S;   // the summary says when a correction is in use
  document.documentElement.style.setProperty("--stick-h", ($("pin") || st).offsetHeight + "px");   // Lets the fixed bar of "Edit data" sit right below it
  const mb = $("minibar");   // phones: the one-line bar shown while the card is scrolled out of view
  if (mb) mb.innerHTML = `<span class="tag">▶${EDIT ? " #" + v.id : ""}</span> <b>${L.track ? nm(L.track) : nm(v.tracks[0])}</b> <span class="num mute">${hms(L.within)}/${hms(v.duration)}</span><div class="prog thin"><i style="width:${L.within / v.duration * 100}%"></i></div>`;
}
// Phones: the card is not pinned (it took almost half the screen). Once it scrolls out of view, a separate one-line bar
// (song, time, progress) appears fixed at the top; tapping it scrolls back to the card. The card itself never changes
// size, so the page does not jump. A player pinned with "📌" keeps the old pinned block, and then no bar is needed.
let cardSeen = true;
function updateMini() {
  const mb = $("minibar"), pin = $("pin"); if (!mb || !pin) return;
  mb.hidden = $("stage").classList.contains("conversation") || !!PAUSE || cardSeen || (innerWidth >= 760 && innerHeight > 510) || pin.classList.contains("hasp") || $("stick").hidden;
  document.documentElement.style.setProperty("--mb-h", mb.hidden ? "0px" : mb.offsetHeight + "px");   // (v65) the "Edit data" bar sits below it on phones
}
const openV = new Set();
function myRecords() {
  const P = getP(), out = [], vt = id => D.videos.find(v => v.id === +id);
  (P.o || []).forEach((o, i) => out.push({ vid: o.v, ms: o.ms, txt: T("影片開始"), a: "od", attr: `data-i="${i}"` }));
  Object.entries(P.d || {}).forEach(([id, sec]) => out.push({ vid: +id, ms: 0, txt: T("時長 {d}（手動／計時）", { d: hms(sec) }), a: "dd", attr: `data-v="${id}"` }));
  Object.entries(P.t || {}).forEach(([key, sec]) => { const [id, k] = key.split("."), v = vt(id), t = v && v.tracks[+k]; out.push({ vid: +id, ms: 0, txt: T("第 {k} 首「{n}」起點 {t}", { k: +k + 1, n: segName(t), t: hms(sec) }), a: "td", attr: `data-v="${id}" data-k="${k}"` }); });
  (P.y || []).forEach((y, i) => { const v = vt(y.v), t = v && v.tracks[y.k]; out.push({ vid: y.v, ms: y.ms, txt: T("第 {k} 首「{n}」同步", { k: y.k + 1, n: segName(t) }), a: "yd", attr: `data-i="${i}"` }); });
  return out;
}
const recLine = (r, withTitle) => `<li>${r.ms ? `<span class="num mute">${fmt(r.ms)}</span> ` : ""}${withTitle ? `<b>#${r.vid} ${esc(((D.videos.find(v => v.id === r.vid) || {}).title) || "id " + r.vid)}</b><br>` : ""}${r.txt} <button data-a="${r.a}" ${r.attr}>${T("註銷")}</button></li>`;
// "All tracks" tab: every video + my recorded times (cancellable)
function renderList() {
  if (PAUSE && !EDIT) { $("list").innerHTML = ""; return; }
  const R = EDIT ? myRecords() : [], top = [...R].sort((x, y) => (y.ms || 0) - (x.ms || 0)), cur = ready() ? locate(qms) : null;
  const vids = playlistHtml(D.videos, v => { const mine = R.filter(r => r.vid === v.id), isCur = cur && cur.v.id === v.id;
    return `<li id="v${v.id}" ${isCur ? 'class="playing"' : ""}><details data-vid="${v.id}" ${openV.has(v.id) || isCur ? "open" : ""}><summary>${StationUI.thumb(v)}<span class="video-info"><span class="num mute">${ready() ? hms(v.off) : "–"}</span> <span class="tag">#${v.id}</span> ${esc(v.title)}${onlyTag(v)}${mine.length ? ` <span class="tag">● ${T("我的紀錄 {n}", { n: mine.length })}</span>` : ""} <span class="nowtag"></span></span></summary>
  ${ready() ? `<div class="mute num">${T("下次開始：")}${fmt(nextAt(qms, v.off))}　${T("時長 ")}${hms(v.duration)}${v.est ? T("（估計值）") : v.solved ? T("（由紀錄推算）") : v.manual && EDIT ? T("（手動）") : ""}${ytLink(v)}</div>` : ""}
  ${showInfo(v)}<ol>${v.tracks.map((t, k) => `<li data-k="${k}" style="border:0;padding:0">${nm(t)}${t.start != null && v.tracks.length > 1 ? ` <span class="num">${hms(t.start)}</span>` : ""}${coverInfo(t.song || t.name)}</li>`).join("")}</ol>
  ${mine.length ? "<ul>" + mine.map(r => recLine(r, false)).join("") + "</ul>" : ""}</details></li>`; }, true);
  $("list").innerHTML = `<div class="bar"><button data-a="jump">${T("▶ 跳到正在播放")}</button>${EDIT ? `<button data-a="recs">↓ ${T("我記錄的時間（{n}）", { n: R.length })}</button>` : ""}</div>` + vids +
  (!EDIT ? "" : `<details id="recs" class="now" style="margin-top:12px" ${R.length ? "open" : ""}><summary><b>${T("我記錄的時間（{n}）", { n: R.length })}</b></summary>
  ${R.length ? "<ul>" + top.map(r => recLine(r, true)).join("") + "</ul>" : `<p class="mute">${T("還沒有紀錄。")}</p>`}
  <div class="bar"><button data-a="u">${T("↩ 復原上一步")}</button></div>
  ${consistencyHtml()}</details>`);
  markPlaying();
}
// Highlights the video / track playing now with a background colour; the "All tracks" tab updates once per second
function markPlaying() {
  if (PAUSE) return;
  document.querySelectorAll("#list .playing").forEach(e => e.classList.remove("playing"));
  document.querySelectorAll("#list .nowtag").forEach(e => e.textContent = "");
  if (!ready()) return;
  const L = locate(qms), li = document.getElementById("v" + L.v.id); if (!li) return;
  li.classList.add("playing"); li.querySelector("details").open = true;
  const t = L.k >= 0 && li.querySelector(`ol li[data-k="${L.k}"]`);
  if (t) t.classList.add("playing");
  li.querySelector(".nowtag").textContent = T("▶ 正在播放") + (L.k >= 0 && L.track ? T("：第 {k} 首 {n}", { k: L.k + 1, n: segName(L.track) }) + (L.fuzzy ? T("（或其後片段）") : "") : "");
}
// Compares the interval between two consecutive recorded video starts with the sum of the current durations; a large gap means a duration in between is inaccurate (or one record is wrong)
const TOL = 30;   // If the interval between two consecutive records and the duration sum differ by no more than this many seconds, it is treated as normal (hand-press and playback latency)
function consistency() {
  if (!ready() || D.videos.some(v => v.est)) return null;
  const P = getP(), N = D.videos.length, out = [];
  const obs = (P.o || []).map((o, i) => ({ ...o, i })).filter(o => D.videos.some(v => v.id === o.v)).sort((x, y) => x.ms - y.ms);
  for (let k = 1; k < obs.length; k++) {
    const x = obs[k - 1], y = obs[k], ia = D.videos.findIndex(v => v.id === x.v), ib = D.videos.findIndex(v => v.id === y.v);
    const exp = mod(D.videos[ib].off - D.videos[ia].off, TOTAL), got = (y.ms - x.ms) / 1000, diff = got - exp - Math.round((got - exp) / TOTAL) * TOTAL;
    const n = mod(ib - ia, N) || N, span = Array.from({ length: n }, (_, j) => D.videos[(ia + j) % N]);
    out.push({ x, y, exp, got, diff, span, hasOnly: span.some(isOnly) });
  }
  return out;
}
function consistencyHtml() {
  const c = consistency(); if (!c) return "";
  const bad = c.filter(r => Math.abs(r.diff) > TOL), ok = c.filter(r => Math.abs(r.diff) <= TOL), sg = r => `${r.diff > 0 ? "+" : "−"}${Math.round(Math.abs(r.diff))} ${T("秒")}`;
  const row = r => `<li>${T("#{a} → #{b}（中間：{list}）時長加總 {e}，你記錄的間隔 {g}，{diff}", { a: r.x.v, b: r.y.v, list: r.span.slice(0, 6).map(v => "#" + v.id).join(T("、")) + (r.span.length > 6 ? "…" : ""), e: hms(r.exp), g: hms(r.got), diff: `<b class="${Math.abs(r.diff) > TOL ? "unk" : ""}">${T("差 {d}", { d: sg(r) })}</b>` })}
    ${Math.abs(r.diff) > TOL ? `<div class="mute">${r.hasOnly ? T("這段包含電台限定影片，時長可能不準 → 可按下面「一鍵自動校正」。") : T("這段全是公開影片（時長來自 YouTube，應該準），比較可能是記錄時按早／按晚 → 可註銷可疑的那筆。")} <button data-a="od" data-i="${r.x.i}">${T("註銷 #{id} 那筆", { id: r.x.v })}</button><button data-a="od" data-i="${r.y.i}">${T("註銷 #{id} 那筆", { id: r.y.v })}</button></div>` : ""}</li>`;
  return `<h4>${T("紀錄一致性檢查")}</h4><div class="mute">${T("每筆記錄是手按的（誤差約 1～3 秒），播放器延遲也會變動（幾秒到幾十秒），所以相鄰兩筆差十幾秒是正常的，不用處理；超過 {n} 秒才建議看。", { n: TOL })}</div>
  <p>${bad.length ? `<b class="unk">${T("⚠ {n} 組偏大", { n: bad.length })}</b>${T("，其餘 {m} 組正常。", { m: ok.length })}` : `<b>${T("✔ 全部 {n} 組都在正常範圍。", { n: ok.length })}</b>`}</p>
  ${bad.length ? `<ul>${bad.map(row).join("")}</ul>${bad.some(r => r.hasOnly) ? `<button data-a="refit">${T("🔧 一鍵自動校正（只調整電台限定影片的時長）")}</button>` : ""}` : ""}
  ${ok.length ? `<details><summary class="mute">${T("正常範圍的 {n} 組", { n: ok.length })}</summary><ul>${ok.map(row).join("")}</ul></details>` : ""}`;
}
function delObs(P, i) {
  const o = (P.o || [])[i]; if (!o) return;
  if (P.s && P.s[o.v] && Math.abs(P.s[o.v] - o.ms) < 5000) delete P.s[o.v];   // Also clears the matching start timer
  P.o.splice(i, 1);
}
const nS = RADIO.nS;   // for matching: full-width to half-width, lower case, strip spaces and punctuation
const NON_SONG = RADIO.NON_SONG;   // segment names that are not songs; a track can also be marked "kind": "other" in data.json
let songFilter = "all", showOther = false, songQ = "", selVid = null, browseOpen = false;   // selVid: a video picked from the search results
// Song index: a name that contains a known song name (e.g. "秒針を噛む-Byoushinwo Kamu") is grouped under that song; the rest keep their original name
function songIndex() { return RADIO.songIndex(D, { seedKnown: true }); }
// "Find a song" tab: the input is created only once (only the results below are updated afterwards), otherwise IME composition and the cursor position get interrupted
function renderSongs() {
  if (PAUSE) { $("songs").innerHTML = ""; return; }
  if (!$("q")) {
    $("songs").innerHTML = '<input id="q" style="width:100%" autocomplete="off"><div id="songres"></div>';
    let comp = false;
    $("q").addEventListener("compositionstart", () => { comp = true; });
    // typing (from the first character) shows matching songs and videos; a changed query drops the current pick
    const toTop = () => { if (innerWidth < 760 && $("q").getBoundingClientRect().top > 100) $("songs").scrollIntoView({ block: "start" }); };   // phones: keep the box at the top so the results show above the keyboard
    const typed = v => { songQ = v; selSong = null; selVid = null; updateSongs(); toTop(); };
    $("q").addEventListener("focus", toTop);
    $("q").addEventListener("compositionend", e => { comp = false; typed(e.target.value); });
    $("q").addEventListener("input", e => { if (comp || e.isComposing) return; typed(e.target.value); });

    $("songs").addEventListener("click", e => {
      const b = e.target.closest("[data-s]"), v = e.target.closest("[data-v]"), c = e.target.closest("[data-clear]");
      if (c) { selSong = null; selVid = null; updateSongs(); $("q").focus({ preventScroll: true }); return; }
      if (!b && !v) return;
      if (b) { selVid = null; selSong = selSong === b.dataset.s ? null : b.dataset.s; }   // the same song again = cancel
      else { selSong = null; selVid = selVid === +v.dataset.v ? null : +v.dataset.v; }
      updateSongs();
      if (selSong || selVid) $("songres").scrollIntoView({ block: "start" });   // the result is right there, not under the lists
    });
    $("songs").addEventListener("change", e => { if (e.target.id === "category") { songFilter = e.target.value; updateSongs(); } else if (e.target.id === "so") { showOther = e.target.checked; updateSongs(); } else if (e.target.id === "airh") { localStorage.setItem("ztmy_air_h", e.target.value); updateSongs(); $("airh")?.focus(); } });
  }
  updateSongs();
}
// Occurrences of the selected song, ordered by when they play next and split around "now":
// the one playing right now, the rest of the current loop (soonest first), then the next loop.
function occHtml(occ) {
  // (v65) each row leads with the answer: how long until it and the clock time; (v66) to the second, and the loop position for everyone
  const li = (o, nx, nowTag) => { const off = o.v.off + (o.t.start ?? 0), unk = o.t.start == null && o.v.tracks.length > 1;
    const when = !ready() ? "" : nowTag ? `<div class="when"><b>${T("▶ 現在播放中")}</b></div>`
      : `<div class="when"><b data-air-at="${nx}">${esc(songCountdown(nx))}</b> <span class="num">· ${fmt(nx)}</span>${unk ? ` <span class="unk">${T("（影片開頭起算，曲目起點未知）")}</span>` : ""}</div>`;
    return `<li ${nowTag ? 'class="nowitem"' : ""}>${StationUI.thumb(o.v)}${when}<div>${EDIT ? `<b>#${o.v.id}</b> ` : ""}${esc(o.v.title)}${onlyTag(o.v)}${ytLink(o.v)}</div><div class="mute">${o.v.group ? esc(T(o.v.group)) + "｜" : ""}${esc(segName(o.t))}</div>`
      + (ready() ? `<div class="num mute">${T("輪內位置 {p}", { p: hms(off) })}</div>` : "") + "</li>"; };
  if (!ready()) return "<ul>" + occ.map(o => li(o, 0, false)).join("") + "</ul>";
  const cur = locate(qms), loopEnd = nextAt(qms, 0);
  const items = occ.map(o => ({ o, nx: nextAt(qms, o.v.off + (o.t.start ?? 0)), now: o.k == null ? cur?.v.id === o.v.id : RADIO.playingOccurrence(cur, o) })).sort((a, b) => a.nx - b.nx);
  const nowItems = items.filter(x => x.now), rest = items.filter(x => !x.now);
  const thisLoop = rest.filter(x => x.nx < loopEnd), nextLoop = rest.filter(x => x.nx >= loopEnd);
  const sep = t => `<li class="sep">${t}</li>`;
  const note = `<li class="loopnote mute">ⓘ ${esc(T("電台是同一份清單反覆播放，一輪 {L}；「輪內位置」是這首在一輪裡的位置。", { L: hms(TOTAL) }))}</li>`;   // (v72, design review F9)
  return "<ul>" + note + (nowItems.length ? nowItems.map(x => li(x.o, x.nx, true)).join("") : "")
    + (thisLoop.length ? sep(`<span data-air-at="${loopEnd}" data-loop-end>${esc(songCountdown(loopEnd, true))}</span>`) + thisLoop.map(x => li(x.o, x.nx, false)).join("") : "")
    + (nextLoop.length ? sep(T("下一輪（{t} 起）", { t: fmt(loopEnd) })) + nextLoop.map(x => li(x.o, x.nx, false)).join("") : "") + "</ul>"
    + airingsHtml(items);
}
// (v76) Every airing in the chosen window, all versions merged by time.
const AIR_HOURS = [24, 48, 72, 168];
function songCountdown(at, loopEnd = false) {
  const left = hms(Math.max(0, Math.round((at - qms) / 1000)));
  return loopEnd ? T("本輪接下來（本輪還剩 {d}）", { d: left }) : T("{t} 後", { t: left });
}
const getAirHours = () => { const h = parseInt(localStorage.getItem("ztmy_air_h")); return AIR_HOURS.includes(h) ? h : 48; };
function airingTimes(items, from, hours, loopMs) {
  const end = from + hours * 3600000, rows = [];
  for (const x of items) {
    let first = x.nx;
    if (x.now) {
      // nextAt returns the next loop while playing, except at the exact start millisecond.
      const start = x.nx > from ? x.nx - loopMs : x.nx;
      rows.push({ o: x.o, ms: start, now: true });
      first = start + loopMs;
    }
    for (let ms = first; ms < end; ms += loopMs) rows.push({ o: x.o, ms, now: false });
  }
  return rows.sort((a, b) => a.ms - b.ms);
}
// The first airing still outside the window; the list is rebuilt once it comes in.
function airingNext(items, from, hours, loopMs) {
  const end = from + hours * 3600000;
  let next = Infinity;
  for (const x of items) {
    const first = x.now ? (x.nx > from ? x.nx - loopMs : x.nx) + loopMs : x.nx;
    next = Math.min(next, first >= end ? first : first + Math.ceil((end - first) / loopMs) * loopMs);
  }
  return next;
}
function airingsHtml(items) {
  const hours = getAirHours(), rows = airingTimes(items, qms, hours, TOTAL * 1000);
  const next = airingNext(items, qms, hours, TOTAL * 1000);
  const many = new Set(items.map(x => x.o.v.id + "|" + x.o.k)).size > 1;
  const label = h => h < 72 ? T("{n} 小時", { n: h }) : T("{n} 天", { n: h / 24 });
  const pick = `<label class="airpick">${esc(T("顯示未來"))} <select id="airh">${AIR_HOURS.map(h => `<option value="${h}"${h === hours ? " selected" : ""}>${esc(label(h))}</option>`).join("")}</select></label>`;
  let n = 0;
  const row = r => {
    const unk = r.o.t.start == null && r.o.v.tracks.length > 1;
    const ed = many ? StationUI.edition(r.o.v.title) : "";
    const which = many ? `<div class="mute airwhich">${ed ? esc(ed) + " · " : ""}${esc(r.o.v.title)}</div>` : "";
    const when = r.now ? `<b>${esc(T("▶ 正在播放（{t} 開始）", { t: tfmt(r.ms) }))}</b>`
      : `<span class="airn">${++n}</span> <span class="num">${fmt(r.ms)}</span> <span class="mute" data-air-at="${r.ms}">${esc(songCountdown(r.ms))}</span>${unk ? ` <span class="unk">${esc(T("（影片開頭起算，曲目起點未知）"))}</span>` : ""}`;
    return `<li${r.now ? ' class="nowitem"' : ""}>${when}${which}</li>`;
  };
  return `<section class="airings" data-next="${next}" aria-label="${esc(T("接下來的播放時間"))}"><div class="airhead"><h4>${esc(T("接下來的播放時間"))}</h4>${pick}</div>`
    + `<ol>${rows.map(row).join("")}</ol><p class="mute airnote">${esc(T("電台改了播放清單的話，越後面的時間越可能不準。"))}</p></section>`;
}
// Match the thumbnail to the occurrence whose time is shown.
function songPreview(occ, current, at) {
  if (!current) return { video: occ[0]?.v };
  let best = { video: occ[0]?.v };
  for (const o of occ) {
    if (o.t.start == null && o.v.tracks.length > 1) continue;
    if (RADIO.playingOccurrence(current, o)) return { video: o.v, playing: true };
    const ms = nextAt(at, o.v.off + (o.t.start ?? 0));
    if (best.ms == null || ms < best.ms) best = { video: o.v, ms };
  }
  return best;
}
let songBoardKey = "";
function songKey(current) {
  return current ? [current.i, current.k, Math.round(qms - current.within * 1000), ANCH.ms].join("|") : "";
}
function tickSongs() {
  if (PAUSE || !ready()) return;
  const key = songKey(locate(qms));
  const air = (selSong || selVid) && $("songres").querySelector(".airings");
  const grown = air && qms + getAirHours() * 3600000 >= +air.dataset.next;
  if (songBoardKey === key && !grown) {
    if (selSong || selVid) {
      for (const node of document.querySelectorAll("#songres [data-air-at]")) {
        const text = songCountdown(+node.dataset.airAt, node.hasAttribute("data-loop-end"));
        if (node.textContent !== text) node.textContent = text;
      }
    }
    return;
  }
  // (v76) picked results now list airings, so refresh them when the track changes
  const a = document.activeElement, focused = (selSong || selVid) && $("songres").contains(a) ? (a.id === "airh" ? "#airh" : a.matches("[data-clear]") ? "[data-clear]" : "") : "";
  updateSongs();
  if (focused) $("songres").querySelector(focused)?.focus({ preventScroll: true });
}
function updateSongs() {
  // (v77) "/" jumps here; the hint shows only where there is a mouse and keyboard.
  $("q").placeholder = T("搜尋曲名／影片名") + (matchMedia("(hover: hover) and (pointer: fine)").matches ? " (/)" : "");
  $("q").setAttribute("aria-keyshortcuts", "/");
  const current = ready() ? locate(qms) : null;
  songBoardKey = songKey(current);
  const idx = songIndex(), known = new Set(D.known_songs), qn = nS(songQ);
  const all = [...idx.entries()].map(([n, occ]) => ({ n, occ, lab: n, known: known.has(n), radio: occ.length > 0, other: NON_SONG.test(nS(n)) || occ.some(o => o.t.kind === "other" || NON_SONG.test(nS(o.t.name))) }))
    .filter(r => showOther || !r.other);
  all.forEach(r => { if (r.other) r.lab = segLabel(r.n); });   // shown (and also searchable) in the page language
  const unk = D.videos.reduce((a, v) => a + v.tracks.filter(t => !t.name).length, 0);
  const note = `<p class="mute">${(unk ? T("虛線＝電台沒播的歌。電台另有 {n} 個曲名未知的曲目，無法搜尋。　◆／電台限定＝只有電台播放、頻道沒有公開的影片。搜尋會比對曲名與影片標題。", { n: unk }) : T("虛線＝電台沒播的歌。　◆／電台限定＝只有電台播放、頻道沒有公開的影片。搜尋會比對曲名與影片標題。"))}</p>`;
  const clear = name => `<div class="picked"><h3>${name}</h3><button data-clear="1" aria-label="${esc(T("清除"))}">✕ ${esc(T("清除"))}</button></div>`;
  // a song or a video was picked: only its times
  if (selSong) {
    const occ = idx.get(selSong) || [];
    const sr = all.find(r => r.n === selSong);
    $("songres").innerHTML = clear(esc(sr ? sr.lab : selSong) + trName(selSong)) + (EDIT ? `<div class="mute">${T("已知曲目清單：{x}　電台：{y}", { x: known.has(selSong) ? T("有") : T("沒有"), y: occ.length ? T("播 {n} 個出處", { n: occ.length }) : T("沒有") })}</div>` : occ.length > 1 ? `<div class="mute">${T("電台裡有 {n} 個版本", { n: occ.length })}</div>` : "")
      + coverInfo(selSong) + (occ.length ? occHtml(occ) : `<p class="mute">${T("電台目前沒有收錄這首。")}</p>${officialLink(...(SONG_VIDEOS[selSong] || []))}`);
    return;
  }
  if (selVid) {
    const v = D.videos.find(x => x.id === selVid);
    $("songres").innerHTML = clear(`#${v.id} ${esc(v.title)}`) + showInfo(v) + occHtml([{ v, t: v.tracks.length === 1 ? v.tracks[0] : { name: T("影片開頭"), start: 0 } }])
      + (v.tracks.length > 1 ? `<ul class="sub">${v.tracks.map(t => `<li class="${!RADIO.isSong(t) ? "mute" : ""}">${t.start != null ? `<span class="num mute">${hms(t.start)}</span> ` : `<span class="unk">${T("起點未知")}</span> `}${nm(t)}${coverInfo(t.song || t.name)}</li>`).join("")}</ul>` : v.tracks.map(t => coverInfo(t.song || t.name)).join(""));
    return;
  }
  const songRow = r => {
    const { video, ms, playing } = songPreview(r.occ, current, qms);
    const time = playing ? T("▶ 現在播放中") : ms != null ? T("下次：{t}", {t: fmt(ms)}) : r.radio ? T("起點未知") : T("電台沒播");
    const count = r.occ.length > 1 ? ` <small class="mute">×${r.occ.length}</small>` : "";
    return `<li><button class="row${r.radio ? "" : " unlisted"}" data-s="${esc(r.n)}">${StationUI.thumb(video || {id:0})}<span><b>${r.radio && r.occ.every(o => isOnly(o.v)) ? "◆ " : ""}${esc(r.lab)}</b>${r.other ? "" : trName(r.n)}${count}<small class="song-time${playing ? " active" : ""}">${esc(time)}</small></span></button></li>`;
  };
  // something typed: matching songs and videos, one per row
  if (qn) {
    // A single-song video's English title can identify every version of the song.
    const songs = all.filter(r => nS(r.n).includes(qn) || nS(r.lab).includes(qn) || nS(ZTMYSongNames.english(r.n)).includes(qn) || nS(ZTMYSongNames.songName(r.n, LANG)).includes(qn) ||
      r.occ.some(({v}) => v.tracks.length === 1 && nS(v.title.match(/ZUTOMAYO\s*[-–]\s*([^）)]+)/i)?.[1] || "").includes(qn)))
      .sort((a, b) => b.occ.length - a.occ.length);
    const vids = D.videos.filter(v => nS(v.title).includes(qn));
    const vidRow = v => `<li><button class="row" data-v="${v.id}">${StationUI.thumb(v)}<span><b>#${v.id} ${esc(v.title)}</b>${onlyTag(v)}${ready() ? `<br><span class="mute">${T("下次：{t}", { t: fmt(nextAt(qms, v.off)) })}</span>` : ""}</span></button></li>`;
    $("songres").innerHTML = (songs.length || vids.length)
      ? (songs.length ? `<h4>${esc(T("曲目"))} <span class="mute">${songs.length}</span></h4><ul class="rows">${songs.map(songRow).join("")}</ul>` : "")
        + (vids.length ? `<h4>${esc(T("影片"))} <span class="mute">${vids.length}</span></h4><ul class="rows">${vids.map(vidRow).join("")}</ul>` : "")
      : `<p class="mute">${T("沒有符合的曲目或影片")}</p>`;
    return;
  }
  // Keep the full catalog available without typing a query.
  const cats = { all: [T("全部"), () => true], both: [T("電台有播"), r => r.known && r.radio], radio: [T("電台有播的翻唱等"), r => r.radio && !r.known], known: [T("電台沒播的歌"), r => r.known && !r.radio] };
  const rows = all.filter(cats[songFilter][1]);
  $("songres").innerHTML = `<details id="browse" ${browseOpen ? "open" : ""}><summary>${T("瀏覽全部曲名（{n}）", { n: all.length })}</summary>
  <div class="song-filters"><select id="category" aria-label="${esc(T("曲目"))}">${Object.entries(cats).map(([k, [lab, f]]) => `<option value="${k}" ${k === songFilter ? "selected" : ""}>${esc(lab)} (${all.filter(f).length})</option>`).join("")}</select>
  <label class="mute"><input type="checkbox" id="so" ${showOther ? "checked" : ""}> ${T("含非曲目（MC、旁白、講座影片）")}</label></div>
  ${note}${rows.length ? `<ul class="rows">${rows.map(songRow).join("")}</ul>` : `<p class="mute">${T("沒有符合的曲目")}</p>`}</details>`;
  $("browse").ontoggle = e => { browseOpen = e.target.open; };
}
// "Calibrate" tab: reset the reference point (which video started at what time)
function renderCal() {
  if (PAUSE) { $("cal").innerHTML = ""; return; }
  $("cal").innerHTML = `<p>${T("在電台剛切到某支影片的那一秒，選影片並填入當下時間（目前時區：{z}）。", { z: esc(tz) })}</p>
  <div class="bar"><select id="cv">${D.videos.map(v => `<option value="${v.id}" ${v.id === ANCHOR0.video_id ? "selected" : ""}>${onlyMark(v)}#${v.id} ${esc(v.title)}</option>`).join("")}</select>
  ${dtHtml("ct")}<button id="cn">${T("現在")}</button><button id="cs">${T("儲存")}</button><button id="cr">${T("還原預設")}</button></div>
  <p class="mute">${T("目前基準：「{n}」開始於 {t}。校準只存在這個瀏覽器；要讓所有人生效，請改 data.json 的 anchor。", { n: esc((D.videos.find(v => v.id === ANCHOR0.video_id) || {}).title || ""), t: fmt(Date.parse(ANCHOR0.start)) })}</p>`;
  dtUi("ct"); dtSet("ct", toInput(Date.parse(ANCHOR0.start), tz), true);
  $("cn").onclick = () => dtSet("ct", toInput(now(), tz), true);
  $("cs").onclick = () => { const v = dtGet("ct"); if (!v) return alert(T("請先選時間")); localStorage.setItem("ztmy_anchor", JSON.stringify({ video_id: +$("cv").value, start: new Date(parseInTZ(v, tz)).toISOString() })); init(); };
  $("cr").onclick = () => { if (!confirm(T("要清除你記錄的對時基準點、改回預設嗎？（無法復原）"))) return; localStorage.removeItem("ztmy_anchor"); init(); };   // (v72, design review F17)
}
function recordAt(ms, idArg, kArg) {   // Records "a video (or a track) started at ms"; the quick-record button passes idArg directly
  const id = idArg != null ? String(idArg) : $("ov").value; if (!id) return alert(T("請先選影片"));
  const k = kArg != null ? kArg : +($("otk").value || -1), vv = D.videos.find(x => String(x.id) === id), P = getP();
  if (k < 0) {
    P.o = P.o || []; if (!P.o.some(o => o.v === +id && Math.abs(o.ms - ms) < 5000)) P.o.push({ v: +id, ms });
    (P.s = P.s || {})[id] = ms;
    fixMsg = T("✔ 已記錄：「{n}」在 {t} 開始", { n: vv.title.slice(0, 30), t: fmt(ms) });
  } else {
    // A track record fixes only this track's start inside its video (P.t). It never adds a sync point (P.y): a sync point
    // re-anchors the whole schedule, so pressing it on a track whose start was slightly off moved every other video too.
    const sw = P.s && P.s[id]; let w = null;
    if (sw && (ms - sw) / 1000 >= 0 && (ms - sw) / 1000 <= vv.duration + 30) w = (ms - sw) / 1000;   // the video's start was just recorded
    else { const L = locate(ms); if (String(L.v.id) === id) w = L.within; }   // otherwise: where the schedule says the video is now
    if (w == null) return alert(T("這首要從影片開頭起算：請先在這支影片剛開始時，選「整支影片剛開始」並按記錄，再回來記這首。"));
    const old = vv.tracks[k].start;
    (P.t = P.t || {})[id + "." + k] = Math.round(w);
    fixMsg = old != null ? T("✔ 已修正：「{n}」起點 {a} → {b}（只改這一首）", { n: segName(vv.tracks[k]), a: hms(old), b: hms(w) }) : T("✔ 已記錄：「{n}」起點 {t}", { n: segName(vv.tracks[k]), t: hms(w) });
  }
  toast(fixMsg); resetNudge(); setP(P); init();
}
// Records stored by video id follow a renumbered data.json: ztmy_patch (track starts P.t "id.k", track lists P.tr, lengths
// P.d, sync points P.y), every undo step, the calibration anchor and the quiet points. Records of videos that left the list
// are dropped; the patch as it was is kept under ztmy_patch_before_<date>. Done once per renumbering (ztmy_ids).
function migrateIds(raw) {
  const tag = raw && raw.renumbered; if (!tag) return;
  let from; try { from = localStorage.getItem("ztmy_ids"); } catch (e) { return; }
  if (from === tag) return;
  // The permanent numbers ("key") of the list this browser was last here with, in its order: "numbers" in data.json has them
  // for every list since 2026-12-25b, the two before are written here. old_id is the number in the list just before this one,
  // so it is used only while there are no "numbers". Records of a list nobody knows are dropped, not put on other videos.
  const upTo = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), known = { "2026-12-02": upTo(1, 65), "2026-12-25": [1, 2, 66, ...upTo(3, 65)], ...raw.numbers };
  const L = Object.hasOwn(known, from) && raw.videos.every(v => v.key) ? known[from] : null, prev = v => L ? L.indexOf(v.key) + 1 || null : raw.numbers ? null : v.old_id;
  const m = new Map(raw.videos.filter(v => prev(v) != null).map(v => [String(prev(v)), v.id])), to = id => m.get(String(id));
  const byId = o => { const r = {}; for (const [id, x] of Object.entries(o || {})) { const n = to(id); if (n != null) r[n] = x; } return r; };
  const patch = p => { if (!p || typeof p !== "object") return p; const q = { ...p };
    if (p.t) { q.t = {}; for (const [key, sec] of Object.entries(p.t)) { const [id, k] = key.split("."), n = to(id); if (n != null) q.t[n + "." + k] = sec; } }
    if (p.tr) q.tr = byId(p.tr); if (p.d) q.d = byId(p.d);
    if (Array.isArray(p.y)) q.y = p.y.filter(y => to(y.v) != null).map(y => ({ ...y, v: to(y.v) }));
    return q; };
  try {
    const before = localStorage.getItem("ztmy_patch");
    if (before) { localStorage.setItem("ztmy_patch_before_" + tag, before); localStorage.setItem("ztmy_patch", JSON.stringify(patch(JSON.parse(before)))); }
    const undo = JSON.parse(localStorage.getItem("ztmy_undo") || "[]");
    if (undo.length) localStorage.setItem("ztmy_undo", JSON.stringify(undo.map(x => { try { return JSON.stringify(patch(JSON.parse(x))); } catch (e) { return x; } })));
    const a = JSON.parse(localStorage.getItem("ztmy_anchor") || "null");
    if (a && a.video_id != null) { const n = to(a.video_id); if (n != null) localStorage.setItem("ztmy_anchor", JSON.stringify({ ...a, video_id: n })); else localStorage.removeItem("ztmy_anchor"); }
    const quiet = JSON.parse(localStorage.getItem("ztmy_quiet") || "null"); if (quiet) localStorage.setItem("ztmy_quiet", JSON.stringify(byId(quiet)));
    localStorage.setItem("ztmy_ids", tag);
  } catch (e) { console.warn("id migration", e); }
}
const getP = () => { try { return JSON.parse(localStorage.getItem("ztmy_patch")) || {}; } catch (e) { return {}; } };
const getH = () => { try { return JSON.parse(localStorage.getItem("ztmy_undo")) || []; } catch (e) { return []; } };
const setP = p => {
  const prev = localStorage.getItem("ztmy_patch") || "{}", next = JSON.stringify(p);
  if (prev !== next) localStorage.setItem("ztmy_undo", JSON.stringify([...getH(), prev].slice(-30)));
  localStorage.setItem("ztmy_patch", next);
};
// Undo the last step (up to 30 steps)
function undo() {
  const h = getH(); if (!h.length) return alert(T("沒有可復原的動作"));
  localStorage.setItem("ztmy_patch", h.pop()); localStorage.setItem("ztmy_undo", JSON.stringify(h)); fixMsg = T("↩ 已復原上一步"); init();
}
// Record "gaps": spans far from the nearest record accumulate error, so a record near the middle is suggested
function coverageGaps() {
  // A span only counts as a gap if it contains videos with uncertain durations (radio-only or still estimated);
  // spans made only of public videos (YouTube durations are reliable) have a fixed length, accumulate no error, and are not listed.
  if (!ready()) return [];
  const P = getP(), ix = id => D.videos.findIndex(v => v.id === id), N = D.videos.length;
  const pts = [...new Set([ix(ANCHOR0.video_id), ...(P.o || []).map(o => ix(o.v))])].filter(i => i >= 0).sort((a, b) => D.videos[a].off - D.videos[b].off), out = [];
  pts.forEach((i, k) => {
    const j = pts[(k + 1) % pts.length], g = mod(D.videos[j].off - D.videos[i].off, TOTAL) || TOTAL;
    if (g <= 1800) return;
    const unc = [];   // Videos with uncertain durations inside the span (excluding the start and the end)
    for (let x = (i + 1) % N; x !== j; x = (x + 1) % N) { const v = D.videos[x]; if (isOnly(v) || v.est) unc.push(v); }
    if (!unc.length) return;
    const mid = unc.reduce((best, v) => { const e = Math.abs(mod(v.off - D.videos[i].off, TOTAL) - g / 2); return e < best.e ? { v, e } : best; }, { v: unc[0], e: 1e12 }).v;
    out.push({ a: D.videos[i], b: D.videos[j], len: g, mid, n: unc.length });
  });
  return out.sort((x, y) => y.len - x.len).slice(0, 5);
}
// Estimates the loop length from records spanning several loops: for each record, (actual time − the video's position in the loop) = start + loop number × loop length; fit a straight line
function estimateLoop() {
  const P = getP(), a0 = D.videos.find(v => v.id === ANCHOR0.video_id), A0 = Date.parse(ANCHOR0.start);
  const pts = [{ t: A0, off: a0.off }, ...(P.o || []).filter(o => D.videos.some(v => v.id === o.v)).map(o => ({ t: o.ms, off: D.videos.find(v => v.id === o.v).off }))];
  pts.forEach(p => { p.y = (p.t - A0) / 1000 - (p.off - a0.off); p.k = Math.round(p.y / TOTAL); });
  const ks = new Set(pts.map(p => p.k)); if (pts.length < 3 || ks.size < 2) return null;
  const n = pts.length, mk = pts.reduce((a, p) => a + p.k, 0) / n, my = pts.reduce((a, p) => a + p.y, 0) / n;
  const sxx = pts.reduce((a, p) => a + (p.k - mk) ** 2, 0), L = pts.reduce((a, p) => a + (p.k - mk) * (p.y - my), 0) / sxx;
  const sd = Math.sqrt(pts.reduce((a, p) => a + (p.y - my - L * (p.k - mk)) ** 2, 0) / Math.max(1, n - 2));
  return { L, se: sd / Math.sqrt(sxx), n, loops: Math.max(...ks) - Math.min(...ks) + 1 };
}
function todoCard(td) {
  const gaps = coverageGaps(), lp = estimateLoop(), item = v => `#${v.id} ${esc(v.title)}${onlyTag(v)} <span class="num mute">${T("預計 {t}", { t: fmt(nextAt(now(), v.off)) })}</span>`;
  const bad = lp && Math.abs(lp.L - TOTAL) > Math.max(2, 2 * lp.se);
  return `<div class="now" style="margin:10px 0"><b>${T("待辦：建議再記錄的地方")}</b>
  ${td.length ? `<div class="mute" style="margin-top:6px">${T("① 這些影片的時長還缺，請記錄它們的「開始」（{n}）：", { n: td.length })}</div><ul>${td.map(id => `<li>${item(D.videos.find(x => x.id === id))}</li>`).join("")}</ul>` : ""}
  ${gaps.length ? `<div class="mute" style="margin-top:6px">${T("② 這些區段中間夾著時長不確定的影片（電台限定／估計值），又離最近一筆記錄很遠，誤差可能累積，建議在那附近記一筆：")}</div><ul>${gaps.map(g => `<li>${T("#{a} → #{b} 之間約 {m} 分鐘沒有記錄，其中 {n} 支時長不確定 → 記 {item}", { a: g.a.id, b: g.b.id, m: Math.round(g.len / 60), n: g.n, item: item(g.mid) })}</li>`).join("")}</ul>` : ""}
  <div class="mute" style="margin-top:6px">${T("③ 一輪總長驗證：")}${lp ? `${T("依你的記錄（{n} 筆、跨 {loops} 輪）推估約 {L}（± {se} 秒），目前使用 {cur}。", { n: lp.n, loops: lp.loops, L: `<b>${hms(lp.L)}</b>`, se: lp.se.toFixed(1), cur: hms(TOTAL) })}${bad ? `<b class="unk">${T("差 {d} 秒，建議更新。", { d: (lp.L > TOTAL ? "+" : "−") + Math.abs(lp.L - TOTAL).toFixed(1) })}</b> <button data-a="setloop" data-v="${Math.round(lp.L)}">${T("套用 {l} 並重新校正", { l: hms(Math.round(lp.L)) })}</button>` : T("差異在誤差範圍內，不需要改。")}` : T("記錄還不夠（需要跨 2 輪以上、至少 3 筆）。同一支影片隔幾輪再記一次最有幫助。")}</div></div>`;
}
function todoObs() {   // Which video "starts" still need recording so videos with missing durations can be derived: the video itself + the next one
  const P = getP(), seen = new Set([ANCHOR0.video_id, ...(P.o || []).map(o => o.v)]), need = new Set();
  D.videos.forEach((v, i) => { if (v.est) { need.add(v.id); need.add(D.videos[(i + 1) % D.videos.length].id); } });
  return [...need].filter(id => !seen.has(id));
}
// "Edit data" tab: quick record, to-do, fill durations, fill track starts, backup / restore
// Small notice at the bottom of the screen (with an undo button) so you know a record was saved without scrolling to the top
let toastTimer;
function toast(msg) {
  let t = $("toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); t.onclick = e => { if (e.target.dataset && e.target.dataset.a === "u") { undo(); t.hidden = true; } }; }
  t.innerHTML = `${esc(msg)} <button data-a="u">${T("↩ 復原")}</button>`; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
}
// "This one just ended" = "the next one just started": records the next video's start time; for radio-only videos whose "start" was pressed, the timer also gives their duration
function endVideo(id) {
  const P = getP(), ms = now(), i = D.videos.findIndex(v => v.id === id), v = D.videos[i], nx = D.videos[(i + 1) % D.videos.length];
  P.o = P.o || []; if (!P.o.some(o => o.v === nx.id && Math.abs(o.ms - ms) < 5000)) P.o.push({ v: nx.id, ms });
  let msg = T("✔ 已記錄：#{id} 在 {t} 結束（#{nx} 開始）", { id, t: tfmt(ms), nx: nx.id });
  const sw = P.s && P.s[id];
  if (sw && isOnly(v) && ms - sw > 5000) { (P.d = P.d || {})[id] = Math.round((ms - sw) / 1000); msg += T("；時長 {d}", { d: hms((ms - sw) / 1000) }); }
  if (P.s) delete P.s[id];
  (P.s = P.s || {})[nx.id] = ms;   // Start the timer for the next video at the same time
  fixMsg = msg; toast(msg); resetNudge(); setP(P); init();
}
// "Edit data" tab: jump to the track playing now (if not found, uncheck "only show missing data" and look again)
function jumpToPlaying() {
  const find = () => document.querySelector("#fix .tr.playing") || document.querySelector("#fix .vb.playing");
  let el = find();
  if (!el && $("only") && $("only").checked) { $("only").checked = false; renderFix(); el = find(); }
  if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); else alert(T("找不到正在播放的影片。"));
}
// Uses all "video start" records to recalibrate radio-only video durations (YouTube durations of public videos are treated as correct)
function refit() {
  const P = getP(), vs = D.videos.map(v => ({ id: v.id, duration: isOnly(v) ? null : v.duration }));
  const r = solveObs(vs, ANCHOR0, P.o || [], D.loopUsed, D.loopUsed);
  if (!r) return alert(T("沒有電台限定影片可校正。"));
  const ch = Object.entries(r.sol).map(([id, x]) => ({ id: +id, x, old: D.videos.find(v => v.id === +id).duration })).filter(c => c.x > 0 && c.x < 43200 && Math.abs(c.x - c.old) >= 1 && isOnly(D.videos.find(v => v.id === c.id)));   // Safeguard: never adjust public videos (YouTube durations)
  if (!ch.length) return alert(T("目前的記錄還不足以校正，或已經很一致。"));
  const big = ch.filter(c => Math.abs(c.x - c.old) > 180);
  if (!confirm(T("將調整 {n} 支電台限定影片的時長（公開影片的 YouTube 時長不會動）：", { n: ch.length }) + "\n" + ch.map(c => `#${c.id} ◆${(D.videos.find(v => v.id === c.id).title || "").slice(0, 16)}: ${hms(c.old)} → ${hms(c.x)} (${c.x >= c.old ? "+" : "−"}${Math.round(Math.abs(c.x - c.old))} ${T("秒")})`).join("\n") + (big.length ? "\n\n" + T("⚠ 有調整超過 3 分鐘，可能是某筆記錄記錯了，建議先確認。") : "") + "\n\n" + T("之後可按「↩ 復原」。"))) return;
  const P2 = getP(); P2.d = P2.d || {}; ch.forEach(c => { P2.d[c.id] = Math.round(c.x); });
  fixMsg = T("✔ 已校正 {n} 支電台限定影片的時長", { n: ch.length }); toast(fixMsg); setP(P2); init();
}
// "Edit data" tab: highlight the video and track playing now (updated every second)
function markPlayingFix() {
  document.querySelectorAll("#fix .playing").forEach(e => e.classList.remove("playing"));
  document.querySelectorAll("#fix .nowtag").forEach(e => e.remove());
  if (!ready()) return;
  const L = locate(qms), ji = $("jumpinfo");
  if (ji) ji.textContent = T("現在：#{id} {title}", { id: L.v.id, title: L.v.title.slice(0, 18) }) + (L.k >= 0 && L.track && L.v.tracks.length > 1 ? T("／第 {k} 首 {n}", { k: trNo(L.v, L.k), n: (L.track.name || T("（未知）")) + RADIO.partLabel(L.track, LANG) }) : "");
  const b = document.querySelector(`#fix .vb[data-vid="${L.v.id}"]`); if (!b) return;
  b.classList.add("playing");
  const t = L.k >= 0 && b.querySelector(`.tr[data-vk="${L.v.id}.${L.k}"]`); if (t) t.classList.add("playing");
  const h = b.querySelector("b"); if (h) h.insertAdjacentHTML("afterend", ` <span class="nowtag">${T("▶ 正在播放")}${L.k >= 0 && L.track && L.v.tracks.length > 1 ? T("：第 {k} 首 {n}", { k: trNo(L.v, L.k), n: esc((L.track.name || T("（未知）")) + RADIO.partLabel(L.track, LANG)) }) : ""}</span>`);
}
// The block for one video in "Edit data": every video has the same features (start / end record, optional duration, track highlight)
function fixBlock(v, P) {
  const multi = v.tracks.length > 1, bt = (a, k, label, title) => `<button data-a="${a}" data-v="${v.id}" data-k="${k}"${title ? ` title="${title}"` : ""}>${label}</button>`;
  const rows = v.tracks.map((t, k) => multi
    ? `<div class="row tr" data-vk="${v.id}.${k}"><span style="min-width:12em">${nmRaw(t)}${partTag(t)}${t.kind === "other" ? ` <span class="mute">${T("（片段）")}</span>` : ""}</span><input type="text" data-v="${v.id}" data-k="${k}" value="${t.start != null ? hms(t.start) : ""}" placeholder="${T("起點")}">${bt("t", k, T("這首剛開始（記錄）"))}${bt("mu", k, "↑")}${bt("md", k, "↓")}${bt("ti", k, T("＋前"), T("在這首之前新增一段（例如開場、外送 Pizza）"))}${bt("tn", k, "✎", T("改名"))}${bt("tx", k, "✕", T("刪除"))}</div>`
    : `<div class="row tr" data-vk="${v.id}.${k}"><span style="min-width:12em">${nm(t)}</span>${bt("tn", k, "✎", T("改名"))}</div>`).join("");
  return `<div class="now vb" data-vid="${v.id}" style="margin:10px 0"><b>#${v.id} ${esc(v.title)}</b>${onlyTag(v)}${v.est ? ` <span class="unk">${T("（時長未知）")}</span>` : ""}
  <div class="row">${T("時長 ")}<input type="text" data-v="${v.id}" data-f="d" value="${v.est ? "" : hms(v.duration)}" placeholder="${T("留白＝未知")}">${v.solved ? `<span class="mute">${T("（由紀錄推算）")}</span>` : v.manual ? `<span class="mute">${T("（手動）")}</span>` : ""}
    ${bt("s", 0, T("▶ 這支剛開始"))}${bt("e", 0, T("■ 這支剛結束"))}${multi ? `${bt("ms", 0, T("曲目依起點時間排序"))}${bt("ta", 0, T("＋新增片段（最後）"))}${bt("sh", 0, T("整支平移…"), T("所有片段起點（第一段除外）一起加減同樣的秒數"))}` : ""}
    ${P.s && P.s[v.id] ? `<span class="mute">${T("已於 {t} 開始計時", { t: fmt(P.s[v.id]) })}</span>` : ""}</div>${rows}${quietRow(v)}</div>`;
}
// Quiet points the local observer page heard inside this video (candidate segment boundaries). Only present when the
// site runs on the same origin as the observer (http://localhost:8000): browser storage is per site.
function quietRow(v) {
  let q = null; try { q = (JSON.parse(localStorage.getItem("ztmy_quiet")) || {})[v.id]; } catch (e) {}
  if (!q || !q.length || !(v.duration >= 600 || v.tracks.length > 1)) return "";
  return `<div class="row mute">${T("觀測頁聽到的安靜點（片段邊界候選）：")}${q.map(x => `<span class="num" title="${T("最長 {l} 秒，出現 {n} 圈", { l: x[1], n: x[2] })}">${x[2] > 1 ? "<b>" + hms(x[0]) + "</b>" : hms(x[0])}</span>`).join("　")}</div>`;
}
function renderFix() {
  const only = $("only") ? $("only").checked : false, P = getP();
  const need = v => v.est || (v.tracks.length > 1 && v.tracks.some(t => t.start == null));
  const vs = D.videos.filter(v => !only || need(v));
  const recsHtml = `<details id="fixrecs" class="now" style="margin:14px 0" ${fixRecsOpen ? "open" : ""}><summary><b>${T("已記錄的播放時間（{n}）", { n: (P.o || []).length })}</b></summary>
  <ul>${(P.o || []).length ? "" : `<li class="mute">${T("還沒有紀錄")}</li>`}${(P.o || []).map((o, i) => `<li>#${o.v} ${esc((D.videos.find(v => v.id === o.v) || {}).title || o.v)}　<span class="mute num">${fmt(o.ms)}</span> <button data-a="od" data-i="${i}">${T("刪除")}</button></li>`).join("")}</ul></details>`;
  const td = todoObs(), Lq = locate(now()), q3 = [1, 2, 3].map(j => D.videos[(Lq.i + j) % D.videos.length]);
  $("fix").classList.add("fix");
  $("fix").innerHTML = `<div class="fixbar"><button data-a="jump">${T("▶ 跳到現在播的曲目")}</button> <span id="jumpinfo" class="mute"></span></div><p class="mute">${T("在這裡補上缺的時長與曲目起點，會存在這個瀏覽器；滿意後按「匯出」把結果存成 data.json 再上傳。起點格式：分:秒 或 時:分:秒。")}${FS.h ? " " + T("（已連接 data.json：曲目的修改也會直接寫進檔案；時長和校準紀錄仍要「匯出」。）") : ""}</p>
  <div class="now" style="margin:10px 0"><b>${T("快速記錄：電台剛切到哪一支？")}</b>
  <div class="mute">${T("看到電台切換的瞬間，按下面對應的那一顆，就會把「現在」記成它的開始時間（頁面目前推算正在播 #{id}，所以列出接下來的 3 支）。★＝還缺這筆紀錄。按錯可按「↩ 復原」。", { id: Lq.v.id })}</div>
  ${q3.map(v => `<button data-a="q" data-v="${v.id}" style="display:block;width:100%;text-align:left;margin:6px 0;padding:12px">${td.includes(v.id) ? "★ " : ""}#${v.id} ${esc(v.title)}${onlyTag(v)}</button>`).join("")}</div>
  ${todoCard(td)}
  <div class="row"><label>${T("一輪總長")} <input type="text" data-v="loop" value="${D.loopUsed ? hms(D.loopUsed) : ""}" placeholder="h:mm:ss"></label>
  <span class="mute">${T("只缺一支影片時長時，可由總長自動推算")}</span></div>
  <div class="now" style="margin:10px 0"><b>${T("記錄播放時間")}</b><div class="mute">${T("電台切到某支影片的瞬間，選那支影片並按「記錄現在」。記錄越多，缺的時長越能自動算出（不限於缺時長的影片）。")}</div>
  <div class="row"><select id="ov" style="width:100%;max-width:100%"><option value="">${T("— 先選影片 —")}</option>${D.videos.map(v => `<option value="${v.id}" ${String(v.id) === fixSel.v ? "selected" : ""}>${v.est ? "★ " : ""}${onlyMark(v)}${v.id}. ${esc(v.title)}</option>`).join("")}</select>
  ${(() => { const sv = D.videos.find(x => String(x.id) === fixSel.v); return sv && sv.tracks.length > 1 ? `<select id="otk"><option value="-1">${T("整支影片剛開始")}</option>${sv.tracks.map((t, k) => `<option value="${k}" ${String(k) === fixSel.k ? "selected" : ""}>${T("第 {k} 首剛開始：{n}", { k: k + 1, n: esc(t.name || T("（未知）")) })}</option>`).join("")}</select>` : '<select id="otk" hidden></select>'; })()}
  <button data-a="o">${T("記錄現在")}</button></div>
  <div class="row">${dtHtml("ot")}<button data-a="om">${T("用這個時間記錄")}</button></div>
  <div class="tag" style="margin:6px 0">${fixMsg ? fixMsg + (fixMsg.startsWith("✔") ? ` <button data-a="u">${T("↩ 復原")}</button>` : "") : T("步驟：① 選影片（電台正在播的那一支）② 按「記錄現在」。記的是你選的那支；按錯可按「復原」。（★＝時長還缺的影片　◆＝電台限定）")}</div>
  <div class="mute">${T("頁面目前推算正在播：")}${(() => { const L = locate(now()); return T("第 {a}/{b} 支 #{id}「{t}」{trk}", { a: L.i + 1, b: D.videos.length, id: L.v.id, t: esc(L.v.title.slice(0, 40)), trk: L.track ? T("，{n}", { n: esc(L.track.name || T("（未知）")) }) : "" }) + (vs.some(x => x.id === L.v.id) ? "" : T("（不在下方清單，取消勾選「只顯示缺資料的」可看到）")); })()}</div>
  ${D.solveInfo ? `<div class="mute">${T("未知時長 {n} 支，已由紀錄算出 {s} 支（獨立約束 {r} 條）", { n: D.solveInfo.n, s: D.solveInfo.solved, r: D.solveInfo.rank })}${D.videos.some(v => v.est) ? T("；還缺：") + D.videos.filter(v => v.est).map(v => "#" + v.id).join(T("、")) : ""}</div>` : ""}</div>
  <div class="row"><label><input type="checkbox" id="only" ${only ? "checked" : ""}> ${T("只顯示缺資料的")}</label><button data-a="u">${T("↩ 復原上一步")}</button><button data-a="x">${T("匯出 data.json")}</button><button data-a="bk">${T("備份紀錄")}</button><button data-a="rs">${T("還原紀錄")}</button><input type="file" id="rsf" accept=".json" hidden><button data-a="c">${T("清除本機補充資料")}</button></div>
  ` + vs.map(v => fixBlock(v, P)).join("") + (vs.length ? "" : `<p class="mute">${T("沒有缺資料的影片。")}</p>`) + recsHtml;
  dtUi("ot");
  markPlayingFix();
}
// ---- Cloudflare Worker: the channel owner's chat messages ("ACAね in chat") ----
// Name of the service that made each translation (the Worker records it as "_by"); older rows without it say "machine translation".
const TR_BY = { deepl: "DeepL", gemini: "Gemini", "workers-ai": "Workers AI" };
const WORKER = "https://ztmy-radio-worker.cozmoxjcapi.workers.dev";
// (v73) the bot invite, same link as bot.html
const BOT_INVITE = "https://discord.com/oauth2/authorize?client_id=1574418270784590005&scope=bot+applications.commands&permissions=19456";
// When the radio's list changes, the maintainer's observer page (or the /radio pause command) tells the Worker.
// While paused: what audio fingerprinting on the observer says is playing (FPNOW from /api/live), moved on to this
// visitor's screen (bt is broadcast time; the screen is DELAY_MS behind). Not the schedule: only the video and how far in.
// -> { key, html } or null (nothing fresh, or past that video's end: the next one is still being recognised)
function pausedNow() {
  const n = FPNOW; if (!n || !n.bt) return null;
  if (n.unknown) return { key: "fp?", html: `<div class="trk">${T("現在播的不在已知影片裡，可能是新影片。")}</div><div class="mute">${T("（電台的播放清單變動中；這是觀測頁用聲紋辨識聽到的）")}</div>` };
  const v = RAW0.videos.find(x => x.id === n.id); if (!v) return null;
  const dur = v.radio_duration || v.duration || 0, at = n.at + (Date.now() - DELAY_MS - n.bt) / 1000;
  if (at < 0 || at > dur + 2) return null;
  return { key: `fp${n.id}:${Math.floor(at)}`, html: `<div class="mute">${T("聲紋辨識：現在在播")}</div><div class="trk">#${v.id} ${esc(v.title)}</div><div class="mute">${hms(at)} / ${hms(dur)}　${T("（電台的播放清單變動中，確認前不顯示時刻表）")}</div>` };
}
// "A different video is playing?": tells the maintainer that the schedule looks wrong (once per 20 minutes and browser).
// Sent: the number of the video shown here and a random id made for these reports, so one person counts once.
const REPORT_EVERY = 20 * 60000;
let reportSending = false, reportAt = 0;
function reportSent() {
  let at = reportAt; try { at = Math.max(at, +localStorage.getItem("ztmy_report_at") || 0); } catch (e) {}
  return Date.now() - at < REPORT_EVERY;
}
// The button and the line beside it: they stay on "reported" until another report would count again.
// aria-disabled, not disabled: the button keeps the keyboard focus.
function reportState() {
  const say = $("stk-rs"), b = $("stk-rb"); if (!say || !b) return;
  const sent = reportSent(), label = sent ? "✓ " + T("已回報") : T("回報"), note = sent ? T("已記下，謝謝！多人回報時會通知維護者。") : "";
  if (b.textContent !== label) b.textContent = label;
  b.setAttribute("aria-disabled", String(sent || reportSending));
  if (sent ? say.textContent !== note : say.dataset.sent === "1") say.textContent = note;
  say.dataset.sent = sent ? "1" : "";
}
async function reportWrong() {
  const say = $("stk-rs"), t = Date.now(); if (!ready() || reportSending || reportSent()) return;
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let id = get("ztmy_report_id"); if (!id) { id = [...crypto.getRandomValues(new Uint8Array(12))].map(x => x.toString(16).padStart(2, "0")).join(""); set("ztmy_report_id", id); }
  reportSending = true; say.textContent = ""; reportState();
  try {
    const v = locate(now()).v, r = await fetch(WORKER + "/api/report", { method: "POST", body: JSON.stringify({ visitor: id, video: v.id }), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(r.status);
    reportAt = t; set("ztmy_report_at", String(t));
  } catch (e) { say.textContent = T("回報失敗，請稍後再試"); }
  reportSending = false; reportState();
}
// With the chat open the card is hidden, and its sync tools with it. The button beside the song shows just those tools
// above the chat; the fold on the card goes back to how it was afterwards.
let chatSyncOpen = false, syncWas = false;
function chatSync(open) {
  const b = $("chatSync"), stage = $("stage"), fold = $("stk-sync"); if (!b || !fold) return;
  const talk = stage.classList.contains("conversation"), want = talk && (open ?? chatSyncOpen);
  if (want !== chatSyncOpen) { if (want) syncWas = fold.open; fold.open = want || syncWas; chatSyncOpen = want; }
  const can = talk && ready() && !PAUSE && isLive;
  b.hidden = !can;
  stage.classList.toggle("syncOpen", can && chatSyncOpen);
  b.setAttribute("aria-expanded", String(chatSyncOpen));
  const label = T("不同步？"); if (b.textContent !== label) { b.textContent = label; b.title = T("和直播不同步？"); }
}
// "observing": the list is changing and not confirmed yet. The site then shows no schedule at all (no guessed "now
// playing", no lists, no syncing): PAUSE. "confirmed": the maintainer checked a full loop and confirmed the new list;
// the site uses it (LIVE) until data.json carries it (data.json "list_confirmed" at or after the confirmation).
// "provisional": one change was heard and the whole loop is still listened to. Shown as such, and hidden at the next mismatch.
let liveRequest = 0;
// Which data.json the video numbers of a list belong to (the Worker's /api/live says it too)
const baseOf = D => [D.renumbered || "", D.videos.length, D.anchor && D.anchor.start].join("|");
// data.json may be replaced while the page is open: the new list is written into it, or an undo puts the earlier one back.
// Returns the new one, false when the one in use is right, null when it should be another one but cannot be had yet
async function newerData(j) {
  const since = D => Date.parse(D.list_confirmed || 0), late = D => j.done > 0 && !j.undo && since(D) < j.done - 60000, undone = D => j.undone > 0 && Math.abs(since(D) - j.undone) <= 60000;
  if (!late(RAW0) && !undone(RAW0) && (!j.base || j.base === baseOf(RAW0))) return false;
  let raw = null; try { const r = await fetch("data.json?t=" + Date.now(), { cache: "no-store", signal: AbortSignal.timeout(15000) }); if (r.ok) raw = await r.json(); } catch (e) {}
  if (!raw || !Array.isArray(raw.videos) || raw.videos.length < 10 || !raw.anchor || late(raw) || undone(raw)) return null;
  return baseOf(raw) === baseOf(RAW0) ? false : raw;
}
async function loadLive() {
  const request = ++liveRequest;
  let j = null, fresh = null, base = RAW0;
  try {
    const response = await fetch(WORKER + "/api/live", { cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (!response.ok) return;
    j = await response.json();
    if (request !== liveRequest || typeof j?.active !== "boolean" || j.error) return;
    if (j.active && j.mode != null && !["confirmed", "observing"].includes(j.mode)) return;
    fresh = await newerData(j); if (request !== liveRequest) return;
    if (fresh === null && !(j.active && j.mode !== "confirmed")) return;   // the list in use stays until data.json can be read
    base = fresh || RAW0;
    if (j.active && j.mode === "confirmed") {
      if (!Number.isFinite(j.confirmed_at) || j.confirmed_at <= 0 || j.confirmed_at > 8.64e15) return;
      // A newer local list may already have renumbered all of the old video IDs.
      if (base.list_confirmed && Date.parse(base.list_confirmed) >= j.confirmed_at - 60000) {
        j = { active: false };
      } else if (j.base && j.base !== baseOf(base) || !Array.isArray(j.list) || j.list.length < 10 ||
          !Number.isInteger(j.anchor?.index) || j.anchor.index < 0 || j.anchor.index >= j.list.length ||
          !Number.isFinite(j.anchor.start) || j.anchor.start <= 0 || j.anchor.start > 8.64e15 ||
          !j.list.every(x => x && (x.n != null ? Number.isFinite(x.len) && x.len > 0 :
          base.videos.some(v => v.id === x.id)))) return;
    }
  }
  catch (e) { return; }   // the Worker cannot be reached: keep what is in use (data.json at first)
  // j.now (while paused): what the observer's audio fingerprinting says is playing. It changes often and needs no full
  // redraw, so it is kept apart from the list (the comparison below leaves it out)
  FPNOW = j && j.active && j.mode !== "confirmed" && j.now && (j.now.unknown || !j.base || j.base === baseOf(base)) ? j.now : null;
  const sig = JSON.stringify({ ...j, now: undefined }); if (sig === liveSig && !fresh) return false; liveSig = sig;
  if (fresh) { RAW0 = fresh; migrateIds(RAW0); openV.clear(); for (const f in prevLists) delete prevLists[f]; }   // the player goes on as it is
  RAW = RAW0; LIVE = null; PAUSE = null;
  if (!j || !j.active) return true;
  if (j.mode !== "confirmed") { PAUSE = { updated: j.updated, since: j.since || j.updated, facts: j.facts || {}, manual: !!j.manual }; return true; }   // also an older list without a mode
  const byId = new Map(RAW0.videos.map(v => [v.id, v])), vids = [];
  for (const x of j.list || []) {
    if (x.n != null) {   // a new video: the title and tracks the maintainer typed, else placeholders; cuts = its switch silences
      const nm = Array.isArray(x.tracks) ? x.tracks : [], cuts = Array.isArray(x.cuts) && x.cuts.length ? x.cuts : [0], n = nm.length || cuts.length || 1;
      // the cuts are switch silences, not track starts: they are used as track starts only when there are as many of each
      const st = k => !nm.length || nm.length === cuts.length ? cuts[k] ?? null : k === 0 ? 0 : null;
      const tracks = Array.from({ length: n }, (_, k) => nm[k] ? { name: nm[k], song: nm[k], start: st(k) } : { name: n > 1 ? T("第 {k} 段", { k: k + 1 }) : T("新影片 {n}", { n: x.n }), song: null, kind: "other", start: st(k) });
      vids.push({ id: 900 + x.n, title: x.title || T("新影片 {n}", { n: x.n }), duration: x.len, radio_duration: x.len, live_new: true, tracks });
    }
    // len: the video has another length on the radio than data.json says
    else if (byId.has(x.id)) vids.push(x.len > 0 ? { ...byId.get(x.id), radio_duration: x.len } : byId.get(x.id));
  }
  const a = vids[j.anchor.index] || vids[0];
  RAW = { ...RAW0, videos: vids, loop: vids.reduce((t, v) => t + (v.radio_duration || v.duration || 0), 0), anchor: { video_id: a.id, start: new Date(j.anchor.start).toISOString(), basis: "broadcast" } };
  LIVE = { confirmed_at: j.confirmed_at, provisional: !!j.provisional };
  return true;
}
// Earlier lists of the radio (data.json "previous_lists"), loaded only when an older chat message needs one:
// file -> { R, until } (R in the shape shared/radio.js expects, as a visitor without records sees it), or null if it failed
const prevLists = {};
function loadPrevLists() {
  const todo = (RAW.previous_lists || []).filter(p => !(p.file in prevLists));
  if (!todo.length) return null;
  todo.forEach(p => { prevLists[p.file] = undefined; });
  return Promise.all(todo.map(async p => { try { const raw = await (await fetch(p.file + "?v=" + BUILD)).json(); prevLists[p.file] = { R: RADIO.prepare(raw), until: Date.parse(p.until) }; } catch (e) { prevLists[p.file] = null; } }));
}
let ownerCache = null;   // { at, rows } or { at, error }: fetched again every minute while the tab is open (ownerTick)
/* ===== To check (edit mode, v59): points in long videos the observer asks about (a track start that may be missing or
   wrong), from the Worker. The panel counts down to the next one and, while it plays, asks with buttons; an answer is a
   record like any other ("Edit data", undo, export) and, exported in data.json ("review"), stops the observer asking. ===== */
let CHK = { items: [], at: 0, open: false, later: new Set() };
async function loadChecks() {
  if (!EDIT) return;
  try { const j = await (await fetch(WORKER + "/api/checks", { cache: "no-store", signal: AbortSignal.timeout(5000) })).json(); CHK.items = j.items || []; CHK.updated = j.updated; } catch (e) {}
  CHK.at = Date.now(); renderChecks(true);
}
const chkDone = x => (getP().rv || []).concat((RAW0 && RAW0.review) || []).some(r => r.video === x.video && Math.abs(r.at - x.at) <= 10 && (x.kind !== "band" || r.result !== "band"));   // (v62) a band item is answered by marking its times (inBandD); (v68) or by "don't ask again"
// (v61) a point inside a marked band introduction (30 s either side, as the observer counts it) is answered by the marking
function inBandD(v, at) { return v.tracks.some((t, k) => { if (t.part !== "band" || t.start == null) return false; const nx = v.tracks.slice(k + 1).find(u => u.start != null);
  return at >= t.start - 30 && at <= (nx ? nx.start : Infinity) + 30; }); }
function chkList() {
  if (!D || !ready() || PAUSE) return [];
  const t = now();
  return CHK.items.filter(x => !chkDone(x)).map(x => { const v = D.videos.find(w => w.id === x.video); if (!v || x.at > v.duration || inBandD(v, x.at)) return null;
    const nx = nextAt(t - 40000, v.off + x.at); return { ...x, v, nx, key: `${x.video}@${x.at}@${Math.round(nx / 60000)}` }; }).filter(Boolean).sort((a, b) => a.nx - b.nx);
}
const cdn = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
function renderChecks(force) {
  let box = $("chk"); if (!EDIT) { if (box) box.hidden = true; return; }
  if (!box) { box = document.createElement("div"); box.id = "chk"; document.body.appendChild(box); box.onclick = chkClick; }
  if (Date.now() - CHK.at > 5 * 60e3) { CHK.at = Date.now(); loadChecks(); }
  if (!FS.h && !FS.tried) { FS.tried = true; fsLoad().then(() => renderChecks(true)); }
  const L = chkList(), t = now(), act = L.find(x => t >= x.nx - 20000 && t <= x.nx + 40000 && !CHK.later.has(x.key));
  // (v60) band introduction: while a song of a long video plays, mark where its band introduction starts / ends
  const LB = ready() && !PAUSE ? locate(t) : null, cur = LB && LB.k >= 0 && LB.v.tracks.length > 1 && !LB.fuzzy ? LB.v.tracks[LB.k] : null, band = cur && RADIO.isSong(cur) ? cur : null;
  const sig = JSON.stringify([L.length, CHK.open, act && act.key, Math.floor(t / 1000), band && LB.v.id + "." + LB.k]); if (!force && box.dataset.sig === sig) return; box.dataset.sig = sig;
  box.classList.toggle("act", !!act); box.classList.toggle("open", !!CHK.open);   // (v65) the ring had been inside the comment above, so a live question looked idle
  document.title = (act ? "● " : "") + document.title.replace(/^● /, "");
  const at = x => `${Math.floor(x.at / 60)}:${String(x.at % 60).padStart(2, "0")}`;
  // (v68) each point can be answered from the list at any time (not only while it plays), or put away for good
  const row = x => `<li><span class="num">${T("{t} 後", { t: cdn(x.nx - t) })}</span>　<b>#${x.v.id}</b> ${esc(x.v.title.slice(0, 40))}　${T("播到 {t}", { t: at(x) })}<br><span class="mute">${esc(x.why)}</span>`
    + `<div class="chk-b" data-k="${esc(x.key)}">${x.kind === "missing" ? `<button data-c="no">${T("不是，不用改")}</button>` : x.kind === "wrong" ? `<button data-c="ok">${T("起點沒錯")}</button>` : ""}<button data-c="skip">${T("先不要再問")}</button></div></li>`;
  let h = `<button data-c="tog" class="chk-h">🔎 ${T("待確認 {n}", { n: L.length })}${L[0] && !act ? `　${T("下一個 {t} 後", { t: cdn(L[0].nx - t) })}` : ""}</button>`;
  if (act) { const L0 = locate(t), here = L0.v.id === act.v.id ? L0.within : null;
    h += `<div class="chk-q"><b>#${act.v.id} ${esc(act.v.title.slice(0, 60))}</b><br>${T("目標 {a}　現在播到 {b}", { a: at(act), b: here == null ? "—" : hms(here) })}<br><span class="mute">${esc(act.why)}</span><div class="chk-b" data-k="${esc(act.key)}">` +
      (act.kind === "band" ? `<span class="mute">${T("用「現在播放」卡片裡的 🎸 按鈕標開始和結束")}</span> ` : act.kind === "missing" ? `<button data-c="new-now">${T("是，新曲目從現在開始")}</button><button data-c="new-at">${T("是，從 {t} 開始", { t: at(act) })}</button><button data-c="no">${T("不是，不用改")}</button>`
        : `<button data-c="ok">${T("起點沒錯")}</button><button data-c="move-now">${T("起點改成現在")}</button>`) + (act.kind === "band" ? "" : `<button data-c="band">${T("這是樂團介紹（時間之後再補）")}</button>`) + `<button data-c="later">${T("稍後再說")}</button></div></div>`; }
  if (Date.now() - (QUOTA.fetched || 0) > 120000) loadQuota();
  const quotaHtml = QUOTA.used == null ? "" : `<div class="chk-file">📊 ${esc(T("今天 YouTube 額度：{u} / {l}", { u: QUOTA.used.toLocaleString(LOCALE), l: QUOTA.limit.toLocaleString(LOCALE) }))}${QUOTA.used >= QUOTA.viewers_stop ? `<span class="bad">${esc(T("（觀看人數已暫停）"))}</span>` : ""}<div class="qbar"><i style="width:${Math.min(100, QUOTA.used / QUOTA.limit * 100).toFixed(1)}%"></i></div><span class="mute">${esc(T("美國太平洋時間午夜（台灣下午 3～4 點）重算"))}</span></div>`;
  const pn = fsPend(), np = Object.keys(pn.tr).length + pn.rv.length;
  const fileHtml = `<div class="chk-file">📄 ${FS.h ? (FS.err ? `<span class="bad">${esc(T("data.json 寫入失敗"))}：${esc(FS.err)}</span>` : esc(T("直接寫進 data.json")))
    + (np ? ` <button data-c="fs-retry">${esc(T("重試寫入（{n} 筆）", { n: np }))}</button>` : "") + ` <button data-c="fs">${esc(T("換檔案"))}</button>` : `<button data-c="fs">${esc(T("連接 data.json（按完直接寫入）"))}</button>`}</div>`;
  const bandHtml = !band ? "" : `🎸 ${esc(band.name || "")}${partTag(band)}　<span class="num">${hms(LB.within)}</span> ` + (band.part === "band"
    ? `<button data-c="band-end">${T("樂團介紹到現在結束")}</button>` : `<button data-c="band-start">${T("樂團介紹從現在開始")}</button>`);
  // (v69) the quota and the data.json link live in the settings panel (edit mode), the band buttons in the now-playing card;
  // the panel itself shows only when there is something to do: a point to check, or a write to data.json that failed or waits
  const put = (id, html) => { const el = $(id); if (!el) return; if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; } el.hidden = !html; };
  put("sedit", quotaHtml + fileHtml); put("stk-band", bandHtml);
  const show = L.length > 0 || !!FS.err || np > 0; box.hidden = !show;
  if (!show) return;
  if (FS.err || np) h += fileHtml;
  if (CHK.open) h += L.length ? `<ol>${L.slice(0, 8).map(row).join("")}</ol>` : `<p class="mute">${T("目前沒有要確認的地方。")}</p>`;
  box.innerHTML = h;
}
// a video's raw track list (names not localized) as this browser has it: its own list if it changed one, and its own starts
function tracksOfP(P, id) {
  const tr = JSON.parse(JSON.stringify(P.tr && P.tr[id] ? P.tr[id] : RAW0.videos.find(v => v.id === id).tracks));
  tr.forEach((t, k) => { const s2 = P.t && P.t[id + "." + k]; if (s2 != null) t.start = s2; }); return tr;
}
// (v68) a change to a video's tracks in "Edit data" also goes into the linked data.json, like the to-check answers
// (before, it stayed in this browser until "Export")
const fsFix = id => fileSync(+id, tracksOfP(getP(), +id), null);
function chkClick(e) {
  const b = e.target.closest("button[data-c]"); if (!b) return; const c = b.dataset.c;
  if (c === "tog") { CHK.open = !CHK.open; renderChecks(true); return; }
  if (c === "band-start" || c === "band-end") return bandMark(c === "band-start");
  if (c === "fs") return fsLink();
  if (c === "fs-retry") return fileSync(null, null, null);
  const key = b.closest("[data-k]") && b.closest("[data-k]").dataset.k, x = chkList().find(y => y.key === key); if (!x) return;
  if (c === "later") { CHK.later.add(key); renderChecks(true); return; }
  if (c === "skip" && !confirm(T("這一題以後都不再問（網站、觀測頁、Discord）？要再問時，從 data.json 的 review 刪掉這一筆即可。"))) return;
  const L0 = locate(now()), here = L0.v.id === x.v.id ? Math.round(L0.within) : null, P = getP();
  const review = result => (P.rv = P.rv || []).push({ video: x.video, at: x.at, kind: x.kind, result, date: new Date().toISOString().slice(0, 10) });
  const tracksOf = id => tracksOfP(P, id);
  if (c === "new-now" || c === "new-at") {
    const sec = c === "new-now" ? here : x.at; if (sec == null) return alert(T("現在播的不是這支影片，請用「是，從 {t} 開始」。", { t: hms(x.at) }));
    const name = prompt(T("新曲目的名稱（不知道可以留空）"), ""); if (name === null) return;
    const tr = tracksOf(x.video); tr.push({ name: name.trim() || null, song: name.trim() || null, start: sec }); tr.sort((p, q) => (p.start ?? 1e9) - (q.start ?? 1e9));
    (P.tr = P.tr || {})[x.video] = tr; if (P.t) Object.keys(P.t).forEach(k => { if (k.startsWith(x.video + ".")) delete P.t[k]; });
    review("added"); fixMsg = T("✔ 已加上新曲目：{t}", { t: hms(sec) });
  } else if (c === "no") { review("no"); fixMsg = T("✔ 已記下：不用改"); }
  else if (c === "ok") { review("ok"); fixMsg = T("✔ 已記下：起點沒錯"); }
  else if (c === "band") { review("band"); fixMsg = T("✔ 已記下：樂團介紹，時間之後再補"); }
  else if (c === "skip") { review("skip"); fixMsg = T("✔ 已記下：這一題不再問"); }
  else if (c === "move-now") {
    if (here == null) return alert(T("現在播的不是這支影片。"));
    const tr = tracksOf(x.video), k = tr.findIndex(t => t.start != null && Math.abs(t.start - x.at) <= 1); if (k < 0) return alert(T("找不到這個起點，可能已經改過了。"));
    (P.t = P.t || {})[x.video + "." + k] = here; review("moved"); fixMsg = T("✔ 已修正起點：{a} → {b}", { a: hms(x.at), b: hms(here) });
  }
  toast(fixMsg); setP(P); init(); renderChecks(true);
  fileSync(x.video, c === "new-now" || c === "new-at" || c === "move-now" ? tracksOf(x.video) : null, P.rv && P.rv[P.rv.length - 1]);
}
// (v60) split the song playing now at this second: "start" adds its band-introduction part ("part": "band"), "end" the
// rest of the song after it. A to-check point of this video asking now is answered "band" (the solo is not a new track).
/* ===== (v62) Writing straight into the maintainer's data.json. In edit mode, "Link data.json" picks the project's data.json
   once (Chrome / Edge; the browser keeps the choice, and after a reload asks once for permission on the next press).
   Each answer or marking in the to-check panel then also goes into that file: the video's track list as this page now
   has it, and the answer in "review". Everything else in the file is left as it is (read just before each write).
   Only this browser and the file it was given are touched: no server, nothing for other visitors. ===== */
const FS = { h: null, at: 0, err: "" };
// (v62) edit mode: the YouTube quota the Worker has spent today (GET /api/quota), every 2 minutes while the panel shows
let QUOTA = { used: null, fetched: 0 };
async function loadQuota() { QUOTA.fetched = Date.now(); try { const j = await (await fetch(WORKER + "/api/quota", { signal: AbortSignal.timeout(5000) })).json(); QUOTA = { ...j, fetched: QUOTA.fetched }; renderChecks(true); } catch (e) {} }
const fsDb = () => new Promise((ok, no) => { const r = indexedDB.open("ztmy_site", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const fsKv = (mode, f) => fsDb().then(db => new Promise((ok, no) => { const t = db.transaction("kv", mode), q = f(t.objectStore("kv")); t.oncomplete = () => ok(q && q.result); t.onerror = () => no(t.error); }));
async function fsLoad() { if (FS.h || !window.indexedDB) return; try { FS.h = await fsKv("readonly", s => s.get("datajson")) || null; } catch (e) {}
  // (v63) answers given here that the published data.json does not have yet (e.g. one whose write failed under v62): kept to be written
  if (FS.h && !localStorage.getItem("ztmy_fs_seeded")) { const pn = fsPend(), pub = (RAW0 && RAW0.review) || [];
    for (const r of getP().rv || []) if (!pub.some(x => x.video === r.video && Math.abs(x.at - r.at) <= 10) && !pn.rv.some(x => x.video === r.video && x.at === r.at)) pn.rv.push(r);
    fsPendSet(pn); try { localStorage.setItem("ztmy_fs_seeded", "1"); } catch (e) {} } }
async function fsLink() {
  if (!window.showOpenFilePicker) return alert(T("這個瀏覽器不能直接寫檔案，請用 Chrome 或 Edge；或照舊在「補資料」匯出。"));
  try { const [h] = await showOpenFilePicker({ id: "ztmy-data", types: [{ description: "data.json", accept: { "application/json": [".json"] } }] });
    if ((await h.requestPermission({ mode: "readwrite" })) !== "granted") return; FS.h = h; FS.err = ""; await fsKv("readwrite", s => s.put(h, "datajson")); renderChecks(true); } catch (e) {}
}
// (v63) a write that fails is kept (localStorage "ztmy_fs_pending": the video's tracks, the answers) and the panel shows
// why, with "Retry"; the retry writes everything kept in one go. 12-07 19:09: a write failed and the reason was only in
// a dialog that was gone.
const FS_PEND = "ztmy_fs_pending";
const fsPend = () => { try { return JSON.parse(localStorage.getItem(FS_PEND) || "null") || { tr: {}, rv: [] }; } catch (e) { return { tr: {}, rv: [] }; } };
const fsPendSet = p => { try { if (Object.keys(p.tr).length || p.rv.length) localStorage.setItem(FS_PEND, JSON.stringify(p)); else localStorage.removeItem(FS_PEND); } catch (e) {} };
async function fileSync(vid, tracks, rv) {
  await fsLoad(); if (!FS.h) return;
  const p = fsPend(); if (tracks) p.tr[vid] = JSON.parse(JSON.stringify(tracks)); if (rv) p.rv.push(rv); fsPendSet(p);
  if (!Object.keys(p.tr).length && !p.rv.length) return;
  try {
    if ((await FS.h.queryPermission({ mode: "readwrite" })) !== "granted" && (await FS.h.requestPermission({ mode: "readwrite" })) !== "granted") throw new Error(T("沒有寫入權限"));
    const text = await (await FS.h.getFile()).text(), E = JSON.parse(text);
    for (const id in p.tr) { const v = E.videos.find(w => w.id === +id); if (v) v.tracks = p.tr[id]; }
    for (const r of p.rv) { const R = E.review = E.review || [], j = R.findIndex(x => x.video === r.video && Math.abs(x.at - r.at) <= 10); if (j >= 0) R[j] = r; else R.push(r); }   // (v68) a newer answer replaces the older
    const w = await FS.h.createWritable(); await w.write(JSON.stringify(E, null, 1) + (text.endsWith("\n") ? "\n" : "")); await w.close();
    fsPendSet({ tr: {}, rv: [] }); FS.at = Date.now(); FS.err = ""; toast(T("✔ 已寫進 data.json（記得推送和部署）"));
  } catch (e) { FS.err = (e.name && e.name !== "Error" ? e.name + ": " : "") + (e.message || String(e)); }
  renderChecks(true);
}
function bandMark(start) {
  const L0 = locate(now()), v = L0.v, k = L0.k, sec = Math.round(L0.within), P = getP();
  const tr = P.tr && P.tr[v.id] ? JSON.parse(JSON.stringify(P.tr[v.id])) : JSON.parse(JSON.stringify(RAW0.videos.find(w => w.id === v.id).tracks));
  tr.forEach((t, j) => { const s2 = P.t && P.t[v.id + "." + j]; if (s2 != null) t.start = s2; });
  const cur = tr[k]; if (!cur || cur.start == null || sec - cur.start < 5) return alert(T("這首才剛開始，請在樂團介紹真的開始後再按。"));
  if (start === (cur.part === "band")) return;
  const part = { name: cur.name, song: cur.song || cur.name, start: sec }; if (start) part.part = "band";
  tr.splice(k + 1, 0, part);
  (P.tr = P.tr || {})[v.id] = tr; if (P.t) Object.keys(P.t).forEach(x => { if (x.startsWith(v.id + ".")) delete P.t[x]; });
  const act = chkList().find(x => x.video === v.id && now() >= x.nx - 20000 && now() <= x.nx + 120000);
  if (start && act) (P.rv = P.rv || []).push({ video: act.video, at: act.at, kind: act.kind, result: "band", date: new Date().toISOString().slice(0, 10) });
  fixMsg = T(start ? "✔ 樂團介紹從 {t} 開始" : "✔ 樂團介紹到 {t} 結束", { t: hms(sec) });
  toast(fixMsg); setP(P); init(); renderChecks(true);
  fileSync(v.id, tr, start && act ? P.rv[P.rv.length - 1] : null);
}
async function renderOwner() {
  const box = $("owner");
  if (!ownerCache || Date.now() - ownerCache.at > 120000) {
    if (!ownerCache) box.innerHTML = `<p class="mute">${T("讀取中…")}</p>`;
    try { const r = await fetch(WORKER + "/api/owner-messages"); if (!r.ok) throw new Error(r.status); ownerCache = { at: Date.now(), rows: await r.json() }; }
    catch (e) { ownerCache = { at: Date.now(), error: true }; }
  }
  if (tab !== "owner") return;
  // Oldest at the top, newest at the bottom (like a chat), grouped by day in the chosen time zone; translations folded unless "Show all translations" is on
  const rows = (ownerCache.rows || []).slice().sort((a, b) => Date.parse(a.published_at) - Date.parse(b.published_at));
  const day = ms => new Intl.DateTimeFormat(LOCALE, { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", weekday: "short" }).format(ms);
  const hm = ms => new Intl.DateTimeFormat(LOCALE, { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: HOUR12 ? "h12" : "h23" }).format(ms);
  // What the schedule says was playing at that moment (calculated, so it can be off by the stream delay), worked out with
  // the list the radio was playing then: data.json "list_since" = when the current list started; before it, the list in
  // "previous_lists" whose "until" is not passed yet. Between an old list's end and the next one's start the radio was
  // changing its list: shown only where both lists give the same video at the same point (within 3 s), else "unknown".
  const since = RAW.list_since ? Date.parse(RAW.list_since) : -Infinity;
  if (showPlaying() && rows.some(m => Date.parse(m.published_at) < since)) { const need = loadPrevLists(); if (need) { need.then(() => { if (tab === "owner") renderOwner(); }); } }
  // (a video that is new in a renumbered list had no number before)
  const oldId = v => v.old_id ?? (RAW.renumbered ? null : v.id), newOf = new Map(RAW.videos.filter(v => oldId(v) != null).map(v => [oldId(v), v]));
  const playLine = (v, s, label) => `<div class="oplay mute">♪ ${esc(T("當時播放"))}${esc(T("："))}${label}${RAW.show_playing === true ? "" : ` <span class="tag">${esc(T("開發者預覽"))}</span>`}</div>`;
  // a video with several parts: its title, then the part, only when the start of that part is known (fuzzy: a later one with no
  // start may be playing). With a single one the song's name is enough
  const what = (v, s, L) => { const known = s && s.name && !L.fuzzy; return v.tracks.length > 1 ? esc(v.title) + (known ? "｜" + nm(s) : "") : known && RADIO.isSong(s) ? nm(s) : esc(v.title); };
  const atOld = (P, ms) => { const L = RADIO.locate(P.R, ms), v = L.v, s = v.tracks.length === 1 ? v.tracks[0] : L.track, cur = newOf.get(v.id);   // old ids -> today's ids
    return { L, v, s, label: (cur ? "#" + cur.id + " " : "") + what(v, s, L) }; };
  const playing = ms => { if (!showPlaying() || !ready()) return "";
    const cur = () => { const L = locate(ms), v = L.v, s = v.tracks.length === 1 ? v.tracks[0] : L.track; return { L, v, s, label: "#" + v.id + " " + what(v, s, L) }; };
    if (ms >= since) { const c = cur(); return playLine(c.v, c.s, c.label); }
    const prev = (RAW.previous_lists || []).map(p => prevLists[p.file]);
    if (prev.some(p => p === undefined)) return "";   // still loading
    const P = prev.filter(Boolean).sort((x, y) => x.until - y.until).find(p => ms <= p.until);   // the earliest list still in use then
    if (P && ms <= P.until) return playLine(null, null, atOld(P, ms).label);
    const last = prev.filter(Boolean).sort((x, y) => y.until - x.until)[0];
    if (last && ms > last.until) {   // the list was changing: only where the old and the current list agree
      const o = atOld(last, ms), c = cur();
      if (o.v.id === oldId(c.v) && Math.abs(o.L.within - c.L.within) <= 3) return playLine(c.v, c.s, c.label);
    }
    return `<div class="oplay mute">♪ ${esc(T("當時播放"))}：${esc(T("電台正在更新播放清單，無法推算"))}</div>`; };
  // Laid out like the YouTube chat: avatar, the account name in a pill, the message on the same line. The avatar is the
  // URL YouTube gives with the message (only Google's image hosts are used); older rows without one borrow the latest one,
  // and a letter in a circle shows when there is none or it does not load.
  const okAv = u => typeof u === "string" && /^https:\/\/[a-z0-9.-]+\.(ggpht|googleusercontent)\.com\//.test(u) ? u : "";
  const avLatest = okAv((rows.slice().reverse().find(m => okAv(m.avatar)) || {}).avatar);
  const av = m => { const u = okAv(m.avatar) || avLatest, who = m.author || "ACAね";
    return `<span class="oav" aria-hidden="true">${esc([...who.replace(/^@/, "")][0] || "A")}${u ? `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>`; };
  let last = "", n = 0;
  const msgs = rows.map(m => { const ms = Date.parse(m.published_at), d = day(ms), tr = m.tr && m.tr[LANG];
    const head = d !== last ? `<div class="oday"><span>${esc(d)}</span></div>` : ""; last = d;
    const trHtml = tr && tr !== m.text ? `<details class="otr" ${trAll ? "open" : ""}><summary>🌐 ${esc(T("翻譯"))}</summary><p>${esc(tr)} <span class="tag">${esc(TR_BY[m.tr._by] || T("機器翻譯"))}</span></p></details>` : "";
    n++; return head + `<div class="omsg" data-at="${esc(m.published_at)}"><div class="otime num mute">${esc(hm(ms))}</div>${av(m)}<div class="obody"><p class="oline"><span class="oname">${esc(m.author || "ACAね")}</span><span class="oja" lang="ja">${esc(m.text)}</span></p>${trHtml}${playing(ms)}</div></div>`; }).join("");
  // (v73) The public Discord bot (invite it, or read the guide bot.html): below the newest message, where the tab opens
  const botCard = `<div class="botcard"><div><b>💬 ${esc(T("在 Discord 收到 ACAね 的發言"))}</b><div class="mute">${esc(T("貼到伺服器頻道，或用 /follow 私訊給自己。"))}</div></div><div class="bcbtn"><a class="bcinv" href="${BOT_INVITE}" target="_blank" rel="noopener">＋ ${esc(T("把 Bot 加到伺服器"))}</a><a href="${botUrl()}">${esc(T("Bot 說明"))}</a></div></div>`;
  box.innerHTML = `<details class="onote"><summary>${esc(T("只收錄 ZTMY TV 頻道帳號（ACAね）在聊天室的發言，保存 30 天。"))}</summary><p class="mute">${showPlaying() ? T("翻譯由 DeepL 等翻譯服務自動產生，僅供參考。「當時播放」是依時刻表推算的，可能和直播畫面差幾秒。") : T("翻譯由 DeepL 等翻譯服務自動產生，僅供參考。")}</p></details>` +
    (ownerCache.error ? `<p class="mute">${T("暫時讀不到 ACAね 的發言。")} <button id="orl">${esc(T("重新載入"))}</button></p>`
      : !rows.length ? `<p class="mute">${T("還沒有記錄到ACAね 的發言。（從開始記錄後才有，最多保存 30 天）")}</p>`
      : `<div class="obar"><span class="mute">${esc(T("{n} 則，由舊到新", { n }))}</span><button id="trall">🌐 ${esc(trAll ? T("收合全部翻譯") : T("展開全部翻譯"))}</button></div>${msgs}` +
        `<button id="trfab" class="${trAll ? "on" : ""}" aria-pressed="${trAll}" title="${esc(trAll ? T("收合全部翻譯") : T("展開全部翻譯"))}" aria-label="${esc(T("展開全部翻譯"))}">🌐</button>`) + botCard;
  $("jumps").querySelector("#trfab")?.remove();
  const translateButton = box.querySelector("#trfab");
  if (translateButton) $("jumps").prepend(translateButton);
  const rl = $("orl"); if (rl) rl.onclick = () => { ownerCache = null; renderOwner(); };   // (v72) the error is no longer a dead end
  // (v73) the same switch twice: a text button above the messages and a round 🌐 on the right, above ↓ (it was a wide
  // floating button on the left, over the start of every message)
  for (const id of ["trall", "trfab"]) { const ta = $(id); if (ta) ta.onclick = () => { trAll = !trAll; try { localStorage.setItem("ztmy_trall", trAll ? "1" : "0"); } catch (e) {} renderOwner(); }; }
  if (ownerJump && !(narrowChat() && chatOpen) && rows.length) { ownerJump = false; requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight)); }   // opening the tab shows the newest message
}
// New posts arrive without a reload: asked for every minute while this tab is on the screen, and at once when the page comes back
// from the background. Not while live chat covers it on a phone, and not while the reader has marked text in it.
let ownerBusy = false;
async function ownerTick() {
  if (tab !== "owner" || document.hidden || ownerBusy || !ownerCache || Date.now() - ownerCache.at < 60000 || (narrowChat() && chatOpen)) return;
  const marked = getSelection();
  if (marked && !marked.isCollapsed && $("owner").contains(marked.anchorNode)) return;
  const was = ownerCache;
  ownerBusy = true;
  try {
    const r = await fetch(WORKER + "/api/owner-messages", { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(r.status);
    const rows = await r.json();
    if (ownerCache !== was) return;
    ownerCache = { at: Date.now(), rows };
    if (tab === "owner" && (was.error || JSON.stringify(rows) !== JSON.stringify(was.rows))) redrawOwner();
  } catch (e) { was.at = Date.now(); }   // what is shown stays, and the next try is a minute later
  finally { ownerBusy = false; }
}
// Draws the posts again without moving the page: who sees the newest post gets the new one, anybody else stays at the post they
// are reading. Translations stay open or closed, and the keyboard focus stays where it was.
function redrawOwner() {
  const box = $("owner"), posts = () => [...box.querySelectorAll(".omsg")], post = at => posts().find(p => p.dataset.at === at);
  const before = posts(), newest = before.at(-1), atEnd = !newest || newest.getBoundingClientRect().bottom <= innerHeight + 40;
  const seen = before.find(p => p.getBoundingClientRect().bottom > 140), top = seen?.getBoundingClientRect().top;
  const open = new Map(before.filter(p => p.querySelector(".otr")).map(p => [p.dataset.at, p.querySelector(".otr").open])), note = box.querySelector(".onote")?.open;
  const f = document.activeElement, focus = f?.id === "trfab" || box.contains(f) ? { id: f.id, at: f.closest(".omsg")?.dataset.at, note: !!f.closest(".onote") } : null;
  ownerJump = atEnd;
  renderOwner();
  for (const p of posts()) { const d = p.querySelector(".otr"); if (d && open.has(p.dataset.at)) d.open = open.get(p.dataset.at); }
  if (note && box.querySelector(".onote")) box.querySelector(".onote").open = true;
  if (focus) (focus.id ? $(focus.id) : focus.at ? post(focus.at)?.querySelector("summary") : focus.note ? box.querySelector(".onote summary") : null)?.focus({ preventScroll: true });
  const now2 = !atEnd && seen && post(seen.dataset.at);
  if (now2) window.scrollBy(0, now2.getBoundingClientRect().top - top);
}
// "Playing then" under each message: shown to visitors only when data.json has "show_playing": true; edit mode always shows it, to check it before turning it on
const showPlaying = () => !PAUSE && (EDIT || (RAW && RAW.show_playing === true));
let ownerJump = false, trAll = (() => { try { return localStorage.getItem("ztmy_trall") === "1"; } catch (e) { return false; } })();
function render() {
  ({ next: renderNext, list: renderList, songs: renderSongs, cal: renderCal, fix: renderFix, owner: renderOwner })[tab](); renderStick();
}
function tick() { if (isLive) { qms = now(); if (tab === "next") renderNext(); if (tab === "list") markPlaying(); if (tab === "songs") tickSongs(); if (tab === "fix") markPlayingFix(); renderStick(); } if (EDIT) renderChecks(); viewersTick(); ownerTick(); }
/* ===== Viewer count (v60): the stream's concurrent viewers, read by the Worker every minute (v69; every 2 minutes late in a quota day) (GET /api/viewers), shown
   next to the player controls while the player is open. Visitors only read the Worker's copy: no YouTube quota is used. ===== */
let VIEW = { n: null, at: 0, paused: false, fetched: 0 };
async function loadViewers() {
  VIEW.fetched = Date.now();
  try { const j = await (await fetch(WORKER + "/api/viewers", { signal: AbortSignal.timeout(5000) })).json(); VIEW = { n: j.viewers, at: j.at || 0, paused: !!j.paused, fetched: VIEW.fetched }; } catch (e) {}
  showViewers();
}
function viewersTick() { if (watchOpen && Date.now() - VIEW.fetched > 60000) loadViewers(); else if (watchOpen) showViewers(); }
function showViewers() {
  for (const el of document.querySelectorAll(".wviewers")) {   // the bar above the player, or (v62: only) under a pinned player
    if (!watchOpen || VIEW.n == null || (playerPinned && el.id !== "pinv" && el.id !== "stk-vw")) { el.textContent = ""; continue; }
    if (el.id === "stk-vw") { el.textContent = "👁 " + VIEW.n.toLocaleString(LOCALE); continue; }   // (v71) phones: on the collapsed card's second line
    const age = Date.now() - VIEW.at, ago = age > 5 * 60e3 ? T("（{t} 前）", { t: cdn(age) }) : "";
    el.textContent = T("👁 {n} 人正在觀看", { n: VIEW.n.toLocaleString(LOCALE) }) + (VIEW.paused ? T("（人數暫停更新）") : ago);
    el.title = T("YouTube 回報的同時觀看人數，約每分鐘更新（當天 API 額度用得多時改為每 2 分鐘，快用完時暫停，留給聊天室翻譯）。"); }
}
// Recombines all data and redraws; called after every change to the records
function init() {
  let ov = null; try { ov = JSON.parse(localStorage.getItem("ztmy_anchor")); } catch (e) {}
  const P = getP();
  D = applyPatch(RAW, P, ov); ANCHOR0 = ov || RAW.anchor;
  // Rolling re-anchor: the latest pressed record (a video start, or a track sync) becomes the new reference point, so every record realigns the current position
  const cands = (P.o || []).map(o => ({ press: o.ms, v: o.v, start: o.ms }));
  (P.y || []).forEach(y => { const vv = D.videos.find(x => x.id === y.v), t = vv && vv.tracks[y.k]; if (t && t.start != null) cands.push({ press: y.ms, v: y.v, start: y.ms - t.start * 1000 }); });
  const last = cands.filter(c => c.press <= now() + 2000 && D.videos.some(v => v.id === c.v)).sort((x, y) => y.press - x.press)[0];
  const eff = last && last.press > Date.parse(ANCHOR0.start) ? { video_id: last.v, start: new Date(last.start).toISOString(), press: last.press } : null;
  StationUI.invalidate();
  build(D, eff || ov); D.effAnchor = eff;
  if (isLive) qms = now();
  if ($("nextlist")) delete $("nextlist").dataset.key;
  const miss = D.videos.filter(v => v.est).length;
  renderBanner(); renderFoot();
  render();
}
/* ===== Notices (yellow box) and footer disclaimers ===== */
function renderBanner() {
  let live = "";
  if (PAUSE) { const f = PAUSE.facts, got = [f.news ? T("新增 {n} 支新影片", { n: f.news }) : "", f.reorder ? T("順序有調整") : ""].filter(Boolean);
    live = `<div class="banner">${PAUSE.manual && !got.length ? T("電台公告了播放清單更新，確認前暫停顯示時刻表。")
      : T("電台的播放清單有變動，正在觀測中（最後更新 {t}）。{f}聽完一整圈、確認後會恢復時刻表。", { t: fmt(PAUSE.updated), f: got.length ? T("目前已確認：{x}。", { x: got.join(T("、")) }) : "" })}</div>`; }
  else if (LIVE?.provisional) live = `<div class="banner">${T("暫定時刻表：電台的播放清單有變動，目前的時間是依最新聽到的影片推算的。聽完一整圈後會換成完整的清單；只要有一支對不上，就會先收起來。")}</div>`;
  else if (LIVE) live = `<div class="banner">${T("電台更新了播放清單，目前顯示的是 {d} 確認後的新清單。", { d: fmt(LIVE.confirmed_at) })}</div>`;
  if (!EDIT) { $("banner").innerHTML = live; return; }   // the other notices are for the maintainer; visitors cannot do anything about them
  const ids = a => a.slice(0, 12).map(v => "#" + v.id).join(T("、")) + (a.length > 12 ? `…(${a.length})` : ""), out = [];
  const est = D.videos.filter(v => v.est), noTs = D.videos.filter(v => v.tracks.length > 1 && v.tracks.some(t => t.start == null));
  if (EDIT && !RAW.loop) out.push(T("data.json 裡沒有 \"loop\" 欄位，一輪總長無法套用（讀到的 loop = {v}）。", { v: RAW.loop }));
  if (est.length) out.push(T("有 {n} 支影片時長仍是估計值（{ids}），推算可能有誤。", { n: est.length, ids: ids(est) }) + (EDIT ? T("請到「補資料」補上。") : ""));
  if (noTs.length) out.push(T("有 {n} 支多曲影片的曲目起點不完整（{ids}），這些影片只能顯示到「哪一支影片」，無法指出是哪一首。", { n: noTs.length, ids: ids(noTs) }) + (EDIT ? T("公開影片可重跑 fetch_durations.py 自動抓取，其餘請到「補資料」補上。") : ""));
  const shortV = D.videos.filter(v => !v.est && !v.manual && v.duration < (RAW.short_warn_sec ?? 60));
  if (EDIT && shortV.length) out.push(T("有 {n} 支影片時長不到 {s} 秒（{ids}），可能抓到縮短版／預告而不是電台播的完整版，會讓後面全部對不上。請看 fetch_durations.py 的報告確認，或在「補資料」手動輸入正確時長。", { n: shortV.length, s: RAW.short_warn_sec ?? 60, ids: ids(shortV) }));
  const age = RAW.fetched_at ? (Date.now() - Date.parse(RAW.fetched_at)) / 864e5 : null;
  if (age != null && age > 30) out.push(T("YouTube API 資料已超過 30 天沒有更新（{d} 天）。依 YouTube API 政策需定期刷新，資料可能過時。", { d: Math.floor(age) }) + (EDIT ? T("請重跑 fetch_durations.py 並重新上傳。") : ""));
  if (EDIT && age == null) out.push(T("data.json 沒有 fetched_at（API 資料更新日期）。重跑一次 fetch_durations.py 就會寫入。"));
  $("banner").innerHTML = live + out.map(t => `<div class="banner">${t}</div>`).join("");
}
// The radio on YouTube (ZTMY TV "Station")
const STATION_ID = "2zKW4oyYVZM", STATION_URL = "https://www.youtube.com/watch?v=" + STATION_ID;
const CHAT_URL = "https://www.youtube.com/live_chat?is_popout=1&v=" + STATION_ID;
const chatSrc = () => `https://www.youtube.com/live_chat?v=${STATION_ID}&embed_domain=${encodeURIComponent(location.hostname)}${THEME === "dark" ? "&dark_theme=1" : ""}`;   // YouTube decides the final chat colours; this is only a hint
function applyTheme() {
  // Apply the chat theme only on the next open to preserve drafts and navigation history.
  THEME = resolveTheme(); document.documentElement.dataset.theme = THEME;
}
// "Watch the radio" row above the pinned card: a link to YouTube plus an optional embedded player.
// The player is only created after the visitor presses the button, so nothing is loaded from YouTube/Google before that.
let autoPinned = false;   // true when "Edit data" pinned the player itself (undone when leaving that tab)
let watchOpen = false, chatOpen = false, playerPinned = false;
let chatReturn = "next";
const narrowChat = () => innerWidth < 960;
// Wide windows always keep the player in the card; the switch in Settings is for narrow ones, where a pinned player covers part of the list.
const pinWanted = () => !narrowChat() || $("keepPlayer").checked;
function chatMode(open, narrow, current) {
  if (open) return "live";
  return narrow && current === "owner" ? "archive" : "off";
}
// Ordinary tab navigation, including shortcut 4, always opens the archive on narrow screens.
function navigateTab(b, live = false) {
  const nav = document.querySelector("nav");
  if (b.offsetLeft < nav.scrollLeft || b.offsetLeft + b.offsetWidth > nav.scrollLeft + nav.clientWidth)
    nav.scrollLeft = b.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2;
  if (tab === "next" && b.dataset.t !== tab && !$("qbox").hidden) $("qbtn").click();
  const previous = tab;
  if (b.dataset.t === "owner" && previous !== "owner") chatReturn = previous;
  tab = b.dataset.t;
  if (narrowChat() && (tab === "owner" || previous === "owner")) {
    chatOpen = tab === "owner" && live;
    renderWatch();
  }
  else if (chatEntry === "archive" && tab !== "owner") chatHistSync(false);
  if (tab !== "fix" && autoPinned) { autoPinned = false; playerPinned = false; renderWatch(); }
  document.querySelectorAll("nav button").forEach(x => { x.classList.toggle("on", x === b); if (x === b) x.setAttribute("aria-current", "page"); else x.removeAttribute("aria-current"); });   // (v72, F29)
  ["next", "list", "songs", "owner", "cal", "fix"].forEach(s => $(s).hidden = s !== tab); ownerJump = tab === "owner" && !(narrowChat() && chatOpen); render();
  if (narrowChat() && chatOpen) return alignChat();
  // Phones: the tabs sit at the bottom of the screen, so after switching, bring the top of the new tab into view if the page was scrolled past it
  const cs = getComputedStyle(document.documentElement), sec = tab === "next" && !$("schedule-tools").hidden ? $("schedule-tools") : $(tab);
  if (innerWidth < 760 && playerPinned) sec.scrollIntoView({block:"start"});
  else if (splitLook() && innerWidth < 960 && tab !== "next") sec.scrollIntoView({block:"start"});
  else if (sec.getBoundingClientRect().top < (parseFloat(cs.getPropertyValue("--stick-h")) || 0) + (parseFloat(cs.getPropertyValue("--navt")) || 0)) sec.scrollIntoView({ block: "start" });
}
function chatNav(id) {
  navigateTab(document.querySelector('nav button[data-t="' + id + '"]'), id === "owner");
}
function setChat(open) {
  if (narrowChat() && open && tab !== "owner") return chatNav("owner");
  if (narrowChat() && !open && tab === "owner") return chatNav(chatReturn);
  chatOpen = open;
  renderWatch();
  if (open) alignChat();
}
function alignChat() {
  requestAnimationFrame(() => {
    if (!chatOpen || $("stage").classList.contains("chatFocus")) return;
    const target = watchOpen && !playerPinned ? $("wplayer") : $("pinsent");
    target.scrollIntoView({block:"start"});
  });
}
// The input is inside a cross-origin frame. Measure the available viewport instead.
let chatMax = false, chatManual = false, chatRestored = false;
let chatHeight = 0, chatWidth = 0, chatRaf = 0, chatAlignTimer;
// Keyboard-free height per width, so rotating with the keyboard open still finds the full height of the new orientation.
const chatBase = new Map();
function chatViewport(width, height, viewport, baseline, frameFocused) {
  const zoomed = viewport && Math.abs(viewport.scale - 1) > 0.02;
  const available = !zoomed && viewport ? Math.round(viewport.height) : height;
  const loss = Math.max(height, frameFocused ? baseline : 0) - available;
  return {
    keyboard: !zoomed && width < 960 && loss >= 120,
    height: available,
    top: zoomed || !viewport ? 0 : Math.round(viewport.offsetTop)
  };
}
// One entry per mobile chat. Never push while an earlier back() is still in flight.
let chatHistPending = false, chatEntry = null, chatKeyboard = false;
const atChatEntry = () => history.state?.ztmyChat === "station-live";
function chatHistSync(active) {
  if (chatHistPending) return;
  if (active) {
    if (!atChatEntry()) history.pushState({ztmyChat: "station-live"}, "");
    chatEntry = "live";
    return;
  }
  if (!chatEntry || (chatEntry === "archive" && tab === "owner")) return;
  chatEntry = null;
  if (atChatEntry()) {
    chatHistPending = true;
    history.back();
  }
}
// Forward and reload restore a meaningful page without loading a third-party frame.
function restoreChatArchive() {
  chatEntry = "archive";
  navigateTab(document.querySelector('nav button[data-t="owner"]'));
}
function chatBack() {
  if (chatHistPending) {
    chatHistPending = false;
    chatHistSync(chatOpen && narrowChat());
    return;
  }
  if (atChatEntry()) {
    restoreChatArchive();
    return;
  }
  const previous = chatEntry;
  chatEntry = null;
  if (previous === "archive") {
    chatNav(chatReturn);
    document.querySelector('nav button[aria-current="page"]')?.focus({ preventScroll: true });
    return;
  }
  if (previous !== "live" || !chatOpen || !narrowChat()) return;
  const frame = $("wchat").querySelector("iframe");
  // Manual maximize is independent of typing. Moving focus consumes the keyboard step
  // even if the visual viewport is still animating on the next Back.
  if (chatKeyboard && frame && document.activeElement === frame) {
    $("chatLive").focus({ preventScroll: true });
    chatHistSync(true);
    syncChatViewport();
    return;
  }
  setChat(false);
  document.querySelector('nav button[aria-current="page"]')?.focus({ preventScroll: true });
}
function syncChatViewport() {
  const stage = $("stage"), pin = $("pin"), button = $("chatMax");
  if (!button) return;
  const active = chatOpen && narrowChat();
  chatHistSync(active);
  const was = stage.classList.contains("chatFocus");
  if (!active) chatHeight = 0;
  else if (!chatHeight || chatWidth !== innerWidth) chatHeight = chatBase.get(innerWidth) || 0;
  chatWidth = innerWidth;
  if (!active) chatManual = false;
  // Only touch layouts need a saved height for keyboards that resize the whole page.
  const vp = chatViewport(innerWidth, innerHeight, window.visualViewport, chatHeight,
    matchMedia("(pointer: coarse)").matches && document.activeElement === $("wchat").querySelector("iframe"));
  chatKeyboard = active && vp.keyboard;
  if (active && !vp.keyboard) chatBase.set(innerWidth, chatHeight = innerHeight);
  if (!active || !vp.keyboard) chatRestored = false;
  chatMax = active && (chatManual || (vp.keyboard && !chatRestored));
  const focus = active && (chatMax || vp.keyboard);
  if (focus || !active) {
    clearTimeout(chatAlignTimer);
    chatAlignTimer = null;
  }
  stage.classList.toggle("chatFocus", focus);
  stage.classList.toggle("chatMax", chatMax);
  stage.classList.toggle("chatWideKeys", focus && !chatMax && innerWidth >= 560 && vp.height < 460);
  if (focus) {
    stage.style.setProperty("--chat-height", vp.height + "px");
    stage.style.setProperty("--chat-top", vp.top + "px");
    if (chatMax) stage.style.setProperty("--chat-tools", $("chatTools").offsetHeight + "px");
    // Keep the bottom of the chat, where its input is, on screen without replacing either iframe:
    // maximized hides the player; restored shows it whole when it fits and trims its top on very short screens.
    pin.scrollTop = pin.scrollHeight;
  } else if (was) {
    stage.style.removeProperty("--chat-height");
    stage.style.removeProperty("--chat-top");
    stage.style.removeProperty("--chat-tools");
    pin.scrollTop = 0;
    if (active) alignChat();
  }
  // Chrome may pan the page again while the keyboard finishes closing.
  if (active && !focus && (was || chatAlignTimer)) {
    clearTimeout(chatAlignTimer);
    chatAlignTimer = setTimeout(() => {
      chatAlignTimer = null;
      if (chatOpen && narrowChat()) alignChat();
    }, 160);
  }
  const label = T(chatMax ? "還原聊天室" : "放大聊天室");
  button.title = label;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-pressed", String(chatMax));
}
function queueChatViewport() {
  if (!chatOpen || !narrowChat() || chatRaf) return;
  chatRaf = requestAnimationFrame(() => { chatRaf = 0; syncChatViewport(); });
}
function mountChat(pin) {
  pin.insertAdjacentHTML("beforeend", `
    <div id="mcSpace" hidden></div>
    <div id="chatTools" hidden>
      <button id="chatLive"></button><button id="chatArchive"></button>
      <button id="chatMC" aria-controls="mcSpace" aria-pressed="false">MC</button>
      <button id="chatMax" aria-controls="wchat">${icon("expand")}${icon("restore")}</button>
      <a id="chatOut" href="${CHAT_URL}" target="_blank" rel="noopener noreferrer">${icon("out")}</a>
      <button id="chatExit">${icon("close")}</button>
    </div>
    <div id="wchat" class="wchat" hidden></div>`);
  $("chatExit").onclick = () => {
    setChat(false);
    const target = narrowChat() ? 'nav button[aria-current="page"]' : '#watch [data-w="chat-open"]';
    document.querySelector(target)?.focus();
  };
  $("chatMax").onclick = () => {
    chatRestored = chatMax;
    chatManual = !chatMax;
    syncChatViewport();
  };
  // Keep the active mobile button focusable without reopening the frame.
  $("chatLive").onclick = () => { if (!chatOpen) setChat(true); };
  $("chatArchive").onclick = () => {
    chatOpen = false;
    renderWatch();
    ownerJump = true;
    renderOwner();
  };
  $("chatMC").onclick = e => {
    $("mcSpace").hidden = !$("mcSpace").hidden;
    e.currentTarget.setAttribute("aria-pressed", String(!$("mcSpace").hidden));
  };
}
function renderChatBody(box) {
  if (!chatOpen) { document.querySelector("#chatTools .chatfb")?.remove(); return box.replaceChildren(); }
  // The link stays visible because a blocked frame cannot be detected from here.
  if (!box.querySelector("iframe")) box.innerHTML = `<p class="chatfb"><span></span> <a target="_blank" rel="noopener noreferrer"></a></p><iframe src="${chatSrc()}" title="ZTMY TV chat"></iframe>`;
  chatFallback(box);
}
function chatFallback(box) {
  const p = box.querySelector(".chatfb") || document.querySelector("#chatTools .chatfb"); if (!p) return;
  p.firstChild.textContent = T("聊天室沒有顯示？");
  p.lastChild.textContent = T("到 YouTube 看聊天室");
  // Phones open the watch page, where the YouTube app shows the chat.
  p.lastChild.href = narrowChat() ? STATION_URL : CHAT_URL;
  // Wide screens: beside "Live chat", so the chat itself gets that line. Only this line moves, never the frame.
  if (narrowChat() ? p.parentNode === $("chatTools") : p.parentNode === box) narrowChat() ? box.prepend(p) : $("chatLive").after(p);
}
function layoutChat() {
  const mode = chatMode(chatOpen, narrowChat(), tab);
  const stage = $("stage");
  stage.classList.toggle("conversation", mode !== "off");
  stage.classList.toggle("chatLive", mode === "live");
  $("chatTools").hidden = mode === "off";
  $("chatLive").textContent = T("即時聊天");
  $("chatLive").disabled = !narrowChat();
  $("chatArchive").textContent = T("ACAね 發言");
  $("chatLive").setAttribute("aria-pressed", String(chatOpen));
  $("chatArchive").setAttribute("aria-pressed", String(!chatOpen));
  $("mcSpace").textContent = T("MC 字幕預留區");
  for (const [id, label] of [["chatMC","預覽 MC 字幕位置"],["chatExit","關閉聊天室"],["chatOut",narrowChat() ? "到 YouTube 收看電台" : "開啟聊天室（新視窗）"]]) {
    $(id).title = T(label);
    $(id).setAttribute("aria-label", T(label));
  }
  const item = document.querySelector('nav button[data-t="owner"]');
  if (narrowChat()) item.textContent = T("聊天");
  else item.textContent = T("ACAね in chat");
  $("chatOut").href = narrowChat() ? STATION_URL : CHAT_URL;
  chatFallback($("wchat"));
  $("compactSong").disabled = mode !== "off";
}
let watchMode = localStorage.getItem("ztmy_private") === "1" ? "nc" : "acc";
function openStation() {
  watchOpen = true;
  autoPinned = false;
  playerPinned = pinWanted();
  renderWatch();
}
function icon(name) {
  const paths = {
    time: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
    settings: "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    close: "M6 6l12 12M6 18L18 6",
    chat: "M4 4h16v13H9l-5 4zM8 9h8m-8 4h5",
    play: "M6 4v16l13-8z", out: "M8 16L20 4m-9 0h9v9M6 6H4v14h14v-2",
    position: "M3 5h18v14H3zM14 5v14",
    expand: "M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5",
    restore: "M4 9h5V4M20 9h-5V4M9 20v-5H4M15 20v-5h5"
  };
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
// Keep the iframe mounted. Compact after 40px and expand only at the original edge.
// The sentinel is measured on layout changes, not on every scroll.
let shrinkY = null, shrinkRaf = 0;
function shrinkMeasure() { const pin = $("pin"), ps = $("pinsent"); if (!pin || !ps) return; shrinkY = ps.getBoundingClientRect().top + scrollY - (parseFloat(document.documentElement.style.getPropertyValue("--navt")) || 0); }
function onShrinkScroll() { if (!shrinkRaf) shrinkRaf = requestAnimationFrame(() => { shrinkRaf = 0; updateShrink(true); }); }
function updateShrink(fromScroll) {
  const pin = $("pin"), ps = $("pinsent"); if (!pin || !ps) return;
  if (fromScroll !== true || shrinkY == null) shrinkMeasure();
  const was = pin.classList.contains("shrunk");
  const mobile = innerWidth < 760;
  const free = !$("stage").classList.contains("conversation") && pin.classList.contains("hasp") && innerHeight > 510;
  // Phones: only the video is pinned (style.css). The one-line card shows once the card has scrolled away under the video.
  if (mobile) {
    const on = free && $("compactSong").getBoundingClientRect().top <= $("wplayer").getBoundingClientRect().bottom + 1;
    if (was !== on) pin.classList.toggle("shrunk", on);
    $("program").style.paddingTop = "";
    return;
  }
  // Wide split looks put the list beside the card, so shrinking only hides information.
  const sync = $("stk-sync");
  const can = free && !(sync?.open && !sync.hidden && !sync.closest("[hidden]")) && splitLook() && innerWidth < 960;
  const on = can && shrinkY != null && scrollY > shrinkY + (was ? 0 : 40);
  if (was === on && fromScroll === true) return;
  const y = scrollY;
  if (on && !was) pin.dataset.h0 = pin.offsetHeight;
  pin.classList.toggle("shrunk", on);
  if (!on) delete pin.dataset.h0;
  const lost = on ? Math.max(0, Number(pin.dataset.h0) - pin.offsetHeight) : 0;
  $("program").style.paddingTop = on ? lost + "px" : "";
  // Near the end of the page the smaller card shortens it for a moment and the browser moves up: go back.
  if (on && !was && scrollY < y) window.scrollTo(0, y);
}
function renderWatch() {
  const w = $("watch"), pin = $("pin"); if (!w || !pin) return;
  // Build the skeleton once; the player and chat iframes live in their own boxes so toggling one never reloads the other
  if (!w.querySelector(".wbar")) w.innerHTML = '<div class="wbar"></div>';
  if (!$("wchat")) mountChat(pin);
  layoutChat();
  chatSync();
  if (!$("wplayer")) { const p = document.createElement("div"); p.id = "wplayer"; p.className = "wbox"; p.hidden = true; pin.appendChild(p); }
  // Preserve an active iframe when the browser supports state-preserving DOM moves.
  const pinned = watchOpen && playerPinned, dest = pinned ? pin : w;
  const moved = $("wplayer").parentNode !== dest;
  const needsReload = moved && !dest.moveBefore;
  if (needsReload) dest.appendChild($("wplayer"));
  else if (moved) dest.moveBefore($("wplayer"), null);
  // (v61) a pinned player takes the viewer count with it: the bar above stays at the top of the page and scrolls away
  let pv = $("pinv"); if (!pv) { pv = document.createElement("div"); pv.id = "pinv"; pv.className = "wviewers mute"; } if (pinned) $("wplayer").after(pv); else if (pv.parentNode) pv.remove();
  pin.classList.toggle("hasp", pinned); updateMini(); updateShrink();
  const wb = (key, symbol, label, caption = label) =>
    `<button data-w="${key}" aria-label="${esc(label)}" title="${esc(label)}">${icon(symbol)}<span class="wlab">${esc(caption)}</span></button>`;
  const link = `<a href="${STATION_URL}" target="_blank" rel="noopener noreferrer" aria-label="${esc(T("到 YouTube 收看電台"))}">${icon("out")}YouTube</a>`;
  const play = watchOpen ? wb("close","close",T("關閉播放器"),T("關閉")) : splitLook() ? "" : wb("open","play",T("收看電台"));
  const chat = chatOpen ? wb("chat-close","chat",T("關閉聊天室")) :
    wb("chat-open","chat",T("在這裡顯示聊天室"),T("聊天室"));
  w.querySelector(".wbar").innerHTML = play + chat + link + (watchOpen ? '<span class="wviewers mute"></span>' : "");
  if (watchOpen) { if (Date.now() - VIEW.fetched > 60000) loadViewers(); else showViewers(); }
  StationUI.cover(watchOpen);
  if ($("stage").classList.contains("conversation")) $("compactSong").hidden = false;
  if (D && (pinned || chatOpen || tab === "owner")) StationUI.refresh();
  const pb = $("wplayer"), cb = $("wchat");
  pb.hidden = !watchOpen; cb.hidden = !chatOpen;
  if (watchOpen && (needsReload || pb.dataset.mode !== watchMode || !pb.querySelector("iframe, #ytp"))) { pb.dataset.mode = watchMode; createPlayer(pb, watchMode); }
  if (!watchOpen && pb.innerHTML) { closePlayer(); pb.innerHTML = ""; delete pb.dataset.mode; }
  renderChatBody(cb);
  syncChatViewport();
  setHead();
  updateShrink();
}
const REPO = "https://github.com/CozmoxJC/ZTMY-Station_SongTracker";
function renderFoot() {   // the first line stays visible; the other notes fold into "About this site"
  $("foot").innerHTML = `<p>${T("粉絲自製的非官方網站，與ずっと真夜中でいいのに。（ZUTOMAYO）及其相關單位、YouTube 無關。")} <span id="ver">${VERSION}</span></p>
  <details><summary>${T("說明與聲明")}</summary>
  <p>${T("這是依電台播放順序與影片時長「推算」的時間表，不是即時資料。播放延遲、記錄誤差與部分時長為估計值，可能有數秒到數分鐘的誤差，請以 YouTube 實際播放為準。")}</p>
  <p>${T("影片資料來自 YouTube Data API（最後更新：{d}）。網站會向公開時間伺服器校正時間，字型來自 Google Fonts。", { d: RAW.fetched_at ? esc(RAW.fetched_at.slice(0, 10)) : T("未記錄") })}</p>
  <p>${T("◆／「電台限定」＝只有電台播放、YouTube 頻道沒有公開的影片（時長與曲目起點只能靠記錄取得）。")}</p>
  <p>${T("一般模式會載入 YouTube 縮圖，隱私模式使用本站圖片。播放器和聊天室按下後才載入。")}</p>
  <p>${T("發現錯誤或有建議：{i}", { i: `<a href="${REPO}/issues" target="_blank" rel="noopener">GitHub Issues</a>` })}<br>${T("原始碼與更新紀錄：{r}", { r: `<a href="${REPO}" target="_blank" rel="noopener">GitHub</a>` })}</p></details>
  ${EDIT ? `<p>${T("編輯模式：你的記錄只存在這個瀏覽器，清除瀏覽資料就會消失，請定期用「備份紀錄」下載。")} <button id="exitEdit">${T("離開編輯模式")}</button></p>` : ""}`;
}

// Exports the current result as data.json (durations, track starts, total length) to overwrite the file in the project
function exportData() {
  // data.json exactly as it was loaded, plus only what was edited in "Edit data": track lists and track starts, and lengths typed
  // in by hand (or derived from records for a video whose length data.json does not have). Not exported: the radio-measured
  // lengths the page uses (data.json already has them in radio_duration) and the anchor. The anchor in data.json is broadcast
  // time measured by the observer page; a press on this page is screen time, delay included, and used to replace it.
  const E = JSON.parse(JSON.stringify(RAW0)), P = getP();   // data.json as published, never the observer's live list
  E.videos.forEach(v => {
    if (P.tr && P.tr[v.id]) v.tracks = JSON.parse(JSON.stringify(P.tr[v.id]));
    v.tracks.forEach((t, k) => { const s = P.t && P.t[v.id + "." + k]; if (s != null) t.start = s; });
    if (P.d && P.d[v.id] > 0) v.duration = P.d[v.id];
    else if (P.d && P.d[v.id] === -1) v.duration = null;
    else if (!(v.duration > 0)) { const cur = D.videos.find(x => x.id === v.id); if (cur && cur.solved) v.duration = cur.duration; }
  });
  if (P.loop) E.loop = P.loop;
  if (P.rv && P.rv.length) E.review = (E.review || []).concat(P.rv.filter(r => !(E.review || []).some(x => x.video === r.video && Math.abs(x.at - r.at) <= 10)));   // to-check answers: the observer stops asking
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(E, null, 1)], { type: "application/json" })); a.download = "data.json"; a.click();
}
// What the page does on load: bind buttons, read data.json, start the per-second update and clock sync
// Updates the fixed texts (tab names, buttons, title) for the chosen language; also called when the time zone changes and the language is "Auto"
function applyLang() {
  const pref = urlLang() || localStorage.getItem("ztmy_lang") || "auto";
  setUrlLang(pref); $("bbtn").href = botUrl();
  LANG = wantLang();
  if (!I18N[LANG] && LANG !== "zh-TW") { loadLang(LANG).then(() => { applyLang(); if (RAW) { init(); tick(); } }); }   // not downloaded yet: redraw once it arrives
  LOCALE = { "zh-TW": "zh-TW", "zh-CN": "zh-CN", en: "en-US", ja: "ja-JP", ko: "ko-KR" }[LANG] || "en-US";
  document.documentElement.lang = LANG; document.title = T("ZTMY TV 電台時刻表");
  // (v73) phones show the title on two lines, "ZTMY TV" and the rest (.hrest) smaller below it (style.css)
  const h = document.querySelector("h1"), hr = h && h.querySelector(".hrest"), full = T("ZTMY TV 電台時刻表");
  if (h && h.firstChild) { const cut = full.startsWith("ZTMY TV ") && hr; h.firstChild.nodeValue = cut ? "ZTMY TV " : full + " "; if (hr) hr.textContent = cut ? full.slice(8) + " " : ""; }
  [["next", "接下來"], ["list", "全曲目"], ["songs", "找曲目"], ["owner", "ACAね in chat"], ["cal", "校準"], ["fix", "補資料"]].forEach(([t, k]) => { const b = document.querySelector(`nav button[data-t="${t}"]`); if (b) b.innerHTML = esc(T(k)).replace(" in chat", '<span class="nl"> in chat</span>'); });   // (v65) " in chat" can drop on phones in edit mode (6 tabs)
  // (v77) Shortcut hints: a tooltip on the first four tabs, also announced to screen readers.
  ["next", "list", "songs", "owner"].forEach((t, i) => { const b = document.querySelector(`nav button[data-t="${t}"]`); if (!b) return; b.title = `${b.textContent} (${i + 1})`; b.setAttribute("aria-keyshortcuts", String(i + 1)); });
  $("live").textContent = T("回到現在"); $("qgo").textContent = T("預覽節目表"); dtLabel("dt");
  $("quickLang").innerHTML = [["auto", T("自動（依時區）")], ["zh-TW", "繁體中文"], ["zh-CN", "简体中文"], ["en", "English"], ["ja", "日本語"], ["ko", "한국어"]].map(([v, l]) => `<option value="${v}" ${v === pref ? "selected" : ""}>${l}</option>`).join("");
  $("langShort").textContent = {"zh-TW":"繁中","zh-CN":"简中",ja:"日本語",en:"EN",ko:"한국어"}[LANG];
  const hs = $("hfmt"); if (hs) { hs.setAttribute("aria-label", T("時間格式")); hs.innerHTML = [["24", "24 小時制"], ["12", "12 小時制（上午／下午）"]].map(([v, k]) => `<option value="${v}" ${(HOUR12 ? "12" : "24") === v ? "selected" : ""}>${T(k)}</option>`).join(""); }
  const ns = $("navpos"); if (ns) { const np = navPos(); ns.setAttribute("aria-label", T("分頁列位置")); ns.innerHTML = [["bottom", "底部"], ["top", "頂部"]].map(([v, k]) => `<option value="${v}" ${v === np ? "selected" : ""}>${T(k)}</option>`).join(""); }
  tzMenu(); if ($("tzq")) $("tzq").placeholder = T("輸入國家或城市，例如：日本、Paris");
  for (const b of $("looks").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.look === lookPref());
  const ts = $("theme"); if (ts) { const tp = localStorage.getItem("ztmy_theme") || (splitLook() ? (lookPref() === "player" ? "light" : "dark") : "auto"); ts.setAttribute("aria-label", T("深色／淺色"));
    ts.innerHTML = lookPref() === "obs" ? `<option selected>${esc(T("深色（這個風格只有深色）"))}</option>`   // (v72, F16)
      : [["auto", "自動（依裝置）"], ["dark", "深色"], ["light", "淺色"]].map(([v, k]) => `<option value="${v}" ${v === tp ? "selected" : ""}>${T(k)}</option>`).join(""); }
  if ($("stk-nl")) {
    $("stk-nl").textContent = T("校正"); $("stk-s").textContent = T("秒"); $("stk-0").textContent = T("歸零"); $("stk-fl").textContent = T("微調"); $("stk-hl").textContent = T("和直播不同步？"); $("stk-rl").textContent = T("播的是別部影片？"); reportState();
    $("stk-min").textContent = localStorage.getItem("ztmy_stk_min") === "1" ? T("展開") : T("收合");
    // Most visitors need nothing: the delay is taken off automatically. The buttons need someone who can hear the switch; fine-tune works without knowing the songs
    $("syncHelpLabel").textContent = T("如何校準？");
    $("stk-hint").innerHTML = `<p>${esc(T("網站已自動扣掉直播延遲（打開這裡的播放器會量實際延遲），大多數時候不用自己對時。只有用其他裝置收看、時間還是差好幾秒時，才需要下面的工具。"))}</p><p>${esc(T("認得目前播的歌：在電台換歌（或換影片）的瞬間，網頁上已經顯示新的那首，就按「剛換到這首／這支」；網頁上還停在上一首，就按「剛換到下一首／下一支」。"))}</p><p>${esc(T("不熟歌單：用「微調」，＋讓網頁快一點、−讓網頁慢一點，調到和直播一致為止。"))}</p>`;
  }
  // Header buttons and the labels inside the settings panel (elements with data-i18n hold their original Chinese text as the key).
  // Not data-k: that is the track index on the buttons of "Edit data" and the rows of "All tracks", which this used to overwrite.
  // Icon + label; on phones only the icon shows (the label stays as the button's name for screen readers and as a tooltip)
  const hb = (id, icon, label, tip) => { $(id).innerHTML = `${icon} <span class="lbl">${esc(label)}</span>`; $(id).title = tip || label; $(id).setAttribute("aria-label", label); };
  hb("qbtn", icon("time"), T("選擇時間"));
  hb("timebtn", icon("time"), T("時間設定"));
  hb("sbtn", icon("settings"), T("設定"));
  for (const id of ["dismiss", "tdismiss"]) {
    $(id).innerHTML = icon("close");
    $(id).setAttribute("aria-label", T("關閉"));
  }
  $("tzq").setAttribute("aria-label", T("時區"));
  document.querySelectorAll("[data-i18n]").forEach(e => e.textContent = T(e.dataset.i18n));
  renderWatch();
  showClk();
}
async function main() {
  // The "Up next" tab and the pinned "Now playing" row: created by the script, no need to edit index.html
  NUDGE_S = +localStorage.getItem("ztmy_nudge") || 0;
  const nb = document.createElement("button"); nb.dataset.t = "next"; nb.setAttribute("aria-current", "page"); nb.textContent = T("接下來"); const oldNow = document.querySelector('nav button[data-t="now"]'); if (oldNow) oldNow.remove(); const oldSec = $("now"); if (oldSec) oldSec.remove();
  document.querySelector('nav button[data-t="list"]').before(nb); nb.classList.add("on");
  const ns = document.createElement("section"); ns.id = "next"; ns.hidden = false; $("list").before(ns);
  const setNextN = n => { localStorage.setItem("ztmy_nextN", n); const bx = $("nextlist"); if (bx) delete bx.dataset.key; renderNext(); };
  ns.addEventListener("input", e => { if (e.target.id === "nextN") { const n = parseInt(e.target.value); if (n >= 1) setNextN(Math.min(n, D.videos.length - 1)); } });
  ns.addEventListener("click", e => { if (e.target.id === "nextAll") { $("nextN").value = D.videos.length - 1; setNextN(D.videos.length - 1); } });
  const st = document.createElement("div"); st.id = "stick"; st.className = "now"; st.hidden = true;
  // #pin stays at the top while scrolling: the "Now playing" card and (when open and pinned) the player, so you can watch while recording times
  const pin = document.createElement("div"); pin.id = "pin"; pin.append(st); document.querySelector("nav").before(pin);
  const wt = document.createElement("div"); wt.id = "watch"; wt.className = "watch"; pin.before(wt);
  StationUI.mount(pin);
  window.visualViewport?.addEventListener("resize", queueChatViewport);
  window.visualViewport?.addEventListener("scroll", queueChatViewport);
  addEventListener("resize", queueChatViewport);
  const srn = document.createElement("div"); srn.id = "srnow"; srn.className = "sr-only"; srn.setAttribute("aria-live", "polite"); document.body.appendChild(srn);
  const ps = document.createElement("div"); ps.id = "pinsent"; pin.before(ps); addEventListener("scroll", onShrinkScroll, { passive: true }); addEventListener("resize", () => updateShrink());
  if (window.ResizeObserver) new ResizeObserver(() => { document.documentElement.style.setProperty("--stick-h", pin.offsetHeight + "px"); if (pin.classList.contains("shrunk")) updateShrink(); }).observe(pin);
  // The card's own height: on short windows the video beside the list leaves this much room
  if (window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty("--card-h", st.offsetHeight + "px")).observe(st);
  addEventListener("scroll", headScroll, { passive: true }); addEventListener("resize", () => { setHead(); headScroll(); });
  const top = document.querySelector("header.top");
  top.addEventListener("focusin", () => { setHead(false); });
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => setHead()); ro.observe(top); ro.observe(wt); }
  if (window.matchMedia) window.matchMedia("(min-width:760px)").addEventListener?.("change", () => renderWatch());
  window.matchMedia("(min-width:960px)").addEventListener("change", () => {
    autoPinned = false; playerPinned = watchOpen && pinWanted();
    if (narrowChat() && chatOpen && tab !== "owner") return chatNav("owner");
    renderWatch();
    if (chatOpen) alignChat();
  });
  wt.onclick = e => {
    const b = e.target.closest("button[data-w]");
    if (!b) return;
    const k = b.dataset.w;
    if (k === "open") return openStation();
    if (k === "close") watchOpen = playerPinned = autoPinned = false;
    else return setChat(k === "chat-open");
    renderWatch();
  };
  // Card controls: the next name and the delay are always shown; the sync tools (the two sync buttons and ±1/±5) fold under "Time doesn't match?", since most visitors never need them
  st.innerHTML = '<div id="stk-card"><div id="cardHead" hidden><span class="tag" id="cardTag"></span><button type="button" id="cardClock" class="num" aria-haspopup="dialog" aria-controls="timeset"><span id="cardTime"></span> <small id="cardZone"></small></button></div><div id="cardBody"></div></div><div id="stk-band" hidden></div><div id="stk-trk" class="mute" hidden></div><div class="nudge mute"><div class="nxrow"><div id="stk-nx" class="mute"></div><span id="stk-vw" class="wviewers mute"></span></div><div class="finerow"><details id="stk-sync"><summary><span id="stk-hl"></span><span id="stk-ck" class="unk"></span><span id="stk-nv" hidden> · <span id="stk-nl"></span> <b id="stk-n">0</b> <span id="stk-s"></span></span></summary><div id="stk-dl" class="mute"></div><div class="syncrow"><button data-n="sync-cur" id="stk-sc"></button><button data-n="sync-next" id="stk-sn"></button></div><div class="fine"><span id="stk-fl"></span> <button data-n="-5">−5</button><button data-n="-1">−1</button><button data-n="1">+1</button><button data-n="5">+5</button><button data-n="0" id="stk-0"></button></div><div id="stk-rp" class="fine"><span id="stk-rl"></span> <button type="button" data-n="report" id="stk-rb"></button> <span id="stk-rs" role="status"></span></div><details id="syncHelp"><summary id="syncHelpLabel"></summary><div id="stk-hint" class="hint"></div></details></details><button data-n="min" id="stk-min"></button></div></div><div id="stk-ring" hidden></div>';
  $("chatSync").onclick = () => chatSync(!chatSyncOpen);
  $("stk-sync").ontoggle = () => {
    updateShrink();
    if ($("stk-sync").open && innerWidth < 960) {
      $("stk-sync").scrollIntoView({block:"nearest"});
    }
  };
  st.onclick = e => { if (e.target.closest("button[data-live]")) {
      $("live").click();
      // The card is redrawn without this button: keep focus on the card's clock or the current tab.
      ($("cardHead").hidden ? document.querySelector('nav button[aria-current="page"]') : $("cardClock"))?.focus({ preventScroll: true });
      return; } const b = e.target.closest("button[data-n]");
    if (!b && innerWidth < 760 && st.classList.contains("min") && !e.target.closest("a,details")) { localStorage.setItem("ztmy_stk_min", "0"); applyLang(); renderStick(); updateShrink(); return; }   // (v71) phones: tap the collapsed card to open it
    if (!b) return;
    if (b.dataset.n === "report") { reportWrong(); return; }
    if (b.dataset.n === "untrack") { selSong = null; if ($("q")) updateSongs(); renderStick(); return; }   // (v72, F21)
    if (b.dataset.n === "min") { $("stk-sync").open = false; localStorage.setItem("ztmy_stk_min", localStorage.getItem("ztmy_stk_min") === "1" ? "0" : "1"); applyLang(); renderStick(); updateShrink(); return; }
    if (b.dataset.n === "sync-cur" || b.dataset.n === "sync-next") {   // one-tap alignment (per-browser nudge, like ±1/±5); the visitor says which video just started, so both directions work
      if (!ready()) return; const L = locate(now());
      const sg = syncSeg(L), d = Math.round(b.dataset.n === "sync-cur" ? sg.cur - L.within : sg.next - L.within);   // card already on the new song/video -> move back; card still on the previous one -> move forward
      if (Math.abs(d) > 180) { alert(T("差距超過 3 分鐘（{d} 秒），可能按錯按鈕了。請在電台剛換影片的瞬間再按一次，或用 ±1／±5 手動調整。", { d: Math.abs(d) })); return; }
      ANCH.ms -= d * 1000; NUDGE_S += d; localStorage.setItem("ztmy_nudge", NUDGE_S); tick(); return; }
    const d = +b.dataset.n; if (d === 0) { ANCH.ms += NUDGE_S * 1000; NUDGE_S = 0; } else { ANCH.ms -= d * 1000; NUDGE_S += d; } localStorage.setItem("ztmy_nudge", NUDGE_S); tick(); };
  $("fix").addEventListener("toggle", e => { if (e.target.id === "fixrecs") fixRecsOpen = e.target.open; }, true);
  const vs = document.querySelector("h1 small"), showVer = () => { if (vs) { vs.textContent = VERSION; vs.hidden = !EDIT; } };   // the version number is for the maintainer
  calcEdit(); document.body.classList.toggle("edit", EDIT); showVer();
  // Edit mode on / off (remembered in this browser): Ctrl+Shift+E then "ztmy" within 5 s, or 5 taps on the version number in the footer
  let edSeq = null;
  addEventListener("keydown", e => {
    if (e.ctrlKey && e.shiftKey && !e.altKey && (e.key === "E" || e.key === "e")) { e.preventDefault(); edSeq = { at: Date.now(), s: "" }; return; }
    if (!edSeq || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    if (Date.now() - edSeq.at > 5000) { edSeq = null; return; }
    edSeq.s += e.key.toLowerCase(); if (!"ztmy".startsWith(edSeq.s)) { edSeq = null; return; }
    if (edSeq.s === "ztmy") { e.preventDefault(); edSeq = null; setEdit(!EDIT); } });
  let verTaps = [];
  // "Leave edit mode" button
  // "The radio is playing this one now": copies the time and opens the workflow that places the video in the loop
  $("banner").addEventListener("click", e => { const b = e.target.closest("button[data-newv]"); if (!b) return; const t = new Date().toISOString();
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.resolve()).catch(() => {}); window.open("https://github.com/CozmoxJC/ZTMY-Station_SongTracker/actions/workflows/place-new-video.yml", "_blank", "noopener"); alert(T("已複製時間 {t}。接著在開啟的 GitHub 頁面按「Run workflow」，填入 YouTube ID「{id}」和這個時間（若不是剛開始播，也要填已播秒數）。", { t, id: b.dataset.newv })); });
  $("foot").addEventListener("click", e => { if (e.target.id === "exitEdit") { setEdit(false); return; }
    if (e.target.id === "ver") { const t = Date.now(); verTaps = verTaps.filter(x => t - x < 3000).concat(t); if (verTaps.length >= 5) { verTaps = []; setEdit(!EDIT); } } });
  // Place the scroll actions beside the tab strip on small screens.
  const nav = document.querySelector("nav");
  const rail = document.createElement("div");
  rail.id = "navRail";
  nav.before(rail);
  rail.append(nav);
  const jumps = document.createElement("div");
  jumps.id = "jumps";
  rail.append(jumps);
  // Floating "back to top" button, shown after scrolling down
  const tp = document.createElement("button"); tp.id = "totop"; tp.hidden = true; tp.textContent = "↑"; tp.title = T("回到頂端"); tp.setAttribute("aria-label", T("回到頂端")); jumps.appendChild(tp);
  tp.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });
  const mb = document.createElement("div"); mb.id = "minibar"; mb.hidden = true; mb.setAttribute("role", "button"); document.body.appendChild(mb);
  mb.onclick = () => $("pin").scrollIntoView({ behavior: "smooth", block: "start" });
  if (window.IntersectionObserver) new IntersectionObserver(es => { const e = es.at(-1); cardSeen = e.isIntersecting || e.boundingClientRect.top > 0; updateMini(); }).observe(st);
  addEventListener("resize", updateMini);
  // and "to the bottom" (above it), shown while more than a screen is left below
  const bt = document.createElement("button"); bt.id = "tobottom"; bt.hidden = true; bt.textContent = "↓"; jumps.appendChild(bt);
  // A mobile collapse changes the scroll range and can interrupt a smooth jump.
  bt.onclick = () => window.scrollTo({ top: document.documentElement.scrollHeight,
    behavior: innerWidth < 760 && watchOpen && playerPinned ? "instant" : "smooth" });
  // (v72, F19) ↑ after one screen of scrolling
  const floatBtns = () => { tp.hidden = window.scrollY < innerHeight; tp.title = T("回到頂端"); tp.setAttribute("aria-label", tp.title);
    // ↓ on every tab (the maintainer's choice, 12-10)
    bt.hidden = window.scrollY + innerHeight > document.documentElement.scrollHeight - 400; bt.title = T("到最底部"); bt.setAttribute("aria-label", bt.title); };
  addEventListener("scroll", floatBtns, { passive: true }); addEventListener("resize", floatBtns); setTimeout(floatBtns, 1000);
  if (window.ResizeObserver) new ResizeObserver(floatBtns).observe(document.querySelector("main"));
  // (v72, F28) keys for a page kept open: "/" find a song, 1-4 the tabs, Esc closes the settings / look-up panels
  addEventListener("keydown", e => { if (e.ctrlKey || e.metaKey || e.altKey) return; const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if ($("settings").open || $("timeset").open) return;
    if (e.key === "Escape") { if (!$("qbox").hidden) $("qbtn").click(); if (typing) t.blur(); return; }
    if (typing) return;
    if (e.key === "/") { e.preventDefault(); const nb = document.querySelector('nav button[data-t="songs"]'); if (nb && tab !== "songs") nb.click(); setTimeout(() => { const q = $("q"); if (q) q.focus(); }, 0); return; }
    const k = "1234".indexOf(e.key); if (k >= 0) { const nb = document.querySelector(`nav button[data-t="${["next", "list", "songs", "owner"][k]}"]`); if (nb) nb.click(); } });
  tzSearchUi();
  const srow = (key, sel, look) => { const l = document.createElement("label"); l.className = "srow"; l.innerHTML = `<span data-i18n="${key}"></span>`; l.append(sel); if (look) $("abox").append(l); else $("clk").before(l); return sel; };
  for (const [key, label] of [["fusion","星夜"],["player","晨光"],["obs","琥珀"],["classic","簡約"]]) {
    const b = document.createElement("button");
    b.dataset.look = key;
    b.innerHTML = `<span class="look-shot" aria-hidden="true"><i></i><i></i><i></i></span><span data-i18n="${label}"></span>`;
    if (key === "fusion") b.insertAdjacentHTML("beforeend", '<small data-i18n="預設"></small>');
    b.onclick = () => {
      localStorage.setItem("ztmy_look", key);
      applyLook(); applyTheme(); applyNavPos(); applyLang(); updateShrink();
      const nl = $("nextlist");
      if (nl) delete nl.dataset.key;
      render();
    };
    $("looks").append(b);
  }
  const tsel = srow("深色／淺色", document.createElement("select"), true); tsel.id = "theme";
  applyLook();
  const hsel = srow("時間格式", document.createElement("select")); hsel.id = "hfmt";
  const nsel = srow("分頁列位置", document.createElement("select"), true); nsel.id = "navpos";
  const se = document.createElement("div"); se.id = "sedit"; se.hidden = true; $("settings").querySelector(".sheet-links").before(se); se.onclick = chkClick;   // (v69) quota + data.json link (edit mode)
  nsel.onchange = e => { try { localStorage.setItem("ztmy_navpos", e.target.value); } catch (x) {} applyNavPos(); };
  applyNavPos(); if (window.ResizeObserver) new ResizeObserver(applyNavPos).observe(document.querySelector("nav"));
  // Header buttons: "Look up a time" opens the date/time field, ⚙ opens the settings
  const panel = (btn, box) => { $(btn).onclick = () => { const open = $(box).hidden; $(box).hidden = !open; $(btn).setAttribute("aria-expanded", open); $(btn).classList.toggle("on", open); }; };
  panel("qbtn", "qbox");
  const sheet = $("settings");
  $("sbtn").onclick = () => {
    sheet.showModal();
    sheet.scrollTop = 0;
  };
  // The header clock and the card's clock open the same time panel; the card goes straight to the zone.
  const tsheet = $("timeset");
  $("timebtn").onclick = () => {
    tsheet.showModal();
    tsheet.scrollTop = 0;
  };
  $("cardClock").onclick = () => {
    $("timebtn").click();
    $("tz").focus({preventScroll:true});
  };
  $("dismiss").onclick = () => sheet.close();
  $("tdismiss").onclick = () => tsheet.close();
  for (const d of [sheet, tsheet]) d.addEventListener("click", e => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom) d.close();
  });
  $("keepPlayer").checked = localStorage.getItem("ztmy_pin") !== "0";
  $("keepPlayer").onchange = e => {
    localStorage.setItem("ztmy_pin", e.target.checked ? "1" : "0");
    autoPinned = false;
    if (watchOpen) { playerPinned = pinWanted(); renderWatch(); }
  };
  $("privatePlayer").checked = watchMode === "nc";
  $("privatePlayer").onchange = e => {
    localStorage.setItem("ztmy_private", e.target.checked ? "1" : "0");
    watchMode = e.target.checked ? "nc" : "acc";
    StationUI.resetImages();
    if ($("nextlist")) delete $("nextlist").dataset.key;
    renderWatch();
    if (D) render();
  };
  $("qbtn").addEventListener("click", () => { if (!$("qbox").hidden) dtSet("dt", toInput(isLive ? now() : qms, tz), true); });   // opening it starts from the current time
  hsel.onchange = e => { setHour12(e.target.value === "12"); applyLang(); if (RAW) { init(); tick(); } };
  tsel.onchange = e => { localStorage.setItem("ztmy_theme", e.target.value); applyTheme(); applyLang(); };
  if (mqDark && mqDark.addEventListener) mqDark.addEventListener("change", () => { if ((localStorage.getItem("ztmy_theme") || "auto") === "auto") applyTheme(); });
  $("quickLang").onchange = async e => { localStorage.setItem("ztmy_lang", e.target.value); setUrlLang(langChosen = e.target.value); await loadLang(wantLang()); applyLang(); if (RAW) { init(); tick(); } };
  $("tz").onchange = e => setTz(e.target.value);
  // "Look up a time": the field starts at the current time; nothing changes until "Look up" (or Enter), so picking only the date does not jump the card
  const lookUp = () => { const v = dtGet("dt"); if (!v) return alert(T("請先選時間")); isLive = false; qms = parseInTZ(v, tz); $("qbtn").click(); render(); $("live").focus({preventScroll:true}); };
  $("qgo").onclick = lookUp; $("dt").addEventListener("keydown", e => { if (e.key === "Enter") lookUp(); });
  $("live").onclick = () => {
    const fromSchedule = document.activeElement === $("live");
    isLive = true;
    if (!$("qbox").hidden) $("qbtn").click();
    dtSet("dt", toInput(now(), tz), true);
    tick(); render();
    if (fromSchedule) $("qbtn").focus({preventScroll:true});
  };
  document.querySelectorAll("nav button").forEach(b => b.onclick = () => navigateTab(b));
  RAW0 = RAW = await (await fetch("data.json?t=" + Date.now(), { cache: "no-store" })).json();
  migrateIds(RAW0);
  await loadLang(wantLang());
  await loadLive();
  setInterval(async () => { if (await loadLive()) init(); }, 5 * 60e3);   // the list may change (or be confirmed) while the page is open
  setInterval(async () => { if (!PAUSE && !LIVE?.provisional) return; const r = await loadLive(); if (r) init(); else renderStick(); }, 60e3);   // while paused: the fingerprint "now playing" every minute. A provisional timetable may be taken back at any time
  applyLang();
  $("list").addEventListener("toggle", e => { const id = +e.target.dataset.vid; if (id) e.target.open ? openV.add(id) : openV.delete(id); }, true);
  $("list").onclick = e => {
    const b = e.target.closest("button[data-a]"); if (!b) return; const P = getP(), a = b.dataset.a;
    if (a === "od") { delObs(P, +b.dataset.i); setP(P); init(); }
    else if (a === "yd") { (P.y || []).splice(+b.dataset.i, 1); setP(P); init(); }
    else if (a === "dd") { if (P.d) delete P.d[b.dataset.v]; setP(P); init(); }
    else if (a === "td") { if (P.t) delete P.t[b.dataset.v + "." + b.dataset.k]; setP(P); init(); }
    else if (a === "jump") { const el = document.querySelector("#list > ul > li.playing"); if (el) el.scrollIntoView({ block: "center", behavior: "smooth" }); }
    else if (a === "recs") $("recs").scrollIntoView({ behavior: "smooth" });
    else if (a === "refit") refit();
    else if (a === "u") undo(); };
  $("fix").onclick = e => {
    const b = e.target.closest("button"); if (!b) return; const P = getP(), id = b.dataset.v;
    if (b.dataset.a === "s") { const t = now(); (P.s = P.s || {})[id] = t; P.o = P.o || []; if (!P.o.some(o => o.v === +id && Math.abs(o.ms - t) < 5000)) P.o.push({ v: +id, ms: t }); fixMsg = T("✔ 已記錄：#{id} 在 {t} 開始", { id, t: tfmt(t) }); toast(fixMsg); resetNudge(); setP(P); init(); }
    else if (b.dataset.a === "e") endVideo(+id);
    else if (b.dataset.a === "jump") { if (watchOpen && !playerPinned) { playerPinned = true; autoPinned = true; renderWatch(); } jumpToPlaying(); }
    else if (b.dataset.a === "setloop") { P.loop = +b.dataset.v; setP(P); init(); refit(); }
    else if (b.dataset.a === "t") {
      const vv = D.videos.find(x => String(x.id) === id), sw = P.s && P.s[id], w0 = sw ? (now() - sw) / 1000 : null; let w;
      if (w0 != null && w0 >= 0 && w0 <= vv.duration + 30) w = w0;
      else { const L = locate(now()); if (String(L.v.id) !== id) return alert(T("請先在這支影片剛開始時按「這支剛開始」，或等頁面時間軸對上這支影片再按。")); w = L.within; }
      (P.t = P.t || {})[id + "." + b.dataset.k] = Math.round(w); setP(P); init(); fsFix(id); }
    else if (b.dataset.a === "o" || b.dataset.a === "om") { const ms = b.dataset.a === "o" ? now() : (dtGet("ot") ? parseInTZ(dtGet("ot"), tz) : NaN); if (isNaN(ms)) return alert(T("請先選時間")); recordAt(ms); }
    else if (b.dataset.a === "od") { delObs(P, +b.dataset.i); setP(P); init(); }
    else if (b.dataset.a === "mu" || b.dataset.a === "md" || b.dataset.a === "ms") {
      const vv = D.videos.find(x => String(x.id) === id), k = +b.dataset.k, tr = JSON.parse(JSON.stringify(vv.tracks));
      if (b.dataset.a === "ms") tr.sort((x, y) => (x.start ?? 1e9) - (y.start ?? 1e9));
      else { const j = b.dataset.a === "mu" ? k - 1 : k + 1; if (j < 0 || j >= tr.length) return; [tr[k], tr[j]] = [tr[j], tr[k]]; }
      (P.tr = P.tr || {})[id] = tr; if (P.t) Object.keys(P.t).filter(x => x.startsWith(id + ".")).forEach(x => delete P.t[x]); if (P.y) P.y = P.y.filter(y => y.v !== +id);
      setP(P); init(); fsFix(id); }
    else if (b.dataset.a === "bk") { const o = { patch: getP(), anchor: localStorage.getItem("ztmy_anchor") }; const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(o, null, 1)], { type: "application/json" })); a.download = "ztmy-records.json"; a.click(); }
    else if (b.dataset.a === "rs") $("rsf").click();
    else if (b.dataset.a === "q") recordAt(now(), id, -1);
    else if (["ti", "tn", "tx", "ta"].includes(b.dataset.a)) {   // Add (before a track / at the end), rename, delete a track or segment
      const vv = D.videos.find(x => String(x.id) === id), k = +b.dataset.k, tr = JSON.parse(JSON.stringify(vv.tracks)), a = b.dataset.a;
      if (a === "ti" || a === "ta") {
        const nv = prompt(T("新增片段名稱（例如：開場走路、外送 Pizza）")); if (!nv || !nv.trim()) return;
        tr.splice(a === "ta" ? tr.length : k, 0, { name: nv.trim(), song: null, kind: "other", start: null });
      } else if (a === "tn") {
        const old = tr[k].name, nv = prompt(T("曲名／片段名稱"), old || ""); if (nv == null) return;
        tr[k].name = nv.trim() || null; if (tr[k].song === old) tr[k].song = tr[k].name; delete tr[k].guess;   // renaming (even keeping the same name) confirms a guessed name
      } else { if (!confirm(T("刪除「{n}」？（可用「復原」救回）", { n: tr[k].name || T("（未知）") }))) return; tr.splice(k, 1); }
      (P.tr = P.tr || {})[id] = tr; if (P.t) Object.keys(P.t).filter(x => x.startsWith(id + ".")).forEach(x => delete P.t[x]); if (P.y) P.y = P.y.filter(y => y.v !== +id);
      fixMsg = T("✔ 已更新曲目清單"); setP(P); init(); fsFix(id); }
    else if (b.dataset.a === "sh") {   // the whole video is off by the same amount: move every track start (except the first, at 0) together
      const vv = D.videos.find(x => String(x.id) === id), nv = prompt(T("所有片段起點一起加減幾秒？（例如 4 或 -2）"), ""); if (nv == null || !nv.trim()) return;
      const d = Number(nv.trim().replace("＋", "+").replace("－", "-")); if (!isFinite(d) || !d) return alert(T("請輸入秒數，例如 4 或 -2"));
      let n = 0; vv.tracks.forEach((t, k) => { if (k === 0 || t.start == null) return; (P.t = P.t || {})[id + "." + k] = Math.max(0, Math.round(t.start + d)); n++; });
      fixMsg = T("✔ #{id} 的 {n} 個片段起點都{d}", { id, n, d: (d > 0 ? T("延後 ") : T("提早 ")) + Math.abs(d) + T(" 秒") }); toast(fixMsg); setP(P); init(); fsFix(id); }
    else if (b.dataset.a === "x") exportData();
    else if (b.dataset.a === "u") undo();
    else if (b.dataset.a === "c" && confirm(T("清除這個瀏覽器裡的補充資料？（可用「復原上一步」救回）"))) { setP({}); init(); } };
  $("fix").onchange = e => {
    const i = e.target;
    if (i.id === "rsf") { const f = i.files[0]; if (!f) return; f.text().then(t => { try { const o = JSON.parse(t); setP(o.patch || o); if (o.anchor) localStorage.setItem("ztmy_anchor", o.anchor); fixMsg = T("✔ 已還原備份"); init(); } catch (err) { alert(T("備份檔格式不對")); } }); return; }
    if (i.id === "only") return renderFix(); if (i.id === "ov") { fixSel = { v: i.value, k: "-1" }; fixMsg = ""; return renderFix(); } if (i.id === "otk") { fixSel.k = i.value; return; } if (!i.dataset.v) return;
    const P = getP(), sec = i.value.trim() ? parseHMS(i.value) : null;
    if (i.dataset.v === "loop") { if (sec) P.loop = sec; else delete P.loop; }
    else if (i.dataset.k != null) { P.t = P.t || {}; const key = i.dataset.v + "." + i.dataset.k; if (sec != null) P.t[key] = sec; else delete P.t[key]; setP(P); init(); return fsFix(i.dataset.v); }
    else {   // Duration: may be left blank (= unknown, derived from the records)
      P.d = P.d || {};
      if (i.value.trim() && sec == null) { alert(T("時間格式：分:秒 或 時:分:秒（也可以留白）")); return renderFix(); }
      if (sec) P.d[i.dataset.v] = sec;
      else { const vv = D.videos.find(x => String(x.id) === i.dataset.v); if (vv && !vv.est) P.d[i.dataset.v] = -1; else delete P.d[i.dataset.v]; }
    }
    setP(P); init(); };
  init();
  addEventListener("popstate", onBack);
  if (atChatEntry() && !chatHistPending) restoreChatArchive();
  tick(); setInterval(tick, 1000);
  doSync(); setInterval(doSync, 30 * 60 * 1000);
}
main().catch(async e => {   // (v65) visitors get a plain message and a retry; the local-server hint is only for the maintainer's own copy
  const dev = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname);
  console.error(e);
  // The page may have stopped before its language was loaded; the empty card and player are of no use without a schedule.
  await loadLang(wantLang());
  try { applyLang(); } catch (x) { LANG = wantLang(); }
  if (!RAW) document.querySelectorAll("#stage,#watch,#navRail,main>nav,.tools").forEach(x => { x.style.display = "none"; });
  $("banner").innerHTML = `<div class="banner">${dev ? T("讀取 data.json 失敗：{m}。請用本機伺服器開啟（python3 -m http.server），不要直接雙擊 index.html。", { m: esc(e.message) })
    : `${T("時刻表暫時讀不到，請稍後再試。")} <button data-a="reload">${T("重新載入")}</button>`}</div>`;
  const b = $("banner").querySelector('[data-a="reload"]'); if (b) b.onclick = () => location.reload();
});
