/**
 * Sharing email (owner decision 2026-10-11, DG-133): once a share is saved, Atlas emails each
 * person the save added, from the sharer's own mailbox (`POST /folders/{id}/grants/email`).
 * Groups, "everyone signed in", role changes and removals get no email, and neither does the
 * sharer.
 *
 * - The first time, Microsoft asks the sharer to allow Atlas to send email (403
 *   `consent-required`). The email waits in this tab's session storage for the sharer's own
 *   account, Atlas opens the consent sign-in, and `resumeShareEmail` sends it once when Atlas
 *   loads again within ten minutes. Without session storage, or when Microsoft refuses again
 *   after that sign-in, the sharer is told to let the people know themselves.
 * - Every other refusal (email not available here, a read-only session, a recipient the server
 *   refuses) says the same. Only the folder ID, the people's directory IDs and names are kept,
 *   and only until the email is sent.
 * - DG-403: where nobody was emailed (a deployment that sends no email, `ATLAS_MAIL=none`, answers
 *   every person `not-sent`), the notice offers Copy link (the item's own address) or, for a
 *   folder, Copy note (a short note naming it and this Atlas), for the sharer to pass on.
 */
import { toast } from "@elabs-ai/components-ui";
import { isManagedApiError, type ManagedClient } from "./client";
import { CANONICAL_UUID } from "./uuid";
import { SHARE_EMAIL_MAX, type Grant, type PrincipalDisplay } from "./guards";
import { managedClient } from "./store";
import { loginUrl } from "../workspace/client";
import { productName } from "../pack/wording";

/** A person a save added: who gets the email, and the name the notice uses. */
export interface ShareEmailPerson {
  tenantId: string;
  objectId: string;
  displayName: string;
}

/** What waits for the consent sign-in to return. */
export interface PendingShareEmail {
  subjectId: string;
  folderId: string;
  people: ShareEmailPerson[];
  at: number;
}

export const SHARE_EMAIL_LABELS = {
  sent: (names: readonly string[]) =>
    names.length === 1
      ? `Atlas emailed ${names[0]}`
      : `Atlas emailed ${names.length} people`,
  notSent: (names: readonly string[]) =>
    names.length === 1
      ? `Atlas could not email ${names[0]}. Let them know yourself.`
      : `Atlas could not email ${names.length} people. Let them know yourself.`,
  consent: "Microsoft will ask you to allow Atlas to send email for you",
  copyLink: "Copy link",
  copyNote: "Copy note",
  copied: "Copied",
  copyFailed:
    "The browser did not allow copying. Copy the address from the address bar.",
  /** DG-403: the note a folder's Copy note copies; a folder has no address of its own. */
  folderNote: (folder: string, origin: string) =>
    `I shared the folder “${folder}” with you in ${productName}. Open ${origin} and find it under Shared with me.`,
} as const;

/** DG-403: the notice's copy action (its label and what it copies), for the people not emailed. */
export interface ShareEmailCopy {
  label: string;
  text: string;
}

/** How long the consent notice shows before Atlas opens Microsoft's sign-in. */
export const SHARE_EMAIL_CONSENT_NOTICE_MS = 1500;
/** How long a pending email waits for the consent sign-in to return. */
export const SHARE_EMAIL_PENDING_MS = 10 * 60 * 1000;
export const SHARE_EMAIL_PENDING_KEY = "atlas.share-email.pending.v1";

/**
 * The people a save added, in the dialog's order: people (never groups) without a grant before
 * the save, once each, never the sharer.
 */
export function addedPeople(
  before: readonly Pick<Grant, "principal">[],
  after: readonly { principal: PrincipalDisplay }[],
  selfId: string | null,
): ShareEmailPerson[] {
  const key = (principal: PrincipalDisplay) =>
    `${principal.tenantId}/${principal.objectId}`;
  const seen = new Set(
    before
      .filter(({ principal }) => principal.type === "user")
      .map(({ principal }) => key(principal)),
  );
  const people: ShareEmailPerson[] = [];
  for (const { principal } of after) {
    if (principal.type !== "user" || seen.has(key(principal))) continue;
    if (selfId !== null && principal.subjectId === selfId) continue;
    seen.add(key(principal));
    people.push({
      tenantId: principal.tenantId,
      objectId: principal.objectId,
      displayName: principal.displayName,
    });
  }
  return people;
}

/** The browser around the email: storage, clock, notices and the consent sign-in (test seam). */
export interface ShareEmailEnvironment {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  now: () => number;
  notify: (
    tone: "success" | "warning" | "info",
    message: string,
    copy?: ShareEmailCopy,
  ) => void;
  /** Leave the consent notice up for a moment, then open Microsoft's consent sign-in. */
  openConsent: () => void;
}

const browser: ShareEmailEnvironment = {
  storage: () => {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  },
  now: () => Date.now(),
  notify: (tone, message, copy) =>
    copy
      ? toast[tone](message, {
          action: {
            label: copy.label,
            onClick: () =>
              void navigator.clipboard.writeText(copy.text).then(
                () => toast.success(SHARE_EMAIL_LABELS.copied),
                () => toast.error(SHARE_EMAIL_LABELS.copyFailed),
              ),
          },
        })
      : toast[tone](message),
  openConsent: () => {
    const target = loginUrl(window.location, { consent: "mail" });
    window.setTimeout(
      () => window.location.assign(target),
      SHARE_EMAIL_CONSENT_NOTICE_MS,
    );
  },
};

function isPending(value: unknown): value is PendingShareEmail {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const id = (x: unknown) => typeof x === "string" && CANONICAL_UUID.test(x);
  return (
    id(v.subjectId) &&
    id(v.folderId) &&
    typeof v.at === "number" &&
    Array.isArray(v.people) &&
    v.people.length > 0 &&
    v.people.length <= SHARE_EMAIL_MAX &&
    v.people.every(
      (person: unknown) =>
        !!person &&
        typeof person === "object" &&
        id((person as ShareEmailPerson).tenantId) &&
        id((person as ShareEmailPerson).objectId) &&
        typeof (person as ShareEmailPerson).displayName === "string",
    )
  );
}

/** Keep the email for the consent sign-in; false when this browser keeps nothing. */
function stash(
  environment: ShareEmailEnvironment,
  pending: PendingShareEmail,
): boolean {
  try {
    const storage = environment.storage();
    if (!storage) return false;
    storage.setItem(SHARE_EMAIL_PENDING_KEY, JSON.stringify(pending));
    return true;
  } catch {
    return false;
  }
}

/** The waiting email for this person, removed as it is read; null when none is still due. */
export function takePendingShareEmail(
  subjectId: string,
  environment: ShareEmailEnvironment = browser,
): PendingShareEmail | null {
  try {
    const storage = environment.storage();
    const text = storage?.getItem(SHARE_EMAIL_PENDING_KEY) ?? null;
    if (!storage || text === null) return null;
    storage.removeItem(SHARE_EMAIL_PENDING_KEY);
    const value: unknown = JSON.parse(text);
    if (!isPending(value) || value.subjectId !== subjectId) return null;
    const age = environment.now() - value.at;
    return age >= 0 && age <= SHARE_EMAIL_PENDING_MS ? value : null;
  } catch {
    return null;
  }
}

/**
 * Email the people a save added and say how it went. `askConsent` opens Microsoft's consent
 * sign-in on the first refusal; the resumed email after that sign-in never asks again. With
 * `copy`, the notice for the people not emailed offers Copy link (`link`, an item's address) or
 * Copy note (`note`, a folder's note) copying its `text` (DG-403).
 */
export async function emailAddedPeople(
  client: Pick<ManagedClient, "sendShareEmail">,
  {
    subjectId,
    folderId,
    people,
  }: { subjectId: string; folderId: string; people: ShareEmailPerson[] },
  {
    askConsent = true,
    environment = browser,
    copy,
  }: {
    askConsent?: boolean;
    environment?: ShareEmailEnvironment;
    copy?: { kind: "link" | "note"; text: string };
  } = {},
): Promise<void> {
  if (people.length === 0) return;
  // One request carries 30 people, the sharer's hourly limit too: the rest are not sent.
  const asked = people.slice(0, SHARE_EMAIL_MAX);
  const notSent = people.slice(SHARE_EMAIL_MAX).map((p) => p.displayName);
  const sent: string[] = [];
  try {
    const { items } = await client.sendShareEmail(
      folderId,
      asked.map(({ tenantId, objectId }) => ({
        type: "user",
        tenantId,
        objectId,
      })),
    );
    for (const person of asked) {
      const item = items.find(({ objectId }) => objectId === person.objectId);
      (item?.status === "sent" ? sent : notSent).push(person.displayName);
    }
  } catch (caught) {
    const consent =
      askConsent &&
      isManagedApiError(caught) &&
      caught.code === "consent-required";
    if (
      consent &&
      stash(environment, {
        subjectId,
        folderId,
        people: asked,
        at: environment.now(),
      })
    ) {
      environment.notify("info", SHARE_EMAIL_LABELS.consent);
      if (notSent.length > 0)
        environment.notify("warning", SHARE_EMAIL_LABELS.notSent(notSent));
      environment.openConsent();
      return;
    }
    notSent.unshift(...asked.map((p) => p.displayName));
  }
  if (sent.length > 0)
    environment.notify("success", SHARE_EMAIL_LABELS.sent(sent));
  if (notSent.length > 0)
    environment.notify(
      "warning",
      SHARE_EMAIL_LABELS.notSent(notSent),
      ...(copy === undefined
        ? []
        : [
            {
              label:
                copy.kind === "note"
                  ? SHARE_EMAIL_LABELS.copyNote
                  : SHARE_EMAIL_LABELS.copyLink,
              text: copy.text,
            },
          ]),
    );
}

/** After the consent sign-in: send the waiting email once, without asking again. */
export async function resumeShareEmail(
  subjectId: string,
  client: Pick<ManagedClient, "sendShareEmail"> = managedClient(),
  environment: ShareEmailEnvironment = browser,
): Promise<void> {
  const pending = takePendingShareEmail(subjectId, environment);
  if (!pending) return;
  await emailAddedPeople(client, pending, { askConsent: false, environment });
}
