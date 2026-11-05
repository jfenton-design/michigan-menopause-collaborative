import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";

export const metadata: Metadata = { title: "Payment received", robots: { index: false } };

/** Stripe success page for the $25 walk-in checkout. */
export default function WalkInPaidPage() {
  return (
    <>
      <PageHeader
        eyebrow="Walk-in paid"
        title={<>You&apos;re all set — <em>see you there</em>.</>}
        lede="Your $25 walk-in is paid and your RSVP is marked. Stripe will email a receipt; just give your name at the door."
      />
      <section className="page section" style={{ paddingTop: 0 }}>
        <div style={{ background: "var(--paper-2)", padding: 20, borderRadius: "var(--radius-md)", fontSize: 14, color: "var(--ink-2)", maxWidth: 560 }}>
          <strong style={{ color: "var(--ink)" }}>Like what you see?</strong> Membership is $75 a year and covers all four meetings, the directory, and priority seating.{" "}
          <Link href="/join" style={{ color: "var(--accent)" }}>Apply to join</Link>.
        </div>
      </section>
    </>
  );
}
