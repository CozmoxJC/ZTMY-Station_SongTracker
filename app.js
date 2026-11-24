// Version: v47 (if this line is not v28 you are running an old file)
/*
 * ZTMY TV Radio Schedule — app logic (app.js)
 *
 * Suggested reading order:
 *   1. The CORE block (between the CORE and ENDCORE markers): pure calculation, no UI. build / locate / nextAt answer "which video is playing at a given time".
 *   2. solveObs / applyPatch: derive missing video durations from the times you recorded.
 *   3. Functions starting with render: draw the data into each tab.
 *   4. init combines data.json + your records + calibration; main is what the page does on load.
 * Data: data.json (videos, tracks, durations). Your records live in the browser's localStorage: ztmy_patch (records), ztmy_anchor (calibration), ztmy_undo (undo history).
 * Idea: the radio loops in a fixed order. position = (now − reference time) mod loop length, then the cumulative video durations tell which video that is.
 */
/* ===== core (pure functions, testable on their own) ===== */
//CORE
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
// Default (Japanese) names for the group and for segment names that were typed in Chinese. Applied to every name that is shown or exported, including names typed in the "Edit data" tab.
// To add more, put "name as typed": "default name" here.
const NAME_JA = { "傳雷歌單": "文禍伝雷 プレイリスト", "開會式": "開会式", "備菜": "下ごしらえ", "切菜": "野菜カット", "開吃": "いただきます", "烤肉(菜": "焼き野菜", "[外送Pizza]": "[出前ピザ]", "序 (走路)": "序（歩く）", "序(走進場)": "序（入場）" };
function localizeNames(d) {
  d.videos.forEach(v => {
    if (v.group && NAME_JA[v.group]) v.group = NAME_JA[v.group];
    v.tracks.forEach(t => { const k = (t.name || "").trim(); if (NAME_JA[k]) { if (t.song === t.name) t.song = NAME_JA[k]; t.name = NAME_JA[k]; } });
  });
}
function applyPatch(raw, p, anchor) {
  const D2 = JSON.parse(JSON.stringify(raw)); p = p || {};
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
  // Videos that still cannot be derived: split "loop length − known durations" by track count (multi-track videos are usually longer) and use that as the estimate
  const unk = D2.videos.filter(v => !(v.duration > 0)), ks = D2.videos.reduce((a, v) => a + (v.duration > 0 ? v.duration : 0), 0);
  const wt = v => Math.max(1, v.tracks.length), W = unk.reduce((a, v) => a + wt(v), 0);
  unk.forEach(v => { v.est = true; v.duration = v.duration_est || (loop && loop > ks ? Math.round((loop - ks) * wt(v) / W) : 600 * wt(v)); });
  localizeNames(D2); return D2;
}
const mod = (a, n) => ((a % n) + n) % n;
// Computes each video's start within the loop (off) and the loop length (TOTAL), and sets the reference point (ANCH).
function build(data, override) {
  D = data; let t = 0;
  D.videos.forEach(v => { v.off = t; t += v.duration || 0; });
  TOTAL = t;
  const a = override || D.anchor, av = D.videos.find(v => v.id === a.video_id);
  ANCH = { ms: Date.parse(a.start) - NUDGE_S * 1000, off: av ? av.off : 0, vid: a.video_id };
}
const ready = () => D.videos.every(v => v.duration > 0);
function pos(ms) { return mod((ms - ANCH.ms) / 1000 + ANCH.off, TOTAL); }
// Given a time, returns which video is playing, how many seconds in, and which track.
function locate(ms) {
  const p = pos(ms); let i = D.videos.length - 1;
  while (D.videos[i].off > p) i--;
  const v = D.videos[i], within = p - v.off, r = pickTrack(v, within);
  return { i, v, within, k: r.k, track: r.k >= 0 ? v.tracks[r.k] : null, fuzzy: r.fuzzy };
}
// Picks "which track is playing now" inside a video. Only tracks with a known start are used; if an unknown-start segment follows, the result is flagged fuzzy (it may be a later segment).
// For the one-tap sync: the segment playing now (a track with a known start in a multi-song video, otherwise the whole video) and the next one.
// cur / next are seconds from the start of the current video.
const sp = () => /^(zh|ja)/.test(LANG) ? "" : " ";   // sentence gap: none in Chinese / Japanese
function syncSeg(L) {
  const v = L.v, t = L.k >= 0 ? v.tracks[L.k] : null, multi = v.tracks.length > 1 && t && t.start != null && t.start <= L.within;
  const ni = multi ? v.tracks.findIndex((x, i) => i > L.k && x.start != null) : -1;
  if (ni >= 0) return { multi, cur: t.start, next: v.tracks[ni].start, nextSong: true, name: v.tracks[ni].name || T("（未知）") };
  const nx = D.videos[(L.i + 1) % D.videos.length];
  return { multi, cur: multi ? t.start : 0, next: v.duration, nextSong: false, name: "#" + nx.id + " " + nx.title };
}
function pickTrack(v, w) {
  if (v.tracks.length === 1) return { k: 0, fuzzy: false };
  const known = []; v.tracks.forEach((t, i) => { if (t.start != null) known.push(i); });
  if (!known.length) return { k: -1, fuzzy: false };
  let best = -1; known.forEach(i => { if (v.tracks[i].start <= w) best = i; });
  if (best < 0) return { k: 0, fuzzy: known[0] > 0 };        // Before the first known start
  const nxt = known.find(i => i > best), end = nxt == null ? v.tracks.length : nxt;
  return { k: best, fuzzy: end - best > 1 };
}
const nextAt = (ms, loopOff) => { const base = ANCH.ms + (loopOff - ANCH.off) * 1000, L = TOTAL * 1000; return base + Math.ceil((ms - base) / L) * L; };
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
// Asks public time servers for the standard time and subtracts the network round trip to estimate the device clock error.
async function syncClock() {
  const srcs = [
    async () => Date.parse((await (await fetch("https://worldtimeapi.org/api/timezone/Etc/UTC", { cache: "no-store" })).json()).utc_datetime),
    async () => Date.parse((await (await fetch("https://timeapi.io/api/Time/current/zone?timeZone=UTC", { cache: "no-store" })).json()).dateTime + "Z"),
    async () => +/ts=([\d.]+)/.exec(await (await fetch("https://cloudflare.com/cdn-cgi/trace", { cache: "no-store" })).text())[1] * 1000,
  ];
  for (const f of srcs) {
    const got = [];
    try {
      for (let i = 0; i < 4; i++) { const t0 = Date.now(), srv = await f(), t1 = Date.now(); if (!isFinite(srv)) throw 0; got.push({ rtt: t1 - t0, off: srv - (t0 + t1) / 2 }); }
    } catch (e) {}
    if (got.length) { got.sort((a, b) => a.rtt - b.rtt); return got[0]; }
  }
  return null;
}
let SYNC = null, syncDone = false;
function showClk() {
  const r = SYNC, el = $("clk"); if (!el) return;
  if (!syncDone) { el.textContent = ""; return; }
  el.textContent = r ? T(r.off <= 0 ? "校時：電腦時鐘快 {n} 秒，已自動補正（±{e}ms）" : "校時：電腦時鐘慢 {n} 秒，已自動補正（±{e}ms）", { n: (Math.abs(r.off) / 1000).toFixed(1), e: Math.round(r.rtt / 2) }) : T("校時失敗，使用電腦時鐘");
}
async function doSync() {
  const r = await syncClock();
  if (r) clockOff = r.off;
  SYNC = r; syncDone = true; showClk();
  tick();
}
/* ===== Edit mode: always on locally (localhost); on the public site "Calibrate" and "Edit data" are hidden, #edit in the URL enables it and #view disables it ===== */
const VERSION = "v47";
// ===== Multi-language: keys are the original Traditional Chinese text; untranslated strings fall back to the original. Song and video titles are not translated. To add a language, add another block in the same format as en / ja =====
const I18N = {
  en: {
    "ZTMY TV 電台時刻表": "ZTMY TV Radio Schedule", "接下來": "Up next", "全曲目": "All tracks", "找曲子": "Find a song", "校準": "Calibrate", "補資料": "Edit data", "即時": "Live now", "自動（依時區）": "Auto (by time zone)",
    "校時：電腦時鐘快 {n} 秒，已自動補正（±{e}ms）": "Clock sync: your clock is {n}s fast, corrected automatically (±{e}ms)", "校時：電腦時鐘慢 {n} 秒，已自動補正（±{e}ms）": "Clock sync: your clock is {n}s slow, corrected automatically (±{e}ms)", "校時失敗，使用電腦時鐘": "Clock sync failed; using your device clock",
    "第 {a}/{b} 支影片（#{id}）": "Video {a}/{b} (#{id})", "曲目起點未知": "Track start unknown", "（或其後起點未記錄的片段）": "(or a later segment with no recorded start)", "（時長為估計值）": "(duration is an estimate)",
    "以你最近一次記錄（{t}，#{id}）為基準推算": "Based on your latest record ({t}, #{id})", "{a} / {b}　（一輪 {L}，輪內位置 {p}）": "{a} / {b}   (loop {L}, position in loop {p})",
    "校正": "Adjust", "秒": "s", "歸零": "Reset", "收合": "Collapse", "展開": "Expand", "電台限定": "Radio only", "只有電台播放，YouTube 頻道沒有公開這支影片": "Played only on the radio; not public on the YouTube channel",
    "顯示接下來": "Show next", "支影片": "videos", "全部": "All", "這支影片接下來的曲目": "Rest of this video", "起點未知": "start unknown", "（片段）": "(segment)", "缺少影片時長，無法推算。": "Video durations are missing; cannot compute.",
    "▶ 跳到正在播放": "▶ Jump to now playing", "下次開始：": "Next start: ", "時長 ": "Duration ", "（估計值）": "(estimate)", "（由紀錄推算）": "(derived from records)", "（手動）": "(manual)", "▶ 正在播放": "▶ Now playing", "：第 {k} 首 {n}": ": track {k} {n}", "（或其後片段）": "(or a later segment)", "（未知）": "(unknown)",
    "搜尋曲名／影片名": "Search song / video title", "兩邊都有": "In both", "只有電台有（不在已知清單）": "Radio only (not in known list)", "只有已知清單有（電台沒播）": "Known list only (not on radio)", "含非曲目（MC、導覽、講座影片）": "Include non-songs (MC, navigation, talk videos)", "沒有符合的曲目": "No matching songs",
    "虛線 = 已知清單有、電台沒播。電台另有 {n} 個曲名未知的曲目，無法搜尋。　◆／電台限定＝只有電台播放、頻道沒有公開的影片。搜尋會比對曲名與影片標題。": "Dashed = in the known list but not played on the radio. {n} more radio tracks have unknown titles and can't be searched.  ◆ / Radio only = played only on the radio, not public on the channel. Search matches song and video titles.",
    "已知曲目清單：{x}　電台：{y}": "Known-song list: {x}   Radio: {y}", "有": "yes", "沒有": "none", "播 {n} 個出處": "{n} source(s)", "輪內 {p}{u}　下次：{t}": "In loop {p}{u}   Next: {t}", "（影片開頭起算，曲目起點未知）": " (from video start; track start unknown)", "電台目前沒有收錄這首。": "Not on the radio at the moment.",
    "有 {n} 支影片時長仍是估計值（{ids}），推算可能有誤。": "Durations of {n} videos are still estimates ({ids}); results may be off.", "有 {n} 支多曲影片的曲目起點不完整（{ids}），這些影片只能顯示到「哪一支影片」，無法指出是哪一首。": "{n} multi-track videos have incomplete track start times ({ids}); only the video, not the exact track, can be shown.",
    "YouTube API 資料已超過 30 天沒有更新（{d} 天）。依 YouTube API 政策需定期刷新，資料可能過時。": "YouTube API data has not been refreshed for over 30 days ({d} days). It must be refreshed periodically under YouTube API policy; data may be outdated.",
    "非官方粉絲製作，與ずっと真夜中でいいのに。（ZUTOMAYO）及其相關單位、YouTube 無關。": "An unofficial fan-made site, not affiliated with ZUTOMAYO, its related parties, or YouTube.",
    "這是依電台播放順序與影片時長「推算」的時間表，不是即時資料。播放延遲、記錄誤差與部分時長為估計值，可能有數秒到數分鐘的誤差，請以 YouTube 實際播放為準。": "This is a schedule calculated from the radio's playback order and video durations, not live data. Playback latency, recording error and estimated durations can cause errors of seconds to minutes; please trust the actual YouTube playback.",
    "影片 ID／時長取自 YouTube Data API（最後更新：{d}）。使用本站即表示你知道會向公開時間伺服器（worldtimeapi.org、timeapi.io、cloudflare.com）查詢時間做校正，對方看得到你的 IP；字型來自 Google Fonts。": "Video IDs and durations come from the YouTube Data API (last updated: {d}). By using this site you accept that it queries public time servers (worldtimeapi.org, timeapi.io, cloudflare.com) to correct your clock, and they can see your IP; fonts are from Google Fonts.",
    "未記錄": "not recorded", "◆／「電台限定」＝只有電台播放、YouTube 頻道沒有公開的影片（時長與曲目起點只能靠記錄取得）。": "◆ / “Radio only” = played only on the radio and not public on the YouTube channel (durations and track starts can only come from recordings).",
    "請到「補資料」補上。": "Add them in the “Edit data” tab.", "公開影片可重跑 fetch_durations.py 自動抓取，其餘請到「補資料」補上。": "For public videos, re-run fetch_durations.py to fetch them automatically; add the rest in the “Edit data” tab.", "請重跑 fetch_durations.py 並重新上傳。": "Re-run fetch_durations.py and upload again.", "編輯模式：你的記錄只存在這個瀏覽器，清除瀏覽資料就會消失，請定期用「備份紀錄」下載。": "Edit mode: your records are stored only in this browser and vanish if you clear browsing data. Please download a backup regularly.",
    "請先選影片": "Please choose a video first", "✔ 已記錄：「{n}」在 {t} 開始": "✔ Recorded: \"{n}\" started at {t}", "這首要從影片開頭起算：請先在這支影片剛開始時，選「整支影片剛開始」並按記錄，再回來記這首。": "This track is counted from the start of the video: first record \"Whole video just started\" right when the video begins, then come back and record this track.", "✔ 已同步：現在是「{n}」開始（已用它重新對齊）": "✔ Synced: \"{n}\" starts now (realigned using it)", "✔ 已記錄：「{n}」起點 {t}": "✔ Recorded: \"{n}\" starts at {t}", "沒有可復原的動作": "Nothing to undo", "↩ 已復原上一步": "↩ Last step undone", "✔ 已記錄：#{id} 在 {t} 結束（#{nx} 開始）": "✔ Recorded: #{id} ended at {t} (#{nx} started)", "；時長 {d}": "; duration {d}", "找不到正在播放的影片。": "The video playing now was not found.", "沒有電台限定影片可校正。": "There are no radio-only videos to recalibrate.", "目前的記錄還不足以校正，或已經很一致。": "There are not enough records to recalibrate yet, or they are already consistent.", "將調整 {n} 支電台限定影片的時長（公開影片的 YouTube 時長不會動）：": "{n} radio-only video durations will be adjusted (YouTube durations of public videos are not touched):", "⚠ 有調整超過 3 分鐘，可能是某筆記錄記錯了，建議先確認。": "⚠ Some changes exceed 3 minutes; a record may be wrong, so please check first.", "之後可按「↩ 復原」。": "You can press \"↩ Undo\" afterwards.", "✔ 已校正 {n} 支電台限定影片的時長": "✔ Recalibrated the durations of {n} radio-only videos", "、": ", ", "data.json 裡沒有 \"loop\" 欄位，一輪總長無法套用（讀到的 loop = {v}）。": "data.json has no \"loop\" field, so the loop length cannot be applied (loop read = {v}).", "有 {n} 支影片時長不到 {s} 秒（{ids}），可能抓到縮短版／預告而不是電台播的完整版，會讓後面全部對不上。請看 fetch_durations.py 的報告確認，或在「補資料」手動輸入正確時長。": "{n} videos are shorter than {s} seconds ({ids}). A shortened cut or trailer may have been fetched instead of the full version the radio plays, which would throw everything after it off. Check the fetch_durations.py report, or enter the correct duration in \"Edit data\".", "data.json 沒有 fetched_at（API 資料更新日期）。重跑一次 fetch_durations.py 就會寫入。": "data.json has no fetched_at (API data refresh date). Run fetch_durations.py once to write it.", "✔ 已記錄：#{id} 在 {t} 開始": "✔ Recorded: #{id} started at {t}", "請先在這支影片剛開始時按「這支剛開始」，或等頁面時間軸對上這支影片再按。": "Press \"This one just started\" right when this video begins, or wait until the page timeline matches this video.", "請先選時間": "Please choose a time first", "新增片段名稱（例如：開場走路、外送 Pizza）": "Name of the new segment (e.g. opening walk, pizza delivery)", "曲名／片段名稱": "Song / segment name", "刪除「{n}」？（可用「復原」救回）": "Delete \"{n}\"? (You can bring it back with Undo.)", "✔ 已更新曲目清單": "✔ Track list updated", "清除這個瀏覽器裡的補充資料？（可用「復原上一步」救回）": "Clear the extra data stored in this browser? (You can bring it back with Undo.)", "✔ 已還原備份": "✔ Backup restored", "備份檔格式不對": "The backup file has the wrong format", "時間格式：分:秒 或 時:分:秒（也可以留白）": "Time format: m:ss or h:mm:ss (or leave it blank)", "讀取 data.json 失敗：{m}。請用本機伺服器開啟（python3 -m http.server），不要直接雙擊 index.html。": "Failed to load data.json: {m}. Open the page through a local server (python3 -m http.server) instead of double-clicking index.html.",
    "到 YouTube 收看電台": "Watch the radio on YouTube", "在這裡收看電台（按下才載入 YouTube 播放器）": "Watch here (loads the YouTube player only when pressed)", "關閉播放器": "Close player", "播放器由 YouTube 提供；載入後 Google 可能會設定 Cookie。若顯示無法播放，請改用連結。": "The player is provided by YouTube; Google may set cookies once it loads. If it says the video is unavailable, use the link instead.", "選用的「在這裡收看」按鈕會載入 YouTube 播放器（youtube-nocookie.com），Google 可能設定 Cookie；沒按之前不會載入任何東西。": "The optional \"Watch here\" button loads the YouTube player (youtube-nocookie.com) and Google may set cookies; nothing is loaded until you press it.",
    "查詢中：{t}": "Viewing: {t}", "回到即時": "Back to live",
    "開啟聊天室（新視窗）": "Open live chat (new window)",
    "關閉聊天室": "Close chat", "在這裡顯示聊天室": "Show chat here", "聊天室由 YouTube 提供；發言需要登入，部分瀏覽器會擋第三方 Cookie 而無法登入，這時請用「開啟聊天室（新視窗）」。": "The chat is provided by YouTube. Posting requires signing in, and some browsers block third-party cookies so sign-in may fail; if so, use \"Open live chat (new window)\".", "離開編輯模式": "Leave edit mode", "回到頂端": "Back to top", "選用的「在這裡收看」與「在這裡顯示聊天室」按鈕會載入 YouTube 內容，Google 可能設定 Cookie；沒按之前不會載入任何東西。": "The optional \"Watch here\" and \"Show chat here\" buttons load YouTube content and Google may set cookies; nothing is loaded until you press them.",
    "隱私模式觀看（可能有廣告）": "Watch in privacy mode (may show ads)", "用我的 YouTube 帳號觀看（Premium 免廣告）": "Watch with my YouTube account (no ads for Premium)", "隱私模式（youtube-nocookie.com）：按下按鈕前不會向 YouTube 載入任何東西；播放時 Google 仍會收到你的 IP 與瀏覽器資訊，但不會帶入你已登入的帳號，所以 YouTube 不知道你有 Premium，可能會播放廣告。": "Privacy mode (youtube-nocookie.com): nothing is loaded from YouTube until you press the button. While it plays, Google still receives your IP address and browser details, but your signed-in account is not sent, so YouTube does not know you have Premium and may show ads.", "帳號模式（youtube.com）：Google 會讀取你已登入的帳號與 Cookie；這次觀看可能被記入你的觀看紀錄，影響推薦內容與廣告個人化；Premium 會員通常不會看到廣告。": "Account mode (youtube.com): Google reads your signed-in account and cookies. This viewing may be added to your watch history and affect recommendations and ad personalization; Premium members normally see no ads.", "不論哪種模式，本站都看不到你的帳號或觀看資料；頻道的觀看次數與廣告、Premium 收益由 YouTube 依自己的規則計算，與本站無關。": "In either mode this site cannot see your account or viewing data. The channel's view counts and ad or Premium revenue are calculated by YouTube under its own rules, not by this site.", "聊天室一律使用 youtube.com 才能登入發言：Google 會讀取你已登入的帳號與 Cookie（和帳號模式相同）。若瀏覽器擋第三方 Cookie 而無法登入，請改用「開啟聊天室（新視窗）」。": "The chat always uses youtube.com so you can sign in and post: Google reads your signed-in account and cookies, as in account mode. If your browser blocks third-party cookies and sign-in fails, use \"Open live chat (new window)\" instead.", "選用的觀看與聊天室按鈕會載入 YouTube 內容，Google 可能設定 Cookie 或讀取你已登入的帳號；沒按之前不會載入任何東西。": "The optional watch and chat buttons load YouTube content, and Google may set cookies or read your signed-in account; nothing is loaded until you press them.",
    "外觀": "Theme", "外觀：自動（依裝置）": "Theme: auto (device)", "外觀：深色": "Theme: dark", "外觀：淺色": "Theme: light",
    "固定在上方": "Pin to top", "取消固定": "Unpin",
    "影片開始": "Video start", "時長 {d}（手動／計時）": "Duration {d} (manual / timer)", "第 {k} 首「{n}」起點 {t}": "Track {k} \"{n}\" starts at {t}", "第 {k} 首「{n}」同步": "Track {k} \"{n}\" synced", "註銷": "Revoke", "我的紀錄 {n}": "My records {n}", "我記錄的時間（{n}）": "Times I recorded ({n})", "還沒有紀錄。": "No records yet.", "還沒有紀錄": "No records yet", "↩ 復原上一步": "↩ Undo last step", "↩ 復原": "↩ Undo", "差 {d}": "off by {d}", "#{a} → #{b}（中間：{list}）時長加總 {e}，你記錄的間隔 {g}，{diff}": "#{a} → #{b} (between: {list}) total duration {e}, your recorded interval {g}, {diff}", "這段包含電台限定影片，時長可能不準 → 可按下面「一鍵自動校正」。": "This span includes radio-only videos whose durations may be inaccurate → you can press \"Auto-recalibrate\" below.", "這段全是公開影片（時長來自 YouTube，應該準），比較可能是記錄時按早／按晚 → 可註銷可疑的那筆。": "This span is all public videos (durations come from YouTube and should be accurate), so a record was more likely pressed too early or late → you can revoke the suspicious one.", "註銷 #{id} 那筆": "Revoke the #{id} record", "紀錄一致性檢查": "Record consistency check", "每筆記錄是手按的（誤差約 1～3 秒），播放器延遲也會變動（幾秒到幾十秒），所以相鄰兩筆差十幾秒是正常的，不用處理；超過 {n} 秒才建議看。": "Each record is pressed by hand (error about 1–3 s) and player delay also varies (a few to tens of seconds), so a difference of ten-odd seconds between neighbouring records is normal and needs no action; only look at differences over {n} s.", "⚠ {n} 組偏大": "⚠ {n} pair(s) too far off", "，其餘 {m} 組正常。": ", the other {m} are normal.", "✔ 全部 {n} 組都在正常範圍。": "✔ All {n} pair(s) are within the normal range.", "🔧 一鍵自動校正（只調整電台限定影片的時長）": "🔧 Auto-recalibrate (adjusts only radio-only video durations)", "正常範圍的 {n} 組": "{n} pair(s) within the normal range", "在電台剛切到某支影片的那一秒，選影片並填入當下時間（目前時區：{z}）。": "At the moment the radio has just switched to a video, choose that video and enter the current time (current time zone: {z}).", "現在": "Now", "儲存": "Save", "還原預設": "Reset to default", "目前基準：「{n}」開始於 {t}。校準只存在這個瀏覽器；要讓所有人生效，請改 data.json 的 anchor。": "Current reference: \"{n}\" starts at {t}. Calibration is stored only in this browser; for it to apply to everyone, edit the anchor in data.json.", "預計 {t}": "expected {t}", "待辦：建議再記錄的地方": "To do: places worth recording", "① 這些影片的時長還缺，請記錄它們的「開始」（{n}）：": "① The durations of these videos are still missing; please record their \"start\" ({n}):", "② 這些區段中間夾著時長不確定的影片（電台限定／估計值），又離最近一筆記錄很遠，誤差可能累積，建議在那附近記一筆：": "② These spans contain videos with uncertain durations (radio-only / estimated) and are far from the nearest record, so errors may accumulate; please record one near there:", "#{a} → #{b} 之間約 {m} 分鐘沒有記錄，其中 {n} 支時長不確定 → 記 {item}": "About {m} minutes between #{a} → #{b} have no record, and {n} of those videos have uncertain durations → record {item}", "③ 一輪總長驗證：": "③ Loop length check: ", "依你的記錄（{n} 筆、跨 {loops} 輪）推估約 {L}（± {se} 秒），目前使用 {cur}。": "Based on your records ({n} records over {loops} loop(s)) it is about {L} (± {se} s); currently using {cur}.", "差 {d} 秒，建議更新。": "Off by {d} s; updating is recommended.", "套用 {l} 並重新校正": "Apply {l} and recalibrate", "差異在誤差範圍內，不需要改。": "The difference is within the margin of error; no change needed.", "記錄還不夠（需要跨 2 輪以上、至少 3 筆）。同一支影片隔幾輪再記一次最有幫助。": "Not enough records yet (need at least 3 records spanning 2 or more loops). Recording the same video again a few loops later helps the most.", "現在：#{id} {title}": "Now: #{id} {title}", "／第 {k} 首 {n}": " / track {k} {n}", "起點": "Start", "這首剛開始（記錄）": "This track just started (record)", "＋前": "+ before", "在這首之前新增一段（例如開場、外送 Pizza）": "Add a segment before this track (e.g. opening, pizza delivery)", "改名": "Rename", "刪除": "Delete", "（時長未知）": "(duration unknown)", "留白＝未知": "blank = unknown", "▶ 這支剛開始": "▶ This one just started", "■ 這支剛結束": "■ This one just ended", "曲目依起點時間排序": "Sort tracks by start time", "＋新增片段（最後）": "+ Add segment (at the end)", "已於 {t} 開始計時": "Timer started at {t}", "已記錄的播放時間（{n}）": "Recorded playback times ({n})", "▶ 跳到現在播的曲目": "▶ Jump to the track playing now", "在這裡補上缺的時長與曲目起點，會存在這個瀏覽器；滿意後按「匯出」把結果存成 data.json 再上傳。起點格式：分:秒 或 時:分:秒。": "Fill in missing durations and track starts here; they are stored in this browser. When you are happy, press \"Export data.json\" to save the result as data.json and upload it. Start format: m:ss or h:mm:ss.", "快速記錄：電台剛切到哪一支？": "Quick record: which video did the radio just switch to?", "看到電台切換的瞬間，按下面對應的那一顆，就會把「現在」記成它的開始時間（頁面目前推算正在播 #{id}，所以列出接下來的 3 支）。★＝還缺這筆紀錄。按錯可按「↩ 復原」。": "The moment you see the radio switch, press the matching button below to record \"now\" as its start time (the page currently thinks #{id} is playing, so the next 3 are listed). ★ = this record is still missing. If you press the wrong one, press \"↩ Undo\".", "一輪總長": "Loop length", "只缺一支影片時長時，可由總長自動推算": "When only one video duration is missing, it can be derived from the loop length", "記錄播放時間": "Record playback time", "電台切到某支影片的瞬間，選那支影片並按「記錄現在」。記錄越多，缺的時長越能自動算出（不限於缺時長的影片）。": "The moment the radio switches to a video, choose that video and press \"Record now\". The more records you have, the more missing durations can be derived automatically (not limited to videos with missing durations).", "— 先選影片 —": "— choose a video first —", "整支影片剛開始": "Whole video just started", "第 {k} 首剛開始：{n}": "Track {k} just started: {n}", "記錄現在": "Record now", "用這個時間記錄": "Record with this time", "步驟：① 選影片（電台正在播的那一支）② 按「記錄現在」。記的是你選的那支；按錯可按「復原」。（★＝時長還缺的影片　◆＝電台限定）": "Steps: ① choose the video (the one the radio is playing) ② press \"Record now\". It records the video you chose; if you press the wrong one, press \"Undo\". (★ = durations still missing　◆ = radio only)", "頁面目前推算正在播：": "The page currently thinks this is playing: ", "第 {a}/{b} 支 #{id}「{t}」{trk}": "Video {a}/{b} #{id} \"{t}\"{trk}", "，{n}": ", {n}", "（不在下方清單，取消勾選「只顯示缺資料的」可看到）": " (not in the list below; uncheck \"Only show missing data\" to see it)", "未知時長 {n} 支，已由紀錄算出 {s} 支（獨立約束 {r} 條）": "Unknown durations: {n}; derived from records: {s} (independent constraints: {r})", "；還缺：": "; still missing: ", "只顯示缺資料的": "Only show missing data", "匯出 data.json": "Export data.json", "備份紀錄": "Back up records", "還原紀錄": "Restore records", "清除本機補充資料": "Clear local extra data", "沒有缺資料的影片。": "No videos with missing data.",
    "日期與時間": "Date and time",
    "聊天室放到下方": "Chat below", "聊天室放到右邊": "Chat on the right",
    "24 小時制": "24-hour", "12 小時制（上午／下午）": "12-hour (AM/PM)", "時間格式": "Time format",
    "▶ 現在播放中": "▶ Playing now", "本輪接下來（本輪還剩 {d}）": "Rest of this loop ({d} left)", "下一輪（{t} 起）": "Next loop (from {t})", "（{d} 後）": "(in {d})", "頻道出現 {n} 支新影片，尚未計入電台時間軸（不影響目前的播放推算）：": "{n} new video(s) appeared on the channel; not in the radio timeline yet (the now-playing calculation is unaffected): ", "▶ 電台現在正在播這支": "▶ The radio is playing this one now", "⏱ 電台剛換影片": "⏱ The radio just switched videos", "ACAね in chat": "ACAね in chat", "只記錄 ZTMY TV 頻道帳號在電台聊天室的發言，最多保存 30 天；翻譯由 AI 產生，僅供參考。": "Only messages from the ZTMY TV channel account in the radio's live chat are recorded, kept for 30 days. Translations are made by AI and are for reference only.", "還沒有記錄到ACAね 的發言。（從開始記錄後才有，最多保存 30 天）": "No messages from ACAね recorded yet. (Recording started recently; messages are kept for 30 days.)", "暫時讀不到ACAね 的發言，請稍後再試。": "Could not load ACAね's messages. Please try again later.", "讀取中…": "Loading…", "AI 翻譯": "AI translation", "按對時按鈕時，網站會匿名送出調整的秒數（不含任何個人資料），用來發現電台內容是否有變動。": "When you press a sync button, the site sends the adjustment in seconds anonymously (no personal data) to help spot changes on the radio.", "⏱ 剛換到這首": "⏱ Just switched to this song", "⏱ 剛換到下一首：{t}": "⏱ Just switched to the next song: {t}", "多首歌的影片（例如演唱會）換歌時也能用，按鈕會變成「這首／下一首」。": "In videos with several songs (such as concerts) it also works when the song changes; the buttons then say \"this song / next song\".", "⏱ 剛換到這支": "⏱ Just switched to this one", "⏱ 剛換到下一支：{t}": "⏱ Just switched to the next: {t}", "直播有延遲，網站可能和你看到的畫面差幾秒到幾十秒。電台換影片的瞬間按一下就會對齊：卡片已經顯示新的那支，按「剛換到這支」；卡片還停在上一支，按「剛換到下一支」（只存在這個瀏覽器）。": "The live stream is delayed, so the page may be a few to tens of seconds off from what you see. Press once the moment the radio changes videos: if the card already shows the new video, press \"Just switched to this one\"; if it still shows the previous one, press \"Just switched to the next\" (stored only in this browser).", "對時方法：打開播放器（或 YouTube），在電台換影片的瞬間，按上方卡片的「⏱ 剛換到這支」或「⏱ 剛換到下一支」（看卡片顯示的是哪一支），就會自動對齊。做一次就好，會記在這個瀏覽器。": "How to sync: open the player (or YouTube) and, the moment the radio changes videos, press \"⏱ Just switched to this one\" or \"⏱ Just switched to the next\" on the card above (depending on which video the card shows). It aligns automatically. Once is enough; it is remembered in this browser.", "差距超過 3 分鐘（{d} 秒），可能按錯按鈕了。請在電台剛換影片的瞬間再按一次，或用 ±1／±5 手動調整。": "The difference is over 3 minutes ({d} s); the wrong button may have been pressed. Press again right when the radio changes videos, or adjust with ±1 / ±5.", "語言": "Language", "（推測，待確認）": "(guessed, unconfirmed)", "待確認的新影片（尚未排入電台時間軸，不影響上面的推算）": "New videos awaiting confirmation (not in the radio timeline yet; the schedule above is unaffected)", "對時小提醒": "Sync tip", "這個網站的時間是推算出來的。直播有延遲，所以可能和你看到的畫面差幾秒到幾十秒。": "Times on this site are calculated. The live stream is delayed, so the page may be a few to tens of seconds off from what you see.", "對時方法：打開播放器（或 YouTube），在電台換到下一支影片的瞬間，按上方卡片的「⏱ 電台剛換影片」，就會自動對齊。做一次就好，會記在這個瀏覽器。": "How to sync: open the player (or YouTube) and, the moment the radio switches to the next video, press \"⏱ The radio just switched videos\" on the card above. It aligns automatically. Once is enough; it is remembered in this browser.", "去打開播放器": "Go to the player", "知道了": "Got it", "不再顯示": "Don't show again", "直播有延遲，網站時間可能和你看到的畫面差幾秒到幾十秒。看到電台換影片的瞬間按「⏱ 電台剛換影片」就會自動對齊（只存在這個瀏覽器）。": "The live stream is delayed, so the page may be a few to tens of seconds off from what you see. Press \"⏱ The radio just switched videos\" the moment the radio changes videos and it aligns automatically (stored only in this browser).", "現在離推算的換片時間差 {d} 秒，差太多了，可能不是剛換影片。請在畫面剛切換的瞬間再按一次，或用 ±1／±5 手動調整。": "That is {d} s away from the expected switch, which is too far; it may not have just switched. Press again right when the picture changes, or adjust with ±1 / ±5.", "已複製時間 {t}。接著在開啟的 GitHub 頁面按「Run workflow」，填入 YouTube ID「{id}」和這個時間（若不是剛開始播，也要填已播秒數）。": "Time {t} copied. On the GitHub page that just opened press \"Run workflow\" and fill in the YouTube ID \"{id}\" and this time (also the seconds already played, if it did not just start).",
  },
  ja: {
    "ZTMY TV 電台時刻表": "ZTMY TV ラジオ番組表", "接下來": "このあと", "全曲目": "全曲目", "找曲子": "曲を探す", "校準": "基準設定", "補資料": "データ補完", "即時": "リアルタイム", "自動（依時區）": "自動（タイムゾーン）",
    "校時：電腦時鐘快 {n} 秒，已自動補正（±{e}ms）": "時刻同期：端末の時計が{n}秒進んでいます（自動補正済み ±{e}ms）", "校時：電腦時鐘慢 {n} 秒，已自動補正（±{e}ms）": "時刻同期：端末の時計が{n}秒遅れています（自動補正済み ±{e}ms）", "校時失敗，使用電腦時鐘": "時刻同期に失敗したため端末の時計を使用します",
    "第 {a}/{b} 支影片（#{id}）": "{a}/{b} 本目の動画（#{id}）", "曲目起點未知": "曲の開始位置が不明", "（或其後起點未記錄的片段）": "（または開始位置が未記録の後続パート）", "（時長為估計值）": "（長さは推定値）",
    "以你最近一次記錄（{t}，#{id}）為基準推算": "最新の記録（{t}、#{id}）を基準に推定", "{a} / {b}　（一輪 {L}，輪內位置 {p}）": "{a} / {b}　（1周 {L}、周内位置 {p}）",
    "校正": "補正", "秒": "秒", "歸零": "リセット", "收合": "折りたたむ", "展開": "展開", "電台限定": "ラジオ限定", "只有電台播放，YouTube 頻道沒有公開這支影片": "ラジオでのみ再生。YouTubeチャンネルでは非公開",
    "顯示接下來": "このあとの", "支影片": "本を表示", "全部": "すべて", "這支影片接下來的曲目": "この動画のこれからの曲", "起點未知": "開始位置不明", "（片段）": "（パート）", "缺少影片時長，無法推算。": "動画の長さが不足しているため計算できません。",
    "▶ 跳到正在播放": "▶ 再生中へ移動", "下次開始：": "次回開始：", "時長 ": "長さ ", "（估計值）": "（推定）", "（由紀錄推算）": "（記録から算出）", "（手動）": "（手動）", "▶ 正在播放": "▶ 再生中", "：第 {k} 首 {n}": "：{k}曲目 {n}", "（或其後片段）": "（または後続パート）", "（未知）": "（不明）",
    "搜尋曲名／影片名": "曲名・動画名で検索", "兩邊都有": "両方にある", "只有電台有（不在已知清單）": "ラジオのみ（既知リスト外）", "只有已知清單有（電台沒播）": "既知リストのみ（ラジオ未再生）", "含非曲目（MC、導覽、講座影片）": "曲以外（MC・ナビ・解説動画）も含める", "沒有符合的曲目": "該当する曲がありません",
    "虛線 = 已知清單有、電台沒播。電台另有 {n} 個曲名未知的曲目，無法搜尋。　◆／電台限定＝只有電台播放、頻道沒有公開的影片。搜尋會比對曲名與影片標題。": "点線＝既知リストにあるがラジオでは未再生。曲名が不明なラジオ曲が他に{n}件あり、検索できません。　◆／ラジオ限定＝ラジオでのみ再生され、チャンネルでは非公開の動画。検索は曲名と動画タイトルが対象です。",
    "已知曲目清單：{x}　電台：{y}": "既知曲リスト：{x}　ラジオ：{y}", "有": "あり", "沒有": "なし", "播 {n} 個出處": "{n}件のソース", "輪內 {p}{u}　下次：{t}": "周内 {p}{u}　次回：{t}", "（影片開頭起算，曲目起點未知）": "（動画の先頭から。曲の開始位置は不明）", "電台目前沒有收錄這首。": "現在ラジオでは再生されていません。",
    "有 {n} 支影片時長仍是估計值（{ids}），推算可能有誤。": "{n}本の動画の長さがまだ推定値です（{ids}）。計算結果がずれる可能性があります。", "有 {n} 支多曲影片的曲目起點不完整（{ids}），這些影片只能顯示到「哪一支影片」，無法指出是哪一首。": "{n}本の複数曲動画で曲の開始位置が不完全です（{ids}）。動画までは表示できますが、曲の特定はできません。",
    "YouTube API 資料已超過 30 天沒有更新（{d} 天）。依 YouTube API 政策需定期刷新，資料可能過時。": "YouTube APIのデータが30日以上更新されていません（{d}日）。YouTube APIポリシーにより定期的な更新が必要で、データが古い可能性があります。",
    "非官方粉絲製作，與ずっと真夜中でいいのに。（ZUTOMAYO）及其相關單位、YouTube 無關。": "非公式のファン制作サイトです。ずっと真夜中でいいのに。（ZUTOMAYO）や関係者、YouTubeとは無関係です。",
    "這是依電台播放順序與影片時長「推算」的時間表，不是即時資料。播放延遲、記錄誤差與部分時長為估計值，可能有數秒到數分鐘的誤差，請以 YouTube 實際播放為準。": "ラジオの再生順と動画の長さから「計算」した番組表で、リアルタイムのデータではありません。再生の遅延・記録の誤差・推定値により数秒〜数分のずれが生じることがあります。実際のYouTubeの再生を優先してください。",
    "影片 ID／時長取自 YouTube Data API（最後更新：{d}）。使用本站即表示你知道會向公開時間伺服器（worldtimeapi.org、timeapi.io、cloudflare.com）查詢時間做校正，對方看得到你的 IP；字型來自 Google Fonts。": "動画IDと長さはYouTube Data APIから取得しています（最終更新：{d}）。本サイトは時計の補正のため公開時刻サーバー（worldtimeapi.org、timeapi.io、cloudflare.com）に問い合わせ、相手にIPアドレスが見えます。フォントはGoogle Fontsを使用しています。",
    "未記錄": "未記録", "◆／「電台限定」＝只有電台播放、YouTube 頻道沒有公開的影片（時長與曲目起點只能靠記錄取得）。": "◆／「ラジオ限定」＝ラジオでのみ再生され、YouTubeチャンネルでは非公開の動画（長さや曲の開始位置は記録からしか得られません）。",
    "請到「補資料」補上。": "「データ補完」タブで追加してください。", "公開影片可重跑 fetch_durations.py 自動抓取，其餘請到「補資料」補上。": "公開動画は fetch_durations.py を再実行すると自動取得できます。それ以外は「データ補完」タブで追加してください。", "請重跑 fetch_durations.py 並重新上傳。": "fetch_durations.py を再実行して再アップロードしてください。", "編輯模式：你的記錄只存在這個瀏覽器，清除瀏覽資料就會消失，請定期用「備份紀錄」下載。": "編集モード：記録はこのブラウザにのみ保存され、閲覧データを消去すると失われます。定期的に「バックアップ」でダウンロードしてください。",
    "請先選影片": "先に動画を選んでください", "✔ 已記錄：「{n}」在 {t} 開始": "✔ 記録しました：「{n}」が {t} に開始", "這首要從影片開頭起算：請先在這支影片剛開始時，選「整支影片剛開始」並按記錄，再回來記這首。": "この曲は動画の先頭から数えます。まず動画が始まった瞬間に「動画全体が開始」を選んで記録し、そのあとでこの曲を記録してください。", "✔ 已同步：現在是「{n}」開始（已用它重新對齊）": "✔ 同期しました：いま「{n}」が始まりました（これで位置を補正）", "✔ 已記錄：「{n}」起點 {t}": "✔ 記録しました：「{n}」の開始位置 {t}", "沒有可復原的動作": "元に戻せる操作がありません", "↩ 已復原上一步": "↩ 直前の操作を元に戻しました", "✔ 已記錄：#{id} 在 {t} 結束（#{nx} 開始）": "✔ 記録しました：#{id} が {t} に終了（#{nx} 開始）", "；時長 {d}": "；長さ {d}", "找不到正在播放的影片。": "再生中の動画が見つかりません。", "沒有電台限定影片可校正。": "補正できるラジオ限定動画がありません。", "目前的記錄還不足以校正，或已經很一致。": "記録がまだ足りないか、すでに十分一致しています。", "將調整 {n} 支電台限定影片的時長（公開影片的 YouTube 時長不會動）：": "ラジオ限定動画 {n} 本の長さを調整します（公開動画の YouTube の長さは変更しません）：", "⚠ 有調整超過 3 分鐘，可能是某筆記錄記錯了，建議先確認。": "⚠ 3分を超える調整があります。記録の誤りかもしれないので、先に確認してください。", "之後可按「↩ 復原」。": "あとで「↩ 元に戻す」を押せます。", "✔ 已校正 {n} 支電台限定影片的時長": "✔ ラジオ限定動画 {n} 本の長さを補正しました", "、": "、", "data.json 裡沒有 \"loop\" 欄位，一輪總長無法套用（讀到的 loop = {v}）。": "data.json に \"loop\" がないため、1周の長さを適用できません（読み取った loop = {v}）。", "有 {n} 支影片時長不到 {s} 秒（{ids}），可能抓到縮短版／預告而不是電台播的完整版，會讓後面全部對不上。請看 fetch_durations.py 的報告確認，或在「補資料」手動輸入正確時長。": "{n} 本の動画が {s} 秒未満です（{ids}）。ラジオで流れる完全版ではなく短縮版や予告を取得した可能性があり、以降がすべてずれます。fetch_durations.py のレポートを確認するか、「データ補完」で正しい長さを入力してください。", "data.json 沒有 fetched_at（API 資料更新日期）。重跑一次 fetch_durations.py 就會寫入。": "data.json に fetched_at（API データの更新日）がありません。fetch_durations.py を一度実行すると書き込まれます。", "✔ 已記錄：#{id} 在 {t} 開始": "✔ 記録しました：#{id} が {t} に開始", "請先在這支影片剛開始時按「這支剛開始」，或等頁面時間軸對上這支影片再按。": "この動画が始まった瞬間に「この動画が開始」を押すか、ページの時間軸がこの動画に合ってから押してください。", "請先選時間": "先に時刻を選んでください", "新增片段名稱（例如：開場走路、外送 Pizza）": "追加するパートの名前（例：オープニングの入場、ピザの出前）", "曲名／片段名稱": "曲名／パート名", "刪除「{n}」？（可用「復原」救回）": "「{n}」を削除しますか？（「元に戻す」で復元できます）", "✔ 已更新曲目清單": "✔ 曲リストを更新しました", "清除這個瀏覽器裡的補充資料？（可用「復原上一步」救回）": "このブラウザに保存した補足データを消去しますか？（「元に戻す」で復元できます）", "✔ 已還原備份": "✔ バックアップを復元しました", "備份檔格式不對": "バックアップファイルの形式が正しくありません", "時間格式：分:秒 或 時:分:秒（也可以留白）": "時間の形式：分:秒 または 時:分:秒（空欄も可）", "讀取 data.json 失敗：{m}。請用本機伺服器開啟（python3 -m http.server），不要直接雙擊 index.html。": "data.json の読み込みに失敗しました：{m}。index.html を直接ダブルクリックせず、ローカルサーバー（python3 -m http.server）で開いてください。",
    "到 YouTube 收看電台": "YouTubeでラジオを見る", "在這裡收看電台（按下才載入 YouTube 播放器）": "ここで視聴（押すと YouTube プレーヤーを読み込みます）", "關閉播放器": "プレーヤーを閉じる", "播放器由 YouTube 提供；載入後 Google 可能會設定 Cookie。若顯示無法播放，請改用連結。": "プレーヤーは YouTube が提供します。読み込み後、Google が Cookie を設定する場合があります。再生できない場合はリンクをご利用ください。", "選用的「在這裡收看」按鈕會載入 YouTube 播放器（youtube-nocookie.com），Google 可能設定 Cookie；沒按之前不會載入任何東西。": "任意の「ここで視聴」ボタンは YouTube プレーヤー（youtube-nocookie.com）を読み込み、Google が Cookie を設定する場合があります。押すまで何も読み込まれません。",
    "查詢中：{t}": "表示中：{t}", "回到即時": "リアルタイムに戻る",
    "開啟聊天室（新視窗）": "チャットを開く（新しいウィンドウ）",
    "關閉聊天室": "チャットを閉じる", "在這裡顯示聊天室": "ここにチャットを表示", "聊天室由 YouTube 提供；發言需要登入，部分瀏覽器會擋第三方 Cookie 而無法登入，這時請用「開啟聊天室（新視窗）」。": "チャットは YouTube が提供します。投稿にはログインが必要で、ブラウザによってはサードパーティ Cookie が遮断されログインできない場合があります。その場合は「チャットを開く（新しいウィンドウ）」をご利用ください。", "離開編輯模式": "編集モードを終了", "回到頂端": "ページの先頭へ", "選用的「在這裡收看」與「在這裡顯示聊天室」按鈕會載入 YouTube 內容，Google 可能設定 Cookie；沒按之前不會載入任何東西。": "任意の「ここで視聴」「ここにチャットを表示」ボタンは YouTube のコンテンツを読み込み、Google が Cookie を設定する場合があります。押すまで何も読み込まれません。",
    "隱私模式觀看（可能有廣告）": "プライバシーモードで視聴（広告が出る場合あり）", "用我的 YouTube 帳號觀看（Premium 免廣告）": "YouTube アカウントで視聴（Premium は広告なし）", "隱私模式（youtube-nocookie.com）：按下按鈕前不會向 YouTube 載入任何東西；播放時 Google 仍會收到你的 IP 與瀏覽器資訊，但不會帶入你已登入的帳號，所以 YouTube 不知道你有 Premium，可能會播放廣告。": "プライバシーモード（youtube-nocookie.com）：ボタンを押すまで YouTube には何も読み込みません。再生中、Google には IP アドレスとブラウザ情報が届きますが、ログイン中のアカウントは送られないため、Premium と認識されず広告が表示される場合があります。", "帳號模式（youtube.com）：Google 會讀取你已登入的帳號與 Cookie；這次觀看可能被記入你的觀看紀錄，影響推薦內容與廣告個人化；Premium 會員通常不會看到廣告。": "アカウントモード（youtube.com）：Google がログイン中のアカウントと Cookie を読み取ります。この視聴が視聴履歴に記録され、おすすめや広告のパーソナライズに影響する場合があります。Premium 会員は通常、広告が表示されません。", "不論哪種模式，本站都看不到你的帳號或觀看資料；頻道的觀看次數與廣告、Premium 收益由 YouTube 依自己的規則計算，與本站無關。": "どちらのモードでも、このサイトはあなたのアカウントや視聴データを見ることはできません。チャンネルの再生回数や広告・Premium の収益は YouTube が独自の規則で計算し、このサイトは関与しません。", "聊天室一律使用 youtube.com 才能登入發言：Google 會讀取你已登入的帳號與 Cookie（和帳號模式相同）。若瀏覽器擋第三方 Cookie 而無法登入，請改用「開啟聊天室（新視窗）」。": "チャットはログインして投稿できるよう、常に youtube.com を使います。Google がログイン中のアカウントと Cookie を読み取ります（アカウントモードと同じ）。ブラウザがサードパーティ Cookie をブロックしてログインできない場合は「チャットを開く（新しいウィンドウ）」をご利用ください。", "選用的觀看與聊天室按鈕會載入 YouTube 內容，Google 可能設定 Cookie 或讀取你已登入的帳號；沒按之前不會載入任何東西。": "任意の視聴・チャットボタンは YouTube のコンテンツを読み込み、Google が Cookie を設定したりログイン中のアカウントを読み取ったりする場合があります。押すまで何も読み込まれません。",
    "外觀": "テーマ", "外觀：自動（依裝置）": "テーマ：自動（端末に合わせる）", "外觀：深色": "テーマ：ダーク", "外觀：淺色": "テーマ：ライト",
    "固定在上方": "上部に固定", "取消固定": "固定を解除",
    "影片開始": "動画の開始", "時長 {d}（手動／計時）": "長さ {d}（手動／タイマー）", "第 {k} 首「{n}」起點 {t}": "{k}曲目「{n}」の開始 {t}", "第 {k} 首「{n}」同步": "{k}曲目「{n}」を同期", "註銷": "取り消し", "我的紀錄 {n}": "自分の記録 {n}", "我記錄的時間（{n}）": "記録した時刻（{n}）", "還沒有紀錄。": "まだ記録がありません。", "還沒有紀錄": "まだ記録がありません", "↩ 復原上一步": "↩ 直前の操作を元に戻す", "↩ 復原": "↩ 元に戻す", "差 {d}": "差 {d}", "#{a} → #{b}（中間：{list}）時長加總 {e}，你記錄的間隔 {g}，{diff}": "#{a} → #{b}（間：{list}）長さの合計 {e}、記録した間隔 {g}、{diff}", "這段包含電台限定影片，時長可能不準 → 可按下面「一鍵自動校正」。": "この区間にはラジオ限定動画が含まれ、長さが不正確な可能性があります → 下の「自動補正」を押せます。", "這段全是公開影片（時長來自 YouTube，應該準），比較可能是記錄時按早／按晚 → 可註銷可疑的那筆。": "この区間はすべて公開動画（長さは YouTube 由来で正確なはず）なので、記録を押すタイミングが早い／遅いのかもしれません → 怪しい記録を取り消せます。", "註銷 #{id} 那筆": "#{id} の記録を取り消す", "紀錄一致性檢查": "記録の整合性チェック", "每筆記錄是手按的（誤差約 1～3 秒），播放器延遲也會變動（幾秒到幾十秒），所以相鄰兩筆差十幾秒是正常的，不用處理；超過 {n} 秒才建議看。": "各記録は手で押したもの（誤差は約1～3秒）で、プレーヤーの遅延も数秒～数十秒変動します。隣り合う記録の差が十数秒でも正常で、対応は不要です。{n}秒を超える場合のみ確認をおすすめします。", "⚠ {n} 組偏大": "⚠ {n} 組がずれ大", "，其餘 {m} 組正常。": "、残り {m} 組は正常です。", "✔ 全部 {n} 組都在正常範圍。": "✔ 全 {n} 組が正常範囲内です。", "🔧 一鍵自動校正（只調整電台限定影片的時長）": "🔧 自動補正（ラジオ限定動画の長さのみ調整）", "正常範圍的 {n} 組": "正常範囲の {n} 組", "在電台剛切到某支影片的那一秒，選影片並填入當下時間（目前時區：{z}）。": "ラジオがある動画に切り替わった瞬間に、その動画を選び、その時刻を入力します（現在のタイムゾーン：{z}）。", "現在": "現在", "儲存": "保存", "還原預設": "初期設定に戻す", "目前基準：「{n}」開始於 {t}。校準只存在這個瀏覽器；要讓所有人生效，請改 data.json 的 anchor。": "現在の基準：「{n}」は {t} に開始。補正はこのブラウザにのみ保存されます。全員に反映するには data.json の anchor を変更してください。", "預計 {t}": "予定 {t}", "待辦：建議再記錄的地方": "やること：追加で記録するとよい箇所", "① 這些影片的時長還缺，請記錄它們的「開始」（{n}）：": "① これらの動画は長さが不足しています。「開始」を記録してください（{n}）：", "② 這些區段中間夾著時長不確定的影片（電台限定／估計值），又離最近一筆記錄很遠，誤差可能累積，建議在那附近記一筆：": "② これらの区間には長さが不確かな動画（ラジオ限定／推定値）が含まれ、最も近い記録からも遠いため誤差が蓄積する可能性があります。その付近で1件記録してください：", "#{a} → #{b} 之間約 {m} 分鐘沒有記錄，其中 {n} 支時長不確定 → 記 {item}": "#{a} → #{b} の間は約 {m} 分記録がなく、そのうち {n} 本は長さが不確か → {item} を記録", "③ 一輪總長驗證：": "③ 1周の長さの検証：", "依你的記錄（{n} 筆、跨 {loops} 輪）推估約 {L}（± {se} 秒），目前使用 {cur}。": "記録（{n} 件、{loops} 周分）から約 {L}（± {se} 秒）と推定。現在は {cur} を使用中。", "差 {d} 秒，建議更新。": "{d} 秒のずれがあり、更新をおすすめします。", "套用 {l} 並重新校正": "{l} を適用して再補正", "差異在誤差範圍內，不需要改。": "差は誤差の範囲内で、変更は不要です。", "記錄還不夠（需要跨 2 輪以上、至少 3 筆）。同一支影片隔幾輪再記一次最有幫助。": "記録がまだ足りません（2周以上にまたがる記録が3件以上必要）。同じ動画を数周おいてもう一度記録するのが最も有効です。", "現在：#{id} {title}": "現在：#{id} {title}", "／第 {k} 首 {n}": "／{k}曲目 {n}", "起點": "開始位置", "這首剛開始（記錄）": "この曲が今始まった（記録）", "＋前": "＋前", "在這首之前新增一段（例如開場、外送 Pizza）": "この曲の前に区間を追加（例：オープニング、ピザ配達）", "改名": "名前を変更", "刪除": "削除", "（時長未知）": "（長さ不明）", "留白＝未知": "空欄＝不明", "▶ 這支剛開始": "▶ これが今始まった", "■ 這支剛結束": "■ これが今終わった", "曲目依起點時間排序": "曲を開始位置順に並べ替え", "＋新增片段（最後）": "＋区間を追加（最後）", "已於 {t} 開始計時": "{t} にタイマー開始", "已記錄的播放時間（{n}）": "記録済みの再生時刻（{n}）", "▶ 跳到現在播的曲目": "▶ 今流れている曲へ移動", "在這裡補上缺的時長與曲目起點，會存在這個瀏覽器；滿意後按「匯出」把結果存成 data.json 再上傳。起點格式：分:秒 或 時:分:秒。": "ここで不足している長さや曲の開始位置を補います。内容はこのブラウザに保存されます。満足したら「data.json を書き出し」で data.json として保存し、アップロードしてください。開始位置の形式：分:秒 または 時:分:秒。", "快速記錄：電台剛切到哪一支？": "クイック記録：ラジオはどの動画に切り替わった？", "看到電台切換的瞬間，按下面對應的那一顆，就會把「現在」記成它的開始時間（頁面目前推算正在播 #{id}，所以列出接下來的 3 支）。★＝還缺這筆紀錄。按錯可按「↩ 復原」。": "ラジオが切り替わった瞬間に、下の該当ボタンを押すと「今」がその開始時刻として記録されます（ページは現在 #{id} が再生中と推定しているため、次の3本を表示）。★＝この記録がまだありません。押し間違えたら「↩ 元に戻す」を押してください。", "一輪總長": "1周の長さ", "只缺一支影片時長時，可由總長自動推算": "動画1本の長さだけが不足している場合は、1周の長さから自動で算出できます", "記錄播放時間": "再生時刻を記録", "電台切到某支影片的瞬間，選那支影片並按「記錄現在」。記錄越多，缺的時長越能自動算出（不限於缺時長的影片）。": "ラジオがある動画に切り替わった瞬間に、その動画を選んで「今を記録」を押します。記録が増えるほど、不足している長さを自動で算出できます（長さが不足している動画に限りません）。", "— 先選影片 —": "— 先に動画を選択 —", "整支影片剛開始": "動画全体が今始まった", "第 {k} 首剛開始：{n}": "{k}曲目が今始まった：{n}", "記錄現在": "今を記録", "用這個時間記錄": "この時刻で記録", "步驟：① 選影片（電台正在播的那一支）② 按「記錄現在」。記的是你選的那支；按錯可按「復原」。（★＝時長還缺的影片　◆＝電台限定）": "手順：① 動画を選ぶ（ラジオが再生中のもの）② 「今を記録」を押す。選んだ動画が記録されます。押し間違えたら「元に戻す」を押してください。（★＝長さが不足している動画　◆＝ラジオ限定）", "頁面目前推算正在播：": "ページの推定では現在再生中：", "第 {a}/{b} 支 #{id}「{t}」{trk}": "{a}/{b} 本目 #{id}「{t}」{trk}", "，{n}": "、{n}", "（不在下方清單，取消勾選「只顯示缺資料的」可看到）": "（下のリストにはありません。「データ不足のみ表示」のチェックを外すと表示されます）", "未知時長 {n} 支，已由紀錄算出 {s} 支（獨立約束 {r} 條）": "長さ不明 {n} 本、記録から算出済み {s} 本（独立した制約 {r} 件）", "；還缺：": "；不足：", "只顯示缺資料的": "データ不足のみ表示", "匯出 data.json": "data.json を書き出し", "備份紀錄": "記録をバックアップ", "還原紀錄": "記録を復元", "清除本機補充資料": "ローカルの補足データを消去", "沒有缺資料的影片。": "データ不足の動画はありません。",
    "日期與時間": "日付と時刻",
    "聊天室放到下方": "チャットを下に", "聊天室放到右邊": "チャットを右に",
    "24 小時制": "24時間制", "12 小時制（上午／下午）": "12時間制（午前/午後）", "時間格式": "時刻の表示形式",
    "▶ 現在播放中": "▶ 再生中", "本輪接下來（本輪還剩 {d}）": "この周の残り（あと {d}）", "下一輪（{t} 起）": "次の周（{t} から）", "（{d} 後）": "（{d} 後）", "頻道出現 {n} 支新影片，尚未計入電台時間軸（不影響目前的播放推算）：": "チャンネルに新着動画が {n} 本あります。まだラジオのタイムラインには入っていません（再生位置の計算には影響しません）：", "▶ 電台現在正在播這支": "▶ いまラジオでこの動画が流れている", "⏱ 電台剛換影片": "⏱ いま動画が切り替わった", "ACAね in chat": "ACAね in chat", "只記錄 ZTMY TV 頻道帳號在電台聊天室的發言，最多保存 30 天；翻譯由 AI 產生，僅供參考。": "ZTMY TV チャンネルのアカウントによるラジオのチャット発言のみを記録し、保存は最大 30 日です。翻訳は AI によるもので参考用です。", "還沒有記錄到ACAね 的發言。（從開始記錄後才有，最多保存 30 天）": "ACAね の発言はまだ記録されていません。（記録開始以降のみ、保存は最大 30 日）", "暫時讀不到ACAね 的發言，請稍後再試。": "ACAね の発言を読み込めませんでした。しばらくしてからお試しください。", "讀取中…": "読み込み中…", "AI 翻譯": "AI 翻訳", "按對時按鈕時，網站會匿名送出調整的秒數（不含任何個人資料），用來發現電台內容是否有變動。": "時刻合わせのボタンを押すと、調整した秒数を匿名で送信します（個人情報は含みません）。ラジオの内容の変化に気づくために使います。", "⏱ 剛換到這首": "⏱ いまこの曲に切り替わった", "⏱ 剛換到下一首：{t}": "⏱ いま次の曲に切り替わった：{t}", "多首歌的影片（例如演唱會）換歌時也能用，按鈕會變成「這首／下一首」。": "複数の曲が入った動画（ライブなど）では曲が変わったときにも使えます。ボタンが「この曲／次の曲」に変わります。", "⏱ 剛換到這支": "⏱ いまこの動画に切り替わった", "⏱ 剛換到下一支：{t}": "⏱ いま次の動画に切り替わった：{t}", "直播有延遲，網站可能和你看到的畫面差幾秒到幾十秒。電台換影片的瞬間按一下就會對齊：卡片已經顯示新的那支，按「剛換到這支」；卡片還停在上一支，按「剛換到下一支」（只存在這個瀏覽器）。": "ライブ配信には遅延があるため、見ている画面と数秒～数十秒ずれることがあります。ラジオの動画が切り替わった瞬間に一度押すと合わせられます。カードがすでに新しい動画なら「この動画に切り替わった」、まだ前の動画なら「次の動画に切り替わった」を押してください（このブラウザにのみ保存）。", "對時方法：打開播放器（或 YouTube），在電台換影片的瞬間，按上方卡片的「⏱ 剛換到這支」或「⏱ 剛換到下一支」（看卡片顯示的是哪一支），就會自動對齊。做一次就好，會記在這個瀏覽器。": "合わせ方：プレーヤー（または YouTube）を開き、ラジオの動画が切り替わった瞬間に、上のカードの「⏱ いまこの動画に切り替わった」または「⏱ いま次の動画に切り替わった」（カードの表示に合わせて）を押すと自動で合わせます。一度で十分で、このブラウザに記憶されます。", "差距超過 3 分鐘（{d} 秒），可能按錯按鈕了。請在電台剛換影片的瞬間再按一次，或用 ±1／±5 手動調整。": "差が3分を超えています（{d} 秒）。押すボタンを間違えたかもしれません。動画が切り替わった瞬間にもう一度押すか、±1／±5 で手動調整してください。", "語言": "言語", "（推測，待確認）": "（推定・未確認）", "待確認的新影片（尚未排入電台時間軸，不影響上面的推算）": "確認待ちの新着動画（まだラジオのタイムラインに入っていません。上の計算には影響しません）", "對時小提醒": "時刻合わせのヒント", "這個網站的時間是推算出來的。直播有延遲，所以可能和你看到的畫面差幾秒到幾十秒。": "このサイトの時刻は計算によるものです。ライブ配信には遅延があるため、見ている画面と数秒～数十秒ずれることがあります。", "對時方法：打開播放器（或 YouTube），在電台換到下一支影片的瞬間，按上方卡片的「⏱ 電台剛換影片」，就會自動對齊。做一次就好，會記在這個瀏覽器。": "合わせ方：プレーヤー（または YouTube）を開き、ラジオが次の動画に切り替わった瞬間に、上のカードの「⏱ いま動画が切り替わった」を押すと自動で合わせます。一度で十分で、このブラウザに記憶されます。", "去打開播放器": "プレーヤーへ", "知道了": "OK", "不再顯示": "今後表示しない", "直播有延遲，網站時間可能和你看到的畫面差幾秒到幾十秒。看到電台換影片的瞬間按「⏱ 電台剛換影片」就會自動對齊（只存在這個瀏覽器）。": "ライブ配信には遅延があるため、ページの時刻は見ている画面と数秒～数十秒ずれることがあります。ラジオの動画が切り替わった瞬間に「⏱ いま動画が切り替わった」を押すと自動で合わせます（このブラウザにのみ保存）。", "現在離推算的換片時間差 {d} 秒，差太多了，可能不是剛換影片。請在畫面剛切換的瞬間再按一次，或用 ±1／±5 手動調整。": "予想される切り替え時刻から {d} 秒離れていて、差が大きすぎます。切り替わった直後ではないかもしれません。画面が切り替わった瞬間にもう一度押すか、±1／±5 で手動調整してください。", "已複製時間 {t}。接著在開啟的 GitHub 頁面按「Run workflow」，填入 YouTube ID「{id}」和這個時間（若不是剛開始播，也要填已播秒數）。": "時刻 {t} をコピーしました。開いた GitHub のページで「Run workflow」を押し、YouTube ID「{id}」とこの時刻を入力してください（始まったばかりでない場合は再生済みの秒数も）。",
  },
  "zh-CN": {
    "ZTMY TV 電台時刻表": "ZTMY TV 电台时刻表",
    "接下來": "接下来",
    "校準": "校准",
    "補資料": "补数据",
    "即時": "即时",
    "自動（依時區）": "自动（依时区）",
    "校時：電腦時鐘快 {n} 秒，已自動補正（±{e}ms）": "校时：电脑时钟快 {n} 秒，已自动补正（±{e}ms）",
    "校時：電腦時鐘慢 {n} 秒，已自動補正（±{e}ms）": "校时：电脑时钟慢 {n} 秒，已自动补正（±{e}ms）",
    "校時失敗，使用電腦時鐘": "校时失败，使用电脑时钟",
    "第 {a}/{b} 支影片（#{id}）": "第 {a}/{b} 支视频（#{id}）",
    "曲目起點未知": "曲目起点未知",
    "（或其後起點未記錄的片段）": "（或其后起点未记录的片段）",
    "（時長為估計值）": "（时长为估计值）",
    "以你最近一次記錄（{t}，#{id}）為基準推算": "以你最近一次记录（{t}，#{id}）为基准推算",
    "{a} / {b}　（一輪 {L}，輪內位置 {p}）": "{a} / {b}　（一轮 {L}，轮内位置 {p}）",
    "歸零": "归零",
    "展開": "展开",
    "電台限定": "电台限定",
    "只有電台播放，YouTube 頻道沒有公開這支影片": "只有电台播放，YouTube 频道没有公开这支视频",
    "顯示接下來": "显示接下来",
    "支影片": "支视频",
    "這支影片接下來的曲目": "这支视频接下来的曲目",
    "起點未知": "起点未知",
    "缺少影片時長，無法推算。": "缺少视频时长，无法推算。",
    "下次開始：": "下次开始：",
    "時長 ": "时长 ",
    "（估計值）": "（估计值）",
    "（由紀錄推算）": "（由记录推算）",
    "（手動）": "（手动）",
    "（或其後片段）": "（或其后片段）",
    "搜尋曲名／影片名": "搜索曲名／视频名",
    "兩邊都有": "两边都有",
    "只有電台有（不在已知清單）": "只有电台有（不在已知清单）",
    "只有已知清單有（電台沒播）": "只有已知清单有（电台没播）",
    "含非曲目（MC、導覽、講座影片）": "含非曲目（MC、导览、讲座视频）",
    "沒有符合的曲目": "没有符合的曲目",
    "虛線 = 已知清單有、電台沒播。電台另有 {n} 個曲名未知的曲目，無法搜尋。　◆／電台限定＝只有電台播放、頻道沒有公開的影片。搜尋會比對曲名與影片標題。": "虚线 = 已知清单有、电台没播。电台另有 {n} 个曲名未知的曲目，无法搜索。　◆／电台限定＝只有电台播放、频道没有公开的视频。搜索会比对曲名与视频标题。",
    "已知曲目清單：{x}　電台：{y}": "已知曲目清单：{x}　电台：{y}",
    "沒有": "没有",
    "播 {n} 個出處": "播 {n} 个出处",
    "輪內 {p}{u}　下次：{t}": "轮内 {p}{u}　下次：{t}",
    "（影片開頭起算，曲目起點未知）": "（视频开头起算，曲目起点未知）",
    "電台目前沒有收錄這首。": "电台目前没有收录这首。",
    "有 {n} 支影片時長仍是估計值（{ids}），推算可能有誤。": "有 {n} 支视频时长仍是估计值（{ids}），推算可能有误。",
    "有 {n} 支多曲影片的曲目起點不完整（{ids}），這些影片只能顯示到「哪一支影片」，無法指出是哪一首。": "有 {n} 支多曲视频的曲目起点不完整（{ids}），这些视频只能显示到「哪一支视频」，无法指出是哪一首。",
    "YouTube API 資料已超過 30 天沒有更新（{d} 天）。依 YouTube API 政策需定期刷新，資料可能過時。": "YouTube API 数据已超过 30 天没有更新（{d} 天）。依 YouTube API 政策需定期刷新，数据可能过时。",
    "非官方粉絲製作，與ずっと真夜中でいいのに。（ZUTOMAYO）及其相關單位、YouTube 無關。": "非官方粉丝制作，与ずっと真夜中でいいのに。（ZUTOMAYO）及其相关单位、YouTube 无关。",
    "這是依電台播放順序與影片時長「推算」的時間表，不是即時資料。播放延遲、記錄誤差與部分時長為估計值，可能有數秒到數分鐘的誤差，請以 YouTube 實際播放為準。": "这是依电台播放顺序与视频时长「推算」的时间表，不是即时数据。播放延迟、记录误差与部分时长为估计值，可能有数秒到数分钟的误差，请以 YouTube 实际播放为准。",
    "影片 ID／時長取自 YouTube Data API（最後更新：{d}）。使用本站即表示你知道會向公開時間伺服器（worldtimeapi.org、timeapi.io、cloudflare.com）查詢時間做校正，對方看得到你的 IP；字型來自 Google Fonts。": "视频 ID／时长取自 YouTube Data API（最后更新：{d}）。使用本站即表示你知道会向公开时间服务器（worldtimeapi.org、timeapi.io、cloudflare.com）查找时间做校正，对方看得到你的 IP；字体来自 Google Fonts。",
    "未記錄": "未记录",
    "◆／「電台限定」＝只有電台播放、YouTube 頻道沒有公開的影片（時長與曲目起點只能靠記錄取得）。": "◆／「电台限定」＝只有电台播放、YouTube 频道没有公开的视频（时长与曲目起点只能靠记录取得）。",
    "請到「補資料」補上。": "请到「补数据」补上。",
    "公開影片可重跑 fetch_durations.py 自動抓取，其餘請到「補資料」補上。": "公开视频可重跑 fetch_durations.py 自动抓取，其余请到「补数据」补上。",
    "請重跑 fetch_durations.py 並重新上傳。": "请重跑 fetch_durations.py 并重新上传。",
    "編輯模式：你的記錄只存在這個瀏覽器，清除瀏覽資料就會消失，請定期用「備份紀錄」下載。": "编辑模式：你的记录只存在这个浏览器，清除浏览数据就会消失，请定期用「备份记录」下载。",
    "請先選影片": "请先选视频",
    "✔ 已記錄：「{n}」在 {t} 開始": "✔ 已记录：「{n}」在 {t} 开始",
    "這首要從影片開頭起算：請先在這支影片剛開始時，選「整支影片剛開始」並按記錄，再回來記這首。": "这首要从视频开头起算：请先在这支视频刚开始时，选「整支视频刚开始」并按记录，再回来记这首。",
    "✔ 已同步：現在是「{n}」開始（已用它重新對齊）": "✔ 已同步：现在是「{n}」开始（已用它重新对齐）",
    "✔ 已記錄：「{n}」起點 {t}": "✔ 已记录：「{n}」起点 {t}",
    "沒有可復原的動作": "没有可复原的动作",
    "↩ 已復原上一步": "↩ 已复原上一步",
    "✔ 已記錄：#{id} 在 {t} 結束（#{nx} 開始）": "✔ 已记录：#{id} 在 {t} 结束（#{nx} 开始）",
    "；時長 {d}": "；时长 {d}",
    "找不到正在播放的影片。": "找不到正在播放的视频。",
    "沒有電台限定影片可校正。": "没有电台限定视频可校正。",
    "目前的記錄還不足以校正，或已經很一致。": "目前的记录还不足以校正，或已经很一致。",
    "將調整 {n} 支電台限定影片的時長（公開影片的 YouTube 時長不會動）：": "将调整 {n} 支电台限定视频的时长（公开视频的 YouTube 时长不会动）：",
    "⚠ 有調整超過 3 分鐘，可能是某筆記錄記錯了，建議先確認。": "⚠ 有调整超过 3 分钟，可能是某笔记录记错了，建议先确认。",
    "之後可按「↩ 復原」。": "之后可按「↩ 复原」。",
    "✔ 已校正 {n} 支電台限定影片的時長": "✔ 已校正 {n} 支电台限定视频的时长",
    "data.json 裡沒有 \"loop\" 欄位，一輪總長無法套用（讀到的 loop = {v}）。": "data.json 里没有 \"loop\" 字段，一轮总长无法套用（读到的 loop = {v}）。",
    "有 {n} 支影片時長不到 {s} 秒（{ids}），可能抓到縮短版／預告而不是電台播的完整版，會讓後面全部對不上。請看 fetch_durations.py 的報告確認，或在「補資料」手動輸入正確時長。": "有 {n} 支视频时长不到 {s} 秒（{ids}），可能抓到缩短版／预告而不是电台播的完整版，会让后面全部对不上。请看 fetch_durations.py 的报告确认，或在「补数据」手动输入正确时长。",
    "data.json 沒有 fetched_at（API 資料更新日期）。重跑一次 fetch_durations.py 就會寫入。": "data.json 没有 fetched_at（API 数据更新日期）。重跑一次 fetch_durations.py 就会写入。",
    "✔ 已記錄：#{id} 在 {t} 開始": "✔ 已记录：#{id} 在 {t} 开始",
    "請先在這支影片剛開始時按「這支剛開始」，或等頁面時間軸對上這支影片再按。": "请先在这支视频刚开始时按「这支刚开始」，或等页面时间轴对上这支视频再按。",
    "請先選時間": "请先选时间",
    "新增片段名稱（例如：開場走路、外送 Pizza）": "添加片段名称（例如：开场走路、外送 Pizza）",
    "曲名／片段名稱": "曲名／片段名称",
    "刪除「{n}」？（可用「復原」救回）": "删除「{n}」？（可用「复原」救回）",
    "✔ 已更新曲目清單": "✔ 已更新曲目清单",
    "清除這個瀏覽器裡的補充資料？（可用「復原上一步」救回）": "清除这个浏览器里的补充数据？（可用「复原上一步」救回）",
    "✔ 已還原備份": "✔ 已还原备份",
    "備份檔格式不對": "备份文件格式不对",
    "時間格式：分:秒 或 時:分:秒（也可以留白）": "时间格式：分:秒 或 时:分:秒（也可以留白）",
    "讀取 data.json 失敗：{m}。請用本機伺服器開啟（python3 -m http.server），不要直接雙擊 index.html。": "读取 data.json 失败：{m}。请用本机服务器打开（python3 -m http.server），不要直接双击 index.html。",
    "到 YouTube 收看電台": "到 YouTube 收看电台",
    "在這裡收看電台（按下才載入 YouTube 播放器）": "在这里收看电台（按下才加载 YouTube 播放器）",
    "關閉播放器": "关闭播放器",
    "播放器由 YouTube 提供；載入後 Google 可能會設定 Cookie。若顯示無法播放，請改用連結。": "播放器由 YouTube 提供；加载后 Google 可能会设置 Cookie。若显示无法播放，请改用链接。",
    "選用的「在這裡收看」按鈕會載入 YouTube 播放器（youtube-nocookie.com），Google 可能設定 Cookie；沒按之前不會載入任何東西。": "选用的「在这里收看」按钮会加载 YouTube 播放器（youtube-nocookie.com），Google 可能设置 Cookie；没按之前不会加载任何东西。",
    "查詢中：{t}": "查询中：{t}",
    "回到即時": "回到即时",
    "開啟聊天室（新視窗）": "打开聊天室（新窗口）",
    "關閉聊天室": "关闭聊天室",
    "在這裡顯示聊天室": "在这里显示聊天室",
    "聊天室由 YouTube 提供；發言需要登入，部分瀏覽器會擋第三方 Cookie 而無法登入，這時請用「開啟聊天室（新視窗）」。": "聊天室由 YouTube 提供；发言需要登录，部分浏览器会拦截第三方 Cookie 而无法登录，这时请用「打开聊天室（新窗口）」。",
    "離開編輯模式": "离开编辑模式",
    "回到頂端": "回到顶端",
    "選用的「在這裡收看」與「在這裡顯示聊天室」按鈕會載入 YouTube 內容，Google 可能設定 Cookie；沒按之前不會載入任何東西。": "选用的「在这里收看」与「在这里显示聊天室」按钮会加载 YouTube 内容，Google 可能设置 Cookie；没按之前不会加载任何东西。",
    "隱私模式觀看（可能有廣告）": "隐私模式观看（可能有广告）",
    "用我的 YouTube 帳號觀看（Premium 免廣告）": "用我的 YouTube 帐号观看（Premium 免广告）",
    "隱私模式（youtube-nocookie.com）：按下按鈕前不會向 YouTube 載入任何東西；播放時 Google 仍會收到你的 IP 與瀏覽器資訊，但不會帶入你已登入的帳號，所以 YouTube 不知道你有 Premium，可能會播放廣告。": "隐私模式（youtube-nocookie.com）：按下按钮前不会向 YouTube 加载任何东西；播放时 Google 仍会收到你的 IP 与浏览器信息，但不会带入你已登录的帐号，所以 YouTube 不知道你有 Premium，可能会播放广告。",
    "帳號模式（youtube.com）：Google 會讀取你已登入的帳號與 Cookie；這次觀看可能被記入你的觀看紀錄，影響推薦內容與廣告個人化；Premium 會員通常不會看到廣告。": "帐号模式（youtube.com）：Google 会读取你已登录的帐号与 Cookie；这次观看可能被记入你的观看记录，影响推荐内容与广告个性化；Premium 会员通常不会看到广告。",
    "不論哪種模式，本站都看不到你的帳號或觀看資料；頻道的觀看次數與廣告、Premium 收益由 YouTube 依自己的規則計算，與本站無關。": "不论哪种模式，本站都看不到你的帐号或观看数据；频道的观看次数与广告、Premium 收益由 YouTube 依自己的规则计算，与本站无关。",
    "聊天室一律使用 youtube.com 才能登入發言：Google 會讀取你已登入的帳號與 Cookie（和帳號模式相同）。若瀏覽器擋第三方 Cookie 而無法登入，請改用「開啟聊天室（新視窗）」。": "聊天室一律使用 youtube.com 才能登录发言：Google 会读取你已登录的帐号与 Cookie（和帐号模式相同）。若浏览器拦截第三方 Cookie 而无法登录，请改用「打开聊天室（新窗口）」。",
    "選用的觀看與聊天室按鈕會載入 YouTube 內容，Google 可能設定 Cookie 或讀取你已登入的帳號；沒按之前不會載入任何東西。": "选用的观看与聊天室按钮会加载 YouTube 内容，Google 可能设置 Cookie 或读取你已登录的帐号；没按之前不会加载任何东西。",
    "外觀": "外观",
    "外觀：自動（依裝置）": "外观：自动（依设备）",
    "外觀：深色": "外观：深色",
    "外觀：淺色": "外观：浅色",
    "固定在上方": "固定在上方", "取消固定": "取消固定",
    "影片開始": "视频开始", "時長 {d}（手動／計時）": "时长 {d}（手动／计时）", "第 {k} 首「{n}」起點 {t}": "第 {k} 首「{n}」起点 {t}", "註銷": "注销", "我的紀錄 {n}": "我的记录 {n}", "我記錄的時間（{n}）": "我记录的时间（{n}）", "還沒有紀錄。": "还没有记录。", "還沒有紀錄": "还没有记录", "↩ 復原上一步": "↩ 复原上一步", "↩ 復原": "↩ 复原", "#{a} → #{b}（中間：{list}）時長加總 {e}，你記錄的間隔 {g}，{diff}": "#{a} → #{b}（中间：{list}）时长加总 {e}，你记录的间隔 {g}，{diff}", "這段包含電台限定影片，時長可能不準 → 可按下面「一鍵自動校正」。": "这段包含电台限定视频，时长可能不准 → 可按下面「一键自动校正」。", "這段全是公開影片（時長來自 YouTube，應該準），比較可能是記錄時按早／按晚 → 可註銷可疑的那筆。": "这段全是公开视频（时长来自 YouTube，应该准），比较可能是记录时按早／按晚 → 可注销可疑的那笔。", "註銷 #{id} 那筆": "注销 #{id} 那笔", "紀錄一致性檢查": "记录一致性检查", "每筆記錄是手按的（誤差約 1～3 秒），播放器延遲也會變動（幾秒到幾十秒），所以相鄰兩筆差十幾秒是正常的，不用處理；超過 {n} 秒才建議看。": "每笔记录是手按的（误差约 1～3 秒），播放器延迟也会变动（几秒到几十秒），所以相邻两笔差十几秒是正常的，不用处理；超过 {n} 秒才建议看。", "⚠ {n} 組偏大": "⚠ {n} 组偏大", "，其餘 {m} 組正常。": "，其余 {m} 组正常。", "✔ 全部 {n} 組都在正常範圍。": "✔ 全部 {n} 组都在正常范围。", "🔧 一鍵自動校正（只調整電台限定影片的時長）": "🔧 一键自动校正（只调整电台限定视频的时长）", "正常範圍的 {n} 組": "正常范围的 {n} 组", "在電台剛切到某支影片的那一秒，選影片並填入當下時間（目前時區：{z}）。": "在电台刚切到某支视频的那一秒，选视频并填入当下时间（目前时区：{z}）。", "現在": "现在", "儲存": "保存", "還原預設": "还原缺省", "目前基準：「{n}」開始於 {t}。校準只存在這個瀏覽器；要讓所有人生效，請改 data.json 的 anchor。": "目前基准：「{n}」开始于 {t}。校准只存在这个浏览器；要让所有人生效，请改 data.json 的 anchor。", "預計 {t}": "预计 {t}", "待辦：建議再記錄的地方": "待办：建议再记录的地方", "① 這些影片的時長還缺，請記錄它們的「開始」（{n}）：": "① 这些视频的时长还缺，请记录它们的「开始」（{n}）：", "② 這些區段中間夾著時長不確定的影片（電台限定／估計值），又離最近一筆記錄很遠，誤差可能累積，建議在那附近記一筆：": "② 这些区段中间夹着时长不确定的视频（电台限定／估计值），又离最近一笔记录很远，误差可能累积，建议在那附近记一笔：", "#{a} → #{b} 之間約 {m} 分鐘沒有記錄，其中 {n} 支時長不確定 → 記 {item}": "#{a} → #{b} 之间约 {m} 分钟没有记录，其中 {n} 支时长不确定 → 记 {item}", "③ 一輪總長驗證：": "③ 一轮总长验证：", "依你的記錄（{n} 筆、跨 {loops} 輪）推估約 {L}（± {se} 秒），目前使用 {cur}。": "依你的记录（{n} 笔、跨 {loops} 轮）推估约 {L}（± {se} 秒），目前使用 {cur}。", "差 {d} 秒，建議更新。": "差 {d} 秒，建议更新。", "套用 {l} 並重新校正": "套用 {l} 并重新校正", "差異在誤差範圍內，不需要改。": "差异在误差范围内，不需要改。", "記錄還不夠（需要跨 2 輪以上、至少 3 筆）。同一支影片隔幾輪再記一次最有幫助。": "记录还不够（需要跨 2 轮以上、至少 3 笔）。同一支视频隔几轮再记一次最有帮助。", "現在：#{id} {title}": "现在：#{id} {title}", "起點": "起点", "這首剛開始（記錄）": "这首刚开始（记录）", "在這首之前新增一段（例如開場、外送 Pizza）": "在这首之前添加一段（例如开场、外送 Pizza）", "刪除": "删除", "（時長未知）": "（时长未知）", "▶ 這支剛開始": "▶ 这支刚开始", "■ 這支剛結束": "■ 这支刚结束", "曲目依起點時間排序": "曲目依起点时间排序", "＋新增片段（最後）": "＋添加片段（最后）", "已於 {t} 開始計時": "已于 {t} 开始计时", "已記錄的播放時間（{n}）": "已记录的播放时间（{n}）", "▶ 跳到現在播的曲目": "▶ 跳到现在播的曲目", "在這裡補上缺的時長與曲目起點，會存在這個瀏覽器；滿意後按「匯出」把結果存成 data.json 再上傳。起點格式：分:秒 或 時:分:秒。": "在这里补上缺的时长与曲目起点，会存在这个浏览器；满意后按「导出」把结果存成 data.json 再上传。起点格式：分:秒 或 时:分:秒。", "快速記錄：電台剛切到哪一支？": "快速记录：电台刚切到哪一支？", "看到電台切換的瞬間，按下面對應的那一顆，就會把「現在」記成它的開始時間（頁面目前推算正在播 #{id}，所以列出接下來的 3 支）。★＝還缺這筆紀錄。按錯可按「↩ 復原」。": "看到电台切换的瞬间，按下面对应的那一颗，就会把「现在」记成它的开始时间（页面目前推算正在播 #{id}，所以列出接下来的 3 支）。★＝还缺这笔记录。按错可按「↩ 复原」。", "一輪總長": "一轮总长", "只缺一支影片時長時，可由總長自動推算": "只缺一支视频时长时，可由总长自动推算", "記錄播放時間": "记录播放时间", "電台切到某支影片的瞬間，選那支影片並按「記錄現在」。記錄越多，缺的時長越能自動算出（不限於缺時長的影片）。": "电台切到某支视频的瞬间，选那支视频并按「记录现在」。记录越多，缺的时长越能自动算出（不限于缺时长的视频）。", "— 先選影片 —": "— 先选视频 —", "整支影片剛開始": "整支视频刚开始", "第 {k} 首剛開始：{n}": "第 {k} 首刚开始：{n}", "記錄現在": "记录现在", "用這個時間記錄": "用这个时间记录", "步驟：① 選影片（電台正在播的那一支）② 按「記錄現在」。記的是你選的那支；按錯可按「復原」。（★＝時長還缺的影片　◆＝電台限定）": "步骤：① 选视频（电台正在播的那一支）② 按「记录现在」。记的是你选的那支；按错可按「复原」。（★＝时长还缺的视频　◆＝电台限定）", "頁面目前推算正在播：": "页面目前推算正在播：", "（不在下方清單，取消勾選「只顯示缺資料的」可看到）": "（不在下方清单，取消勾选「只显示缺数据的」可看到）", "未知時長 {n} 支，已由紀錄算出 {s} 支（獨立約束 {r} 條）": "未知时长 {n} 支，已由记录算出 {s} 支（独立约束 {r} 条）", "；還缺：": "；还缺：", "只顯示缺資料的": "只显示缺数据的", "匯出 data.json": "导出 data.json", "備份紀錄": "备份记录", "還原紀錄": "还原记录", "清除本機補充資料": "清除本机补充数据", "沒有缺資料的影片。": "没有缺数据的视频。",
    "日期與時間": "日期与时间",
    "聊天室放到下方": "聊天室放到下方", "聊天室放到右邊": "聊天室放到右边",
    "24 小時制": "24 小时制", "12 小時制（上午／下午）": "12 小时制（上午／下午）", "時間格式": "时间格式",
    "▶ 現在播放中": "▶ 现在播放中", "本輪接下來（本輪還剩 {d}）": "本轮接下来（本轮还剩 {d}）", "下一輪（{t} 起）": "下一轮（{t} 起）", "（{d} 後）": "（{d} 后）", "頻道出現 {n} 支新影片，尚未計入電台時間軸（不影響目前的播放推算）：": "频道出现 {n} 个新视频，尚未计入电台时间轴（不影响当前的播放推算）：", "▶ 電台現在正在播這支": "▶ 电台现在正在播这个", "⏱ 電台剛換影片": "⏱ 电台刚换视频", "ACAね in chat": "ACAね in chat", "只記錄 ZTMY TV 頻道帳號在電台聊天室的發言，最多保存 30 天；翻譯由 AI 產生，僅供參考。": "只记录 ZTMY TV 频道账号在电台聊天室的发言，最多保存 30 天；翻译由 AI 生成，仅供参考。", "還沒有記錄到ACAね 的發言。（從開始記錄後才有，最多保存 30 天）": "还没有记录到ACAね 的发言。（从开始记录后才有，最多保存 30 天）", "暫時讀不到ACAね 的發言，請稍後再試。": "暂时读不到ACAね 的发言，请稍后再试。", "讀取中…": "读取中…", "AI 翻譯": "AI 翻译", "按對時按鈕時，網站會匿名送出調整的秒數（不含任何個人資料），用來發現電台內容是否有變動。": "点击对时按钮时，网站会匿名发送调整的秒数（不含任何个人数据），用来发现电台内容是否有变动。", "⏱ 剛換到這首": "⏱ 刚换到这首", "⏱ 剛換到下一首：{t}": "⏱ 刚换到下一首：{t}", "多首歌的影片（例如演唱會）換歌時也能用，按鈕會變成「這首／下一首」。": "多首歌的视频（例如演唱会）换歌时也能用，按钮会变成“这首／下一首”。", "⏱ 剛換到這支": "⏱ 刚换到这个", "⏱ 剛換到下一支：{t}": "⏱ 刚换到下一个：{t}", "直播有延遲，網站可能和你看到的畫面差幾秒到幾十秒。電台換影片的瞬間按一下就會對齊：卡片已經顯示新的那支，按「剛換到這支」；卡片還停在上一支，按「剛換到下一支」（只存在這個瀏覽器）。": "直播有延迟，网站可能和你看到的画面差几秒到几十秒。电台换视频的瞬间点一下就会对齐：卡片已经显示新的那个，点“刚换到这个”；卡片还停在上一个，点“刚换到下一个”（只保存在这个浏览器）。", "對時方法：打開播放器（或 YouTube），在電台換影片的瞬間，按上方卡片的「⏱ 剛換到這支」或「⏱ 剛換到下一支」（看卡片顯示的是哪一支），就會自動對齊。做一次就好，會記在這個瀏覽器。": "对时方法：打开播放器（或 YouTube），在电台换视频的瞬间，点击上方卡片的“⏱ 刚换到这个”或“⏱ 刚换到下一个”（看卡片显示的是哪一个），就会自动对齐。做一次就好，会记在这个浏览器。", "差距超過 3 分鐘（{d} 秒），可能按錯按鈕了。請在電台剛換影片的瞬間再按一次，或用 ±1／±5 手動調整。": "差距超过 3 分钟（{d} 秒），可能点错按钮了。请在电台刚换视频的瞬间再点一次，或用 ±1／±5 手动调整。", "語言": "语言", "（推測，待確認）": "（推测，待确认）", "待確認的新影片（尚未排入電台時間軸，不影響上面的推算）": "待确认的新视频（尚未排入电台时间轴，不影响上面的推算）", "對時小提醒": "对时小提醒", "這個網站的時間是推算出來的。直播有延遲，所以可能和你看到的畫面差幾秒到幾十秒。": "这个网站的时间是推算出来的。直播有延迟，所以可能和你看到的画面差几秒到几十秒。", "對時方法：打開播放器（或 YouTube），在電台換到下一支影片的瞬間，按上方卡片的「⏱ 電台剛換影片」，就會自動對齊。做一次就好，會記在這個瀏覽器。": "对时方法：打开播放器（或 YouTube），在电台换到下一个视频的瞬间，点击上方卡片的“⏱ 电台刚换视频”，就会自动对齐。做一次就好，会记在这个浏览器。", "去打開播放器": "去打开播放器", "知道了": "知道了", "不再顯示": "不再显示", "直播有延遲，網站時間可能和你看到的畫面差幾秒到幾十秒。看到電台換影片的瞬間按「⏱ 電台剛換影片」就會自動對齊（只存在這個瀏覽器）。": "直播有延迟，网站时间可能和你看到的画面差几秒到几十秒。看到电台换视频的瞬间点击“⏱ 电台刚换视频”就会自动对齐（只保存在这个浏览器）。", "現在離推算的換片時間差 {d} 秒，差太多了，可能不是剛換影片。請在畫面剛切換的瞬間再按一次，或用 ±1／±5 手動調整。": "现在离推算的换片时间差 {d} 秒，差太多了，可能不是刚换视频。请在画面刚切换的瞬间再点一次，或用 ±1／±5 手动调整。", "已複製時間 {t}。接著在開啟的 GitHub 頁面按「Run workflow」，填入 YouTube ID「{id}」和這個時間（若不是剛開始播，也要填已播秒數）。": "已复制时间 {t}。接着在打开的 GitHub 页面点击“Run workflow”，填入 YouTube ID“{id}”和这个时间（如果不是刚开始播，也要填已播秒数）。"
  },
  ko: {
    "ZTMY TV 電台時刻表": "ZTMY TV 라디오 시간표",
    "接下來": "다음 곡",
    "全曲目": "전체 곡",
    "找曲子": "곡 찾기",
    "校準": "보정",
    "補資料": "데이터 보완",
    "即時": "실시간",
    "自動（依時區）": "자동 (시간대 기준)",
    "校時：電腦時鐘快 {n} 秒，已自動補正（±{e}ms）": "시계 동기화: 기기 시계가 {n}초 빨라 자동으로 보정했습니다 (±{e}ms)",
    "校時：電腦時鐘慢 {n} 秒，已自動補正（±{e}ms）": "시계 동기화: 기기 시계가 {n}초 느려 자동으로 보정했습니다 (±{e}ms)",
    "校時失敗，使用電腦時鐘": "시계 동기화에 실패하여 기기 시계를 사용합니다",
    "第 {a}/{b} 支影片（#{id}）": "영상 {a}/{b} (#{id})",
    "曲目起點未知": "곡 시작 시각 미확인",
    "（或其後起點未記錄的片段）": "(또는 시작 시각이 기록되지 않은 이후 구간)",
    "（時長為估計值）": "(길이는 추정값)",
    "以你最近一次記錄（{t}，#{id}）為基準推算": "최근 기록({t}, #{id})을 기준으로 계산",
    "{a} / {b}　（一輪 {L}，輪內位置 {p}）": "{a} / {b}　(1회전 {L}, 회전 내 위치 {p})",
    "校正": "조정",
    "秒": "초",
    "歸零": "초기화",
    "收合": "접기",
    "展開": "펼치기",
    "電台限定": "라디오 한정",
    "只有電台播放，YouTube 頻道沒有公開這支影片": "라디오에서만 재생되며 YouTube 채널에는 공개되지 않은 영상입니다",
    "顯示接下來": "다음 항목 표시",
    "支影片": "개 영상",
    "全部": "전체",
    "這支影片接下來的曲目": "이 영상의 남은 곡",
    "起點未知": "시작 시각 미확인",
    "（片段）": "(구간)",
    "缺少影片時長，無法推算。": "영상 길이가 없어 계산할 수 없습니다.",
    "▶ 跳到正在播放": "▶ 재생 중인 곳으로 이동",
    "下次開始：": "다음 시작: ",
    "時長 ": "길이 ",
    "（估計值）": "(추정값)",
    "（由紀錄推算）": "(기록에서 계산)",
    "（手動）": "(수동)",
    "▶ 正在播放": "▶ 재생 중",
    "：第 {k} 首 {n}": ": {k}번째 곡 {n}",
    "（或其後片段）": "(또는 이후 구간)",
    "（未知）": "(미확인)",
    "搜尋曲名／影片名": "곡명/영상 제목 검색",
    "兩邊都有": "양쪽 모두 있음",
    "只有電台有（不在已知清單）": "라디오에만 있음 (알려진 목록에 없음)",
    "只有已知清單有（電台沒播）": "알려진 목록에만 있음 (라디오에서 재생 안 함)",
    "含非曲目（MC、導覽、講座影片）": "곡이 아닌 항목 포함 (MC, 안내, 강연 영상)",
    "沒有符合的曲目": "일치하는 곡이 없습니다",
    "虛線 = 已知清單有、電台沒播。電台另有 {n} 個曲名未知的曲目，無法搜尋。　◆／電台限定＝只有電台播放、頻道沒有公開的影片。搜尋會比對曲名與影片標題。": "점선 = 알려진 목록에는 있지만 라디오에서 재생되지 않음. 라디오에는 곡명을 알 수 없는 곡이 {n}개 더 있어 검색할 수 없습니다.　◆/라디오 한정＝라디오에서만 재생되고 채널에는 공개되지 않은 영상. 검색은 곡명과 영상 제목을 대조합니다.",
    "已知曲目清單：{x}　電台：{y}": "알려진 곡 목록: {x}　라디오: {y}",
    "有": "있음",
    "沒有": "없음",
    "播 {n} 個出處": "{n}개 출처에서 재생",
    "輪內 {p}{u}　下次：{t}": "회전 내 {p}{u}　다음: {t}",
    "（影片開頭起算，曲目起點未知）": " (영상 시작 기준, 곡 시작 시각 미확인)",
    "電台目前沒有收錄這首。": "현재 라디오에는 이 곡이 없습니다.",
    "有 {n} 支影片時長仍是估計值（{ids}），推算可能有誤。": "영상 {n}개의 길이가 아직 추정값입니다 ({ids}). 계산 결과가 틀릴 수 있습니다.",
    "有 {n} 支多曲影片的曲目起點不完整（{ids}），這些影片只能顯示到「哪一支影片」，無法指出是哪一首。": "여러 곡이 들어 있는 영상 {n}개({ids})의 곡 시작 시각이 불완전합니다. 이 영상들은 어느 영상인지만 표시할 수 있고, 어느 곡인지는 알 수 없습니다.",
    "YouTube API 資料已超過 30 天沒有更新（{d} 天）。依 YouTube API 政策需定期刷新，資料可能過時。": "YouTube API 데이터가 30일 넘게({d}일) 갱신되지 않았습니다. YouTube API 정책상 주기적으로 갱신해야 하며, 데이터가 오래되었을 수 있습니다.",
    "非官方粉絲製作，與ずっと真夜中でいいのに。（ZUTOMAYO）及其相關單位、YouTube 無關。": "비공식 팬 제작 사이트이며, ずっと真夜中でいいのに。(ZUTOMAYO) 및 관련 단체, YouTube와 관계가 없습니다.",
    "這是依電台播放順序與影片時長「推算」的時間表，不是即時資料。播放延遲、記錄誤差與部分時長為估計值，可能有數秒到數分鐘的誤差，請以 YouTube 實際播放為準。": "라디오의 재생 순서와 영상 길이로 '계산'한 시간표이며 실시간 데이터가 아닙니다. 재생 지연, 기록 오차, 일부 길이가 추정값이라 수 초에서 수 분의 오차가 있을 수 있으니 YouTube의 실제 재생을 기준으로 하세요.",
    "影片 ID／時長取自 YouTube Data API（最後更新：{d}）。使用本站即表示你知道會向公開時間伺服器（worldtimeapi.org、timeapi.io、cloudflare.com）查詢時間做校正，對方看得到你的 IP；字型來自 Google Fonts。": "영상 ID와 길이는 YouTube Data API에서 가져옵니다 (최종 갱신: {d}). 이 사이트를 이용하면 시각 보정을 위해 공개 시간 서버(worldtimeapi.org, timeapi.io, cloudflare.com)에 조회하며 상대방이 사용자의 IP를 볼 수 있다는 점에 동의한 것으로 간주합니다. 글꼴은 Google Fonts를 사용합니다.",
    "未記錄": "기록 없음",
    "◆／「電台限定」＝只有電台播放、YouTube 頻道沒有公開的影片（時長與曲目起點只能靠記錄取得）。": "◆/'라디오 한정'＝라디오에서만 재생되고 YouTube 채널에는 공개되지 않은 영상 (길이와 곡 시작 시각은 기록으로만 알 수 있음).",
    "請到「補資料」補上。": "'데이터 보완'에서 추가해 주세요.",
    "公開影片可重跑 fetch_durations.py 自動抓取，其餘請到「補資料」補上。": "공개 영상은 fetch_durations.py를 다시 실행하면 자동으로 가져옵니다. 나머지는 '데이터 보완'에서 추가해 주세요.",
    "請重跑 fetch_durations.py 並重新上傳。": "fetch_durations.py를 다시 실행하여 다시 업로드해 주세요.",
    "編輯模式：你的記錄只存在這個瀏覽器，清除瀏覽資料就會消失，請定期用「備份紀錄」下載。": "편집 모드: 기록은 이 브라우저에만 저장되며 브라우징 데이터를 지우면 사라집니다. '기록 백업'으로 정기적으로 내려받아 주세요.",
    "請先選影片": "먼저 영상을 선택해 주세요",
    "✔ 已記錄：「{n}」在 {t} 開始": "✔ 기록됨: '{n}'이(가) {t}에 시작",
    "這首要從影片開頭起算：請先在這支影片剛開始時，選「整支影片剛開始」並按記錄，再回來記這首。": "이 곡은 영상 시작부터 계산합니다. 먼저 이 영상이 막 시작될 때 '영상 전체가 막 시작됨'을 선택해 기록한 뒤, 돌아와서 이 곡을 기록해 주세요.",
    "✔ 已同步：現在是「{n}」開始（已用它重新對齊）": "✔ 동기화됨: 지금 '{n}'이(가) 시작되었습니다 (이를 기준으로 다시 맞춤)",
    "✔ 已記錄：「{n}」起點 {t}": "✔ 기록됨: '{n}' 시작 시각 {t}",
    "沒有可復原的動作": "되돌릴 작업이 없습니다",
    "↩ 已復原上一步": "↩ 직전 작업을 되돌렸습니다",
    "✔ 已記錄：#{id} 在 {t} 結束（#{nx} 開始）": "✔ 기록됨: #{id}이(가) {t}에 종료 (#{nx} 시작)",
    "；時長 {d}": "; 길이 {d}",
    "找不到正在播放的影片。": "재생 중인 영상을 찾을 수 없습니다.",
    "沒有電台限定影片可校正。": "보정할 라디오 한정 영상이 없습니다.",
    "目前的記錄還不足以校正，或已經很一致。": "기록이 아직 부족하거나 이미 충분히 일치합니다.",
    "將調整 {n} 支電台限定影片的時長（公開影片的 YouTube 時長不會動）：": "라디오 한정 영상 {n}개의 길이를 조정합니다 (공개 영상의 YouTube 길이는 변경되지 않습니다):",
    "⚠ 有調整超過 3 分鐘，可能是某筆記錄記錯了，建議先確認。": "⚠ 3분을 넘는 조정이 있습니다. 기록이 잘못되었을 수 있으니 먼저 확인하세요.",
    "之後可按「↩ 復原」。": "나중에 '↩ 되돌리기'를 누를 수 있습니다.",
    "✔ 已校正 {n} 支電台限定影片的時長": "✔ 라디오 한정 영상 {n}개의 길이를 보정했습니다",
    "、": ", ",
    "data.json 裡沒有 \"loop\" 欄位，一輪總長無法套用（讀到的 loop = {v}）。": "data.json에 \"loop\" 필드가 없어 1회전 길이를 적용할 수 없습니다 (읽은 loop = {v}).",
    "有 {n} 支影片時長不到 {s} 秒（{ids}），可能抓到縮短版／預告而不是電台播的完整版，會讓後面全部對不上。請看 fetch_durations.py 的報告確認，或在「補資料」手動輸入正確時長。": "영상 {n}개의 길이가 {s}초 미만입니다 ({ids}). 라디오에서 재생하는 전체 버전이 아니라 단축판/예고편을 가져왔을 수 있으며, 그러면 이후 전체가 어긋납니다. fetch_durations.py의 보고서를 확인하거나 '데이터 보완'에서 올바른 길이를 직접 입력하세요.",
    "data.json 沒有 fetched_at（API 資料更新日期）。重跑一次 fetch_durations.py 就會寫入。": "data.json에 fetched_at(API 데이터 갱신일)이 없습니다. fetch_durations.py를 한 번 다시 실행하면 기록됩니다.",
    "✔ 已記錄：#{id} 在 {t} 開始": "✔ 기록됨: #{id}이(가) {t}에 시작",
    "請先在這支影片剛開始時按「這支剛開始」，或等頁面時間軸對上這支影片再按。": "이 영상이 막 시작될 때 '이 영상 방금 시작'을 누르거나, 페이지 타임라인이 이 영상에 맞을 때까지 기다린 후 누르세요.",
    "請先選時間": "먼저 시각을 선택해 주세요",
    "新增片段名稱（例如：開場走路、外送 Pizza）": "새 구간 이름 (예: 오프닝 산책, 피자 배달)",
    "曲名／片段名稱": "곡명/구간 이름",
    "刪除「{n}」？（可用「復原」救回）": "'{n}'을(를) 삭제할까요? ('되돌리기'로 복구할 수 있습니다.)",
    "✔ 已更新曲目清單": "✔ 곡 목록을 업데이트했습니다",
    "清除這個瀏覽器裡的補充資料？（可用「復原上一步」救回）": "이 브라우저에 저장된 보충 데이터를 삭제할까요? ('직전 작업 되돌리기'로 복구할 수 있습니다.)",
    "✔ 已還原備份": "✔ 백업을 복원했습니다",
    "備份檔格式不對": "백업 파일 형식이 올바르지 않습니다",
    "時間格式：分:秒 或 時:分:秒（也可以留白）": "시간 형식: 분:초 또는 시:분:초 (비워 둘 수도 있음)",
    "讀取 data.json 失敗：{m}。請用本機伺服器開啟（python3 -m http.server），不要直接雙擊 index.html。": "data.json을 불러오지 못했습니다: {m}. index.html을 더블클릭하지 말고 로컬 서버(python3 -m http.server)로 여세요.",
    "到 YouTube 收看電台": "YouTube에서 라디오 보기",
    "在這裡收看電台（按下才載入 YouTube 播放器）": "여기서 보기 (누를 때만 YouTube 플레이어를 불러옵니다)",
    "關閉播放器": "플레이어 닫기",
    "播放器由 YouTube 提供；載入後 Google 可能會設定 Cookie。若顯示無法播放，請改用連結。": "플레이어는 YouTube가 제공하며, 불러오면 Google이 쿠키를 설정할 수 있습니다. 재생되지 않으면 링크를 이용하세요.",
    "選用的「在這裡收看」按鈕會載入 YouTube 播放器（youtube-nocookie.com），Google 可能設定 Cookie；沒按之前不會載入任何東西。": "선택 기능인 '여기서 보기' 버튼은 YouTube 플레이어(youtube-nocookie.com)를 불러오며 Google이 쿠키를 설정할 수 있습니다. 누르기 전에는 아무것도 불러오지 않습니다.",
    "查詢中：{t}": "조회 중: {t}",
    "回到即時": "실시간으로 돌아가기",
    "開啟聊天室（新視窗）": "채팅 열기 (새 창)",
    "關閉聊天室": "채팅 닫기",
    "在這裡顯示聊天室": "여기에 채팅 표시",
    "聊天室由 YouTube 提供；發言需要登入，部分瀏覽器會擋第三方 Cookie 而無法登入，這時請用「開啟聊天室（新視窗）」。": "채팅은 YouTube가 제공합니다. 글을 쓰려면 로그인이 필요하며, 브라우저가 서드파티 쿠키를 차단하면 로그인되지 않을 수 있습니다. 그럴 때는 '채팅 열기 (새 창)'를 이용하세요.",
    "離開編輯模式": "편집 모드 종료",
    "回到頂端": "맨 위로",
    "選用的「在這裡收看」與「在這裡顯示聊天室」按鈕會載入 YouTube 內容，Google 可能設定 Cookie；沒按之前不會載入任何東西。": "선택 기능인 '여기서 보기'와 '여기에 채팅 표시' 버튼은 YouTube 콘텐츠를 불러오며 Google이 쿠키를 설정할 수 있습니다. 누르기 전에는 아무것도 불러오지 않습니다.",
    "隱私模式觀看（可能有廣告）": "개인정보 보호 모드로 보기 (광고가 나올 수 있음)",
    "用我的 YouTube 帳號觀看（Premium 免廣告）": "내 YouTube 계정으로 보기 (Premium은 광고 없음)",
    "隱私模式（youtube-nocookie.com）：按下按鈕前不會向 YouTube 載入任何東西；播放時 Google 仍會收到你的 IP 與瀏覽器資訊，但不會帶入你已登入的帳號，所以 YouTube 不知道你有 Premium，可能會播放廣告。": "개인정보 보호 모드(youtube-nocookie.com): 버튼을 누르기 전에는 YouTube에서 아무것도 불러오지 않습니다. 재생 중에도 Google은 IP 주소와 브라우저 정보를 받지만 로그인한 계정은 전달되지 않으므로, YouTube는 Premium 가입 여부를 알 수 없어 광고가 나올 수 있습니다.",
    "帳號模式（youtube.com）：Google 會讀取你已登入的帳號與 Cookie；這次觀看可能被記入你的觀看紀錄，影響推薦內容與廣告個人化；Premium 會員通常不會看到廣告。": "계정 모드(youtube.com): Google이 로그인한 계정과 쿠키를 읽습니다. 이번 시청이 시청 기록에 남아 추천과 광고 개인 맞춤에 영향을 줄 수 있으며, Premium 회원은 보통 광고가 나오지 않습니다.",
    "不論哪種模式，本站都看不到你的帳號或觀看資料；頻道的觀看次數與廣告、Premium 收益由 YouTube 依自己的規則計算，與本站無關。": "어느 모드에서든 이 사이트는 사용자의 계정이나 시청 데이터를 볼 수 없습니다. 채널의 조회수와 광고·Premium 수익은 YouTube가 자체 규칙으로 계산하며 이 사이트와는 무관합니다.",
    "聊天室一律使用 youtube.com 才能登入發言：Google 會讀取你已登入的帳號與 Cookie（和帳號模式相同）。若瀏覽器擋第三方 Cookie 而無法登入，請改用「開啟聊天室（新視窗）」。": "채팅은 로그인하여 글을 쓸 수 있도록 항상 youtube.com을 사용합니다. Google이 로그인한 계정과 쿠키를 읽습니다 (계정 모드와 동일). 브라우저가 서드파티 쿠키를 차단해 로그인되지 않으면 '채팅 열기 (새 창)'를 이용하세요.",
    "選用的觀看與聊天室按鈕會載入 YouTube 內容，Google 可能設定 Cookie 或讀取你已登入的帳號；沒按之前不會載入任何東西。": "선택 기능인 시청·채팅 버튼은 YouTube 콘텐츠를 불러오며 Google이 쿠키를 설정하거나 로그인한 계정을 읽을 수 있습니다. 누르기 전에는 아무것도 불러오지 않습니다.",
    "外觀": "테마",
    "外觀：自動（依裝置）": "테마: 자동 (기기 설정)",
    "外觀：深色": "테마: 다크",
    "外觀：淺色": "테마: 라이트",
    "固定在上方": "상단에 고정", "取消固定": "고정 해제",
    "影片開始": "영상 시작", "時長 {d}（手動／計時）": "길이 {d} (수동/타이머)", "第 {k} 首「{n}」起點 {t}": "{k}번째 곡 '{n}' 시작 {t}", "第 {k} 首「{n}」同步": "{k}번째 곡 '{n}' 동기화", "註銷": "취소", "我的紀錄 {n}": "내 기록 {n}", "我記錄的時間（{n}）": "내가 기록한 시각 ({n})", "還沒有紀錄。": "아직 기록이 없습니다.", "還沒有紀錄": "아직 기록이 없습니다", "↩ 復原上一步": "↩ 직전 작업 되돌리기", "↩ 復原": "↩ 되돌리기", "差 {d}": "차이 {d}", "#{a} → #{b}（中間：{list}）時長加總 {e}，你記錄的間隔 {g}，{diff}": "#{a} → #{b} (사이: {list}) 길이 합계 {e}, 기록한 간격 {g}, {diff}", "這段包含電台限定影片，時長可能不準 → 可按下面「一鍵自動校正」。": "이 구간에는 라디오 한정 영상이 포함되어 길이가 정확하지 않을 수 있습니다 → 아래 '자동 보정'을 누르세요.", "這段全是公開影片（時長來自 YouTube，應該準），比較可能是記錄時按早／按晚 → 可註銷可疑的那筆。": "이 구간은 모두 공개 영상(길이는 YouTube 기준이라 정확할 것)이므로, 기록을 너무 일찍/늦게 눌렀을 가능성이 큽니다 → 의심스러운 기록을 취소할 수 있습니다.", "註銷 #{id} 那筆": "#{id} 기록 취소", "紀錄一致性檢查": "기록 일관성 검사", "每筆記錄是手按的（誤差約 1～3 秒），播放器延遲也會變動（幾秒到幾十秒），所以相鄰兩筆差十幾秒是正常的，不用處理；超過 {n} 秒才建議看。": "각 기록은 손으로 누른 것이라(오차 약 1~3초) 플레이어 지연도 수 초~수십 초 변동합니다. 인접한 두 기록의 차이가 십여 초인 것은 정상이며 조치가 필요 없습니다. {n}초를 넘을 때만 확인을 권장합니다.", "⚠ {n} 組偏大": "⚠ {n}쌍 오차 큼", "，其餘 {m} 組正常。": ", 나머지 {m}쌍은 정상입니다.", "✔ 全部 {n} 組都在正常範圍。": "✔ {n}쌍 모두 정상 범위입니다.", "🔧 一鍵自動校正（只調整電台限定影片的時長）": "🔧 자동 보정 (라디오 한정 영상의 길이만 조정)", "正常範圍的 {n} 組": "정상 범위의 {n}쌍", "在電台剛切到某支影片的那一秒，選影片並填入當下時間（目前時區：{z}）。": "라디오가 어떤 영상으로 막 바뀐 순간에 그 영상을 선택하고 그때의 시각을 입력하세요 (현재 시간대: {z}).", "現在": "지금", "儲存": "저장", "還原預設": "기본값으로 복원", "目前基準：「{n}」開始於 {t}。校準只存在這個瀏覽器；要讓所有人生效，請改 data.json 的 anchor。": "현재 기준: '{n}'이(가) {t}에 시작. 보정은 이 브라우저에만 저장됩니다. 모든 사용자에게 적용하려면 data.json의 anchor를 수정하세요.", "預計 {t}": "예정 {t}", "待辦：建議再記錄的地方": "할 일: 추가로 기록하면 좋은 곳", "① 這些影片的時長還缺，請記錄它們的「開始」（{n}）：": "① 이 영상들은 길이가 아직 없습니다. '시작'을 기록해 주세요 ({n}):", "② 這些區段中間夾著時長不確定的影片（電台限定／估計值），又離最近一筆記錄很遠，誤差可能累積，建議在那附近記一筆：": "② 이 구간들 사이에는 길이가 불확실한 영상(라디오 한정/추정값)이 끼어 있고 가장 가까운 기록과도 멀어 오차가 누적될 수 있습니다. 그 부근에서 하나 기록해 주세요:", "#{a} → #{b} 之間約 {m} 分鐘沒有記錄，其中 {n} 支時長不確定 → 記 {item}": "#{a} → #{b} 사이 약 {m}분 동안 기록이 없고, 그중 {n}개는 길이가 불확실 → {item} 기록", "③ 一輪總長驗證：": "③ 1회전 총 길이 검증: ", "依你的記錄（{n} 筆、跨 {loops} 輪）推估約 {L}（± {se} 秒），目前使用 {cur}。": "기록({n}개, {loops}회전에 걸침) 기준 약 {L} (± {se}초)로 추정되며, 현재 {cur}을(를) 사용 중입니다.", "差 {d} 秒，建議更新。": "{d}초 차이가 있어 업데이트를 권장합니다.", "套用 {l} 並重新校正": "{l} 적용 후 다시 보정", "差異在誤差範圍內，不需要改。": "차이가 오차 범위 이내라 변경할 필요가 없습니다.", "記錄還不夠（需要跨 2 輪以上、至少 3 筆）。同一支影片隔幾輪再記一次最有幫助。": "기록이 아직 부족합니다 (2회전 이상에 걸친 기록이 3개 이상 필요). 같은 영상을 몇 회전 뒤에 다시 기록하는 것이 가장 도움이 됩니다.", "現在：#{id} {title}": "현재: #{id} {title}", "／第 {k} 首 {n}": " / {k}번째 곡 {n}", "起點": "시작", "這首剛開始（記錄）": "이 곡이 방금 시작됨 (기록)", "＋前": "＋앞", "在這首之前新增一段（例如開場、外送 Pizza）": "이 곡 앞에 구간 추가 (예: 오프닝, 피자 배달)", "改名": "이름 변경", "刪除": "삭제", "（時長未知）": "(길이 미확인)", "留白＝未知": "비워 두면 미확인", "▶ 這支剛開始": "▶ 이 영상 방금 시작", "■ 這支剛結束": "■ 이 영상 방금 종료", "曲目依起點時間排序": "곡을 시작 시각순으로 정렬", "＋新增片段（最後）": "＋구간 추가 (맨 끝)", "已於 {t} 開始計時": "{t}에 타이머 시작", "已記錄的播放時間（{n}）": "기록된 재생 시각 ({n})", "▶ 跳到現在播的曲目": "▶ 지금 재생 중인 곡으로 이동", "在這裡補上缺的時長與曲目起點，會存在這個瀏覽器；滿意後按「匯出」把結果存成 data.json 再上傳。起點格式：分:秒 或 時:分:秒。": "여기에서 빠진 길이와 곡 시작 시각을 채웁니다. 이 브라우저에 저장되며, 만족하면 'data.json 내보내기'를 눌러 data.json으로 저장한 뒤 업로드하세요. 시작 형식: 분:초 또는 시:분:초.", "快速記錄：電台剛切到哪一支？": "빠른 기록: 라디오가 방금 어느 영상으로 바뀌었나요?", "看到電台切換的瞬間，按下面對應的那一顆，就會把「現在」記成它的開始時間（頁面目前推算正在播 #{id}，所以列出接下來的 3 支）。★＝還缺這筆紀錄。按錯可按「↩ 復原」。": "라디오가 바뀌는 순간 아래 해당 버튼을 누르면 '지금'이 그 영상의 시작 시각으로 기록됩니다 (페이지는 현재 #{id}이(가) 재생 중이라고 추정하므로 다음 3개를 표시). ★＝이 기록이 아직 없음. 잘못 눌렀다면 '↩ 되돌리기'를 누르세요.", "一輪總長": "1회전 총 길이", "只缺一支影片時長時，可由總長自動推算": "영상 하나의 길이만 없을 때는 총 길이로 자동 계산할 수 있습니다", "記錄播放時間": "재생 시각 기록", "電台切到某支影片的瞬間，選那支影片並按「記錄現在」。記錄越多，缺的時長越能自動算出（不限於缺時長的影片）。": "라디오가 어떤 영상으로 바뀌는 순간 그 영상을 선택하고 '지금 기록'을 누르세요. 기록이 많을수록 빠진 길이를 자동으로 계산할 수 있습니다 (길이가 없는 영상에 한정되지 않음).", "— 先選影片 —": "— 먼저 영상을 선택 —", "整支影片剛開始": "영상 전체가 방금 시작됨", "第 {k} 首剛開始：{n}": "{k}번째 곡 방금 시작: {n}", "記錄現在": "지금 기록", "用這個時間記錄": "이 시각으로 기록", "步驟：① 選影片（電台正在播的那一支）② 按「記錄現在」。記的是你選的那支；按錯可按「復原」。（★＝時長還缺的影片　◆＝電台限定）": "순서: ① 영상 선택 (라디오가 재생 중인 영상) ② '지금 기록' 누르기. 선택한 영상이 기록되며, 잘못 눌렀다면 '되돌리기'를 누르세요. (★＝길이가 없는 영상　◆＝라디오 한정)", "頁面目前推算正在播：": "페이지가 추정한 현재 재생 중: ", "第 {a}/{b} 支 #{id}「{t}」{trk}": "{a}/{b}번째 영상 #{id} '{t}'{trk}", "，{n}": ", {n}", "（不在下方清單，取消勾選「只顯示缺資料的」可看到）": " (아래 목록에 없음. '데이터가 빠진 것만 표시'를 해제하면 보입니다)", "未知時長 {n} 支，已由紀錄算出 {s} 支（獨立約束 {r} 條）": "길이 미확인 {n}개, 기록으로 계산됨 {s}개 (독립 제약 {r}개)", "；還缺：": "; 아직 부족: ", "只顯示缺資料的": "데이터가 빠진 것만 표시", "匯出 data.json": "data.json 내보내기", "備份紀錄": "기록 백업", "還原紀錄": "기록 복원", "清除本機補充資料": "로컬 보충 데이터 삭제", "沒有缺資料的影片。": "데이터가 빠진 영상이 없습니다.",
    "日期與時間": "날짜 및 시각",
    "聊天室放到下方": "채팅을 아래로", "聊天室放到右邊": "채팅을 오른쪽으로",
    "24 小時制": "24시간제", "12 小時制（上午／下午）": "12시간제 (오전/오후)", "時間格式": "시간 형식",
    "▶ 現在播放中": "▶ 지금 재생 중", "本輪接下來（本輪還剩 {d}）": "이번 회전 남은 구간 ({d} 남음)", "下一輪（{t} 起）": "다음 회전 ({t}부터)", "（{d} 後）": "({d} 후)", "頻道出現 {n} 支新影片，尚未計入電台時間軸（不影響目前的播放推算）：": "채널에 새 영상이 {n}개 나타났습니다. 아직 라디오 타임라인에 없습니다(현재 재생 위치 계산에는 영향 없음): ", "▶ 電台現在正在播這支": "▶ 지금 라디오에서 이 영상이 나오고 있음", "⏱ 電台剛換影片": "⏱ 방금 영상이 바뀜", "ACAね in chat": "ACAね in chat", "只記錄 ZTMY TV 頻道帳號在電台聊天室的發言，最多保存 30 天；翻譯由 AI 產生，僅供參考。": "ZTMY TV 채널 계정이 라디오 채팅에 남긴 발언만 기록하며 최대 30일 보관합니다. 번역은 AI가 만든 것으로 참고용입니다.", "還沒有記錄到ACAね 的發言。（從開始記錄後才有，最多保存 30 天）": "아직 기록된 ACAね의 발언이 없습니다. (기록 시작 이후부터, 최대 30일 보관)", "暫時讀不到ACAね 的發言，請稍後再試。": "ACAね의 발언을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.", "讀取中…": "불러오는 중…", "AI 翻譯": "AI 번역", "按對時按鈕時，網站會匿名送出調整的秒數（不含任何個人資料），用來發現電台內容是否有變動。": "시간 맞추기 버튼을 누르면 조정한 초를 익명으로 보냅니다(개인 정보 없음). 라디오 내용이 바뀌었는지 알아내는 데 씁니다.", "⏱ 剛換到這首": "⏱ 방금 이 곡으로 바뀜", "⏱ 剛換到下一首：{t}": "⏱ 방금 다음 곡으로 바뀜: {t}", "多首歌的影片（例如演唱會）換歌時也能用，按鈕會變成「這首／下一首」。": "여러 곡이 들어 있는 영상(공연 등)에서는 곡이 바뀔 때도 쓸 수 있으며, 버튼이 \"이 곡 / 다음 곡\"으로 바뀝니다.", "⏱ 剛換到這支": "⏱ 방금 이 영상으로 바뀜", "⏱ 剛換到下一支：{t}": "⏱ 방금 다음 영상으로 바뀜: {t}", "直播有延遲，網站可能和你看到的畫面差幾秒到幾十秒。電台換影片的瞬間按一下就會對齊：卡片已經顯示新的那支，按「剛換到這支」；卡片還停在上一支，按「剛換到下一支」（只存在這個瀏覽器）。": "라이브 방송에는 지연이 있어 화면과 몇 초에서 수십 초 차이 날 수 있습니다. 라디오 영상이 바뀌는 순간 한 번 누르면 맞춰집니다. 카드가 이미 새 영상이면 \"이 영상으로 바뀜\", 아직 이전 영상이면 \"다음 영상으로 바뀜\"을 누르세요(이 브라우저에만 저장).", "對時方法：打開播放器（或 YouTube），在電台換影片的瞬間，按上方卡片的「⏱ 剛換到這支」或「⏱ 剛換到下一支」（看卡片顯示的是哪一支），就會自動對齊。做一次就好，會記在這個瀏覽器。": "맞추는 방법: 플레이어(또는 YouTube)를 열고 라디오 영상이 바뀌는 순간 위 카드의 \"⏱ 방금 이 영상으로 바뀜\" 또는 \"⏱ 방금 다음 영상으로 바뀜\"(카드에 표시된 영상에 따라)을 누르면 자동으로 맞춰집니다. 한 번이면 충분하며 이 브라우저에 기억됩니다.", "差距超過 3 分鐘（{d} 秒），可能按錯按鈕了。請在電台剛換影片的瞬間再按一次，或用 ±1／±5 手動調整。": "차이가 3분을 넘습니다({d}초). 버튼을 잘못 눌렀을 수 있습니다. 영상이 바뀌는 순간 다시 누르거나 ±1 / ±5로 직접 조정하세요.", "語言": "언어", "（推測，待確認）": "(추정, 미확인)", "待確認的新影片（尚未排入電台時間軸，不影響上面的推算）": "확인 대기 중인 새 영상 (아직 라디오 타임라인에 없음, 위의 계산에는 영향 없음)", "對時小提醒": "시간 맞추기 안내", "這個網站的時間是推算出來的。直播有延遲，所以可能和你看到的畫面差幾秒到幾十秒。": "이 사이트의 시간은 계산된 값입니다. 라이브 방송에는 지연이 있어 보고 있는 화면과 몇 초에서 수십 초 차이 날 수 있습니다.", "對時方法：打開播放器（或 YouTube），在電台換到下一支影片的瞬間，按上方卡片的「⏱ 電台剛換影片」，就會自動對齊。做一次就好，會記在這個瀏覽器。": "맞추는 방법: 플레이어(또는 YouTube)를 열고, 라디오가 다음 영상으로 바뀌는 순간 위 카드의 \"⏱ 방금 영상이 바뀜\"을 누르면 자동으로 맞춰집니다. 한 번이면 충분하며 이 브라우저에 기억됩니다.", "去打開播放器": "플레이어로 가기", "知道了": "확인", "不再顯示": "다시 표시하지 않음", "直播有延遲，網站時間可能和你看到的畫面差幾秒到幾十秒。看到電台換影片的瞬間按「⏱ 電台剛換影片」就會自動對齊（只存在這個瀏覽器）。": "라이브 방송에는 지연이 있어 페이지 시간이 보고 있는 화면과 몇 초에서 수십 초 차이 날 수 있습니다. 라디오 영상이 바뀌는 순간 \"⏱ 방금 영상이 바뀜\"을 누르면 자동으로 맞춥니다(이 브라우저에만 저장).", "現在離推算的換片時間差 {d} 秒，差太多了，可能不是剛換影片。請在畫面剛切換的瞬間再按一次，或用 ±1／±5 手動調整。": "예상 전환 시각과 {d}초 차이로 너무 큽니다. 방금 바뀐 것이 아닐 수 있습니다. 화면이 바뀌는 순간 다시 누르거나 ±1 / ±5로 직접 조정하세요.", "已複製時間 {t}。接著在開啟的 GitHub 頁面按「Run workflow」，填入 YouTube ID「{id}」和這個時間（若不是剛開始播，也要填已播秒數）。": "시간 {t}을(를) 복사했습니다. 열린 GitHub 페이지에서 \"Run workflow\"를 누르고 YouTube ID \"{id}\"와 이 시간을 입력하세요(방금 시작한 것이 아니면 이미 재생된 초도 입력)."
  }
};
let LANG = "zh-TW", LOCALE = "zh-TW";
// Theme: "auto" follows the device (prefers-color-scheme), or the visitor picks dark / light. Set early to avoid a flash of the wrong colours.
let THEME = "dark";
const mqDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function resolveTheme() { const p = localStorage.getItem("ztmy_theme") || "auto"; return p === "auto" ? (mqDark && !mqDark.matches ? "light" : "dark") : p; }
THEME = resolveTheme(); document.documentElement.dataset.theme = THEME;
const T = (k, v) => { let r = (I18N[LANG] && I18N[LANG][k]) || k; if (v) for (const x in v) r = r.split("{" + x + "}").join(v[x]); return r; };
// Pick the language from the time zone: Japan → Japanese; Korea → Korean; mainland China → Simplified Chinese; Taiwan / Hong Kong / Macau → Traditional Chinese; otherwise English
const autoLang = z => /^Asia\/Tokyo$|^Japan$/.test(z) ? "ja" : /^Asia\/Seoul$|^ROK$/.test(z) ? "ko" : /^Asia\/(Shanghai|Chongqing|Harbin|Urumqi)$|^PRC$/.test(z) ? "zh-CN" : /^Asia\/(Taipei|Hong_Kong|Macau)$/.test(z) ? "zh-TW" : "en";

// Background colour for the playing item in "All tracks". Kept in app.js so it still shows even if style.css was not updated.
(function () {
  const st = document.createElement("style");
  st.textContent = `#list > ul > li.playing{background:var(--hl3)!important;border-left:5px solid var(--acc);padding-left:10px;border-radius:6px}
#list > ul > li.playing > details > summary{font-weight:700}
#list ol li.playing{background:#7fe0c8!important;color:#0e1224!important;font-weight:700;border-radius:6px;padding:2px 8px!important}
#list ol li.playing *{color:#0e1224!important}`;
  document.head.appendChild(st);
})();
let EDIT = false, NEWV = [];   // NEWV: new channel videos not yet placed in the loop (new_videos.json)
function calcEdit() {
  if (location.hash === "#edit") localStorage.setItem("ztmy_edit", "1");
  if (location.hash === "#view") localStorage.setItem("ztmy_edit", "0");
  // On localhost the page opens in edit mode unless #view / "Leave edit mode" stored "0" (to test what visitors see)
  const ed = localStorage.getItem("ztmy_edit");
  EDIT = ed === "1" || (["localhost", "127.0.0.1"].includes(location.hostname) && ed !== "0");
  document.querySelectorAll(".edit-only").forEach(b => b.hidden = !EDIT);
}
const $ = id => document.getElementById(id);
const hms = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0"); };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nm = t => (t.name ? esc(t.name) : `<span class="unk">${T("（未知）")}</span>`) + (t.guess ? ` <span class="unk">${T("（推測，待確認）")}</span>` : "");   // guess: name taken from the video title, not confirmed yet
const guessName = title => (/『(.+?)』/.exec(title || "") || [])[1] || null;   // 『song』 in a ZUTOMAYO title is usually the song name
let ANCHOR0 = null;
let fixRecsOpen = false;
let fixSel = { v: "", k: "-1" }, fixMsg = "";
let RAW, tz = Intl.DateTimeFormat().resolvedOptions().timeZone, tab = "next", isLive = true, qms = 0, selSong = null;
const fmt = ms => new Intl.DateTimeFormat(LOCALE, { timeZone: tz, month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: HOUR12 ? "h12" : "h23" }).format(ms);
// Radio only = played only on the radio and not public on the YouTube channel (no youtube_id, or set "station_only": true by hand in data.json)
const isOnly = v => !v.youtube_id || v.station_only === true;
const onlyTag = v => isOnly(v) ? ` <span class="only" title="${T("只有電台播放，YouTube 頻道沒有公開這支影片")}">${T("電台限定")}</span>` : "";
const onlyMark = v => isOnly(v) ? "【" + T("電台限定") + "】" : "";   // For places that only accept plain text, such as dropdowns
const tfmt = ms => new Intl.DateTimeFormat(LOCALE, { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: HOUR12 ? "h12" : "h23" }).format(ms);
const getNextN = () => { const mx = D ? D.videos.length - 1 : 70, raw = localStorage.getItem("ztmy_nextN"), n = raw === "all" ? mx : parseInt(raw); return Math.min(Math.max(n || 10, 1), mx); };
const resetNudge = () => { NUDGE_S = 0; localStorage.removeItem("ztmy_nudge"); };   // After a new record the old manual nudge is no longer needed
const ytLink = v => v.youtube_id ? ` <a class="mute" href="https://youtu.be/${v.youtube_id}" target="_blank" rel="noopener">▶</a>` : "";

// "Now playing" tab
// "Up next" tab: upcoming videos (with each track of multi-track videos and the expected time); the count is selectable, up to "All"
function renderNext() {
  if (!ready()) { $("next").innerHTML = `<p class="mute">${T("缺少影片時長，無法推算。")}</p>`; return; }
  if (!$("nextN")) $("next").innerHTML = `<div class="bar"><label class="mute"><span id="nx-a"></span> <input type="number" id="nextN" min="1" max="${D.videos.length - 1}" value="${getNextN()}" style="width:5em"> <span id="nx-b"></span></label><button id="nextAll"></button></div><div id="nextlist"></div>`;
  $("nx-a").textContent = T("顯示接下來"); $("nx-b").textContent = T("支影片"); $("nextAll").textContent = T("全部");
  const L = locate(qms), key = [L.i, L.k, getNextN(), ANCH.ms, tz, TOTAL].join("|"), box = $("nextlist");
  if (box.dataset.key === key) return;   // Do not redraw when nothing changed (the full list is large)
  box.dataset.key = key;
  const v = L.v, curStart = qms - L.within * 1000, N = getNextN() === "all" ? D.videos.length - 1 : +getNextN();
  const trs = (arr, base) => arr.map(t => `<li class="${t.kind === "other" ? "mute" : ""}">${t.start != null ? `<span class="num mute">${tfmt(base + t.start * 1000)}</span> ` : `<span class="unk">${T("起點未知")}</span> `}${nm(t)}${t.kind === "other" ? T("（片段）") : ""}</li>`).join("");
  const rest = v.tracks.length > 1 && L.k >= 0 ? v.tracks.slice(L.k + 1) : [];
  const restHtml = rest.length ? `<li><b>${T("這支影片接下來的曲目")}</b><ul class="sub">${trs(rest, curStart)}</ul></li>` : "";
  const nx = [];
  for (let j = 1; j <= N; j++) { const w = D.videos[(L.i + j) % D.videos.length], st = nextAt(qms, w.off); nx.push(`<li><span class="num mute">${fmt(st)}</span><br>#${w.id} ${esc(w.title)}${onlyTag(w)}${w.tracks.length > 1 ? `<ul class="sub">${trs(w.tracks, st)}</ul>` : ""}</li>`); }
  box.innerHTML = `<ul>${restHtml}${nx.join("")}</ul>`;
}
// Pinned "Now playing" row (the "Now playing" and "Edit data" tabs already have their own, so it is hidden there); includes the "Adjust ±s" nudge
function renderStick() {
  const st = $("stick"); if (!st) return;
  if (!ready()) { st.hidden = true; return; }
  const L = locate(qms), v = L.v, min = localStorage.getItem("ztmy_stk_min") === "1"; st.hidden = false;
  const sg = syncSeg(L), cut = x => x.length > 22 ? x.slice(0, 22) + "…" : x, sc = $("stk-sc"), sn = $("stk-sn");
  const scT = sg.multi ? T("⏱ 剛換到這首") : T("⏱ 剛換到這支"), snT = sg.nextSong ? T("⏱ 剛換到下一首：{t}", { t: cut(sg.name) }) : T("⏱ 剛換到下一支：{t}", { t: cut(sg.name) });
  if (sc && sc.textContent !== scT) sc.textContent = scT; if (sn && sn.textContent !== snT) sn.textContent = snT;   // labels follow the card (song or video)
  // When a time other than "now" was picked, say so and offer a way back to live
  const vw = isLive ? "" : `<div class="viewing">⏱ ${esc(T("查詢中：{t}", { t: fmt(qms) }))} <button data-live="1">${esc(T("回到即時"))}</button></div>`;
  const trk = L.track ? nm(L.track) + (L.fuzzy ? ` <small class="unk">${T("（或其後起點未記錄的片段）")}</small>` : "") : (v.tracks.length > 1 ? `<span class="unk">${T("曲目起點未知")}</span>` : nm(v.tracks[0]));
  $("stk-card").innerHTML = min
    ? `${vw}<span class="tag">▶ #${v.id}</span> <b>${trk}</b> <span class="num mute">${hms(L.within)}/${hms(v.duration)}</span>`
    : `${vw}<div class="tag">${v.group ? esc(v.group) + "｜" : ""}${T("第 {a}/{b} 支影片（#{id}）", { a: L.i + 1, b: D.videos.length, id: v.id })}</div>
    <div class="trk">${trk}</div>
    <div>${esc(v.title)}${onlyTag(v)}${ytLink(v)}${v.est ? ` <span class="unk">${T("（時長為估計值）")}</span>` : ""}</div>
    <div class="prog"><i style="width:${L.within / v.duration * 100}%"></i></div>
    ${D.effAnchor ? `<div class="mute">${T("以你最近一次記錄（{t}，#{id}）為基準推算", { t: fmt(D.effAnchor.press), id: D.effAnchor.video_id })}</div>` : ""}<div class="num mute">${T("{a} / {b}　（一輪 {L}，輪內位置 {p}）", { a: hms(L.within), b: hms(v.duration), L: hms(TOTAL), p: hms(pos(qms)) })}</div>`;
  $("stk-n").textContent = (NUDGE_S >= 0 ? "+" : "−") + Math.abs(NUDGE_S);
  document.documentElement.style.setProperty("--stick-h", ($("pin") || st).offsetHeight + "px");   // Lets the fixed bar of "Edit data" sit right below it
}
const openV = new Set();
function myRecords() {
  const P = getP(), out = [], vt = id => D.videos.find(v => v.id === +id);
  (P.o || []).forEach((o, i) => out.push({ vid: o.v, ms: o.ms, txt: T("影片開始"), a: "od", attr: `data-i="${i}"` }));
  Object.entries(P.d || {}).forEach(([id, sec]) => out.push({ vid: +id, ms: 0, txt: T("時長 {d}（手動／計時）", { d: hms(sec) }), a: "dd", attr: `data-v="${id}"` }));
  Object.entries(P.t || {}).forEach(([key, sec]) => { const [id, k] = key.split("."), v = vt(id), t = v && v.tracks[+k]; out.push({ vid: +id, ms: 0, txt: T("第 {k} 首「{n}」起點 {t}", { k: +k + 1, n: (t && t.name) || T("（未知）"), t: hms(sec) }), a: "td", attr: `data-v="${id}" data-k="${k}"` }); });
  (P.y || []).forEach((y, i) => { const v = vt(y.v), t = v && v.tracks[y.k]; out.push({ vid: y.v, ms: y.ms, txt: T("第 {k} 首「{n}」同步", { k: y.k + 1, n: (t && t.name) || T("（未知）") }), a: "yd", attr: `data-i="${i}"` }); });
  return out;
}
const recLine = (r, withTitle) => `<li>${r.ms ? `<span class="num mute">${fmt(r.ms)}</span> ` : ""}${withTitle ? `<b>#${r.vid} ${esc(((D.videos.find(v => v.id === r.vid) || {}).title) || "id " + r.vid)}</b><br>` : ""}${r.txt} <button data-a="${r.a}" ${r.attr}>${T("註銷")}</button></li>`;
// "All tracks" tab: every video + my recorded times (cancellable)
function renderList() {
  const R = EDIT ? myRecords() : [], top = [...R].sort((x, y) => (y.ms || 0) - (x.ms || 0)), cur = ready() ? locate(qms) : null;
  const vids = "<ul>" + D.videos.map(v => { const mine = R.filter(r => r.vid === v.id), isCur = cur && cur.v.id === v.id;
    return `<li id="v${v.id}" ${isCur ? 'class="playing"' : ""}><details data-vid="${v.id}" ${openV.has(v.id) || isCur ? "open" : ""}><summary><span class="num mute">${ready() ? hms(v.off) : "–"}</span> <span class="tag">#${v.id}</span> ${esc(v.title)}${onlyTag(v)} ${v.group ? '<span class="tag">' + esc(v.group) + "</span>" : ""}${mine.length ? ` <span class="tag">● ${T("我的紀錄 {n}", { n: mine.length })}</span>` : ""} <span class="nowtag"></span></summary>
  ${ready() ? `<div class="mute num">${T("下次開始：")}${fmt(nextAt(qms, v.off))}　${T("時長 ")}${hms(v.duration)}${v.est ? T("（估計值）") : v.solved ? T("（由紀錄推算）") : v.manual ? T("（手動）") : ""}${ytLink(v)}</div>` : ""}
  <ol>${v.tracks.map((t, k) => `<li data-k="${k}" style="border:0;padding:0">${nm(t)}${t.start != null && v.tracks.length > 1 ? ` <span class="num">${hms(t.start)}</span>` : ""}</li>`).join("")}</ol>
  ${mine.length ? "<ul>" + mine.map(r => recLine(r, false)).join("") + "</ul>" : ""}</details></li>`; }).join("") + "</ul>";
  const pend = NEWV.length ? `<details open class="now" style="margin-top:12px"><summary><b>${T("待確認的新影片（尚未排入電台時間軸，不影響上面的推算）")}</b></summary><ul>` + NEWV.map(i => { const g = guessName(i.title);
    return `<li><a href="https://youtu.be/${esc(i.youtube_id)}" target="_blank" rel="noopener">${esc(i.title)}</a> <span class="mute num">${i.duration ? hms(i.duration) : ""}</span><ol><li style="border:0;padding:0">${nm({ name: g, guess: !!g })}</li></ol></li>`; }).join("") + "</ul></details>" : "";
  $("list").innerHTML = `<div class="bar"><button data-a="jump">${T("▶ 跳到正在播放")}</button>${EDIT ? `<button data-a="recs">↓ ${T("我記錄的時間（{n}）", { n: R.length })}</button>` : ""}</div>` + vids + pend +
  (!EDIT ? "" : `<details id="recs" class="now" style="margin-top:12px" ${R.length ? "open" : ""}><summary><b>${T("我記錄的時間（{n}）", { n: R.length })}</b></summary>
  ${R.length ? "<ul>" + top.map(r => recLine(r, true)).join("") + "</ul>" : `<p class="mute">${T("還沒有紀錄。")}</p>`}
  <div class="bar"><button data-a="u">${T("↩ 復原上一步")}</button></div>
  ${consistencyHtml()}</details>`);
  markPlaying();
}
// Highlights the video / track playing now with a background colour; the "All tracks" tab updates once per second
function markPlaying() {
  document.querySelectorAll("#list .playing").forEach(e => e.classList.remove("playing"));
  document.querySelectorAll("#list .nowtag").forEach(e => e.textContent = "");
  if (!ready()) return;
  const L = locate(qms), li = document.getElementById("v" + L.v.id); if (!li) return;
  li.classList.add("playing"); li.querySelector("details").open = true;
  const t = L.k >= 0 && li.querySelector(`ol li[data-k="${L.k}"]`);
  if (t) t.classList.add("playing");
  li.querySelector(".nowtag").textContent = T("▶ 正在播放") + (L.k >= 0 && L.track ? T("：第 {k} 首 {n}", { k: L.k + 1, n: L.track.name || T("（未知）") }) + (L.fuzzy ? T("（或其後片段）") : "") : "");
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
const nS = x => String(x || "").normalize("NFKC").toLowerCase().replace(/[\s『』「」()（）\[\]【】・\-–—_.,，。:：]/g, "");   // For matching: full-width to half-width, lower case, strip spaces and punctuation
const NON_SONG = /^(mc|ナビゲータ|ナレーション|開幕|終幕|閉幕|開会|閉会|オープニング|エンディング|トーク)|aboutsongwriting|^(序|終)$/;   // Matched against nS(name); you can also add "kind": "other" to a track in data.json
let songFilter = "all", showOther = false, songQ = "";
// Song index: a name that contains a known song name (e.g. "秒針を噛む-Byoushinwo Kamu") is grouped under that song; the rest keep their original name
function songIndex() {
  const hasCJK = k => /[^\x00-\x7f]/.test(k), kn = D.known_songs.map(x => [x, nS(x)]).filter(([x, k]) => hasCJK(k) ? k.length >= 2 : k.length >= 5).sort((p, q) => q[1].length - p[1].length);
  const canon = name => { const n = nS(name), hit = kn.find(([x, k]) => n === k || n.includes(k)); return hit ? hit[0] : name; };
  const m = new Map(D.known_songs.map(x => [x, []]));
  D.videos.forEach(v => v.tracks.forEach((t, k) => { const raw = t.song || t.name; if (!raw) return; const key = canon(raw); if (!m.has(key)) m.set(key, []); m.get(key).push({ v, t, k }); }));
  return m;
}
// "Find a song" tab: the input is created only once (only the results below are updated afterwards), otherwise IME composition and the cursor position get interrupted
function renderSongs() {
  if (!$("q")) {
    $("songs").innerHTML = '<input id="q" style="width:100%" autocomplete="off"><div id="songres"></div>';
    let comp = false;
    $("q").addEventListener("compositionstart", () => { comp = true; });
    $("q").addEventListener("compositionend", e => { comp = false; songQ = e.target.value; updateSongs(); });
    $("q").addEventListener("input", e => { if (comp || e.isComposing) return; songQ = e.target.value; updateSongs(); });
    $("songs").addEventListener("click", e => { const f = e.target.closest("[data-f]"), b = e.target.closest(".song"); if (f) { songFilter = f.dataset.f; updateSongs(); } else if (b) { selSong = b.dataset.s; updateSongs(); } });
    $("songs").addEventListener("change", e => { if (e.target.id === "so") { showOther = e.target.checked; updateSongs(); } });
  }
  updateSongs();
}
// Occurrences of the selected song, ordered by when they play next and split around "now":
// the one playing right now, the rest of the current loop (soonest first), then the next loop.
function occHtml(occ) {
  const li = (o, nx, nowTag) => { const off = o.v.off + (o.t.start ?? 0); return `<li ${nowTag ? 'class="nowitem"' : ""}><b>#${o.v.id} ${esc(o.v.title)}</b>${onlyTag(o.v)}${ytLink(o.v)}${nowTag ? ` <span class="tag">${T("▶ 現在播放中")}</span>` : ""}<br><span class="mute">${o.v.group ? esc(o.v.group) + "｜" : ""}${esc(o.t.name || T("（未知）"))}</span><br>` + (ready() ? `<span class="num">${T("輪內 {p}{u}　下次：{t}", { p: hms(off), u: o.t.start == null && o.v.tracks.length > 1 ? T("（影片開頭起算，曲目起點未知）") : "", t: fmt(nx) })}</span>${nowTag ? "" : ` <span class="mute">${T("（{d} 後）", { d: hms(Math.round((nx - qms) / 1000)) })}</span>`}` : "") + "</li>"; };
  if (!ready()) return "<ul>" + occ.map(o => li(o, 0, false)).join("") + "</ul>";
  const cur = locate(qms), loopEnd = nextAt(qms, 0);
  const items = occ.map(o => ({ o, nx: nextAt(qms, o.v.off + (o.t.start ?? 0)), now: !!cur && cur.v.id === o.v.id && (cur.track ? cur.track === o.t : true) })).sort((a, b) => a.nx - b.nx);
  const nowItems = items.filter(x => x.now), rest = items.filter(x => !x.now);
  const thisLoop = rest.filter(x => x.nx < loopEnd), nextLoop = rest.filter(x => x.nx >= loopEnd);
  const sep = t => `<li class="sep">${t}</li>`;
  return "<ul>" + (nowItems.length ? nowItems.map(x => li(x.o, x.nx, true)).join("") : "")
    + (thisLoop.length ? sep(T("本輪接下來（本輪還剩 {d}）", { d: hms(Math.round((loopEnd - qms) / 1000)) })) + thisLoop.map(x => li(x.o, x.nx, false)).join("") : "")
    + (nextLoop.length ? sep(T("下一輪（{t} 起）", { t: fmt(loopEnd) })) + nextLoop.map(x => li(x.o, x.nx, false)).join("") : "") + "</ul>";
}
function updateSongs() {
  $("q").placeholder = T("搜尋曲名／影片名");
  const idx = songIndex(), known = new Set(D.known_songs), qn = nS(songQ);
  const hit = r => !qn || nS(r.n).includes(qn) || r.occ.some(o => nS(o.t.name).includes(qn) || nS(o.v.title).includes(qn));   // Show it when the song name or the source video title contains the input
  const all = [...idx.entries()].map(([n, occ]) => ({ n, occ, known: known.has(n), radio: occ.length > 0, other: NON_SONG.test(nS(n)) || occ.some(o => o.t.kind === "other" || NON_SONG.test(nS(o.t.name))) }))
    .filter(r => (showOther || !r.other) && hit(r));
  const cats = { all: [T("全部"), () => true], both: [T("兩邊都有"), r => r.known && r.radio], radio: [T("只有電台有（不在已知清單）"), r => r.radio && !r.known], known: [T("只有已知清單有（電台沒播）"), r => r.known && !r.radio] };
  const rows = all.filter(cats[songFilter][1]);
  const occ = selSong && idx.get(selSong) || [], unk = D.videos.reduce((a, v) => a + v.tracks.filter(t => !t.name).length, 0);
  $("songres").innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0">${Object.entries(cats).map(([k, [lab, f]]) => `<button data-f="${k}" class="${k === songFilter ? "on" : ""}">${lab} ${all.filter(f).length}</button>`).join("")}</div>
  <label class="mute"><input type="checkbox" id="so" ${showOther ? "checked" : ""}> ${T("含非曲目（MC、導覽、講座影片）")}</label>
  <div style="margin:8px 0">${rows.map(r => `<button class="song ${r.n === selSong ? "on" : ""}" data-s="${esc(r.n)}" style="${r.radio ? "" : "opacity:.6;border-style:dashed"}">${r.occ.length && r.occ.every(o => isOnly(o.v)) ? "◆ " : ""}${esc(r.n)}${r.radio ? " ×" + r.occ.length : ""}</button>`).join("") || `<span class="mute">${T("沒有符合的曲目")}</span>`}</div>
  <div class="mute">${T("虛線 = 已知清單有、電台沒播。電台另有 {n} 個曲名未知的曲目，無法搜尋。　◆／電台限定＝只有電台播放、頻道沒有公開的影片。搜尋會比對曲名與影片標題。", { n: unk })}</div>
  ${selSong ? `<h3>${esc(selSong)}</h3><div class="mute">${T("已知曲目清單：{x}　電台：{y}", { x: known.has(selSong) ? T("有") : T("沒有"), y: occ.length ? T("播 {n} 個出處", { n: occ.length }) : T("沒有") })}</div>` + (occ.length ? occHtml(occ) : `<p class="mute">${T("電台目前沒有收錄這首。")}</p>`) : ""}`;
}
// "Calibrate" tab: reset the reference point (which video started at what time)
function renderCal() {
  $("cal").innerHTML = `<p>${T("在電台剛切到某支影片的那一秒，選影片並填入當下時間（目前時區：{z}）。", { z: esc(tz) })}</p>
  <div class="bar"><select id="cv">${D.videos.map(v => `<option value="${v.id}" ${v.id === ANCHOR0.video_id ? "selected" : ""}>${onlyMark(v)}#${v.id} ${esc(v.title)}</option>`).join("")}</select>
  ${dtHtml("ct")}<button id="cn">${T("現在")}</button><button id="cs">${T("儲存")}</button><button id="cr">${T("還原預設")}</button></div>
  <p class="mute">${T("目前基準：「{n}」開始於 {t}。校準只存在這個瀏覽器；要讓所有人生效，請改 data.json 的 anchor。", { n: esc((D.videos.find(v => v.id === ANCHOR0.video_id) || {}).title || ""), t: fmt(Date.parse(ANCHOR0.start)) })}</p>`;
  dtUi("ct"); dtSet("ct", toInput(Date.parse(ANCHOR0.start), tz), true);
  $("cn").onclick = () => dtSet("ct", toInput(now(), tz), true);
  $("cs").onclick = () => { const v = dtGet("ct"); if (!v) return alert(T("請先選時間")); localStorage.setItem("ztmy_anchor", JSON.stringify({ video_id: +$("cv").value, start: new Date(parseInTZ(v, tz)).toISOString() })); init(); };
  $("cr").onclick = () => { localStorage.removeItem("ztmy_anchor"); init(); };
}
function recordAt(ms, idArg, kArg) {   // Records "a video (or a track) started at ms"; the quick-record button passes idArg directly
  const id = idArg != null ? String(idArg) : $("ov").value; if (!id) return alert(T("請先選影片"));
  const k = kArg != null ? kArg : +($("otk").value || -1), vv = D.videos.find(x => String(x.id) === id), P = getP();
  if (k < 0) {
    P.o = P.o || []; if (!P.o.some(o => o.v === +id && Math.abs(o.ms - ms) < 5000)) P.o.push({ v: +id, ms });
    (P.s = P.s || {})[id] = ms;
    fixMsg = T("✔ 已記錄：「{n}」在 {t} 開始", { n: vv.title.slice(0, 30), t: fmt(ms) });
  } else {
    const sw = P.s && P.s[id]; let w = null;
    if (vv.tracks[k].start != null) w = vv.tracks[k].start;
    else if (sw && (ms - sw) / 1000 >= 0 && (ms - sw) / 1000 <= vv.duration + 30) w = (ms - sw) / 1000;
    else { const L = locate(ms); if (String(L.v.id) === id) w = L.within; }
    if (w == null) return alert(T("這首要從影片開頭起算：請先在這支影片剛開始時，選「整支影片剛開始」並按記錄，再回來記這首。"));
    const known = vv.tracks[k].start != null;
    if (!known) (P.t = P.t || {})[id + "." + k] = Math.round(w);
    (P.y = P.y || []).push({ v: +id, k, ms });   // Sync point: "this track started at ms" → realign the current position
    fixMsg = known ? T("✔ 已同步：現在是「{n}」開始（已用它重新對齊）", { n: vv.tracks[k].name || T("（未知）") }) : T("✔ 已記錄：「{n}」起點 {t}", { n: vv.tracks[k].name || T("（未知）"), t: hms(w) });
  }
  toast(fixMsg); resetNudge(); setP(P); init();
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
  if (ji) ji.textContent = T("現在：#{id} {title}", { id: L.v.id, title: L.v.title.slice(0, 18) }) + (L.k >= 0 && L.track && L.v.tracks.length > 1 ? T("／第 {k} 首 {n}", { k: L.k + 1, n: L.track.name || T("（未知）") }) : "");
  const b = document.querySelector(`#fix .vb[data-vid="${L.v.id}"]`); if (!b) return;
  b.classList.add("playing");
  const t = L.k >= 0 && b.querySelector(`.tr[data-vk="${L.v.id}.${L.k}"]`); if (t) t.classList.add("playing");
  const h = b.querySelector("b"); if (h) h.insertAdjacentHTML("afterend", ` <span class="nowtag">${T("▶ 正在播放")}${L.k >= 0 && L.track && L.v.tracks.length > 1 ? T("：第 {k} 首 {n}", { k: L.k + 1, n: esc(L.track.name || T("（未知）")) }) : ""}</span>`);
}
// The block for one video in "Edit data": every video has the same features (start / end record, optional duration, track highlight)
function fixBlock(v, P) {
  const multi = v.tracks.length > 1, bt = (a, k, label, title) => `<button data-a="${a}" data-v="${v.id}" data-k="${k}"${title ? ` title="${title}"` : ""}>${label}</button>`;
  const rows = v.tracks.map((t, k) => multi
    ? `<div class="row tr" data-vk="${v.id}.${k}"><span style="min-width:12em">${nm(t)}${t.kind === "other" ? ` <span class="mute">${T("（片段）")}</span>` : ""}</span><input type="text" data-v="${v.id}" data-k="${k}" value="${t.start != null ? hms(t.start) : ""}" placeholder="${T("起點")}">${bt("t", k, T("這首剛開始（記錄）"))}${bt("mu", k, "↑")}${bt("md", k, "↓")}${bt("ti", k, T("＋前"), T("在這首之前新增一段（例如開場、外送 Pizza）"))}${bt("tn", k, "✎", T("改名"))}${bt("tx", k, "✕", T("刪除"))}</div>`
    : `<div class="row tr" data-vk="${v.id}.${k}"><span style="min-width:12em">${nm(t)}</span>${bt("tn", k, "✎", T("改名"))}</div>`).join("");
  return `<div class="now vb" data-vid="${v.id}" style="margin:10px 0"><b>#${v.id} ${esc(v.title)}</b>${onlyTag(v)}${v.est ? ` <span class="unk">${T("（時長未知）")}</span>` : ""}
  <div class="row">${T("時長 ")}<input type="text" data-v="${v.id}" data-f="d" value="${v.est ? "" : hms(v.duration)}" placeholder="${T("留白＝未知")}">${v.solved ? `<span class="mute">${T("（由紀錄推算）")}</span>` : v.manual ? `<span class="mute">${T("（手動）")}</span>` : ""}
    ${bt("s", 0, T("▶ 這支剛開始"))}${bt("e", 0, T("■ 這支剛結束"))}${multi ? `${bt("ms", 0, T("曲目依起點時間排序"))}${bt("ta", 0, T("＋新增片段（最後）"))}` : ""}
    ${P.s && P.s[v.id] ? `<span class="mute">${T("已於 {t} 開始計時", { t: fmt(P.s[v.id]) })}</span>` : ""}</div>${rows}</div>`;
}
function renderFix() {
  const only = $("only") ? $("only").checked : false, P = getP();
  const need = v => v.est || (v.tracks.length > 1 && v.tracks.some(t => t.start == null));
  const vs = D.videos.filter(v => !only || need(v));
  const recsHtml = `<details id="fixrecs" class="now" style="margin:14px 0" ${fixRecsOpen ? "open" : ""}><summary><b>${T("已記錄的播放時間（{n}）", { n: (P.o || []).length })}</b></summary>
  <ul>${(P.o || []).length ? "" : `<li class="mute">${T("還沒有紀錄")}</li>`}${(P.o || []).map((o, i) => `<li>#${o.v} ${esc((D.videos.find(v => v.id === o.v) || {}).title || o.v)}　<span class="mute num">${fmt(o.ms)}</span> <button data-a="od" data-i="${i}">${T("刪除")}</button></li>`).join("")}</ul></details>`;
  const td = todoObs(), Lq = locate(now()), q3 = [1, 2, 3].map(j => D.videos[(Lq.i + j) % D.videos.length]);
  $("fix").classList.add("fix");
  $("fix").innerHTML = `<div class="fixbar"><button data-a="jump">${T("▶ 跳到現在播的曲目")}</button> <span id="jumpinfo" class="mute"></span></div><p class="mute">${T("在這裡補上缺的時長與曲目起點，會存在這個瀏覽器；滿意後按「匯出」把結果存成 data.json 再上傳。起點格式：分:秒 或 時:分:秒。")}</p>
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
// ---- Cloudflare Worker (owner-chat branch): channel owner's chat messages and anonymous sync reports ----
const WORKER = "https://ztmy-radio-worker.cozmoxjcapi.workers.dev";
let ownerCache = null;   // { at, rows } or { at, error }: fetched at most every 2 minutes
async function renderOwner() {
  const box = $("owner");
  if (!ownerCache || Date.now() - ownerCache.at > 120000) {
    if (!ownerCache) box.innerHTML = `<p class="mute">${T("讀取中…")}</p>`;
    try { const r = await fetch(WORKER + "/api/owner-messages"); if (!r.ok) throw new Error(r.status); ownerCache = { at: Date.now(), rows: await r.json() }; }
    catch (e) { ownerCache = { at: Date.now(), error: true }; }
  }
  if (tab !== "owner") return;
  const rows = ownerCache.rows || [];
  box.innerHTML = `<p class="mute">${T("只記錄 ZTMY TV 頻道帳號在電台聊天室的發言，最多保存 30 天；翻譯由 AI 產生，僅供參考。")}</p>` +
    (ownerCache.error ? `<p class="mute">${T("暫時讀不到ACAね 的發言，請稍後再試。")}</p>`
      : !rows.length ? `<p class="mute">${T("還沒有記錄到ACAね 的發言。（從開始記錄後才有，最多保存 30 天）")}</p>`
      : rows.map(m => { const tr = m.tr && m.tr[LANG];
          return `<div class="omsg"><div class="mute num">${fmt(Date.parse(m.published_at))}　${esc(m.author || "")}</div><blockquote lang="ja">${esc(m.text)}</blockquote>` +
            (tr && tr !== m.text ? `<p><span class="tag">${T("AI 翻譯")}</span> ${esc(tr)}</p>` : "") + "</div>"; }).join(""));
}
// After a sync button: send how far this visitor had to shift (seconds, + = the radio is ahead of the page) and on which video.
// Only plain visitors report: in edit mode, or with own records / calibration, the shift says nothing about the radio itself.
function reportSync(videoId) {
  if (EDIT || D.effAnchor || localStorage.getItem("ztmy_anchor")) return;
  let id = null; try { id = localStorage.getItem("ztmy_vid"); if (!id) { id = crypto.randomUUID(); localStorage.setItem("ztmy_vid", id); } } catch (e) { return; }   // random id, so one visitor counts once
  fetch(WORKER + "/api/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visitor: id, offset: Math.round(NUDGE_S), video: videoId }), keepalive: true }).catch(() => {});
}
function render() {
  ({ next: renderNext, list: renderList, songs: renderSongs, cal: renderCal, fix: renderFix, owner: renderOwner })[tab](); renderStick();
}
function tick() { if (isLive) { qms = now(); dtSet("dt", toInput(qms, tz)); if (tab === "next") renderNext(); if (tab === "list") markPlaying(); if (tab === "fix") markPlayingFix(); renderStick(); } }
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
  build(D, eff || ov); D.effAnchor = eff;
  if ($("nextlist")) delete $("nextlist").dataset.key;
  const miss = D.videos.filter(v => v.est).length;
  renderBanner(); renderFoot();
  render();
}
/* ===== Notices (yellow box) and footer disclaimers ===== */
function renderBanner() {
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
  if (NEWV.length) out.push(T("頻道出現 {n} 支新影片，尚未計入電台時間軸（不影響目前的播放推算）：", { n: NEWV.length }) + "<ul>" + NEWV.slice(0, 8).map(i => `<li><a href="https://youtu.be/${esc(i.youtube_id)}" target="_blank" rel="noopener">${esc(i.title)}</a> <span class="mute">${i.duration ? hms(i.duration) : ""}</span>${EDIT ? ` <button data-newv="${esc(i.youtube_id)}">${T("▶ 電台現在正在播這支")}</button>` : ""}</li>`).join("") + "</ul>");
  $("banner").innerHTML = out.map(t => `<div class="banner">${t}</div>`).join("");
}
// The radio on YouTube (ZTMY TV "Station")
const STATION_ID = "2zKW4oyYVZM", STATION_URL = "https://www.youtube.com/watch?v=" + STATION_ID;
const CHAT_URL = "https://www.youtube.com/live_chat?is_popout=1&v=" + STATION_ID;
const chatSrc = () => `https://www.youtube.com/live_chat?v=${STATION_ID}&embed_domain=${encodeURIComponent(location.hostname)}${THEME === "dark" ? "&dark_theme=1" : ""}`;   // YouTube decides the final chat colours; this is only a hint
function applyTheme() {
  THEME = resolveTheme(); document.documentElement.dataset.theme = THEME;
  const f = document.querySelector("#wchat iframe"); if (f && f.getAttribute("src") !== chatSrc()) f.src = chatSrc();   // reload an open chat so it matches
}   // live chat in YouTube's own window (sign-in and posting are handled by YouTube)
// "Watch the radio" row above the pinned card: a link to YouTube plus an optional embedded player.
// The player is only created after the visitor presses the button, so nothing is loaded from YouTube/Google before that.
let watchOpen = false, chatOpen = false, playerPinned = false, chatSide = localStorage.getItem("ztmy_chatpos") !== "below", watchMode = "nc";   // watchMode: "nc" = privacy mode (youtube-nocookie.com), "acc" = account mode (youtube.com)
function renderWatch() {
  const w = $("watch"), x = $("watchx"), pin = $("pin"); if (!w || !x || !pin) return;
  // Build the skeleton once; the player and chat iframes live in their own boxes so toggling one never reloads the other
  if (!w.querySelector(".wbar")) w.innerHTML = '<div class="wbar"></div>';
  if (!x.firstChild) x.innerHTML = '<div class="mute wnote" hidden></div>';
  if (!$("wchat")) { const c = document.createElement("div"); c.id = "wchat"; c.className = "wchat"; c.hidden = true; w.appendChild(c); }   // lives in #watch so it can sit next to the player (CSS grid) without being reloaded
  if (!$("wplayer")) { const p = document.createElement("div"); p.id = "wplayer"; p.className = "wbox"; p.hidden = true; pin.appendChild(p); }
  // The player is full size in the normal flow by default. It is pinned (smaller) under the "Now playing" card only when the visitor asks for it, or presses "Jump to now playing" in the "Edit data" tab. Moving it between the two places reloads the video.
  const pinned = watchOpen && playerPinned, dest = pinned ? pin : w;
  if ($("wplayer").parentNode !== dest) dest.appendChild($("wplayer"));
  // When the player is pinned, the chat goes below the pinned card (otherwise it would open above it); moving it reloads the chat once
  const cdest = pinned ? x : w, ch = $("wchat"); if (ch.parentNode !== cdest) { if (pinned) x.insertBefore(ch, x.firstChild); else w.appendChild(ch); }
  pin.classList.toggle("hasp", pinned);
  w.classList.toggle("side", chatOpen && chatSide); document.body.classList.toggle("wide", chatOpen && chatSide && watchOpen && !pinned);   // the page is only widened while the chat sits to the right of the player
   w.classList.toggle("noplayer", !(watchOpen && !pinned));
  const link = `<a class="wl" href="${STATION_URL}" target="_blank" rel="noopener noreferrer">${esc(T("到 YouTube 收看電台"))} ↗</a> <a class="wc" href="${CHAT_URL}" target="_blank" rel="noopener noreferrer">${esc(T("開啟聊天室（新視窗）"))} ↗</a>`;
  w.querySelector(".wbar").innerHTML = (watchOpen ? `<button data-w="close">✕ ${esc(T("關閉播放器"))}</button><button data-w="${playerPinned ? "unpin" : "pin"}">${playerPinned ? "📍 " + esc(T("取消固定")) : "📌 " + esc(T("固定在上方"))}</button>` : `<button data-w="open-nc">▶ ${esc(T("隱私模式觀看（可能有廣告）"))}</button><button data-w="open-acc">▶ ${esc(T("用我的 YouTube 帳號觀看（Premium 免廣告）"))}</button>`)
    + (chatOpen ? `<button data-w="chat-close">✕ ${esc(T("關閉聊天室"))}</button><button data-w="chatpos">${chatSide ? "↓ " + esc(T("聊天室放到下方")) : "→ " + esc(T("聊天室放到右邊"))}</button>` : `<button data-w="chat-open">💬 ${esc(T("在這裡顯示聊天室"))}</button>`) + " " + link;
  const pb = $("wplayer"), cb = $("wchat");
  pb.hidden = !watchOpen; cb.hidden = !chatOpen;
  if (watchOpen && !pb.querySelector("iframe")) pb.innerHTML = `<iframe src="https://${watchMode === "acc" ? "www.youtube.com" : "www.youtube-nocookie.com"}/embed/${STATION_ID}?autoplay=1&rel=0&playsinline=1" title="ZTMY TV" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  if (!watchOpen) pb.innerHTML = "";
  if (chatOpen && !cb.querySelector("iframe")) cb.innerHTML = `<iframe src="${chatSrc()}" title="ZTMY TV chat"></iframe>`;
  if (!chatOpen) cb.innerHTML = "";
  // Tell the visitor what each option means for their privacy before they choose (the texts are shown while the player/chat is closed, and kept while open)
  const lines = [];
  if (!watchOpen) lines.push(T("隱私模式（youtube-nocookie.com）：按下按鈕前不會向 YouTube 載入任何東西；播放時 Google 仍會收到你的 IP 與瀏覽器資訊，但不會帶入你已登入的帳號，所以 YouTube 不知道你有 Premium，可能會播放廣告。"), T("帳號模式（youtube.com）：Google 會讀取你已登入的帳號與 Cookie；這次觀看可能被記入你的觀看紀錄，影響推薦內容與廣告個人化；Premium 會員通常不會看到廣告。"), T("不論哪種模式，本站都看不到你的帳號或觀看資料；頻道的觀看次數與廣告、Premium 收益由 YouTube 依自己的規則計算，與本站無關。"));
  else lines.push(watchMode === "acc" ? T("帳號模式（youtube.com）：Google 會讀取你已登入的帳號與 Cookie；這次觀看可能被記入你的觀看紀錄，影響推薦內容與廣告個人化；Premium 會員通常不會看到廣告。") : T("隱私模式（youtube-nocookie.com）：按下按鈕前不會向 YouTube 載入任何東西；播放時 Google 仍會收到你的 IP 與瀏覽器資訊，但不會帶入你已登入的帳號，所以 YouTube 不知道你有 Premium，可能會播放廣告。"));
  lines.push(T("聊天室一律使用 youtube.com 才能登入發言：Google 會讀取你已登入的帳號與 Cookie（和帳號模式相同）。若瀏覽器擋第三方 Cookie 而無法登入，請改用「開啟聊天室（新視窗）」。"));
  const nt = x.querySelector(".wnote"); nt.hidden = false; nt.innerHTML = lines.map(l => `<p>${esc(l)}</p>`).join("");
}
function renderFoot() {
  $("foot").innerHTML = `<p>${T("非官方粉絲製作，與ずっと真夜中でいいのに。（ZUTOMAYO）及其相關單位、YouTube 無關。")}</p>
  <p>${T("這是依電台播放順序與影片時長「推算」的時間表，不是即時資料。播放延遲、記錄誤差與部分時長為估計值，可能有數秒到數分鐘的誤差，請以 YouTube 實際播放為準。")}</p>
  <p>${T("影片 ID／時長取自 YouTube Data API（最後更新：{d}）。使用本站即表示你知道會向公開時間伺服器（worldtimeapi.org、timeapi.io、cloudflare.com）查詢時間做校正，對方看得到你的 IP；字型來自 Google Fonts。", { d: RAW.fetched_at ? esc(RAW.fetched_at.slice(0, 10)) : T("未記錄") })}</p>
  <p>${T("◆／「電台限定」＝只有電台播放、YouTube 頻道沒有公開的影片（時長與曲目起點只能靠記錄取得）。")}</p>
  <p>${T("選用的觀看與聊天室按鈕會載入 YouTube 內容，Google 可能設定 Cookie 或讀取你已登入的帳號；沒按之前不會載入任何東西。")}</p>
  ${EDIT ? `<p>${T("編輯模式：你的記錄只存在這個瀏覽器，清除瀏覽資料就會消失，請定期用「備份紀錄」下載。")} <button id="exitEdit">${T("離開編輯模式")}</button></p>` : ""}`;
}

// Exports the current result as data.json (durations, track starts, total length) to overwrite the file in the project
function exportData() {
  const E = JSON.parse(JSON.stringify(D)); delete E.solveInfo; if (E.loopUsed) E.loop = E.loopUsed; delete E.loopUsed;
  E.videos.forEach(v => { if (v.est) v.duration = null; delete v.est; delete v.solved; delete v.off; });
  // Export what the page is actually using: the latest record (rolling re-anchor) if there is one, otherwise the calibrated/original anchor.
  // (Before v43 only ANCHOR0 was written, so a calibration made by recording never reached other devices.)
  const A = D.effAnchor || ANCHOR0;
  E.anchor = { video_id: A.video_id, start: new Date(Date.parse(A.start)).toISOString() }; delete E.effAnchor;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(E, null, 1)], { type: "application/json" })); a.download = "data.json"; a.click();
}
// What the page does on load: bind buttons, read data.json, start the per-second update and clock sync
// Updates the fixed texts (tab names, buttons, title) for the chosen language; also called when the time zone changes and the language is "Auto"
function applyLang() {
  const pref = localStorage.getItem("ztmy_lang") || "auto";
  LANG = pref === "auto" ? autoLang(tz) : pref; LOCALE = { "zh-TW": "zh-TW", "zh-CN": "zh-CN", en: "en-US", ja: "ja-JP", ko: "ko-KR" }[LANG] || "en-US";
  document.documentElement.lang = LANG; document.title = T("ZTMY TV 電台時刻表");
  const h = document.querySelector("h1"); if (h && h.firstChild) h.firstChild.nodeValue = T("ZTMY TV 電台時刻表") + " ";
  [["next", "接下來"], ["list", "全曲目"], ["songs", "找曲子"], ["owner", "ACAね in chat"], ["cal", "校準"], ["fix", "補資料"]].forEach(([t, k]) => { const b = document.querySelector(`nav button[data-t="${t}"]`); if (b) b.textContent = T(k); });
  $("live").textContent = T("即時"); dtLabel("dt");
  const ls = $("lang"); if (ls) ls.innerHTML = [["auto", T("自動（依時區）")], ["zh-TW", "繁體中文"], ["zh-CN", "简体中文"], ["en", "English"], ["ja", "日本語"], ["ko", "한국어"]].map(([v, l]) => `<option value="${v}" ${v === pref ? "selected" : ""}>${l}</option>`).join("");
  const hs = $("hfmt"); if (hs) { hs.setAttribute("aria-label", T("時間格式")); hs.innerHTML = [["24", "24 小時制"], ["12", "12 小時制（上午／下午）"]].map(([v, k]) => `<option value="${v}" ${(HOUR12 ? "12" : "24") === v ? "selected" : ""}>${T(k)}</option>`).join(""); }
  const ts = $("theme"); if (ts) { const tp = localStorage.getItem("ztmy_theme") || "auto"; ts.setAttribute("aria-label", T("外觀")); ts.innerHTML = [["auto", "外觀：自動（依裝置）"], ["dark", "外觀：深色"], ["light", "外觀：淺色"]].map(([v, k]) => `<option value="${v}" ${v === tp ? "selected" : ""}>${T(k)}</option>`).join(""); }
  if ($("stk-nl")) { $("stk-nl").textContent = T("校正"); $("stk-s").textContent = T("秒"); $("stk-0").textContent = T("歸零"); $("stk-min").textContent = localStorage.getItem("ztmy_stk_min") === "1" ? T("展開") : T("收合"); $("stk-hint").textContent = localStorage.getItem("ztmy_nudge") != null ? "" : T("直播有延遲，網站可能和你看到的畫面差幾秒到幾十秒。電台換影片的瞬間按一下就會對齊：卡片已經顯示新的那支，按「剛換到這支」；卡片還停在上一支，按「剛換到下一支」（只存在這個瀏覽器）。") + sp() + T("多首歌的影片（例如演唱會）換歌時也能用，按鈕會變成「這首／下一首」。"); }
  renderWatch();
  showClk();
}
async function main() {
  const dt0 = $("dt"); if (dt0) { dt0.outerHTML = dtHtml("dt"); dtUi("dt"); }   // replace the native datetime-local box (see dtHtml)
  // The "Up next" tab and the pinned "Now playing" row: created by the script, no need to edit index.html
  NUDGE_S = +localStorage.getItem("ztmy_nudge") || 0;
  const nb = document.createElement("button"); nb.dataset.t = "next"; nb.textContent = T("接下來"); const oldNow = document.querySelector('nav button[data-t="now"]'); if (oldNow) oldNow.remove(); const oldSec = $("now"); if (oldSec) oldSec.remove();
  document.querySelector('nav button[data-t="list"]').before(nb); nb.classList.add("on");
  const ns = document.createElement("section"); ns.id = "next"; ns.hidden = false; $("list").before(ns);
  const setNextN = n => { localStorage.setItem("ztmy_nextN", n); const bx = $("nextlist"); if (bx) delete bx.dataset.key; renderNext(); };
  ns.addEventListener("input", e => { if (e.target.id === "nextN") { const n = parseInt(e.target.value); if (n >= 1) setNextN(Math.min(n, D.videos.length - 1)); } });
  ns.addEventListener("click", e => { if (e.target.id === "nextAll") { $("nextN").value = D.videos.length - 1; setNextN(D.videos.length - 1); } });
  const st = document.createElement("div"); st.id = "stick"; st.className = "now"; st.hidden = true;
  // #pin stays at the top while scrolling: the "Now playing" card and (when open and pinned) the player, so you can watch while recording times
  const pin = document.createElement("div"); pin.id = "pin"; pin.append(st); document.querySelector("nav").before(pin);
  const wt = document.createElement("div"); wt.id = "watch"; wt.className = "watch"; pin.before(wt);
  const wx = document.createElement("div"); wx.id = "watchx"; wx.className = "watch"; pin.after(wx);
  if (window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty("--stick-h", pin.offsetHeight + "px")).observe(pin);
  if (window.matchMedia) window.matchMedia("(min-width:760px)").addEventListener?.("change", () => renderWatch());
  wt.onclick = e => { const b = e.target.closest("button[data-w]"); if (!b) return; const k = b.dataset.w; if (k.startsWith("open-")) { watchOpen = true; watchMode = k.slice(5); } else if (k === "close") { watchOpen = false; playerPinned = false; } else if (k === "pin" || k === "unpin") playerPinned = k === "pin"; else if (k === "chatpos") { chatSide = !chatSide; try { localStorage.setItem("ztmy_chatpos", chatSide ? "side" : "below"); } catch (e) {} } else chatOpen = k === "chat-open"; renderWatch(); };
  st.innerHTML = '<div id="stk-card"></div><div class="nudge mute"><div class="syncrow"><button data-n="sync-cur" id="stk-sc"></button><button data-n="sync-next" id="stk-sn"></button><span id="stk-hint"></span></div><span id="stk-nl"></span> <b id="stk-n">0</b> <span id="stk-s"></span> <button data-n="-5">−5</button><button data-n="-1">−1</button><button data-n="1">+1</button><button data-n="5">+5</button><button data-n="0" id="stk-0"></button> <button data-n="min" id="stk-min"></button></div>';
  st.onclick = e => { if (e.target.closest("button[data-live]")) { $("live").click(); return; } const b = e.target.closest("button[data-n]"); if (!b) return;
    if (b.dataset.n === "min") { localStorage.setItem("ztmy_stk_min", localStorage.getItem("ztmy_stk_min") === "1" ? "0" : "1"); applyLang(); renderStick(); return; }
    if (b.dataset.n === "sync-cur" || b.dataset.n === "sync-next") {   // one-tap alignment (per-browser nudge, like ±1/±5); the visitor says which video just started, so both directions work
      if (!ready()) return; const L = locate(now());
      const sg = syncSeg(L), d = Math.round(b.dataset.n === "sync-cur" ? sg.cur - L.within : sg.next - L.within);   // card already on the new song/video -> move back; card still on the previous one -> move forward
      if (Math.abs(d) > 180) { alert(T("差距超過 3 分鐘（{d} 秒），可能按錯按鈕了。請在電台剛換影片的瞬間再按一次，或用 ±1／±5 手動調整。", { d: Math.abs(d) })); return; }
      ANCH.ms -= d * 1000; NUDGE_S += d; localStorage.setItem("ztmy_nudge", NUDGE_S); $("stk-hint").textContent = ""; tick(); reportSync(locate(now()).v.id); return; }
    const d = +b.dataset.n; if (d === 0) { ANCH.ms += NUDGE_S * 1000; NUDGE_S = 0; } else { ANCH.ms -= d * 1000; NUDGE_S += d; } localStorage.setItem("ztmy_nudge", NUDGE_S); $("stk-hint").textContent = ""; tick(); };
  $("fix").addEventListener("toggle", e => { if (e.target.id === "fixrecs") fixRecsOpen = e.target.open; }, true);
  const vs = document.querySelector("h1 small"); if (vs) vs.textContent = VERSION;
  calcEdit(); addEventListener("hashchange", () => { calcEdit(); if (RAW) init(); renderWatch(); });
  // "Leave edit mode" button (removing #edit from the URL alone does not leave it; the setting is remembered in this browser)
  // "The radio is playing this one now": copies the time and opens the workflow that places the video in the loop
  $("banner").addEventListener("click", e => { const b = e.target.closest("button[data-newv]"); if (!b) return; const t = new Date().toISOString();
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.resolve()).catch(() => {}); window.open("https://github.com/CozmoxJC/ZTMY-Station_SongTracker/actions/workflows/place-new-video.yml", "_blank", "noopener"); alert(T("已複製時間 {t}。接著在開啟的 GitHub 頁面按「Run workflow」，填入 YouTube ID「{id}」和這個時間（若不是剛開始播，也要填已播秒數）。", { t, id: b.dataset.newv })); });
  $("foot").addEventListener("click", e => { if (e.target.id === "exitEdit") { localStorage.setItem("ztmy_edit", "0"); history.replaceState(null, "", location.pathname + location.search); location.reload(); } });
  // Floating "back to top" button, shown after scrolling down
  const tp = document.createElement("button"); tp.id = "totop"; tp.hidden = true; tp.textContent = "↑"; tp.title = T("回到頂端"); tp.setAttribute("aria-label", T("回到頂端")); document.body.appendChild(tp);
  tp.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });
  addEventListener("scroll", () => { tp.hidden = window.scrollY < 400; tp.title = T("回到頂端"); tp.setAttribute("aria-label", tp.title); }, { passive: true });
  $("tz").innerHTML = (Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [tz]).map(z => `<option ${z === tz ? "selected" : ""}>${z}</option>`).join("");
  const lsel = document.createElement("select"); lsel.id = "lang"; lsel.setAttribute("aria-label", "Language"); $("tz").after(lsel);
  const tsel = document.createElement("select"); tsel.id = "theme"; lsel.after(tsel);
  const hsel = document.createElement("select"); hsel.id = "hfmt"; tsel.after(hsel);
  hsel.onchange = e => { setHour12(e.target.value === "12"); applyLang(); if (RAW) { init(); tick(); } };
  tsel.onchange = e => { localStorage.setItem("ztmy_theme", e.target.value); applyTheme(); applyLang(); };
  if (mqDark && mqDark.addEventListener) mqDark.addEventListener("change", () => { if ((localStorage.getItem("ztmy_theme") || "auto") === "auto") applyTheme(); });
  lsel.onchange = e => { localStorage.setItem("ztmy_lang", e.target.value); applyLang(); if (RAW) { init(); tick(); } };
  $("tz").onchange = e => { tz = e.target.value; applyLang(); init(); tick(); };
  $("dt").addEventListener("change", () => { const v = dtGet("dt"); if (!v) return; isLive = false; $("live").classList.remove("on"); qms = parseInTZ(v, tz); render(); });
  $("live").onclick = () => { isLive = true; $("live").classList.add("on"); tick(); render(); };
  document.querySelectorAll("nav button").forEach(b => b.onclick = () => {
    tab = b.dataset.t; if (tab !== "fix" && playerPinned) { playerPinned = false; renderWatch(); }   // leaving "Edit data": give the player its full size back
    document.querySelectorAll("nav button").forEach(x => x.classList.toggle("on", x === b));
    ["next", "list", "songs", "owner", "cal", "fix"].forEach(s => $(s).hidden = s !== tab); render(); });
  RAW = await (await fetch("data.json?t=" + Date.now(), { cache: "no-store" })).json();
  try { NEWV = (await (await fetch("new_videos.json?t=" + Date.now(), { cache: "no-store" })).json()).items || []; } catch (e) { NEWV = []; }   // optional file: missing = nothing pending
  applyLang();
  // Sync tip popup on entry (until "Don't show again"): explains the live delay and the one-tap alignment
  if (localStorage.getItem("ztmy_synctip") !== "off") {
    const dlg = document.createElement("div"); dlg.id = "synctip"; dlg.setAttribute("role", "dialog"); dlg.setAttribute("aria-modal", "true");
    const draw = () => { const off = !!dlg.querySelector("#tipoff:checked");
      dlg.innerHTML = `<div class="box"><div class="tiphead"><h2>⏱ ${T("對時小提醒")}</h2><label class="tiplang">🌐 ${T("語言")}${LANG === "en" ? "" : " / Language"} <select id="tiplang">${$("lang") ? $("lang").innerHTML : ""}</select></label></div><p>${T("這個網站的時間是推算出來的。直播有延遲，所以可能和你看到的畫面差幾秒到幾十秒。")}</p><p>${T("對時方法：打開播放器（或 YouTube），在電台換影片的瞬間，按上方卡片的「⏱ 剛換到這支」或「⏱ 剛換到下一支」（看卡片顯示的是哪一支），就會自動對齊。做一次就好，會記在這個瀏覽器。")}${sp()}${T("多首歌的影片（例如演唱會）換歌時也能用，按鈕會變成「這首／下一首」。")}</p>
      <p class="mute">${T("按對時按鈕時，網站會匿名送出調整的秒數（不含任何個人資料），用來發現電台內容是否有變動。")}</p>
      <label class="mute"><input type="checkbox" id="tipoff" ${off ? "checked" : ""}> ${T("不再顯示")}</label><div class="bar"><button data-tip="go">▶ ${T("去打開播放器")}</button><button data-tip="ok" class="on">${T("知道了")}</button></div></div>`;
      dlg.querySelector("#tiplang").value = localStorage.getItem("ztmy_lang") || "auto"; };   // dlg may not be in the page yet, so query inside it
    draw(); document.body.append(dlg);
    dlg.onchange = e => { if (e.target.id === "tiplang" && $("lang")) { $("lang").value = e.target.value; $("lang").dispatchEvent(new Event("change")); draw(); } };   // the page behind the popup changes language too
    const close = () => { if ($("tipoff").checked) localStorage.setItem("ztmy_synctip", "off"); dlg.remove(); };
    dlg.onclick = e => { const b = e.target.closest("button[data-tip]"); if (e.target === dlg || b) { close(); if (b && b.dataset.tip === "go") $("watch").scrollIntoView({ behavior: "smooth", block: "center" }); } };
    addEventListener("keydown", e => { if (e.key === "Escape" && document.getElementById("synctip")) close(); });
  }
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
    else if (b.dataset.a === "jump") { if (watchOpen && !playerPinned) { playerPinned = true; renderWatch(); } jumpToPlaying(); }
    else if (b.dataset.a === "setloop") { P.loop = +b.dataset.v; setP(P); init(); refit(); }
    else if (b.dataset.a === "t") {
      const vv = D.videos.find(x => String(x.id) === id), sw = P.s && P.s[id], w0 = sw ? (now() - sw) / 1000 : null; let w;
      if (w0 != null && w0 >= 0 && w0 <= vv.duration + 30) w = w0;
      else { const L = locate(now()); if (String(L.v.id) !== id) return alert(T("請先在這支影片剛開始時按「這支剛開始」，或等頁面時間軸對上這支影片再按。")); w = L.within; }
      (P.t = P.t || {})[id + "." + b.dataset.k] = Math.round(w); setP(P); init(); }
    else if (b.dataset.a === "o" || b.dataset.a === "om") { const ms = b.dataset.a === "o" ? now() : (dtGet("ot") ? parseInTZ(dtGet("ot"), tz) : NaN); if (isNaN(ms)) return alert(T("請先選時間")); recordAt(ms); }
    else if (b.dataset.a === "od") { delObs(P, +b.dataset.i); setP(P); init(); }
    else if (b.dataset.a === "mu" || b.dataset.a === "md" || b.dataset.a === "ms") {
      const vv = D.videos.find(x => String(x.id) === id), k = +b.dataset.k, tr = JSON.parse(JSON.stringify(vv.tracks));
      if (b.dataset.a === "ms") tr.sort((x, y) => (x.start ?? 1e9) - (y.start ?? 1e9));
      else { const j = b.dataset.a === "mu" ? k - 1 : k + 1; if (j < 0 || j >= tr.length) return; [tr[k], tr[j]] = [tr[j], tr[k]]; }
      (P.tr = P.tr || {})[id] = tr; if (P.t) Object.keys(P.t).filter(x => x.startsWith(id + ".")).forEach(x => delete P.t[x]); if (P.y) P.y = P.y.filter(y => y.v !== +id);
      setP(P); init(); }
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
      fixMsg = T("✔ 已更新曲目清單"); setP(P); init(); }
    else if (b.dataset.a === "x") exportData();
    else if (b.dataset.a === "u") undo();
    else if (b.dataset.a === "c" && confirm(T("清除這個瀏覽器裡的補充資料？（可用「復原上一步」救回）"))) { setP({}); init(); } };
  $("fix").onchange = e => {
    const i = e.target;
    if (i.id === "rsf") { const f = i.files[0]; if (!f) return; f.text().then(t => { try { const o = JSON.parse(t); setP(o.patch || o); if (o.anchor) localStorage.setItem("ztmy_anchor", o.anchor); fixMsg = T("✔ 已還原備份"); init(); } catch (err) { alert(T("備份檔格式不對")); } }); return; }
    if (i.id === "only") return renderFix(); if (i.id === "ov") { fixSel = { v: i.value, k: "-1" }; fixMsg = ""; return renderFix(); } if (i.id === "otk") { fixSel.k = i.value; return; } if (!i.dataset.v) return;
    const P = getP(), sec = i.value.trim() ? parseHMS(i.value) : null;
    if (i.dataset.v === "loop") { if (sec) P.loop = sec; else delete P.loop; }
    else if (i.dataset.k != null) { P.t = P.t || {}; const key = i.dataset.v + "." + i.dataset.k; if (sec != null) P.t[key] = sec; else delete P.t[key]; }
    else {   // Duration: may be left blank (= unknown, derived from the records)
      P.d = P.d || {};
      if (i.value.trim() && sec == null) { alert(T("時間格式：分:秒 或 時:分:秒（也可以留白）")); return renderFix(); }
      if (sec) P.d[i.dataset.v] = sec;
      else { const vv = D.videos.find(x => String(x.id) === i.dataset.v); if (vv && !vv.est) P.d[i.dataset.v] = -1; else delete P.d[i.dataset.v]; }
    }
    setP(P); init(); };
  init(); tick(); setInterval(tick, 1000);
  doSync(); setInterval(doSync, 30 * 60 * 1000);
}
main().catch(e => $("banner").innerHTML = `<div class="banner">${T("讀取 data.json 失敗：{m}。請用本機伺服器開啟（python3 -m http.server），不要直接雙擊 index.html。", { m: esc(e.message) })}</div>`);
