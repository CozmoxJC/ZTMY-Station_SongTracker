-- Run once on a database created before translation retries existed:
--   npx wrangler d1 execute ztmy-radio --remote --file=migrate-001.sql
ALTER TABLE owner_messages ADD COLUMN tr_tries INTEGER DEFAULT 0;
ALTER TABLE owner_messages ADD COLUMN dm_msg TEXT;
