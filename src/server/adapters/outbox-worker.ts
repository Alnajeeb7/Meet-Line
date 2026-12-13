import type { Pool } from "pg";
import type { Role } from "../domain";
import type { Media, OutboxAction } from "../ports";

interface Job { id: string; action: OutboxAction; room: string; identity: string | null }

// Claiming pushes run_after forward: a lease that doubles as exponential backoff.
const CLAIM = `UPDATE outbox SET attempts = attempts + 1,
    run_after = now() + interval '1 second' * power(2, least(attempts + 2, 8))
  WHERE id IN (SELECT id FROM outbox WHERE done_at IS NULL AND run_after <= now()
               ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 20)
  RETURNING id, action, room, identity`;

/** Call right after any commit that enqueues, and also on a short timer. */
export async function drainOutbox(pool: Pool, media: Media): Promise<void> {
  const { rows } = await pool.query<Job>(CLAIM);
  await Promise.all(rows.map(async (j) => {
    try {
      if (j.action === "delete_room") await media.deleteRoom(j.room);
      else if (j.identity && j.action === "remove_participant") await media.removeParticipant(j.room, j.identity);
      else if (j.identity && j.action === "mute_participant") await media.muteParticipant(j.room, j.identity);
      else if (j.identity && j.action === "set_role") {
        // Read the CURRENT role at execution time, so a retried job can never push a stale one.
        const r = await pool.query<{ role: Role }>(`SELECT role FROM participants WHERE id = $1 AND meeting_id = $2`, [j.identity, j.room]);
        if (r.rows[0]) await media.setRole(j.room, j.identity, r.rows[0].role);
      }
      await pool.query(`UPDATE outbox SET done_at = now() WHERE id = $1`, [j.id]);
    } catch (err) {
      await pool.query(`UPDATE outbox SET last_error = $2 WHERE id = $1`, [j.id, String(err).slice(0, 500)]);
    }
  }));
}
