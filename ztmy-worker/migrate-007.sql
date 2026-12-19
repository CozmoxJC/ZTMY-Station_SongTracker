-- Apply once to the existing reminders table before enabling the v74 consumer.
-- Milliseconds since epoch. Zero means the reminder is eligible for delivery.
ALTER TABLE reminders ADD COLUMN lease_until INTEGER NOT NULL DEFAULT 0;
