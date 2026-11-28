-- Run once on a database created before /remind existed:
--   npx wrangler d1 execute ztmy-radio --remote --file=migrate-005.sql

-- /remind: a DM a few minutes before a song plays.
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,        -- Discord user id; the DM goes to this person only
  song TEXT NOT NULL,           -- song name as in the schedule
  lang TEXT NOT NULL,           -- language of the reminder text (the person's Discord language when it was set)
  lead_min INTEGER NOT NULL,    -- minutes before the song starts
  repeat INTEGER NOT NULL,      -- 1 = every time it plays, 0 = once
  next_at INTEGER NOT NULL,     -- ms: when to send the next DM
  created_at INTEGER NOT NULL   -- ms
);
CREATE INDEX IF NOT EXISTS idx_reminders_next ON reminders (next_at);
CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders (user_id);
