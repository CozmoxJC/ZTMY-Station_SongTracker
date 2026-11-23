// Registers the /recent slash command with Discord. Run once (and again only if you change the command):
//   PowerShell:  $env:DISCORD_TOKEN="your bot token"; node register-commands.mjs
// The token is read from the environment so it never ends up in a file.
const APP_ID = "1574418270784590005";
const token = process.env.DISCORD_TOKEN;
if (!token) { console.error("Set DISCORD_TOKEN first (see the comment at the top)."); process.exit(1); }

const commands = [{
  name: "recent",
  description: "Latest messages from the ZTMY TV channel owner (last 30 days)",
  description_localizations: { "zh-TW": "ZTMY TV 頻道主最近的發言（30 天內）", "zh-CN": "ZTMY TV 频道主最近的发言（30 天内）", ja: "ZTMY TV チャンネル主の最近の発言（30日以内）", ko: "ZTMY TV 채널 주인의 최근 발언(30일 이내)" },
  options: [{
    name: "lang", description: "Translation language", type: 3, required: false,
    choices: [
      { name: "繁體中文", value: "zh-TW" }, { name: "简体中文", value: "zh-CN" }, { name: "English", value: "en" },
      { name: "日本語", value: "ja" }, { name: "한국어", value: "ko" },
    ],
  }],
}];

const r = await fetch(`https://discord.com/api/v10/applications/${APP_ID}/commands`, {
  method: "PUT",   // PUT replaces the whole command list with this one
  headers: { "Content-Type": "application/json", Authorization: `Bot ${token}` },
  body: JSON.stringify(commands),
});
console.log(r.status, r.ok ? "Commands registered." : await r.text());
