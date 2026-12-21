-- (v77) Only for going back from the v77 Worker to an older one. The older Worker does not know about queued edits or
-- posts that may already have been delivered: it would post them again as new messages. This holds the v77 Worker, then
-- sets those rows aside in outbox_held (nothing is thrown away).
-- 1. Back up:  npx wrangler d1 export ztmy-radio --remote --output=<file outside the repository>
-- 2. Run this file, wait two minutes and run it again:
--      npx wrangler d1 execute ztmy-radio --remote --file=rollback-008.sql
-- 3. Look at the result, and repeat step 2 until ready = 1:
--      npx wrangler d1 execute ztmy-radio --remote --command="SELECT * FROM rollback_status"
--    running: a drain may still be sending. unsafe: rows to set aside. cooling: rows Discord asked to send later, which
--    the older Worker would send at once.
-- 4. Deploy the older Worker. New messages wait in the outbox meanwhile, and it sends them.
-- To deploy v77 again, see resume-008.sql. Do not remove outbox_held before that.

-- The v77 Worker starts no drain while this row exists, and nothing it does removes it.
INSERT OR REPLACE INTO state (k, v) VALUES ('outboxHold', '1');
-- No new edits: saving a late translation then fails as a whole, and the older Worker translates that message itself.
CREATE TRIGGER IF NOT EXISTS outbox_hold BEFORE INSERT ON outbox
  WHEN NEW.discord_msg IS NOT NULL AND EXISTS (SELECT 1 FROM state WHERE k = 'outboxHold')
BEGIN
  SELECT RAISE(ABORT, 'outbox_hold: rolling back to an older Worker');
END;
CREATE TABLE IF NOT EXISTS outbox_held AS SELECT * FROM outbox WHERE 0;
-- running: a lease that was not released counts for a minute after it runs out (a drain has 25 s to start its last
-- request, which has 10 s). unsafe: an edit, or a post that may have been delivered.
CREATE VIEW IF NOT EXISTS rollback_status AS
  SELECT *, (on_hold = 1 AND running = 0 AND unsafe = 0 AND cooling = 0) AS ready FROM (SELECT
    (SELECT COUNT(*) FROM state WHERE k = 'outboxHold') AS on_hold,
    (SELECT COUNT(*) FROM state WHERE k = 'outboxLease' AND CAST(v AS INTEGER) + 60000 > CAST(strftime('%s', 'now') AS INTEGER) * 1000) AS running,
    (SELECT COUNT(*) FROM outbox WHERE discord_msg IS NOT NULL OR tries > 0 OR tried_at IS NOT NULL) AS unsafe,
    (SELECT COUNT(*) FROM outbox WHERE next_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000) AS cooling,
    (SELECT COUNT(*) FROM outbox) AS waiting,
    (SELECT COUNT(*) FROM outbox_held) AS set_aside);
-- Only once no drain is running, so a row being sent is not moved away from its result.
INSERT INTO outbox_held SELECT * FROM outbox
  WHERE (discord_msg IS NOT NULL OR tries > 0 OR tried_at IS NOT NULL) AND (SELECT running FROM rollback_status) = 0;
-- The clock may move on after the copy, so only a row whose exact copy is there is removed; any other waits for the next run.
DELETE FROM outbox
  WHERE (discord_msg IS NOT NULL OR tries > 0 OR tried_at IS NOT NULL) AND (SELECT running FROM rollback_status) = 0
    AND EXISTS (SELECT 1 FROM outbox_held h
      WHERE (h.msg_id, h.target, h.lang, h.created_at, h.tries, h.next_at, h.discord_msg, h.tried_at)
        IS (outbox.msg_id, outbox.target, outbox.lang, outbox.created_at, outbox.tries, outbox.next_at, outbox.discord_msg, outbox.tried_at));
