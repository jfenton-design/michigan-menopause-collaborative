import { NextResponse } from "next/server";
import { getMeetings } from "@/lib/admin-db";
import { createWalkInCheckout, siteUrl, stripeConfigured } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/stripe/walk-in?meeting=<id>&email=…&name=…&member=<rosterId>
 * Creates a $25 one-time Checkout for a meeting and redirects to Stripe.
 * Linked from the RSVP confirmation for non-members.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const meetingId = url.searchParams.get("meeting") || "";
  const email = url.searchParams.get("email") || undefined;
  const name = url.searchParams.get("name") || undefined;
  const memberId = url.searchParams.get("member") || undefined;

  if (!stripeConfigured()) {
    return NextResponse.redirect(`${siteUrl()}/rsvp?meeting=${encodeURIComponent(meetingId)}&pay=unavailable`, 302);
  }

  const meetings = await getMeetings().catch(() => []);
  const meeting = meetings.find((m) => m.id === meetingId);
  if (!meeting) return NextResponse.json({ error: "unknown meeting" }, { status: 400 });

  const meetingLabel = `${meeting.quarter} — ${meeting.month} ${meeting.day}, ${meeting.year}`;
  try {
    const session = await createWalkInCheckout({ meetingId, meetingLabel, email, name, memberId });
    return NextResponse.redirect(session.url, 303);
  } catch (err) {
    console.error("[stripe] walk-in checkout failed", err);
    return NextResponse.redirect(`${siteUrl()}/rsvp?meeting=${encodeURIComponent(meetingId)}&pay=error`, 302);
  }
}
