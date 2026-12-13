import type { Pool } from "pg";

export interface HousekeepingReport {
  expiredUnused: number; endedOverLimit: number;
  purgedEvents: number; purgedOutbox: number; purgedMeetings: number;
}

/**
 * Scheduled cleanup, run about once a minute by exactly one worker (SKILL.md section 17).
 *
 * Every state change is a single SQL statement. A concurrent join holds the meeting row lock, so the
 * UPDATE waits for it, then re-checks its WHERE clause against the committed row. A meeting that just
 * became active is therefore never marked expired.
 */
export async function housekeeping(pool: Pool, retentionDays: number): Promise<HousekeepingReport> {
  // Unused meetings: created but nobody was ever admitted. No media room exists, so nothing to delete.
  const expired = await pool.query(`UPDATE meetings SET status = 'expired' WHERE status = 'created' AND expires_at <= now()`);

  // Plan time limit reached. The state change and the room-deletion job commit together.
  const ended = await pool.query(
    `WITH due AS (
       UPDATE meetings SET status = 'ended', ended_at = now() WHERE status = 'active' AND expires_at <= now() RETURNING id)
     INSERT INTO outbox (action, room) SELECT 'delete_room', id::text FROM due`);

  const events = await pool.query(`DELETE FROM media_events WHERE received_at < now() - interval '7 days'`);
  const outbox = await pool.query(`DELETE FROM outbox WHERE done_at IS NOT NULL AND done_at < now() - interval '7 days'`);
  // Guest identity records leave with their meeting (participants cascade). The outbox has no foreign key on purpose.
  const meetings = await pool.query(
    `DELETE FROM meetings WHERE status IN ('ended','expired')
       AND COALESCE(ended_at, expires_at) < now() - make_interval(days => $1::int)`, [retentionDays]);

  return {
    expiredUnused: expired.rowCount ?? 0, endedOverLimit: ended.rowCount ?? 0,
    purgedEvents: events.rowCount ?? 0, purgedOutbox: outbox.rowCount ?? 0, purgedMeetings: meetings.rowCount ?? 0,
  };
}
