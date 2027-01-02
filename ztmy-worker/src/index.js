// ZTMY TV helper Worker (Cloudflare Workers + D1)
//
// What it does
//  1. Reads the radio's live chat through the YouTube Data API (a streaming connection opened every minute, so a message
//     arrives within seconds) and keeps only messages written by the channel owner. Each new owner message is sent to
//     you as a Discord DM at once, then translated, stored in D1 and the translation added to the DM.
//  2. Discord slash command /recent: shows the latest owner messages (with translation) inside Discord.
//  3. GET /api/...: the public read-only API (schedule, songs, owner messages); see api.js and the README.
//  4. Once an hour: deletes owner messages older than 30 days (and any sync reports left from before v51).
//  5. Discord /subscribe and /unsubscribe: a server channel gets each owner message too (in the language chosen there).
//  6. Discord /webhook (bot owner only): the same, for a server that does not want the bot, through a webhook URL it gives.
//  7. Discord /remind: a DM a few minutes before a chosen song plays (once, or every time).
//  8. POST /observer/...: the maintainer's own observer page reports that the radio's content changed (a DM) and sends a
//     heartbeat; no heartbeat for 2 hours = a DM saying the observer stopped.
//  9. The observer's to-check list (points in long videos where a track start may be missing or wrong): kept here,
//     shown by the site's edit mode (GET /api/checks) and announced by DM a few minutes before each point plays.
//
// Secrets (set with `npx wrangler secret put NAME`): YT_API_KEY, DISCORD_TOKEN, GEMINI_API_KEY, DEEPL_API_KEY (optional),
// OBSERVER_TOKEN (the password the observer page sends)
// Settings: see [vars] in wrangler.toml

import { langOf, t as tr_, LANGS as BOT_LANGS, cmdNow, cmdNext, cmdList, autocompleteSongs, nextPlay, reminderText, when as playWhen, findSongs } from "./bot.js";
import { loadRadio, freshData, locate, nextAt, isSong, segLabel, partLabel } from "./radio.js";
import { pressStart, planInsert, planShift, planPut, planBack, entryAt, trialVerdict, trialProbeMs, sameLoop, changes, changePlaces, lateAt, lenOf, sumLen, LEN_MAX_S } from "./listplan.js";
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
    if (url.pathname.startsWith("/observer/")) return observerApi(request, env, url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" } });
    if (url.pathname === "/api/report" && request.method === "POST") return visitorReport(request, env);
    if (url.pathname === "/interactions" && request.method === "POST") return interactions(request, env);
    if (url.pathname.startsWith("/api") && request.method === "GET") return publicApi(url, env);
    if (url.pathname === "/") return new Response("ZTMY TV helper is running.");
    return new Response("Not found", { status: 404 });
  },

  // Each wakeup gets its own subrequest budget. Recipient data stays in D1.
  async queue(batch, env) {
    for (const message of batch.messages) {
      if (message.body === OUTBOX_WAKEUP) {
        const more = await drainOutbox(env);
        if (more && message.attempts <= 3) message.retry({ delaySeconds: 0 });
        else message.ack();
        continue;
      }
      const [first, ...later] = await sendReminders(env);
      // Keep short retries independent of a longer per-recipient rate limit.
      if (later.length) await env.REMINDER_QUEUE.sendBatch(later.map(delaySeconds => ({ body: 1, delaySeconds })));
      if (first == null) message.ack();
      else message.retry({ delaySeconds: first });
    }
  },

  // ---- Cron trigger: every minute ----
  async scheduled(event, env, ctx) {
    const minute = new Date(event.scheduledTime).getUTCMinutes();
    // The chat is read for most of the minute (a streaming connection); the other jobs run alongside it, not after it.
    ctx.waitUntil(Promise.all([
      run("pollChat", () => pollChat(env, event.scheduledTime + STREAM_S * 1000)),
      run("reminders", () => queueReminders(env)),
      (async () => {
        await run("retryTranslations", () => retryTranslations(env));
        await run("outbox", () => queueOutbox(env));
        await run("observerWatch", () => observerWatch(env));
        await run("checkReminders", () => checkReminders(env));
        await run("planWatch", () => planWatch(env));
        await run("viewers", () => viewersWatch(env, minute));
        if (minute === 0) await run("cleanup", () => cleanup(env));
      })(),
    ]));
  },
};

// One failing job must not stop the others; errors show up in `npx wrangler tail`.
async function run(name, job) {
  try { await job(); } catch (e) { console.error(name, "failed:", e && e.stack || e); }
}

// ============================================================================================
// 1. Live chat reading
// ============================================================================================
// liveChatMessages.streamList keeps a connection open and YouTube pushes each new message within seconds; it costs the
// same 5 quota units per call as one poll, so a connection held for most of every minute uses no more quota than
// polling once a minute (7,200 of the 10,000 daily units). If streaming fails, the minute falls back to one poll.
// Streaming is switched off for 6 hours (polling only, so the quota is not spent twice) when it looks broken: three
// times text arrived that could not be read, or the stream stayed silent while a check poll found new messages.
const STREAM_S = 50;                    // how long each minute's connection stays open
const STREAM_BAD_MAX = 3, STREAM_OFF_MS = 6 * 3600 * 1000;
async function pollChat(env, until = Date.now() + STREAM_S * 1000) {
  let chatId = await getState(env, "liveChatId");
  if (!chatId) {
    chatId = await findLiveChatId(env);
    if (!chatId) return console.log("The stream has no active live chat right now.");
    await setState(env, "liveChatId", chatId);
  }
  const off = +(await getState(env, "streamOffUntil")) || 0;
  if (Date.now() >= off && env.CHAT_STREAM !== "off") {
    let s = null;
    try { s = await streamChat(env, chatId, until); }
    catch (e) { console.log("streamList failed, polling instead:", e.message); }
    if (s && s.got) { await setState(env, "streamBad", "0"); await setState(env, "streamQuiet", "0"); return; }
    const offFor = async why => { await setState(env, "streamOffUntil", String(Date.now() + STREAM_OFF_MS)); await setState(env, "streamBad", "0"); await setState(env, "streamQuiet", "0"); console.log(why + ": polling only for 6 hours"); };
    if (s && s.bytes) {   // text arrived but none of it could be read
      const bad = (+(await getState(env, "streamBad")) || 0) + 1;
      await setState(env, "streamBad", String(bad));
      if (bad >= STREAM_BAD_MAX) await offFor("streamList sent unreadable text " + bad + " times");
    } else if (s) {       // silent: usually just a quiet chat, so only every third silent minute is checked with a poll
      const quiet = (+(await getState(env, "streamQuiet")) || 0) + 1;
      await setState(env, "streamQuiet", String(quiet));
      if (quiet % 3) return;
      if (await listChat(env, chatId)) await offFor("streamList stayed silent while the chat had new messages");
      return;
    }
  }
  await listChat(env, chatId);
}

// One poll (liveChatMessages.list).
async function listChat(env, chatId) {
  const token = await getState(env, "pageToken");
  const q = new URLSearchParams({ liveChatId: chatId, part: "snippet,authorDetails", maxResults: "2000", key: env.YT_API_KEY });
  if (token) q.set("pageToken", token);
  await ytSpend(env, 5);
  const r = await fetch(`${yt(env)}/liveChat/messages?${q}`);
  if (!r.ok) {
    // The chat id changes if the stream is restarted: forget it and look it up again next minute.
    if (r.status === 403 || r.status === 404) { await setState(env, "liveChatId", ""); await setState(env, "pageToken", ""); }
    throw new Error(`liveChat/messages ${r.status}: ${(await r.text()).slice(0, 300)}`);
  }
  return handleChatPage(env, await r.json());   // how many messages the page had
}

// A streaming connection until `until`. Returns { got: responses read, bytes: bytes received }.
// Over HTTP, streamList sends a JSON array piece by piece ("[{...},{...}"; it rejects alt=sse). Any complete top-level
// JSON object in the text is one response, so server-sent events ("data: {...}") would be read too.
async function streamChat(env, chatId, until) {
  const token = await getState(env, "pageToken");
  const q = new URLSearchParams({ liveChatId: chatId, part: "snippet,authorDetails", maxResults: "500", key: env.YT_API_KEY });
  if (token) q.set("pageToken", token);
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), Math.max(1000, until - Date.now()));
  let got = 0, bytes = 0;
  try {
    await ytSpend(env, 5);
    const r = await fetch(`${env.YT_STREAM_BASE || "https://youtube.googleapis.com/youtube/v3"}/liveChat/messages/stream?${q}`, { signal: ac.signal });
    if (!r.ok) throw new Error(`liveChat/messages/stream ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      const [objs, rest] = takeObjects(buf + dec.decode(value, { stream: true }));
      buf = rest;
      for (const o of objs) {
        if (o.error) throw new Error(`streamList error ${o.error.code}: ${o.error.message}`);
        got++;
        await handleChatPage(env, o);
        if (o.offlineAt) { ac.abort(); break; }   // the live stream ended
      }
    }
  } catch (e) {
    if (e.name !== "AbortError") throw e;   // the abort is the normal end of the minute
  } finally { clearTimeout(timer); }
  if (!got && bytes) console.log(`streamList sent ${bytes} bytes but no readable response`);
  return { got, bytes };
}

// Complete top-level JSON objects in `text`, and the unfinished rest to keep for the next piece.
export function takeObjects(text) {
  const out = []; let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"' && depth > 0) inStr = true;
    else if (c === "{") { if (!depth) start = i; depth++; }
    else if (c === "}" && depth) { if (!--depth) out.push(JSON.parse(text.slice(start, i + 1))); }
  }
  return [out, depth ? text.slice(start) : ""];
}

// One page of chat messages (from a poll or from the stream): keep the owner's messages, notify, translate.
async function handleChatPage(env, data) {
  // The channel account itself (isChatOwner), plus any extra accounts listed in WATCH_CHANNEL_IDS (e.g. a member's personal account).
  const extra = new Set((env.WATCH_CHANNEL_IDS || "").split(",").map(x => x.trim()).filter(Boolean));
  const owner = (data.items || []).filter(m => m.authorDetails && (m.authorDetails.isChatOwner || extra.has(m.authorDetails.channelId)) && m.snippet && m.snippet.displayMessage);
  for (const m of owner) {
    // INSERT OR IGNORE + the YouTube id as primary key: a message already stored is skipped (changes === 0).
    const res = await env.DB.prepare("INSERT OR IGNORE INTO owner_messages (id, published_at, author, avatar, text, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(m.id, m.snippet.publishedAt, m.authorDetails.displayName || "", m.authorDetails.profileImageUrl || null, m.snippet.displayMessage, Date.now()).run();
    if (!res.meta || !res.meta.changes) continue;
    const text = m.snippet.displayMessage, at = m.snippet.publishedAt, who = m.authorDetails.displayName, av = m.authorDetails.profileImageUrl || "";
    if (av) await setState(env, "ownerAvatar", av);   // for older rows stored before avatars were kept
    // The DM goes out first, with the original only; the translation is added to it a few seconds later
    // (or by retryTranslations() if every translator failed).
    const play = await playingThen(env, at);
    const dmId = await dm(env, ownerMessage(text, null, at, who, av, "zh-TW", play));
    await env.DB.prepare("UPDATE owner_messages SET dm_msg = ? WHERE id = ?").bind(dmId, m.id).run();
    const tr = needsTranslation(text) ? await translate(env, text) : {};   // {} = nothing to translate (emoji only)
    if (tr) {
      await env.DB.prepare("UPDATE owner_messages SET tr = ? WHERE id = ?").bind(JSON.stringify(tr), m.id).run();
      if (tr["zh-TW"]) await run("editDm", () => editDm(env, dmId, ownerMessage(text, tr, at, who, av, "zh-TW", play)));
    }
    await run("broadcast", () => broadcast(env, m.id));
  }
  // Only the other viewers' messages are dropped here: they are never stored.
  if (data.nextPageToken) await setState(env, "pageToken", data.nextPageToken);
  return (data.items || []).length;
}

async function findLiveChatId(env) {
  const q = new URLSearchParams({ part: "liveStreamingDetails", id: env.VIDEO_ID, key: env.YT_API_KEY });
  await ytSpend(env, 1);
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
  const { results } = await env.DB.prepare("SELECT id, published_at, author, avatar, text, dm_msg, tr_tries, created_at FROM owner_messages WHERE tr IS NULL AND tr_tries < ? AND created_at > ? ORDER BY created_at LIMIT 10")
    .bind(RETRY_AFTER_MIN.length, Date.now() - 2 * DAY).all();
  for (const m of results.filter(m => Date.now() - m.created_at >= RETRY_AFTER_MIN[m.tr_tries] * 60000).slice(0, 3)) {
    // (v77) One message's failure does not hold back the next.
    await run("late translation", async () => {
      const tr = await translate(env, m.text);
      if (!tr) return env.DB.prepare("UPDATE owner_messages SET tr_tries = tr_tries + 1 WHERE id = ?").bind(m.id).run();
      if (!await saveTranslation(env, m.id, tr) || !m.dm_msg) return;
      const av = m.avatar || await getState(env, "ownerAvatar") || "";
      await editDm(env, m.dm_msg, ownerMessage(m.text, tr, m.published_at, m.author, av, "zh-TW", await playingThen(env, m.published_at)));
    });
  }
}

// ============================================================================================
// 3. Discord: DMs and the /recent slash command
// ============================================================================================
async function discord(env, path, body, method = "POST", signal) {
  const r = await fetch(`${discordApi(env)}${path}`, {
    method, signal,
    headers: { "Content-Type": "application/json", Authorization: `Bot ${env.DISCORD_TOKEN}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const txt = await r.text(), e = new Error(`discord ${path} ${r.status}: ${txt.slice(0, 200)}`);
    e.status = r.status;
    try {
      const details = JSON.parse(txt);
      e.code = details.code;
      if (r.status === 429) { e.retryAfter = Number(details.retry_after); e.global = details.global === true; }
    } catch (x) {}
    throw e;
  }
  return r.json();
}
// Chat text is posted as typed, so "@everyone" or a role mention in it must never ping anyone
const NO_PINGS = { parse: [] };
const post = (env, ch, content) => discord(env, `/channels/${ch}/messages`, { content: content.slice(0, 2000), allowed_mentions: NO_PINGS });
// body: a whole message ({ content, embeds, allowed_mentions }), e.g. from ownerMessage()
const send = (env, ch, body, signal) => discord(env, `/channels/${ch}/messages`, body, "POST", signal);

async function dm(env, body) {
  let ch = await getState(env, "dmChannel");
  if (!ch) {   // a DM channel with the user is created once and remembered
    ch = (await discord(env, "/users/@me/channels", { recipient_id: env.NOTIFY_USER_ID })).id;
    await setState(env, "dmChannel", ch);
  }
  return (await (typeof body === "string" ? post(env, ch, body) : send(env, ch, body))).id;   // message id, to edit it later
}
async function editDm(env, messageId, body) {
  const ch = await getState(env, "dmChannel");
  if (ch) await discord(env, `/channels/${ch}/messages/${messageId}`, typeof body === "string" ? { content: body.slice(0, 2000) } : body, "PATCH");
}

// <t:unix:f> is a Discord timestamp: each reader sees it in their own time zone.
// Layout: who and when in Discord's small grey subtext (-#), the original as a small heading (### : larger and bold, the
// main thing; bold text inside a quote block hardly stands out with Japanese fonts), then the translation hidden behind a
// spoiler (||...||, tap to show) so only the Japanese shows at first; the translator's name stays outside it.
const mdEsc = s => String(s).replace(/([\\*_~`|>#-])/g, "\\$1");   // chat text is shown as typed, not as Discord markdown
// Only in the DM to the maintainer: what the schedule says was playing when the message was posted (same maths and
// 15 s live delay as the site), so it can be checked against the stream right away before "Playing then" is turned on.
// Written as on the site: a video with several parts by its title and then the part, one with a single song by the song.
async function playingThen(env, publishedAt) {
  try {
    const c = locate(await loadRadio(env), Date.parse(publishedAt)), v = c.v, k = c.fuzzy || !c.track?.name ? null : c.track;
    const part = k && (isSong(k) ? k.name + partLabel(k, "zh-TW") : segLabel(k.name, "zh-TW"));
    const what = v.tracks.length > 1 ? v.title + (part ? "｜" + part : "") : k && isSong(k) ? part : v.title;
    const ms = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    return `♪ 推算當時播放：#${v.id} ${what.slice(0, 300)}（${ms(c.within)} / ${ms(v.duration)}）`;
  } catch (e) { return ""; }
}
// An owner message as a Discord embed card, laid out like the YouTube chat: the avatar and the account name on top, the
// original as the card text, the translation in a field below (behind a spoiler, so only the Japanese shows at first;
// the translator's name in the field title), and the time as the card's timestamp (each reader sees their own time
// zone). foot: an extra line under the card (the DM's "Playing then"). Nothing is drawn as an image.
const okAvatar = u => /^https:\/\/[a-z0-9.-]+\.(ggpht|googleusercontent)\.com\//.test(u || "") ? u : undefined;
function ownerEmbed(text, tr, publishedAt, author, avatar, lang = "zh-TW", foot = "") {
  const e = { author: { name: String(author || "ACAね").slice(0, 256), icon_url: okAvatar(avatar) }, description: mdEsc(text).slice(0, 4000), color: 0x7fe0c8, timestamp: new Date(publishedAt).toISOString() };
  if (tr && tr[lang] && tr[lang] !== text) {
    const by = tr._by ? `（${TR_NAME[tr._by] || tr._by}）` : "";
    e.fields = [{ name: `🌐${by}`, value: String(tr[lang]).split("\n").map(x => x.trim() ? `||${mdEsc(x)}||` : "").join("\n").slice(0, 1024) }];
  }
  if (foot) e.footer = { text: foot.slice(0, 2048) };
  return e;
}
const ownerMessage = (...a) => ({ content: "", embeds: [ownerEmbed(...a)], allowed_mentions: NO_PINGS });

// ---- Server channels that subscribed with /subscribe ----
// Discord answers 403 / 404 when the bot was removed, lost its permissions or the channel was deleted: that subscription
// is then dropped, so it is not retried every minute. Other errors (Discord down, rate limit) leave it in place.
const GONE = e => e && (e.status === 403 || e.status === 404);
// Type 1 wakes reminders. Type 2 drains older broadcasts with its own invocation budget.
const OUTBOX_BATCH = 20, OUTBOX_WAKEUP = 2;
const OUTBOX_BUDGET_MS = 25000, OUTBOX_POST_MS = 10000;
// (v77) Limited retry (maintainer's decisions 2026-12-22). A 429 is not done: wait retry_after without using a try.
// A 5xx, timeout or lost reply may have been delivered:
// - A channel post is retried with its nonce, twice, about 1 and 2 minutes later (30 s, then the next Cron minute).
//   Discord only says it checks a nonce for "the past few minutes", so nothing is repeated more than OUTBOX_NONCE_MS after
//   the first post that may have landed, whatever delayed the retry (a pause, a 429, a backlog).
// - A webhook post has no nonce. It is marked before it is sent and only a 429 or 5xx reply opens it again, so one that
//   was interrupted (no reply, lost settlement, lost lease) is given up rather than sent twice.
// - An edit repeats a PATCH of the same message, so it is safe to retry longer.
// Other 4xx are given up at once. The hourly cleanup() removes rows older than a day.
const OUTBOX_RETRY_S = [30, 30], OUTBOX_EDIT_RETRY_S = [60, 120, 300, 600], OUTBOX_NONCE_MS = 180000;
// (v77) At most this many of a batch are rows tried before, so they and new rows cannot starve each other.
const OUTBOX_RETRY_ROWS = 10;
// (v77) OUTBOX_TRIP unknown results in a row from different destinations (1 right after a pause) pause every delivery,
// longer while it continues. After a pause a harmless GET is tried first, so an outage does not use up waiting messages.
const OUTBOX_PAUSE_S = [60, 120, 300, 600], OUTBOX_TRIP = 2;
// (v77) limited: 429, not done. unknown: 5xx, timeout or no reply, may have been done. rejected: any other 4xx.
const failure = e => e.status === 429 ? "limited" : !e.status || e.status >= 500 ? "unknown" : "rejected";
const retryAt = (e, seconds) => Date.now() + Math.max(1000, Math.ceil((Number.isFinite(e.retryAfter) ? e.retryAfter : seconds) * 1000));
// (v77) A channel post carries a nonce derived from its row. With enforce_nonce, Discord is expected to return the earlier
// message for a repeated nonce from the same author for a short time instead of posting again, which lowers the chance
// that a row resent after its settlement was lost is doubled. Webhooks have no such option.
async function outboxNonce(msgId, target) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(msgId + "\n" + target)));
  return "o" + Array.from(hash.slice(0, 12), b => b.toString(16).padStart(2, "0")).join("");
}
async function broadcast(env, msgId) {
  // Snapshot all destinations in one statement. Cron covers overflow or a failed wakeup.
  const added = await env.DB.prepare(`INSERT OR IGNORE INTO outbox (msg_id, target, lang, created_at)
    SELECT ?, target, lang, ? FROM (
      SELECT channel_id AS target, lang, 0 AS kind, created_at FROM subscriptions
      UNION ALL SELECT 'wh:' || id, lang, 1, created_at FROM webhooks
    ) ORDER BY kind, created_at, target`).bind(msgId, Date.now()).run();
  if (added.meta.changes) await env.REMINDER_QUEUE.send(OUTBOX_WAKEUP);
}

async function queueOutbox(env) {
  // A busy drain already owns the work. Avoid spending another Queue signal on it.
  // (v77) Only rows that are due, and not while deliveries are paused. The state check comes first so that a lease or a
  // pause answers without scanning the outbox.
  // 'outboxHold' is set only by rollback-008.sql and removed only by resume-008.sql, which waits for the time written here:
  // it shows that this version, and not an older one that would post queued edits as new messages, is the one running.
  const now = Date.now();
  const [, pending] = await env.DB.batch([
    env.DB.prepare("UPDATE state SET v=? WHERE k='outboxHold'").bind(String(now)),
    env.DB.prepare(`SELECT 1 AS due
    WHERE NOT EXISTS (SELECT 1 FROM state WHERE k='outboxHold')
      AND NOT EXISTS (SELECT 1 FROM state WHERE k IN ('outboxLease','outboxPause') AND CAST(v AS INTEGER)>?)
      AND (EXISTS (SELECT 1 FROM outbox o JOIN owner_messages m ON m.id = o.msg_id WHERE o.next_at > 0 AND o.next_at <= ?)
        OR EXISTS (SELECT 1 FROM outbox o JOIN owner_messages m ON m.id = o.msg_id WHERE o.next_at = 0))`)
      .bind(now, now)
  ]);
  if (pending.results.length) await env.REMINDER_QUEUE.send(OUTBOX_WAKEUP);
}

async function drainOutbox(env) {
  const now = Date.now(), deadline = now + OUTBOX_BUDGET_MS;
  // A single expiring lease serializes drains without writing a lease per destination.
  const lease = (now + 45000) + ":" + crypto.randomUUID();
  // (v77) Not while deliveries are paused or on hold.
  const lock = await env.DB.prepare(`INSERT INTO state (k,v) SELECT 'outboxLease', ?
      WHERE NOT EXISTS (SELECT 1 FROM state WHERE k='outboxHold' OR (k='outboxPause' AND CAST(v AS INTEGER) > ?))
    ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE CAST(state.v AS INTEGER) <= ?`).bind(lease, now, now).run();
  if (!lock.meta.changes) return false;
  // (v77) A pause, or its end, goes out with the release, in the same call.
  const carry = [];
  try {
    return await deliverOutbox(env, deadline, lease, carry);
  } finally {
    await env.DB.batch([...carry, env.DB.prepare("UPDATE state SET v='0' WHERE k='outboxLease' AND v=?").bind(lease)]);
  }
}

async function deliverOutbox(env, deadline, lease, carry) {
  const now = Date.now();
  // (v77) First the retries that are due, longest due first, through an index that holds only rows tried before; then new
  // rows (next_at = 0) in rowid order, which is the order they were added: the table is read in its own order, with no
  // sort and no index to write for them (an entry would cost a D1 row written per insert and per delete).
  const claim = `SELECT o.msg_id, o.target, o.lang, o.tries, o.next_at, o.discord_msg, o.tried_at,
      m.text, m.published_at, m.author,
      COALESCE(NULLIF(m.avatar,''), (SELECT v FROM state WHERE k = 'ownerAvatar'), '') AS avatar,
      (SELECT v FROM state WHERE k = 'outboxPause') AS pause
    FROM outbox o JOIN owner_messages m ON m.id = o.msg_id`;
  const claimed = (await env.DB.prepare(`SELECT * FROM (${claim} WHERE o.next_at > 0 AND o.next_at <= ? ORDER BY o.next_at LIMIT ?)
    UNION ALL SELECT * FROM (${claim} WHERE o.next_at = 0 ORDER BY o.rowid LIMIT ?) LIMIT ?`)
    .bind(now, OUTBOX_RETRY_ROWS, OUTBOX_BATCH, OUTBOX_BATCH).all()).results;
  // (v77) Then in turn, a new row first: when answers are slow there is time for only two, and both kinds must move.
  const fresh = claimed.filter(r => !r.next_at), due = claimed.filter(r => r.next_at), rows = [];
  while (fresh.length || due.length) rows.push(...fresh.splice(0, 1), ...due.splice(0, 1));
  // (v77) "until:level" of the last pause. Right after one, a single unknown result pauses again, for longer.
  let level = Number(String(rows[0]?.pause || "").split(":")[1]) || 0;
  const held = "EXISTS (SELECT 1 FROM state WHERE k='outboxLease' AND v=?)";
  const pause = (ms, next) => carry.push(env.DB.prepare(`INSERT INTO state (k, v) SELECT 'outboxPause', ? WHERE ${held}
    ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind((Date.now() + ms) + ":" + next, lease));
  // (v77) Still paused for unknown results: ask Discord something harmless before risking a message on it.
  if (level) {
    try { await discord(env, "/users/@me", undefined, "GET", AbortSignal.timeout(OUTBOX_POST_MS)); }
    catch (e) {
      const kind = failure(e);
      if (kind === "limited") { pause(retryAt(e, 1) - Date.now(), level); return false; }
      if (kind === "unknown") { pause(OUTBOX_PAUSE_S[Math.min(level, OUTBOX_PAUSE_S.length - 1)] * 1000, level + 1); return false; }
    }
  }
  let pending, unknown = 0, failing = null, resumed = false, more = false;
  // Flush one delivery together with the next destination lookup, including the last delivery on exit.
  async function flush(next) {
    const statements = [];
    if (pending) {
      const { row, post, prune, sent, retry, stale } = pending;
      const toEdit = "UPDATE outbox SET discord_msg=?, tries=0, next_at=0, tried_at=NULL";
      // (v77) A row is a POST (discord_msg NULL) or an edit of that message; the two never settle each other.
      const key = "msg_id=? AND target=? AND discord_msg IS ?", keys = [row.msg_id, row.target, row.discord_msg];
      // (v77) A confirmed delivery settles even after the lease was lost: leaving it would let the next holder send it again.
      // Anything else (failed, unknown, destination gone, retry time) is still settled only by the lease holder, so a
      // stale drain cannot overrule what the current holder decides for that row.
      if (stale) {
        statements.push(env.DB.prepare(`${toEdit} WHERE ${key}`).bind(stale, ...keys));
      } else if (post) {
        // Posted without a translation. In one transaction: remember the message for saveTranslation(), or, when the
        // translation was saved meanwhile, (v77) keep the row as an edit of it, sent by the next wakeup like any other.
        statements.push(env.DB.prepare(`${toEdit} WHERE ${key} AND EXISTS (SELECT 1 FROM owner_messages WHERE id=? AND tr IS NOT NULL)`)
          .bind(post.id, ...keys, row.msg_id));
        statements.push(env.DB.prepare(`INSERT OR REPLACE INTO posts (msg_id, channel_id, discord_msg, lang, created_at)
          SELECT id, ?, ?, ?, ? FROM owner_messages WHERE id=? AND tr IS NULL`)
          .bind(row.target, post.id, row.lang, Date.now(), row.msg_id));
        statements.push(env.DB.prepare(`DELETE FROM outbox WHERE ${key}`).bind(...keys));
      } else if (sent) {
        statements.push(env.DB.prepare(`DELETE FROM outbox WHERE ${key}`).bind(...keys));
      } else if (retry) {
        statements.push(env.DB.prepare(`UPDATE outbox SET tries=?, next_at=?, tried_at=? WHERE ${key} AND ${held}`)
          .bind(retry.tries, retry.at, retry.triedAt, ...keys, lease));
      } else {
        statements.push(env.DB.prepare(`DELETE FROM outbox WHERE ${key} AND ${held}`).bind(...keys, lease));
      }
      if (prune) statements.push(prune);
    }
    if (next) {
      const hook = next.target.startsWith("wh:");
      const destination = hook ? "SELECT url FROM webhooks WHERE id=?" : "SELECT 1 FROM subscriptions WHERE channel_id=?";
      // (v77) Marked before it is sent; see OUTBOX_RETRY_S.
      if (hook && !next.discord_msg && !next.tried_at) statements.push(env.DB.prepare(`UPDATE outbox SET tried_at=?
        WHERE msg_id=? AND target=? AND discord_msg IS NULL AND ${held}`).bind(Date.now(), next.msg_id, next.target, lease));
      // (v77) In the same statement: the row is still queued (no other drain settled it) and this drain still holds the lease.
      statements.push(env.DB.prepare(`SELECT tr, (${destination}) AS active,
          EXISTS (SELECT 1 FROM outbox WHERE msg_id=? AND target=? AND discord_msg IS ?) AS queued,
          EXISTS (SELECT 1 FROM state WHERE k='outboxLease' AND v=?) AS leased
        FROM owner_messages WHERE id=?`)
        .bind(hook ? next.target.slice(3) : next.target, next.msg_id, next.target, next.discord_msg, lease, next.msg_id));
    }
    if (!statements.length) return;
    const result = await env.DB.batch(statements);
    // An edit row was made: this wakeup asks for another.
    if ((pending?.post || pending?.stale) && result[0].meta.changes) more = true;
    pending = null;
    return next && result.at(-1).results[0];
  }
  for (const row of rows) {
    if (deadline - Date.now() < OUTBOX_POST_MS) {
      await flush();
      return true;
    }
    const current = await flush(row);
    // (v77) Another drain took the lease (clock skew between machines): its holder continues; this one stops without posting.
    if (current && !current.leased) return false;
    const remaining = deadline - Date.now();
    // (v77) An edit row is a PATCH of a message already posted, with the translation it was waiting for.
    const edit = row.discord_msg, hook = row.target.startsWith("wh:");
    if (remaining <= 0) {
      // (v77) A webhook post that was marked but not sent is opened again.
      if (hook && !edit && !row.tried_at) {
        pending = { row, retry: { tries: row.tries, at: row.next_at, triedAt: null } };
        await flush();
      }
      return true;
    }
    // (v77) Already settled by an earlier drain whose settlement arrived late.
    if (current && !current.queued) continue;
    pending = { row };
    if (!current?.active) continue;
    if (edit && !current.tr) continue;
    // (v77) It may have been delivered already, and repeating it is no longer safe.
    if (!edit && row.tried_at && (hook || Date.now() > row.tried_at + OUTBOX_NONCE_MS)) {
      console.error("broadcast delivery given up", hook ? "webhook" : "channel", row.tries);
      continue;
    }
    const url = hook ? current.active : null, triedAt = row.tried_at || Date.now();
    const tr = current.tr ? JSON.parse(current.tr) : null;
    let body = ownerMessage(row.text, tr, row.published_at, row.author, row.avatar, row.lang);
    if (!url && !edit) body = { ...body, nonce: await outboxNonce(row.msg_id, row.target), enforce_nonce: true };
    try {
      const signal = AbortSignal.timeout(Math.min(OUTBOX_POST_MS, remaining));
      let post;
      if (edit && url) await hookPost(url, body, "PATCH", edit, signal);
      else if (edit) await discord(env, `/channels/${row.target}/messages/${edit}`, body, "PATCH", signal);
      else post = url ? await hookPost(url, body, "POST", "", signal) : await send(env, row.target, body, signal);
      unknown = level = 0;
      failing = null;
      if (rows[0].pause && !resumed) {
        resumed = true;
        carry.push(env.DB.prepare(`DELETE FROM state WHERE k='outboxPause' AND ${held}`).bind(lease));
      }
      // (v77) The nonce brought back an earlier post of this row that has no translation (its settlement was lost before
      // the translation arrived), or the reply does not show one: that message becomes an edit instead of a second message.
      const stale = !url && !edit && body.embeds[0].fields && !post.embeds?.[0]?.fields?.length;
      if (stale) pending = { row, stale: post.id };
      else if (!edit && current.tr === null) pending = { row, post };
      else pending = { row, sent: true };
    } catch (e) {
      const kind = failure(e);
      // (v77) Any answer from Discord breaks a run of unknown results.
      if (kind !== "unknown") { unknown = 0; failing = null; }
      if (!edit && url && (e.status === 404 || e.status === 401)) {
        pending.prune = env.DB.prepare("DELETE FROM webhooks WHERE id = ? AND url = ?").bind(row.target.slice(3), url);
      } else if (!edit && !url && GONE(e)) {
        pending.prune = env.DB.prepare("DELETE FROM subscriptions WHERE channel_id = ?").bind(row.target);
      } else if (kind === "limited") {
        // (v77) Not done: wait as long as Discord asks, without using a try. A global limit pauses every delivery.
        pending.retry = { tries: row.tries, at: retryAt(e, 1), triedAt: url ? null : row.tried_at };
        if (e.global) {
          pause(pending.retry.at - Date.now(), level);
          await flush();
          return false;
        }
      } else if (kind === "unknown") {
        console.error("broadcast delivery unknown", e.status || "network", row.tries);
        const steps = edit ? OUTBOX_EDIT_RETRY_S : OUTBOX_RETRY_S;
        // (v77) A webhook post without any reply may have been delivered and has no nonce, so it is not sent again.
        if (row.tries < steps.length && (edit || !url || e.status)) {
          pending.retry = { tries: row.tries + 1, at: Date.now() + steps[row.tries] * 1000, triedAt: edit || url ? null : triedAt };
        }
        // (v77) Unknown results in a row mean Discord is struggling: pause, longer each time it is still failing.
        if (row.target !== failing) unknown++;
        failing = row.target;
        if (unknown >= (level ? 1 : OUTBOX_TRIP)) {
          pause(OUTBOX_PAUSE_S[Math.min(level, OUTBOX_PAUSE_S.length - 1)] * 1000, level + 1);
          await flush();
          return false;
        }
      } else console.error("broadcast delivery rejected", e.status);
    }
  }
  await flush();
  return more;
}
// Webhooks: a URL that lets anyone holding it post in one channel, so it is kept only in the database and never shown in full.
// ?wait=true makes Discord return the message, whose id is needed to add a late translation.
async function hookPost(url, body, method = "POST", messageId = "", signal) {
  if (typeof body === "string") body = { content: body.slice(0, 2000), allowed_mentions: NO_PINGS };
  const r = await fetch(messageId ? `${url}/messages/${messageId}` : `${url}?wait=true`, {
    method, signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, ...(method === "POST" ? { username: "ZTMY TV Tracker" } : {}) }),
  });
  if (!r.ok) {
    const txt = await r.text(), e = new Error(`webhook ${r.status}: ${txt.slice(0, 200)}`);
    e.status = r.status;
    // (v77) Same rate-limit details as discord().
    try {
      const details = JSON.parse(txt);
      e.code = details.code;
      if (r.status === 429) { e.retryAfter = Number(details.retry_after); e.global = details.global === true; }
    } catch (x) {}
    throw e;
  }
  return r.json();
}
// A translation that arrived late is saved and added to the messages already posted in those channels.
// (v77) In one transaction with it, those messages become queued edits (a PATCH of each, retried by the outbox drain): the
// translation is never saved without them, and one Cron run never sends one request per destination. queueOutbox() wakes
// the drain in the same Cron run. A mapping is dropped only once its edit is queued. false: it was already translated.
async function saveTranslation(env, msgId, tr) {
  const [saved] = await env.DB.batch([
    env.DB.prepare("UPDATE owner_messages SET tr = ? WHERE id = ? AND tr IS NULL").bind(JSON.stringify(tr), msgId),
    env.DB.prepare(`INSERT OR IGNORE INTO outbox (msg_id, target, lang, created_at, discord_msg)
      SELECT msg_id, channel_id, lang, ?, discord_msg FROM posts WHERE msg_id = ?`).bind(Date.now(), msgId),
    env.DB.prepare(`DELETE FROM posts WHERE msg_id = ? AND EXISTS (SELECT 1 FROM outbox o
      WHERE o.msg_id = posts.msg_id AND o.target = posts.channel_id AND o.discord_msg = posts.discord_msg)`).bind(msgId),
  ]);
  return saved.meta.changes > 0;
}
// /subscribe and /unsubscribe. Only members who can manage channels see them (set in register-commands.mjs); checked here too.
// (v73) A server's first /subscribe is a request: the bot owner gets a DM with Approve / Reject buttons, and only an
// approved server can subscribe channels (at most GUILD_MAX_CH each). The owner's own requests are approved at once.
const MANAGE_CHANNELS = 16n, GUILD_MAX_CH = 3;
const userOf = i => i.member?.user?.id || i.user?.id || "";
async function cmdSubscribe(env, i, L, lang) {
  if (!i.guild_id) return tr_(L, "guildOnly");
  if (!((BigInt(i.member?.permissions || "0") & MANAGE_CHANNELS) === MANAGE_CHANNELS)) return tr_(L, "needManage");
  lang = BOT_LANGS.includes(lang) ? lang : "zh-TW";
  let g = await env.DB.prepare("SELECT status FROM guilds WHERE guild_id = ?").bind(i.guild_id).first();
  if (!g && userOf(i) === env.NOTIFY_USER_ID) {
    const gi = await guildInfo(env, i.guild_id);
    await env.DB.prepare("INSERT INTO guilds (guild_id, status, name, members, requested_by, created_at, decided_at) VALUES (?, 'approved', ?, ?, ?, ?, ?)").bind(i.guild_id, gi.name, gi.members, userOf(i), Date.now(), Date.now()).run();
    g = { status: "approved" };
  }
  if (!g) return requestGuild(env, i, L, lang);
  if (g.status === "pending") return tr_(L, "subPending");
  if (g.status !== "approved") return tr_(L, "subDenied");
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE guild_id = ? AND channel_id <> ?").bind(i.guild_id, i.channel_id).first()).n;
  if (n >= GUILD_MAX_CH) return tr_(L, "subLimit", { n: GUILD_MAX_CH });
  // Post the confirmation first: if the bot cannot write here, nothing is saved and the person is told why.
  try { await post(env, i.channel_id, tr_(lang, "subHello")); }
  catch (e) { return GONE(e) ? tr_(L, "subNoAccess") : tr_(L, "subFail"); }
  await env.DB.prepare("INSERT OR REPLACE INTO subscriptions (channel_id, guild_id, lang, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(i.channel_id, i.guild_id, lang, userOf(i), Date.now()).run();
  return tr_(L, "subDone", { lang: LANG_NAME[lang] });
}
// The request: a notice in the channel (which also proves the bot can post there), then the owner's DM with buttons.
async function requestGuild(env, i, L, lang) {
  try { await post(env, i.channel_id, tr_(lang, "subReqHello")); }
  catch (e) { return GONE(e) ? tr_(L, "subNoAccess") : tr_(L, "subFail"); }
  const { name, members } = await guildInfo(env, i.guild_id);
  await env.DB.prepare("INSERT OR REPLACE INTO guilds (guild_id, status, name, members, requested_by, channel_id, lang, created_at) VALUES (?, 'pending', ?, ?, ?, ?, ?, ?)")
    .bind(i.guild_id, name, members, userOf(i), i.channel_id, lang, Date.now()).run();
  const who = i.member?.user ? (i.member.user.global_name || i.member.user.username || "") : "";
  const text = `📨 **伺服器申請訂閱 ACAね in chat**\n伺服器：**${mdEsc(name || "（讀不到名稱）")}**（${members ?? "?"} 人）\nID：\`${i.guild_id}\`\n申請人：${mdEsc(who)} <@${userOf(i)}>\n頻道：<#${i.channel_id}>\n翻譯語言：${LANG_NAME[lang]}`;
  try {
    const id = await dm(env, { content: text, allowed_mentions: NO_PINGS, components: guildButtons(i.guild_id) });
    await env.DB.prepare("UPDATE guilds SET request_dm = ? WHERE guild_id = ?").bind(id, i.guild_id).run();
  } catch (e) { console.error("request DM failed:", e.message); }
  return tr_(L, "subAsk");
}
// The server name and approximate member count, for the owner's list (empty when Discord does not answer).
async function guildInfo(env, id) {
  try { const gi = await discord(env, `/guilds/${id}?with_counts=true`, undefined, "GET"); return { name: gi.name || "", members: gi.approximate_member_count ?? null }; }
  catch (e) { console.error("guild info failed:", e.message); return { name: "", members: null }; }
}
const guildButtons = id => [{ type: 1, components: [
  { type: 2, style: 3, label: "同意", custom_id: "gok:" + id },
  { type: 2, style: 4, label: "拒絕", custom_id: "gno:" + id },
] }];
// The owner pressed Approve or Reject in that DM (or used /servers approve | revoke).
async function decideGuild(env, guildId, ok) {
  const g = await env.DB.prepare("SELECT * FROM guilds WHERE guild_id = ?").bind(guildId).first();
  if (!g) return "找不到這個伺服器的申請。";
  await env.DB.prepare("UPDATE guilds SET status = ?, decided_at = ? WHERE guild_id = ?").bind(ok ? "approved" : (g.status === "approved" ? "revoked" : "rejected"), Date.now(), guildId).run();
  const label = `**${mdEsc(g.name || guildId)}**`;
  if (!ok) {
    const n = (await env.DB.prepare("DELETE FROM subscriptions WHERE guild_id = ?").bind(guildId).run()).meta?.changes || 0;
    if (g.status === "pending" && g.channel_id) try { await post(env, g.channel_id, tr_(g.lang || "zh-TW", "subRejected")); } catch (e) {}
    return g.status === "approved" ? `已撤銷 ${label}，取消了 ${n} 個頻道的訂閱。` : `已拒絕 ${label}。`;
  }
  if (g.status === "approved") return `${label} 已經是同意的狀態。`;
  // The channel it asked from is subscribed now, unless it already has the maximum.
  let note = "";
  if (g.channel_id) {
    const lang = g.lang || "zh-TW";
    try {
      await post(env, g.channel_id, tr_(lang, "subApproved") + "\n" + tr_(lang, "subHello"));
      await env.DB.prepare("INSERT OR REPLACE INTO subscriptions (channel_id, guild_id, lang, created_by, created_at) VALUES (?, ?, ?, ?, ?)").bind(g.channel_id, guildId, lang, g.requested_by || "", Date.now()).run();
      note = `，頻道 <#${g.channel_id}> 已開始訂閱`;
    } catch (e) { note = "，但 Bot 已經不能在申請的頻道發言（對方要再用一次 /subscribe）"; }
  }
  return `已同意 ${label}${note}。`;
}
async function cmdUnsubscribe(env, i, L) {
  if (!i.guild_id) return tr_(L, "guildOnly");
  if (!((BigInt(i.member?.permissions || "0") & MANAGE_CHANNELS) === MANAGE_CHANNELS)) return tr_(L, "needManage");
  const r = await env.DB.prepare("DELETE FROM subscriptions WHERE channel_id = ?").bind(i.channel_id).run();
  return tr_(L, r.meta && r.meta.changes ? "unsubDone" : "unsubNone");
}
// /servers list | approve | revoke: bot owner only.
const ST_NAME = { pending: "⏳ 等待中", approved: "✅ 同意", rejected: "❌ 拒絕", revoked: "🚫 撤銷" };
async function cmdServers(env, i, L) {
  if (userOf(i) !== env.NOTIFY_USER_ID) return tr_(L, "ownerOnly");
  const sub = (i.data.options || [])[0] || {}, id = String((sub.options || []).find(x => x.name === "id")?.value || "").trim();
  if (sub.name === "approve") return decideGuild(env, id, true);
  if (sub.name === "revoke") return decideGuild(env, id, false);
  const rows = (await env.DB.prepare("SELECT g.guild_id, g.status, g.name, g.members, (SELECT COUNT(*) FROM subscriptions s WHERE s.guild_id = g.guild_id) AS ch FROM guilds g ORDER BY g.status = 'pending' DESC, g.created_at").all()).results;
  // Servers without a name (approved by migrate-006.sql before v73): ask Discord once, at most 10 per list, and keep it.
  for (const g of rows.filter(g => !g.name).slice(0, 10)) {
    const gi = await guildInfo(env, g.guild_id);
    if (!gi.name) continue;
    await env.DB.prepare("UPDATE guilds SET name = ?, members = ? WHERE guild_id = ?").bind(gi.name, gi.members, g.guild_id).run();
    Object.assign(g, gi);
  }
  const dms = (await env.DB.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE guild_id IS NULL").first()).n;
  // Every server the bot is in (one request, up to 200), so servers that only use /now, /next etc. show too.
  let all = null;
  try { all = await discord(env, "/users/@me/guilds?with_counts=true&limit=200", undefined, "GET"); }
  catch (e) { console.error("guild list failed:", e.message); }
  const inBot = all && new Set(all.map(g => g.id));
  const lines = rows.map(g => `• ${ST_NAME[g.status] || g.status}　**${mdEsc(g.name || "—")}**（${g.members ?? "?"} 人）\`${g.guild_id}\`　${g.ch} 個頻道${inBot && !inBot.has(g.guild_id) ? "　（Bot 已不在）" : ""}`);
  let out = lines.length ? "🗂 申請過訂閱的伺服器：\n" + lines.join("\n") : "還沒有任何伺服器申請訂閱。";
  if (all) {
    const asked = new Set(rows.map(g => g.guild_id)), rest = all.filter(g => !asked.has(g.id));
    const more = rest.slice(0, 25).map(g => `• **${mdEsc(g.name || "—")}**（${g.approximate_member_count ?? "?"} 人）\`${g.id}\``);
    out += `\n\n🤖 Bot 所在的伺服器共 ${all.length} 個${all.length >= 200 ? "（可能更多，只查前 200 個）" : ""}；沒申請訂閱、只用查詢指令的 ${rest.length} 個：`
      + (more.length ? "\n" + more.join("\n") : "無") + (rest.length > 25 ? `\n…另外 ${rest.length - 25} 個` : "");
  } else out += "\n\n（向 Discord 查 Bot 所在的伺服器失敗）";
  return out + `\n\n私訊訂閱（/follow）：${dms} 人`;
}
// /follow and /unfollow: anyone gets ACAね's messages as a DM. One subscription per person: a second /follow changes
// its language. The DM channel id is the subscription's channel_id, guild_id stays NULL.
async function cmdFollow(env, i, L, lang) {
  const user = userOf(i);
  lang = BOT_LANGS.includes(lang) ? lang : L;
  let ch;
  try { ch = await dmChannel(env, user); await post(env, ch, tr_(lang, "folHello", { lang: LANG_NAME[lang] })); }
  catch (e) { return tr_(L, e.code === 50007 || GONE(e) ? "folNoDm" : "subFail"); }
  await env.DB.prepare("DELETE FROM subscriptions WHERE guild_id IS NULL AND created_by = ?").bind(user).run();
  await env.DB.prepare("INSERT OR REPLACE INTO subscriptions (channel_id, guild_id, lang, created_by, created_at) VALUES (?, NULL, ?, ?, ?)").bind(ch, lang, user, Date.now()).run();
  return tr_(L, "folDone", { lang: LANG_NAME[lang] });
}
async function cmdUnfollow(env, i, L) {
  const r = await env.DB.prepare("DELETE FROM subscriptions WHERE guild_id IS NULL AND created_by = ?").bind(userOf(i)).run();
  return tr_(L, r.meta && r.meta.changes ? "unfolDone" : "unfolNone");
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

// ============================================================================================
// /remind: a DM a few minutes before a song plays
// ============================================================================================
const REMIND_LEAD_MIN = 5, REMIND_LEAD_MAX = 120, REMIND_MAX = 10;   // default and longest warning (minutes), reminders per person
async function cmdRemind(env, i, L) {
  const user = i.member?.user?.id || i.user?.id, sub = (i.data.options || [])[0] || {}, o = name => (sub.options || []).find(x => x.name === name)?.value;
  if (sub.name === "add") {
    if (await schedulePaused(env)) return tr_(L, "paused");   // (12-13) no reminder from a list that is changing
    const R = await loadRadio(env), name = findSongs(R, String(o("song") || ""))[0];
    if (!name) return tr_(L, "notFound", { q: mdEsc(String(o("song") || "").slice(0, 50)) });
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM reminders WHERE user_id = ?").bind(user).first()).n;
    if (n >= REMIND_MAX) return tr_(L, "remLimit", { n: REMIND_MAX });
    const lead = Math.min(REMIND_LEAD_MAX, Math.max(1, parseInt(o("minutes"), 10) || REMIND_LEAD_MIN));   // minutes before; the person may choose
    const np = nextPlay(R, name, Date.now() + lead * 60000);   // the first play that still leaves time for the warning
    if (!np) return tr_(L, "notFound", { q: mdEsc(name) });
    const repeat = o("repeat") === true;
    const r = await env.DB.prepare("INSERT INTO reminders (user_id, song, lang, lead_min, repeat, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(user, name, L, lead, repeat ? 1 : 0, Math.round(np.at) - lead * 60000, Date.now()).run();
    return tr_(L, "remAdded", { id: r.meta.last_row_id, s: name, when: playWhen(np.at), m: lead, rep: tr_(L, repeat ? "remRepeat" : "remOnce") });
  }
  if (sub.name === "remove") {
    const id = parseInt(String(o("id") || "").replace(/\D/g, ""), 10) || 0;
    const r = await env.DB.prepare("DELETE FROM reminders WHERE id = ? AND user_id = ?").bind(id, user).run();
    return tr_(L, r.meta && r.meta.changes ? "remRemoved" : "remNotFound", { id });
  }
  const rows = (await env.DB.prepare("SELECT id, song, repeat, next_at, lead_min FROM reminders WHERE user_id = ? ORDER BY next_at").bind(user).all()).results;
  return rows.length ? tr_(L, "remList") + "\n" + rows.map(x => tr_(L, "remRow", { id: x.id, s: mdEsc(x.song), when: playWhen(x.next_at + x.lead_min * 60000), rep: x.repeat ? tr_(L, "remRowRep") : "" })).join("\n") : tr_(L, "remNone");
}
// Two waves of three deliveries. Even a cold DM needs at most two Discord requests.
const REMINDER_BATCH = 6, REMINDER_PARALLEL = 3, REMINDER_LEASE_MS = 45000;
const REMINDER_LOOKAHEAD_MS = 60000, REMINDER_SCAN_LIMIT = 600, QUEUE_BATCH_LIMIT = 100;
const REMINDER_EARLY_MS = 3000;
async function queueReminders(env) {
  const now = Date.now();
  const { results } = await env.DB.prepare(`SELECT next_at FROM reminders
    WHERE next_at <= ? AND lease_until <= ? ORDER BY next_at, id LIMIT ?`)
    .bind(now + REMINDER_LOOKAHEAD_MS, now, REMINDER_SCAN_LIMIT).all();
  if (!results.length || await schedulePaused(env)) return;
  // One wakeup covers at most one claim, with all rows due by that same wakeup.
  let i = 0;
  while (i < results.length) {
    const sentAt = Date.now(), messages = [];
    while (i < results.length && messages.length < QUEUE_BATCH_LIMIT) {
      const delaySeconds = Math.max(0, Math.ceil((results[i].next_at - sentAt) / 1000));
      const cutoff = sentAt + delaySeconds * 1000;
      const limit = Math.min(i + REMINDER_BATCH, results.length);
      do { i++; } while (i < limit && results[i].next_at <= cutoff);
      messages.push(delaySeconds ? { body: 1, delaySeconds } : { body: 1 });
    }
    await env.REMINDER_QUEUE.sendBatch(messages);
  }
}

async function sendReminders(env) {
  if (await schedulePaused(env)) return [];
  const R = await loadRadio(env), now = Date.now();
  // Claim and read in one statement. A later owner has a strictly later expiry.
  const due = (await env.DB.prepare(`UPDATE reminders SET lease_until = ? WHERE id IN
    (SELECT id FROM reminders WHERE next_at <= ? AND lease_until <= ? ORDER BY next_at, id LIMIT ?)
    RETURNING *`).bind(now + REMINDER_LEASE_MS, now, now, REMINDER_BATCH).all()).results;
  const retryAt = [];
  for (let i = 0; i < due.length; i += REMINDER_PARALLEL) {
    const wave = due.slice(i, i + REMINDER_PARALLEL);
    const results = await Promise.allSettled(wave.map(x => deliverReminder(env, R, x)));
    for (const result of results) {
      // A database failure leaves only that row leased. The next cron can reclaim it.
      if (result.status === "rejected") {
        console.error("reminder delivery interrupted");
        retryAt.push(now + REMINDER_LEASE_MS);
      } else if (result.value) retryAt.push(result.value);
    }
  }
  // A shared wakeup can arrive between two deadlines less than a second apart.
  // Check after delivery so the lookup cannot interrupt work already claimed.
  const through = due.length ? Math.max(...due.map(row => row.next_at)) + 999 : now + REMINDER_EARLY_MS;
  if (due.length === REMINDER_BATCH) {
    // An expired lease or a new row can displace a timer's intended work.
    // Share one follow-up per second across consumers looking at the same backlog.
    const end = Date.now();
    const rescue = await env.DB.prepare(`INSERT INTO state (k, v)
      SELECT 'reminderCatchup', ? WHERE EXISTS (
        SELECT 1 FROM reminders WHERE next_at <= ? AND lease_until <= ?)
      ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(state.v AS INTEGER) <= ?`)
      .bind(String(end), Math.max(end, through), end, end - 1000).run();
    if (rescue.meta.changes) retryAt.push(end + 1000);
  } else if (through > now) {
    const near = await env.DB.prepare(`SELECT next_at FROM reminders
      WHERE next_at > ? AND next_at <= ? AND lease_until <= ? ORDER BY next_at LIMIT 1`)
      .bind(now, through, now).first();
    if (near) retryAt.push(near.next_at);
  }
  // Cron covers longer waits. Coalesce matching delays after both waves have finished.
  const end = Date.now();
  const delays = retryAt.map(at => Math.max(1, Math.ceil((at - end) / 1000)));
  return [...new Set(delays.filter(s => s < 60))].sort((a, b) => a - b);
}

async function deliverReminder(env, R, x) {
  const now = Date.now(), lead = x.lead_min * 60000;
  if (now >= x.lease_until) return;
  const remove = () => env.DB.prepare("DELETE FROM reminders WHERE id = ? AND lease_until = ?")
    .bind(x.id, x.lease_until).run();
  const schedule = at => env.DB.prepare("UPDATE reminders SET next_at = ?, lease_until = 0 WHERE id = ? AND lease_until = ?")
    .bind(Math.round(at) - lead, x.id, x.lease_until).run();
  // Start just before the stored millisecond so rounding cannot skip an overlapping play.
  const target = x.next_at + lead;
  const planned = target > now && nextPlay(R, x.song, Math.max(now + 1, target - 1));
  const np = planned && Math.abs(planned.at - target) <= 1 ? planned : nextPlay(R, x.song, now + 1);
  if (!np) { await remove(); return; }
  if (Math.round(np.at) - lead > now) { await schedule(np.at); return; }
  const minutes = Math.max(1, Math.round((np.at - now) / 60000));
  try {
    await userDm(env, x.user_id, reminderText(x.lang, x.song, np.at, np.o, minutes), x, np.at);
  } catch (e) {
    if (e.code === 50007 || GONE(e)) { await remove(); return; }
    const seconds = Number.isFinite(e.retryAfter) ? Math.max(15, Math.ceil(e.retryAfter)) : 15;
    const retryAt = Date.now() + seconds * 1000;
    const result = await env.DB.prepare("UPDATE reminders SET lease_until = ? WHERE id = ? AND lease_until = ?")
      .bind(retryAt, x.id, x.lease_until).run();
    if (result.meta.changes) return retryAt;
    return;
  }
  if (!x.repeat) { await remove(); return; }
  await schedule(nextPlay(R, x.song, np.at + 1).at);
}

async function dmChannel(env, userId, signal) {   // a DM channel per user, remembered in state
  const key = "dm:" + userId; let ch = await getState(env, key);
  if (!ch) { ch = (await discord(env, "/users/@me/channels", { recipient_id: userId }, "POST", signal)).id; await setState(env, key, ch); }
  return ch;
}
async function userDm(env, userId, content, row, at) {
  const signal = AbortSignal.timeout(10000);
  const ch = await dmChannel(env, userId, signal);
  // Recheck ownership, cancellation and pauses after opening the channel.
  const valid = await env.DB.prepare(`SELECT 1 FROM reminders WHERE id = ? AND lease_until = ?
    AND NOT EXISTS (SELECT 1 FROM state WHERE k = 'liveList' AND json_extract(v, '$.active') = 1)`)
    .bind(row.id, row.lease_until).first();
  if (!valid || Date.now() >= Math.min(row.lease_until, at)) throw new Error("reminder no longer ready");
  // Discord also deduplicates recent retries if the first response was lost.
  const nonce = "r" + row.id.toString(36) + "-" + Math.round(at).toString(36);
  return discord(env, `/channels/${ch}/messages`, {
    content: content.slice(0, 2000), allowed_mentions: NO_PINGS, nonce, enforce_nonce: true
  }, "POST", signal);
}

// ============================================================================================
// Observer: the maintainer's local observer page reports radio changes and a heartbeat
// ============================================================================================
const OBSERVER_ORIGINS = ["http://localhost:8000", "http://127.0.0.1:8000", "http://localhost:8027"];   // 8027: the listener's own page
const OBSERVER_SILENT_MS = 2 * 3600e3;   // no heartbeat for this long = tell the maintainer the observer stopped
async function observerApi(request, env, url) {
  const origin = request.headers.get("Origin") || "", cors = { "Access-Control-Allow-Origin": OBSERVER_ORIGINS.includes(origin) ? origin : OBSERVER_ORIGINS[0], "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", Vary: "Origin" };
  const out = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...cors } });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return out({ error: "POST only" }, 405);
  if (!env.OBSERVER_TOKEN || !(await sameSecret(request.headers.get("Authorization") || "", "Bearer " + env.OBSERVER_TOKEN))) return out({ error: "unauthorized" }, 401);
  let body = {}; try { body = await request.json(); } catch (e) {}
  const now = Date.now();
  if (url.pathname === "/observer/beat") {
    await setState(env, "obsBeat", String(now));
    if (await getState(env, "obsDown")) { await setState(env, "obsDown", ""); await dm(env, "✅ 觀測頁恢復回報了。"); }
    return out({ ok: true });
  }
  if (url.pathname === "/observer/bye") { await setState(env, "obsBeat", "off"); return out({ ok: true }); }   // stopped on purpose: no alarm
  if (url.pathname === "/observer/live") {   // the radio's list is changing: the site pauses its schedule ("observing"), or uses the list the maintainer confirmed
    const { raw, live: cur, changed } = await liveSnapshot(env);
    const live = body.active === false ? { active: false, updated: now } : await liveFromBody(env, body, now);
    if (live.error) return out({ error: live.error }, 400);
    const confirmed = state => live.mode === "observing" && state.active && state.mode === "confirmed";
    // a provisional timetable stays: the listener is still on its loop
    if (confirmed(cur) || !live.active && cur.provisional) return out({ ok: true, kept: "confirmed" });
    if (!live.active && !cur.active && !changed) return out({ ok: true, active: false });   // nothing to clear; what is noted there (written, to be undone) stays
    if (live.mode === "observing" && cur.prev) live.prev = cur.prev;
    // whose pause it was stays: the listener ends its own after a whole loop, and nobody ends one made by hand
    if (live.mode === "observing" && cur.active) { if (cur.manual) live.manual = true; if (cur.by) { live.by = cur.by; live.page = live.since; } }
    // the page never forgets a change it saw. A whole loop of the listener has shown since then that the list is as it was
    const same = live.mode === "observing" && !cur.active ? JSON.parse((await getState(env, "lisSame")) || "null") : null;
    if (same && live.since >= same.from && live.since < same.to && await listenerAlive(env, now)) return out({ ok: true, kept: "same" });
    if (changed || !await writeLive(env, raw, live)) {
      if (confirmed(await liveNow(env))) return out({ ok: true, kept: "confirmed" });
      return out({ error: "live list changed, check the current state and retry" }, 409);
    }
    if (!live.active) return out({ ok: true, active: false });
    return out({ ok: true, mode: live.mode, entries: (live.list || []).length });
  }
  // What the fingerprints (observer 5.x) say is playing: { id, at (s into it), bt (broadcast ms it was at that point),
  // verified } or { unknown: true, bt } for audio in no known video. While the site pauses its schedule it shows this
  // instead of nothing; it is dropped after 15 minutes without an update (the observer sends one at every switch and
  // every 5 minutes).
  if (url.pathname === "/observer/now") {
    if (!(+body.bt > 0)) return out({ error: "bt required" }, 400);
    const n = heardNow(body, now, body.base); if (!n) return out({ error: "id and at, or unknown, required" }, 400);
    await setState(env, "fpNow", JSON.stringify(n));
    return out({ ok: true });
  }
  // The to-check list (observer 5.3.6): [{ video, at (s into it), kind "missing" | "wrong", name?, why }]; replaces the last.
  if (url.pathname === "/observer/checks") {
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 100).map(x => ({ video: +x.video, at: Math.round(+x.at), kind: x.kind === "wrong" ? "wrong" : x.kind === "band" ? "band" : "missing",   // (v62) "band": a band introduction whose times are still to be marked
      name: x.name ? String(x.name).slice(0, 80) : null, why: String(x.why || "").slice(0, 200) })).filter(x => x.video > 0 && x.at >= 0);
    await setState(env, "checks", JSON.stringify({ items, updated: now }));
    return out({ ok: true, items: items.length });
  }
  if (url.pathname === "/observer/change") {
    const key = String(body.key || "").slice(0, 120);
    if (!key) return out({ error: "key required" }, 400);
    if (await getState(env, "chg:" + key)) return out({ ok: true, duplicate: true });   // the same change is reported once
    if (await sameSheet(env, key, body.detail)) return out({ ok: true, same: true });
    await setState(env, "chg:" + key, String(now));
    const cands = body.new_len_s > 0 ? await matchUploads(env, +body.new_len_s).catch(e => { console.error("matchUploads", e); return []; }) : [];
    const text = changeText(body, cands, now);   // body.prelim = an early warning that is not confirmed yet: it goes to the DM only
    await dm(env, text);   // a DM only: confirmed changes are recorded in CHANGELOG.md and the commit that updates data.json
    return out({ ok: true, candidates: cands });
  }
  if (url.pathname === "/observer/plan") { const r = await observerPlan(env, body, now); return out(r, r.error ? 400 : 200); }
  if (url.pathname === "/observer/listener") { const { status, ...r } = await listenerSays(env, body, now); return out(r, status || 200); }
  return out({ error: "not found" }, 404);
}
// base: which data.json the number is from, as whoever heard it says. Kept with it, for it may be looked at after a renumbering
const heardNow = (b, now, base) => !(+b.bt > 0) ? null : b.unknown ? { unknown: true, bt: +b.bt, sent: now }
  : +b.id > 0 && b.at != null && Number.isFinite(+b.at) ? { id: +b.id, at: +(+b.at).toFixed(1), bt: +b.bt, sent: now, verified: !!b.verified, base: typeof base === "string" ? base.slice(0, 160) : "" } : null;
// The last of them, when its number is one of the data.json `base` (or it was in no known video)
async function lastHeard(env, base) { const n = JSON.parse((await getState(env, "fpNow")) || "null"); return n && (n.unknown || n.base === base) ? n : null; }
// Writes state k only when it still is `raw`. Compare the original stored string, including any whitespace. A missing row can
// only be inserted once.
async function casState(env, k, raw, next) {
  const stmt = raw == null
    ? env.DB.prepare("INSERT OR IGNORE INTO state (k, v) VALUES (?, ?)").bind(k, next)
    : env.DB.prepare("UPDATE state SET v = ? WHERE k = ? AND v = ?").bind(next, k, raw);
  return (await stmt.run()).meta.changes === 1;
}
// Changes a stored value that other requests may be changing too. fn(value) returns the new one, or undefined to leave it
async function changeState(env, k, fn) {
  for (let i = 0; i < 6; i++) { const raw = await getState(env, k), v = fn(JSON.parse(raw || "null")); if (v === undefined || await casState(env, k, raw, JSON.stringify(v))) return; }
  throw new Error("busy: " + k);
}
// liveList.sure = the list may be written into data.json. Only three things set it: the change was heard in a second loop, a
// whole loop found the same list at another time, or the maintainer confirmed it. The computer that writes needs this mark.
// While an undo waits for data.json (liveList.undo) nothing else is written over it, except by the maintainer (byHand)
async function writeLive(env, raw, value, byHand) {
  if (!byHand && raw && JSON.parse(raw).undo) return false;
  return casState(env, "liveList", raw, JSON.stringify(value));
}
async function readLive(env) {
  const raw = await getState(env, "liveList");
  return { raw, live: JSON.parse(raw || '{"active":false}') };
}
// Retire a confirmation once data.json includes it, preserving any concurrent pause.
async function liveSnapshot(env) {
  const snapshot = await readLive(env), { raw, live } = snapshot;
  if (live.active && live.mode === "confirmed" && live.confirmed_at) {
    const D = (await loadRadio(env)).D;
    if (D.list_confirmed && Date.parse(D.list_confirmed) >= live.confirmed_at - 60000) {
      const done = { active: false, updated: Date.now(), done: live.confirmed_at, auto: live.auto };
      // Readers need the winner. A pending write must not use it as its original snapshot.
      if (!await writeLive(env, raw, done)) return { ...await readLive(env), changed: true };
      return { raw: JSON.stringify(done), live: done };
    }
  }
  return snapshot;
}
async function liveNow(env) { return (await liveSnapshot(env)).live; }
// While the list is changing (observing) or a confirmed list is not in data.json yet, the schedule from data.json is not
// to be trusted: the bot, the reminders and the schedule API say so instead of guessing (the site pauses the same way).
async function schedulePaused(env) { const live = await liveNow(env); return live.active ? live : null; }
// The to-check list with the next time each point plays (as seen on a typical player), soonest first.
async function checksWithTimes(env) {
  const c = JSON.parse((await getState(env, "checks")) || "null"); if (!c) return { updated: null, items: [] };
  const R = await loadRadio(env), now = Date.now(), rev = Array.isArray(R.D.review) ? R.D.review : [];
  // (v68) points answered in the published data.json drop out at once, even when the observer page is not running to send a
  // new list: any answer within 10 s ("band" answers only end a band point once its times are marked), or inside a marked
  // band introduction (30 s either side), as the observer counts it
  const answered = (x, v) => rev.some(r => r.video === x.video && Math.abs(r.at - x.at) <= 10 && (x.kind !== "band" || r.result !== "band"))
    || v.tracks.some((t, k) => { if (t.part !== "band" || t.start == null) return false; const nx = v.tracks.slice(k + 1).find(u => u.start != null); return x.at >= t.start - 30 && x.at <= (nx ? nx.start : Infinity) + 30; });
  const items = c.items.map(x => { const v = R.D.videos.find(w => w.id === x.video); if (!v || x.at > v.duration || answered(x, v)) return null;
    return { ...x, title: v.title, next_at: new Date(nextAt(R, now - 30000, v.off + x.at)).toISOString() }; }).filter(Boolean)
    .sort((a, b) => Date.parse(a.next_at) - Date.parse(b.next_at));
  return { updated: new Date(c.updated).toISOString(), items };
}
// Every minute: a DM CHECK_LEAD_MIN minutes before a to-check point plays (once per play). (v68) At most CHECK_DM_MAX DMs per
// point (state "checkCount", kept 30 days); after that it stays on the site's to-check list only.
const CHECK_LEAD_MIN = 5, CHECK_DM_MAX = 2, SITE_URL = "https://ztmy-station.pages.dev";
async function checkReminders(env) {
  const c = await checksWithTimes(env); if (!c.items.length) return;
  const now = Date.now(), due = c.items.filter(x => { const d = Date.parse(x.next_at) - now; return d > (CHECK_LEAD_MIN - 1) * 60000 && d <= CHECK_LEAD_MIN * 60000; });
  if (!due.length) return;
  const sent = JSON.parse((await getState(env, "checkSent")) || "{}"); for (const k in sent) if (now - sent[k] > DAY) delete sent[k];
  const cnt = JSON.parse((await getState(env, "checkCount")) || "{}"); for (const k in cnt) if (now - cnt[k].at > 30 * DAY) delete cnt[k];
  const fresh = due.filter(x => !sent[`${x.video}@${x.at}@${x.next_at}`] && (cnt[`${x.video}@${x.at}`]?.n || 0) < CHECK_DM_MAX); if (!fresh.length) return;
  const hm = iso => new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(11, 16);   // Taiwan time, like the other DMs
  const lines = fresh.map(x => `• **${hm(x.next_at)}**　#${x.video} ${mdEsc(x.title.slice(0, 60))}　播到 ${Math.floor(x.at / 60)}:${String(x.at % 60).padStart(2, "0")}\n　${mdEsc(x.why)}`
    + ((cnt[`${x.video}@${x.at}`]?.n || 0) + 1 >= CHECK_DM_MAX ? "\n　（這題最後一次私訊提醒；之後只在網站的待確認清單）" : ""));
  await dm(env, `⏰ ${CHECK_LEAD_MIN} 分鐘後要確認${fresh.length > 1 ? ` ${fresh.length} 處` : ""}：\n${lines.join("\n")}\n到時在網站的編輯模式按鈕確認：${SITE_URL}`);
  fresh.forEach(x => { sent[`${x.video}@${x.at}@${x.next_at}`] = now; const k = `${x.video}@${x.at}`; cnt[k] = { n: (cnt[k]?.n || 0) + 1, at: now }; });
  await setState(env, "checkSent", JSON.stringify(sent)); await setState(env, "checkCount", JSON.stringify(cnt));
}
async function sameSecret(a, b) {   // constant-time comparison of two strings
  const [x, y] = await Promise.all([a, b].map(s => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
  const u = new Uint8Array(x), v = new Uint8Array(y); let d = 0; for (let k = 0; k < u.length; k++) d |= u[k] ^ v[k]; return d === 0;
}
// mode "observing": the observer saw the list change (facts = what is confirmed so far); the site shows no schedule.
// mode "confirmed": the maintainer confirmed the new list; the site uses it until data.json carries it (list_confirmed).
// The observer page reads data.json every 30 minutes, so its list may have the numbers of an earlier one. It says which one
// (body.base, see baseOf); a list of another one, or of a page from before it said so, is never used
const OTHER_NUMBERS = "這份清單的編號不是照目前這一版 data.json 算的（或觀測頁是舊版，沒有說是哪一版），所以沒有套用。觀測頁會在 40 分鐘內換成新的時刻表再回報，到時再試一次；一直這樣的話，重新整理觀測頁。";
const sameNumbers = async (env, base) => base === baseOf((await loadRadio(env)).D);
async function liveFromBody(env, body, now) {
  const mode = body.mode === "confirmed" ? "confirmed" : "observing", num = v => Number.isFinite(+v) ? +v : null;
  const f = body.facts || {}, facts = { news: Math.max(0, num(f.news) || 0), reorder: !!f.reorder, removed: Array.isArray(f.removed) ? f.removed.slice(0, 100).map(Number).filter(x => x > 0) : [], closed: !!f.closed };
  const live = { active: true, mode, updated: now, since: num(body.since) || now, facts };
  if (mode === "observing") {   // after a full loop the observer adds the list it would confirm, for /radio confirm from the phone
    if (body.pending) { const p = listFromBody(body.pending); if (!p.error) live.pending = { ...p, base: typeof body.base === "string" ? body.base.slice(0, 160) : "", sheet: typeof body.pending.sheet === "string" ? body.pending.sheet.slice(0, 1800) : "" }; }
    return live;
  }
  const p = listFromBody(body); if (p.error) return p; if (!await sameNumbers(env, body.base)) return { error: OTHER_NUMBERS };
  return { ...live, confirmed_at: num(body.confirmed_at) || now, base: body.base, sure: 1, ...p };
}
function listFromBody(body) {
  const num = v => Number.isFinite(+v) ? +v : null, str = (v, n) => typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined;
  const list = Array.isArray(body.list) ? body.list.slice(0, 300).map(x => x && x.n != null
    ? { n: +x.n, len: +x.len, after: x.after ?? null, cuts: Array.isArray(x.cuts) ? x.cuts.slice(0, 60).map(Number).filter(c => c >= 0) : [0],
        title: str(x.title, 200), tracks: Array.isArray(x.tracks) ? x.tracks.slice(0, 60).map(t => str(t, 120)).filter(Boolean) : undefined }
    : { id: +(x && x.id), ...(x && x.len > 0 ? { len: +x.len } : {}) }).filter(x => x.n != null ? x.len > 0 : x.id > 0) : [];
  if (!list.length || !body.anchor || !(+body.anchor.start > 0)) return { error: "list and anchor required" };
  if (list.length < body.list.length) return { error: "an entry of the list is no video" };   // without it the list would say that a video is not played any more
  return { loop_s: num(body.loop_s), anchor: { index: Math.max(0, +body.anchor.index || 0), start: +body.anchor.start }, list };
}
// /radio pause | resume | status | confirm (bot owner only): pause the site's schedule from the phone after an official
// announcement, before the observer page is running; resume returns the site to data.json; confirm applies the list the
// observer worked out after a full loop (its confirmation sheet came by DM), when the maintainer is away from the computer.
async function cmdRadio(env, i, L) {
  if ((i.member?.user?.id || i.user?.id) !== env.NOTIFY_USER_ID) return tr_(L, "ownerOnly");
  const sub = ((i.data.options || [])[0] || {}).name, now = Date.now();
  const { raw, live: cur, changed } = await liveSnapshot(env);
  const conflict = "清單狀態剛剛有變動，這次操作未套用。請先用 `/radio status` 確認最新狀態。";
  if (changed && sub !== "status") return conflict;
  const undoing = cur.undo ? { done: cur.done, auto: cur.auto, undo: cur.undo } : {};   // goes on after a pause
  if (sub === "pause") {
    const paused = { ...undoing, active: true, mode: "observing", manual: true, updated: now, since: now, facts: cur.facts || { news: 0, reorder: false, removed: [], closed: false } };
    if (!await writeLive(env, raw, paused, true)) return conflict;
    return "⏸ 網站已暫停顯示時刻表（顯示「播放清單有變動，觀測中」）。開觀測頁後它會接手；要恢復用 `/radio resume`。"; }
  if (sub === "confirm") {
    if (cur.undo) return UNDOING;
    if (cur.provisional) return "現在是暫定時刻表，還沒有待確認的新清單：要等聽完一整圈。";
    if (!cur.active || cur.mode === "confirmed") return cur.mode === "confirmed" ? "新清單已經確認過了。" : "現在沒有待確認的新清單。";
    if (!cur.pending) return "還沒有待確認的新清單：要等觀測頁聽完一整圈。";
    if (!await sameNumbers(env, cur.pending.base)) return "⚠ " + OTHER_NUMBERS;
    const { pending, ...rest } = cur, list = pending.list.map(x => ({ ...x })), named = [];
    // a new video the maintainer has not named: the title of the one recent public upload whose length fits within 1.5 s
    for (const x of list) if (x.n != null && !x.title) { const c = await matchUploads(env, x.len).catch(() => []), fit = c.filter(u => Math.abs(u.len - x.len) <= 1.5);
      if (fit.length === 1) { x.title = fit[0].title; x.suggested = true; named.push(`新影片 ${x.n} →「${fit[0].title}」`); } }
    const live = { ...rest, mode: "confirmed", updated: now, confirmed_at: now, base: pending.base, sure: 1, loop_s: pending.loop_s, anchor: pending.anchor, list };
    if (!await writeLive(env, raw, live, true)) return conflict;
    return `✅ 已確認新清單（${list.length} 支）：網站恢復顯示時刻表。${named.length ? "\n依長度套用了公開影片的標題：" + named.join("、") + "（不對的話，回到電腦前在觀測頁改名再確認一次）" : ""}\n新的 data.json 回到電腦前從觀測頁的確認單下載。`;
  }
  if (sub === "resume") {
    const auto = cur.active && cur.auto && !cur.undo, taken = auto ? await holdBack(env, now, { undone: cur.confirmed_at, cancelled: cur.confirmed_at }) : null;   // the listener must not put its list back by itself
    if (!await writeLive(env, raw, cur.active ? { active: false, updated: now, ...undoing } : { ...cur, updated: now }, true)) { if (taken) await taken.release(); return conflict; }
    if (!auto) return cur.undo ? "▶ 網站已恢復，改用 data.json 的時刻表。你按過的「還原」還在進行。" : "▶ 網站已恢復，改用 data.json 的時刻表。";
    if (cur.key) await setState(env, "lisHeld", cur.key);
    return "▶ 網站已恢復，改用 data.json 的時刻表。data.json 更新之前，短聽程式不會再自動套用。";
  }
  const t = ms => `<t:${Math.floor(ms / 1000)}:f>`, lis = await listenerLine(env);
  if (!cur.active) return "目前網站正常使用 data.json 的時刻表。" + lis;
  if (cur.provisional) return `網站正在用暫定時刻表（從 ${t(cur.confirmed_at)} 起，最晚用到 ${t(cur.until)}）。短聽程式還在聽完一整輪；有一支對不上就會先收起來。${lis}`;
  if (cur.mode === "confirmed") return `網站正在用${cur.auto ? "短聽程式自動套用" : "你確認"}的新清單（${cur.auto ? "套用" : "確認"}於 ${t(cur.confirmed_at)}，${(cur.list || []).length} 支）。${cur.auto && cur.trial ? `下一輪會再聽一次（大約 ${t((cur.trial.until || cur.trial.at) + PLAYER_DELAY_MS)}），一樣才寫進 data.json。` : "data.json 更新後會自動改回。"}${lis}`;
  const f = cur.facts || {}, fn = await lastHeard(env, baseOf((await loadRadio(env)).D)), fresh = fn && now - fn.sent < FP_NOW_FRESH_MS;
  const fpLine = !fresh ? "" : fn.unknown ? "\n聲紋：現在播的不在已知影片裡（可能是新影片）。" : `\n聲紋確認現在在播 #${fn.id}（${Math.floor((fn.at + (now - fn.sent) / 1000) / 60)} 分左右）。`;
  if (cur.pending) return `新清單已繞完一圈，等你確認（${cur.pending.list.length} 支）：\n${cur.pending.sheet}\n沒問題就輸入 \`/radio confirm\`。${fpLine}`;
  return `網站暫停時刻表中（從 ${t(cur.since)} 起${cur.manual ? "，用 /radio pause 開始" : ""}）。最後更新 ${t(cur.updated)}；已確認新影片 ${f.news || 0} 支${f.reorder ? "、順序有調整" : ""}${f.closed ? "、已繞完一圈" : ""}。${fpLine}${lis}`;
}
// The message is for the maintainer (Traditional Chinese). body: { kind: insert|remove|order|shift|summary|mismatch|confirmed, after, before, delta_s, new_len_s, at, detail }
function changeText(b, cands, now) {
  const kind = { insert: "插入新影片", remove: "移除影片", order: "順序改變", shift: "時刻表整段偏移", summary: "新清單繞完一圈（請確認）", mismatch: "與時刻表不符", confirmed: "新清單已確認" }[b.kind] || String(b.kind || "未知");
  const lines = [b.kind === "confirmed" ? "✅ **電台新清單已確認**（你在觀測頁按了確認）" : b.kind === "summary" ? "📻 **電台新清單整理**（觀測頁回報）" : b.prelim ? "📻 **電台內容可能變了**（觀測頁初步回報）" : "📻 **電台內容變了**（觀測頁回報）", `類型：${kind}`];
  if (b.title) lines.push(String(b.title).slice(0, 200));
  if (b.after || b.before) lines.push(`位置：${b.after ? "#" + b.after + " 之後" : ""}${b.after && b.before ? "、" : ""}${b.before ? "#" + b.before + " 之前" : ""}`);
  if (b.delta_s) lines.push(`之後的影片全部${b.delta_s > 0 ? "延後" : "提早"} ${Math.abs(+b.delta_s).toFixed(1)} 秒`);
  if (b.new_len_s) lines.push(`多出的那段約 ${(+b.new_len_s).toFixed(1)} 秒`);
  if (b.detail) lines.push(String(b.detail).slice(0, 500));
  // (12-13) sure: the observer's fingerprints back the change, so the site and the bot pause; otherwise only this DM
  if (b.sure === true) lines.push("🔒 聲紋確認：網站和 Bot 已暫停時刻表。");
  else if (b.sure === false) lines.push("⚠ 聲紋沒有確認（可能是誤報）：網站和 Bot 照常，只通知你。");
  if (cands.length) lines.push("長度吻合的公開影片：", ...cands.map(c => `• ${c.title}（${c.len} 秒）https://youtu.be/${c.id}`));
  else if (b.new_len_s) lines.push("頻道上最近 50 支公開影片沒有長度吻合的，可能是電台限定影片。");
  lines.push(`偵測時間 <t:${Math.floor((+b.at || now) / 1000)}:f>`);
  return lines.join("\n");
}
// Recent public uploads whose length matches (on the radio a public video lasts its YouTube length minus about 0.5 s)
async function matchUploads(env, lenS) {
  const get = async (path, p) => { await ytSpend(env, 1); const r = await fetch(`${yt(env)}/${path}?${new URLSearchParams({ ...p, key: env.YT_API_KEY })}`); if (!r.ok) throw new Error(path + " " + r.status); return r.json(); };
  const ch = (await get("videos", { part: "snippet", id: env.VIDEO_ID })).items[0].snippet.channelId;
  const ids = (await get("playlistItems", { part: "contentDetails", playlistId: "UU" + ch.slice(2), maxResults: "50" })).items.map(x => x.contentDetails.videoId);
  const vids = (await get("videos", { part: "contentDetails,snippet", id: ids.join(",") })).items;
  const sec = d => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d) || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };
  return vids.map(v => ({ id: v.id, title: v.snippet.title, len: sec(v.contentDetails.duration) })).filter(v => Math.abs(v.len - 0.5 - lenS) <= 3)
    .sort((a, b) => Math.abs(a.len - lenS) - Math.abs(b.len - lenS)).slice(0, 3);
}
const FP_NOW_FRESH_MS = 15 * 60e3;
// Every minute: send what is still owed, and tell the maintainer once if the observer or the listener has gone quiet (unless
// it said goodbye). One query for everything: the hourly run is allowed 50 of them
async function observerWatch(env) {
  const s = await getStates(env, ["owed", "lis", "lisDown", "lisLost", "obsBeat", "obsDown"]);
  if (s.owed && s.owed !== "[]") await sendOwed(env).catch(e => console.error("still owed:", e.message));
  const lis = JSON.parse(s.lis || "null"), ago = lis ? Date.now() - lis.at : 0, t = ms => `<t:${Math.floor(ms / 1000)}:R>`;
  if (lis && ago > OBSERVER_SILENT_MS && !s.lisDown) {
    await setState(env, "lisDown", String(Date.now()));
    await tell(env, `⚠️ **短聽程式超過 2 小時沒有回報**（最後一次 ${t(lis.at)}）\n電腦可能關機、睡著了或沒有網路。恢復之前，電台有變動不會自動處理。`);
  }
  if (lis && ago <= OBSERVER_SILENT_MS && lis.at - lis.ok > LISTENER_LOST_MS && !s.lisLost) {
    await setState(env, "lisLost", String(Date.now()));
    await tell(env, `⚠️ **短聽程式超過 3 小時認不出電台在播什麼**（上次認出來 ${t(lis.ok)}）\n可能是直播斷線，或一直在播沒聽過的新影片。請看一眼電台。`);
  }
  const beat = s.obsBeat; if (!beat || beat === "off") return;
  if (Date.now() - +beat > OBSERVER_SILENT_MS && !s.obsDown) {
    if (lis && ago <= OBSERVER_SILENT_MS) return setState(env, "obsBeat", "off");   // the listener has taken over: no alarm
    await setState(env, "obsDown", String(Date.now()));
    await dm(env, `⚠️ 觀測頁已經超過 2 小時沒有回報（最後一次 <t:${Math.floor(+beat / 1000)}:R>）。電腦可能睡著了、分頁被關掉，或分享被停止。`);
  }
}

// ============================================================================================
// List changes decided with buttons (src/listplan.js has the arithmetic)
// ============================================================================================
// A plan = a new list waiting for the maintainer (state "plan"): from the observer page (/observer/plan), or from two
// presses in Discord when no computer is on ("a new video started" / "it ended"). "Apply" makes the website use it at
// once (liveList mode "confirmed"); the maintainer's computer writes it into data.json later. A change heard once is a
// trial: one loop later it is checked again (planWatch).
const LIST_BUTTONS = new Set(["lok", "lno", "lst", "led", "lcx", "lsh", "lsame", "lback", "lun", "lre"]);
const btn = (style, label, id) => ({ type: 2, style, label, custom_id: id }), rowOf = (...c) => ({ type: 1, components: c });
const planButtons = id => [rowOf(btn(3, "套用", "lok:" + id), btn(2, "先不要", "lno:" + id))];
const trialButtons = id => [rowOf(btn(3, "有再播", "lsame:" + id), btn(4, "沒播，照原本的順序", "lback:" + id))];
const REPORT_HINT = "**電台播的和時刻表不同？**\n• 正在播沒看過的影片：按「新影片開始了」，晚幾分鐘按也可以。\n• 插播已經播完、時間整段對不上：在電台換片的那一刻，從選單選剛開始播的影片。";
const twTime = ms => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace("-", "/").replace("T", " ");
const lenText = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
const PLAYER_DELAY_MS = 15000;                 // what someone sees is about this far behind the broadcast
const pressedAt = i => { try { return Number((BigInt(i.id) >> 22n) + 1420070400000n) - PLAYER_DELAY_MS; } catch (e) { return Date.now() - PLAYER_DELAY_MS; } };   // the moment of the press, from the interaction's own id

const dataList = D => ({ list: D.videos.map(v => ({ id: v.id })), anchor: { index: Math.max(0, D.videos.findIndex(v => v.id === D.anchor.video_id)), start: Date.parse(D.anchor.start) - (D.anchor.basis === "broadcast" ? 0 : PLAYER_DELAY_MS) } });
// The list the website uses now: the confirmed one, else data.json. A confirmed one with the numbers of another data.json is
// not in use (own: false): with today's numbers it would be other videos. base goes with every list that is made from it, and
// sure: false = something in it was heard only once so far
async function currentList(env) {
  const D = (await loadRadio(env)).D, byId = new Map(D.videos.map(v => [v.id, v])), live = await liveNow(env), base = baseOf(D), own = live.active && live.mode === "confirmed" && live.base === base;
  return { ...(own ? { list: live.list, anchor: live.anchor } : dataList(D)), byId, live, base, own, sure: !own || !!live.sure || sameLoop(live.list, dataList(D).list) };
}
const entryName = (x, byId) => !x ? "?" : x.n != null ? x.title ? `「${mdEsc(x.title.slice(0, 60))}」` : `新影片 ${x.n}` : `#${x.id} ${mdEsc((byId.get(x.id)?.title || "").slice(0, 60))}`;
async function reportButtons(env) {
  const c = await currentList(env), e = entryAt(c.list, c.anchor, c.byId, Date.now() - PLAYER_DELAY_MS); if (!e) return [];
  // the radio is usually behind the schedule (something was put in): mostly earlier videos, and a few later ones
  const L = c.list.length, options = Array.from({ length: Math.min(25, L) }, (_, k) => (e.index - 20 + k + 2 * L) % L)
    .map(k => ({ label: (c.list[k].n != null ? c.list[k].title || "新影片 " + c.list[k].n : `#${c.list[k].id} ${c.byId.get(c.list[k].id).title}`).slice(0, 100), value: String(k) })).reverse();
  return [rowOf(btn(1, "新影片開始了", "lst:0")), rowOf({ type: 3, custom_id: "lsh:" + listSig(c), placeholder: "剛換到哪一支？（換片那一刻再選）", options })];
}
// Which list a menu was made from: its numbers, and the data.json they are from
const listSig = c => { let h = 7; for (const ch of JSON.stringify([c.base, c.list.map(x => x.id ?? "n" + x.n)])) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h.toString(36); };
// base: the data.json its numbers belong to. After a renumbering the same numbers are other videos
async function savePlan(env, p) { if (!p.base) throw Error("a plan needs its base"); const plan = { id: Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), created: Date.now(), ...p }; await setState(env, "plan", JSON.stringify(plan)); return plan; }
const readPlan = async env => JSON.parse((await getState(env, "plan")) || "null");
const planText = (p, byId) => {
  const news = p.list.map((x, k) => [x, k]).filter(([x]) => x.n != null).map(([x, k]) => `• ${entryName(x, byId)}：接在 ${entryName(p.list[(k - 1 + p.list.length) % p.list.length], byId)} 之後，長 ${lenText(x.len)}`);
  return [`📋 **${p.shift ? "時間整段平移" : p.trial ? "新清單（暫定，只聽過一次）" : "新清單（聽完一整輪）"}**`, ...(p.shift ? [`電台比時刻表${p.late_s >= 0 ? "晚" : "早"} ${lenText(Math.abs(p.late_s))}。只會平移時間：中間多了什麼還不知道，要開觀測頁聽過才能補上。`] : news),
    ...(p.sheet ? [p.sheet] : []), `一輪 ${lenText(p.loop_s)}，共 ${p.list.length} 支。`,
    ...(p.trial ? [`下一輪同一位置：約 ${twTime(p.trial.at + PLAYER_DELAY_MS)}，到時會再核對一次。`] : []), "按「套用」，網站立刻改用這份清單。"].join("\n").slice(0, 1900); };
// After a reload the observer page may take a place in its earlier record for a change, and then sends every whole loop as a new
// list although nothing is new in it (12-31 14:47). That is no message as long as the website uses data.json: when it is paused,
// or another list is in use, such a loop is news. sameSheet: the page's own summary says so, and the loop is as long as ever.
// sameTimes: the list itself is the one of data.json, and at the same times
const NOTHING_NEW = ["新影片 0 支", "順序沒有其他變動", "舊影片都還在"], SAME_LATE_MS = 5000;
async function sameSheet(env, key, detail) {
  const loop = /^loop:(\d+)$/.exec(key), lines = String(detail || "").split("\n"); if (!loop || !NOTHING_NEW.every(l => lines.includes(l))) return false;
  const c = await currentList(env); return !c.live.active && Math.abs(+loop[1] - sumLen(c.list, c.byId)) <= 2;
}
const sameTimes = (c, p) => { const k = c.list.findIndex(x => x.n == null && x.id === p.list[p.anchor.index].id), late = k >= 0 && sameLoop(c.list, p.list) ? lateAt(c.list, c.anchor, c.byId, k, p.anchor.start) : null; return late != null && Math.abs(late) <= SAME_LATE_MS; };
// A plan from the observer page: { key, stage "trial" | "full", list, anchor, loop_s, sheet, trial? }, numbers as in data.json
async function observerPlan(env, body, now) {
  const p = listFromBody(body); if (p.error) return p;
  const c = await currentList(env); if (body.base !== c.base) return { error: OTHER_NUMBERS }; if (p.list.some(x => x.n == null && !c.byId.has(x.id))) return { error: "unknown video id: data.json changed" };
  if (!(p.anchor.index < p.list.length)) return { error: "anchor index" };
  const full = body.stage === "full", key = "chg:plan:" + String(body.key || "").slice(0, 100);
  // already in use. A whole loop with it does not end a trial: it may be the very loop the list was made from, or be over just
  // before the radio comes to the changed place again
  if (c.own && sameLoop(c.list, p.list) || full && !c.live.active && sameTimes(c, p)) return { ok: true, same: true };
  if (await getState(env, key)) return { ok: true, duplicate: true };
  // several changes in one loop: the trial is about the latest one, so the page sends the list without it
  const t = body.trial || {}, was = Array.isArray(t.old) ? listFromBody({ ...body, list: t.old, anchor: { ...body.anchor, index: 0 } }) : null;
  if (was && (was.error || was.list.some(x => x.n == null && !c.byId.has(x.id)))) return { error: "trial list" };
  const base = was ? was.list : c.list, trial = !full && t.at > now - 3600e3 && Number.isInteger(t.alt) && t.alt >= 0 && t.alt < base.length ? { at: Math.round(+t.at), old: base, alt: t.alt, heard: t.heard === "new" ? "new" : +t.heard, len: +t.len || 0, sure: c.sure && (!was || sameLoop(was.list, c.list)) } : undefined;
  if (!full && !trial) return { error: "trial needs at and alt" };
  for (const x of p.list) if (x.n != null && !x.title) { const fit = (await matchUploads(env, x.len).catch(() => [])).filter(u => Math.abs(u.len - x.len) <= 1.5); if (fit.length === 1) { x.title = fit[0].title; x.suggested = true; } }
  const plan = await savePlan(env, { by: "observer", base: body.base, ...p, trial, sheet: typeof body.sheet === "string" ? body.sheet.slice(0, 1200) : "" });
  // a confirmed list the radio no longer follows: pause until the maintainer decides. Not a provisional timetable that has the
  // same on now: what follows is being listened to
  const on = (list, anchor) => { const e = entryAt(list, anchor, c.byId, now - PLAYER_DELAY_MS); return e && [list[e.index].id ?? "new", e.start]; }, [x, y] = c.own && c.live.provisional ? [on(c.list, c.anchor), on(p.list, p.anchor)] : [];
  if (c.live.active && c.live.mode === "confirmed" && !(x && y && x[0] === y[0] && Math.abs(x[1] - y[1]) <= SAME_LATE_MS)) { const s = await readLive(env); if (s.live.mode === "confirmed") await writeLive(env, s.raw, { active: true, mode: "observing", updated: now, since: now, facts: s.live.facts || {} }); }
  await dm(env, { content: planText(plan, c.byId), allowed_mentions: NO_PINGS, components: planButtons(plan.id) });
  await setState(env, key, String(now));   // after the DM: a failed one is sent again
  return { ok: true, plan: plan.id };
}
async function pauseFor(env) {   // true = the site shows no schedule now
  for (let k = 0; k < 3; k++) { const { raw, live } = await readLive(env); if (live.active && live.mode !== "confirmed") return true;
    const now = Date.now(); if (await writeLive(env, raw, { active: true, mode: "observing", manual: true, updated: now, since: now, facts: { news: 0, reorder: false, removed: [], closed: false } })) return true; }
  return false;
}
// One press. Returns what the message becomes: { content, components? }
async function listButton(env, i, k, id) {
  const old = i.message?.content || "", now = Date.now(), t = pressedAt(i), add = s => ({ content: (old.slice(0, 1500) + "\n\n" + s).slice(0, 2000) });
  if (k === "lst") {
    const c = await currentList(env), r = pressStart(c.list, c.anchor, c.byId, t);
    if (r.error) { await pauseFor(env); return add(r.error === "late" ? `⏸ 網站已暫停。照時刻表，上次換片是 ${r.minutes} 分鐘前，沒辦法判斷新影片從哪裡開始。等它播完、接回舊影片的那一刻，再用 \`/radio status\` 的選單選剛開始播的影片。` : "⚠ 讀不到清單，請再試一次。"); }
    const press = { id: now.toString(36), base: c.base, sure: c.sure, start: r.start, next: r.next, list: c.list }; await setState(env, "press", JSON.stringify(press));
    const paused = await pauseFor(env), prev = c.list[(r.next - 1 + c.list.length) % c.list.length];
    // a separate DM: the reply to a slash command disappears, and the video may last an hour
    await dm(env, { content: `⏺ **新影片播放中**（從 ${twTime(r.start + PLAYER_DELAY_MS)} 起，接在 ${entryName(prev, c.byId)} 之後）\n它播完、換到下一支的那一刻，按「播完了」。${paused ? "\n網站已暫停顯示時刻表。" : ""}`, allowed_mentions: NO_PINGS, components: [rowOf(btn(1, "播完了", "led:" + press.id), btn(2, "取消", "lcx:" + press.id))] });
    return add("⏺ 已記錄。播完時，按我剛私訊你的「播完了」。");
  }
  if (k === "led" || k === "lcx") {
    const press = JSON.parse((await getState(env, "press")) || "null"); if (!press || press.id !== id) return add("這次記錄已經結束或過期了。");
    await setState(env, "press", "");
    if (k === "lcx") return add("已取消。網站還在暫停，要恢復用 `/radio resume`。");
    const c = await currentList(env); if (press.base !== c.base) return add("⚠ data.json 的編號已經換過，這次記錄不能用了，沒有套用。");
    const p = planInsert(press.list, c.byId, press, t);
    if (p.error || press.list.some(x => x.n == null && !c.byId.has(x.id))) return add(`⚠ 算出來的長度是 ${lenText(p.len || 0)}，不合理，沒有套用。網站還在暫停，要恢復用 \`/radio resume\`。`);
    const plan = await savePlan(env, { by: "phone", base: press.base, ...p, trial: { ...p.trial, sure: press.sure }, sheet: "時間是照你按的時刻算的，可能差幾秒。" });
    return { content: planText(plan, c.byId), components: planButtons(plan.id) };
  }
  if (k === "lsh") {
    const c = await currentList(env), index = +(i.data.values || [])[0];
    if (id !== listSig(c) || !(index >= 0 && index < c.list.length)) return add("清單剛剛換過了，請重新輸入 `/radio status`。");
    const p = planShift(c.list, c.anchor, c.byId, index, t); if (p.error) return add("⚠ 讀不到清單，請再試一次。");
    const plan = await savePlan(env, { by: "phone", base: c.base, ...p, sheet: `剛開始播：${entryName(c.list[index], c.byId)}` });
    return { content: planText(plan, c.byId), components: planButtons(plan.id) };
  }
  if (k === "lok" || k === "lno") {
    const plan = await readPlan(env); if (!plan || plan.id !== id || plan.status) return add(plan && plan.id === id ? plan.status === "applied" ? "這份清單已經套用了。" : "已經選過「先不要」了。" : "這份清單已經被更新的取代，沒有套用。");
    if (k === "lno") { await setState(env, "plan", JSON.stringify({ ...plan, status: "declined" })); return add((await liveNow(env)).active ? "先不套用。網站維持現在的狀態；要改回原本的時刻表用 `/radio resume`。" : "先不套用，網站照原本的時刻表。"); }
    const D = (await loadRadio(env)).D, ids = new Set(D.videos.map(v => v.id)); if (plan.base !== baseOf(D) || plan.list.some(x => x.n == null && !ids.has(x.id))) return add("⚠ data.json 的編號已經換過，這份清單不能用了，沒有套用。");
    const { raw, live: cur, changed } = await liveSnapshot(env); if (cur.undo) return { ...add(UNDOING), components: planButtons(plan.id) };
    if (plan.by === "listener" && !plan.shift) {   // held back after an undo: like every list of the listener it has to be heard a second time
      const r = changed ? BUSY : await applyHeard(env, raw, cur, plan, plan.key, now, D); if (r.error) return { ...add("清單狀態剛剛有變動，還沒套用，請再按一次。"), components: planButtons(plan.id) };
      await setState(env, "plan", JSON.stringify({ ...plan, status: "applied" })); await setState(env, "lisHold", ""); return { content: r.text, components: undoButtons(r.live.confirmed_at) };
    }
    const trial = plan.trial && trialFor(plan, D, now), more = trial && trial.places ? trial.places.length : 0;
    const live = { active: true, mode: "confirmed", updated: now, since: cur.since || now, confirmed_at: now, facts: cur.facts || { news: 0, reorder: false, removed: [], closed: !plan.trial }, loop_s: plan.loop_s, anchor: plan.anchor, list: plan.list, base: plan.base, by: plan.by, sure: plan.trial || plan.shift ? undefined : 1, trial, shift: plan.shift, until: plan.until, prev: cur.mode === "confirmed" ? undefined : cur.prev };
    if (changed || !await writeLive(env, raw, live)) return { ...add("清單狀態剛剛有變動，還沒套用，請再按一次。"), components: planButtons(plan.id) };
    await setState(env, "plan", JSON.stringify({ ...plan, status: "applied" }));
    return add(`✅ 已套用，網站恢復顯示時刻表（開著的網頁約 1 分鐘內更新）。${plan.shift ? "" : more ? `和 data.json 有 ${more} 個地方不同，短聽程式下一輪會逐一再聽，全部都有再播才寫進 data.json。` : plan.trial ? "下一輪會再核對一次，確認有再播才寫進 data.json。" : "電腦開著時會自動寫進 data.json。"}`);
  }
  if (k === "lun" || k === "lre") return listenerButton(env, k, id, now, add);
  // lsame / lback: the answer about the next loop
  const { raw, live, changed } = await liveSnapshot(env);
  if (changed || !live.active || live.mode !== "confirmed" || !live.trial || String(live.confirmed_at) !== id) return add("這項核對已經結束了。");
  if (k === "lsame") { await endTrial(env, live); return add("✅ 已確認。電腦開著時會自動寫進 data.json。"); }
  const b = planBack(live.trial);
  if (!await writeLive(env, raw, { ...live, updated: now, confirmed_at: now, sure: 1, list: b.list, anchor: b.anchor, loop_s: undefined, trial: undefined, back: true })) return { ...add("清單狀態剛剛有變動，請再按一次。"), components: trialButtons(id) };
  return add("↩ 已移除新影片，網站改回原本的順序，時間接著現在的位置算。");
}
// trial.sure = the list before it (trial.old) is certain itself: data.json, or a list that is sure. Only then does a trial that
// went well make the list sure. If not, something in trial.old was heard only once as well: then the listener hears every place
// again where the list differs from data.json (trialOver)
const certain = (list, sure, D) => !!sure || sameLoop(list, dataList(D).list) ? 1 : undefined;
function trialOver(list, anchor, D, now) {
  const old = dataList(D).list, P = changePlaces(old, list, anchor, new Map(D.videos.map(v => [v.id, v])), now); return P.length ? { ...P[0], until: P.at(-1).at, places: P, old, by: "listener", sure: 1 } : undefined;
}
// The trial of a list applied with a button. The maintainer's answer can settle one changed place, no more
const trialFor = (plan, D, now) => plan.trial.sure && changePlaces(plan.trial.old, plan.list, plan.anchor, new Map(D.videos.map(v => [v.id, v])), now).length <= 1 ? plan.trial : trialOver(plan.list, plan.anchor, D, now) || plan.trial;
async function endTrial(env, live) {
  const s = await readLive(env); if (!s.live.trial || s.live.confirmed_at !== live.confirmed_at) return;
  const { trial, ...rest } = s.live; if (!await writeLive(env, s.raw, { ...rest, sure: 1, updated: Date.now(), checked_at: Date.now() })) return;
}
// Every minute: the check one loop after a trial, and what became of an applied list
const UNWRITTEN_MS = 36 * 3600e3;
async function planWatch(env) {
  await lateUndo(env, Date.now()); const { raw, live } = await liveSnapshot(env), now = Date.now();
  if (!live.active) {
    if (live.undo) return listenerUndone(env, raw, live, now);
    // noted first, then sent: two runs of the same minute send it once
    const told = live.done && await getState(env, "planDone"); if (live.done && told !== String(live.done) && await casState(env, "planDone", told, String(live.done)))
      await tell(env, live.auto === "list" ? { content: "✅ **新清單已寫進 data.json 並部署**\n下一輪又聽到一樣的，所以自動寫進去了。網站和 Bot 都用新的時刻表。", allowed_mentions: NO_PINGS, components: undoButtons(live.done) } : live.auto ? "✅ 重新對準的時間已寫進 data.json 並部署。" : "✅ 新清單已寫進 data.json 並部署，網站和 Bot 都用新的時刻表。");
    return;
  }
  if (live.mode !== "confirmed") return;
  // times moved on by hand after a change: right only until the radio comes to the changed place again
  if (live.shift && live.until && now > live.until) return void await writeLive(env, raw, pausedBy(now, live.prev));
  if (!live.trial) {
    if (!live.shift && now - (live.checked_at || live.confirmed_at) > UNWRITTEN_MS && !live.told) { if (await writeLive(env, raw, { ...live, told: now })) await tell(env, live.sure ? "⚠ 套用的新清單超過 36 小時還沒寫進 data.json：可能是電腦沒開，或自動更新的測試沒通過。網站照新清單正常顯示，Bot 的查詢和提醒還在暫停。" : "⚠ 套用的新清單超過 36 小時還沒寫進 data.json：這份清單沒有辦法自動再核對一次，所以不會自動寫進去。網站照新清單正常顯示，Bot 的查詢和提醒還在暫停。"); }
    return;
  }
  if (live.trial.by === "listener") {   // the listener says by itself whether the change was played again
    if (now - live.confirmed_at > UNWRITTEN_MS && !live.told && await writeLive(env, raw, { ...live, told: now })) await tell(env, "⚠ 自動套用的新清單超過 36 小時還沒有再聽到一次，所以還沒寫進 data.json。網站照新清單正常顯示，Bot 的查詢和提醒還在暫停。");
    return;
  }
  // The page's fingerprints can only say that it went back: whether the change is the same, the listener or the maintainer says
  const tr = live.trial, probe = trialProbeMs(tr); if (now < probe) return;
  const v = trialVerdict(tr, await lastHeard(env, live.base));
  const lis = await listenerState(env), alive = lis && now - lis.at < LISTENER_ALIVE_MS;
  // the listener hears the videos before and after the place, or a whole loop that answers it
  if (v == null && now < probe + (!alive ? 2 : await getState(env, "lisRun") ? 24 * 60 : 45 + (tr.len || 0) / 60) * 60000) return;
  const asks = (tr.asks || 0) + 1, next = asks >= 4 ? Number.MAX_SAFE_INTEGER : tr.at + live.loop_s * 1000;
  if (!await writeLive(env, raw, { ...live, trial: { ...tr, asks, last: tr.at, at: next } })) return;
  const what = tr.heard === "new" ? "多出來的那支影片" : "少掉的那支影片";
  await dm(env, { allowed_mentions: NO_PINGS, components: trialButtons(live.confirmed_at), content: v === "back"
    ? `🔎 **新清單核對：這一輪沒有再出現**\n約 ${twTime(tr.at + PLAYER_DELAY_MS)}，觀測頁聽到電台照原本的順序播。${what}可能只是一次性的，要改回原本的順序嗎？`
    : `🔎 **新清單核對：請幫忙看一眼**\n約 ${twTime(tr.at + PLAYER_DELAY_MS)} 是下一輪的同一位置，${tr.heard === "new" ? "多出來的那支影片有再播嗎？" : "順序還是和上次一樣（少一支）嗎？"}觀測頁沒開或聽不出來，所以要問你。${asks < 4 ? "不回答也沒關係，下一輪會再問。" : ""}` });
}
// ============================================================================================
// The listener: a program on the maintainer's computer that hears one minute of the radio every half hour
// ============================================================================================
// POST /observer/listener { ok, now?, writer?, event?, base, ... }. Every call is a sign of life. When the radio is somewhere
// else than the schedule, the listener hears a whole loop and sends the list it worked out. That list is used at once,
// without a press, and the maintainer gets a DM with a button to undo it. One loop later the listener says whether the
// change was played again: only then does the maintainer's computer write the list into data.json. Events:
//   moved  { run, id, start, eta, until }          two videos were off by the same time: the schedule is paused
//          { run, unknown: true, last_ok, eta }    a video nobody knows has been on for a quarter of an hour: the same
//   plan   { run, key, last_ok, heard: [from, to], plan: { list, anchor, loop_s } }   the list of a whole loop
//   same   { run }                                 the list has not changed after all
//   heard  { id, result: "same" | "back", video?, start? }   the change, one loop after list `id` (its confirmed_at) was applied
//   failed { run, why }                            a whole loop was heard, but no list could be worked out
// base says which data.json the video numbers belong to. In `state`: lis = { at, ok (when it last recognised something) },
// lisRun = the change it is working on, lisHold = after an undo no other list is applied by itself, until data.json has changed.
const LISTENER_ALIVE_MS = 70 * 60000, LISTENER_LOST_MS = 3 * 3600e3, NEW_MIN_S = 8, RETIME_MS = 1500, LOOP_TOL_MS = 5000;
const listenerState = async env => JSON.parse((await getState(env, "lis")) || "null");
const baseOf = D => [D.renumbered || "", D.videos.length, D.anchor && D.anchor.start].join("|");
const UNDOING = "上一份清單正在還原，還沒完成，所以這次沒有套用。收到「已改回原本的清單」之後再試一次。";
const undoButtons = id => [rowOf(btn(4, "還原", "lun:" + id))];
const BUSY = { error: "busy, try again", status: 409 };
const pausedBy = (now, prev) => ({ active: true, mode: "observing", by: "listener", updated: now, since: now, facts: { news: 0, reorder: false, removed: [], closed: false }, prev });
const wholeList = live => live && live.active && live.mode === "confirmed" && !live.shift ? live : null;   // an applied list, not only moved times
const usable = (live, D) => { const l = wholeList(live); return l && l.base === baseOf(D) ? l : null; };   // and with the numbers of this data.json
// (a list that waits for its second hearing keeps the one before it: that is where "undo" goes, also after a pause)
const before = (live, D) => { const l = usable(live, D) || usable(live && live.prev, D); return l ? { ...l, prev: l.trial && l.prev ? { ...l.prev, prev: undefined } : undefined } : undefined; };
// A DM that must arrive: written down first, then sent, then crossed out. When Discord does not answer, or this run ends in the
// middle, observerWatch sends it a little later (tried: whoever has it now has two minutes for it)
async function tell(env, body) {
  const at = Date.now(), x = { id: crypto.randomUUID(), at, tried: at, body }, note = fn => changeState(env, "owed", fn).then(() => true, e => (console.error("owed:", e.message), false));
  const kept = await note(q => [...(q || []), x].slice(-10));
  try { await dm(env, body); } catch (e) { if (!kept) throw e; console.error("DM kept for later:", e.message); return void await note(q => (q || []).map(({ tried, ...y }) => y.id === x.id || !tried ? y : { ...y, tried })); }
  if (kept) await note(q => (q || []).filter(y => y.id !== x.id));
}
// Up to three a minute. Each is taken by one run for two minutes, and goes from the list by its own id once it is sent
async function sendOwed(env) {
  for (let k = 0; k < 3; k++) {
    const now = Date.now(); let x = null;
    await changeState(env, "owed", q => { const L = (q || []).filter(y => now - y.at < DAY); x = L.find(y => !(now - y.tried < 120000)); return x || L.length !== (q || []).length ? L.map(y => y === x ? { ...y, tried: now } : y) : undefined; });
    if (!x) return;
    try { await dm(env, x.body); } catch (e) { await changeState(env, "owed", q => (q || []).map(({ tried, ...y }) => y.id === x.id || !tried ? y : { ...y, tried })); throw e; }
    await changeState(env, "owed", q => (q || []).filter(y => y.id !== x.id));
  }
}
// Read it after the state of the list (liveSnapshot): holdBack comes before the undo is written, so a report either sees the
// hold, or cannot write any more
async function listenerHold(env) {
  const raw = await getState(env, "lisHold"), h = JSON.parse(raw || "null"); if (!h) return false;
  const R = await loadRadio(env), D = R.D; if (h.wait || R.bundled) return true;
  if (!h.base) { await casState(env, "lisHold", raw, JSON.stringify({ ...h, base: baseOf(D) })); return true; }
  // copies of data.json may be ten minutes old: the list that was undone is no news
  if (h.base === baseOf(D) || h.undone && Math.abs(Date.parse(D.list_confirmed) - h.undone) < 60000) return true;
  await casState(env, "lisHold", raw, ""); return false;
}
// After an undo: no other list by itself until data.json has changed. release() takes it back when the undo itself fails
async function holdBack(env, now, more) {
  const was = await getState(env, "lisHold"), R = await loadRadio(env), h = JSON.stringify({ at: now, base: R.bundled ? "" : baseOf(R.D), ...more }); await setState(env, "lisHold", h);
  return { release: () => casState(env, "lisHold", h, was || "") };
}
const listenerAlive = async (env, now) => { const lis = await listenerState(env); return !!lis && now - lis.at < LISTENER_ALIVE_MS; };
async function listenerLine(env) {
  const lis = await listenerState(env); if (!lis) return "";
  return `\n短聽程式最後回報：<t:${Math.floor(lis.at / 1000)}:R>。${await listenerHold(env) ? "你按過「還原」，data.json 更新之前不會自動套用。" : ""}`;
}
async function listenerSays(env, b, now) {
  const was = await listenerState(env), heard = b.ok !== false; await setState(env, "lis", JSON.stringify({ at: now, ok: heard ? now : was ? was.ok : now }));
  if (await getState(env, "lisDown")) { await setState(env, "lisDown", ""); await tell(env, "✅ 短聽程式恢復回報了。"); }
  if (heard && await getState(env, "lisLost")) { await setState(env, "lisLost", ""); await tell(env, "✅ 短聽程式又認得出電台在播什麼了。"); }
  const D = (await loadRadio(env)).D, fits = String(b.base) === baseOf(D), acts = { moved: listenerMoved, plan: listenerPlan, same: listenerSame, heard: listenerHeard, failed: listenerFailed }; let r = {};
  const n = b.now && heardNow(b.now, now, b.base); if (n && (n.unknown || fits)) await setState(env, "fpNow", JSON.stringify(n));
  if (b.writer && b.writer.key) await writerNews(env, b.writer);
  if (b.event) {
    const act = Object.hasOwn(acts, b.event) && acts[b.event]; if (!act) return { error: "unknown event", status: 400 };
    if (!fits) return { error: "the numbers belong to another data.json", status: 409 };
    r = await act(env, b, now, D); if (r.error) return r;
  }
  const live = await liveNow(env); return { ok: true, stale: !fits || undefined, hold: await listenerHold(env) || undefined, live: live.active ? { mode: live.mode, by: live.by, confirmed_at: live.confirmed_at, provisional: live.provisional } : null, ...r };
}
// A provisional timetable: the sound says which video of the list is on, so the times from here on are known before the whole loop
// is. Only once in a loop, and only for one change: at the next video that is somewhere else the website shows no timetable until
// the whole list is known. `shift` keeps it out of everything a list that was heard whole is good for (wholeList, data.json).
// put = where the one new video went in, when the listener is certain of it. Else only the times move on, which is right until
// the radio comes to the changed place again (until)
const PROV_MAX_MS = 36 * 3600e3, PROV_MIN_MS = 10 * 60000;
function provisional(c, index, b, p, now) {
  const put = +b.put > 0 ? planPut(c.list, c.anchor, c.byId, index, +b.start, +b.put) : null, until = put ? now + PROV_MAX_MS : Math.min(+b.until, now + PROV_MAX_MS);
  return until > now + PROV_MIN_MS ? { ...(put || p), until } : null;
}
async function listenerMoved(env, b, now, D) {
  if (+b.eta > 0 && now > +b.eta + 30 * 60000) return { old: true };   // it could not be sent in time: that loop is over by now
  const { raw, live } = await readLive(env); if (live.undo || await listenerHold(env)) return {};
  const run = JSON.parse((await getState(env, "lisRun")) || "null"), first = !run || run.run !== String(b.run), c = await currentList(env);
  const index = c.list.findIndex(x => x.n == null && x.id === +b.id), p = index >= 0 && +b.start > 0 ? planShift(c.list, c.anchor, c.byId, index, +b.start) : null, late = p && !p.error ? p.late_s : null;
  // a list or times applied with a button meanwhile: the website is right with it, or the next change has come
  const used = live.active && live.mode === "confirmed", right = used && late != null && Math.abs(late) <= 5, over = !first && run.unknown && late != null; if (!first && !over && (!used || right)) return {};
  const waiting = await readPlan(env), asked = waiting && !waiting.status && now - waiting.created < 2 * 3600e3, busy = asked && waiting.by === "phone", loop = sumLen(c.list, c.byId) * 1000, hid = run && now - (run.hid || 0) < loop ? run.hid : undefined, known = (first || over) && !right && late != null && Math.abs(late) <= 2 * 3600;
  const prov = known && !hid && !busy && !(used && live.shift) && !(live.active && live.manual) ? provisional(c, index, b, p, now) : null, page = !live.active ? undefined : live.by === "listener" ? live.page : used ? undefined : live.since;
  if (prov) { if (!await writeLive(env, raw, { active: true, mode: "confirmed", provisional: 1, shift: true, by: "listener", base: c.base, updated: now, since: live.active && live.since || now, confirmed_at: now, facts: { news: prov.gone ? 1 : 0, reorder: false, removed: [], closed: false }, loop_s: prov.loop_s, anchor: prov.anchor, list: prov.list, until: prov.until, page, prev: before(live, D) })) return BUSY; }
  else if (!right && (!live.active || live.mode === "confirmed")) { if (!await writeLive(env, raw, { ...pausedBy(now, before(live, D)), page })) return BUSY; }
  const ends = `短聽程式正在聽完一整輪，大約 ${twTime(+b.eta || now + 13 * 3600e3)} 算出新清單，會自動套用再私訊你。`;
  // the button moves the times on until the whole list is known. Not when another plan is still waiting for an answer
  const plan = known && !prov && !(used && live.shift) && !asked ? await savePlan(env, { by: "listener", base: c.base, ...p, until: +b.until > now ? +b.until : now + 6 * 3600e3 }) : null;
  const text = right ? ["📻 **短聽程式也聽到變動了**", live.shift ? "網站照你平移過的時間顯示。" : "網站照你套用的清單顯示，時間是對的。", ends]
    : prov ? ["🕒 **網站先用暫定時刻表**", `${over ? "沒聽過的影片播完了，接著播" : "電台現在播"} ${entryName(c.list[index], c.byId)}，比原本的時刻表${late >= 0 ? "晚" : "早"} ${lenText(Math.abs(late))}。`,
      prov.gone ? `• 新影片：接在 ${entryName(prov.list[(prov.anchor.index - 2 + prov.list.length) % prov.list.length], c.byId)} 之後，長 ${lenText((+b.start - +b.put) / 1000)}${prov.gone.length ? `\n• 這一輪沒有播：${prov.gone.slice(0, 5).map(x => entryName(x, c.byId)).join("、")}${prov.gone.length > 5 ? ` 等 ${prov.gone.length} 支` : ""}` : ""}` : `多了或少了什麼還不知道，所以只平移時間，用到 ${twTime(prov.until + PLAYER_DELAY_MS)}。`,
      "網站照這樣顯示，並標明「暫定」。之後只要有一支對不上，就馬上收起來。", ends]
    : first && b.unknown ? ["📻 **電台在播沒聽過的影片**", `可能是新影片${+b.last_ok > 0 ? `（上次和時刻表對得上是 ${twTime(+b.last_ok + PLAYER_DELAY_MS)}）` : ""}。網站先不顯示時刻表，只顯示現在播什麼。`, ends]
    : first || over ? [over ? "📻 **沒聽過的影片播完了**" : "📻 **電台和時刻表對不上**", late != null ? `${entryName(c.list[index], c.byId)} 比時刻表${late >= 0 ? "晚" : "早"} ${lenText(Math.abs(late))}。` : "", over ? "網站還在暫停。" : "網站先不顯示時刻表，只顯示現在播什麼。", ends, plan ? "想讓網站先恢復，可以按「先平移時間」：接下來的時間會對，但中間多了或少了什麼還不知道。" : ""]
    : ["⏸ **變動不只一處**", (live.provisional ? "暫定時刻表" : "平移後的時間") + "又對不上，網站先不顯示時刻表。聽完一整輪會自動套用新清單。"];
  await tell(env, { content: text.filter(Boolean).join("\n"), allowed_mentions: NO_PINGS, components: plan ? [rowOf(btn(2, "先平移時間", "lok:" + plan.id))] : [] });
  await setState(env, "lisRun", JSON.stringify({ ...(first ? {} : run), run: String(b.run), told: now, unknown: first && !!b.unknown, hid: live.provisional && !right ? now : hid })); return {};
}
// What an applied list changes, for the DM
function changeLines(old, list, byId) {
  const c = changes(old, list), prev = i => entryName(list[(i - 1 + list.length) % list.length], byId), some = A => A.length > 6 ? A.slice(0, 5).concat(`• 另外 ${A.length - 5} 支`) : A;
  return [...some(c.news.map(i => `• 新增：${entryName(list[i], byId)}，接在 ${prev(i)} 之後${list[i].n != null ? `，長 ${lenText(list[i].len)}${(list[i].cuts || []).length > 1 ? "（可能不只一支）" : ""}` : ""}`)),
    ...some(c.gone.map(i => `• 不再播：${entryName(old[i], byId)}`)), ...some(c.moved.map(i => `• 換位置：${entryName(list[i], byId)}，接在 ${prev(i)} 之後`)),
    ...some(c.lens.map(i => `• 長度改變：${entryName(list[i], byId)}，${lenText(lenOf(old.find(x => x.n == null && x.id === list[i].id), byId))} → ${lenText(lenOf(list[i], byId))}`))];
}
// Was a list that waits for its second hearing (live) heard again in this loop? Only when all of the loop was heard after that
// list was applied. When it began earlier, what it says about the changed places may still be their first hearing: something
// new later in the loop puts off when they come again
// (b.heard = the loop the list was made from: what the listener heard before and after it is not in the list)
const heardAgain = (b, live, loop_s) => { const [from, to] = Array.isArray(b.heard) ? b.heard.map(Number) : []; return from >= live.confirmed_at && to - from >= loop_s * 1000 - LOOP_TOL_MS; };
// Makes the website use a list at once. Returns { text, live } for the DM, or { error }. b: the report of the whole loop;
// none = a button. A button proves nothing: a list that waits for its second hearing goes on waiting
async function applyHeard(env, raw, cur, p, key, now, D, b) {
  const byId = new Map(D.videos.map(v => [v.id, v])), prev = before(cur, D), old = prev || dataList(D), same = sameLoop(old.list, p.list), places = t => same ? [] : changePlaces(old.list, p.list, p.anchor, byId, t), waits = same && prev && !prev.sure, still = waits && !(b && heardAgain(b, prev, p.loop_s));
  if (still && !b && usable(cur, D)) return { live: cur, text: "這份清單已經在用了。下一輪再聽到一次一樣的，才會寫進 data.json。" };   // pressed twice
  const next = still && prev.trial ? changePlaces(prev.trial.old, p.list, p.anchor, byId, now) : places(now), change = next[0] && { ...next[0], until: next.at(-1).at };
  // trial.sure: what the list before was itself. trial.rest: it was not, but all of this loop was heard after it was applied. So
  // what the two lists share was heard twice, and only their differences are left. It does not make the list before sure
  // the change itself: the first such place after the last time the radio was heard on schedule
  const lastOk = b ? +b.last_ok : NaN, first = change && !same && lastOk > now - 3 * DAY && lastOk < now ? places(lastOk)[0] : null;
  const live = { active: true, mode: "confirmed", by: "listener", auto: same && !waits ? "time" : "list", key, base: baseOf(D), updated: now, since: first && first.at < now ? first.at : cur.active && cur.since || now, confirmed_at: now, sure: same && !still ? 1 : undefined, facts: { news: 0, reorder: false, removed: [], closed: true }, loop_s: p.loop_s, anchor: p.anchor, list: p.list,
    trial: change ? { ...change, places: next, old: still ? prev.trial.old : old.list, by: "listener", sure: still ? prev.trial.sure : certain(old.list, prev && prev.sure, D), rest: still ? prev.trial.rest : prev && b && heardAgain(b, prev, p.loop_s) ? 1 : undefined } : undefined, prev: same && prev && prev.trial ? prev.prev : prev && { ...prev, prev: undefined } };
  if (!await writeLive(env, raw, live)) return BUSY;
  if (same) { const k = old.list.findIndex(x => x.n == null && x.id === p.list[p.anchor.index].id), late = k < 0 ? null : lateAt(old.list, old.anchor, byId, k, p.anchor.start);
    return { live, text: `⏱ **時間重新對準了**\n清單沒有變${late == null ? "" : `，電台比時刻表${late >= 0 ? "晚" : "早"} ${Math.abs(late) < 60000 ? (Math.abs(late) / 1000).toFixed(1) + " 秒" : lenText(Math.abs(late) / 1000)}`}。網站已經改用新的時間，${still ? "下一輪再聽到一次一樣的，才會寫進 data.json" : "電腦開著時會自動寫進 data.json"}。` }; }
  return { live, text: ["✅ **新清單已自動套用到網站**（聽完一整輪）", ...changeLines(old.list, p.list, byId), `一輪 ${lenText(sumLen(p.list, byId))}，共 ${p.list.length} 支。`,
    change ? `下一輪會在${next.length > 1 ? `這 ${next.length} 個地方` : "同一個地方"}再聽一次（大約 ${twTime(change.until + PLAYER_DELAY_MS)}）：一樣才寫進 data.json，不一樣就自動改回來。` : ""].filter(Boolean).join("\n").slice(0, 1900) };
}
async function listenerPlan(env, b, now, D) {
  const key = String(b.key || "").slice(0, 160), p = listFromBody(b.plan || {}), byId = new Map(D.videos.map(v => [v.id, v])); if (p.error || !key) return { error: p.error || "key required", status: 400 };
  const known = p.list.filter(x => x.n == null).map(x => x.id);
  if (known.some(id => !byId.has(id)) || new Set(known).size !== known.length || known.length < 3 || p.list.length < 10 || !(p.anchor.index < p.list.length) || p.anchor.start > now || p.list.some(x => (x.n != null || x.len) && !(x.len >= NEW_MIN_S && x.len <= LEN_MAX_S)) || !(Math.abs(sumLen(p.list, byId) - p.loop_s) <= 5)) return { error: "this list cannot be right", status: 400 };
  const { raw, live: cur, changed } = await liveSnapshot(env), hold = await listenerHold(env); if (changed || cur.undo) return BUSY;   // an undo that is not done yet: sent again later
  if (cur.active && cur.mode === "confirmed" && cur.key === key) return { applied: cur.confirmed_at };   // sent twice
  for (const x of p.list) if (x.n != null && !x.title) { const fit = (await matchUploads(env, x.len).catch(() => [])).filter(u => Math.abs(u.len - x.len) <= 1.5); if (fit.length === 1) { x.title = fit[0].title; x.suggested = true; } }
  if (b.page && cur.active && cur.manual) return { same: true };   // this loop was heard only because the observer page had paused the website. It is paused by hand by now, and that stays
  const prev = before(cur, D), old = prev || dataList(D), k = old.list.findIndex(x => x.n == null && x.id === p.list[p.anchor.index].id), same = sameLoop(old.list, p.list);
  if (hold && !same) {   // undone by hand before: no other list without a press
    if ((await getState(env, "lisHeld")) === key) return { held: true };
    const sheet = changeLines(old.list, p.list, byId).filter(l => !l.startsWith("• 新增")).join("\n"), plan = await savePlan(env, { by: "listener", key, base: baseOf(D), ...p, sheet }); await tell(env, { content: "你按過「還原」，所以這份沒有自動套用。\n" + planText(plan, byId), allowed_mentions: NO_PINGS, components: planButtons(plan.id) }); await setState(env, "lisHeld", key); return { held: true };
  }
  // the list is the one the website had before the pause: a pause because of the observer page stays until that is disproved.
  // New times are used at once when the listener had begun the loop by itself, because the radio was off the schedule
  const late = same && k >= 0 ? Math.abs(lateAt(old.list, old.anchor, byId, k, p.anchor.start)) : null;
  if (same && cur.active && cur.mode === "observing" && !cur.manual && !disproved(b, cur) && (b.page || late != null && late < RETIME_MS)) return listenerSame(env, b, now, D);
  if (same && cur.trial && usable(cur, D)) return heardTrial(env, raw, cur, p, key, b, now);
  // (while the website is paused, a list that waits for its second hearing has had it now: that is more than "no change")
  if (same && !(prev && prev.trial && heardAgain(b, prev, p.loop_s)) && late != null && late < RETIME_MS) return listenerSame(env, b, now, D);
  const r = await applyHeard(env, raw, cur, p, key, now, D, b); if (r.error) return r;
  await savePlan(env, { by: "listener", key, base: baseOf(D), list: p.list, anchor: p.anchor, loop_s: p.loop_s, status: "applied" }); await setState(env, "lisRun", "");
  await tell(env, { content: r.text, allowed_mentions: NO_PINGS, components: undoButtons(now) }); return { applied: now };
}
// A whole loop of the very list that waits for its second hearing (applied with a button): now with the exact lengths. When
// the loop went over the changed place again, or was begun after the list was applied, that was the second hearing
async function heardTrial(env, raw, cur, p, key, b, now) {
  const twice = heardAgain(b, cur, p.loop_s), after = (L, x) => L[(L.indexOf(x) - 1 + L.length) % L.length];
  for (const x of p.list) if (x.n != null) { const y = cur.list.find(y => y.n != null && Math.abs(y.len - x.len) <= 5 && after(cur.list, y).id === after(p.list, x).id); if (y && y.title && !y.suggested) x.title = y.title; if (y && y.tracks) x.tracks = y.tracks; }
  if (!await writeLive(env, raw, { ...cur, key, auto: "list", updated: now, confirmed_at: now, loop_s: p.loop_s, anchor: p.anchor, list: p.list, sure: twice ? 1 : undefined, trial: twice ? undefined : cur.trial, checked_at: twice ? now : undefined })) return BUSY;
  await setState(env, "lisRun", ""); await tell(env, { content: `✅ **${twice ? "新清單已確認" : "和你套用的清單一樣"}**\n短聽程式聽完一整輪，${twice ? "又聽到同樣的變動。電腦開著時會自動寫進 data.json。" : "順序和長度都對。下一輪再聽到一次變動，就寫進 data.json。"}`, allowed_mentions: NO_PINGS, components: undoButtons(now) }); return { applied: now };
}
const otherRun = async (env, b) => { const run = JSON.parse((await getState(env, "lisRun")) || "null"); return !!run && run.run !== String(b.run); };   // a late report about an earlier change
// The website is paused because of something the observer page saw at that time. b.heard is there only when every video of the
// loop was recognised by its sound: such a loop, heard on until after that, says that the list is as it was. Nothing else does.
// b.sounds: since when the listener has known every sound for sure. Without that it proves nothing against the page
const disproved = (b, live) => { const at = live.by === "listener" ? live.page : live.since; return at == null || Array.isArray(b.heard) && +b.heard[1] > at && !!b.sounds && +b.sounds <= at; };
async function listenerSame(env, b, now, D) {
  if (b.event === "same" && await otherRun(env, b)) return { over: true };
  const { raw, live } = await readLive(env); if (live.undo) return { same: true }; await setState(env, "lisRun", "");
  if (!live.active || wholeList(live) || live.manual) return { same: true };   // the site was not paused, or by hand
  // the observer page saw something that this loop does not disprove: from here on the pause is the page's, and another loop follows
  if (!disproved(b, live)) return !live.by || await writeLive(env, raw, { ...(live.provisional ? { ...pausedBy(now, live.prev), since: live.page } : live), by: undefined, page: undefined, updated: now }) ? { same: true } : BUSY;
  if (!await writeLive(env, raw, usable(live.prev, D) ? { ...live.prev, updated: now } : { active: false, updated: now })) return BUSY;
  if (Array.isArray(b.heard) && b.sounds) await setState(env, "lisSame", JSON.stringify({ from: +b.sounds, to: +b.heard[1] })); await tell(env, "✅ **清單沒有變**\n短聽程式確認電台照原本的順序播，網站恢復原本的時刻表。"); return { same: true };
}
async function listenerHeard(env, b, now, D) {
  const { raw, live, changed } = await liveSnapshot(env); if (changed) return BUSY;
  if (!live.active || live.mode !== "confirmed" || !live.trial || live.confirmed_at !== +b.id || live.base !== baseOf(D)) return { over: true };
  const { trial, ...rest } = live;
  if (b.result === "same") {
    if (now < (trial.until || trial.at)) return { early: true };
    const more = trial.rest || certain(trial.old, trial.sure, D) ? null : trialOver(live.list, live.anchor, D, now);
    // nothing more to hear: all the rest of it was heard twice, the list before it is certain, or this is the list of data.json
    if (!more) return await writeLive(env, raw, { ...rest, sure: 1, updated: now, checked_at: now }) ? {} : BUSY;   // the next DM comes when it is in data.json
    if (!await writeLive(env, raw, { ...rest, trial: more, updated: now, confirmed_at: now })) return BUSY;
    await tell(env, { content: `🔎 **這處變動又聽到了**\n但前一份清單也只聽過一次，所以還不寫進 data.json。和 data.json 有 ${more.places.length} 個地方不同，下一輪會逐一再聽（大約 ${twTime(more.until + PLAYER_DELAY_MS)}）。`, allowed_mentions: NO_PINGS, components: undoButtons(now) }); return {};
  }
  const index = trial.old.findIndex(x => x.n == null && x.id === +b.video); if (b.result !== "back" || index < 0 || !(+b.start > 0)) return { error: "result, video and start required", status: 400 };
  // the earlier list, with the time heard just now. When something in it was heard only once itself, that is heard again
  const anchor = { index, start: Math.round(+b.start) }, known = certain(trial.old, trial.sure, D), wait = known ? null : trialOver(trial.old, anchor, D, now);
  const more = wait ? { auto: "list", trial: wait } : { auto: "time", sure: known };
  if (!await writeLive(env, raw, { ...rest, ...more, by: "listener", updated: now, confirmed_at: now, list: trial.old, anchor, loop_s: undefined, key: undefined, prev: undefined, back: true })) return BUSY;
  await tell(env, "↩ **已自動改回原本的清單**\n下一輪的同一個位置，電台照原本的順序播，所以那次變動只播了一次。網站的時間已經重新對準。"); return {};
}
async function listenerFailed(env, b, now) {
  if (await otherRun(env, b)) return { over: true };
  const run = JSON.parse((await getState(env, "lisRun")) || "null") || { run: String(b.run) }, n = (run.failed || 0) + 1; await setState(env, "lisRun", JSON.stringify({ ...run, failed: n }));
  const { live } = await readLive(env); if (n > 2) return {};
  await tell(env, `⚠ **聽了一輪，還算不出新清單**\n${mdEsc(String(b.why || "原因不明").slice(0, 300))}\n${live.active && live.mode !== "confirmed" ? "網站維持暫停，只顯示現在播什麼。" : ""}短聽程式會自動再聽一輪。`); return {};
}
// The program that writes data.json is on the same computer: what keeps it from doing so, once per reason
async function writerNews(env, w) {
  const tag = [w.key, w.state, w.undo ? "undo" : "", w.open ? "open" : "", String(w.why || "").replace(/\d+/g, "").slice(0, 40)].join(":"); if ((await getState(env, "lisWriter")) === tag) return;
  await tell(env, `⚠ **${w.undo ? "data.json 還沒還原" : "新清單還沒寫進 data.json"}**\n${w.open ? "自動更新沒有順利完成。" + mdEsc(String(w.open).slice(0, 300)) + "\n" : w.state === "failed" ? "自動更新沒有成功，檔案都已經放回原樣。" : "自動更新在等："}${mdEsc(String(w.why || "").slice(0, 400))}\n${w.undo ? "" : "網站照樣用新清單，不受影響。"}`); await setState(env, "lisWriter", tag);
}
// "Undo" on a list that was applied by itself, and "apply again" after that
async function listenerButton(env, k, id, now, add) {
  const D = (await loadRadio(env)).D, { raw, live, changed } = await liveSnapshot(env), again = c => ({ ...add("清單狀態剛剛有變動，請再按一次。"), components: c });
  if (k === "lre") {
    const plan = await readPlan(env); if (!plan || plan.id !== id || plan.base !== baseOf(D)) return add("這份清單已經不能用了，沒有套用。"); if (live.undo) return { ...add(UNDOING), components: [rowOf(btn(2, "重新套用", "lre:" + id))] };
    if (changed) return again([rowOf(btn(2, "重新套用", "lre:" + id))]); const r = await applyHeard(env, raw, live, plan, plan.key, now, D); if (r.error) return again([rowOf(btn(2, "重新套用", "lre:" + id))]);
    await setState(env, "lisHold", ""); return { content: r.text, components: undoButtons(r.live.confirmed_at) };
  }
  if (changed) return again(undoButtons(id));
  if (live.active && live.mode === "confirmed" && String(live.confirmed_at) === id) {
    const hold = await holdBack(env, now, { undone: live.confirmed_at, cancelled: live.confirmed_at }); if (!await writeLive(env, raw, usable(live.prev, D) ? { ...live.prev, updated: now } : { active: false, updated: now })) { await hold.release(); return again(undoButtons(id)); }
    if (live.key) await setState(env, "lisHeld", live.key); const plan = await readPlan(env);
    return { ...add("↩ 已還原，網站改回套用前的清單。如果電台真的變了，時間會對不上。data.json 更新之前，短聽程式不會再自動套用。"), components: plan && plan.key === live.key ? [rowOf(btn(2, "重新套用", "lre:" + plan.id))] : [] };
  }
  if (!live.active && String(live.done) === id) {   // already in data.json: the maintainer's computer puts the earlier files back
    if (!live.undo) { const hold = await holdBack(env, now, { wait: true }); if (!await writeLive(env, raw, { ...live, updated: now, undo: now })) { await hold.release(); return again(undoButtons(id)); } }
    return add("↩ 已記下。電腦開著的話，大約 10 到 20 分鐘會把 data.json 和網站改回來，完成後再私訊你。");
  }
  return add(!live.active && String(live.undone) === id ? "這份清單已經還原了。" : "這份清單已經被更新的取代，沒有還原。");
}
// "Undo" was pressed while the computer was just writing that list, or before the new data.json was seen here: the list got
// into data.json all the same. From here on it is the undo of a written list. A list the maintainer confirmed since then stays,
// and so does a pause by hand (the undo goes on after it). A pause the observer made by itself ends here, or the two would wait
// for each other; the observer reports again afterwards
async function lateUndo(env, now) {
  const h = JSON.parse((await getState(env, "lisHold")) || "null"); if (!h || !h.cancelled) return; const R = await loadRadio(env);
  if (R.bundled || !(Math.abs(Date.parse(R.D.list_confirmed) - h.cancelled) < 60000)) return;
  const { raw, live } = await readLive(env), used = live.active && live.mode === "confirmed"; if (live.undo || used && live.confirmed_at > h.cancelled) return;
  const hold = await holdBack(env, now, { wait: true }); if (!await writeLive(env, raw, { ...(live.active && live.manual && !used ? live : { active: false }), updated: now, done: h.cancelled, undo: now, auto: "list" })) await hold.release();
}
// Waiting for data.json to be the earlier one again (copies of it may be up to 10 minutes old)
async function listenerUndone(env, raw, live, now) {
  if (now - live.undo < 10 * 60000) return;
  // read from the website itself: neither an old copy nor the one inside the Worker says that the files are back
  const D = await freshData(env).catch(e => (console.log("undo: cannot see data.json yet: " + e.message), null)); if (!D) return;
  const h = JSON.parse((await getState(env, "lisHold")) || "null") || {}, at = Date.parse(D.list_confirmed || 0), back = at < live.done - 60000;
  if (!back && at <= live.done + 60000 && (!h.base || h.base === baseOf(D))) return;   // still the list that is to be undone
  // first what the listener may do, then the state
  await setState(env, "lisHold", back ? JSON.stringify({ at: now, base: baseOf(D), undone: live.done }) : "");   // not back: data.json has a newer list by now, nothing left to undo or to hold back
  if (!await writeLive(env, raw, { active: false, updated: now, undone: live.done }, true) || !back) return;
  await tell(env, "↩ **data.json 和網站都已改回原本的清單**\ndata.json 下次更新之前，短聽程式不會再自動套用。");
}
// "Time looks wrong?" on the website: { visitor (random id kept in that browser), video }. No IP is stored, only a
// one-way tag that changes every day (sync_reports, 7 days). Enough different people within 20 minutes = one DM.
const REPORT_NEED = 3, REPORT_WINDOW_MS = 20 * 60000, REPORT_QUIET_MS = 2 * 3600e3;
async function visitorReport(request, env) {
  const out = (o, status = 200) => { const r = json(o, status); r.headers.set("Access-Control-Allow-Origin", "*"); return r; };
  try {
    const text = await request.text(); let b = null; try { b = text.length <= 300 ? JSON.parse(text) : null; } catch (e) {}
    const visitor = String(b?.visitor || ""), video = +b?.video; if (!/^[\w-]{8,40}$/.test(visitor) || !Number.isInteger(video) || video < 0 || video > 2000) return out({ error: "bad report" }, 400);
    const now = Date.now(), ip = request.headers.get("CF-Connecting-IP") || "", day = new Date(now).toISOString().slice(0, 10);
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.OBSERVER_TOKEN || ""}|${day}|${ip}`))), net = [...h.slice(0, 9)].map(x => x.toString(16).padStart(2, "0")).join("");
    if (await schedulePaused(env)) return out({ ok: true, paused: true });
    // one per person and network in the window, in one statement
    const r = await env.DB.prepare(`INSERT INTO sync_reports (at, visitor, net, video_id, offset_s) SELECT ?, ?, ?, ?, 0
      WHERE NOT EXISTS (SELECT 1 FROM sync_reports WHERE at > ? AND (visitor = ? OR net = ?))`).bind(now, visitor, net, video, now - REPORT_WINDOW_MS, visitor, net).run();
    if (!r.meta.changes) return out({ ok: true });
    const n = (await env.DB.prepare("SELECT COUNT(DISTINCT net) AS n FROM sync_reports WHERE at > ?").bind(now - REPORT_WINDOW_MS).first()).n;
    if (n < REPORT_NEED) return out({ ok: true });
    // only the request that moves the time on sends the DM
    const won = await env.DB.prepare("INSERT INTO state (k, v) VALUES ('reportDm', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(state.v AS INTEGER) < ?").bind(String(now), now - REPORT_QUIET_MS).run();
    if (won.meta.changes) { const beat = +(await getState(env, "obsBeat")) || 0, lis = await listenerState(env);
      await dm(env, { content: `🙋 **${n} 位訪客回報「時間不對」**（20 分鐘內）\n${lis && now - lis.at < LISTENER_ALIVE_MS ? "短聽程式每半小時會聽一次，如果真的有變動，它會自己處理。" : beat && now - beat < 70 * 60000 ? "觀測頁正在跑，如果真的有變動，它會自己處理。" : "觀測頁沒有在跑，請看一眼電台。"}\n\n${REPORT_HINT}`, allowed_mentions: NO_PINGS, components: await reportButtons(env) }); }
    return out({ ok: true });
  } catch (e) { console.error("report failed:", e && e.stack || e); return out({ error: "try again later" }, 503); }
}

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
    if (i.type === 4 && i.data.name === "next") return json({ type: 8, data: { choices: await autocompleteSongs(env, String(opt("song") || ""), langOf(i)) } });
    if (i.type === 4 && i.data.name === "remind") { const f = ((i.data.options || [])[0]?.options || []).find(o => o.focused); return json({ type: 8, data: { choices: await autocompleteSongs(env, String(f?.value || ""), langOf(i)) } }); }
    // (v73) Buttons in the owner's DM about a server's request: the message is replaced by the decision.
    if (i.type === 3) {
      const [k, gid] = String(i.data.custom_id || "").split(":");
      if (userOf(i) === env.NOTIFY_USER_ID && LIST_BUTTONS.has(k)) return json({ type: 7, data: { allowed_mentions: NO_PINGS, components: [], ...await listButton(env, i, k, gid) } });
      if (userOf(i) !== env.NOTIFY_USER_ID || !gid || (k !== "gok" && k !== "gno")) return quiet(tr_(L, "ownerOnly"));
      const msg = await decideGuild(env, gid, k === "gok");
      return json({ type: 7, data: { content: (i.message?.content || "") + "\n\n" + msg, components: [], allowed_mentions: NO_PINGS } });
    }
    if (i.type !== 2) return reply(tr_(L, "unknown"));
    switch (i.data.name) {
      case "help": return reply(tr_(L, "help").replace("\n`/help`", tr_(L, "remHelp") + tr_(L, "folHelp") + "\n`/help`") + "\n" + tr_(L, "helpMore"));
      // (12-13) while the radio's list is changing, no schedule is guessed
      case "now": case "next": case "list": { if (await schedulePaused(env)) return reply(tr_(L, "paused")); }
    }
    switch (i.data.name) {
      case "now": return reply(await cmdNow(env, L));
      case "next": return reply(await cmdNext(env, L, String(opt("song") || ""), Math.min(10, Math.max(1, opt("count") || 3))));
      case "list": return reply(await cmdList(env, L, opt("page") || 1));
      case "recent": {
        const lang = opt("lang") || L;   // translation language: the option, otherwise the user's language
        const kw = String(opt("keyword") || "").trim();   // optional: only messages whose original or translation contains it
        const rows = (await recentOwnerMessages(env, 30, 5, kw)).reverse();   // the latest 5, shown oldest first like a chat
        if (!rows.length) return reply(kw ? tr_(L, "noMatch", { q: mdEsc(kw) }) : tr_(L, "noOwner"));
        const av = await getState(env, "ownerAvatar") || "";
        return json({ type: 4, data: { embeds: rows.map(m => ownerEmbed(m.text, m.tr, m.published_at, m.author, m.avatar || av, lang)), allowed_mentions: NO_PINGS } });
      }
      case "subscribe": return quiet(await cmdSubscribe(env, i, L, opt("lang")));
      case "unsubscribe": return quiet(await cmdUnsubscribe(env, i, L));
      case "webhook": return quiet(await cmdWebhook(env, i, L));
      case "radio": { const text = await cmdRadio(env, i, L);   // status also offers the buttons for a change nobody recorded
        if (userOf(i) !== env.NOTIFY_USER_ID || (i.data.options || [])[0]?.name !== "status") return quiet(text);
        return json({ type: 4, data: { content: text.slice(0, 1700) + "\n\n" + REPORT_HINT, flags: 64, components: await reportButtons(env) } }); }
      case "remind": return quiet(await cmdRemind(env, i, L));
      case "follow": return quiet(await cmdFollow(env, i, L, opt("lang")));
      case "unfollow": return quiet(await cmdUnfollow(env, i, L));
      case "servers": return quiet(await cmdServers(env, i, L));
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
  const { results } = await env.DB.prepare(`SELECT id, published_at, author, avatar, text, tr FROM owner_messages WHERE published_at >= ?${where} ORDER BY published_at DESC LIMIT ?`)
    .bind(...(like ? [since, like, like, limit] : [since, limit])).all();
  return results.map(r => ({ ...r, tr: r.tr ? JSON.parse(r.tr) : null }));
}

// ============================================================================================
// 5. Cleanup (YouTube API policy: data read without user login may be kept 30 days at most)
// ============================================================================================
async function cleanup(env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM owner_messages WHERE published_at < ?").bind(new Date(now - 30 * DAY).toISOString()),
    env.DB.prepare("DELETE FROM state WHERE k LIKE 'chg:%' AND CAST(v AS INTEGER) < ?").bind(now - 7 * DAY),
    env.DB.prepare("DELETE FROM sync_reports WHERE at < ?").bind(now - 7 * DAY),
    env.DB.prepare("DELETE FROM state WHERE k LIKE 'yt:%' AND k < ?").bind("yt:" + quotaDay(now - 7 * DAY)),
    env.DB.prepare("DELETE FROM outbox WHERE created_at < ?").bind(now - DAY),
    env.DB.prepare("DELETE FROM posts WHERE created_at < ?").bind(now - 2 * DAY)
  ]);
}

// ============================================================================================
// Viewer count (v60)
// ============================================================================================
// The stream's liveStreamingDetails.concurrentViewers (videos.list, 1 unit) every minute, or every VIEWERS_EVERY_MIN minutes
// once the day has used VIEWERS_SLOW_AT units (v69: the chat alone takes about 7,200 a day, so a whole day at one a minute
// would leave little room under VIEWERS_QUOTA_STOP; this way a day ends near 8,600), for the site
// (GET /api/viewers) and a DM each time a new step is reached (20,000, 30,000, ...; each step at most once a day).
// The Worker counts the YouTube units it spends per quota day (Google resets the quota at midnight Pacific time):
// from VIEWERS_QUOTA_STOP on, the count pauses and the rest of the day's 10,000 is left for the chat.
const VIEWERS_EVERY_MIN = 2, VIEWERS_SLOW_AT = 8000, VIEWERS_QUOTA_STOP = 9000, VIEWERS_STEP0 = 20000, VIEWERS_STEP = 10000;
const quotaDay = (t = Date.now()) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });   // YYYY-MM-DD
async function ytSpend(env, units) {   // a failed count never blocks the call itself
  try { await env.DB.prepare("INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + CAST(excluded.v AS INTEGER)").bind("yt:" + quotaDay(), String(units)).run(); }
  catch (e) { console.log("unit count failed:", e.message); }
}
const ytUsed = async env => +(await getState(env, "yt:" + quotaDay())) || 0;
const viewersEvery = used => used < VIEWERS_SLOW_AT ? 1 : VIEWERS_EVERY_MIN;
async function viewersWatch(env, minute) {
  const used = await ytUsed(env); if (minute % viewersEvery(used)) return;
  const prev = JSON.parse((await getState(env, "viewers")) || "null") || {};
  if (used >= VIEWERS_QUOTA_STOP) { if (!prev.paused) await setState(env, "viewers", JSON.stringify({ ...prev, paused: true, used })); return; }
  await ytSpend(env, 1);
  const q = new URLSearchParams({ part: "liveStreamingDetails", id: env.VIDEO_ID, key: env.YT_API_KEY });
  const r = await fetch(`${yt(env)}/videos?${q}`);
  if (!r.ok) throw new Error(`videos ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const d = (await r.json()).items?.[0]?.liveStreamingDetails || {}, n = d.concurrentViewers != null ? +d.concurrentViewers : null;
  await setState(env, "viewers", JSON.stringify({ n, at: Date.now(), paused: false, used: used + 1 }));
  if (n == null || n < VIEWERS_STEP0) return;
  const step = VIEWERS_STEP0 + Math.floor((n - VIEWERS_STEP0) / VIEWERS_STEP) * VIEWERS_STEP, sent = JSON.parse((await getState(env, "viewersSent")) || "{}");
  for (const k in sent) if (Date.now() - sent[k] > DAY) delete sent[k];
  if (sent[step]) return;
  sent[step] = Date.now(); await setState(env, "viewersSent", JSON.stringify(sent));   // recorded first: a failed DM is not repeated at the next count
  await dm(env, `👁 ZTMY TV 同時觀看人數達到 ${step.toLocaleString("en-US")} 人（現在 ${n.toLocaleString("en-US")} 人）\nhttps://youtu.be/${env.VIDEO_ID}`);
}
// (v62) the YouTube quota units the Worker has spent today (its own count; the quota day is Pacific time), for edit mode
async function apiQuota(env) { return { day: quotaDay(), used: await ytUsed(env), limit: 10000, viewers_stop: VIEWERS_QUOTA_STOP }; }
async function apiViewers(env) {
  const v = JSON.parse((await getState(env, "viewers")) || "null") || {};
  return { viewers: v.n ?? null, at: v.at || null, paused: !!v.paused, every_min: viewersEvery(v.used || 0) };
}

// ============================================================================================
// Helpers
// ============================================================================================
async function getState(env, k) {
  const row = await env.DB.prepare("SELECT v FROM state WHERE k = ?").bind(k).first();
  return row ? row.v : null;
}
// several at once -> { k: v }, without those that are not there
async function getStates(env, keys) {
  const { results } = await env.DB.prepare(`SELECT k, v FROM state WHERE k IN (${keys.map(() => "?").join(", ")})`).bind(...keys).all();
  return Object.fromEntries((results || []).map(r => [r.k, r.v]));
}
async function setState(env, k, v) {
  await env.DB.prepare("INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, v).run();
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}
// Public read-only API: any website or program may call it (CORS *). Short caching keeps repeated calls cheap.
const PAUSE_NOTE = "The radio's list is changing (or a new list is not in data.json yet): the schedule is paused until the new list is confirmed. /api/live has the details.";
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
      // (12-13) the schedule endpoints say when the schedule is paused instead of giving times from a list that is changing
      case "/api/now": case "/api/next": case "/api/list": { const p = await schedulePaused(env);
        if (p) return out({ paused: true, mode: p.mode || "observing", since: p.since ? new Date(p.since).toISOString() : null, note: PAUSE_NOTE }, 200, 30); }
    }
    switch (url.pathname.replace(/\/+$/, "")) {
      case "/api/now": return out(await apiNow(env));
      case "/api/next": {
        if (!q("song")) return out({ error: "missing ?song=" }, 400);
        const count = Math.min(10, Math.max(1, parseInt(q("count"), 10) || 3));
        const r = await apiNext(env, q("song"), count);
        return r ? out(r) : out({ error: "no song matches", query: q("song") }, 404);
      }
      case "/api/songs": return out(await apiSongs(env, q("q")), 200, 300);
      case "/api/list": return out(await apiList(env), 200, 60);
      case "/api/checks": return out(await checksWithTimes(env), 200, 60);
      case "/api/viewers": return out(await apiViewers(env), 200, 30);
      case "/api/quota": return out(await apiQuota(env), 200, 60);
      case "/api/time": { const r = out({ now: Date.now() }, 200, 0); r.headers.set("Cache-Control", "no-store"); return r; }   // (v63) the observer checks the computer's clock against it
      case "/api/owner-messages": return out(await recentOwnerMessages(env, 30, 100), 200, 60);
      case "/api/live": { const live = await liveNow(env), R = await loadRadio(env);
        // while the schedule is paused: what the fingerprints say is playing (fresh only)
        if (live.active && live.mode !== "confirmed") { const n = await lastHeard(env, baseOf(R.D)); if (n && Date.now() - n.sent < FP_NOW_FRESH_MS) live.now = n; }
        // base: the data.json the numbers belong to. A list in use keeps the one it was made for, whatever data.json is by now
        const { prev, key, page, ...shown } = live, own = shown.active && shown.mode === "confirmed" && shown.base; return out(own ? shown : { ...shown, base: R.bundled ? undefined : baseOf(R.D) }, 200, 30); }
      default: return out({ error: "unknown endpoint", see: "/api" }, 404, 3600);
    }
  } catch (e) {
    console.error("api failed:", e && e.stack || e);
    return out({ error: "could not read the radio data, try again later" }, 503, 0);
  }
}

