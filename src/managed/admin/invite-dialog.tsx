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
import { Check, Copy, Mail, Plus, X } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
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
import { loginUrl } from "../../workspace/client";
import { managedClient } from "../store";
import { PersonAvatar } from "../person-avatar";
import { SEARCH_DEBOUNCE_MS, searchText } from "../share-dialog";
import { ADMIN_LABELS, adminErrorMessage, useCommandGuard } from "./common";
import type {
  AdminDirectoryEntry,
  AdminUser,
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
} as const;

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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The people as the server returned them after the invitations (the table lists them now). */
  onInvited: (users: AdminUser[]) => void;
}) {
  const id = useId();
  const guard = useCommandGuard();
  const { finish } = guard;
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<readonly AdminDirectoryEntry[]>([]);
  const [role, setRole] = useState<InviteRole>("employee");
  const [invited, setInvited] = useState<readonly AdminUser[]>([]);
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const search = useDirectorySearch(text, open);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) return;
    setText("");
    setChosen([]);
    setRole("employee");
    setInvited([]);
    setNotes([]);
    setError(null);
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
      {finished && first ? (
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
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-search`}>{INVITE_LABELS.searchLabel}</Label>
            <Input
              ref={searchRef}
              id={`${id}-search`}
              type="search"
              data-slot="admin-invite-search"
              value={text}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              maxLength={DIRECTORY_SEARCH_MAX}
              aria-describedby={`${id}-status`}
              onChange={(event) => {
                setText(event.target.value);
                setError(null);
              }}
            />
          </div>
          <Text
            id={`${id}-status`}
            variant="caption"
            tone="muted"
            role="status"
            aria-live="polite"
          >
            {statusLine(search)}
          </Text>
          {results.length > 0 ? (
            <ul
              aria-label={INVITE_LABELS.results}
              data-slot="admin-invite-results"
              className="flex max-h-48 flex-col gap-1 overflow-y-auto"
            >
              {results.map((entry) => (
                <ResultRow
                  key={entry.objectId}
                  entry={entry}
                  chosen={chosenIds.has(entry.objectId)}
                  disabled={guard.pending}
                  onAdd={() => add(entry)}
                />
              ))}
            </ul>
          ) : null}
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
                      <PersonAvatar
                        subjectId={entry.subjectId}
                        name={entry.displayName}
                        className="size-4 ring-2 ring-background"
                      />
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

function ResultRow({
  entry,
  chosen,
  disabled,
  onAdd,
}: {
  entry: AdminDirectoryEntry;
  chosen: boolean;
  disabled: boolean;
  onAdd: () => void;
}) {
  const invited = entry.access === "invited";
  const group = entry.access === "group";
  return (
    <li
      data-slot="admin-invite-result"
      data-access={invited ? "invited" : entry.access}
      className="flex items-center gap-2 rounded-md border border-border px-2 py-1"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate" title={entry.displayName}>
          {entry.displayName}
        </span>
        <span
          className="truncate text-meta text-muted-foreground"
          title={entry.mail ?? undefined}
        >
          {entry.mail ?? INVITE_LABELS.noMail}
        </span>
        {group && !invited ? (
          <span className="text-meta text-muted-foreground">
            {INVITE_LABELS.group}
          </span>
        ) : null}
      </span>
      {invited || chosen ? (
        <Badge variant="success">
          <Check aria-hidden="true" className="size-3" />
          {invited ? INVITE_LABELS.invited : INVITE_LABELS.added}
        </Badge>
      ) : (
        <Button
          type="button"
          size="sm"
          variant={group ? "outline" : "default"}
          disabled={disabled}
          aria-label={INVITE_LABELS.addName(entry.displayName)}
          onClick={onAdd}
        >
          <Plus aria-hidden="true" />
          {INVITE_LABELS.add}
        </Button>
      )}
    </li>
  );
}
