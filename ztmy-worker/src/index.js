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
//
// Secrets (set with `npx wrangler secret put NAME`): YT_API_KEY, DISCORD_TOKEN, GEMINI_API_KEY
// Settings: see [vars] in wrangler.toml

import { langOf, t as tr_, cmdNow, cmdNext, cmdList, autocompleteSongs } from "./bot.js";

const DAY = 86400000;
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
    if (url.pathname === "/api/owner-messages" && request.method === "GET") return cors(env, json(await recentOwnerMessages(env, 30, 100)), request);
    if (url.pathname === "/api/sync" && request.method === "POST") return cors(env, await saveSync(request, env), request);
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
async function translate(env, text) {
  if (!env.GEMINI_API_KEY) return null;
  const prompt = `Translate this live-chat message by the Japanese band ZUTOMAYO into Traditional Chinese (Taiwan), Simplified Chinese, English, Japanese and Korean.
Keep emoji, names and song titles as they are. If the message is already in a target language, copy it unchanged for that language.
Reply with JSON only, keys exactly: ${LANGS.join(", ")}.

Message:
${text}`;
  // GEMINI_MODEL may list several models, comma-separated: the next one is tried when one fails.
  // Free models are often briefly overloaded (503) or rate limited (429), so each gets one more try after 2 s.
  const models = String(env.GEMINI_MODEL || "").split(",").map(x => x.trim()).filter(Boolean);
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(`${gemini(env)}/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } }),
        });
        if (!r.ok) {
          const err = new Error(`gemini ${model} ${r.status}: ${(await r.text()).slice(0, 200)}`);
          err.retry = r.status === 503 || r.status === 429 || r.status >= 500;
          throw err;
        }
        const parts = (await r.json()).candidates[0].content.parts.filter(x => !x.thought && x.text);   // skip "thinking" parts if any
        const out = JSON.parse(parts[parts.length - 1].text);
        return Object.fromEntries(LANGS.filter(l => typeof out[l] === "string").map(l => [l, out[l]]));
      } catch (e) {
        console.error("translate failed:", e.message || e);
        if (!e.retry) break;   // not an overload: no point retrying this model
        if (attempt === 0) await new Promise(res => setTimeout(res, 2000));
      }
    }
  }
  return null;
}

// Messages made only of emoji / YouTube emoji codes (":face-red-heart-shape:") have nothing to translate.
function needsTranslation(text) {
  return /[\p{L}\p{N}]/u.test(text.replace(/:[a-z0-9_-]+:/gi, ""));
}

// Owner messages whose translation failed (e.g. the model was overloaded): try again each minute, up to 10 times,
// and add the translation to the DM that was already sent.
async function retryTranslations(env) {
  const { results } = await env.DB.prepare("SELECT id, published_at, author, text, dm_msg FROM owner_messages WHERE tr IS NULL AND tr_tries < 10 AND created_at > ? ORDER BY created_at LIMIT 3")
    .bind(Date.now() - DAY).all();
  for (const m of results) {
    const tr = await translate(env, m.text);
    if (!tr) { await env.DB.prepare("UPDATE owner_messages SET tr_tries = tr_tries + 1 WHERE id = ?").bind(m.id).run(); continue; }
    await env.DB.prepare("UPDATE owner_messages SET tr = ? WHERE id = ?").bind(JSON.stringify(tr), m.id).run();
    if (m.dm_msg) await editDm(env, m.dm_msg, ownerMessageText(m.text, tr, m.published_at, m.author));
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
  if (!r.ok) throw new Error(`discord ${path} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

async function dm(env, content) {
  let ch = await getState(env, "dmChannel");
  if (!ch) {   // a DM channel with the user is created once and remembered
    ch = (await discord(env, "/users/@me/channels", { recipient_id: env.NOTIFY_USER_ID })).id;
    await setState(env, "dmChannel", ch);
  }
  return (await discord(env, `/channels/${ch}/messages`, { content: content.slice(0, 2000) })).id;   // message id, to edit it later
}
async function editDm(env, messageId, content) {
  const ch = await getState(env, "dmChannel");
  if (ch) await discord(env, `/channels/${ch}/messages/${messageId}`, { content: content.slice(0, 2000) }, "PATCH");
}

// <t:unix:f> is a Discord timestamp: each reader sees it in their own time zone.
function ownerMessageText(text, tr, publishedAt, author, lang = "zh-TW") {
  const t = `<t:${Math.floor(Date.parse(publishedAt) / 1000)}:f>`;
  const lines = [`📢 **${author || "老闆"}** ${t}`, `> ${text}`];
  if (tr && tr[lang] && tr[lang] !== text) lines.push(`🌐 ${tr[lang]}`);
  return lines.join("\n");
}

async function interactions(request, env) {
  const body = await request.text();
  const ok = await verifyDiscord(env.DISCORD_PUBLIC_KEY, request.headers.get("X-Signature-Ed25519"), request.headers.get("X-Signature-Timestamp"), body);
  if (!ok) return new Response("Bad signature", { status: 401 });   // Discord requires rejecting unsigned requests
  const i = JSON.parse(body);
  if (i.type === 1) return json({ type: 1 });   // PING when you save the Interactions Endpoint URL
  const L = langOf(i), opt = name => (i.data.options || []).find(o => o.name === name)?.value;   // L: the user's Discord language
  const reply = content => json({ type: 4, data: { content: String(content).slice(0, 2000) } });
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
        const rows = await recentOwnerMessages(env, 30, 5);
        return reply(rows.length ? rows.map(m => ownerMessageText(m.text, m.tr, m.published_at, m.author, lang)).join("\n\n") : tr_(L, "noOwner"));
      }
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
async function recentOwnerMessages(env, days, limit) {
  const since = new Date(Date.now() - days * DAY).toISOString();
  const { results } = await env.DB.prepare("SELECT id, published_at, author, text, tr FROM owner_messages WHERE published_at >= ? ORDER BY published_at DESC LIMIT ?")
    .bind(since, limit).all();
  return results.map(r => ({ ...r, tr: r.tr ? JSON.parse(r.tr) : null }));
}

async function saveSync(request, env) {
  let b;
  try { b = await request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const visitor = String(b.visitor || "").slice(0, 40), offset = Math.round(Number(b.offset)), video = Number.isInteger(b.video) ? b.video : null;
  if (!/^[A-Za-z0-9-]{8,40}$/.test(visitor) || !Number.isFinite(offset) || Math.abs(offset) > 6 * 3600) return json({ error: "bad data" }, 400);
  // Simple spam guard: at most 60 reports per minute in total, and one per visitor per minute.
  const minAgo = Date.now() - 60000;
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_reports WHERE at > ?").bind(minAgo).first();
  const { m } = await env.DB.prepare("SELECT COUNT(*) AS m FROM sync_reports WHERE at > ? AND visitor = ?").bind(minAgo, visitor).first();
  if (n >= 60 || m >= 1) return json({ ok: false, reason: "rate limited" }, 429);
  await env.DB.prepare("INSERT INTO sync_reports (at, visitor, video_id, offset_s) VALUES (?, ?, ?, ?)").bind(Date.now(), visitor, video, offset).run();
  return json({ ok: true });
}

// ============================================================================================
// 5. Radio-change detection from sync reports
// ============================================================================================
// Ordinary player delay is seconds to about a minute, so only shifts of 2+ minutes count. If at least 3 different
// visitors in the last 6 hours needed roughly the same shift (within 60 s of each other), something changed.
async function detectDrift(env) {
  const { results } = await env.DB.prepare("SELECT visitor, offset_s FROM sync_reports WHERE at > ? AND abs(offset_s) >= 120 ORDER BY at DESC")
    .bind(Date.now() - 6 * 3600000).all();
  const latest = new Map();   // one (latest) report per visitor
  for (const r of results) if (!latest.has(r.visitor)) latest.set(r.visitor, r.offset_s);
  const offs = [...latest.values()].sort((a, b) => a - b);
  let best = [];
  for (let i = 0; i < offs.length; i++) {   // largest group of offsets that fit in a 60 s window
    const g = offs.filter(o => o >= offs[i] && o <= offs[i] + 60);
    if (g.length > best.length) best = g;
  }
  if (best.length < 3) return;
  const median = best[Math.floor(best.length / 2)];
  const last = JSON.parse((await getState(env, "lastDrift")) || "null");
  if (last && Date.now() - last.at < 12 * 3600000 && Math.abs(last.offset - median) < 60) return;   // already told you
  await setState(env, "lastDrift", JSON.stringify({ at: Date.now(), offset: median }));
  const mm = `${Math.floor(Math.abs(median) / 60)}:${String(Math.abs(median) % 60).padStart(2, "0")}`;
  await dm(env, `⚠️ 電台可能有變動：最近 6 小時內有 ${best.length} 位訪客按對時按鈕時，都需要調整約 ${median > 0 ? "+" : "−"}${mm}（分:秒）。\n請看一下電台（是否重新開播、新增或調換影片），並記錄一筆新的開始時間。`);
}

// ============================================================================================
// 6. Cleanup (YouTube API policy: data read without user login may be kept 30 days at most)
// ============================================================================================
async function cleanup(env) {
  await env.DB.prepare("DELETE FROM owner_messages WHERE published_at < ?").bind(new Date(Date.now() - 30 * DAY).toISOString()).run();
  await env.DB.prepare("DELETE FROM sync_reports WHERE at < ?").bind(Date.now() - 7 * DAY).run();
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
// CORS: lets only the website (SITE_ORIGIN) call the API from a browser.
// SITE_ORIGIN may list several origins, comma-separated (e.g. the site plus http://localhost:8000 for local testing).
function cors(env, res, request) {
  const h = new Headers(res.headers), allowed = (env.SITE_ORIGIN || "").split(",").map(x => x.trim()), origin = request && request.headers.get("Origin");
  h.set("Access-Control-Allow-Origin", origin && allowed.includes(origin) ? origin : allowed[0]);
  h.set("Vary", "Origin");
  h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type");
  return new Response(res.body, { status: res.status, headers: h });
}
