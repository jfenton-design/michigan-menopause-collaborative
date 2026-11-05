import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getCheckinRoster, saveCheckinRoster } from "@/lib/checkin-db";
import { constructWebhookEvent, subscriptionPaidThrough, type Stripe } from "@/lib/stripe";
import { sendBrandedEmail, sendNotification } from "@/lib/email";
import { fmtDate, normEmail } from "@/lib/membership";
import type { CheckinMember } from "@/lib/checkin-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Stripe → roster. Events we care about:
 *   checkout.session.completed   membership paid (mode=subscription) or walk-in paid (mode=payment)
 *   invoice.paid                 renewal → extend paidThrough
 *   customer.subscription.deleted → lapsed
 * Everything else is acknowledged and ignored. Renewal *failures* don't
 * change the stored status — the 10-day grace is derived from paidThrough.
 */
export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "missing signature" }, { status: 400 });

  const raw = await req.text();
  let event: Stripe.Event;
  try {
    event = constructWebhookEvent(raw, sig);
  } catch (err) {
    console.error("[stripe] bad webhook signature", err);
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
        await onCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
        break;
      case "invoice.paid":
        await onInvoicePaid(event.data.object as Stripe.Invoice);
        break;
      case "customer.subscription.deleted":
        await onSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;
      default:
        break;
    }
  } catch (err) {
    console.error(`[stripe] handler failed for ${event.type}`, err);
    // 500 → Stripe retries, which is what we want for a transient blob error.
    return NextResponse.json({ error: "handler failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

/* ------------------------------------------------------------ handlers */

function fullName(m: CheckinMember): string {
  return [m.prefix, m.first, m.last].filter(Boolean).join(" ").trim();
}

function findMember(roster: CheckinMember[], args: { memberId?: string | null; customerId?: string | null; subscriptionId?: string | null; email?: string | null }): CheckinMember | undefined {
  if (args.memberId) {
    const m = roster.find((r) => r.id === args.memberId);
    if (m) return m;
  }
  if (args.subscriptionId) {
    const m = roster.find((r) => r.membership?.stripeSubscriptionId === args.subscriptionId);
    if (m) return m;
  }
  if (args.customerId) {
    const m = roster.find((r) => r.membership?.stripeCustomerId === args.customerId);
    if (m) return m;
  }
  if (args.email) {
    const key = normEmail(args.email);
    const m = roster.find((r) => normEmail(r.email) === key);
    if (m) return m;
  }
  return undefined;
}

function idOf(v: string | { id: string } | null | undefined): string | null {
  if (!v) return null;
  return typeof v === "string" ? v : v.id;
}

async function persist(roster: CheckinMember[]) {
  await saveCheckinRoster(roster);
  revalidatePath("/admin/dashboard/membership");
  revalidatePath("/admin/dashboard/meetings/checkin");
}

async function onCheckoutCompleted(session: Stripe.Checkout.Session) {
  const kind = session.metadata?.kind;
  const roster = await getCheckinRoster();
  const email = session.customer_details?.email || session.customer_email || null;
  const customerId = idOf(session.customer);

  if (kind === "walkin") {
    const meetingId = session.metadata?.meetingId || "";
    const meetingLabel = session.metadata?.meetingLabel || meetingId;
    const name = session.customer_details?.name || session.metadata?.name || "";
    const member = findMember(roster, { memberId: session.metadata?.memberId || session.client_reference_id, email });
    const paidAt = new Date().toISOString();

    if (member) {
      member.walkIns = { ...(member.walkIns ?? {}), [meetingId]: paidAt };
      if (meetingId) member.rsvp = { ...(member.rsvp ?? {}), [meetingId]: true };
      member.edited = true;
      await persist(roster);
    } else {
      console.warn(`[stripe] walk-in paid but no roster match (email=${email}) — notifying admin only`);
    }

    await sendNotification({
      subject: `MMC walk-in paid — ${member ? fullName(member) : name || email || "unknown"}`,
      title: "Walk-in payment received ($25)",
      rows: [
        { label: "Name", value: member ? fullName(member) : name },
        { label: "Email", value: email ?? undefined },
        { label: "Meeting", value: meetingLabel },
        { label: "Roster", value: member ? "Matched — RSVP marked yes" : "No match — add them from the RSVP sync or by hand" },
      ],
      replyTo: email ?? undefined,
    });
    return;
  }

  // Membership (subscription) checkout
  const subscriptionId = idOf(session.subscription);
  const member = findMember(roster, { memberId: session.metadata?.memberId || session.client_reference_id, customerId, email });
  if (!member) {
    console.error(`[stripe] membership paid but no roster match (email=${email}, memberId=${session.metadata?.memberId})`);
    await sendNotification({
      subject: "MMC membership paid — NO ROSTER MATCH",
      title: "Membership payment with no matching application",
      rows: [
        { label: "Email", value: email ?? undefined },
        { label: "Stripe customer", value: customerId ?? undefined },
        { label: "Subscription", value: subscriptionId ?? undefined },
        { label: "Action", value: "Add this person in Admin → Membership and use “Mark paid” so they show as active." },
      ],
    });
    return;
  }

  const paidThrough = subscriptionId ? await subscriptionPaidThrough(subscriptionId).catch(() => undefined) : undefined;
  const now = new Date().toISOString();
  member.membership = {
    ...(member.membership ?? { status: "approved" }),
    status: "active",
    paidThrough,
    lastPaymentAt: now,
    stripeCustomerId: customerId ?? member.membership?.stripeCustomerId,
    stripeSubscriptionId: subscriptionId ?? member.membership?.stripeSubscriptionId,
    manual: false,
  };
  if (!(member.email || "").trim() && email) member.email = email;
  member.edited = true;
  await persist(roster);

  const to = (member.email || email || "").trim();
  if (to) {
    await sendBrandedEmail({
      to,
      subject: "Welcome to the Michigan Menopause Collaborative",
      heading: `You're a member, ${member.first || "welcome"}.`,
      paragraphs: [
        `Your $75 annual dues are paid${paidThrough ? ` through ${fmtDate(paidThrough)}` : ""}. Membership renews automatically each year; your Stripe receipt has a link to update your card or cancel.`,
        "Next up: RSVP for the upcoming quarterly meeting. We'll send the discussion article about a week before.",
      ],
      cta: { label: "RSVP for the next meeting", url: "https://michiganmenopause.com/rsvp" },
      footnote: "Questions? Reply to this email and it goes straight to Dr. Leff.",
      replyTo: "drleff@drcarrieleff.com",
    });
  }

  await sendNotification({
    subject: `MMC membership paid — ${fullName(member)}`,
    title: "New member — dues paid",
    rows: [
      { label: "Name", value: fullName(member) },
      { label: "Email", value: to },
      { label: "Practice", value: member.practice },
      { label: "Paid through", value: fmtDate(paidThrough) },
    ],
    replyTo: to || undefined,
  });
}

async function onInvoicePaid(invoice: Stripe.Invoice) {
  // Renewal (or first payment — harmless to re-apply).
  const subscriptionId = idOf(
    (invoice as unknown as { subscription?: string | { id: string } | null }).subscription
      ?? (invoice.parent as { subscription_details?: { subscription?: string | { id: string } } } | null)?.subscription_details?.subscription,
  );
  if (!subscriptionId) return;
  const roster = await getCheckinRoster();
  const member = findMember(roster, { subscriptionId, customerId: idOf(invoice.customer), email: invoice.customer_email });
  if (!member) {
    console.warn(`[stripe] invoice.paid for unknown subscription ${subscriptionId}`);
    return;
  }
  const paidThrough = await subscriptionPaidThrough(subscriptionId).catch(() => undefined);
  member.membership = {
    ...(member.membership ?? { status: "active" }),
    status: "active",
    paidThrough: paidThrough ?? member.membership?.paidThrough,
    lastPaymentAt: new Date().toISOString(),
    stripeSubscriptionId: subscriptionId,
    stripeCustomerId: idOf(invoice.customer) ?? member.membership?.stripeCustomerId,
    manual: false,
  };
  member.edited = true;
  await persist(roster);
}

async function onSubscriptionDeleted(sub: Stripe.Subscription) {
  const roster = await getCheckinRoster();
  const member = findMember(roster, { subscriptionId: sub.id, customerId: idOf(sub.customer), memberId: sub.metadata?.memberId });
  if (!member?.membership) return;
  member.membership = { ...member.membership, status: "lapsed" };
  member.edited = true;
  await persist(roster);

  await sendNotification({
    subject: `MMC membership cancelled — ${fullName(member)}`,
    title: "Membership cancelled",
    rows: [
      { label: "Name", value: fullName(member) },
      { label: "Email", value: member.email },
      { label: "Was paid through", value: fmtDate(member.membership.paidThrough) },
    ],
  });
}
