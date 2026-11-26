// ZTMY TV helper Worker (Cloudflare Workers + D1)
//
// What it does
//  1. Every minute: reads the radio's live chat through the YouTube Data API and keeps only messages written by the
//     channel owner. Each new owner message is translated (Gemini), stored in D1 and sent to you as a Discord DM.
//  2. Discord slash command /recent: shows the latest owner messages (with translation) inside Discord.
//  3. POST /api/sync: the website reports, anonymously, how much a visitor had to shift the schedule. Every 10 minutes
//     the Worker checks whether several different visitors needed the same large shift; if so the radio has probably
//     changed (new video, restart...) and you get a DM.
//  4. GET /api/owner-messages: the last 30 days of owner messages for the website.
//  5. Once an hour: deletes owner messages older than 30 days and sync reports older than 7 days.
//  6. Discord /subscribe and /unsubscribe: a server channel gets each owner message too (in the language chosen there).
//  7. Discord /webhook (bot owner only): the same, for a server that does not want the bot, through a webhook URL it gives.
//
// Secrets (set with `npx wrangler secret put NAME`): YT_API_KEY, DISCORD_TOKEN, GEMINI_API_KEY, DEEPL_API_KEY (optional), SYNC_SALT (optional)
// Settings: see [vars] in wrangler.toml

import { langOf, t as tr_, LANGS as BOT_LANGS, cmdNow, cmdNext, cmdList, autocompleteSongs } from "./bot.js";
import { loadRadio } from "./radio.js";
import { API_INDEX, apiNow, apiNext, apiSongs, apiList } from "./api.js";

const DAY = 86400000;
const TR_NAME = { gemini: "Gemini", deepl: "DeepL", "workers-ai": "Workers AI" };   // shown next to a translation
const LANGS = ["zh-TW", "zh-CN", "en", "ja", "ko"];

// Base URLs can be overridden in tests (env.YT_BASE etc.); in production the real services are used.
const yt = env => env.YT_BASE || "https://www.googleapis.com/youtube/v3";
const discordApi = env => env.DISCORD_BASE || "https://discord.com/api/v10";
const gemini = env => env.GEMINI_BASE || "https://generativelanguage.googleapis.com/v1beta";

export default {
  // ---- HTTP requests: website API and Discord interactions ----
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return cors(env, new Response(null, { status: 204 }), request);
    if (url.pathname === "/interactions" && request.method === "POST") return interactions(request, env);
    if (url.pathname === "/api/sync" && request.method === "POST") return cors(env, await saveSync(request, env), request);
    if (url.pathname.startsWith("/api") && request.method === "GET") return publicApi(url, env);
    if (url.pathname === "/") return new Response("ZTMY TV helper is running.");
    return new Response("Not found", { status: 404 });
  },

  // ---- Cron trigger: every minute ----
  async scheduled(event, env, ctx) {
    const minute = new Date(event.scheduledTime).getUTCMinutes();
    ctx.waitUntil((async () => {
      await run("pollChat", () => pollChat(env));
      await run("retryTranslations", () => retryTranslations(env));
      if (minute % 10 === 0) await run("detectDrift", () => detectDrift(env));
      if (minute === 0) await run("cleanup", () => cleanup(env));
    })());
  },
};

// One failing job must not stop the others; errors show up in `npx wrangler tail`.
async function run(name, job) {
  try { await job(); } catch (e) { console.error(name, "failed:", e && e.stack || e); }
}

// ============================================================================================
// 1. Live chat polling
// ============================================================================================
async function pollChat(env) {
  let chatId = await getState(env, "liveChatId");
  if (!chatId) {
    chatId = await findLiveChatId(env);
    if (!chatId) return console.log("The stream has no active live chat right now.");
    await setState(env, "liveChatId", chatId);
  }
  const token = await getState(env, "pageToken");
  const q = new URLSearchParams({ liveChatId: chatId, part: "snippet,authorDetails", maxResults: "2000", key: env.YT_API_KEY });
  if (token) q.set("pageToken", token);
  const r = await fetch(`${yt(env)}/liveChat/messages?${q}`);
  if (!r.ok) {
    // The chat id changes if the stream is restarted: forget it and look it up again next minute.
    if (r.status === 403 || r.status === 404) { await setState(env, "liveChatId", ""); await setState(env, "pageToken", ""); }
    throw new Error(`liveChat/messages ${r.status}: ${(await r.text()).slice(0, 300)}`);
  }
  const data = await r.json();
  // The channel account itself (isChatOwner), plus any extra accounts listed in WATCH_CHANNEL_IDS (e.g. a member's personal account).
  const extra = new Set((env.WATCH_CHANNEL_IDS || "").split(",").map(x => x.trim()).filter(Boolean));
  const owner = (data.items || []).filter(m => m.authorDetails && (m.authorDetails.isChatOwner || extra.has(m.authorDetails.channelId)) && m.snippet && m.snippet.displayMessage);
  for (const m of owner) {
    // INSERT OR IGNORE + the YouTube id as primary key: a message already stored is skipped (changes === 0).
    const res = await env.DB.prepare("INSERT OR IGNORE INTO owner_messages (id, published_at, author, text, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(m.id, m.snippet.publishedAt, m.authorDetails.displayName || "", m.snippet.displayMessage, Date.now()).run();
    if (!res.meta || !res.meta.changes) continue;
    const text = m.snippet.displayMessage;
    const tr = needsTranslation(text) ? await translate(env, text) : {};   // {} = nothing to translate (emoji only)
    if (tr) await env.DB.prepare("UPDATE owner_messages SET tr = ? WHERE id = ?").bind(JSON.stringify(tr), m.id).run();
    // Notify right away, even without a translation; retryTranslations() adds it to this DM later.
    const dmId = await dm(env, ownerMessageText(text, tr, m.snippet.publishedAt, m.authorDetails.displayName));
    await env.DB.prepare("UPDATE owner_messages SET dm_msg = ? WHERE id = ?").bind(dmId, m.id).run();
    await run("broadcast", () => broadcast(env, m.id, text, tr, m.snippet.publishedAt, m.authorDetails.displayName));   // subscribed server channels
  }
  // Only the other viewers' messages are dropped here: they are never stored.
  if (data.nextPageToken) await setState(env, "pageToken", data.nextPageToken);
}

async function findLiveChatId(env) {
  const q = new URLSearchParams({ part: "liveStreamingDetails", id: env.VIDEO_ID, key: env.YT_API_KEY });
  const r = await fetch(`${yt(env)}/videos?${q}`);
  if (!r.ok) throw new Error(`videos ${r.status}: ${(await r.text()).slice(0, 300)}`);   // YouTube explains the reason in the body
  const v = (await r.json()).items?.[0];
  return v?.liveStreamingDetails?.activeLiveChatId || null;
}

// ============================================================================================
// 2. Translation (Gemini). Returns {"zh-TW": ..., ...} or null; a failed translation never blocks storing/notifying.
// ============================================================================================
// Translation chain: TRANSLATORS lists the services in order (default "deepl,gemini,workers-ai"); a service without its
// key / binding is skipped, and the next one is tried when one fails. The result records which service made it ("_by").
async function translate(env, text) {
  const chain = String(env.TRANSLATORS || "deepl,gemini,workers-ai").split(",").map(x => x.trim()).filter(Boolean);
  const services = { gemini: viaGemini, deepl: viaDeepL, "workers-ai": viaWorkersAI };
  const titles = await songTitlesIn(env, text);   // song titles in the message, kept untranslated
  for (const name of chain) {
    const fn = services[name];
    if (!fn) continue;
    try {
      const out = await fn(env, text, titles);
      if (out === undefined) continue;   // not configured
      if (LANGS.every(l => typeof out[l] === "string" && out[l])) return { ...out, _by: name };
      throw new Error("incomplete result");
    } catch (e) {
      console.error(`translate failed (${name}):`, e.message || e);
    }
  }
  return null;
}

// Song titles from the site's data.json (known_songs) that appear in the message. Titles of 3+ characters are matched
// anywhere; shorter ones (e.g. 正義, 残機) only inside quotes, since they are also ordinary words.
async function songTitlesIn(env, text) {
  try {
    const songs = (await loadRadio(env)).D.known_songs || [];
    return songs.filter(s => s.length >= 3 ? text.includes(s) : ["『" + s + "』", "「" + s + "」"].some(q => text.includes(q)))
      .sort((a, b) => b.length - a.length);
  } catch (e) {
    return [];
  }
}

const PROMPT = (text, titles = []) => `Translate this live-chat message by the Japanese band ZUTOMAYO into Traditional Chinese (Taiwan), Simplified Chinese, English, Japanese and Korean.
It was posted by the band in the chat of their 24/7 radio stream, talking to the viewers.
Keep emoji, names and song titles as they are. If the message is already in a target language, copy it unchanged for that language.${titles.length ? `
These are ZUTOMAYO song titles: keep them exactly as written, in quotes in the translations: ${titles.join(", ")}` : ""}
Reply with JSON only, keys exactly: ${LANGS.join(", ")}.

Message:
${text}`;
// The JSON object inside a model's reply. Reasoning models may first write <think>…</think>: that part is dropped.
const pickJson = s => { const t = String(s).replace(/<think>[\s\S]*?<\/think>/g, ""); return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)); };

// Gemini: GEMINI_MODEL may list several models (comma-separated). Free models are often briefly overloaded (503) or
// rate limited (429), so each gets one more try after 2 s.
async function viaGemini(env, text, titles) {
  if (!env.GEMINI_API_KEY) return undefined;
  const models = String(env.GEMINI_MODEL || "").split(",").map(x => x.trim()).filter(Boolean);
  let last;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(`${gemini(env)}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ parts: [{ text: PROMPT(text, titles) }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } }),
      });
      if (r.ok) {
        const parts = (await r.json()).candidates[0].content.parts.filter(x => !x.thought && x.text);   // skip "thinking" parts if any
        return pickJson(parts[parts.length - 1].text);
      }
      last = new Error(`gemini ${model} ${r.status}: ${(await r.text()).slice(0, 160)}`);
      console.error(last.message);
      if (!(r.status === 429 || r.status >= 500)) break;   // not an overload: try the next model
      if (attempt === 0) await new Promise(res => setTimeout(res, 2000));
    }
  }
  throw last || new Error("no GEMINI_MODEL set");
}

// DeepL API Free: one request per target language. Song titles are wrapped in <keep> tags that DeepL leaves untranslated
// (tag_handling xml + ignore_tags) and, when the message has no quotes around them, in 『』 so DeepL reads them as a name.
// `context` tells DeepL who wrote the message and which words are song titles (it is not translated itself).
// A target in the message's own language reuses the original.
const DEEPL_TARGET = { "zh-TW": "ZH-HANT", "zh-CN": "ZH-HANS", en: "EN-US", ja: "JA", ko: "KO" };
const xmlEsc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xmlUnesc = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
function protectTitles(text, titles) {
  let x = xmlEsc(text);
  titles.forEach((t, n) => { x = x.split(xmlEsc(t)).join(`\u0000${n}\u0000`); });   // longest first, no overlaps
  return x.replace(/(.?)\u0000(\d+)\u0000(.?)/gu, (_, a, n, b) => {
    const quoted = /[『「〈《"“]/.test(a) && /[』」〉》"”]/.test(b);
    return a + (quoted ? "" : "『") + `<keep>${xmlEsc(titles[+n])}</keep>` + (quoted ? "" : "』") + b;
  });
}
function restoreTitles(x, lang, titles) {
  let s = xmlUnesc(x.replace(/<\/?keep>/g, ""));
  if (lang === "en") titles.forEach(t => { s = s.split(`『${t}』`).join(`“${t}”`).split(`「${t}」`).join(`“${t}”`); });   // English quotes
  return s;
}
async function viaDeepL(env, text, titles = []) {
  if (!env.DEEPL_API_KEY) return undefined;
  const base = env.DEEPL_BASE || "https://api-free.deepl.com/v2";
  const context = "Posted by the Japanese band ZUTOMAYO in the live chat of their 24/7 radio stream, talking to the viewers." +
    (titles.length ? ` ${titles.map(t => `『${t}』`).join("")} ${titles.length > 1 ? "are ZUTOMAYO song titles" : "is a ZUTOMAYO song title"}.` : "");
  const body = titles.length ? { text: [protectTitles(text, titles)], tag_handling: "xml", ignore_tags: ["keep"], context } : { text: [text], context };
  const out = {};
  let source = null;
  for (const l of LANGS) {
    if (source && source === DEEPL_TARGET[l].slice(0, 2)) { out[l] = text; continue; }   // e.g. Japanese message -> ja is the original
    const r = await fetch(`${base}/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `DeepL-Auth-Key ${env.DEEPL_API_KEY}` },
      body: JSON.stringify({ ...body, target_lang: DEEPL_TARGET[l] }),
    });
    if (!r.ok) throw new Error(`deepl ${l} ${r.status}: ${(await r.text()).slice(0, 160)}`);
    const tr = (await r.json()).translations[0];
    source = source || (tr.detected_source_language || "").slice(0, 2).toUpperCase();
    out[l] = titles.length ? restoreTitles(tr.text, l, titles) : tr.text;
  }
  return out;
}

// Workers AI (Cloudflare's own models, in this account): needs the [ai] binding and WORKERS_AI_MODEL in wrangler.toml.
// WORKERS_AI_MODEL may list several models, comma-separated: the next one is tried when one fails.
async function viaWorkersAI(env, text, titles) {
  const models = String(env.WORKERS_AI_MODEL || "").split(",").map(x => x.trim()).filter(Boolean);
  if (!env.AI || !models.length) return undefined;
  let last;
  for (const model of models) {
    try {
      const r = await env.AI.run(model, { messages: [
        { role: "system", content: "You are a precise translator. Reply with a single JSON object and nothing else." },
        { role: "user", content: PROMPT(text, titles) },
      ] });
      // Models answer in one of two shapes: { response } or OpenAI-style { choices: [{ message: { content } }] }
      const reply = typeof r === "string" ? r : r.response ?? r.choices?.[0]?.message?.content;
      return typeof reply === "object" ? reply : pickJson(reply);
    } catch (e) {
      last = new Error(`workers-ai ${model}: ${e.message || e}`);
      console.error(last.message);
    }
  }
  throw last;
}

// Messages made only of emoji / YouTube emoji codes (":face-red-heart-shape:") have nothing to translate.
function needsTranslation(text) {
  return /[\p{L}\p{N}]/u.test(text.replace(/:[a-z0-9_-]+:/gi, ""));
}

// Owner messages whose translation failed (every service down or overloaded): try again with growing gaps
// (1, 2, 5, 10, 20, 30 min, 1, 2, 4, 8, 12, 24 h after the message), and add the translation to the DM already sent.
const RETRY_AFTER_MIN = [1, 2, 5, 10, 20, 30, 60, 120, 240, 480, 720, 1440];
async function retryTranslations(env) {
  const { results } = await env.DB.prepare("SELECT id, published_at, author, text, dm_msg, tr_tries, created_at FROM owner_messages WHERE tr IS NULL AND tr_tries < ? AND created_at > ? ORDER BY created_at LIMIT 10")
    .bind(RETRY_AFTER_MIN.length, Date.now() - 2 * DAY).all();
  for (const m of results.filter(m => Date.now() - m.created_at >= RETRY_AFTER_MIN[m.tr_tries] * 60000).slice(0, 3)) {
    const tr = await translate(env, m.text);
    if (!tr) { await env.DB.prepare("UPDATE owner_messages SET tr_tries = tr_tries + 1 WHERE id = ?").bind(m.id).run(); continue; }
    await env.DB.prepare("UPDATE owner_messages SET tr = ? WHERE id = ?").bind(JSON.stringify(tr), m.id).run();
    if (m.dm_msg) await editDm(env, m.dm_msg, ownerMessageText(m.text, tr, m.published_at, m.author));
    await run("editPosts", () => editPosts(env, m.id, m.text, tr, m.published_at, m.author));
  }
}

// ============================================================================================
// 3. Discord: DMs and the /recent slash command
// ============================================================================================
async function discord(env, path, body, method = "POST") {
  const r = await fetch(`${discordApi(env)}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bot ${env.DISCORD_TOKEN}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const txt = await r.text(), e = new Error(`discord ${path} ${r.status}: ${txt.slice(0, 200)}`);
    e.status = r.status; try { e.code = JSON.parse(txt).code; } catch (x) {}
    throw e;
  }
  return r.json();
}
// Chat text is posted as typed, so "@everyone" or a role mention in it must never ping anyone
const NO_PINGS = { parse: [] };
const post = (env, ch, content) => discord(env, `/channels/${ch}/messages`, { content: content.slice(0, 2000), allowed_mentions: NO_PINGS });

async function dm(env, content) {
  let ch = await getState(env, "dmChannel");
  if (!ch) {   // a DM channel with the user is created once and remembered
    ch = (await discord(env, "/users/@me/channels", { recipient_id: env.NOTIFY_USER_ID })).id;
    await setState(env, "dmChannel", ch);
  }
  return (await post(env, ch, content)).id;   // message id, to edit it later
}
async function editDm(env, messageId, content) {
  const ch = await getState(env, "dmChannel");
  if (ch) await discord(env, `/channels/${ch}/messages/${messageId}`, { content: content.slice(0, 2000) }, "PATCH");
}

// <t:unix:f> is a Discord timestamp: each reader sees it in their own time zone.
// Layout: who and when in Discord's small grey subtext (-#), the original as a small heading (### : larger and bold, the
// main thing; bold text inside a quote block hardly stands out with Japanese fonts), then the translation in normal text.
const mdEsc = s => String(s).replace(/([\\*_~`|>#-])/g, "\\$1");   // chat text is shown as typed, not as Discord markdown
function ownerMessageText(text, tr, publishedAt, author, lang = "zh-TW") {
  const t = `<t:${Math.floor(Date.parse(publishedAt) / 1000)}:f>`;
  const lines = [`-# 📢 ${mdEsc(author || "ACAね")}　${t}`, ...String(text).split("\n").filter(x => x.trim()).map(x => `### ${mdEsc(x)}`)];
  if (tr && tr[lang] && tr[lang] !== text) {
    const by = tr._by ? `（${TR_NAME[tr._by] || tr._by}）` : "";
    String(tr[lang]).split("\n").forEach((x, k, a) => lines.push(`${k === 0 ? "🌐 " : ""}${mdEsc(x)}${k === a.length - 1 ? `　${by}` : ""}`));
  }
  return lines.join("\n");
}

// ---- Server channels that subscribed with /subscribe ----
// Discord answers 403 / 404 when the bot was removed, lost its permissions or the channel was deleted: that subscription
// is then dropped, so it is not retried every minute. Other errors (Discord down, rate limit) leave it in place.
const GONE = e => e && (e.status === 403 || e.status === 404);
async function broadcast(env, msgId, text, tr, publishedAt, author) {
  const { results } = await env.DB.prepare("SELECT channel_id, lang FROM subscriptions").all();
  for (const s of results) {
    try {
      const p = await post(env, s.channel_id, ownerMessageText(text, tr, publishedAt, author, s.lang));
      await env.DB.prepare("INSERT OR REPLACE INTO posts (msg_id, channel_id, discord_msg, lang, created_at) VALUES (?, ?, ?, ?, ?)").bind(msgId, s.channel_id, p.id, s.lang, Date.now()).run();
    } catch (e) {
      if (GONE(e)) { await env.DB.prepare("DELETE FROM subscriptions WHERE channel_id = ?").bind(s.channel_id).run(); console.log("subscription removed:", s.channel_id, e.message); }
      else console.error("post to", s.channel_id, "failed:", e.message);
    }
  }
  const hooks = (await env.DB.prepare("SELECT id, url, lang FROM webhooks").all()).results;
  for (const w of hooks) {
    try {
      const p = await hookPost(w.url, ownerMessageText(text, tr, publishedAt, author, w.lang));
      await env.DB.prepare("INSERT OR REPLACE INTO posts (msg_id, channel_id, discord_msg, lang, created_at) VALUES (?, ?, ?, ?, ?)").bind(msgId, "wh:" + w.id, p.id, w.lang, Date.now()).run();
    } catch (e) {
      if (e.status === 404 || e.status === 401) { await env.DB.prepare("DELETE FROM webhooks WHERE id = ?").bind(w.id).run(); console.log("webhook removed:", w.id, e.message); }   // deleted on their side
      else console.error("webhook", w.id, "failed:", e.message);
    }
  }
}
// Webhooks: a URL that lets anyone holding it post in one channel, so it is kept only in the database and never shown in full.
// ?wait=true makes Discord return the message, whose id is needed to add a late translation.
async function hookPost(url, content, method = "POST", messageId = "") {
  const r = await fetch(messageId ? `${url}/messages/${messageId}` : `${url}?wait=true`, {
    method, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: NO_PINGS, ...(method === "POST" ? { username: "ZTMY Radio Bot" } : {}) }),
  });
  if (!r.ok) { const e = new Error(`webhook ${r.status}: ${(await r.text()).slice(0, 200)}`); e.status = r.status; throw e; }
  return r.json();
}
// A translation that arrived late is added to the messages already posted in those channels.
async function editPosts(env, msgId, text, tr, publishedAt, author) {
  const { results } = await env.DB.prepare("SELECT p.channel_id, p.discord_msg, p.lang, w.url FROM posts p LEFT JOIN webhooks w ON p.channel_id = 'wh:' || w.id WHERE p.msg_id = ?").bind(msgId).all();
  for (const p of results) {
    if (p.channel_id.startsWith("wh:")) {   // posted through a webhook: edit it through the same webhook
      if (p.url) try { await hookPost(p.url, ownerMessageText(text, tr, publishedAt, author, p.lang), "PATCH", p.discord_msg); } catch (e) { console.error("webhook edit failed:", e.message); }
      continue;
    }
    try { await discord(env, `/channels/${p.channel_id}/messages/${p.discord_msg}`, { content: ownerMessageText(text, tr, publishedAt, author, p.lang).slice(0, 2000), allowed_mentions: NO_PINGS }, "PATCH"); }
    catch (e) { console.error("edit in", p.channel_id, "failed:", e.message); }
  }
}
// /subscribe and /unsubscribe. Only members who can manage channels see them (set in register-commands.mjs); checked here too.
const MANAGE_CHANNELS = 16n;
async function cmdSubscribe(env, i, L, lang) {
  if (!i.guild_id) return tr_(L, "guildOnly");
  if (!((BigInt(i.member?.permissions || "0") & MANAGE_CHANNELS) === MANAGE_CHANNELS)) return tr_(L, "needManage");
  lang = BOT_LANGS.includes(lang) ? lang : "zh-TW";
  // Post the confirmation first: if the bot cannot write here, nothing is saved and the person is told why.
  try { await post(env, i.channel_id, tr_(lang, "subHello")); }
  catch (e) { return GONE(e) ? tr_(L, "subNoAccess") : tr_(L, "subFail"); }
  await env.DB.prepare("INSERT OR REPLACE INTO subscriptions (channel_id, guild_id, lang, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(i.channel_id, i.guild_id, lang, i.member?.user?.id || "", Date.now()).run();
  return tr_(L, "subDone", { lang: LANG_NAME[lang] });
}
async function cmdUnsubscribe(env, i, L) {
  if (!i.guild_id) return tr_(L, "guildOnly");
  if (!((BigInt(i.member?.permissions || "0") & MANAGE_CHANNELS) === MANAGE_CHANNELS)) return tr_(L, "needManage");
  const r = await env.DB.prepare("DELETE FROM subscriptions WHERE channel_id = ?").bind(i.channel_id).run();
  return tr_(L, r.meta && r.meta.changes ? "unsubDone" : "unsubNone");
}
// /webhook add | list | remove: only the bot owner (NOTIFY_USER_ID) may use it, in a server or in the bot's DMs.
const HOOK_URL = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/(\d+)\/([\w-]+)$/;
async function cmdWebhook(env, i, L) {
  if ((i.member?.user?.id || i.user?.id) !== env.NOTIFY_USER_ID) return tr_(L, "ownerOnly");
  const sub = (i.data.options || [])[0] || {}, o = name => (sub.options || []).find(x => x.name === name)?.value;
  if (sub.name === "add") {
    const url = String(o("url") || "").trim(), m = HOOK_URL.exec(url);
    if (!m) return tr_(L, "whBadUrl");
    const lang = BOT_LANGS.includes(o("lang")) ? o("lang") : "zh-TW", label = String(o("name") || "").slice(0, 60);
    try { await hookPost(url, tr_(lang, "subHello")); }   // same confirmation as /subscribe, so the other server knows what it is
    catch (e) { return tr_(L, e.status === 404 || e.status === 401 ? "whBadUrl" : "subFail"); }
    await env.DB.prepare("INSERT OR REPLACE INTO webhooks (id, url, lang, label, created_at) VALUES (?, ?, ?, ?, ?)").bind(m[1], url, lang, label, Date.now()).run();
    return tr_(L, "whAdded", { id: m[1], name: label || "—", lang: LANG_NAME[lang] });
  }
  if (sub.name === "remove") {
    const r = await env.DB.prepare("DELETE FROM webhooks WHERE id = ?").bind(String(o("id") || "").trim()).run();
    return tr_(L, r.meta && r.meta.changes ? "whRemoved" : "whNotFound");
  }
  const rows = (await env.DB.prepare("SELECT id, lang, label FROM webhooks ORDER BY created_at").all()).results;   // list: the URL itself is never shown
  return rows.length ? tr_(L, "whList") + "\n" + rows.map(w => `• \`${w.id}\`　${mdEsc(w.label || "—")}　${LANG_NAME[w.lang] || w.lang}`).join("\n") : tr_(L, "whNone");
}
const LANG_NAME = { "zh-TW": "繁體中文", "zh-CN": "简体中文", en: "English", ja: "日本語", ko: "한국어" };

async function interactions(request, env) {
  const body = await request.text();
  const ok = await verifyDiscord(env.DISCORD_PUBLIC_KEY, request.headers.get("X-Signature-Ed25519"), request.headers.get("X-Signature-Timestamp"), body);
  if (!ok) return new Response("Bad signature", { status: 401 });   // Discord requires rejecting unsigned requests
  const i = JSON.parse(body);
  if (i.type === 1) return json({ type: 1 });   // PING when you save the Interactions Endpoint URL
  const L = langOf(i), opt = name => (i.data.options || []).find(o => o.name === name)?.value;   // L: the user's Discord language
  const reply = content => json({ type: 4, data: { content: String(content).slice(0, 2000) } });
  const quiet = content => json({ type: 4, data: { content: String(content).slice(0, 2000), flags: 64 } });   // only the person who typed it sees it
  try {
    // Autocomplete (type 4): Discord asks for song choices while the user types /next
    if (i.type === 4 && i.data.name === "next") return json({ type: 8, data: { choices: await autocompleteSongs(env, String(opt("song") || "")) } });
    if (i.type !== 2) return reply(tr_(L, "unknown"));
    switch (i.data.name) {
      case "help": return reply(tr_(L, "help"));
      case "now": return reply(await cmdNow(env, L));
      case "next": return reply(await cmdNext(env, L, String(opt("song") || ""), Math.min(10, Math.max(1, opt("count") || 3))));
      case "list": return reply(await cmdList(env, L, opt("page") || 1));
      case "recent": {
        const lang = opt("lang") || L;   // translation language: the option, otherwise the user's language
        const kw = String(opt("keyword") || "").trim();   // optional: only messages whose original or translation contains it
        const rows = await recentOwnerMessages(env, 30, 5, kw);
        return reply(rows.length ? rows.map(m => ownerMessageText(m.text, m.tr, m.published_at, m.author, lang)).join("\n\n") : kw ? tr_(L, "noMatch", { q: mdEsc(kw) }) : tr_(L, "noOwner"));
      }
      case "subscribe": return quiet(await cmdSubscribe(env, i, L, opt("lang")));
      case "unsubscribe": return quiet(await cmdUnsubscribe(env, i, L));
      case "webhook": return quiet(await cmdWebhook(env, i, L));
      default: return reply(tr_(L, "unknown"));
    }
  } catch (e) {
    console.error("interaction failed:", e && e.stack || e);
    return reply(tr_(L, "error"));
  }
}

// Discord signs every request with Ed25519; we check it with the app's public key.
async function verifyDiscord(publicKeyHex, sigHex, timestamp, body) {
  if (!sigHex || !timestamp) return false;
  const hex = h => new Uint8Array(h.match(/../g).map(b => parseInt(b, 16)));
  try {
    const key = await crypto.subtle.importKey("raw", hex(publicKeyHex), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, hex(sigHex), new TextEncoder().encode(timestamp + body));
  } catch (e) {
    return false;
  }
}

// ============================================================================================
// 4. Website API
// ============================================================================================
async function recentOwnerMessages(env, days, limit, keyword = "") {
  const since = new Date(Date.now() - days * DAY).toISOString();
  // keyword: searched in the original and in every translation (stored as JSON text); % and _ are matched literally
  const like = keyword ? "%" + keyword.replace(/[\\%_]/g, c => "\\" + c) + "%" : null;
  const where = like ? " AND (text LIKE ? ESCAPE '\\' OR tr LIKE ? ESCAPE '\\')" : "";
  const { results } = await env.DB.prepare(`SELECT id, published_at, author, text, tr FROM owner_messages WHERE published_at >= ?${where} ORDER BY published_at DESC LIMIT ?`)
    .bind(...(like ? [since, like, like, limit] : [since, limit])).all();
  return results.map(r => ({ ...r, tr: r.tr ? JSON.parse(r.tr) : null }));
}

async function saveSync(request, env) {
  let b;
  try { b = await request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const visitor = String(b.visitor || "").slice(0, 40), offset = Math.round(Number(b.offset)), video = Number.isInteger(b.video) ? b.video : null;
  if (!/^[A-Za-z0-9-]{8,40}$/.test(visitor) || !Number.isFinite(offset) || Math.abs(offset) > 6 * 3600) return json({ error: "bad data" }, 400);
  // Spam guard: at most 60 reports per minute in total, and one per visitor and one per network per minute.
  const net = await netTag(env, request), minAgo = Date.now() - 60000;
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_reports WHERE at > ?").bind(minAgo).first();
  const { m } = await env.DB.prepare("SELECT COUNT(*) AS m FROM sync_reports WHERE at > ? AND (visitor = ? OR net = ?)").bind(minAgo, visitor, net).first();
  if (n >= 60 || m >= 1) return json({ ok: false, reason: "rate limited" }, 429);
  await env.DB.prepare("INSERT INTO sync_reports (at, visitor, net, video_id, offset_s) VALUES (?, ?, ?, ?, ?)").bind(Date.now(), visitor, net, video, offset).run();
  return json({ ok: true });
}

// A short one-way tag for the visitor's network, so one person cannot count as several visitors by making up ids.
// The IP address itself is never stored: only the first 12 hex digits of SHA-256(secret | today's UTC date | IP).
// The tag cannot be turned back into the IP, changes every day (so it cannot follow anyone across days), and is
// deleted with the report after 7 days. SYNC_SALT is an optional secret; without it a value from the settings is used.
async function netTag(env, request) {
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const data = new TextEncoder().encode(`${env.SYNC_SALT || env.DISCORD_PUBLIC_KEY}|${new Date().toISOString().slice(0, 10)}|${ip}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...hash.slice(0, 6)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// ============================================================================================
// 5. Schedule-shift alert from sync reports (to be replaced by the live-title detection in the live-watch branch)
// ============================================================================================
// Ordinary player delay is seconds to about a minute, so only shifts of 2+ minutes count. If at least SHIFT_MIN_NETWORKS
// different networks in the last 6 hours needed roughly the same shift (within 60 s of each other), something changed.
const SHIFT_MIN_NETWORKS = 5;
async function detectDrift(env) {
  const { results } = await env.DB.prepare("SELECT at, visitor, net, video_id, offset_s FROM sync_reports WHERE at > ? AND abs(offset_s) >= 120 ORDER BY at DESC")
    .bind(Date.now() - 6 * 3600000).all();
  // One (latest) report per network, and per visitor for old rows without a network tag
  const latest = new Map();
  for (const r of results) { const k = r.net || "v:" + r.visitor; if (!latest.has(k)) latest.set(k, r); }
  const reps = [...latest.values()].sort((a, b) => a.offset_s - b.offset_s);
  let best = [];
  for (const r of reps) {   // largest group of reports whose offsets fit in a 60 s window
    const g = reps.filter(x => x.offset_s >= r.offset_s && x.offset_s <= r.offset_s + 60);
    if (g.length > best.length) best = g;
  }
  if (best.length < SHIFT_MIN_NETWORKS) return;
  const median = best[Math.floor(best.length / 2)].offset_s;
  const last = JSON.parse((await getState(env, "lastDrift")) || "null");
  if (last && Date.now() - last.at < 12 * 3600000 && Math.abs(last.offset - median) < 60) return;   // already told you
  await setState(env, "lastDrift", JSON.stringify({ at: Date.now(), offset: median }));
  await dm(env, driftText(best, median, await videoNames(env, best.map(r => r.video_id))));
}

// The alert lists what it is based on, so a real change can be told from a stray or made-up report at a glance.
const ms = s => `${s > 0 ? "+" : "−"}${Math.floor(Math.abs(s) / 60)}:${String(Math.abs(s) % 60).padStart(2, "0")}`;
function driftText(best, median, names) {
  const times = best.map(r => r.at).sort((a, b) => a - b), span = times[times.length - 1] - times[0];
  const ts = t => `<t:${Math.floor(t / 1000)}:t>`;
  return [
    `⚠️ **時刻表偏移警報**`,
    `最近 6 小時內，有 ${best.length} 個不同網路的訪客按對時按鈕後，都需要調整約 **${ms(median)}**（分:秒；+ 代表電台比網站快）。`,
    `・各回報的調整量：${best.map(r => ms(r.offset_s)).join("、")}`,
    `・回報時間：${ts(times[0])} ～ ${ts(times[times.length - 1])}`,
    `・對時時播放的影片：${names.join("、") || "（未知）"}`,
    span < 10 * 60000 ? `-# 這些回報集中在 ${Math.max(1, Math.round(span / 60000))} 分鐘內，也有可能是同一人刻意送出，請以實際電台為準。` : `-# 回報分散在不同時間，比較像是真的變動。`,
    `請看一下電台（是否重新開播、新增或調換影片），並記錄一筆新的開始時間。`,
  ].join("\n");
}
async function videoNames(env, ids) {
  const uniq = [...new Set(ids.filter(x => x != null))];
  try {
    const D = (await loadRadio(env)).D;
    return uniq.map(id => { const v = D.videos.find(x => x.id === id); return v ? `#${id} ${v.title.slice(0, 30)}` : `#${id}`; });
  } catch (e) { return uniq.map(id => `#${id}`); }
}

// ============================================================================================
// 6. Cleanup (YouTube API policy: data read without user login may be kept 30 days at most)
// ============================================================================================
async function cleanup(env) {
  await env.DB.prepare("DELETE FROM owner_messages WHERE published_at < ?").bind(new Date(Date.now() - 30 * DAY).toISOString()).run();
  await env.DB.prepare("DELETE FROM sync_reports WHERE at < ?").bind(Date.now() - 7 * DAY).run();
  await env.DB.prepare("DELETE FROM posts WHERE created_at < ?").bind(Date.now() - 2 * DAY).run();   // only needed while a translation may still arrive
}

// ============================================================================================
// Helpers
// ============================================================================================
async function getState(env, k) {
  const row = await env.DB.prepare("SELECT v FROM state WHERE k = ?").bind(k).first();
  return row ? row.v : null;
}
async function setState(env, k, v) {
  await env.DB.prepare("INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, v).run();
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}
// Public read-only API: any website or program may call it (CORS *). Short caching keeps repeated calls cheap.
async function publicApi(url, env) {
  const q = name => (url.searchParams.get(name) || "").trim();
  const out = (body, status = 200, maxAge = 15) => {
    const r = json(body, status);
    r.headers.set("Access-Control-Allow-Origin", "*");
    r.headers.set("Cache-Control", `public, max-age=${maxAge}`);
    return r;
  };
  try {
    switch (url.pathname.replace(/\/+$/, "")) {
      case "/api": return out(API_INDEX, 200, 3600);
      case "/api/now": return out(await apiNow(env));
      case "/api/next": {
        if (!q("song")) return out({ error: "missing ?song=" }, 400);
        const count = Math.min(10, Math.max(1, parseInt(q("count"), 10) || 3));
        const r = await apiNext(env, q("song"), count);
        return r ? out(r) : out({ error: "no song matches", query: q("song") }, 404);
      }
      case "/api/songs": return out(await apiSongs(env, q("q")), 200, 300);
      case "/api/list": return out(await apiList(env), 200, 60);
      case "/api/owner-messages": return out(await recentOwnerMessages(env, 30, 100), 200, 60);
      default: return out({ error: "unknown endpoint", see: "/api" }, 404, 3600);
    }
  } catch (e) {
    console.error("api failed:", e && e.stack || e);
    return out({ error: "could not read the radio data, try again later" }, 503, 0);
  }
}

// CORS for the site-only endpoint (/api/sync): lets only the website (SITE_ORIGIN) call it from a browser.
// SITE_ORIGIN may list several origins, comma-separated (e.g. the site plus http://localhost:8000 for local testing).
function cors(env, res, request) {
  const h = new Headers(res.headers), allowed = (env.SITE_ORIGIN || "").split(",").map(x => x.trim()), origin = request && request.headers.get("Origin");
  h.set("Access-Control-Allow-Origin", origin && allowed.includes(origin) ? origin : allowed[0]);
  h.set("Vary", "Origin");
  h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type");
  return new Response(res.body, { status: res.status, headers: h });
}
