/** Quick capability check for the create screen. The media SDK repeats the authoritative check at join time. */
export function e2eeLikelySupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { RTCRtpScriptTransform?: unknown; RTCRtpSender?: { prototype: object } };
  return !!w.RTCRtpScriptTransform || (!!w.RTCRtpSender && "createEncodedStreams" in w.RTCRtpSender.prototype);
}
