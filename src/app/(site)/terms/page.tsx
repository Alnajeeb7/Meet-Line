import type { Metadata } from "next";
import { Alert } from "@/components/ui";

export const metadata: Metadata = { title: "Terms" };
const H2 = "mt-8 text-xl font-semibold tracking-tight text-fg";

export default function Terms() {
  const contact = process.env.CONTACT_EMAIL;
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-3 text-muted">
      <h1 className="text-3xl font-semibold tracking-tight text-fg">Terms of use</h1>
      <Alert tone="warn">Draft for the operator. Have a lawyer review and adapt these terms before you launch.</Alert>
      <h2 className={H2}>Using the service</h2>
      <p>You may use this service to host and join video meetings. You are responsible for what you say and share in a meeting and for who you invite. Hosts control their meetings and can remove participants.</p>
      <h2 className={H2}>Not allowed</h2>
      <ul className="list-disc space-y-1 ps-6">
        <li>Harassment, threats, or sharing illegal content, including content that exploits children.</li>
        <li>Spam, scams, or attempts to disrupt other people&apos;s meetings.</li>
        <li>Probing, overloading or attacking the service, or getting around limits such as rate limits and plan limits.</li>
      </ul>
      <h2 className={H2}>Limits</h2>
      <p>Free meetings have size and time limits shown on the pricing page. We may end meetings or block access that break these terms or put the service at risk.</p>
      <h2 className={H2}>No guarantee</h2>
      <p>The service is provided as it is. Calls depend on networks we don&apos;t control, and some networks block calls. Don&apos;t rely on it as your only way to reach emergency services.</p>
      <h2 className={H2}>Report abuse</h2>
      <p>{contact ? <>Email <a className="underline" href={`mailto:${contact}?subject=Report%20abuse`}>{contact}</a> with the meeting code and what happened.</> : "Contact the operator of this site with the meeting code and what happened."}</p>
    </article>
  );
}
