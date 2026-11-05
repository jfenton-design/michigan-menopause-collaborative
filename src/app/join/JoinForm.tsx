"use client";

import { useActionState, useEffect } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { submitJoin, type JoinFormState } from "./actions";

const initial: JoinFormState = { status: "idle" };

const SPECIALTIES = ["OB/GYN", "Family Medicine", "Internal Medicine", "Dermatology", "Endocrine", "Surgery", "Therapy", "Nutrition", "Breast", "Heme/Onc", "Nephrology", "Urology", "Sexual Health", "GI", "PT", "Other"];
const PTYPES = ["Physician", "NP", "PA", "PT", "Therapist", "Nutrition", "Other"];

export function JoinForm() {
  const [state, action] = useActionState(submitJoin, initial);

  useEffect(() => {
    if (state.status === "ok") window.scrollTo({ top: 0, behavior: "smooth" });
  }, [state.status]);

  if (state.status === "ok") {
    const copy = {
      "applied": {
        eyebrow: "Application received",
        title: "Thanks — you're in the queue.",
        body: "Dr. Leff reviews every application personally. Once approved, you'll get an email with a link to pay your $75 annual dues. Your membership starts the moment that goes through.",
      },
      "already-pending": {
        eyebrow: "Already on file",
        title: "We have your application.",
        body: "It's with Dr. Leff for review. You'll get a payment link by email as soon as it's approved — no need to apply again.",
      },
      "awaiting-payment": {
        eyebrow: "You're approved",
        title: "Check your inbox.",
        body: "Your application was already approved and a payment link is waiting in your email. Can't find it? Email drleff@drcarrieleff.com and we'll resend it.",
      },
      "already-member": {
        eyebrow: "Welcome back",
        title: "You're already a member.",
        body: "Your dues are current — nothing to do here. We'll see you at the next meeting.",
      },
    }[state.kind];

    return (
      <div className="notice" role="status" aria-live="polite" style={{ marginTop: 24 }}>
        <div className="eyebrow" style={{ marginBottom: 10, color: "var(--accent)" }}>{copy.eyebrow}</div>
        <div style={{ fontFamily: "var(--font-display)", fontSize: 28, lineHeight: 1.1, marginBottom: 12 }}>
          {copy.title}
        </div>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>{copy.body}</p>
        <div style={{ marginTop: 20 }}>
          <Link href="/meetings" className="btn btn--ghost">See upcoming meetings →</Link>
        </div>
      </div>
    );
  }

  return (
    <form
      action={action}
      style={{ display: "grid", gap: 24, paddingTop: 24, borderTop: "1px solid var(--rule-strong)" }}
    >
      <div className="eyebrow">Membership application</div>

      {state.status === "error" && <div className="error" role="alert">{state.message}</div>}

      {/* honeypot */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" style={{ position: "absolute", left: "-9999px", width: 1, height: 1 }} aria-hidden="true" />

      <div className="field-row">
        <div className="field">
          <label htmlFor="join-name">Your name</label>
          <input id="join-name" name="name" required placeholder="Dr. Firstname Lastname" />
        </div>
        <div className="field">
          <label htmlFor="join-credentials">Credentials</label>
          <input id="join-credentials" name="credentials" required placeholder="MD · MSCP" />
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="join-email">Email</label>
          <input id="join-email" name="email" type="email" required placeholder="you@practice.com" />
        </div>
        <div className="field">
          <label htmlFor="join-phone">Phone (optional)</label>
          <input id="join-phone" name="phone" placeholder="(248) 555-0100" />
        </div>
      </div>

      <div className="field">
        <label htmlFor="join-practice">Practice / affiliation</label>
        <input id="join-practice" name="practice" required placeholder="Royal Oak Internal Medicine, etc." />
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="join-ptype">Provider type</label>
          <select id="join-ptype" name="ptype" defaultValue="Physician">
            {PTYPES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="join-specialty">Specialty</label>
          <select id="join-specialty" name="specialty" defaultValue="">
            <option value="">Choose one…</option>
            {SPECIALTIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="join-mscp">MSCP certification</label>
          <select id="join-mscp" name="mscp" defaultValue="">
            <option value="">—</option>
            <option value="Certified">Certified</option>
            <option value="In progress">In progress</option>
            <option value="No">No</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="join-directory">Member directory</label>
          <select id="join-directory" name="directory" defaultValue="yes">
            <option value="yes">List me — name, specialty, practice</option>
            <option value="no">Keep me off the directory</option>
          </select>
        </div>
      </div>

      <div className="field">
        <label htmlFor="join-notes">Anything you&apos;d like Dr. Leff to know?</label>
        <textarea id="join-notes" name="notes" rows={3} placeholder="Optional — how you heard about MMC, what you'd like from the group, etc." />
      </div>

      <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
        <SubmitBtn />
        <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>
          No payment now — you&apos;ll get a link once approved.
        </span>
      </div>
    </form>
  );
}

function SubmitBtn() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn--accent" disabled={pending}>
      {pending ? "Sending…" : "Apply to join →"}
    </button>
  );
}
