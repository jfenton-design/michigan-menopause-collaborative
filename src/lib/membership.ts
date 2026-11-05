/**
 * Paid-membership rules. Pure functions — safe to import from client and
 * server components alike.
 *
 *   Annual dues   $75 / year  (Stripe subscription, auto-renews)
 *   Walk-in       $25 / meeting for non-members (Stripe one-time)
 *   Grace period  10 days after a missed renewal before access lapses
 *
 * Flow: Join form → `pending` → Dr. Leff approves in admin (payment link is
 * emailed) → `approved` → Stripe webhook on payment → `active` with
 * `paidThrough`. Renewal failures don't change the stored status; `lapsed` is
 * derived once `paidThrough` + grace has passed, and stored only when Stripe
 * tells us the subscription is gone.
 */

import type { CheckinMember, Membership } from './checkin-data';

export const ANNUAL_DUES_CENTS = 7500;
export const WALK_IN_CENTS = 2500;
export const GRACE_DAYS = 10;

export const ANNUAL_DUES_LABEL = '$75';
export const WALK_IN_LABEL = '$25';

/** What the person currently *is*, for display and gating. */
export type DuesStanding =
  | 'none'      // never applied
  | 'pending'   // applied, awaiting Dr. Leff
  | 'approved'  // approved, payment link sent, not yet paid
  | 'active'    // paid, inside the current year
  | 'grace'     // year ended < GRACE_DAYS ago — still a member
  | 'lapsed'    // year ended > GRACE_DAYS ago, or subscription cancelled
  | 'declined';

const DAY_MS = 86_400_000;

export function duesStanding(m: Pick<CheckinMember, 'membership'>, now: Date = new Date()): DuesStanding {
  const ms = m.membership;
  if (!ms) return 'none';
  switch (ms.status) {
    case 'pending':  return 'pending';
    case 'approved': return 'approved';
    case 'declined': return 'declined';
    case 'lapsed':   return 'lapsed';
    case 'active': {
      if (!ms.paidThrough) return 'active'; // manual/legacy with no end date
      const end = new Date(ms.paidThrough).getTime();
      if (Number.isNaN(end)) return 'active';
      const t = now.getTime();
      if (t <= end) return 'active';
      if (t <= end + GRACE_DAYS * DAY_MS) return 'grace';
      return 'lapsed';
    }
    default: return 'none';
  }
}

/** Member in good standing — gets member pricing, directory, priority events. */
export function isDuesMember(m: Pick<CheckinMember, 'membership'>, now: Date = new Date()): boolean {
  const s = duesStanding(m, now);
  return s === 'active' || s === 'grace';
}

export function standingLabel(s: DuesStanding): string {
  switch (s) {
    case 'pending':  return 'Pending approval';
    case 'approved': return 'Approved — awaiting payment';
    case 'active':   return 'Member';
    case 'grace':    return 'Renewal due';
    case 'lapsed':   return 'Lapsed';
    case 'declined': return 'Declined';
    default:         return 'Not a member';
  }
}

/** Days until `paidThrough` (negative = past). */
export function daysUntilPaidThrough(ms: Membership | undefined, now: Date = new Date()): number | null {
  if (!ms?.paidThrough) return null;
  const end = new Date(ms.paidThrough).getTime();
  if (Number.isNaN(end)) return null;
  return Math.ceil((end - now.getTime()) / DAY_MS);
}

export function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** One year from `from`, ISO. Used for manual (check/cash) payments. */
export function oneYearFrom(from: Date = new Date()): string {
  const d = new Date(from);
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString();
}

export function normEmail(e: string | undefined): string {
  return (e || '').trim().toLowerCase();
}

export function findByEmail<T extends { email: string }>(roster: T[], email: string): T | undefined {
  const key = normEmail(email);
  if (!key) return undefined;
  return roster.find(m => normEmail(m.email) === key);
}
