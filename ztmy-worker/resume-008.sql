-- (v77) Undoes rollback-008.sql AFTER the v77 Worker has been deployed again. It comes back on hold and sends nothing.
-- 1. Deploy the v77 Worker and wait two minutes.
-- 2. Run this file, then look at the result:
--      npx wrangler d1 execute ztmy-radio --remote --file=resume-008.sql
--      npx wrangler d1 execute ztmy-radio --remote --command="SELECT * FROM rollback_status"
--    on_hold = 0: deliveries go on. on_hold = 1: nothing was changed, because the v77 Worker has not answered in the last
--    two minutes or a drain is still running; wait a minute and run it again.
-- 3. Optional, once on_hold = 0:  DROP TRIGGER outbox_hold; DROP VIEW rollback_status;
-- Posts that may have been delivered stay in outbox_held to look at; they are not sent again.

-- The v77 Worker writes the time into this row every minute. An older one does not, and it would post queued edits.
DELETE FROM state WHERE k = 'outboxHold' AND (SELECT running FROM rollback_status) = 0
  AND CAST(v AS INTEGER) > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 120000;
-- Edits go back with their tries and waiting time, and leave outbox_held only once they are queued.
INSERT OR IGNORE INTO outbox (msg_id, target, lang, created_at, tries, next_at, discord_msg)
  SELECT msg_id, target, lang, CAST(strftime('%s', 'now') AS INTEGER) * 1000, tries, next_at, discord_msg FROM outbox_held
  WHERE discord_msg IS NOT NULL AND NOT EXISTS (SELECT 1 FROM state WHERE k = 'outboxHold');
DELETE FROM outbox_held WHERE discord_msg IS NOT NULL AND EXISTS (SELECT 1 FROM outbox o
  WHERE o.msg_id = outbox_held.msg_id AND o.target = outbox_held.target AND o.discord_msg = outbox_held.discord_msg);
