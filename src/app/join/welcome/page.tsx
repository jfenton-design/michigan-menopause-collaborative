import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";

export const metadata: Metadata = { title: "Welcome", robots: { index: false } };

/** Stripe success page for the $75 membership checkout. */
export default function WelcomePage() {
  return (
    <>
      <PageHeader
        eyebrow="You're in"
        title={<>Welcome to the <em>collaborative</em>.</>}
        lede="Your dues are paid and your membership is active. A receipt from Stripe is on its way; Dr. Leff will be in touch before the next meeting."
      />
      <section className="page section" style={{ paddingTop: 0 }}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Link href="/rsvp" className="btn btn--accent">RSVP for the next meeting →</Link>
          <Link href="/resources" className="btn btn--ghost">Browse resources</Link>
        </div>
      </section>
    </>
  );
}
