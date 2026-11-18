-- Saved compensation notifications.
--
-- A compensation charge (lost or severely damaged book) must leave the borrower
-- a message they can come back to, and that message has to keep working after
-- the charge is paid. So the notification is a permanent record that is RENDERED
-- with the charge's current state, rather than a frozen sentence that goes stale
-- the moment money moves.
--
-- dedupe_key replaces the reminder-specific reminder_loan_id column. Both were
-- doing the same job - "write this notification at most once for this event" -
-- and having two separate mechanisms is how they drift apart. One generated
-- column, one unique key, keyed by a caller-supplied string such as
-- 'COMPENSATION:57' or 'REMINDER:412'.
ALTER TABLE notifications
  ADD COLUMN dedupe_key VARCHAR(140)
    GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.dedupe_key'))) STORED,
  ADD UNIQUE KEY uq_notif_dedupe (dedupe_key);

-- Carry any reminders that already exist onto the new key before the old
-- column goes, so none is lost and none is duplicated.
UPDATE notifications
   SET data = JSON_SET(data, '$.dedupe_key', CONCAT('REMINDER:', reminder_loan_id))
 WHERE type = 'REMINDER' AND reminder_loan_id IS NOT NULL;

ALTER TABLE notifications
  DROP INDEX idx_notif_reminder_loan,
  DROP COLUMN reminder_loan_id;

-- fine_id links the notification to the charge it is about. It is a real column
-- rather than something dug out of the JSON because the payment flow has to
-- find the notification again when money is recorded.
ALTER TABLE notifications
  ADD COLUMN fine_id INT NULL AFTER data,
  ADD CONSTRAINT fk_notif_fine FOREIGN KEY (fine_id) REFERENCES fines(id) ON DELETE SET NULL,
  ADD KEY idx_notif_fine (fine_id);

-- Bookmarked: "keep this one". ON DELETE SET NULL means deleting a charge leaves
-- the notification readable - it just stops being able to show a live balance.
ALTER TABLE notifications
  ADD COLUMN is_bookmarked TINYINT(1) NOT NULL DEFAULT 0 AFTER is_read;

-- Lets the centre tell "unchanged since it was sent" from "the charge behind
-- this moved since then".
ALTER TABLE notifications
  ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;

-- One place to find a member's saved and unread notifications.
ALTER TABLE notifications
  ADD KEY idx_notif_bookmark (user_id, is_bookmarked);