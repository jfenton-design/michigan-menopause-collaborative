"use server";

import { after } from "next/server";
import { getCheckinRoster, saveCheckinRoster } from "@/lib/checkin-db";
import { sendNotification } from "@/lib/email";
import { duesStanding, findByEmail } from "@/lib/membership";
import type { CheckinMember } from "@/lib/checkin-data";

export type JoinFormState =
  | { status: "idle" }
  | { status: "ok"; kind: "applied" | "already-member" | "awaiting-payment" | "already-pending"; name: string }
  | { status: "error"; message: string };

const PREFIX_RE = /^(dr|ms|mrs|mr|mx)\.?$/i;

function parseName(full: string): { prefix: string; first: string; last: string } {
  const tokens = full.trim().split(/\s+/).filter(Boolean);
  let prefix = "";
  if (tokens.length > 1 && PREFIX_RE.test(tokens[0])) {
    prefix = tokens.shift()!.replace(/\.?$/, ".");
  }
  const first = tokens.shift() ?? "";
  const last = tokens.join(" ");
  return { prefix, first, last };
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 42);
}

export async function submitJoin(_prev: JoinFormState, formData: FormData): Promise<JoinFormState> {
  const get = (k: string) => (formData.get(k) ?? "").toString().trim();

  // Honeypot
  if (get("website")) return { status: "ok", kind: "applied", name: "" };

  const name = get("name");
  const email = get("email");
  const credentials = get("credentials");
  const phone = get("phone");
  const practice = get("practice");
  const specialty = get("specialty");
  const ptype = get("ptype");
  const mscp = get("mscp");
  const notes = get("notes");
  const directoryOptIn = get("directory") !== "no";

  if (!name) return { status: "error", message: "Please include your name." };
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: "error", message: "Please include a valid email address." };
  }
  if (!practice) return { status: "error", message: "Please include your practice or affiliation." };
  if (!credentials) return { status: "error", message: "Please include your credentials (MD, DO, NP, PA…)." };

  const roster = await getCheckinRoster().catch(() => null);
  if (!roster) {
    return { status: "error", message: "We couldn't save your application right now. Please email drleff@drcarrieleff.com." };
  }

  const parsed = parseName(name);
  const now = new Date().toISOString();
  const existing = findByEmail(roster, email);

  let member: CheckinMember;
  let kind: Extract<JoinFormState, { status: "ok" }>["kind"] = "applied";

  if (existing) {
    const standing = duesStanding(existing);
    if (standing === "active" || standing === "grace") {
      return { status: "ok", kind: "already-member", name: parsed.first || name };
    }
    if (standing === "approved") {
      return { status: "ok", kind: "awaiting-payment", name: parsed.first || name };
    }
    if (standing === "pending") kind = "already-pending";

    // Fill blanks only; never overwrite what Dr. Leff already has on file.
    member = {
      ...existing,
      prefix: existing.prefix || parsed.prefix,
      first: existing.first || parsed.first,
      last: existing.last || parsed.last,
      cred: existing.cred || credentials,
      phone: existing.phone || phone,
      practice: existing.practice || practice,
      spec: existing.spec || specialty,
      ptype: existing.ptype || ptype,
      mscp: existing.mscp || mscp,
      consent: existing.consent || (directoryOptIn ? "Yes" : "No"),
      notes: [existing.notes, notes ? `Join form: ${notes}` : ""].filter(Boolean).join(" · "),
      edited: true,
      membership: standing === "pending"
        ? existing.membership
        : { ...(existing.membership ?? {}), status: "pending", appliedAt: now },
    };
  } else {
    member = {
      id: "app-" + (slug(email) || slug(name)),
      prefix: parsed.prefix,
      first: parsed.first,
      last: parsed.last,
      cred: credentials,
      mscp,
      ptype,
      spec: specialty,
      practice,
      email,
      phone,
      notes: notes ? `Join form: ${notes}` : "",
      consent: directoryOptIn ? "Yes" : "No",
      seasons: {},
      rsvp: {},
      edited: true,
      membership: { status: "pending", appliedAt: now },
    };
  }

  const next = existing ? roster.map((m) => (m.id === existing.id ? member : m)) : [...roster, member];

  try {
    await saveCheckinRoster(next);
  } catch (err) {
    console.error("[join] saveCheckinRoster failed", err);
    return { status: "error", message: "We couldn't save your application right now. Please email drleff@drcarrieleff.com." };
  }

  if (kind === "applied") {
    after(async () => {
      await sendNotification({
        subject: `MMC membership application — ${name}`,
        title: "New membership application",
        rows: [
          { label: "Name", value: name },
          { label: "Credentials", value: credentials },
          { label: "Email", value: email },
          { label: "Phone", value: phone },
          { label: "Practice", value: practice },
          { label: "Specialty", value: specialty },
          { label: "Provider type", value: ptype },
          { label: "MSCP", value: mscp },
          { label: "Directory", value: directoryOptIn ? "Yes — list me" : "No" },
          { label: "Notes", value: notes },
          { label: "Next step", value: "Approve in Admin → Membership to send the $75 payment link." },
        ],
        replyTo: email,
      });
    });
  }

  return { status: "ok", kind, name: parsed.first || name };
}
