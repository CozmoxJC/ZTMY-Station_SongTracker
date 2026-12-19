// Discord slash commands that answer from the radio schedule: /now, /next, /list.
// Replies follow the user's Discord language, and times use Discord timestamps (<t:unix:...>), which Discord shows
// in each reader's own time zone, so no time-zone setting is needed.
import { loadRadio, locate, nextAt, playingOccurrence, songIndex, findSongs, isOnly, isSong, isCont, isRest, segLabel, partLabel } from "./radio.js";

const SITE = "https://ztmy-station.pages.dev/";
const PAGE_SIZE = 12;

const S = {
  "zh-TW": {
    ownerOnly: "這個指令只有 Bot 的擁有者能用。", whBadUrl: "這不是有效的 Discord Webhook 網址（或已經被刪除）。網址應該像 `https://discord.com/api/webhooks/數字/一串英數字`。", whAdded: "✅ 已加入 Webhook `{id}`（{name}），翻譯語言：{lang}。那個頻道已收到一則確認訊息。", whList: "📋 目前的 Webhook：", whNone: "目前沒有任何 Webhook。", whRemoved: "已移除這個 Webhook。", whNotFound: "找不到這個 ID 的 Webhook，可以先用 `/webhook list` 查。", noMatch: "最近 30 天沒有包含「{q}」的發言。",
    guildOnly: "這個指令只能在伺服器的頻道裡使用。", needManage: "需要「管理頻道」權限才能設定通知。", subHello: "📢 這個頻道已訂閱 **ACAね in chat**：ACAね 在 ZTMY TV 聊天室發言時，會貼到這裡（附翻譯）。取消請用 `/unsubscribe`。", subNoAccess: "Bot 沒辦法在這個頻道發言。請確認 Bot 已加入這個伺服器，並在這個頻道有「檢視頻道」和「傳送訊息」權限，再試一次。", subFail: "Discord 暫時沒有回應，請稍後再試。", subDone: "✅ 已訂閱。ACAね 的發言會貼到這個頻道，翻譯語言：{lang}。", unsubDone: "已取消這個頻道的訂閱。", unsubNone: "這個頻道沒有訂閱。",
    now: "📻 **現在播放**", next: "接著播", inSong: "目前這首", only: "電台限定", tracks: "{n} 首",
    delay: "時間是依網站資料推算的；直播有延遲，可能差幾秒到幾十秒。", site: "網站",
    nextHead: "🔎 **{s}** 接下來的播出時間", playing: "▶ 現在正在播", notFound: "找不到「{q}」。可以從輸入時跳出的選單挑選歌名。",
    listHead: "📜 **電台曲目**（第 {p}/{n} 頁，從現在播的這支開始）", listMore: "下一頁：`/list page:{p}`", nowTag: "▶ 播放中",
    owner: "ACAね", noOwner: "還沒有記錄到 ACAね 的發言。（從 Worker 開始運作後才會記錄，最多保存 30 天）", unknown: "不認得這個指令。",
    error: "暫時讀不到電台資料，請稍後再試。", help: "📻 **ZTMY TV Tracker 指令**\n`/now`　現在播什麼、下一首是什麼\n`/next 歌名`　某首歌接下來的播出時間（輸入時可挑選歌名，`count` 指定次數）\n`/list`　電台曲目清單，從現在播的這支開始（`page` 換頁）\n`/recent`　ACAね 最近在聊天室的發言（`keyword` 用關鍵字搜尋，`lang` 選翻譯語言）\n`/subscribe`　（管理員）把 ACAね 的發言貼到這個頻道（`lang` 選翻譯語言）\n`/unsubscribe`　（管理員）取消這個頻道的訂閱\n`/help`　這份說明\n-# 時間會自動顯示成你的時區；Bot 顯示離線是正常的。非官方、粉絲自製。", approx: "這首在影片中的起點未知，顯示的是影片開始時間", unknownTrack: "（未知）", remAdded: "⏰ 已設定提醒 `#{id}`：**{s}** {when}開播，會在開播前 {m} 分鐘私訊你。{rep}", remRepeat: "（每次播都會提醒）", remOnce: "（提醒一次後自動刪除）", remList: "⏰ 你的提醒：", remNone: "你目前沒有設定提醒。用 `/remind add` 加一個。", remRemoved: "已取消提醒 `#{id}`。", remNotFound: "找不到你的提醒 `#{id}`。用 `/remind list` 查看編號。", remLimit: "每人最多 {n} 個提醒，請先用 `/remind remove` 取消一些。", remMsg: "⏰ **{s}** {m} 分鐘後開播：{at}（{rel}）\n{ver}", remRow: "• `#{id}` **{s}**　下次 {when}{rep}", remRowRep: "　🔁", remDm: "無法私訊你：請在這個伺服器的隱私設定裡允許「來自伺服器成員的私人訊息」，再設定一次。", acM: "{m} 分鐘後", acHM: "{h} 小時 {m} 分後", remHelp: "\n`/remind add 歌名`　那首歌開播前私訊你（預設 5 分鐘，`minutes` 可改，`repeat` 每次都提醒）",
  },
  "zh-CN": {
    ownerOnly: "这个指令只有 Bot 的拥有者能用。", whBadUrl: "这不是有效的 Discord Webhook 网址（或已经被删除）。网址应该像 `https://discord.com/api/webhooks/数字/一串字母数字`。", whAdded: "✅ 已添加 Webhook `{id}`（{name}），翻译语言：{lang}。那个频道已收到一条确认消息。", whList: "📋 当前的 Webhook：", whNone: "当前没有任何 Webhook。", whRemoved: "已移除这个 Webhook。", whNotFound: "找不到这个 ID 的 Webhook，可以先用 `/webhook list` 查看。", noMatch: "最近 30 天没有包含“{q}”的发言。",
    guildOnly: "这个指令只能在服务器的频道里使用。", needManage: "需要“管理频道”权限才能设置通知。", subHello: "📢 这个频道已订阅 **ACAね in chat**：ACAね 在 ZTMY TV 聊天室发言时，会发到这里（附翻译）。取消请用 `/unsubscribe`。", subNoAccess: "Bot 无法在这个频道发言。请确认 Bot 已加入这个服务器，并在这个频道有“查看频道”和“发送消息”权限，再试一次。", subFail: "Discord 暂时没有响应，请稍后再试。", subDone: "✅ 已订阅。ACAね 的发言会发到这个频道，翻译语言：{lang}。", unsubDone: "已取消这个频道的订阅。", unsubNone: "这个频道没有订阅。",
    now: "📻 **现在播放**", next: "接着播", inSong: "当前这首", only: "电台限定", tracks: "{n} 首",
    delay: "时间是根据网站数据推算的；直播有延迟，可能差几秒到几十秒。", site: "网站",
    nextHead: "🔎 **{s}** 接下来的播出时间", playing: "▶ 正在播放", notFound: "找不到“{q}”。可以从输入时弹出的菜单选择歌名。",
    listHead: "📜 **电台曲目**（第 {p}/{n} 页，从正在播的这个开始）", listMore: "下一页：`/list page:{p}`", nowTag: "▶ 播放中",
    owner: "ACAね", noOwner: "还没有记录到 ACAね 的发言。（从 Worker 开始运行后才会记录，最多保存 30 天）", unknown: "不认识这个指令。",
    error: "暂时读不到电台数据，请稍后再试。", help: "📻 **ZTMY TV Tracker 指令**\n`/now`　现在播什么、下一首是什么\n`/next 歌名`　某首歌接下来的播出时间（输入时可选择歌名，`count` 指定次数）\n`/list`　电台曲目列表，从正在播的这个开始（`page` 换页）\n`/recent`　ACAね 最近在聊天室的发言（`keyword` 按关键字搜索，`lang` 选翻译语言）\n`/subscribe`　（管理员）把 ACAね 的发言发到这个频道（`lang` 选翻译语言）\n`/unsubscribe`　（管理员）取消这个频道的订阅\n`/help`　这份说明\n-# 时间会自动显示成你的时区；Bot 显示离线是正常的。非官方、粉丝自制。", approx: "这首在视频中的起点未知，显示的是视频开始时间", unknownTrack: "（未知）", remAdded: "⏰ 已设置提醒 `#{id}`：**{s}** {when}开播，会在开播前 {m} 分钟私信你。{rep}", remRepeat: "（每次播放都会提醒）", remOnce: "（提醒一次后自动删除）", remList: "⏰ 你的提醒：", remNone: "你目前没有设置提醒。用 `/remind add` 添加一个。", remRemoved: "已取消提醒 `#{id}`。", remNotFound: "找不到你的提醒 `#{id}`。用 `/remind list` 查看编号。", remLimit: "每人最多 {n} 个提醒，请先用 `/remind remove` 取消一些。", remMsg: "⏰ **{s}** {m} 分钟后开播：{at}（{rel}）\n{ver}", remRow: "• `#{id}` **{s}**　下次 {when}{rep}", remRowRep: "　🔁", remDm: "无法私信你：请在这个服务器的隐私设置里允许“来自服务器成员的私信”，再设置一次。", acM: "{m} 分钟后", acHM: "{h} 小时 {m} 分后", remHelp: "\n`/remind add 歌名`　那首歌开播前私信你（默认 5 分钟，`minutes` 可改，`repeat` 每次都提醒）",
  },
  en: {
    ownerOnly: "Only the bot's owner can use this command.", whBadUrl: "That isn't a valid Discord webhook URL, or the webhook has been deleted. It should look like `https://discord.com/api/webhooks/<number>/<token>`.", whAdded: "✅ Webhook `{id}` ({name}) added, translated into {lang}. A confirmation has been posted in that channel.", whList: "📋 Current webhooks:", whNone: "There are no webhooks yet.", whRemoved: "Webhook removed.", whNotFound: "No webhook has that ID. Use `/webhook list` to see them.", noMatch: "No messages in the last 30 days contain “{q}”.",
    guildOnly: "This command only works in a server channel.", needManage: "You need the Manage Channels permission to set up notifications.", subHello: "📢 This channel is now subscribed to **ACAね in chat**: whenever ACAね posts in the ZTMY TV live chat, the message will appear here with a translation. Use `/unsubscribe` to stop.", subNoAccess: "The bot can't post in this channel. Make sure the bot has been added to this server and has the View Channel and Send Messages permissions here, then try again.", subFail: "Discord isn't responding right now. Please try again in a moment.", subDone: "✅ Subscribed. ACAね's messages will be posted in this channel, translated into {lang}.", unsubDone: "This channel is no longer subscribed.", unsubNone: "This channel isn't subscribed.",
    now: "📻 **Now playing**", next: "Up next", inSong: "Current song", only: "Radio only", tracks: "{n} songs",
    delay: "Times are calculated from the site's data; the live stream is delayed by a few to tens of seconds.", site: "Website",
    nextHead: "🔎 Upcoming plays of **{s}**", playing: "▶ Playing now", notFound: "No song matches “{q}”. Pick a name from the list that appears while you type.",
    listHead: "📜 **Radio tracks** (page {p}/{n}, starting from the current video)", listMore: "Next page: `/list page:{p}`", nowTag: "▶ Playing",
    owner: "ACAね", noOwner: "No messages from ACAね recorded yet. (Recording started when the Worker went live; messages are kept for 30 days.)", unknown: "Unknown command.",
    error: "Could not read the radio data. Please try again later.", help: "📻 **ZTMY TV Tracker commands**\n`/now`　what is playing now and what comes next\n`/next song`　when a song plays next (pick the name while typing; `count` sets how many)\n`/list`　the track list, starting from the current video (`page` to turn pages)\n`/recent`　ACAね's latest chat messages (`keyword` to search, `lang` picks the translation)\n`/subscribe`　(admins) post ACAね's messages in this channel (`lang` picks the translation)\n`/unsubscribe`　(admins) stop posting them here\n`/help`　this message\n-# Times appear in your own time zone. The bot showing as offline is normal. Unofficial, fan-made.", approx: "start of this song in the video is unknown; showing when the video starts", unknownTrack: "(unknown)", remAdded: "⏰ Reminder `#{id}` set: **{s}** plays {when}; you'll get a DM {m} minutes before. {rep}", remRepeat: "(every time it plays)", remOnce: "(once, then it is deleted)", remList: "⏰ Your reminders:", remNone: "You have no reminders. Add one with `/remind add`.", remRemoved: "Reminder `#{id}` removed.", remNotFound: "No reminder `#{id}` of yours. See the numbers with `/remind list`.", remLimit: "You can have at most {n} reminders. Remove some with `/remind remove` first.", remMsg: "⏰ **{s}** starts in {m} minutes: {at} ({rel})\n{ver}", remRow: "• `#{id}` **{s}**　next {when}{rep}", remRowRep: "　🔁", remDm: "I can't send you DMs. Allow direct messages from server members in this server's privacy settings, then set the reminder again.", acM: "in {m} min", acHM: "in {h} h {m} min", remHelp: "\n`/remind add song`　a DM before the song plays (5 minutes by default, `minutes` to change, `repeat` for every time)",
  },
  ja: {
    ownerOnly: "このコマンドは Bot のオーナーしか使えません。", whBadUrl: "有効な Discord の Webhook URL ではないか、Webhook が削除されています。`https://discord.com/api/webhooks/数字/英数字` の形式です。", whAdded: "✅ Webhook `{id}`（{name}）を追加しました（翻訳：{lang}）。そのチャンネルに確認メッセージを送りました。", whList: "📋 現在の Webhook：", whNone: "Webhook はまだありません。", whRemoved: "Webhook を削除しました。", whNotFound: "その ID の Webhook はありません。`/webhook list` で確認できます。", noMatch: "最近 30 日間に「{q}」を含む発言はありません。",
    guildOnly: "このコマンドはサーバーのチャンネルでのみ使えます。", needManage: "通知の設定には「チャンネルの管理」権限が必要です。", subHello: "📢 このチャンネルで **ACAね in chat** の購読を始めました。ACAね が ZTMY TV のチャットで発言すると、翻訳付きでここに投稿されます。やめるときは `/unsubscribe` を使ってください。", subNoAccess: "Bot がこのチャンネルに投稿できません。Bot がこのサーバーに追加されていて、このチャンネルで「チャンネルを見る」と「メッセージを送信」の権限があるか確認してから、もう一度お試しください。", subFail: "Discord から応答がありません。しばらくしてからお試しください。", subDone: "✅ 購読しました。ACAね の発言がこのチャンネルに投稿されます（翻訳：{lang}）。", unsubDone: "このチャンネルの購読を解除しました。", unsubNone: "このチャンネルは購読していません。",
    now: "📻 **再生中**", next: "次", inSong: "いまの曲", only: "ラジオ限定", tracks: "{n} 曲",
    delay: "時刻はサイトのデータからの計算です。ライブ配信の遅延で数秒～数十秒ずれることがあります。", site: "サイト",
    nextHead: "🔎 **{s}** の次の放送時刻", playing: "▶ いま再生中", notFound: "「{q}」は見つかりませんでした。入力中に出る候補から選んでください。",
    listHead: "📜 **ラジオの曲目**（{p}/{n} ページ、いまの動画から）", listMore: "次のページ：`/list page:{p}`", nowTag: "▶ 再生中",
    owner: "ACAね", noOwner: "ACAね の発言はまだ記録されていません。（Worker の稼働開始から記録、保存は最大 30 日）", unknown: "不明なコマンドです。",
    error: "ラジオのデータを読み込めませんでした。しばらくしてからお試しください。", help: "📻 **ZTMY TV Tracker コマンド**\n`/now`　いま流れている曲と次の曲\n`/next 曲名`　曲が次に流れる時刻（入力中に曲名を選択、`count` で回数）\n`/list`　いまの動画から始まる曲目（`page` でページ切替）\n`/recent`　ACAね の最近のチャット発言（`keyword` で検索、`lang` で翻訳言語）\n`/subscribe`　（管理者）ACAね の発言をこのチャンネルに投稿（`lang` で翻訳言語）\n`/unsubscribe`　（管理者）このチャンネルの購読を解除\n`/help`　この説明\n-# 時刻はあなたのタイムゾーンで表示されます。Bot がオフライン表示なのは正常です。非公式のファンメイドです。", approx: "動画内でこの曲が始まる位置は不明のため、動画の開始時刻です", unknownTrack: "（不明）", remAdded: "⏰ リマインダー `#{id}` を設定しました：**{s}** は {when} に始まります。{m} 分前に DM でお知らせします。{rep}", remRepeat: "（流れるたびに通知）", remOnce: "（1 回通知したら削除）", remList: "⏰ あなたのリマインダー：", remNone: "リマインダーはありません。`/remind add` で追加できます。", remRemoved: "リマインダー `#{id}` を削除しました。", remNotFound: "あなたのリマインダー `#{id}` は見つかりません。番号は `/remind list` で確認できます。", remLimit: "リマインダーは 1 人 {n} 件までです。先に `/remind remove` で削除してください。", remMsg: "⏰ **{s}** があと {m} 分で始まります：{at}（{rel}）\n{ver}", remRow: "• `#{id}` **{s}**　次回 {when}{rep}", remRowRep: "　🔁", remDm: "DM を送れません。このサーバーのプライバシー設定で「サーバーメンバーからのダイレクトメッセージ」を許可してから、もう一度設定してください。", acM: "{m} 分後", acHM: "{h} 時間 {m} 分後", remHelp: "\n`/remind add 曲名`　曲が始まる前に DM（既定 5 分前、`minutes` で変更、`repeat` で毎回）",
  },
  ko: {
    ownerOnly: "이 명령어는 Bot 소유자만 사용할 수 있습니다.", whBadUrl: "올바른 Discord 웹후크 URL이 아니거나 웹후크가 삭제되었습니다. `https://discord.com/api/webhooks/숫자/토큰` 형식이어야 합니다.", whAdded: "✅ 웹후크 `{id}`({name})를 추가했습니다 (번역: {lang}). 그 채널에 확인 메시지를 보냈습니다.", whList: "📋 현재 웹후크:", whNone: "아직 웹후크가 없습니다.", whRemoved: "웹후크를 삭제했습니다.", whNotFound: "그 ID의 웹후크가 없습니다. `/webhook list`로 확인하세요.", noMatch: "최근 30일 동안 \"{q}\"이(가) 들어간 발언이 없습니다.",
    guildOnly: "이 명령어는 서버 채널에서만 사용할 수 있습니다.", needManage: "알림을 설정하려면 '채널 관리' 권한이 필요합니다.", subHello: "📢 이 채널에서 **ACAね in chat** 구독을 시작했습니다. ACAね가 ZTMY TV 채팅에 글을 남기면 번역과 함께 여기에 올라옵니다. 그만 받으려면 `/unsubscribe`를 사용하세요.", subNoAccess: "Bot이 이 채널에 글을 올릴 수 없습니다. Bot이 이 서버에 추가되어 있고 이 채널에서 '채널 보기'와 '메시지 보내기' 권한이 있는지 확인한 뒤 다시 시도해 주세요.", subFail: "Discord가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.", subDone: "✅ 구독했습니다. ACAね의 발언이 이 채널에 올라옵니다 (번역: {lang}).", unsubDone: "이 채널의 구독을 해제했습니다.", unsubNone: "이 채널은 구독 중이 아닙니다.",
    now: "📻 **지금 재생 중**", next: "다음", inSong: "지금 곡", only: "라디오 한정", tracks: "{n}곡",
    delay: "시간은 사이트 데이터로 계산한 값이며, 라이브 지연으로 몇 초에서 수십 초 차이 날 수 있습니다.", site: "웹사이트",
    nextHead: "🔎 **{s}** 다음 방송 시간", playing: "▶ 지금 재생 중", notFound: "\"{q}\"와(과) 일치하는 곡이 없습니다. 입력할 때 나오는 목록에서 골라 주세요.",
    listHead: "📜 **라디오 곡 목록** ({p}/{n} 페이지, 지금 영상부터)", listMore: "다음 페이지: `/list page:{p}`", nowTag: "▶ 재생 중",
    owner: "ACAね", noOwner: "아직 기록된 ACAね의 발언이 없습니다. (Worker 가동 후부터 기록하며 최대 30일 보관)", unknown: "알 수 없는 명령어입니다.",
    error: "라디오 데이터를 읽지 못했습니다. 잠시 후 다시 시도해 주세요.", help: "📻 **ZTMY TV Tracker 명령어**\n`/now`　지금 나오는 곡과 다음 곡\n`/next 곡이름`　곡이 다음에 나오는 시간 (입력 중 곡 이름 선택, `count`로 횟수)\n`/list`　지금 영상부터 시작하는 곡 목록 (`page`로 페이지 이동)\n`/recent`　ACAね의 최근 채팅 발언 (`keyword`로 검색, `lang`으로 번역 언어)\n`/subscribe`　(관리자) ACAね의 발언을 이 채널에 올리기 (`lang`으로 번역 언어)\n`/unsubscribe`　(관리자) 이 채널의 구독 해제\n`/help`　이 안내\n-# 시간은 내 시간대로 표시됩니다. Bot이 오프라인으로 보이는 것은 정상입니다. 비공식 팬 제작.", approx: "영상 안에서 이 곡의 시작 위치를 몰라 영상 시작 시간을 표시합니다", unknownTrack: "(알 수 없음)", remAdded: "⏰ 알림 `#{id}` 설정 완료: **{s}** {when}에 시작하며, {m}분 전에 DM으로 알려 드립니다. {rep}", remRepeat: "(나올 때마다 알림)", remOnce: "(한 번 알린 뒤 삭제)", remList: "⏰ 내 알림:", remNone: "설정된 알림이 없습니다. `/remind add`로 추가하세요.", remRemoved: "알림 `#{id}`를 삭제했습니다.", remNotFound: "내 알림 `#{id}`를 찾을 수 없습니다. 번호는 `/remind list`에서 확인하세요.", remLimit: "알림은 1인당 최대 {n}개입니다. 먼저 `/remind remove`로 삭제해 주세요.", remMsg: "⏰ **{s}** {m}분 후 시작: {at} ({rel})\n{ver}", remRow: "• `#{id}` **{s}**　다음 {when}{rep}", remRowRep: "　🔁", remDm: "DM을 보낼 수 없습니다. 이 서버의 개인정보 설정에서 '서버 멤버의 다이렉트 메시지'를 허용한 뒤 다시 설정해 주세요.", acM: "{m}분 후", acHM: "{h}시간 {m}분 후", remHelp: "\n`/remind add 곡이름`　곡 시작 전에 DM (기본 5분 전, `minutes`로 변경, `repeat`로 매번)",
  },
};

// (v73) The public bot: server approval for /subscribe, /follow (DMs), the unofficial notice.
const BOT_PAGE = SITE + "bot.html";
const S2 = {
  "zh-TW": {
    paused: "📻 電台的播放清單正在變動，Bot 暫停推算時刻表（避免給出錯的時間）。新清單確認後會恢復；網站上可以看到目前狀況：" + SITE,   // (12-13) the list is changing: no schedule
    unofficial: "粉絲自製的非官方 Bot，與 ZUTOMAYO（ずっと真夜中でいいのに。）官方無關。",
    subAsk: "📨 已送出申請。這個伺服器第一次訂閱，要等 Bot 的維護者同意；同意後這個頻道就會開始收到 ACAね 的發言，也會在這裡通知。",
    subReqHello: "📨 這個伺服器已申請訂閱 **ACAね in chat**（ACAね 在 ZTMY TV 聊天室的發言，附翻譯），等待 Bot 維護者同意。",
    subPending: "這個伺服器的申請還在等待同意，請稍候。",
    subDenied: "這個伺服器的訂閱沒有通過，或已被撤銷，無法使用 `/subscribe`。有疑問請看 " + BOT_PAGE,
    subLimit: "每個伺服器最多訂閱 {n} 個頻道，請先在其他頻道用 `/unsubscribe` 取消。",
    subApproved: "✅ 這個伺服器的訂閱申請已通過。",
    subRejected: "這個伺服器的 **ACAね in chat** 訂閱申請沒有通過。",
    folHello: "📢 你已訂閱 **ACAね in chat**：ACAね 在 ZTMY TV 聊天室發言時，會私訊給你（翻譯：{lang}）。取消請用 `/unfollow`。",
    folDone: "✅ 已訂閱，ACAね 發言時會私訊你，翻譯語言：{lang}。（之前訂閱過的話，這次是改成這個語言）",
    folNoDm: "無法私訊你：請在你和 Bot 共同所在的伺服器的隱私設定裡，允許「來自伺服器成員的私人訊息」，再試一次。",
    unfolDone: "已取消，不會再私訊你 ACAね 的發言。", unfolNone: "你沒有訂閱私訊。",
    folHelp: "\n`/follow`　ACAね 發言時私訊你（`lang` 選翻譯語言；`/unfollow` 取消）",
    helpMore: "-# 伺服器第一次用 `/subscribe` 要等 Bot 維護者同意。說明、邀請連結和隱私說明：" + BOT_PAGE,
  },
  "zh-CN": {
    paused: "📻 电台的播放列表正在变动，Bot 暂停推算时刻表（避免给出错误的时间）。新列表确认后会恢复；网站上可以看到目前状况：" + SITE,   // (12-13) the list is changing: no schedule
    unofficial: "粉丝自制的非官方 Bot，与 ZUTOMAYO（ずっと真夜中でいいのに。）官方无关。",
    subAsk: "📨 已提交申请。这个服务器第一次订阅，需要等 Bot 的维护者同意；同意后这个频道就会开始收到 ACAね 的发言，也会在这里通知。",
    subReqHello: "📨 这个服务器已申请订阅 **ACAね in chat**（ACAね 在 ZTMY TV 聊天室的发言，附翻译），等待 Bot 维护者同意。",
    subPending: "这个服务器的申请还在等待同意，请稍候。",
    subDenied: "这个服务器的订阅没有通过，或已被撤销，无法使用 `/subscribe`。有疑问请看 " + BOT_PAGE,
    subLimit: "每个服务器最多订阅 {n} 个频道，请先在其他频道用 `/unsubscribe` 取消。",
    subApproved: "✅ 这个服务器的订阅申请已通过。",
    subRejected: "这个服务器的 **ACAね in chat** 订阅申请没有通过。",
    folHello: "📢 你已订阅 **ACAね in chat**：ACAね 在 ZTMY TV 聊天室发言时，会私信给你（翻译：{lang}）。取消请用 `/unfollow`。",
    folDone: "✅ 已订阅，ACAね 发言时会私信你，翻译语言：{lang}。（之前订阅过的话，这次是改成这个语言）",
    folNoDm: "无法私信你：请在你和 Bot 共同所在的服务器的隐私设置里，允许“来自服务器成员的私信”，再试一次。",
    unfolDone: "已取消，不会再私信你 ACAね 的发言。", unfolNone: "你没有订阅私信。",
    folHelp: "\n`/follow`　ACAね 发言时私信你（`lang` 选翻译语言；`/unfollow` 取消）",
    helpMore: "-# 服务器第一次用 `/subscribe` 需要等 Bot 维护者同意。说明、邀请链接和隐私说明：" + BOT_PAGE,
  },
  en: {
    paused: "📻 The radio's playlist is changing, so the bot has paused the schedule (rather than give wrong times). It comes back once the new list is confirmed; the site shows the current state: " + SITE,   // (12-13) the list is changing: no schedule
    unofficial: "Unofficial and fan-made; not affiliated with ZUTOMAYO (ずっと真夜中でいいのに。).",
    subAsk: "📨 Request sent. This is the server's first subscription, so the bot's maintainer has to approve it first; once approved, this channel starts getting ACAね's messages and you'll be told here.",
    subReqHello: "📨 This server has asked to subscribe to **ACAね in chat** (ACAね's messages in the ZTMY TV chat, with a translation). Waiting for the bot's maintainer to approve.",
    subPending: "This server's request is still waiting for approval.",
    subDenied: "This server's subscription was not approved or has been revoked, so `/subscribe` can't be used here. See " + BOT_PAGE,
    subLimit: "A server can subscribe at most {n} channels. Use `/unsubscribe` in another channel first.",
    subApproved: "✅ This server's subscription request has been approved.",
    subRejected: "This server's request to subscribe to **ACAね in chat** was not approved.",
    folHello: "📢 You're subscribed to **ACAね in chat**: whenever ACAね posts in the ZTMY TV chat, you'll get a DM (translated into {lang}). Use `/unfollow` to stop.",
    folDone: "✅ Subscribed. You'll get a DM whenever ACAね posts, translated into {lang}. (If you were already subscribed, this changed the language.)",
    folNoDm: "I can't send you DMs. In the privacy settings of a server you share with the bot, allow direct messages from server members, then try again.",
    unfolDone: "Done. You won't get ACAね's messages by DM any more.", unfolNone: "You aren't subscribed by DM.",
    folHelp: "\n`/follow`　a DM whenever ACAね posts (`lang` picks the translation; `/unfollow` to stop)",
    helpMore: "-# A server's first `/subscribe` needs the bot maintainer's approval. Guide, invite link and privacy: " + BOT_PAGE,
  },
  ja: {
    paused: "📻 ラジオの再生リストが変わりつつあるため、Bot は時刻表の推定を止めています（間違った時刻を出さないため）。新しいリストが確認されると再開します。現在の状況はサイトで確認できます：" + SITE,   // (12-13) the list is changing: no schedule
    unofficial: "非公式のファンメイドです。ZUTOMAYO（ずっと真夜中でいいのに。）公式とは関係ありません。",
    subAsk: "📨 申請しました。このサーバーでは初めての購読なので、Bot の管理者の承認が必要です。承認されるとこのチャンネルに ACAね の発言が届き、ここでお知らせします。",
    subReqHello: "📨 このサーバーは **ACAね in chat**（ZTMY TV チャットでの ACAね の発言、翻訳付き）の購読を申請しました。Bot の管理者の承認待ちです。",
    subPending: "このサーバーの申請はまだ承認待ちです。",
    subDenied: "このサーバーの購読は承認されなかったか、取り消されたため `/subscribe` は使えません。詳しくは " + BOT_PAGE,
    subLimit: "1 つのサーバーで購読できるチャンネルは {n} つまでです。先に別のチャンネルで `/unsubscribe` してください。",
    subApproved: "✅ このサーバーの購読申請が承認されました。",
    subRejected: "このサーバーの **ACAね in chat** 購読申請は承認されませんでした。",
    folHello: "📢 **ACAね in chat** を購読しました。ACAね が ZTMY TV のチャットで発言すると DM でお知らせします（翻訳：{lang}）。やめるときは `/unfollow`。",
    folDone: "✅ 購読しました。ACAね が発言すると DM が届きます（翻訳：{lang}）。（すでに購読していた場合は言語を変更しました）",
    folNoDm: "DM を送れません。Bot と共通のサーバーのプライバシー設定で「サーバーメンバーからのダイレクトメッセージ」を許可してから、もう一度お試しください。",
    unfolDone: "解除しました。ACAね の発言の DM は届かなくなります。", unfolNone: "DM での購読はしていません。",
    folHelp: "\n`/follow`　ACAね が発言したら DM（`lang` で翻訳言語、`/unfollow` で解除）",
    helpMore: "-# サーバーで初めて `/subscribe` するときは Bot 管理者の承認が必要です。説明・招待リンク・プライバシー：" + BOT_PAGE,
  },
  ko: {
    paused: "📻 라디오 재생 목록이 바뀌는 중이라 Bot이 시간표 추정을 멈췄습니다(틀린 시간을 알려 주지 않도록). 새 목록이 확인되면 다시 시작합니다. 현재 상황은 사이트에서 볼 수 있습니다: " + SITE,   // (12-13) the list is changing: no schedule
    unofficial: "비공식 팬 제작이며 ZUTOMAYO(ずっと真夜中でいいのに。) 공식과 관계없습니다.",
    subAsk: "📨 신청했습니다. 이 서버의 첫 구독이라 Bot 관리자의 승인이 필요합니다. 승인되면 이 채널에 ACAね의 발언이 올라오고 여기서 알려 드립니다.",
    subReqHello: "📨 이 서버가 **ACAね in chat**(ZTMY TV 채팅의 ACAね 발언, 번역 포함) 구독을 신청했습니다. Bot 관리자의 승인을 기다리는 중입니다.",
    subPending: "이 서버의 신청은 아직 승인을 기다리는 중입니다.",
    subDenied: "이 서버의 구독은 승인되지 않았거나 취소되어 `/subscribe`를 사용할 수 없습니다. 자세한 내용: " + BOT_PAGE,
    subLimit: "서버당 최대 {n}개 채널까지 구독할 수 있습니다. 먼저 다른 채널에서 `/unsubscribe` 해 주세요.",
    subApproved: "✅ 이 서버의 구독 신청이 승인되었습니다.",
    subRejected: "이 서버의 **ACAね in chat** 구독 신청은 승인되지 않았습니다.",
    folHello: "📢 **ACAね in chat**을 구독했습니다. ACAね가 ZTMY TV 채팅에 글을 남기면 DM으로 알려 드립니다(번역: {lang}). 그만 받으려면 `/unfollow`.",
    folDone: "✅ 구독했습니다. ACAね가 발언하면 DM이 옵니다(번역: {lang}). (이미 구독 중이었다면 언어를 바꿨습니다)",
    folNoDm: "DM을 보낼 수 없습니다. Bot과 함께 있는 서버의 개인정보 설정에서 '서버 멤버의 다이렉트 메시지'를 허용한 뒤 다시 시도해 주세요.",
    unfolDone: "취소했습니다. 이제 ACAね의 발언을 DM으로 보내지 않습니다.", unfolNone: "DM 구독 중이 아닙니다.",
    folHelp: "\n`/follow`　ACAね가 발언하면 DM (`lang`으로 번역 언어, `/unfollow`로 취소)",
    helpMore: "-# 서버에서 처음 `/subscribe` 할 때는 Bot 관리자의 승인이 필요합니다. 안내·초대 링크·개인정보: " + BOT_PAGE,
  },
};
for (const l of Object.keys(S2)) {
  Object.assign(S[l], S2[l]);
  // the unofficial notice under the first post in a channel or DM
  S[l].subHello += "\n-# " + S2[l].unofficial;
  S[l].folHello += "\n-# " + S2[l].unofficial;
}

// Discord sends the user's language as i.locale (e.g. "zh-TW", "en-US", "ja"); anything else gets English.
export const LANGS = Object.keys(S);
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
const trName = (tr, L) => (tr && tr.name ? (isSong(tr) ? tr.name + partLabel(tr, L) : segLabel(tr.name, L)) : t(L, "unknownTrack"));   // (v60) "（樂團介紹）" after a song part   // segments follow the reader's language, songs stay in the original

// ---- /now -------------------------------------------------------------------------------------------
export async function cmdNow(env, L) {
  const R = await loadRadio(env), now = Date.now(), c = locate(R, now), v = c.v, D = R.D;
  const lines = [t(L, "now"), `**${vName(v, L)}**${v.group ? `\n${v.group}` : ""}`];
  if (v.tracks.length > 1 && c.track) lines.push(`🎵 ${t(L, "inSong")}：${trName(c.track, L)}`);
  else if (c.track && c.track.name && c.track.name !== v.title) lines.push(`🎵 ${trName(c.track, L)}`);
  lines.push(`⏱ ${mmss(c.within)} / ${mmss(v.duration)}`);
  // Next: the next song with a known start inside this video, otherwise the next video.
  const ni = c.k >= 0 ? v.tracks.findIndex((x, j) => j > c.k && x.start != null && !isRest(v, j)) : -1;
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
    if (playingOccurrence(c, o)) list.push({ o, at: now - (c.within - (o.t.start ?? 0)) * 1000, now: true });   // playing right now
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

// ---- /remind: the next time a song starts (screen time, typical delay), and the text of the reminder ----
// Returns { at (ms), o (occurrence) } for the earliest start at or after `from`, or null if the song is not on the radio.
export function nextPlay(R, name, from) {
  const occ = songIndex(R).get(name); if (!occ || !occ.length) return null;
  let best = null;
  for (const o of occ) { const at = nextAt(R, from, o.v.off + (o.t.start ?? 0)); if (!best || at < best.at) best = { at, o }; }
  return best;
}
export function reminderText(L, name, at, o, minutes) {
  const ver = o.v.tracks.length > 1 ? `#${o.v.id} ${cut(o.v.title, 60)}` : vName(o.v, L);
  return t(L, "remMsg", { s: name, m: minutes, at: ts(at, "t"), rel: ts(at, "R"), ver });
}
export const when = at => `${ts(at, "f")}（${ts(at, "R")}）`;
export { findSongs };

// Choices shown while typing the song name (Discord shows at most 25, each at most 100 characters).
// With nothing typed, the 25 songs that play soonest are offered (all songs do not fit); every choice says when it plays next.
export async function autocompleteSongs(env, query, L = "zh-TW") {
  const R = await loadRadio(env), now = Date.now();
  const rows = findSongs(R, query).map(s => ({ s, np: nextPlay(R, s, now) }));
  if (!String(query).trim()) rows.sort((a, b) => (a.np ? a.np.at : Infinity) - (b.np ? b.np.at : Infinity));
  return rows.slice(0, 25).map(({ s, np }) => {
    const min = np ? Math.max(1, Math.ceil((np.at - now) / 60000)) : null;
    const tag = min == null ? "" : " · " + (min < 60 ? t(L, "acM", { m: min }) : t(L, "acHM", { h: Math.floor(min / 60), m: min % 60 }));
    return { name: cut(s, 100 - tag.length) + tag, value: cut(s, 100) };
  });
}

// ---- /list page -------------------------------------------------------------------------------------
export async function cmdList(env, L, page = 1) {
  const R = await loadRadio(env), now = Date.now(), D = R.D, c = locate(R, now), n = Math.ceil(D.videos.length / PAGE_SIZE);
  const p = Math.min(Math.max(1, page | 0), n), out = [t(L, "listHead", { p, n })];
  for (let j = (p - 1) * PAGE_SIZE; j < Math.min(p * PAGE_SIZE, D.videos.length); j++) {
    const v = D.videos[(c.i + j) % D.videos.length];
    const when = j === 0 ? t(L, "nowTag") : ts(nextAt(R, now, v.off), "t");
    out.push(`\`${String(j + 1).padStart(2)}\` ${when}　${vName(v, L)}${v.tracks.length > 1 ? `（${t(L, "tracks", { n: v.tracks.filter((_, k) => !isCont(v, k)).length })}）` : ""}`);
  }
  if (p < n) out.push(`-# ${t(L, "listMore", { p: p + 1 })}`);
  return out.join("\n").slice(0, 2000);
}
