import type { Pool, PoolClient } from "pg";
import type { Meeting, Participant } from "../domain";
import type { Store, Tx } from "../ports";

const M = `id, code, status, host_secret_hash AS "hostSecretHash", password_hash AS "passwordHash",
  waiting_room AS "waitingRoom", locked, max_participants AS "maxParticipants",
  e2ee, expires_at AS "expiresAt"`;
const P = `id, display_name AS "displayName", role, state, rejoin_hash AS "rejoinHash",
  session_sid AS "sessionSid", session_at::float8 AS "sessionAt", reserved_until AS "reservedUntil"`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const values = (p: Omit<Participant, "id">) =>
  [p.displayName, p.role, p.state, p.rejoinHash, p.sessionSid, p.sessionAt, p.reservedUntil];

function tx(db: PoolClient, meeting: Meeting): Tx {
  return {
    meeting,
    participants: async () =>
      (await db.query<Participant>(`SELECT ${P} FROM participants WHERE meeting_id = $1`, [meeting.id])).rows,
    insert: async (p) => (await db.query<Participant>(
      `INSERT INTO participants (display_name, role, state, rejoin_hash, session_sid, session_at, reserved_until, meeting_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${P}`, [...values(p), meeting.id])).rows[0]!,
    save: async (p) => { await db.query(
      `UPDATE participants SET display_name=$1, role=$2, state=$3, rejoin_hash=$4, session_sid=$5,
       session_at=$6, reserved_until=$7 WHERE id=$8 AND meeting_id=$9`, [...values(p), p.id, meeting.id]); },
    // Becoming active starts the plan clock: expires_at turns from "unused expiry" into "start + time limit".
    setStatus: async (s) => {
      const r = await db.query<{ status: Meeting["status"]; expiresAt: Date }>(
        `UPDATE meetings SET status=$1::text,
           ended_at   = CASE WHEN $1::text='ended'  THEN now() END,
           started_at = CASE WHEN $1::text='active' THEN now() ELSE started_at END,
           expires_at = CASE WHEN $1::text='active' THEN now() + max_minutes * interval '1 minute' ELSE expires_at END
         WHERE id=$2 RETURNING status, expires_at AS "expiresAt"`, [s, meeting.id]);
      meeting.status = r.rows[0]!.status;
      meeting.expiresAt = r.rows[0]!.expiresAt;
    },
    setLocked: async (locked) => { await db.query(`UPDATE meetings SET locked=$1 WHERE id=$2`, [locked, meeting.id]); meeting.locked = locked; },
    setWaitingRoom: async (on) => { await db.query(`UPDATE meetings SET waiting_room=$1 WHERE id=$2`, [on, meeting.id]); meeting.waitingRoom = on; },
    enqueue: async (action, identity) => { await db.query(
      `INSERT INTO outbox (action, room, identity) VALUES ($1,$2,$3)`, [action, meeting.id, identity ?? null]); },
    firstSighting: async (id) => (await db.query(
      `INSERT INTO media_events (id) VALUES ($1) ON CONFLICT DO NOTHING`, [id])).rowCount === 1,
  };
}

export function pgStore(pool: Pool): Store {
  return {
    findByCode: async (code) =>
      (await pool.query<Meeting>(`SELECT ${M} FROM meetings WHERE code = $1 AND expires_at > now()`, [code])).rows[0] ?? null,
    findByRejoin: async (meetingId, hash) => (await pool.query<Participant>(
      `SELECT ${P} FROM participants WHERE meeting_id = $1 AND rejoin_hash = $2`, [meetingId, hash])).rows[0] ?? null,
    participantsOf: async (meetingId) => !UUID.test(meetingId) ? [] :
      (await pool.query<Participant>(`SELECT ${P} FROM participants WHERE meeting_id = $1 ORDER BY created_at`, [meetingId])).rows,
    createMeeting: async (m) => (await pool.query<Meeting>(
      `INSERT INTO meetings (code, host_secret_hash, password_hash, waiting_room, e2ee, max_participants, max_minutes, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now() + interval '24 hours')
       ON CONFLICT (code) DO NOTHING RETURNING ${M}`,
      [m.code, m.hostSecretHash, m.passwordHash, m.waitingRoom, m.e2ee, m.maxParticipants, m.maxMinutes])).rows[0] ?? null,
    async withMeetingLock(meetingId, fn) {
      if (!UUID.test(meetingId)) return null;
      const db = await pool.connect();
      try {
        await db.query("BEGIN");
        const m = (await db.query<Meeting>(`SELECT ${M} FROM meetings WHERE id = $1 FOR UPDATE`, [meetingId])).rows[0];
        const result = m ? await fn(tx(db, m)) : null;
        await db.query("COMMIT");
        return result;
      } catch (err) {
        await db.query("ROLLBACK");
        throw err;
      } finally {
        db.release();
      }
    },
  };
}
