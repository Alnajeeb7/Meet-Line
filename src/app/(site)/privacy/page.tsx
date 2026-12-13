import type { Metadata } from "next";
import { Alert } from "@/components/ui";
import { retentionDays } from "@/server/legal";

export const metadata: Metadata = { title: "Privacy" };
const H2 = "mt-8 text-xl font-semibold tracking-tight text-fg";

export default function Privacy() {
  const days = retentionDays();
  const contact = process.env.CONTACT_EMAIL;
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-3 text-muted">
      <h1 className="text-3xl font-semibold tracking-tight text-fg">Privacy notice</h1>
      <Alert tone="warn">Draft for the operator. This text describes what the software does. Have a lawyer review and adapt it to your jurisdiction and business before you launch.</Alert>

      <h2 className={H2}>What we process</h2>
      <ul className="list-disc space-y-1 ps-6">
        <li><strong className="text-fg">Meeting details:</strong> the meeting code, its settings (waiting room, lock, encryption, limits), and times. A password is stored only as a salted hash.</li>
        <li><strong className="text-fg">Participants:</strong> the display name you type, your role (host, co-host or guest) and your status in the meeting. No email, phone number or account is needed.</li>
        <li><strong className="text-fg">Secrets:</strong> two random secrets in browser cookies prove you are the host or a returning participant. We store only their hashes.</li>
        <li><strong className="text-fg">IP addresses:</strong> held in memory for at most ten minutes to rate-limit abuse. They are not written to our logs or database. The media server necessarily sees your IP address to carry the call.</li>
        <li><strong className="text-fg">Call quality:</strong> anonymous numbers such as round-trip time and packet loss, with no name, code or IP address attached.</li>
      </ul>

      <h2 className={H2}>What we don&apos;t do</h2>
      <ul className="list-disc space-y-1 ps-6">
        <li>We don&apos;t record meetings and we don&apos;t store chat messages.</li>
        <li>We don&apos;t use advertising or analytics trackers, and we don&apos;t sell data.</li>
      </ul>

      <h2 className={H2}>How long we keep it</h2>
      <p>Meeting records and participant names are deleted {days} days after the meeting ends or expires. Rate-limit counters expire within ten minutes. Operational logs contain no names, codes or IP addresses.</p>

      <h2 className={H2}>Cookies and local storage</h2>
      <p>Two strictly necessary cookies per meeting (host and rejoin secrets) are sent only to this site&apos;s API. Your name, device choices, theme and quality setting are stored in your browser&apos;s local storage on your device. They are never sent to us. An encryption key, if you use one, is kept for the life of the tab only.</p>

      <h2 className={H2}>Your choices</h2>
      <p>You can clear cookies and site data at any time. To ask about data held about a meeting, {contact ? <>email <a className="underline" href={`mailto:${contact}?subject=Privacy`}>{contact}</a></> : "contact the operator of this site"} with the meeting code.</p>
    </article>
  );
}
