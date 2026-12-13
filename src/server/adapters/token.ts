import { AccessToken, TrackSource } from "livekit-server-sdk";

export type Role = "host" | "cohost" | "guest";

export interface Grant {
  room: string;       // internal room UUID, never the public meeting code
  identity: string;   // server-generated, never client-supplied
  displayName: string;
  role: Role;
  canShareScreen: boolean;
}

export async function issueToken(g: Grant, apiKey: string, apiSecret: string): Promise<string> {
  const at = new AccessToken(apiKey, apiSecret, {
    identity: g.identity,
    name: g.displayName,
    ttl: "10m",
    metadata: JSON.stringify({ role: g.role }),
  });
  const sources = [TrackSource.CAMERA, TrackSource.MICROPHONE];
  if (g.canShareScreen) sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);

  // Moderation goes through our API, so browsers never receive roomAdmin.
  at.addGrant({
    roomJoin: true,
    room: g.room,
    canSubscribe: true,
    canPublish: true,
    canPublishData: true,
    canPublishSources: sources,
    canUpdateOwnMetadata: false,
  });
  return at.toJwt();
}
