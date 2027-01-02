// One ready-made page per language, so that a link pasted into Discord and so on shows its card in that language:
// /en, /bot-en, /shared/fuji-rock-2026-en ... They are plain files: nothing runs on Cloudflare when somebody opens them.
// tools/deploy-pages.cmd runs this on the files it is about to upload:  node shared/language-pages.mjs <folder>
// To add a language: one entry in SITE, BOT and FUJI, and shared/share-<code>.png (1200 x 630).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const HOME = "https://ztmy-station.pages.dev", HTML = { "zh-TW": "zh-Hant", "zh-CN": "zh-Hans" };
const SITE = {
  "zh-TW": { title: "ZTMY TV 電台時刻表", desc: "ずっと真夜中でいいのに。（ZUTOMAYO）24 小時電台 ZTMY TV 現在播什麼、想聽的歌下次幾點播。粉絲自製的非官方網站。" },
  "zh-CN": { title: "ZTMY TV 电台时刻表", desc: "ずっと真夜中でいいのに。（ZUTOMAYO）24 小时电台 ZTMY TV 正在播什么、想听的歌下次几点播。粉丝自制的非官方网站。" },
  en: { title: "ZTMY TV Radio Schedule", desc: "What is playing now on ZTMY TV, the 24-hour radio of ZUTOMAYO, and when your song is next. Unofficial fan site." },
  ja: { title: "ZTMY TV ラジオ番組表", desc: "ずっと真夜中でいいのに。の 24 時間ラジオ「ZTMY TV」で、いま流れている曲と、聴きたい曲が次に流れる時刻がわかります。非公式のファンサイトです。" },
  ko: { title: "ZTMY TV 라디오 시간표", desc: "ずっと真夜中でいいのに。(ZUTOMAYO)의 24시간 라디오 ZTMY TV에서 지금 나오는 곡과 듣고 싶은 곡이 다음에 나오는 시간을 확인하세요. 비공식 팬 사이트입니다." }
};
const BOT = {
  "zh-TW": { title: "ZTMY TV Tracker（Discord Bot）", desc: "在 Discord 查 ZTMY TV 電台現在播什麼、下次幾點播，並設定提醒。粉絲自製的非官方 Bot。" },
  "zh-CN": { title: "ZTMY TV Tracker（Discord Bot）", desc: "在 Discord 查 ZTMY TV 电台正在播什么、下次几点播，并设置提醒。粉丝自制的非官方 Bot。" },
  en: { title: "ZTMY TV Tracker (Discord Bot)", desc: "What is on ZTMY TV, when a song is next, and reminders, in Discord. Unofficial fan-made bot." },
  ja: { title: "ZTMY TV Tracker（Discord Bot）", desc: "ZTMY TV でいま流れている曲や次に流れる時刻を Discord で確認でき、お知らせも設定できます。非公式のファンメイド Bot です。" },
  ko: { title: "ZTMY TV Tracker (Discord Bot)", desc: "ZTMY TV에서 지금 나오는 곡과 다음에 나오는 시간을 Discord에서 확인하고 알림도 설정할 수 있습니다. 비공식 팬 제작 Bot입니다." }
};
const LIVE = "ACAね in chat｜ずっと真夜中でいいのに。（スパイシーズ状態） Live at FUJI ROCK FESTIVAL ’26";
const FUJI = {
  "zh-TW": { title: LIVE, desc: "一邊看官方影片，一邊看 ACAね 當時在聊天室的留言和翻譯。粉絲自製的非官方頁面。" },
  "zh-CN": { title: LIVE, desc: "一边看官方视频，一边看 ACAね 当时在聊天室的留言和翻译。粉丝自制的非官方页面。" },
  en: { title: "ACAね in chat | ZUTOMAYO (in SPICEEZ mode) Live at FUJI ROCK FESTIVAL ’26", desc: "Watch the official video with ACAね's live chat messages, translated, as they were posted. Unofficial fan page." },
  ja: { title: LIVE, desc: "公式動画を見ながら、ACAね が当時ライブチャットに投稿したコメントを同じタイミングで読めます。非公式のファンページです。" },
  ko: { title: LIVE, desc: "공식 영상을 보면서 ACAね가 당시 채팅에 남긴 메시지와 번역을 함께 볼 수 있습니다. 비공식 팬 페이지입니다." }
};
export const PAGES = {
  "index.html": { text: SITE, card: true, name: l => l },
  "bot.html": { text: BOT, card: true, site: true, name: l => "bot-" + l },
  "shared/fuji-rock-2026.html": { text: FUJI, site: true, name: l => "shared/fuji-rock-2026-" + l }
};
const esc = s => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// The page in one language: the same file with the words of its card changed
export function page(html, file, lang) {
  const p = PAGES[file], t = p.text[lang], url = `${HOME}/${p.name(lang)}`;
  const put = (re, to) => { if (html.split(re).length !== 2) throw Error(`${file}: ${re} is not there exactly once`); html = html.replace(re, () => to); };
  const tags = { description: t.desc, "og:title": t.title, "og:description": t.desc, "og:url": url };
  if (p.site) tags["og:site_name"] = SITE[lang].title;
  if (p.card) { tags["og:image"] = `${HOME}/shared/share-${lang}.png`; tags["og:image:alt"] = SITE[lang].title; }
  put(/<html lang="[^"]*">/, `<html lang="${HTML[lang] || lang}">`);
  put(/<title>[^<]*<\/title>/, `<title>${esc(t.title)}</title>`);
  put(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`);
  for (const [k, v] of Object.entries(tags)) put(new RegExp(`<meta (?:name|property)="${k}" content="[^"]*">`), `<meta ${k.startsWith("og:") ? "property" : "name"}="${k}" content="${esc(v)}">`);
  return html;
}

// Everything the pages need is there: otherwise the upload must not start
export function missing(root, lists) {
  const need = new Set(["app.js", "data.json", ...lists]);
  for (const [file, p] of Object.entries(PAGES)) {
    const html = fs.readFileSync(path.join(root, file), "utf8");
    for (const [, u] of html.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="(?!https?:|data:|#)([^"?#]+)/g)) need.add(path.posix.join(path.posix.dirname(file), u));
    for (const l of Object.keys(p.text)) { need.add(p.name(l) + ".html"); if (p.card) need.add(`shared/share-${l}.png`); if (l !== "zh-TW") need.add(`i18n/${l}.json`); }
  }
  return [...need].filter(f => !fs.existsSync(path.join(root, f)) || !fs.statSync(path.join(root, f)).size);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]; let n = 0;
  for (const [file, p] of Object.entries(PAGES)) { const html = fs.readFileSync(path.join(root, file), "utf8"); for (const l of Object.keys(p.text)) { fs.writeFileSync(path.join(root, p.name(l) + ".html"), page(html, file, l)); n++; } }
  const gone = missing(root, JSON.parse(fs.readFileSync(path.join(root, "data.json"), "utf8")).previous_lists.map(l => l.file));
  if (gone.length) { console.error("Missing files: " + gone.join(", ")); process.exit(1); }
  console.log(`Language pages: ${n}`);
}
