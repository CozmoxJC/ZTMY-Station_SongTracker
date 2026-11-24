-- Run once on a database created before network tags existed:
--   npx wrangler d1 execute ztmy-radio --remote --file=migrate-002.sql
ALTER TABLE sync_reports ADD COLUMN net TEXT;
