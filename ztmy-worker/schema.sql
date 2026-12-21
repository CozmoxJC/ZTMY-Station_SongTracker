-- Run once: npx wrangler d1 execute ztmy-radio --remote --file=schema.sql

-- Small key/value store for the Worker's own state (live chat id, next page token, DM channel, last alert).
CREATE TABLE IF NOT EXISTS state (
  k TEXT PRIMARY KEY,
  v TEXT
);

-- Channel-owner messages. Kept for 30 days only (YouTube API policy for data read without user login).
CREATE TABLE IF NOT EXISTS owner_messages (
  id TEXT PRIMARY KEY,          -- YouTube message id, so the same message is never stored twice
  published_at TEXT NOT NULL,   -- ISO time from YouTube
  author TEXT,                  -- display name
  avatar TEXT,                  -- the author's profile image URL as YouTube gives it (shown on the site, never downloaded)
  text TEXT NOT NULL,           -- original message
  tr TEXT,                      -- translations as JSON: {"zh-TW": "...", "en": "...", ...}; {} = nothing to translate
  tr_tries INTEGER DEFAULT 0,   -- failed translation attempts (retried each minute, up to 10)
  dm_msg TEXT,                  -- id of the Discord DM about this message, so a late translation can be added to it
  created_at INTEGER NOT NULL   -- when we stored it (ms)
);
CREATE INDEX IF NOT EXISTS idx_owner_published ON owner_messages (published_at);
-- (v77, migrate-008.sql) Only messages still waiting for a translation, for the per-minute retry (no full scan).
CREATE INDEX IF NOT EXISTS idx_owner_untranslated ON owner_messages (created_at) WHERE tr IS NULL;
-- Added in v57 (an existing database needs it once): ALTER TABLE owner_messages ADD COLUMN avatar TEXT;

-- Anonymous "sync" reports from the website: how far a visitor had to shift the schedule.
-- No IP, no account: a random id generated in the visitor's browser and a one-way, daily-changing network tag,
-- so one person is counted once.
CREATE TABLE IF NOT EXISTS sync_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,          -- ms
  visitor TEXT NOT NULL,        -- random id from the browser
  net TEXT,                     -- one-way, daily-changing tag of the visitor's network (never the IP itself)
  video_id INTEGER,             -- which video the visitor synced on
  offset_s INTEGER NOT NULL     -- total shift in seconds (+ = radio is later than the page)
);
CREATE INDEX IF NOT EXISTS idx_sync_at ON sync_reports (at);
-- Server channels that asked for ACAね's messages with /subscribe, and the translation language chosen there.
CREATE TABLE IF NOT EXISTS subscriptions (
  channel_id TEXT PRIMARY KEY,  -- Discord channel id
  guild_id TEXT,                -- Discord server id; NULL = a person's own DMs (/follow, v73), channel_id is then their DM channel
  lang TEXT NOT NULL,           -- translation language: zh-TW, zh-CN, en, ja or ko
  created_by TEXT,              -- Discord user id of whoever subscribed
  created_at INTEGER NOT NULL   -- ms
);

-- Messages posted to those channels, so a translation that arrives late can be added to them. Kept for 2 days.
CREATE TABLE IF NOT EXISTS posts (
  msg_id TEXT NOT NULL,         -- owner_messages.id
  channel_id TEXT NOT NULL,
  discord_msg TEXT NOT NULL,    -- id of the Discord message in that channel
  lang TEXT NOT NULL,
  created_at INTEGER NOT NULL,  -- ms
  PRIMARY KEY (msg_id, channel_id)
);

-- Webhooks added with /webhook add (bot owner only), for servers that do not want the bot itself.
-- The URL lets anyone who has it post in that channel, so it is kept only here and never shown in full.
CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,          -- the webhook's id (the number in its URL)
  url TEXT NOT NULL,
  lang TEXT NOT NULL,           -- translation language
  label TEXT,                   -- a name to recognise it by, e.g. whose server it is
  created_at INTEGER NOT NULL   -- ms
);

-- /remind: a DM a few minutes before a song plays.
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,        -- Discord user id; the DM goes to this person only
  song TEXT NOT NULL,           -- song name as in the schedule
  lang TEXT NOT NULL,           -- language of the reminder text (the person's Discord language when it was set)
  lead_min INTEGER NOT NULL,    -- minutes before the song starts
  repeat INTEGER NOT NULL,      -- 1 = every time it plays, 0 = once
  next_at INTEGER NOT NULL,     -- ms: when to send the next DM
  created_at INTEGER NOT NULL,  -- ms
  lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_reminders_next ON reminders (next_at);
CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders (user_id);

-- (v73) Servers that may use /subscribe: a server's first /subscribe becomes a request the bot owner approves or
-- rejects from a DM. Servers already subscribed before v73 count as approved.
CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,    -- Discord server id
  status TEXT NOT NULL,         -- pending, approved, rejected or revoked
  name TEXT,                    -- server name when it asked (for the owner's list)
  members INTEGER,              -- approximate member count when it asked
  requested_by TEXT,            -- Discord user id of the admin who asked
  channel_id TEXT,              -- the channel it asked from (subscribed on approval)
  lang TEXT,                    -- the translation language it asked for
  request_dm TEXT,              -- id of the owner's DM with the buttons (edited after the decision)
  created_at INTEGER NOT NULL,  -- ms
  decided_at INTEGER            -- ms
);

-- Pending channel and webhook broadcasts, up to 20 per queue wakeup.
CREATE TABLE IF NOT EXISTS outbox (
  msg_id TEXT NOT NULL,         -- owner_messages.id
  target TEXT NOT NULL,         -- a channel id, or "wh:" + webhook id
  lang TEXT NOT NULL,
  created_at INTEGER NOT NULL,  -- ms
  -- (v77, migrate-008.sql) limited retry and queued translation edits
  tries INTEGER NOT NULL DEFAULT 0,    -- failed attempts with an unknown result (a 429 does not count)
  next_at INTEGER NOT NULL DEFAULT 0,  -- ms: not tried again before this
  discord_msg TEXT,             -- NULL: still to post; otherwise the posted message, to be edited with its translation
  tried_at INTEGER,             -- ms: a post that may have been delivered (channel: first unknown result; webhook: before sending)
  PRIMARY KEY (msg_id, target)
);
-- (v77) Only rows tried before (next_at > 0), so new rows cost no index write.
CREATE INDEX IF NOT EXISTS idx_outbox_retry ON outbox (next_at) WHERE next_at > 0;
