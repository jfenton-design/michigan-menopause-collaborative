'use server';

import { revalidatePath } from 'next/cache';
import { getCheckinRoster, saveCheckinRoster } from '@/lib/checkin-db';
import { getMeetings } from '@/lib/admin-db';
import { readRsvps } from '@/lib/sheets';
import type { CheckinMember, RsvpValue } from '@/lib/checkin-data';
import { getAdminSession } from '@/lib/auth';
import { sendBrandedEmail } from '@/lib/email';
import { payLinkFor, stripeConfigured } from '@/lib/stripe';
import { ANNUAL_DUES_LABEL, fmtDate, oneYearFrom } from '@/lib/membership';

const PREFIX_RE = /^(dr|ms|mrs|mr|mx)\.?$/i;

function parseName(full: string): { prefix: string; first: string; last: string } {
  const tokens = full.trim().split(/\s+/).filter(Boolean);
  let prefix = '';
  if (tokens.length > 1 && PREFIX_RE.test(tokens[0])) {
    prefix = tokens.shift()!.replace(/\.?$/, '.');
  }
  const first = tokens.shift() ?? '';
  const last = tokens.join(' ');
  return { prefix, first, last };
}

function nameKey(first: string, last: string): string {
  return `${first} ${last}`.trim().toLowerCase();
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 42);
}

function attendingToRsvp(raw: string): RsvpValue {
  const v = raw.trim().toLowerCase();
  if (v === 'no' || v === 'false' || v === 'n' || v === 'not attending') return false;
  if (v === 'maybe') return 'maybe';
  return true; // "yes", "", or anything else defaults to attending
}

export type SyncResult = {
  ok: boolean;
  message: string;
  added: number;
  updated: number;
  rsvpsApplied: number;
  unmatchedMeeting: number;
  totalRows: number;
  roster?: CheckinMember[];
};

/**
 * Pulls RSVPs from the public Google Sheet ("RSVPs" tab) into the check-in
 * roster. Matches people by email first, then by name. The sheet is treated as
 * the source of truth for RSVP status; contact fields are only *filled in* when
 * the roster is missing them (never overwritten). Unknown people are added.
 * Re-running is idempotent — already-synced RSVPs report as up to date.
 */
export async function syncRsvpsFromSheet(): Promise<SyncResult> {
  const [roster, meetings, rows] = await Promise.all([
    getCheckinRoster(),
    getMeetings(),
    readRsvps(),
  ]);

  if (rows.length === 0) {
    return {
      ok: false,
      message:
        'No RSVP rows found. Check that the "RSVPs" tab exists and that GOOGLE_SHEET_ID / the service account are configured in the environment.',
      added: 0, updated: 0, rsvpsApplied: 0, unmatchedMeeting: 0, totalRows: 0,
    };
  }

  // meeting label ("<quarter> — <month> <day>, <year>") → meeting id, by quarter
  const quarterToId = new Map<string, string>();
  for (const m of meetings) quarterToId.set(m.quarter.trim().toLowerCase(), m.id);
  function resolveMeetingId(label: string): string | null {
    const q = label.split('—')[0].trim().toLowerCase();
    if (q && quarterToId.has(q)) return quarterToId.get(q)!;
    const lower = label.toLowerCase();
    for (const m of meetings) {
      if (lower.includes(m.quarter.trim().toLowerCase())) return m.id;
    }
    return null;
  }

  // working copy — deep-clone the mutable maps so we never touch the originals
  const next: CheckinMember[] = roster.map(m => ({
    ...m,
    seasons: { ...m.seasons },
    rsvp: { ...m.rsvp },
  }));

  const byEmail = new Map<string, CheckinMember>();
  const byName = new Map<string, CheckinMember>();
  for (const m of next) {
    const e = (m.email || '').trim().toLowerCase();
    if (e) byEmail.set(e, m);
    byName.set(nameKey(m.first, m.last), m);
  }

  // dedupe: latest submission per (person, meeting) wins — rows are append-order
  type Row = (typeof rows)[number] & { meetingId: string };
  const deduped = new Map<string, Row>();
  let unmatchedMeeting = 0;
  for (const row of rows) {
    const meetingId = resolveMeetingId(row.meetingLabel || '');
    if (!meetingId) { unmatchedMeeting++; continue; }
    const p = parseName(row.name || '');
    const personKey = (row.email || '').trim().toLowerCase() || nameKey(p.first, p.last);
    if (!personKey) continue;
    deduped.set(`${personKey}|${meetingId}`, { ...row, meetingId });
  }

  let added = 0;
  let updated = 0;
  let rsvpsApplied = 0;

  for (const row of deduped.values()) {
    const email = (row.email || '').trim();
    const emailLc = email.toLowerCase();
    const parsed = parseName(row.name || '');
    const key = nameKey(parsed.first, parsed.last);
    const val = attendingToRsvp(row.attendingRaw || '');

    const member = (emailLc && byEmail.get(emailLc)) || byName.get(key) || null;

    if (member) {
      let changed = false;
      if (member.rsvp[row.meetingId] !== val) {
        member.rsvp[row.meetingId] = val;
        rsvpsApplied++;
        changed = true;
      }
      // fill blanks only — never overwrite existing roster data
      if (!(member.email || '').trim() && email) {
        member.email = email;
        if (emailLc) byEmail.set(emailLc, member);
        changed = true;
      }
      if (!(member.phone || '').trim() && (row.phone || '').trim()) { member.phone = row.phone.trim(); changed = true; }
      if (!(member.practice || '').trim() && (row.practice || '').trim()) { member.practice = row.practice.trim(); changed = true; }
      if (!(member.cred || '').trim() && (row.credentials || '').trim()) { member.cred = row.credentials.trim(); changed = true; }
      if (changed) updated++;
    } else {
      const noteParts: string[] = [];
      if ((row.dietary || '').trim()) noteParts.push(`Dietary: ${row.dietary.trim()}`);
      if ((row.guestNames || '').trim()) noteParts.push(`Guests: ${row.guestNames.trim()}`);
      else if (parseInt(row.guestCount || '0', 10) > 0) noteParts.push(`Bringing ${row.guestCount} guest(s)`);
      if ((row.notes || '').trim()) noteParts.push(row.notes.trim());

      const id = 'imp-' + (slug(email) || slug(row.name) || key.replace(/\s+/g, '-'));
      const nm: CheckinMember = {
        id,
        prefix: parsed.prefix,
        first: parsed.first,
        last: parsed.last,
        cred: (row.credentials || '').trim(),
        mscp: '',
        ptype: '',
        spec: '',
        practice: (row.practice || '').trim(),
        email,
        phone: (row.phone || '').trim(),
        notes: noteParts.join(' · '),
        consent: '',
        seasons: {},
        rsvp: { [row.meetingId]: val },
        edited: true,
      };
      next.push(nm);
      if (emailLc) byEmail.set(emailLc, nm);
      byName.set(key, nm);
      added++;
      rsvpsApplied++;
    }
  }

  if (added === 0 && updated === 0) {
    return {
      ok: true,
      message: `Already up to date — checked ${deduped.size} RSVP${deduped.size === 1 ? '' : 's'}, nothing new to import.`,
      added, updated, rsvpsApplied, unmatchedMeeting, totalRows: rows.length,
      roster: next,
    };
  }

  try {
    await saveCheckinRoster(next);
  } catch (err) {
    console.error('[membership] saveCheckinRoster failed', err);
    return {
      ok: false,
      message: `Read ${rows.length} RSVP${rows.length === 1 ? '' : 's'} and prepared ${added} new / ${updated} updated, but saving to the roster failed (is BLOB_READ_WRITE_TOKEN set?). Nothing was persisted.`,
      added, updated, rsvpsApplied, unmatchedMeeting, totalRows: rows.length,
    };
  }

  revalidatePath('/admin/dashboard/membership');
  revalidatePath('/admin/dashboard/meetings/checkin');

  const bits = [`${added} added`, `${updated} updated`, `${rsvpsApplied} RSVP${rsvpsApplied === 1 ? '' : 's'} applied`];
  if (unmatchedMeeting) bits.push(`${unmatchedMeeting} row${unmatchedMeeting === 1 ? '' : 's'} skipped (unrecognized meeting)`);
  return {
    ok: true,
    message: bits.join(' · '),
    added, updated, rsvpsApplied, unmatchedMeeting, totalRows: rows.length,
    roster: next,
  };
}

/** Persist the roster after a Membership-side edit (photo, retroactive
 *  attendance, etc.). Same store the Check-In tool writes to. */
export async function persistRoster(roster: CheckinMember[]): Promise<void> {
  await saveCheckinRoster(roster);
  revalidatePath('/admin/dashboard/membership');
  revalidatePath('/admin/dashboard/meetings/checkin');
}

/* ------------------------------------------------------------------------
 * Paid membership (dues) — approve / decline / resend / manual payment.
 * Each returns the updated roster so the client can swap state in place.
 * ---------------------------------------------------------------------- */


export type DuesResult = { ok: boolean; message: string; roster?: CheckinMember[] };

function fullName(m: CheckinMember): string {
  return [m.prefix, m.first, m.last].filter(Boolean).join(' ').trim() || '(no name)';
}

async function requireAdmin(): Promise<DuesResult | null> {
  if (await getAdminSession()) return null;
  return { ok: false, message: 'Not signed in — reload and log in again.' };
}

async function loadMember(memberId: string): Promise<{ roster: CheckinMember[]; member: CheckinMember } | DuesResult> {
  const roster = await getCheckinRoster();
  const member = roster.find(m => m.id === memberId);
  if (!member) return { ok: false, message: 'That contact no longer exists.' };
  return { roster, member };
}

async function emailPayLink(member: CheckinMember, resend: boolean): Promise<{ ok: true } | { ok: false; reason: string } | { skipped: true }> {
  const to = (member.email || '').trim();
  if (!to) return { ok: false, reason: 'no email on file' };
  const url = payLinkFor(member.id);
  return sendBrandedEmail({
    to,
    subject: resend ? 'Your MMC membership payment link' : 'Your MMC membership is approved',
    heading: resend ? `Here's your payment link again, ${member.first || ''}`.trim() : `You're approved, ${member.first || 'welcome'}.`,
    paragraphs: [
      resend
        ? `As requested — the link below takes you to a secure Stripe checkout for your ${ANNUAL_DUES_LABEL} annual dues.`
        : `Dr. Leff has approved your application to the Michigan Menopause Collaborative. The last step is annual dues of ${ANNUAL_DUES_LABEL}, paid through a secure Stripe checkout.`,
      'Your membership starts the moment payment goes through, and renews automatically each year. You can update your card or cancel any time from the receipt Stripe sends you.',
    ],
    cta: { label: `Pay ${ANNUAL_DUES_LABEL} annual dues`, url },
    footnote: 'This link is personal to you. Questions? Reply to this email and it goes straight to Dr. Leff.',
    replyTo: 'drleff@drcarrieleff.com',
  });
}

/** Approve a pending applicant and email the payment link. */
export async function approveApplicant(memberId: string): Promise<DuesResult> {
  const denied = await requireAdmin(); if (denied) return denied;
  const loaded = await loadMember(memberId); if ('ok' in loaded) return loaded;
  const { roster, member } = loaded;

  if (!(member.email || '').trim()) return { ok: false, message: 'Add an email address first — the payment link is sent by email.' };
  if (!stripeConfigured()) return { ok: false, message: 'Stripe isn\'t configured yet (STRIPE_SECRET_KEY). Approve once it is, or use “Mark paid” for a check/cash payment.' };

  const now = new Date().toISOString();
  member.membership = {
    ...(member.membership ?? { status: 'pending' }),
    status: 'approved',
    approvedAt: now,
    checkoutUrl: payLinkFor(member.id),
    checkoutSentAt: now,
  };
  member.edited = true;
  await saveCheckinRoster(roster);
  revalidatePath('/admin/dashboard/membership');

  const sent = await emailPayLink(member, false);
  const note = 'ok' in sent && sent.ok ? 'Approved — payment link emailed.'
    : 'skipped' in sent ? 'Approved. Email is not configured (RESEND_API_KEY), so copy the pay link from the drawer and send it yourself.'
    : `Approved, but the email failed (${(sent as { reason: string }).reason}). Copy the pay link from the drawer.`;
  return { ok: true, message: `${fullName(member)}: ${note}`, roster };
}

/** Re-send the payment link to an approved (or lapsed) member. */
export async function resendPaymentLink(memberId: string): Promise<DuesResult> {
  const denied = await requireAdmin(); if (denied) return denied;
  const loaded = await loadMember(memberId); if ('ok' in loaded) return loaded;
  const { roster, member } = loaded;
  if (!member.membership) return { ok: false, message: 'No application on file.' };

  member.membership = { ...member.membership, checkoutUrl: payLinkFor(member.id), checkoutSentAt: new Date().toISOString() };
  member.edited = true;
  await saveCheckinRoster(roster);
  revalidatePath('/admin/dashboard/membership');

  const sent = await emailPayLink(member, true);
  if ('ok' in sent && sent.ok) return { ok: true, message: `Payment link re-sent to ${member.email}.`, roster };
  if ('skipped' in sent) return { ok: true, message: 'Email isn\'t configured — copy the pay link from the drawer instead.', roster };
  return { ok: false, message: `Email failed: ${(sent as { reason: string }).reason}`, roster };
}

/** Decline a pending applicant. Quiet — no email is sent; Dr. Leff can reply personally. */
export async function declineApplicant(memberId: string): Promise<DuesResult> {
  const denied = await requireAdmin(); if (denied) return denied;
  const loaded = await loadMember(memberId); if ('ok' in loaded) return loaded;
  const { roster, member } = loaded;
  member.membership = { ...(member.membership ?? { status: 'pending' }), status: 'declined', declinedAt: new Date().toISOString() };
  member.edited = true;
  await saveCheckinRoster(roster);
  revalidatePath('/admin/dashboard/membership');
  return { ok: true, message: `${fullName(member)} declined. No email was sent.`, roster };
}

/** Record a check/cash payment by hand: active for one year from today. */
export async function markPaidManually(memberId: string): Promise<DuesResult> {
  const denied = await requireAdmin(); if (denied) return denied;
  const loaded = await loadMember(memberId); if ('ok' in loaded) return loaded;
  const { roster, member } = loaded;
  const now = new Date();
  member.membership = {
    ...(member.membership ?? { status: 'pending' }),
    status: 'active',
    approvedAt: member.membership?.approvedAt ?? now.toISOString(),
    paidThrough: oneYearFrom(now),
    lastPaymentAt: now.toISOString(),
    manual: true,
  };
  member.edited = true;
  await saveCheckinRoster(roster);
  revalidatePath('/admin/dashboard/membership');
  return { ok: true, message: `${fullName(member)} marked paid through ${fmtDate(member.membership.paidThrough)}.`, roster };
}

/** Remove membership standing (refund handled in Stripe separately). */
export async function revokeMembership(memberId: string): Promise<DuesResult> {
  const denied = await requireAdmin(); if (denied) return denied;
  const loaded = await loadMember(memberId); if ('ok' in loaded) return loaded;
  const { roster, member } = loaded;
  if (!member.membership) return { ok: false, message: 'No membership on file.' };
  member.membership = { ...member.membership, status: 'lapsed' };
  member.edited = true;
  await saveCheckinRoster(roster);
  revalidatePath('/admin/dashboard/membership');
  return { ok: true, message: `${fullName(member)} marked lapsed. If they paid by card, cancel the subscription in Stripe too.`, roster };
}
