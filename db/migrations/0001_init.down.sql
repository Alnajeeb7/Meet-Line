-- Rollback for 0001. Destroys all data. Rehearse on a copy, never on production without a backup.
DROP TABLE IF EXISTS outbox, media_events, participants, meetings, users CASCADE;
