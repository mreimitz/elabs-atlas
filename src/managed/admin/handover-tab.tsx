/**
 * Folder handover (DG-73, owner decisions of 2026-10-04), part of the Users table since DG-198:
 * team folders whose explicit owners have all left or were suspended by another administrator
 * (never anyone's Personal area), listed by name only. The Needs new owner chip (DG-507) lists
 * the suspended people who left such folders, and their details panel's action opens the dialog below.
 * An administrator hands each folder to an active, eligible colleague through the existing
 * orphan-owner recovery (`POST /api/v1/recovery/{id}/owner`, `RecoveryRequest`) under the
 * `If-Match` the list item carries. No folder content is read, and never to the administrator
 * themselves: the recovery policy refuses self-assignment, which would turn administrator
 * authority into content access. The mounted route answers that refusal 409 `conflict` like
 * every refused administration rule (403 is only a failed CSRF check), so the picker below
 * never offers the signed-in administrator.
 *
 * The server lists a folder by the display names of its former owners only, so a person's
 * folders are the listed folders that name them. Separation of duties: a folder whose owners
 * this administrator suspended (while the directory still allows them) is listed only for other
 * administrators; the empty state says so. The dialog cannot be dismissed while its request is
 * in flight (wave-2 review).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Folder } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  Label,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { PageEmptyState } from "../page-grid";
import { LoadFailure } from "../load-failure";
import { isManagedApiError, managedErrorMessage } from "../client";
import { managedClient } from "../store";
import {
  ADMIN_LABELS,
  ADMIN_PAGE_LIMIT,
  OneLineField,
  byDisplayName,
  isAdminUnavailable,
  oneLineTextError,
  useAdminPeople,
  useCommandGuard,
} from "./common";
import type { AdminUser, OrphanedFolder } from "./guards";
import { PersonAvatar } from "../person-avatar";
import { PeoplePicker } from "../people-picker";
import { foldersLeftBy } from "./users-model";

/** A recovery reason or ticket reference: at most 4,096 characters each. */
export const HANDOVER_TEXT_MAX = 4096;

export const HANDOVER_LABELS = {
  title: "Folder handover",
  description:
    "Team folders whose owners have all left or been suspended. Hand each one to a new owner, so its people keep someone who can manage access. You see folder names only, never content.",
  list: "Folders that need a new owner",
  empty: "No team folder needs a new owner.",
  viewTitle: (name: string) => `Folders of ${name}`,
  handOverTitle: (name: string) => `Hand over folders of ${name}`,
  sameName: (name: string) =>
    `More than one person is named ${name}. Atlas matches folders to people by name, so check that these folders are the right person’s before handing them over.`,
  viewDescription:
    "Administrators see a team folder, by name only, when all of its owners have left or been suspended. Folders of people who can still sign in stay private.",
  noneOf: (name: string) => `No folder of ${name} needs a new owner.`,
  loadingFolders: "Reading the folders that need a new owner…",
  close: "Close",
  ownSuspensions:
    "Folders of people you suspended yourself are not listed here while the company directory still allows them. Another administrator hands those folders over.",
  formerOwners: (names: string) => `Former owners: ${names}`,
  noFormerOwners: "No former owner recorded",
  handOver: "Hand over…",
  handOverFolders: "Hand over folders…",
  viewFolders: "View folders owned…",
  handOverLabel: (name: string) => `Hand over ${name}`,
  dialogTitle: (name: string) => `Hand over “${name}”`,
  dialogDescription:
    "The new owner can manage who has access to this folder. Nothing in it is opened or changed.",
  newOwner: "New owner",
  ownerPlaceholder: "Choose a colleague…",
  ownerEmpty: "Nobody loaded so far matches.",
  ownerChosen: "Chosen",
  ownerHint:
    "Only active colleagues whose directory status is eligible are listed. You cannot hand a folder to yourself.",
  noOwners: "No eligible colleague loaded so far.",
  morePeople: "Load more people",
  ownerRequired: "Choose the new owner.",
  reason: "Reason",
  reasonHint: "One line, recorded in the audit log. At most 4,096 characters.",
  reasonRequired: "Enter a reason.",
  ticket: "Ticket or request reference",
  ticketHint:
    "For example the service desk ticket that asked for this handover. One line, at most 4,096 characters.",
  ticketRequired: "Enter a ticket or request reference.",
  tooLong: "Use at most 4,096 characters.",
  submit: "Hand over",
  submitting: "Handing over…",
  doneToast: (folder: string, owner: string) =>
    `“${folder}” now belongs to ${owner}`,
  doneManyToast: (count: number, owner: string) =>
    `${count} folders now belong to ${owner}`,
  partial: (done: number, total: number) =>
    `${done} of ${total} folders were handed over. The rest are still waiting.`,
  failedToast: (folder: string) => `“${folder}” was not handed over`,
  stale:
    "This folder changed since the list was loaded. Reload the list and try again.",
  // The refusals of the recovery route (server/managed/folder-services.mjs, policy.mjs).
  gone: "This folder or person is no longer available. Reload the list.",
  notOrphaned:
    "This folder can’t be handed over by you now: it may have an owner again, a former owner may be active again, or you suspended a former owner yourself (another administrator hands those folders over). Reload the list.",
  invalid:
    "Atlas refused the reason or the ticket reference. Use one line of plain text for each, at most 4,096 characters.",
  reload: "Reload list",
  cancel: "Cancel",
} as const;

/** The folders that need a new owner, every page, read afresh whenever `enabled` turns on. */
export function useOrphanedFolders(enabled: boolean): {
  status: "idle" | "loading" | "ready" | "error";
  folders: OrphanedFolder[];
  error: string | null;
  unavailable: boolean;
  reload: () => void;
} {
  const [state, setState] = useState<{
    status: "idle" | "loading" | "ready" | "error";
    folders: OrphanedFolder[];
    error: string | null;
    unavailable: boolean;
  }>({ status: "idle", folders: [], error: null, unavailable: false });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState((current) => ({ ...current, status: "loading", error: null }));
    void (async () => {
      const folders: OrphanedFolder[] = [];
      let cursor: string | null = null;
      try {
        // Bounded: 20 pages of 50 folders is far beyond any real backlog.
        for (let page = 0; page < 20; page += 1) {
          const result = await managedClient().listOrphanedFolders({
            cursor,
            limit: ADMIN_PAGE_LIMIT,
            signal: controller.signal,
          });
          folders.push(...result.items);
          cursor = result.nextCursor;
          if (!cursor) break;
        }
        if (!controller.signal.aborted)
          setState({
            status: "ready",
            folders,
            error: null,
            unavailable: false,
          });
      } catch (caught) {
        if (controller.signal.aborted) return;
        const status = isManagedApiError(caught) ? caught.status : null;
        setState({
          status: "error",
          folders: [],
          error: managedErrorMessage(caught),
          unavailable: isAdminUnavailable(status),
        });
      }
    })();
    return () => controller.abort();
  }, [enabled, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { ...state, reload };
}

/** The folders by name and former owners, never their content. */
export function HandoverFolderList({
  folders,
}: {
  folders: readonly OrphanedFolder[];
}) {
  return (
    <ul
      aria-label={HANDOVER_LABELS.list}
      data-slot="admin-orphaned-folders"
      className="flex max-h-60 flex-col gap-2 overflow-y-auto"
    >
      {folders.map((folder) => (
        <li
          key={folder.id}
          data-slot="admin-orphaned-folder"
          className="flex items-center gap-3 rounded-md border border-border bg-card p-2 text-card-foreground"
        >
          <Folder
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="min-w-0 truncate font-medium" title={folder.name}>
              {folder.name}
            </span>
            <Text
              variant="meta"
              tone="muted"
              className="flex flex-wrap items-center gap-1.5"
            >
              {folder.formerOwners.length > 0 ? (
                <>
                  <span className="flex items-center">
                    {folder.formerOwners.map((owner, index) => (
                      <PersonAvatar
                        key={`${owner.displayName}-${index}`}
                        subjectId={null}
                        name={owner.displayName}
                        className="-ms-1.5 size-5 ring-2 ring-card first:ms-0"
                      />
                    ))}
                  </span>
                  {HANDOVER_LABELS.formerOwners(
                    folder.formerOwners
                      .map((owner) => owner.displayName)
                      .join(", "),
                  )}
                </>
              ) : (
                HANDOVER_LABELS.noFormerOwners
              )}
            </Text>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Who may take over a folder: active colleagues whose last known status is eligible, never the
 * signed-in administrator (the recovery policy refuses self-assignment), by name.
 */
export function handoverOwners(
  users: readonly AdminUser[],
  selfId: string | null,
): AdminUser[] {
  return byDisplayName(
    users.filter(
      (user) =>
        user.status === "active" &&
        user.eligibility === "eligible" &&
        user.id !== selfId,
    ),
  );
}

/**
 * The sentence for a refused handover, and whether reloading the list is the way on, for what
 * the mounted recovery route answers (server/managed/routes/admin.mjs `adminError`): 404 for a
 * folder that is gone, a Personal area or a person who cannot take it (its policy refusals are
 * non-leaking 404s); 409 for every refused rule: the folder has an owner again (someone handed
 * it over, or a former owner is eligible again), a former owner was suspended by this
 * administrator (separation of duties), or self-assignment, which this tab never sends
 * (`handoverOwners`); 412/428 for a folder changed since the list was read; 400 for a reason or
 * ticket the service refused. Anything else, a failed CSRF check (403 `csrf-invalid`) among
 * it, keeps the shared sentence.
 */
export function handoverError(error: unknown): {
  text: string;
  reload: boolean;
} {
  if (isManagedApiError(error)) {
    switch (error.code) {
      case "precondition-failed":
      case "precondition-required":
        return { text: HANDOVER_LABELS.stale, reload: true };
      case "not-found":
        return { text: HANDOVER_LABELS.gone, reload: true };
      case "conflict":
        return { text: HANDOVER_LABELS.notOrphaned, reload: true };
      case "invalid-request":
        return { text: HANDOVER_LABELS.invalid, reload: false };
    }
  }
  return { text: managedErrorMessage(error), reload: false };
}

/**
 * The reason or ticket reference of a handover: one line of at most 4,096 characters. The
 * recovery service refuses any control character (a line break or tab included) with a bare
 * 400, so the field says so first.
 */
export function handoverTextError(
  raw: string,
  required: string,
): string | null {
  return oneLineTextError(raw, HANDOVER_TEXT_MAX, {
    required,
    tooLong: HANDOVER_LABELS.tooLong,
  });
}

interface Problems {
  owner: string | null;
  reason: string | null;
  ticket: string | null;
}

type Guard = ReturnType<typeof useCommandGuard>;

/**
 * A person's folders (DG-198). `mode` "view" lists the folders that need a new owner and name
 * them as a former owner (an administrator can see no other folder of theirs); "hand-over" goes
 * straight to the hand-over form. Handing over moves every listed folder to the chosen colleague,
 * one recovery per folder under that folder's own ETag, as the Folder handover page did.
 */
export function PersonFoldersDialog({
  person,
  mode,
  selfId,
  sharesName = false,
  onOpenChange,
  onChanged,
  onCloseAutoFocus,
}: {
  person: AdminUser | null;
  mode: "view" | "hand-over";
  selfId: string | null;
  /** Another loaded person has this name: folders are matched by name. */
  sharesName?: boolean;
  onOpenChange: (open: boolean) => void;
  /** Some folders left the list: read the people and folders again. */
  onChanged: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const id = useId();
  const guard = useCommandGuard();
  // The content stays mounted while the dialog closes, so focus can return from it; it starts
  // over for each opening.
  const [shown, setShown] = useState<{
    person: AdminUser;
    mode: "view" | "hand-over";
    session: number;
    open: boolean;
  } | null>(null);
  if (person && (!shown || !shown.open || shown.person.id !== person.id))
    setShown({ person, mode, session: (shown?.session ?? 0) + 1, open: true });
  else if (!person && shown?.open) setShown({ ...shown, open: false });
  return (
    <Dialog
      open={person !== null}
      onOpenChange={(next) => {
        if (next || guard.mayClose()) onOpenChange(next);
      }}
    >
      {shown ? (
        <PersonFoldersContent
          key={shown.session}
          id={id}
          person={shown.person}
          initialMode={shown.mode}
          selfId={selfId}
          sharesName={sharesName}
          guard={guard}
          onClose={() => onOpenChange(false)}
          onChanged={onChanged}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
    </Dialog>
  );
}

function PersonFoldersContent({
  id,
  person,
  initialMode,
  selfId,
  sharesName,
  guard,
  onClose,
  onChanged,
  onCloseAutoFocus,
}: {
  id: string;
  person: AdminUser;
  initialMode: "view" | "hand-over";
  selfId: string | null;
  sharesName: boolean;
  guard: Guard;
  onClose: () => void;
  onChanged: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const orphans = useOrphanedFolders(true);
  const folders = foldersLeftBy(person, orphans.folders);
  const [handing, setHanding] = useState(initialMode === "hand-over");
  const name = person.displayName;
  const loading = orphans.status === "idle" || orphans.status === "loading";
  const guards = {
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (!guard.mayClose()) event.preventDefault();
    },
    onInteractOutside: (event: Event) => {
      if (!guard.mayClose()) event.preventDefault();
    },
  };

  if (handing && folders.length > 0)
    return (
      <HandoverForm
        id={id}
        person={person}
        folders={folders}
        selfId={selfId}
        sharesName={sharesName}
        guard={guard}
        onCloseAutoFocus={onCloseAutoFocus}
        onClose={onClose}
        onChanged={onChanged}
        onReload={orphans.reload}
      />
    );
  return (
    <DialogShell
      data-slot="admin-person-folders"
      size="md"
      {...guards}
      onCloseAutoFocus={onCloseAutoFocus}
      title={
        handing
          ? HANDOVER_LABELS.handOverTitle(name)
          : HANDOVER_LABELS.viewTitle(name)
      }
      description={HANDOVER_LABELS.viewDescription}
      bodyClassName="flex flex-col gap-4"
      secondary={{ label: HANDOVER_LABELS.close }}
      primary={{
        label: HANDOVER_LABELS.handOverFolders,
        disabled:
          loading || folders.length === 0 || person.status !== "suspended",
        onClick: () => setHanding(true),
      }}
    >
      {loading ? (
        <Text variant="caption" tone="muted" role="status">
          {HANDOVER_LABELS.loadingFolders}
        </Text>
      ) : orphans.status === "error" ? (
        <LoadFailure
          neutral
          message={
            orphans.unavailable ? ADMIN_LABELS.unavailable : orphans.error
          }
          onRetry={orphans.reload}
        />
      ) : folders.length === 0 ? (
        <PageEmptyState
          title={HANDOVER_LABELS.noneOf(name)}
          description={HANDOVER_LABELS.ownSuspensions}
        />
      ) : (
        <>
          {sharesName ? (
            <Text variant="meta" tone="muted" data-slot="admin-same-name">
              {HANDOVER_LABELS.sameName(person.displayName)}
            </Text>
          ) : null}
          <HandoverFolderList folders={folders} />
        </>
      )}
    </DialogShell>
  );
}

function HandoverForm({
  id,
  person,
  folders,
  selfId,
  sharesName,
  guard,
  onCloseAutoFocus,
  onClose,
  onChanged,
  onReload,
}: {
  id: string;
  person: AdminUser;
  folders: readonly OrphanedFolder[];
  selfId: string | null;
  sharesName: boolean;
  guard: Guard;
  onCloseAutoFocus?: (event: Event) => void;
  onClose: () => void;
  onChanged: () => void;
  onReload: () => void;
}) {
  const people = useAdminPeople("active");
  const owners = handoverOwners(people.state.items, selfId);
  const [ownerId, setOwnerId] = useState("");
  const [ownerText, setOwnerText] = useState("");
  const [reason, setReason] = useState("");
  const [ticket, setTicket] = useState("");
  const [problems, setProblems] = useState<Problems>({
    owner: null,
    reason: null,
    ticket: null,
  });
  const [error, setError] = useState<{ text: string; reload: boolean } | null>(
    null,
  );
  const { pending } = guard;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!guard.mayClose()) return;
    const owner = owners.find((user) => user.id === ownerId) ?? null;
    const next: Problems = {
      owner: owner ? null : HANDOVER_LABELS.ownerRequired,
      reason: handoverTextError(reason, HANDOVER_LABELS.reasonRequired),
      ticket: handoverTextError(ticket, HANDOVER_LABELS.ticketRequired),
    };
    setProblems(next);
    setError(null);
    if (!owner || next.reason || next.ticket) return;
    guard.start();
    let done = 0;
    try {
      for (const folder of folders) {
        await managedClient().recoverOwnership(
          folder.id,
          {
            reason: reason.trim(),
            ticketReference: ticket.trim(),
            newOwnerId: owner.id,
          },
          folder.etag,
        );
        done += 1;
      }
      guard.finish();
      toast.success(
        folders.length === 1 && folders[0]
          ? HANDOVER_LABELS.doneToast(folders[0].name, owner.displayName)
          : HANDOVER_LABELS.doneManyToast(folders.length, owner.displayName),
      );
      onChanged();
      onClose();
    } catch (caught) {
      guard.finish();
      if (done > 0) onChanged();
      const refusal = handoverError(caught);
      const text =
        done > 0
          ? `${HANDOVER_LABELS.partial(done, folders.length)} ${refusal.text}`
          : refusal.text;
      if (guard.alive()) setError({ text, reload: refusal.reload || done > 0 });
      else
        toast.error(HANDOVER_LABELS.failedToast(person.displayName), {
          description: text,
        });
    }
  };

  const chosenOwner = owners.find((user) => user.id === ownerId) ?? null;
  // Typed text filters the people loaded so far; the chosen name in the field shows them all.
  const needle =
    ownerText === chosenOwner?.displayName
      ? ""
      : ownerText.trim().toLocaleLowerCase();
  const ownerOptions = owners
    .filter((user) => user.displayName.toLocaleLowerCase().includes(needle))
    .map((user) => ({
      key: user.id,
      subjectId: user.id,
      name: user.displayName,
      state: user.id === ownerId ? HANDOVER_LABELS.ownerChosen : null,
    }));
  return (
    <DialogShell
      data-slot="admin-handover"
      size="md"
      title={HANDOVER_LABELS.handOverTitle(person.displayName)}
      description={HANDOVER_LABELS.dialogDescription}
      bodyClassName="flex flex-col gap-4"
      onSubmit={(event) => void submit(event)}
      onEscapeKeyDown={(event) => {
        if (!guard.mayClose()) event.preventDefault();
      }}
      onInteractOutside={(event) => {
        if (!guard.mayClose()) event.preventDefault();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      secondary={{ label: HANDOVER_LABELS.cancel, disabled: pending }}
      primary={{
        label: pending ? HANDOVER_LABELS.submitting : HANDOVER_LABELS.submit,
        busy: pending,
      }}
    >
      {sharesName ? (
        <Text variant="meta" tone="muted" data-slot="admin-same-name">
          {HANDOVER_LABELS.sameName(person.displayName)}
        </Text>
      ) : null}
      <HandoverFolderList folders={folders} />
      <div className="flex flex-col gap-2">
        {people.state.status === "error" && people.state.items.length === 0 ? (
          <>
            <Label>{HANDOVER_LABELS.newOwner}</Label>
            <LoadFailure
              neutral
              message={
                isAdminUnavailable(people.state.errorStatus)
                  ? ADMIN_LABELS.unavailable
                  : people.state.error
              }
              onRetry={() => void people.pager.retry()}
            />
          </>
        ) : (
          <PeoplePicker
            label={HANDOVER_LABELS.newOwner}
            listLabel={HANDOVER_LABELS.newOwner}
            slot="admin-handover-owner"
            placeholder={
              people.state.status === "loading" && owners.length === 0
                ? ADMIN_LABELS.loading
                : HANDOVER_LABELS.ownerPlaceholder
            }
            value={ownerText}
            onValueChange={(next) => {
              setOwnerText(next);
              if (next !== chosenOwner?.displayName) setOwnerId("");
            }}
            options={ownerOptions}
            onPick={(key) => {
              const user = owners.find((candidate) => candidate.id === key);
              if (!user) return;
              setOwnerId(user.id);
              setOwnerText(user.displayName);
              setError(null);
              setProblems((p) => ({ ...p, owner: null }));
            }}
            status={
              ownerText.trim() !== "" &&
              ownerText !== chosenOwner?.displayName &&
              ownerOptions.length === 0
                ? HANDOVER_LABELS.ownerEmpty
                : ""
            }
            invalid={problems.owner !== null}
            describedBy={
              problems.owner
                ? `${id}-owner-hint ${id}-owner-error`
                : `${id}-owner-hint`
            }
          />
        )}
        <Text variant="meta" tone="muted" id={`${id}-owner-hint`}>
          {people.state.status === "ready" && owners.length === 0
            ? HANDOVER_LABELS.noOwners
            : HANDOVER_LABELS.ownerHint}
        </Text>
        {people.state.cursor ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start"
            disabled={people.state.status === "loading"}
            onClick={() => void people.pager.load(true)}
          >
            {people.state.status === "loading"
              ? ADMIN_LABELS.moreLoading
              : HANDOVER_LABELS.morePeople}
          </Button>
        ) : null}
        <FieldError id={`${id}-owner-error`} text={problems.owner} />
      </div>
      <OneLineField
        id={`${id}-reason`}
        name="reason"
        label={HANDOVER_LABELS.reason}
        hint={HANDOVER_LABELS.reasonHint}
        value={reason}
        max={HANDOVER_TEXT_MAX}
        error={problems.reason}
        onChange={(next) => {
          setReason(next);
          setProblems((p) => ({ ...p, reason: null }));
        }}
      />
      <OneLineField
        id={`${id}-ticket`}
        name="ticketReference"
        label={HANDOVER_LABELS.ticket}
        hint={HANDOVER_LABELS.ticketHint}
        value={ticket}
        max={HANDOVER_TEXT_MAX}
        error={problems.ticket}
        onChange={(next) => {
          setTicket(next);
          setProblems((p) => ({ ...p, ticket: null }));
        }}
      />
      {error ? (
        <Alert variant="destructive" data-slot="admin-handover-error">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>{error.text}</span>
            {error.reload ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onReload}
              >
                {HANDOVER_LABELS.reload}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </DialogShell>
  );
}

function FieldError({ id, text }: { id: string; text: string | null }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-meta text-destructive">
      {text}
    </p>
  );
}
