import type { Metadata } from "next";
import { Diagnostics } from "@/features/diagnostics/diagnostics";

export const metadata: Metadata = { title: "Help" };

const H2 = "mt-10 scroll-mt-20 text-2xl font-semibold tracking-tight";
export default function Help() {
  const contact = process.env.CONTACT_EMAIL;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3">
      <h1 className="text-3xl font-semibold tracking-tight">Help</h1>
      <nav aria-label="On this page" className="flex flex-wrap gap-x-4 text-sm"><a className="underline" href="#permissions">Camera and microphone</a><a className="underline" href="#network">Connection problems</a><a className="underline" href="#diagnostics">Diagnostics</a><a className="underline" href="#report">Report abuse</a></nav>

      <h2 id="permissions" className={H2}>Allow your camera and microphone</h2>
      <p className="text-muted">Your browser asks the first time you join. If you said no, or it never asked, change it here, then reload the meeting page.</p>
      <dl className="grid gap-3">
        {([
          ["Chrome or Edge (computer)", "Click the icon at the left of the address bar, switch Camera and Microphone to Allow, then reload."],
          ["Firefox", "Click the camera or microphone icon in the address bar, remove the Blocked entry, then reload and choose Allow."],
          ["Safari on Mac", "Safari menu → Settings → Websites → Camera and Microphone, set this site to Allow, then reload."],
          ["iPhone or iPad", "Settings → Safari → Camera and Microphone → Ask or Allow. Or tap the aA icon in the address bar → Website Settings."],
          ["Chrome on Android", "Tap the icon at the left of the address bar → Permissions → allow Camera and Microphone, then reload."],
        ] as const).map(([k, v]) => <div key={k} className="rounded-md border border-border p-3"><dt className="font-medium">{k}</dt><dd className="text-muted">{v}</dd></div>)}
      </dl>
      <p className="text-muted">If the camera shows as in use, close other apps that may be using it (other video-call apps, camera tools), then press Try again.</p>

      <h2 id="network" className={H2}>If a call won&apos;t connect or keeps dropping</h2>
      <ul className="list-disc space-y-1 ps-6 text-muted">
        <li>Run the diagnostics below. They show which step fails.</li>
        <li>Try another network, such as mobile data instead of Wi-Fi, and turn off any VPN.</li>
        <li>Move closer to your router, and close apps that use a lot of bandwidth.</li>
        <li>Choose <strong>Data saver</strong> under Settings to use less data.</li>
      </ul>
      <p className="rounded-md border border-border p-3 text-muted"><strong className="text-fg">Some networks block voice and video calls.</strong> This is common on certain work, school and public networks, and in some countries. If a meeting works on one network and not another, that is likely why. We tell you what we can see; we can&apos;t get around a network&apos;s rules, and we don&apos;t try to.</p>

      <h2 id="diagnostics" className={H2}>Diagnostics</h2>
      <p className="text-muted">These tests run in your browser and check each step a call needs.</p>
      <Diagnostics />

      <h2 id="report" className={H2}>Report abuse or a problem</h2>
      <p className="text-muted">If someone is misusing a meeting, the host can remove them from the People panel and lock the meeting. To report abuse to the operators of this service{contact ? <> email <a className="underline" href={`mailto:${contact}?subject=Report%20abuse`}>{contact}</a>.</> : ", contact the operator of this site."} Please don&apos;t include passwords or encryption keys.</p>
    </div>
  );
}
