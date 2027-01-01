/**
 * Settings → Administration → Users → "Invite colleague" (DG-130, owner decisions of
 * 2026-10-11; several people with a role and a preview, DG-198): an administrator searches the
 * organization's directory (enabled tenant members only, the server decides who is listed), collects the
 * people to invite as chips, chooses their role, reads the invitation text, and invites them
 * all; the invited people are listed at once. They then copy the short invitation message with
 * the Atlas address. Owner decision 2026-10-11: they may instead have Atlas email the same
 * invitation from their own mailbox (Microsoft asks them once to allow it). The search is the
 * Share dialog's: debounced, from two characters. A command in flight keeps the dialog open
 * (`useCommandGuard`).
 */
import { organizationName, productName, wording } from "../../pack/wording";
import { useEffect, useId, useRef, useState } from "react";
import { Copy, Mail, X } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Badge,
  Dialog,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { isAbort, isManagedApiError, managedErrorMessage } from "../client";
import { loginUrl } from "../session-api";
import { managedClient } from "../store";
import { PersonButton } from "../person-card";
import { PeoplePicker } from "../people-picker";
import { useSignInMethods } from "../sign-in/sign-in-methods";
import { SEARCH_DEBOUNCE_MS, searchText } from "../share-dialog";
import { ADMIN_LABELS, adminErrorMessage, useCommandGuard } from "./common";
import type {
  AdminDirectoryEntry,
  AdminUser,
  EmailInvitation,
  EmailInvitationCreated,
  InvitationEmailResult,
} from "./guards";

/** The directory search accepts 2 to 100 characters. */
export const DIRECTORY_SEARCH_MAX = 100;
export const DIRECTORY_SEARCH_LIMIT = 25;

export const INVITE_LABELS = {
  open: "Invite colleague",
  title: "Invite a colleague",
  description: `Search the ${organizationName} directory. An invited person can sign in to Atlas even if they are not in the company group. Then copy the invitation and send it yourself, or have Atlas email it from your mailbox.`,
  searchLabel: "Find a colleague by name",
  searchHint: "Type at least 2 characters of their name.",
  searching: "Searching…",
  results: "Directory results",
  found: (n: number) => (n === 1 ? "1 person found." : `${n} people found.`),
  noMatch: (query: string) => `Nobody in the directory matches “${query}”.`,
  noMail: "No email address",
  invite: "Invite",
  inviting: "Inviting…",
  add: "Add",
  added: "Added",
  addName: (name: string) => `Add ${name}`,
  chips: "People to invite",
  /** DG-665: the line of one person's card among them. */
  willBeInvited: "Will be invited",
  chipsEmpty: "Nobody added yet. Search above and add the people to invite.",
  removeName: (name: string) => `Remove ${name}`,
  role: "Role",
  roles: { employee: "Employee", administrator: "Administrator" },
  roleHint:
    "Employees see their Personal area and the folders shared with them. An administrator manages people and folder handover.",
  preview: "Invitation preview",
  previewHint: "The text colleagues receive when you copy or email it.",
  send: (count: number) =>
    count === 0
      ? "Invite"
      : count === 1
        ? "Invite 1 person"
        : `Invite ${count} people`,
  sending: "Inviting…",
  someInvited: (count: number) =>
    count === 1 ? "1 person was invited." : `${count} people were invited.`,
  invitedManyTitle: (count: number) => `${count} people are invited`,
  roleNotSet: (name: string, reason: string) =>
    `${name} is invited as an employee: ${reason}`,
  roleNotSetHint: "Use Change role in the table once they have signed in.",
  another: "Invite another",
  inviteName: (name: string) => `Invite ${name}`,
  invited: "Invited",
  group: "Has access through the company group",
  searchOff:
    "People search is not set up on this server, so nobody can be invited here.",
  searchBusy: "Too many searches right now. Try again shortly.",
  conflict:
    "Atlas did not invite this person. They may be a guest or a disabled account, already invited, suspended, or you. Check the list.",
  notFound:
    "Atlas did not find this person in the directory, or you are no longer an administrator. Reload Atlas to check.",
  invitedTitle: (name: string) => `${name} is invited`,
  invitedDescription: `They can sign in with their ${organizationName} account now. They have not been told yet: copy the invitation and send it to them, or send it as an email from your mailbox.`,
  copy: "Copy invitation",
  copied: "Invitation copied",
  sendEmail: "Send invitation email",
  emailSent: (address: string) => `Invitation email sent to ${address}`,
  emailConsent: "Microsoft will ask you to allow Atlas to send email for you",
  emailUnavailable: "Email isn't available here — copy the invitation instead.",
  copyFailed:
    "The invitation could not be copied. Select the text below and copy it yourself.",
  message: "Invitation message",
  done: "Done",
  cancel: "Cancel",
  invitedToast: (name: string) => `${name} is invited`,
  inviteFailed: (name: string) => `${name} was not invited`,
  // Personal sign-in (DG-397 B3): the email field replaces the directory search.
  // DG-398: invitation admission. The person joins from the one-time invitation link (Atlas
  // emails it, or shows it here to pass on) or, where Google sign-in is on, with Google.
  emailDescription: (google: boolean) =>
    google
      ? "Enter the email address of the person to invite. They join from the invitation link, where they choose a password, or by signing in with Google using that address."
      : "Enter the email address of the person to invite. They join from the invitation link, where they choose a password.",
  emailLabel: "Email address",
  emailHint: (google: boolean) =>
    google
      ? "Atlas emails them the link, or shows it to you to pass on. With Google, they must use an account with this address."
      : "Atlas emails them the link, or shows it to you to pass on.",
  emailInvalid: "Enter a full email address, like name@example.com.",
  emailDuplicate: "This address already has an open invitation.",
  emailRefused: "Atlas did not accept this address. Check it and try again.",
  emailNotAdministrator:
    "Only administrators can invite people. Reload Atlas to check your role.",
  emailInviteUnavailable:
    "Inviting by email address is not available on this server.",
  emailInvitedToast: (email: string) => `${email} is invited`,
  // DG-398: an invitation whose link Atlas did not email (`delivery` copy-link or not-sent).
  linkTitle: (email: string) => `${email} is invited`,
  linkNoMail:
    "Atlas sent no email. Copy this link and send it to them yourself. It works once: with it they choose a password and sign in.",
  linkNotSent:
    "The invitation email could not be sent. Copy this link and send it to them yourself. It works once: with it they choose a password and sign in.",
  linkLabel: "Invitation link",
  // DG-399 B2: Atlas keeps only the link's hash, so this view is the one chance to copy it.
  linkOnce:
    "This link is shown only this once. Atlas does not keep it in readable form.",
  copyLink: "Copy link",
  linkCopied: "Link copied",
  linkCopyFailed:
    "The link could not be copied. Select it and copy it yourself.",
  // DG-399 B2: the dialog closed before the answer with the link arrived; it cannot be shown again.
  linkLost: (email: string) =>
    `${email} is invited, but the dialog closed before Atlas could show the invitation link, and it cannot be shown again. Cancel the invitation in the list and invite them again to get a new link.`,
  // DG-399 B2 (contract 1.48.0): with single sign-on, directory groups decide who gets in.
  ssoDescription:
    "People sign in to Atlas through your organization's single sign-on. Their directory groups decide who gets access and who is an administrator, so there is no invitation to send here. To let someone in, ask your directory administrator to add them to a group that has access.",
  ssoGoogleDescription:
    "People sign in to Atlas through your organization's single sign-on, and their directory groups decide who gets access. To let in someone outside those groups, enter their email address: they sign in with Google using that address.",
  ssoGoogleHint:
    "Atlas sends no email and no link. Tell them to sign in with Google using this address.",
  emailInvitationsOff:
    "This server admits people through single sign-on, so it takes no email invitations. Their directory groups decide access.",
} as const;

/**
 * DG-398: what the dialog shows after an email invitation. `sent` (Atlas emailed the link), an
 * older answer without `delivery`, or one without a link: the plain "invited" toast, as before.
 * `copy-link` or `not-sent` with a link: the link to pass on, because nobody has told the person.
 */
export function emailInvitationOutcome(invitation: EmailInvitationCreated):
  | { kind: "toast" }
  | {
      kind: "link";
      email: string;
      link: string;
      delivery: "copy-link" | "not-sent";
    } {
  const { delivery, link } = invitation;
  return (delivery === "copy-link" || delivery === "not-sent") && link
    ? { kind: "link", email: invitation.email, link, delivery }
    : { kind: "toast" };
}

/** Copy the one-time invitation link and say so; the link itself is never logged. */
export async function copyInvitationLink(link: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(link);
    toast.success(INVITE_LABELS.linkCopied);
  } catch {
    toast.error(INVITE_LABELS.linkCopyFailed);
  }
}

/** An email address shape check: one @, something either side, a dot in the domain, no spaces. */
export function emailAddressError(value: string): string | null {
  const text = value.trim();
  if (
    [...text].length < 3 ||
    [...text].length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)
  )
    return INVITE_LABELS.emailInvalid;
  return null;
}

/** The sentence for a refused email invitation: 409, 400, 404, 503, anything else as is. */
export function emailInviteRefusalMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    // DG-399 B2 (contract 1.48.0): single sign-on without Google takes no email invitation.
    if (error.status === 409 && error.code === "email-invitations-off")
      return INVITE_LABELS.emailInvitationsOff;
    if (error.status === 409) return INVITE_LABELS.emailDuplicate;
    if (error.status === 400) return INVITE_LABELS.emailRefused;
    if (error.status === 404) return INVITE_LABELS.emailNotAdministrator;
    if (error.status === 503) return INVITE_LABELS.emailInviteUnavailable;
    if (error.status === 429) return INVITE_LABELS.searchBusy;
  }
  return managedErrorMessage(error);
}

/** The short message an administrator sends: what Atlas is and where to sign in. */
export function invitationMessage(origin: string): string {
  const description = wording(
    "product.description",
    "a workspace for architecture diagrams",
  );
  return `You're invited to ${productName}, ${description}. Sign in with your ${organizationName} account at ${origin}.`;
}

/**
 * Copy the invitation message, naming `origin` (this page's by default); resolves false when the
 * browser refuses.
 */
export async function copyInvitation(
  origin: string = window.location.origin,
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(invitationMessage(origin));
    return true;
  } catch {
    return false;
  }
}

/** Copy it and say so (a toast), as the Copy buttons and the row action do. */
export async function copyInvitationWithToast(origin?: string): Promise<void> {
  if (await copyInvitation(origin)) toast.success(INVITE_LABELS.copied);
  else toast.error(INVITE_LABELS.copyFailed);
}

/** How long the consent notice shows before Atlas opens Microsoft's sign-in. */
export const EMAIL_CONSENT_NOTICE_MS = 1500;

/**
 * A refused invitation email (owner decision 2026-10-11): `consent` when Microsoft has not yet
 * allowed Atlas to send email for this administrator (403 `consent-required`), otherwise the
 * sentence to show: 503 email not available here, anything else as is.
 */
export function invitationEmailRefusal(
  error: unknown,
  unavailable: string = INVITE_LABELS.emailUnavailable,
): { kind: "consent" } | { kind: "message"; message: string } {
  if (isManagedApiError(error)) {
    if (error.code === "consent-required") return { kind: "consent" };
    if (error.status === 503) return { kind: "message", message: unavailable };
  }
  return { kind: "message", message: managedErrorMessage(error) };
}

/** What the toasts of an invitation email say once it was sent, or where email is unavailable. */
export type InvitationEmailToasts = {
  sent: (address: string) => string;
  unavailable: string;
};

/**
 * What an answered invitation email says (DG-403): sent to the directory's address, or, where the
 * deployment sends no email (`not-sent`), the unavailable sentence with a Copy invitation action
 * whose text names the server's sign-in `link`. `copyAction: false` leaves the action out where
 * the screen already shows its own Copy invitation button (the invite dialog's done view).
 */
export function invitationEmailOutcome(
  result: InvitationEmailResult,
  toasts: InvitationEmailToasts,
  { copyAction = true }: { copyAction?: boolean } = {},
):
  | { tone: "success"; message: string }
  | { tone: "info"; message: string; copyOrigin?: string } {
  if ("recipient" in result)
    return { tone: "success", message: toasts.sent(result.recipient) };
  return copyAction
    ? { tone: "info", message: toasts.unavailable, copyOrigin: result.link }
    : { tone: "info", message: toasts.unavailable };
}

/**
 * Email the invitation from the administrator's own mailbox and say so, as the dialog button,
 * the row action and the test email to oneself do. On `consent-required` it opens the consent
 * sign-in, which returns to this page; nothing is sent automatically afterwards. `copyAction`
 * as in `invitationEmailOutcome`.
 */
export async function sendInvitationEmailWithToast(
  subjectId: string,
  toasts: InvitationEmailToasts = {
    sent: INVITE_LABELS.emailSent,
    unavailable: INVITE_LABELS.emailUnavailable,
  },
  options: { copyAction?: boolean } = {},
): Promise<void> {
  try {
    const outcome = invitationEmailOutcome(
      await managedClient().sendInvitationEmail(subjectId),
      toasts,
      options,
    );
    if (outcome.tone === "success") toast.success(outcome.message);
    else if (outcome.copyOrigin === undefined) toast.info(outcome.message);
    else {
      const origin = outcome.copyOrigin;
      toast.info(outcome.message, {
        action: {
          label: INVITE_LABELS.copy,
          onClick: () => void copyInvitationWithToast(origin),
        },
      });
    }
  } catch (caught) {
    const refusal = invitationEmailRefusal(caught, toasts.unavailable);
    if (refusal.kind === "message") {
      toast.error(refusal.message);
      return;
    }
    toast.info(INVITE_LABELS.emailConsent);
    const target = loginUrl(window.location, { consent: "mail" });
    window.setTimeout(
      () => window.location.assign(target),
      EMAIL_CONSENT_NOTICE_MS,
    );
  }
}

/** The sentence for a refused search: 503 (search off), 429 (busy), anything else as is. */
export function directorySearchMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    if (error.status === 503) return INVITE_LABELS.searchOff;
    if (error.status === 429) return INVITE_LABELS.searchBusy;
    if (error.status === 404)
      return `${ADMIN_LABELS.unavailable}. ${ADMIN_LABELS.unavailableDetail}`;
  }
  return managedErrorMessage(error);
}

/** The sentence for a refused invitation: 409 (rule), 404 (gone), 429, 503. */
export function inviteRefusalMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    if (error.code === "conflict") return INVITE_LABELS.conflict;
    if (error.status === 404) return INVITE_LABELS.notFound;
    if (error.status === 503) return INVITE_LABELS.searchOff;
    if (error.status === 429) return INVITE_LABELS.searchBusy;
  }
  return managedErrorMessage(error);
}

/** The text to search for, or null: the Share dialog's rule with the directory's 100 limit. */
export function directoryQuery(value: string): string | null {
  const text = searchText(value);
  return text !== null && [...text].length <= DIRECTORY_SEARCH_MAX
    ? text
    : null;
}

type Search =
  | { kind: "idle" }
  | { kind: "searching"; query: string }
  | { kind: "results"; query: string; items: AdminDirectoryEntry[] }
  | { kind: "error"; message: string };

function useDirectorySearch(text: string, enabled: boolean): Search {
  const [search, setSearch] = useState<Search>({ kind: "idle" });
  useEffect(() => {
    const query = enabled ? directoryQuery(text) : null;
    if (query === null) {
      setSearch({ kind: "idle" });
      return;
    }
    setSearch({ kind: "searching", query });
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      managedClient()
        .searchAdminDirectory(query, DIRECTORY_SEARCH_LIMIT, controller.signal)
        .then(
          ({ items }) => {
            if (!controller.signal.aborted)
              setSearch({ kind: "results", query, items });
          },
          (caught: unknown) => {
            if (controller.signal.aborted || isAbort(caught)) return;
            setSearch({
              kind: "error",
              message: directorySearchMessage(caught),
            });
          },
        );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [text, enabled]);
  return search;
}

function statusLine(search: Search): string {
  switch (search.kind) {
    case "searching":
      return INVITE_LABELS.searching;
    case "results":
      return search.items.length === 0
        ? INVITE_LABELS.noMatch(search.query)
        : INVITE_LABELS.found(search.items.length);
    case "error":
      return search.message;
    default:
      return INVITE_LABELS.searchHint;
  }
}

export type InviteRole = "employee" | "administrator";

export function InviteDialog({
  open,
  onOpenChange,
  onInvited,
  onEmailInvited,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The people as the server returned them after the invitations (the table lists them now). */
  onInvited: (users: AdminUser[]) => void;
  /** Personal sign-in: the open invitation the server recorded for the address. */
  onEmailInvited?: (invitation: EmailInvitation) => void;
}) {
  const methods = useSignInMethods();
  const personal = methods !== null;
  const google = methods?.google === true;
  // DG-399 B2 (contract 1.48.0): single sign-on admits by directory groups, so there is no
  // invitation link. Only where Google sign-in is on too can an email invitation be used (the
  // person signs in with Google using that address); otherwise the dialog only explains.
  // On while the methods answer names a protocol ("oidc" or "saml"); null or absent is off.
  const sso = methods?.sso != null;
  const id = useId();
  const guard = useCommandGuard();
  // Whether the dialog is still shown when an answer arrives: it can be closed (by its parent)
  // or unmounted while a request is in flight.
  const shown = useRef(open);
  useEffect(() => {
    shown.current = open;
  }, [open]);
  const { finish } = guard;
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<readonly AdminDirectoryEntry[]>([]);
  const [role, setRole] = useState<InviteRole>("employee");
  const [invited, setInvited] = useState<readonly AdminUser[]>([]);
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [passOn, setPassOn] = useState<ReturnType<
    typeof emailInvitationOutcome
  > | null>(null);
  const search = useDirectorySearch(text, open && !personal);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) return;
    setText("");
    setChosen([]);
    setRole("employee");
    setInvited([]);
    setNotes([]);
    setError(null);
    setPassOn(null);
    finish();
  }, [open, finish]);

  const chosenIds = new Set(chosen.map((entry) => entry.objectId));
  const add = (entry: AdminDirectoryEntry) => {
    setChosen((current) =>
      current.some((item) => item.objectId === entry.objectId)
        ? current
        : [...current, entry],
    );
    setError(null);
  };

  const send = async () => {
    if (!guard.mayClose() || chosen.length === 0) return;
    guard.start();
    setError(null);
    const done: AdminUser[] = [];
    const left: AdminDirectoryEntry[] = [];
    const problems: string[] = [];
    const roleNotes: string[] = [];
    for (const entry of chosen) {
      try {
        const result = await managedClient().inviteUser(entry);
        let user = result.value;
        if (role === "administrator" && result.etag) {
          try {
            user = (
              await managedClient().setAdministrator(user.id, true, result.etag)
            ).value;
          } catch (caught) {
            roleNotes.push(
              INVITE_LABELS.roleNotSet(
                user.displayName,
                adminErrorMessage(caught),
              ),
            );
          }
        }
        done.push(user);
      } catch (caught) {
        left.push(entry);
        problems.push(`${entry.displayName}: ${inviteRefusalMessage(caught)}`);
      }
    }
    guard.finish();
    if (done.length > 0) onInvited(done);
    if (!guard.alive()) {
      for (const user of done)
        toast.success(INVITE_LABELS.invitedToast(user.displayName));
      for (const problem of problems) toast.error(problem);
      return;
    }
    setInvited((current) => [...current, ...done]);
    setNotes((current) => [...current, ...roleNotes]);
    setChosen(left);
    if (problems.length > 0) setError(problems.join(" "));
  };

  const sendEmail = async () => {
    if (!guard.mayClose()) return;
    const problem = emailAddressError(text);
    if (problem) {
      setError(problem);
      return;
    }
    guard.start();
    setError(null);
    try {
      const invitation = await managedClient().inviteEmail(text.trim());
      guard.finish();
      onEmailInvited?.(invitation);
      const outcome = emailInvitationOutcome(invitation);
      // Nobody has told the person yet: the dialog stays open with the link to pass on.
      if (outcome.kind === "link") {
        if (guard.alive() && shown.current) {
          setPassOn(outcome);
          return;
        }
        // DG-399 B2: the dialog is gone and the link cannot be shown again; saying "invited"
        // would hide that nobody can pass it on.
        toast.error(INVITE_LABELS.linkLost(invitation.email));
        return;
      }
      toast.success(INVITE_LABELS.emailInvitedToast(invitation.email));
      onOpenChange(false);
    } catch (caught) {
      guard.finish();
      const message = emailInviteRefusalMessage(caught);
      if (guard.alive()) setError(message);
      else toast.error(message);
    }
  };

  const results = search.kind === "results" ? search.items : [];
  const common = {
    "data-slot": "admin-invite",
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (!guard.mayClose()) event.preventDefault();
    },
    onInteractOutside: (event: Event) => {
      if (!guard.mayClose()) event.preventDefault();
    },
  } as const;
  const finished = invited.length > 0 && chosen.length === 0;
  const first = invited[0];
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next || guard.mayClose()) onOpenChange(next);
      }}
    >
      {personal && passOn?.kind === "link" ? (
        <DialogShell
          size="md"
          {...common}
          variant="read-only"
          title={INVITE_LABELS.linkTitle(passOn.email)}
          description={
            passOn.delivery === "copy-link"
              ? INVITE_LABELS.linkNoMail
              : INVITE_LABELS.linkNotSent
          }
          closeLabel={INVITE_LABELS.done}
          actions={[
            {
              label: (
                <>
                  <Copy aria-hidden="true" />
                  {INVITE_LABELS.copyLink}
                </>
              ),
              onClick: () => void copyInvitationLink(passOn.link),
            },
          ]}
        >
          <div className="flex flex-col gap-1" data-slot="admin-invite-pass-on">
            <Label htmlFor={`${id}-link`}>{INVITE_LABELS.linkLabel}</Label>
            <Input
              id={`${id}-link`}
              readOnly
              data-slot="admin-invite-link"
              value={passOn.link}
              spellCheck={false}
              aria-describedby={`${id}-link-once`}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Text
              variant="meta"
              tone="muted"
              id={`${id}-link-once`}
              data-slot="admin-invite-link-once"
            >
              {INVITE_LABELS.linkOnce}
            </Text>
          </div>
        </DialogShell>
      ) : personal && sso && !google ? (
        <DialogShell
          size="md"
          {...common}
          variant="read-only"
          title={INVITE_LABELS.title}
          description={INVITE_LABELS.ssoDescription}
          closeLabel={INVITE_LABELS.done}
        />
      ) : personal ? (
        <DialogShell
          size="md"
          {...common}
          title={INVITE_LABELS.title}
          description={
            sso
              ? INVITE_LABELS.ssoGoogleDescription
              : INVITE_LABELS.emailDescription(google)
          }
          bodyClassName="flex flex-col gap-4"
          secondary={{ label: INVITE_LABELS.cancel, disabled: guard.pending }}
          primary={{
            label: guard.pending
              ? INVITE_LABELS.sending
              : INVITE_LABELS.send(0),
            disabled: text.trim() === "",
            busy: guard.pending,
            onClick: () => void sendEmail(),
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-email`}>{INVITE_LABELS.emailLabel}</Label>
            <Input
              id={`${id}-email`}
              type="email"
              inputMode="email"
              autoComplete="off"
              data-slot="admin-invite-email"
              maxLength={254}
              disabled={guard.pending}
              value={text}
              aria-describedby={`${id}-email-hint`}
              aria-invalid={error ? true : undefined}
              onChange={(event) => {
                setText(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void sendEmail();
                }
              }}
            />
            <Text variant="meta" tone="muted" id={`${id}-email-hint`}>
              {sso
                ? INVITE_LABELS.ssoGoogleHint
                : INVITE_LABELS.emailHint(google)}
            </Text>
          </div>
          {error ? (
            <Alert variant="destructive" data-slot="admin-command-error">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogShell>
      ) : finished && first ? (
        <DialogShell
          size="md"
          {...common}
          title={
            invited.length === 1
              ? INVITE_LABELS.invitedTitle(first.displayName)
              : INVITE_LABELS.invitedManyTitle(invited.length)
          }
          description={INVITE_LABELS.invitedDescription}
          secondary={{
            label: INVITE_LABELS.another,
            closes: false,
            onClick: () => {
              setInvited([]);
              setNotes([]);
              setText("");
            },
          }}
          // In the footer, as before: Invite another, Copy invitation, Send invitation email, Done.
          actions={[
            {
              label: (
                <>
                  <Copy aria-hidden="true" />
                  {INVITE_LABELS.copy}
                </>
              ),
              onClick: () => void copyInvitationWithToast(),
            },
            {
              label: (
                <>
                  <Mail aria-hidden="true" />
                  {INVITE_LABELS.sendEmail}
                </>
              ),
              disabled: guard.pending,
              onClick: () => {
                if (!guard.mayClose()) return;
                guard.start();
                void (async () => {
                  for (const user of invited)
                    // The done view has its own Copy invitation button.
                    await sendInvitationEmailWithToast(user.id, undefined, {
                      copyAction: false,
                    });
                })().finally(guard.finish);
              },
            },
          ]}
          primary={{
            label: INVITE_LABELS.done,
            onClick: () => onOpenChange(false),
          }}
        >
          <div className="flex flex-col gap-4" data-slot="admin-invite-done">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-message`}>{INVITE_LABELS.message}</Label>
              <Input
                id={`${id}-message`}
                readOnly
                value={invitationMessage(window.location.origin)}
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>
            {notes.length > 0 ? (
              <Alert data-slot="admin-invite-notes">
                <AlertDescription>
                  {notes.join(" ")} {INVITE_LABELS.roleNotSetHint}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogShell>
      ) : (
        <DialogShell
          size="md"
          {...common}
          title={INVITE_LABELS.title}
          description={INVITE_LABELS.description}
          bodyClassName="flex flex-col gap-4"
          secondary={{ label: INVITE_LABELS.cancel, disabled: guard.pending }}
          primary={{
            label: guard.pending
              ? INVITE_LABELS.sending
              : INVITE_LABELS.send(chosen.length),
            disabled: chosen.length === 0,
            busy: guard.pending,
            onClick: () => void send(),
          }}
        >
          <PeoplePicker
            label={INVITE_LABELS.searchLabel}
            listLabel={INVITE_LABELS.results}
            inputRef={searchRef}
            slot="admin-invite-search"
            listSlot="admin-invite-results"
            optionSlot="admin-invite-result"
            multiple
            disabled={guard.pending}
            maxLength={DIRECTORY_SEARCH_MAX}
            value={text}
            onValueChange={(next) => {
              setText(next);
              setError(null);
            }}
            options={results.map((entry) => ({
              key: entry.objectId,
              subjectId: entry.subjectId,
              name: entry.displayName,
              detail:
                entry.access === "group"
                  ? `${entry.mail ?? INVITE_LABELS.noMail} · ${INVITE_LABELS.group}`
                  : (entry.mail ?? INVITE_LABELS.noMail),
              state:
                entry.access === "invited"
                  ? INVITE_LABELS.invited
                  : chosenIds.has(entry.objectId)
                    ? INVITE_LABELS.added
                    : null,
              label: INVITE_LABELS.addName(entry.displayName),
            }))}
            onPick={(key) => {
              const entry = results.find((item) => item.objectId === key);
              if (entry) add(entry);
            }}
            status={statusLine(search)}
          />
          <div className="flex flex-col gap-1">
            <Text variant="meta" tone="muted" id={`${id}-chips`}>
              {INVITE_LABELS.chips}
            </Text>
            {chosen.length === 0 ? (
              <Text variant="caption" tone="muted">
                {INVITE_LABELS.chipsEmpty}
              </Text>
            ) : (
              <ul
                aria-labelledby={`${id}-chips`}
                data-slot="admin-invite-chips"
                className="flex flex-wrap gap-2"
              >
                {chosen.map((entry) => (
                  <li key={entry.objectId}>
                    <Badge
                      variant="secondary"
                      className="gap-1 pr-1"
                      data-slot="admin-invite-chip"
                    >
                      {/* The halo that parts the face from the chip's fill. It keeps
                          the face's 16 px; the 24 px button lies centred over it. */}
                      <span className="inline-flex size-4 items-center justify-center rounded-full ring-2 ring-background">
                        <PersonButton
                          person={{
                            subjectId: entry.subjectId,
                            name: entry.displayName,
                          }}
                          size="2xs"
                          place="other"
                          line={INVITE_LABELS.willBeInvited}
                        />
                      </span>
                      {entry.displayName}
                      <button
                        type="button"
                        className="rounded-sm p-0.5 hover:bg-foreground/10 focus-visible:outline-2"
                        aria-label={INVITE_LABELS.removeName(entry.displayName)}
                        disabled={guard.pending}
                        onClick={() =>
                          setChosen((current) =>
                            current.filter(
                              (item) => item.objectId !== entry.objectId,
                            ),
                          )
                        }
                      >
                        <X aria-hidden="true" className="size-3" />
                      </button>
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-role`}>{INVITE_LABELS.role}</Label>
            <Select
              value={role}
              onValueChange={(next) => setRole(next as InviteRole)}
            >
              <SelectTrigger id={`${id}-role`} className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="employee">
                  {INVITE_LABELS.roles.employee}
                </SelectItem>
                <SelectItem value="administrator">
                  {INVITE_LABELS.roles.administrator}
                </SelectItem>
              </SelectContent>
            </Select>
            <Text variant="meta" tone="muted">
              {INVITE_LABELS.roleHint}
            </Text>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-preview`}>{INVITE_LABELS.preview}</Label>
            <Input
              id={`${id}-preview`}
              readOnly
              value={invitationMessage(window.location.origin)}
              aria-describedby={`${id}-preview-hint`}
            />
            <Text variant="meta" tone="muted" id={`${id}-preview-hint`}>
              {INVITE_LABELS.previewHint}
            </Text>
          </div>
          {invited.length > 0 ? (
            <Text variant="caption" tone="muted" role="status">
              {INVITE_LABELS.someInvited(invited.length)}
            </Text>
          ) : null}
          {error ? (
            <Alert variant="destructive" data-slot="admin-command-error">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogShell>
      )}
    </Dialog>
  );
}
