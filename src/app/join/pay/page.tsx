import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { getCheckinRoster } from "@/lib/checkin-db";
import { duesStanding } from "@/lib/membership";
import { createMembershipCheckout, stripeConfigured, verifyPayToken } from "@/lib/stripe";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay dues", robots: { index: false } };

type SearchParams = Promise<{ t?: string }>;

/**
 * Durable pay link from the approval email. Creates a fresh Stripe Checkout
 * session on each visit (Checkout links themselves expire in 24h) and sends
 * the member straight to Stripe. Refuses once dues are paid, so a forwarded
 * or re-clicked link can't double-charge.
 */
export default async function PayPage({ searchParams }: { searchParams: SearchParams }) {
  const { t } = await searchParams;
  const memberId = t ? verifyPayToken(t) : null;

  let problem: { title: string; body: string } | null = null;

  if (!memberId) {
    problem = { title: "This link isn't valid.", body: "Use the link from your approval email, or email drleff@drcarrieleff.com and we'll send a fresh one." };
  } else if (!stripeConfigured()) {
    problem = { title: "Payments aren't switched on yet.", body: "Hang tight — Dr. Leff's team is finishing setup. We'll email you when the link is live." };
  } else {
    const roster = await getCheckinRoster().catch(() => []);
    const member = roster.find((m) => m.id === memberId);
    const standing = member ? duesStanding(member) : "none";
    if (!member) {
      problem = { title: "We couldn't find your application.", body: "Email drleff@drcarrieleff.com and we'll sort it out." };
    } else if (standing === "active" || standing === "grace") {
      problem = { title: "Your dues are already paid.", body: "Nothing more to do — see you at the next meeting." };
    } else if (standing === "pending") {
      problem = { title: "Not approved yet.", body: "Dr. Leff hasn't reviewed your application yet. You'll get an email once she has." };
    } else if (standing === "declined") {
      problem = { title: "This application isn't open.", body: "Email drleff@drcarrieleff.com if you think that's a mistake." };
    } else {
      // approved or lapsed → straight to Stripe
      const email = (member.email || "").trim();
      const name = [member.prefix, member.first, member.last].filter(Boolean).join(" ");
      const session = await createMembershipCheckout({ memberId, email, name });
      redirect(session.url);
    }
  }

  return (
    <>
      <PageHeader eyebrow="Membership dues" title={<>{problem!.title}</>} lede={problem!.body} />
      <section className="page section" style={{ paddingTop: 0 }}>
        <Link href="/join" className="btn btn--ghost">Back to membership →</Link>
      </section>
    </>
  );
}
