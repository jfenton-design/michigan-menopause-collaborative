/**
 * Stripe helpers — server only.
 *
 * Required env vars (Vercel → Project → Settings → Environment Variables):
 *   STRIPE_SECRET_KEY        sk_live_… (or sk_test_… while testing)
 *   STRIPE_WEBHOOK_SECRET    whsec_… from the webhook endpoint you create for
 *                            https://michiganmenopause.com/api/stripe/webhook
 *   STRIPE_PRICE_ANNUAL      price_… — "MMC Annual Membership", $75 / year, recurring
 *   STRIPE_PRICE_WALKIN      price_… — "MMC Meeting Walk-in", $25, one-time
 *   SITE_URL                 optional; defaults to https://michiganmenopause.com
 *
 * Nothing here is reachable when STRIPE_SECRET_KEY is unset — callers get a
 * clear error instead of a half-configured checkout.
 */

import Stripe from 'stripe';

let _stripe: Stripe | null = null;

export function stripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY;
}

export function getStripe(): Stripe {
  if (_stripe) return _stripe;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  _stripe = new Stripe(key, { typescript: true });
  return _stripe;
}

export function siteUrl(): string {
  const raw = process.env.SITE_URL || 'https://michiganmenopause.com';
  return raw.replace(/\/$/, '');
}

function requirePrice(name: 'STRIPE_PRICE_ANNUAL' | 'STRIPE_PRICE_WALKIN'): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

/** Hosted Checkout for the $75/yr subscription. `memberId` ties the payment
 *  back to the roster entry in the webhook. */
export async function createMembershipCheckout(args: {
  memberId: string;
  email: string;
  name: string;
}): Promise<{ id: string; url: string }> {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: requirePrice('STRIPE_PRICE_ANNUAL'), quantity: 1 }],
    customer_email: args.email,
    client_reference_id: args.memberId,
    metadata: { kind: 'membership', memberId: args.memberId, name: args.name },
    subscription_data: { metadata: { kind: 'membership', memberId: args.memberId } },
    allow_promotion_codes: true,
    billing_address_collection: 'auto',
    success_url: `${siteUrl()}/join/welcome?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl()}/join?cancelled=1`,
    // Checkout sessions expire after 24h, so the emailed link points at
    // /join/pay?t=… on our site, which creates a fresh session on click.
  });
  if (!session.url) throw new Error('Stripe did not return a checkout URL');
  return { id: session.id, url: session.url };
}

/** Hosted Checkout for a $25 walk-in. One-time payment, tied to a meeting. */
export async function createWalkInCheckout(args: {
  meetingId: string;
  meetingLabel: string;
  email?: string;
  name?: string;
  memberId?: string;
}): Promise<{ id: string; url: string }> {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [{ price: requirePrice('STRIPE_PRICE_WALKIN'), quantity: 1 }],
    customer_email: args.email || undefined,
    client_reference_id: args.memberId || undefined,
    metadata: {
      kind: 'walkin',
      meetingId: args.meetingId,
      meetingLabel: args.meetingLabel,
      memberId: args.memberId ?? '',
      name: args.name ?? '',
    },
    success_url: `${siteUrl()}/rsvp/paid?meeting=${encodeURIComponent(args.meetingId)}`,
    cancel_url: `${siteUrl()}/rsvp?meeting=${encodeURIComponent(args.meetingId)}`,
  });
  if (!session.url) throw new Error('Stripe did not return a checkout URL');
  return { id: session.id, url: session.url };
}

/* ---------- durable pay links ----------
 * The approval email carries /join/pay?t=<memberId>.<hmac>. The HMAC is keyed
 * on ADMIN_SESSION_SECRET so the link can't be forged, and it never expires —
 * the page refuses to create a checkout unless the roster says the member is
 * still awaiting payment. */

import { createHmac, timingSafeEqual } from 'node:crypto';

function paySecret(): string {
  const s = process.env.ADMIN_SESSION_SECRET || process.env.STRIPE_SECRET_KEY || '';
  if (!s) throw new Error('ADMIN_SESSION_SECRET is not set');
  return s;
}

export function makePayToken(memberId: string): string {
  const mac = createHmac('sha256', paySecret()).update(`pay:${memberId}`).digest('base64url');
  return `${memberId}.${mac}`;
}

export function verifyPayToken(token: string): string | null {
  const i = token.lastIndexOf('.');
  if (i <= 0) return null;
  const memberId = token.slice(0, i);
  const mac = token.slice(i + 1);
  const expected = createHmac('sha256', paySecret()).update(`pay:${memberId}`).digest('base64url');
  if (mac.length !== expected.length) return null;
  return timingSafeEqual(Buffer.from(mac), Buffer.from(expected)) ? memberId : null;
}

export function payLinkFor(memberId: string): string {
  return `${siteUrl()}/join/pay?t=${encodeURIComponent(makePayToken(memberId))}`;
}

/** Verify + parse a webhook payload. Throws on a bad signature. */
export function constructWebhookEvent(rawBody: string, signature: string): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not set');
  return getStripe().webhooks.constructEvent(rawBody, signature, secret);
}

/** ISO end of the current period for a subscription. */
export async function subscriptionPaidThrough(subscriptionId: string): Promise<string | undefined> {
  const sub = await getStripe().subscriptions.retrieve(subscriptionId);
  // Stripe ≥ 2025 moved current_period_end onto each subscription item.
  const item = sub.items?.data?.[0] as { current_period_end?: number } | undefined;
  const legacy = (sub as unknown as { current_period_end?: number }).current_period_end;
  const end = item?.current_period_end ?? legacy;
  return end ? new Date(end * 1000).toISOString() : undefined;
}

export type { Stripe };
