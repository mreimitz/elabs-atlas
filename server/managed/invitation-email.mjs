/**
 * Invitation email (owner decision 2026-10-11): an administrator sends an
 * invited colleague a fixed English message from the administrator's own
 * mailbox (delegated Microsoft Graph `Mail.Send`), in the sign-in screen's
 * design (atlas-email.mjs, DG-133). The request carries no text; the
 * recipient address comes from the directory (directory.mjs `sendMail`),
 * never from the request.
 *
 * This module holds the message and the in-memory abuse limit: at most one
 * email per invited person per 10 minutes and at most 30 per administrator
 * per hour, per process. Sharing emails (DG-133) use the same limit.
 */
import { INVITE_EMAIL_SUBJECT, inviteEmail } from "./atlas-email.mjs";

export const INVITATION_EMAIL_SUBJECT = INVITE_EMAIL_SUBJECT;
/** One email per invited person per window. */
export const INVITEE_EMAIL_WINDOW_MS = 10 * 60 * 1000;
/** At most this many emails per administrator per hour. */
export const ADMINISTRATOR_EMAILS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;
// Bounds the limiter's memory; the oldest entries go first.
const MAX_TRACKED = 10000;

/**
 * The fixed message `{subject, html, attachments}`, naming the inviter and
 * linking the configured public origin (never a request header). It says
 * what the copied invitation text says.
 */
export function invitationEmail({ inviterName, origin }) {
  return inviteEmail({ inviterName, origin });
}

/**
 * `createInvitationEmailLimit({clock?, inviteeWindowMs?, perAdministratorPerHour?})`:
 * `reserve({administrator, invitee})` takes one email for both keys and
 * returns a release function, or null (taking nothing) when either limit is
 * reached. Release a reservation when the email was certainly not sent, so
 * a refusal (for example missing consent) never blocks the retry.
 */
export function createInvitationEmailLimit({
  clock = Date.now,
  inviteeWindowMs = INVITEE_EMAIL_WINDOW_MS,
  perAdministratorPerHour = ADMINISTRATOR_EMAILS_PER_HOUR,
} = {}) {
  if (
    typeof clock !== "function" ||
    !Number.isSafeInteger(inviteeWindowMs) ||
    inviteeWindowMs < 1 ||
    !Number.isSafeInteger(perAdministratorPerHour) ||
    perAdministratorPerHour < 1
  )
    throw new Error("Invalid invitation email limit.");
  // invitee → time of the last email; administrator → times in the last hour.
  const invitees = new Map(),
    administrators = new Map();
  const trim = (map) => {
    while (map.size > MAX_TRACKED) map.delete(map.keys().next().value);
  };
  return Object.freeze({
    reserve({ administrator, invitee }) {
      if (
        typeof administrator !== "string" ||
        !administrator ||
        typeof invitee !== "string" ||
        !invitee
      )
        return null;
      const now = clock();
      const last = invitees.get(invitee);
      if (last !== undefined && now - last < inviteeWindowMs) return null;
      const recent = (administrators.get(administrator) ?? []).filter(
        (at) => now - at < HOUR_MS,
      );
      if (recent.length >= perAdministratorPerHour) {
        administrators.set(administrator, recent);
        return null;
      }
      invitees.delete(invitee);
      invitees.set(invitee, now);
      recent.push(now);
      administrators.delete(administrator);
      administrators.set(administrator, recent);
      trim(invitees);
      trim(administrators);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (invitees.get(invitee) === now) invitees.delete(invitee);
        const times = administrators.get(administrator);
        const index = times?.lastIndexOf(now) ?? -1;
        if (index >= 0) times.splice(index, 1);
      };
    },
  });
}
