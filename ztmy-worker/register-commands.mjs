// Registers the slash commands (/help, /now, /next, /list, /recent, /follow, /unfollow, /subscribe, /unsubscribe, /webhook, /servers, /remind, /radio) with Discord. Run once (and again only if you change the command):
//   PowerShell:  $env:DISCORD_TOKEN="your bot token"; node register-commands.mjs
// The token is read from the environment so it never ends up in a file.
const APP_ID = "1574418270784590005";
const token = process.env.DISCORD_TOKEN;
if (!token) { console.error("Set DISCORD_TOKEN first (see the comment at the top)."); process.exit(1); }

// description_localizations: Discord shows the description in each user's own language.
const loc = (zhTW, zhCN, ja, ko) => ({ "zh-TW": zhTW, "zh-CN": zhCN, ja, ko });
const commands = [
  {
    name: "help",
    description: "List the bot's commands",
    description_localizations: loc("列出 Bot 的所有指令", "列出 Bot 的所有指令", "Bot のコマンド一覧", "Bot 명령어 목록"),
  },
  {
    name: "now",
    description: "What ZTMY TV is playing now, and what comes next",
    description_localizations: loc("ZTMY TV 現在播什麼、下一首是什麼", "ZTMY TV 现在播什么、下一首是什么", "ZTMY TV でいま流れている曲と次の曲", "ZTMY TV에서 지금 나오는 곡과 다음 곡"),
  },
  {
    name: "next",
    description: "When a song plays next on ZTMY TV",
    description_localizations: loc("某首歌下一次在 ZTMY TV 播出的時間", "某首歌下一次在 ZTMY TV 播出的时间", "曲が次に ZTMY TV で流れる時刻", "곡이 다음에 ZTMY TV에서 나오는 시간"),
    options: [
      { name: "song", description: "Song name (pick from the list while typing)", type: 3, required: true, autocomplete: true,
        description_localizations: loc("歌名（輸入時從選單挑選）", "歌名（输入时从菜单选择）", "曲名（入力中の候補から選択）", "곡 이름(입력 중 목록에서 선택)") },
      { name: "count", description: "How many times to show (1–10, default 3)", type: 4, required: false, min_value: 1, max_value: 10,
        description_localizations: loc("顯示幾次（1～10，預設 3）", "显示几次（1～10，默认 3）", "表示する回数（1～10、既定 3）", "표시할 횟수(1~10, 기본 3)") },
    ],
  },
  {
    name: "list",
    description: "The radio's track list, starting from the current video",
    description_localizations: loc("電台曲目清單，從現在播的這支開始", "电台曲目列表，从正在播的这个开始", "いまの動画から始まるラジオの曲目", "지금 영상부터 시작하는 라디오 곡 목록"),
    options: [
      { name: "page", description: "Page number", type: 4, required: false, min_value: 1,
        description_localizations: loc("頁碼", "页码", "ページ番号", "페이지 번호") },
    ],
  },
  {
    name: "recent",
    description: "ACAね in chat: her latest messages in the ZTMY TV chat (kept 30 days)",
    description_localizations: loc("ACAね in chat：ZTMY TV 聊天室最近的發言", "ACAね in chat：ZTMY TV 聊天室最近的发言", "ACAね in chat：ZTMY TV チャットでの最近の発言（30日以内）", "ACAね in chat: ZTMY TV 채팅의 최근 발언(30일 이내)"),
    options: [{
      name: "keyword", description: "Only messages containing this word (original or translation)", type: 3, required: false,
      description_localizations: loc("只列出包含這個字的發言（原文或翻譯）", "只列出包含这个词的发言（原文或翻译）", "この語を含む発言だけ（原文または翻訳）", "이 단어가 들어간 발언만 (원문 또는 번역)"),
    }, {
      name: "lang", description: "Translation language", type: 3, required: false,
      description_localizations: loc("翻譯語言", "翻译语言", "翻訳の言語", "번역 언어"),
      choices: [
        { name: "繁體中文", value: "zh-TW" }, { name: "简体中文", value: "zh-CN" }, { name: "English", value: "en" },
        { name: "日本語", value: "ja" }, { name: "한국어", value: "ko" },
      ],
    }],
  },
  // (v73) Anyone: ACAね's messages as a DM. contexts [0, 1] = servers and the bot's DMs.
  {
    name: "follow",
    description: "Get ACAね's chat messages as a DM",
    description_localizations: loc("ACAね 在聊天室發言時私訊你", "ACAね 在聊天室发言时私信你", "ACAね のチャット発言を DM で受け取る", "ACAね의 채팅 발언을 DM으로 받기"),
    contexts: [0, 1],
    options: [{
      name: "lang", description: "Translation language (default: your Discord language)", type: 3, required: false,
      description_localizations: loc("翻譯語言（預設是你的 Discord 語言）", "翻译语言（默认是你的 Discord 语言）", "翻訳の言語（既定は Discord の言語）", "번역 언어 (기본: Discord 언어)"),
      choices: [
        { name: "繁體中文", value: "zh-TW" }, { name: "简体中文", value: "zh-CN" }, { name: "English", value: "en" },
        { name: "日本語", value: "ja" }, { name: "한국어", value: "ko" },
      ],
    }],
  },
  {
    name: "unfollow",
    description: "Stop the DMs of ACAね's chat messages",
    description_localizations: loc("不再私訊 ACAね 的發言", "不再私信 ACAね 的发言", "ACAね の発言の DM をやめる", "ACAね 발언 DM 그만 받기"),
    contexts: [0, 1],
  },
  // Server admins only: default_member_permissions "16" = Manage Channels (others do not see these commands);
  // contexts [0] = servers only, not DMs.
  {
    name: "subscribe",
    description: "Post ACAね's chat messages in this channel (admins; a server's first time needs approval)",
    description_localizations: loc("把 ACAね 的聊天室發言貼到這個頻道（管理員；伺服器第一次要等同意）", "把 ACAね 的聊天室发言发到这个频道（管理员；服务器第一次需等同意）", "ACAね のチャット発言をこのチャンネルに投稿（管理者・初回は承認制）", "ACAね의 채팅 발언을 이 채널에 올리기 (관리자, 첫 구독은 승인 필요)"),
    default_member_permissions: "16", contexts: [0],
    options: [{
      name: "lang", description: "Translation language (default: Traditional Chinese)", type: 3, required: false,
      description_localizations: loc("翻譯語言（預設繁體中文）", "翻译语言（默认繁体中文）", "翻訳の言語（既定は繁体字中国語）", "번역 언어 (기본: 번체 중국어)"),
      choices: [
        { name: "繁體中文", value: "zh-TW" }, { name: "简体中文", value: "zh-CN" }, { name: "English", value: "en" },
        { name: "日本語", value: "ja" }, { name: "한국어", value: "ko" },
      ],
    }],
  },
  {
    name: "unsubscribe",
    description: "Stop posting ACAね's chat messages in this channel (admins)",
    description_localizations: loc("取消這個頻道的 ACAね 發言通知（管理員）", "取消这个频道的 ACAね 发言通知（管理员）", "このチャンネルへの ACAね の発言の投稿をやめる（管理者）", "이 채널에 ACAね의 발언 올리기 중지 (관리자)"),
    default_member_permissions: "16", contexts: [0],
  },
  // Bot owner only (checked in the Worker). default_member_permissions "0" hides it from everyone but server admins;
  // contexts [0, 1] = servers and the bot's DMs.
  {
    name: "webhook",
    description: "Send ACAね's messages to another server through a webhook (bot owner only)",
    description_localizations: loc("透過 Webhook 把 ACAね 的發言送到其他伺服器（限 Bot 擁有者）", "通过 Webhook 把 ACAね 的发言发到其他服务器（限 Bot 拥有者）", "Webhook で ACAね の発言を他のサーバーに送る（Bot オーナー専用）", "웹후크로 ACAね의 발언을 다른 서버에 보내기 (Bot 소유자 전용)"),
    default_member_permissions: "0", contexts: [0, 1],
    options: [
      { name: "add", description: "Add a webhook", type: 1,
        description_localizations: loc("加入 Webhook", "添加 Webhook", "Webhook を追加", "웹후크 추가"),
        options: [
          { name: "url", description: "The webhook URL from the other server", type: 3, required: true,
            description_localizations: loc("對方給的 Webhook 網址", "对方给的 Webhook 网址", "相手のサーバーの Webhook URL", "상대 서버의 웹후크 URL") },
          { name: "lang", description: "Translation language (default: Traditional Chinese)", type: 3, required: false,
            description_localizations: loc("翻譯語言（預設繁體中文）", "翻译语言（默认繁体中文）", "翻訳の言語（既定は繁体字中国語）", "번역 언어 (기본: 번체 중국어)"),
            choices: [
              { name: "繁體中文", value: "zh-TW" }, { name: "简体中文", value: "zh-CN" }, { name: "English", value: "en" },
              { name: "日本語", value: "ja" }, { name: "한국어", value: "ko" },
            ] },
          { name: "name", description: "A name to recognise it by, e.g. whose server it is", type: 3, required: false,
            description_localizations: loc("備註名稱，例如是誰的伺服器", "备注名称，例如是谁的服务器", "見分けるための名前（誰のサーバーかなど）", "구분용 이름 (예: 누구의 서버인지)") },
        ] },
      { name: "list", description: "List the webhooks", type: 1,
        description_localizations: loc("列出目前的 Webhook", "列出当前的 Webhook", "Webhook の一覧", "웹후크 목록") },
      { name: "remove", description: "Remove a webhook", type: 1,
        description_localizations: loc("移除 Webhook", "移除 Webhook", "Webhook を削除", "웹후크 삭제"),
        options: [{ name: "id", description: "The webhook ID shown by /webhook list", type: 3, required: true,
          description_localizations: loc("用 /webhook list 查到的 ID", "用 /webhook list 查到的 ID", "/webhook list で表示される ID", "/webhook list에 나오는 ID") }] },
    ],
  },
  {
    name: "servers",
    description: "Servers that asked to use /subscribe (bot owner only)",
    description_localizations: loc("申請使用 /subscribe 的伺服器（只有 Bot 擁有者）", "申请使用 /subscribe 的服务器（仅 Bot 拥有者）", "/subscribe を申請したサーバー（Bot オーナーのみ）", "/subscribe를 신청한 서버 (Bot 소유자만)"),
    default_member_permissions: "0", contexts: [0, 1],
    options: [
      { name: "list", description: "List the servers and their status", type: 1,
        description_localizations: loc("列出伺服器和狀態", "列出服务器和状态", "サーバーと状態の一覧", "서버와 상태 목록") },
      { name: "approve", description: "Approve a server", type: 1,
        description_localizations: loc("同意一個伺服器", "同意一个服务器", "サーバーを承認", "서버 승인"),
        options: [{ name: "id", description: "The server ID shown by /servers list", type: 3, required: true,
          description_localizations: loc("用 /servers list 查到的伺服器 ID", "用 /servers list 查到的服务器 ID", "/servers list に表示される ID", "/servers list에 나오는 서버 ID") }] },
      { name: "revoke", description: "Reject or revoke a server (its subscriptions stop)", type: 1,
        description_localizations: loc("拒絕或撤銷一個伺服器（它的訂閱會取消）", "拒绝或撤销一个服务器（它的订阅会取消）", "サーバーを却下・取り消し（購読も解除）", "서버 거절·취소 (구독도 해제)"),
        options: [{ name: "id", description: "The server ID shown by /servers list", type: 3, required: true,
          description_localizations: loc("用 /servers list 查到的伺服器 ID", "用 /servers list 查到的服务器 ID", "/servers list に表示される ID", "/servers list에 나오는 서버 ID") }] },
    ],
  },
  {
    name: "radio",
    description: "Pause or resume the website's schedule while the radio's list is changing (bot owner only)",
    description_localizations: loc("電台清單變動時，暫停或恢復網站的時刻表（限 Bot 擁有者）", "电台列表变动时，暂停或恢复网站的时刻表（限 Bot 拥有者）", "ラジオの曲順が変わる間、サイトの時刻表を止める／戻す（Bot オーナー専用）", "라디오 목록이 바뀌는 동안 사이트 시간표를 멈추거나 되돌리기 (Bot 소유자 전용)"),
    default_member_permissions: "0", contexts: [0, 1],
    options: [
      { name: "pause", description: "Pause the schedule (the site says the list is being observed)", type: 1,
        description_localizations: loc("暫停時刻表（網站顯示「觀測中」）", "暂停时刻表（网站显示“观测中”）", "時刻表を止める（サイトに「観測中」と表示）", "시간표 멈추기 (사이트에 '관측 중' 표시)") },
      { name: "resume", description: "Back to the published schedule (data.json)", type: 1,
        description_localizations: loc("恢復成 data.json 的時刻表", "恢复成 data.json 的时刻表", "data.json の時刻表に戻す", "data.json 시간표로 되돌리기") },
      { name: "confirm", description: "Apply the new list the observer worked out after a full loop", type: 1,
        description_localizations: loc("套用觀測頁繞完一圈後整理的新清單", "套用观测页绕完一圈后整理的新列表", "観測ページが一周後にまとめた新しい曲順を適用", "관측 페이지가 한 바퀴 후 정리한 새 목록 적용") },
      { name: "status", description: "What the site is showing now", type: 1,
        description_localizations: loc("網站目前的狀態", "网站目前的状态", "サイトの現在の状態", "사이트의 현재 상태") },
    ],
  },
  {
    name: "remind",
    description: "Get a DM a few minutes before a song plays",
    description_localizations: loc("某首歌開播前幾分鐘私訊提醒你", "某首歌开播前几分钟私信提醒你", "曲が始まる数分前に DM でお知らせ", "곡이 시작하기 몇 분 전에 DM으로 알림"),
    contexts: [0, 1],
    options: [
      { name: "add", description: "Add a reminder", type: 1,
        description_localizations: loc("新增提醒", "添加提醒", "リマインダーを追加", "알림 추가"),
        options: [
          { name: "song", description: "Song name (pick from the list while typing)", type: 3, required: true, autocomplete: true,
            description_localizations: loc("歌名（輸入時可從選單挑選）", "歌名（输入时可从菜单选择）", "曲名（入力中に候補から選べます）", "곡 이름 (입력 중 목록에서 선택)") },
          { name: "minutes", description: "How many minutes before it starts (1–120, default 5)", type: 4, required: false, min_value: 1, max_value: 120,
            description_localizations: loc("提前幾分鐘提醒（1–120，預設 5）", "提前几分钟提醒（1–120，默认 5）", "何分前に通知するか（1～120、既定 5）", "몇 분 전에 알릴지 (1–120, 기본 5)") },
          { name: "repeat", description: "Every time it plays (default: once)", type: 5, required: false,
            description_localizations: loc("每次播都提醒（預設只提醒一次）", "每次播放都提醒（默认只提醒一次）", "流れるたびに通知（既定は 1 回）", "나올 때마다 알림 (기본: 한 번)") },
        ] },
      { name: "list", description: "Your reminders", type: 1,
        description_localizations: loc("列出你的提醒", "列出你的提醒", "あなたのリマインダー一覧", "내 알림 목록") },
      { name: "remove", description: "Remove a reminder", type: 1,
        description_localizations: loc("取消提醒", "取消提醒", "リマインダーを削除", "알림 삭제"),
        options: [{ name: "id", description: "The number shown by /remind list", type: 4, required: true,
          description_localizations: loc("用 /remind list 查到的編號", "用 /remind list 查到的编号", "/remind list に表示される番号", "/remind list에 나오는 번호") }] },
    ],
  },
];

const r = await fetch(`https://discord.com/api/v10/applications/${APP_ID}/commands`, {
  method: "PUT",   // PUT replaces the whole command list with this one
  headers: { "Content-Type": "application/json", Authorization: `Bot ${token}` },
  body: JSON.stringify(commands),
});
console.log(r.status, r.ok ? "Commands registered." : await r.text());
