-- Run once on a database created before webhooks existed:
--   npx wrangler d1 execute ztmy-radio --remote --file=migrate-004.sql

-- Webhooks added with /webhook add (bot owner only), for servers that do not want the bot itself.
-- The URL lets anyone who has it post in that channel, so it is kept only here and never shown in full.
CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,          -- the webhook's id (the number in its URL)
  url TEXT NOT NULL,
  lang TEXT NOT NULL,           -- translation language
  label TEXT,                   -- a name to recognise it by, e.g. whose server it is
  created_at INTEGER NOT NULL   -- ms
);
