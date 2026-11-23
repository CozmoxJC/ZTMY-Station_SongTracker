// Discord slash commands that answer from the radio schedule: /now, /next, /list.
// Replies follow the user's Discord language, and times use Discord timestamps (<t:unix:...>), which Discord shows
// in each reader's own time zone, so no time-zone setting is needed.
import { loadRadio, locate, nextAt, songIndex, findSongs, isOnly } from "./radio.js";

const SITE = "https://cozmoxjc.github.io/ZTMY-Station_SongTracker/";
const PAGE_SIZE = 12;

const S = {
  "zh-TW": {
    now: "📻 **現在播放**", next: "接著播", inSong: "目前這首", only: "電台限定", tracks: "{n} 首",
    delay: "時間是依網站資料推算的；直播有延遲，可能差幾秒到幾十秒。", site: "網站",
    nextHead: "🔎 **{s}** 接下來的播出時間", playing: "▶ 現在正在播", notFound: "找不到「{q}」。可以從輸入時跳出的選單挑選歌名。",
    listHead: "📜 **電台曲目**（第 {p}/{n} 頁，從現在播的這支開始）", listMore: "下一頁：`/list page:{p}`", nowTag: "▶ 播放中",
    owner: "老闆", noOwner: "還沒有記錄到老闆的發言。（從 Worker 開始運作後才會記錄，最多保存 30 天）", unknown: "不認得這個指令。",
    error: "暫時讀不到電台資料，請稍後再試。", help: "📻 **ZTMY Radio Bot 指令**\n`/now`　現在播什麼、下一首是什麼\n`/next 歌名`　某首歌接下來的播出時間（輸入時可挑選歌名，`count` 指定次數）\n`/list`　電台曲目清單，從現在播的這支開始（`page` 換頁）\n`/recent`　老闆最近在聊天室的發言（`lang` 選翻譯語言）\n`/help`　這份說明\n-# 時間會自動顯示成你的時區；Bot 顯示離線是正常的。非官方、粉絲自製。", approx: "這首在影片中的起點未知，顯示的是影片開始時間", unknownTrack: "（未知）",
  },
  "zh-CN": {
    now: "📻 **现在播放**", next: "接着播", inSong: "当前这首", only: "电台限定", tracks: "{n} 首",
    delay: "时间是根据网站数据推算的；直播有延迟，可能差几秒到几十秒。", site: "网站",
    nextHead: "🔎 **{s}** 接下来的播出时间", playing: "▶ 正在播放", notFound: "找不到“{q}”。可以从输入时弹出的菜单选择歌名。",
    listHead: "📜 **电台曲目**（第 {p}/{n} 页，从正在播的这个开始）", listMore: "下一页：`/list page:{p}`", nowTag: "▶ 播放中",
    owner: "老板", noOwner: "还没有记录到老板的发言。（从 Worker 开始运行后才会记录，最多保存 30 天）", unknown: "不认识这个指令。",
    error: "暂时读不到电台数据，请稍后再试。", help: "📻 **ZTMY Radio Bot 指令**\n`/now`　现在播什么、下一首是什么\n`/next 歌名`　某首歌接下来的播出时间（输入时可选择歌名，`count` 指定次数）\n`/list`　电台曲目列表，从正在播的这个开始（`page` 换页）\n`/recent`　老板最近在聊天室的发言（`lang` 选翻译语言）\n`/help`　这份说明\n-# 时间会自动显示成你的时区；Bot 显示离线是正常的。非官方、粉丝自制。", approx: "这首在视频中的起点未知，显示的是视频开始时间", unknownTrack: "（未知）",
  },
  en: {
    now: "📻 **Now playing**", next: "Up next", inSong: "Current song", only: "Radio only", tracks: "{n} songs",
    delay: "Times are calculated from the site's data; the live stream is delayed by a few to tens of seconds.", site: "Website",
    nextHead: "🔎 Upcoming plays of **{s}**", playing: "▶ Playing now", notFound: "No song matches “{q}”. Pick a name from the list that appears while you type.",
    listHead: "📜 **Radio tracks** (page {p}/{n}, starting from the current video)", listMore: "Next page: `/list page:{p}`", nowTag: "▶ Playing",
    owner: "Channel owner", noOwner: "No messages from the channel owner recorded yet. (Recording started when the Worker went live; messages are kept for 30 days.)", unknown: "Unknown command.",
    error: "Could not read the radio data. Please try again later.", help: "📻 **ZTMY Radio Bot commands**\n`/now`　what is playing now and what comes next\n`/next song`　when a song plays next (pick the name while typing; `count` sets how many)\n`/list`　the track list, starting from the current video (`page` to turn pages)\n`/recent`　the channel owner's latest chat messages (`lang` picks the translation)\n`/help`　this message\n-# Times appear in your own time zone. The bot showing as offline is normal. Unofficial, fan-made.", approx: "start of this song in the video is unknown; showing when the video starts", unknownTrack: "(unknown)",
  },
  ja: {
    now: "📻 **再生中**", next: "次", inSong: "いまの曲", only: "ラジオ限定", tracks: "{n} 曲",
    delay: "時刻はサイトのデータからの計算です。ライブ配信の遅延で数秒～数十秒ずれることがあります。", site: "サイト",
    nextHead: "🔎 **{s}** の次の放送時刻", playing: "▶ いま再生中", notFound: "「{q}」は見つかりませんでした。入力中に出る候補から選んでください。",
    listHead: "📜 **ラジオの曲目**（{p}/{n} ページ、いまの動画から）", listMore: "次のページ：`/list page:{p}`", nowTag: "▶ 再生中",
    owner: "チャンネル主", noOwner: "チャンネル主の発言はまだ記録されていません。（Worker の稼働開始から記録、保存は最大 30 日）", unknown: "不明なコマンドです。",
    error: "ラジオのデータを読み込めませんでした。しばらくしてからお試しください。", help: "📻 **ZTMY Radio Bot コマンド**\n`/now`　いま流れている曲と次の曲\n`/next 曲名`　曲が次に流れる時刻（入力中に曲名を選択、`count` で回数）\n`/list`　いまの動画から始まる曲目（`page` でページ切替）\n`/recent`　チャンネル主の最近のチャット発言（`lang` で翻訳言語）\n`/help`　この説明\n-# 時刻はあなたのタイムゾーンで表示されます。Bot がオフライン表示なのは正常です。非公式のファンメイドです。", approx: "動画内でこの曲が始まる位置は不明のため、動画の開始時刻です", unknownTrack: "（不明）",
  },
  ko: {
    now: "📻 **지금 재생 중**", next: "다음", inSong: "지금 곡", only: "라디오 한정", tracks: "{n}곡",
    delay: "시간은 사이트 데이터로 계산한 값이며, 라이브 지연으로 몇 초에서 수십 초 차이 날 수 있습니다.", site: "웹사이트",
    nextHead: "🔎 **{s}** 다음 방송 시간", playing: "▶ 지금 재생 중", notFound: "\"{q}\"와(과) 일치하는 곡이 없습니다. 입력할 때 나오는 목록에서 골라 주세요.",
    listHead: "📜 **라디오 곡 목록** ({p}/{n} 페이지, 지금 영상부터)", listMore: "다음 페이지: `/list page:{p}`", nowTag: "▶ 재생 중",
    owner: "채널 주인", noOwner: "아직 기록된 채널 주인의 발언이 없습니다. (Worker 가동 후부터 기록하며 최대 30일 보관)", unknown: "알 수 없는 명령어입니다.",
    error: "라디오 데이터를 읽지 못했습니다. 잠시 후 다시 시도해 주세요.", help: "📻 **ZTMY Radio Bot 명령어**\n`/now`　지금 나오는 곡과 다음 곡\n`/next 곡이름`　곡이 다음에 나오는 시간 (입력 중 곡 이름 선택, `count`로 횟수)\n`/list`　지금 영상부터 시작하는 곡 목록 (`page`로 페이지 이동)\n`/recent`　채널 주인의 최근 채팅 발언 (`lang`으로 번역 언어)\n`/help`　이 안내\n-# 시간은 내 시간대로 표시됩니다. Bot이 오프라인으로 보이는 것은 정상입니다. 비공식 팬 제작.", approx: "영상 안에서 이 곡의 시작 위치를 몰라 영상 시작 시간을 표시합니다", unknownTrack: "(알 수 없음)",
  },
};

// Discord sends the user's language as i.locale (e.g. "zh-TW", "en-US", "ja"); anything else gets English.
export function langOf(i) {
  const l = (i && (i.locale || i.guild_locale)) || "";
  if (l === "zh-TW" || l === "zh-CN" || l === "ja" || l === "ko") return l;
  return l.startsWith("zh") ? "zh-TW" : "en";
}
export const t = (lang, key, vars = {}) => (S[lang][key] || S.en[key]).replace(/\{(\w+)\}/g, (_, k) => vars[k]);

const ts = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;   // Discord shows this in the reader's time zone
const mmss = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const vName = (v, L) => `#${v.id} ${cut(v.title, 70)}${isOnly(v) ? ` 〔${t(L, "only")}〕` : ""}`;
const trName = (tr, L) => (tr && tr.name) || t(L, "unknownTrack");

// ---- /now -------------------------------------------------------------------------------------------
export async function cmdNow(env, L) {
  const R = await loadRadio(env), now = Date.now(), c = locate(R, now), v = c.v, D = R.D;
  const lines = [t(L, "now"), `**${vName(v, L)}**${v.group ? `\n${v.group}` : ""}`];
  if (v.tracks.length > 1 && c.track) lines.push(`🎵 ${t(L, "inSong")}：${trName(c.track, L)}`);
  else if (c.track && c.track.name && c.track.name !== v.title) lines.push(`🎵 ${trName(c.track, L)}`);
  lines.push(`⏱ ${mmss(c.within)} / ${mmss(v.duration)}`);
  // Next: the next song with a known start inside this video, otherwise the next video.
  const ni = c.k >= 0 ? v.tracks.findIndex((x, j) => j > c.k && x.start != null) : -1;
  if (ni >= 0) {
    const at = now + (v.tracks[ni].start - c.within) * 1000;
    lines.push(`⏭ ${t(L, "next")}：${trName(v.tracks[ni], L)}　${ts(at, "t")}（${ts(at, "R")}）`);
  } else {
    const nv = D.videos[(c.i + 1) % D.videos.length], at = now + (v.duration - c.within) * 1000;
    lines.push(`⏭ ${t(L, "next")}：${vName(nv, L)}　${ts(at, "t")}（${ts(at, "R")}）`);
  }
  lines.push(`-# ${t(L, "delay")} [${t(L, "site")}](<${SITE}>)`);
  return lines.join("\n");
}

// ---- /next song count ------------------------------------------------------------------------------
export async function cmdNext(env, L, query, count = 3) {
  const R = await loadRadio(env), now = Date.now(), name = findSongs(R, query)[0];
  if (!name) return t(L, "notFound", { q: cut(query, 50) });
  const occ = songIndex(R).get(name), c = locate(R, now), Lms = R.TOTAL * 1000, list = [];
  for (const o of occ) {
    const off = o.v.off + (o.t.start ?? 0);
    if (c.v === o.v && c.k === o.k) list.push({ o, at: now - (c.within - (o.t.start ?? 0)) * 1000, now: true });   // playing right now
    const first = nextAt(R, now, off);
    for (let j = 0; j < count; j++) list.push({ o, at: first + j * Lms });
  }
  list.sort((a, b) => a.at - b.at);
  const rows = list.filter(x => x.now).concat(list.filter(x => !x.now).slice(0, count));
  const out = [t(L, "nextHead", { s: name })];
  for (const x of rows) {
    const when = x.now ? `${t(L, "playing")}（${ts(x.at, "t")}～）` : `${ts(x.at, "f")}（${ts(x.at, "R")}）`;
    const ver = x.o.v.tracks.length > 1 ? `#${x.o.v.id} ${cut(x.o.v.title, 50)}` : vName(x.o.v, L);
    const approx = x.o.v.tracks.length > 1 && x.o.t.start == null ? `\n　-# ⚠ ${t(L, "approx")}` : "";   // song start unknown: the time is the video's start
    out.push(`• ${when}\n　${ver}${x.o.v.tracks.length > 1 && isOnly(x.o.v) ? ` 〔${t(L, "only")}〕` : ""}${approx}`);
  }
  out.push(`-# ${t(L, "delay")}`);
  return out.join("\n");
}

// Choices shown while typing the song name (Discord allows 25, each at most 100 characters).
export async function autocompleteSongs(env, query) {
  const R = await loadRadio(env);
  return findSongs(R, query).slice(0, 25).map(s => ({ name: cut(s, 100), value: cut(s, 100) }));
}

// ---- /list page -------------------------------------------------------------------------------------
export async function cmdList(env, L, page = 1) {
  const R = await loadRadio(env), now = Date.now(), D = R.D, c = locate(R, now), n = Math.ceil(D.videos.length / PAGE_SIZE);
  const p = Math.min(Math.max(1, page | 0), n), out = [t(L, "listHead", { p, n })];
  for (let j = (p - 1) * PAGE_SIZE; j < Math.min(p * PAGE_SIZE, D.videos.length); j++) {
    const v = D.videos[(c.i + j) % D.videos.length];
    const when = j === 0 ? t(L, "nowTag") : ts(nextAt(R, now, v.off), "t");
    out.push(`\`${String(j + 1).padStart(2)}\` ${when}　${vName(v, L)}${v.tracks.length > 1 ? `（${t(L, "tracks", { n: v.tracks.length })}）` : ""}`);
  }
  if (p < n) out.push(`-# ${t(L, "listMore", { p: p + 1 })}`);
  return out.join("\n").slice(0, 2000);
}
