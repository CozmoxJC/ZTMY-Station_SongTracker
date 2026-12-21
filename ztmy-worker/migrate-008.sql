-- (v77) Apply once to an existing database (one that already has the outbox from migrate-006.sql), before deploying
-- the v77 Worker:  npx wrangler d1 execute ztmy-radio --remote --file=migrate-008.sql
-- A database created from the current schema.sql already has all of this: do not run it there (ALTER TABLE would fail).
-- Before going back to an older Worker, run rollback-008.sql.
-- Limited retry and queued translation edits for channel and webhook broadcasts. Existing rows start with no tries,
-- due now, and still to post.
ALTER TABLE outbox ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outbox ADD COLUMN next_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outbox ADD COLUMN discord_msg TEXT;
ALTER TABLE outbox ADD COLUMN tried_at INTEGER;
-- (v77) Only rows tried before (next_at > 0), so new rows cost no index write.
CREATE INDEX IF NOT EXISTS idx_outbox_retry ON outbox (next_at) WHERE next_at > 0;
-- The per-minute translation retry reads only messages still without a translation instead of every stored message.
CREATE INDEX IF NOT EXISTS idx_owner_untranslated ON owner_messages (created_at) WHERE tr IS NULL;
