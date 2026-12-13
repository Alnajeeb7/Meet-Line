import { RoomServiceClient, TrackSource, TwirpError, WebhookReceiver } from "livekit-server-sdk";
import { ParticipantInfo_Kind } from "@livekit/protocol";
import type { Media } from "../ports";
import type { MediaEvent } from "../use-cases";
import { issueToken } from "./token";

const ignoreMissing = (err: unknown) => {
  if (!(err instanceof TwirpError && err.code === "not_found")) throw err;
};

export function livekitMedia(url: string, key: string, secret: string) {
  const rooms = new RoomServiceClient(url, key, secret);
  const webhooks = new WebhookReceiver(key, secret);

  const media: Media = {
    ensureRoom: async (name, maxParticipants) => {
      await rooms.createRoom({ name, maxParticipants, emptyTimeout: 300, departureTimeout: 120 });
    },
    issueToken: (g) => issueToken({ ...g, canShareScreen: true }, key, secret),
    removeParticipant: (room, identity) => rooms.removeParticipant(room, identity).catch(ignoreMissing),
    deleteRoom: (room) => rooms.deleteRoom(room).catch(ignoreMissing),
    muteParticipant: async (room, identity) => {
      try {
        const info = await rooms.getParticipant(room, identity);
        // Microphone only, and only ever to muted=true: the server never switches anyone's devices on.
        for (const t of info.tracks)
          if (t.source === TrackSource.MICROPHONE && !t.muted) await rooms.mutePublishedTrack(room, identity, t.sid, true);
      } catch (err) { ignoreMissing(err); }
    },
    setRole: (room, identity, role) =>
      rooms.updateParticipant(room, identity, { metadata: JSON.stringify({ role }) }).then(() => undefined).catch(ignoreMissing),
  };

  /** Verifies the signature. Returns null for events we do not police. */
  async function parseWebhook(rawBody: string, authorization?: string): Promise<MediaEvent | null> {
    const e = await webhooks.receive(rawBody, authorization);
    if (e.event !== "participant_joined" && e.event !== "participant_left") return null;
    // Recorders, agents and other server-side participants are not users.
    if (!e.room || !e.participant || e.participant.kind !== ParticipantInfo_Kind.STANDARD) return null;
    return {
      id: e.id, type: e.event, room: e.room.name,
      identity: e.participant.identity, sid: e.participant.sid, at: Number(e.createdAt),
    };
  }
  return { media, parseWebhook, rooms };
}
