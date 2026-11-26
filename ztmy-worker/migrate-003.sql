-- Run once on a database created before channel subscriptions existed:
--   npx wrangler d1 execute ztmy-radio --remote --file=migrate-003.sql

-- Server channels that asked for ACAね's messages with /subscribe, and the translation language chosen there.
CREATE TABLE IF NOT EXISTS subscriptions (
  channel_id TEXT PRIMARY KEY,  -- Discord channel id
  guild_id TEXT,                -- Discord server id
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
