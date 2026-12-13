import type { Metadata } from "next";
import { retentionDays } from "@/server/legal";

export const metadata: Metadata = { title: "Security" };
const H2 = "mt-8 text-2xl font-semibold tracking-tight";

export default function Security() {
  const contact = process.env.CONTACT_EMAIL;
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-3 text-muted">
      <h1 className="text-3xl font-semibold tracking-tight text-fg">Security</h1>
      <p>What protects your meetings, and, just as important, what doesn&apos;t.</p>

      <h2 className={H2 + " text-fg"}>Every meeting</h2>
      <ul className="list-disc space-y-1 ps-6">
        <li>Audio and video are encrypted between your browser and our media server (DTLS-SRTP). Pages and signalling use HTTPS and secure WebSockets.</li>
        <li>The media server forwards each person&apos;s stream to the others. To do that in a normal meeting it handles the media unencrypted in memory. It does not record it.</li>
        <li>Meeting links are not guessable, and meeting codes are rate limited. Passwords are stored as slow salted hashes. Host and rejoin secrets are stored only as hashes and live in HttpOnly cookies.</li>
        <li>Hosts can use a waiting room, set a password, lock the meeting, mute people, and remove anyone. Removing someone ends their access on the server first, then disconnects them.</li>
        <li>Chat is not stored. It exists only for the people in the meeting while it is open.</li>
      </ul>

      <h2 className={H2 + " text-fg"}>End-to-end encrypted meetings</h2>
      <p>When the host turns on end-to-end encryption, each browser encrypts audio, video and chat before sending, with a key that is generated in the host&apos;s browser. The key is in the invite link after the <code>#</code>. Browsers never send that part of a link to a server, so neither our web server nor our media server ever receives it. The media server forwards data it cannot decrypt.</p>
      <h3 className="mt-2 font-semibold text-fg">What it does not hide</h3>
      <ul className="list-disc space-y-1 ps-6">
        <li>That a meeting exists, its code, the display names people choose, who joins and when, and how long it lasts.</li>
        <li>Your IP address, which is needed to carry the call, and the size and timing of the data.</li>
        <li>Anything shared with the full link elsewhere. Anyone who has the whole link has the key, and the app you paste it into may be able to read it.</li>
      </ul>
      <h3 className="mt-2 font-semibold text-fg">The honest limits</h3>
      <ul className="list-disc space-y-1 ps-6">
        <li>The code that does the encrypting is delivered by this website each time you open it. A compromised or malicious website could deliver altered code. End-to-end encryption protects against a curious or breached media server, not against a hostile website.</li>
        <li>There is no per-person identity check yet, so you can&apos;t independently confirm who is on the other end beyond trusting who you sent the link to.</li>
        <li>Recording is not offered, because it cannot work without defeating the encryption.</li>
      </ul>

      <h2 className={H2 + " text-fg"}>Your data</h2>
      <p>Meeting records and participant names are deleted {retentionDays()} days after a meeting ends. See the <a className="underline" href="/privacy">privacy notice</a>.</p>

      <h2 className={H2 + " text-fg"}>Reporting a vulnerability</h2>
      <p>{contact ? <>Email <a className="underline" href={`mailto:${contact}?subject=Security`}>{contact}</a> with the details and how to reproduce it.</> : "Contact the operator of this site with the details and how to reproduce it."} Please give us reasonable time to fix a problem before sharing it publicly.</p>
    </article>
  );
}
