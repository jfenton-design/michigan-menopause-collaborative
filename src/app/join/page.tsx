import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { JoinForm } from "./JoinForm";
import { ANNUAL_DUES_LABEL, WALK_IN_LABEL } from "@/lib/membership";

export const metadata: Metadata = {
  title: "Join",
  description: `Become a member of the Michigan Menopause Collaborative — ${ANNUAL_DUES_LABEL} a year for licensed practitioners caring for midlife women in southeast Michigan.`,
};

type SearchParams = Promise<{ cancelled?: string }>;

export default async function JoinPage({ searchParams }: { searchParams: SearchParams }) {
  const { cancelled } = await searchParams;

  return (
    <>
      <PageHeader
        eyebrow="Membership"
        title={<>Join the <em>collaborative</em>.</>}
        lede="Open to licensed clinicians who care for midlife women in southeast Michigan. One application, one approval from Dr. Leff, one annual payment — then you're in the room."
      />

      {cancelled && (
        <section className="page" style={{ paddingBottom: 8 }}>
          <div className="error" role="status">
            Payment wasn&apos;t completed. Your approval still stands — reopen the link from your email whenever you&apos;re ready.
          </div>
        </section>
      )}

      {/* Pricing */}
      <section className="page section" style={{ paddingTop: 24, paddingBottom: 48 }}>
        <div
          className="page-split"
          style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 24, alignItems: "stretch" }}
        >
          <div className="card" style={{ borderColor: "var(--accent)", display: "grid", gap: 18, alignContent: "start" }}>
            <div className="eyebrow" style={{ color: "var(--accent)" }}>Annual membership</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
              <span className="display" style={{ fontSize: "clamp(44px, 5vw, 64px)" }}>{ANNUAL_DUES_LABEL}</span>
              <span style={{ color: "var(--ink-soft)", fontSize: 15 }}>per year</span>
            </div>
            <ul style={{ margin: 0, paddingLeft: 20, color: "var(--ink-2)", lineHeight: 1.6, fontSize: 15 }}>
              <li>All four quarterly meetings — no per-meeting charge</li>
              <li>Listed in the member directory (your call)</li>
              <li>Priority seating when a meeting fills</li>
              <li>Discussion articles and case materials each quarter</li>
            </ul>
            <div style={{ fontSize: 13, color: "var(--ink-soft)" }}>
              Renews automatically each year. Cancel any time from the link in your receipt.
            </div>
          </div>

          <div className="card" style={{ display: "grid", gap: 18, alignContent: "start" }}>
            <div className="eyebrow">Walk-in</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
              <span className="display" style={{ fontSize: "clamp(44px, 5vw, 64px)" }}>{WALK_IN_LABEL}</span>
              <span style={{ color: "var(--ink-soft)", fontSize: 15 }}>per meeting</span>
            </div>
            <ul style={{ margin: 0, paddingLeft: 20, color: "var(--ink-2)", lineHeight: 1.6, fontSize: 15 }}>
              <li>Attend a single meeting as a guest</li>
              <li>Pay online when you RSVP, or at the door</li>
              <li>Good way to try a meeting before joining</li>
            </ul>
            <div style={{ marginTop: "auto" }}>
              <Link href="/rsvp" className="btn btn--ghost">RSVP as a walk-in →</Link>
            </div>
          </div>
        </div>
      </section>

      {/* How it works + form */}
      <section className="page section" style={{ paddingTop: 0 }}>
        <div
          className="page-split"
          style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1fr)", gap: 80, alignItems: "start" }}
        >
          <JoinForm />

          <aside style={{ paddingTop: 24, borderTop: "1px solid var(--rule-strong)", display: "grid", gap: 28 }}>
            <div>
              <div className="eyebrow" style={{ marginBottom: 14 }}>How it works</div>
              <ol style={{ margin: 0, paddingLeft: 20, color: "var(--ink-2)", lineHeight: 1.6, fontSize: 15, display: "grid", gap: 10 }}>
                <li><strong style={{ color: "var(--ink)" }}>Apply</strong> — two minutes, no payment yet.</li>
                <li><strong style={{ color: "var(--ink)" }}>Dr. Leff reviews</strong> — MMC is for licensed clinicians, so every application gets a human look.</li>
                <li><strong style={{ color: "var(--ink)" }}>Pay once approved</strong> — a secure link arrives by email. {ANNUAL_DUES_LABEL}, card on file, renews yearly.</li>
              </ol>
            </div>

            <div style={{ background: "var(--paper-2)", padding: 20, borderRadius: "var(--radius-md)", fontSize: 14, color: "var(--ink-2)" }}>
              <strong style={{ color: "var(--ink)" }}>Already attended a meeting?</strong>{" "}
              You&apos;re probably on our list — apply anyway and we&apos;ll match you up. Questions:{" "}
              <a href="mailto:drleff@drcarrieleff.com" style={{ color: "var(--accent)" }}>drleff@drcarrieleff.com</a>.
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
