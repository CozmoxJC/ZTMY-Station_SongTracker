-- Run once on a database created before v73 (server approval for /subscribe, /follow, the outbox):
--   npx wrangler d1 execute ztmy-radio --remote --file=migrate-006.sql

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

-- (v73) Posts still to send when there were too many targets for one run (20 at once, then 20 a minute).
CREATE TABLE IF NOT EXISTS outbox (
  msg_id TEXT NOT NULL,         -- owner_messages.id
  target TEXT NOT NULL,         -- a channel id, or "wh:" + webhook id
  lang TEXT NOT NULL,
  created_at INTEGER NOT NULL,  -- ms
  PRIMARY KEY (msg_id, target)
);

-- servers that already had a subscription
INSERT OR IGNORE INTO guilds (guild_id, status, created_at, decided_at)
  SELECT DISTINCT guild_id, 'approved', strftime('%s','now') * 1000, strftime('%s','now') * 1000 FROM subscriptions WHERE guild_id IS NOT NULL AND guild_id <> '';
