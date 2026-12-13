import type { Pool } from "pg";
import { ParticipantInfo_Kind } from "@livekit/protocol";
import type { RoomServiceClient } from "livekit-server-sdk";
import type { Deps } from "../ports";
import { handleMediaEvent } from "../use-cases";
import { drainOutbox } from "./outbox-worker";

/** Repairs drift from lost webhooks. Run every minute, from one worker. */
export async function reconcile(deps: Deps, pool: Pool, rooms: RoomServiceClient): Promise<void> {
  // Read the database BEFORE the media server, so a brand-new session is never marked gone.
  const { rows } = await pool.query<{ room: string; identity: string; sid: string }>(
    `SELECT meeting_id AS room, id AS identity, session_sid AS sid FROM participants WHERE session_sid IS NOT NULL`);
  const live = new Set<string>();
  const run = Date.now();

  for (const r of await rooms.listRooms()) {
    for (const p of await rooms.listParticipants(r.name)) {
      if (p.kind !== ParticipantInfo_Kind.STANDARD) continue;
      live.add(p.sid);
      await handleMediaEvent(deps, {
        id: `rec-${run}-${p.sid}`, type: "participant_joined",
        room: r.name, identity: p.identity, sid: p.sid, at: Number(p.joinedAt),
      });
    }
  }
  for (const s of rows.filter((x) => !live.has(x.sid))) {
    await handleMediaEvent(deps, { ...s, id: `rec-${run}-gone-${s.sid}`, type: "participant_left", at: 0 });
  }
  await drainOutbox(pool, deps.media);
}
