/**
 * Settings → Administration → Users (DG-73, owner decisions of 2026-10-04; DG-198; redesigned in
 * DG-507, owner-approved concept of 2026-11-30): everyone Atlas knows (people who signed in, and
 * colleagues given folder access before their first sign-in) in three columns, filtered by
 * counted chips and a search over name and email. Choosing a person opens their details and
 * every action beside the list; "Select" shows checkboxes for the bulk actions. Administrators
 * can suspend someone in Atlas (ends their sessions and API keys even while the directory still
 * allows them), reactivate them, or sign them out and revoke their keys without suspending.
 * Every command sends the `If-Match` of the person as the dialog read them, and no command
 * dialog can be dismissed while its request is in flight (wave-2 review).
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Mail, MailPlus, Search } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogSection,
  Input,
  Text,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { PageEmptyState } from "../page-grid";
import { managedClient } from "../store";
import { usePager } from "../pager";
import {
  INVITE_LABELS,
  InviteDialog,
  copyInvitationWithToast,
  sendInvitationEmailWithToast,
} from "./invite-dialog";
import {
  ADMIN_LABELS,
  ADMIN_PAGE_LIMIT,
  createAdminPager,
  ListFooter,
  OneLineField,
  adminErrorMessage,
  listState,
  useCommandGuard,
  type RefusalSentences,
} from "./common";
import { BulkSignOutDialog, BulkSuspendDialog } from "./bulk-dialogs";
import { useFreshUser, type Fresh } from "./fresh-user";
import { PersonFoldersDialog, useOrphanedFolders } from "./handover-tab";
import { RoleChangeDialog, type Change } from "./roles-tab";
import {
  REASON_REQUIRED,
  REASON_TOO_LONG,
  SUSPENSION_REASON_MAX,
  reasonError,
} from "./suspension-reason";
import { type AdminUser } from "./guards";
import {
  USER_CHIPS,
  chipCount,
  chipCounts,
  chipServerStatus,
  filterUsers,
  sharesName,
  sortUsers,
  type UserChip,
  type UserSort,
  type UserSortKey,
} from "./users-model";
import { useSignInMethods } from "../sign-in/sign-in-methods";
import { EmailInvitationsList, useEmailInvitations } from "./email-invitations";
import { LoadFailure } from "../load-failure";
import { UsersTable, type RowAction } from "./users-table";
import { UserPanel } from "./users-panel";
import { AdminAnswersSection } from "./answers-section";

export { SUSPENSION_REASON_MAX, reasonError };

export const USERS_LABELS = {
  title: "Users",
  description:
    "Everyone Atlas knows: people who have signed in, and colleagues given access to a folder before their first sign-in. Suspending someone ends their sessions and API keys at once, even while the company directory still allows them.",
  filter: "Search people",
  filterPlaceholder: "Search people",
  chips: "Show",
  chipLabels: {
    all: "Everyone",
    active: "Active",
    suspended: "Suspended",
    administrators: "Administrators",
    "not-signed-in": "Not signed in yet",
    handover: "Needs new owner",
  } satisfies Record<UserChip, string>,
  select: "Select",
  list: "People",
  count: (shown: number) => `${shown} ${shown === 1 ? "person" : "people"}`,
  noMatch: "Nobody loaded so far matches this search.",
  empty: "Nobody here yet.",
  emptyFor: {
    all: "Nobody here yet.",
    active: "No active people.",
    suspended: "No suspended people.",
    administrators: "No administrators loaded so far.",
    "not-signed-in": "Everyone loaded so far has signed in.",
    handover: "No team folder needs a new owner.",
  } satisfies Record<UserChip, string>,
  selected: (count: number) => `${count} selected`,
  bulkSuspend: "Suspend…",
  bulkSignOut: "Sign out…",
  bulkBar: "Actions for the selected people",
  bulkSuspendBlocked: "Only people who are not suspended can be suspended.",
  loadingFolders: "Reading the folders that need a new owner…",
  // Suspend.
  suspendTitle: (name: string) => `Suspend ${name}?`,
  suspendDescription:
    "They are signed out everywhere at once and their API keys stop working. They cannot use Atlas again until an administrator reactivates them, even if the company directory still allows them.",
  reason: "Reason",
  reasonHint: `One line, recorded in the audit log. At most ${SUSPENSION_REASON_MAX} characters.`,
  reasonRequired: REASON_REQUIRED,
  reasonTooLong: REASON_TOO_LONG,
  confirmSuspend: "Suspend",
  suspending: "Suspending…",
  suspendedToast: (name: string) => `${name} is suspended`,
  selfConflict: "You cannot suspend yourself.",
  alreadySuspended: "This person is already suspended.",
  suspendConflict: (name: string) =>
    `Atlas did not suspend ${name}: they are already suspended, or someone changed them at the same moment. Close this dialog and check the list.`,
  reasonRefused: `Atlas refused this reason. Use one line of plain text, at most ${SUSPENSION_REASON_MAX} characters.`,
  suspendFailed: (name: string) => `${name} was not suspended`,
  // Reactivate.
  reactivateTitle: (name: string) => `Reactivate ${name}?`,
  reactivateDescription:
    "They can sign in again if the company directory allows them. Their earlier sessions and API keys stay ended.",
  confirmReactivate: "Reactivate",
  reactivatedToast: (name: string) => `${name} is active again`,
  reactivateConflict: (name: string) =>
    `Atlas did not reactivate ${name}: they are not suspended any more, or someone changed them at the same moment. Close this dialog and check the list.`,
  reactivateFailed: (name: string) => `${name} was not reactivated`,
  // Sign out.
  signOutTitle: (name: string) => `Sign out ${name} everywhere?`,
  signOutDescription:
    "Ends all of their sessions and revokes all of their API keys. They can sign in again and create new keys; to keep them out, suspend them instead.",
  confirmSignOut: "Sign out and revoke keys",
  signedOutToast: (name: string) => `${name} is signed out everywhere`,
  signedOutDetail: (sessions: number, keys: number) =>
    `Ended ${sessions} ${sessions === 1 ? "session" : "sessions"} and revoked ${keys} API ${keys === 1 ? "key" : "keys"}.`,
  signOutConflict: (name: string) =>
    `Someone changed ${name} at the same moment. Try again.`,
  signOutFailed: (name: string) => `${name} was not signed out`,
  // Invitations (DG-130).
  invited: "Invited",
  invitedBy: (name: string, when: string) => `Invited by ${name} on ${when}`,
  copyInvitation: "Copy invitation",
  sendInvitationEmail: "Resend invitation",
  // Owner request 2026-10-12: the administrator's own row.
  testEmail: "Email me a test invitation",
  testEmailSending: "Sending…",
  testEmailSent: (address: string) => `Test invitation sent to ${address}`,
  testEmailUnavailable: "Email isn't available on this server.",
  cancelInvitation: "Revoke invitation…",
  cancelInvitationTitle: (name: string) => `Revoke the invitation for ${name}?`,
  cancelInvitationDescription:
    "They lose access right away unless they are in the company group.",
  confirmCancelInvitation: "Revoke invitation",
  keepInvitation: "Keep invitation",
  invitationCancelledToast: (name: string) =>
    `The invitation for ${name} is revoked`,
  cancelInvitationConflict: (name: string) =>
    `${name} has no active invitation any more. Close this dialog and check the list.`,
  cancelInvitationFailed: (name: string) =>
    `The invitation for ${name} was not revoked`,
  reading: "Checking their current state…",
  cancel: "Cancel",
} as const;

/** The sentences for a refused suspension of `user` (the signed-in administrator is `selfId`). */
export function suspendRefusal(
  user: Pick<AdminUser, "id" | "displayName">,
  selfId: string | null,
): RefusalSentences {
  return {
    conflict:
      user.id === selfId
        ? USERS_LABELS.selfConflict
        : USERS_LABELS.suspendConflict(user.displayName),
    stale: ADMIN_LABELS.personChanged(user.displayName),
    invalid: USERS_LABELS.reasonRefused,
  };
}

/** The sentences for a refused reactivation. */
export function reactivateRefusal(
  user: Pick<AdminUser, "displayName">,
): RefusalSentences {
  return {
    conflict: USERS_LABELS.reactivateConflict(user.displayName),
    stale: ADMIN_LABELS.personChanged(user.displayName),
  };
}

/** The sentences for a refused forced sign-out (no `If-Match`: nothing can be stale). */
export function signOutRefusal(
  user: Pick<AdminUser, "displayName">,
): RefusalSentences {
  return { conflict: USERS_LABELS.signOutConflict(user.displayName) };
}

/** The sentences for a refused cancellation (409: no active invitation). */
export function cancelInvitationRefusal(
  user: Pick<AdminUser, "displayName">,
): RefusalSentences {
  return {
    conflict: USERS_LABELS.cancelInvitationConflict(user.displayName),
    stale: ADMIN_LABELS.personChanged(user.displayName),
  };
}

type Action =
  | { kind: "suspend"; user: AdminUser }
  | { kind: "reactivate"; user: AdminUser }
  | { kind: "sign-out"; user: AdminUser }
  | { kind: "cancel-invitation"; user: AdminUser };

type ServerStatus = "all" | "active" | "suspended";

/**
 * One cursor-paged list of people for the server's status filter; `null` loads nothing (the
 * chip's list is the everyone list). DG-190: a page the server holds open shows "Could not
 * load" and Retry at 8 seconds (`createAdminPager`).
 */
function useUserList(status: ServerStatus | null) {
  const pager = useMemo(
    () =>
      createAdminPager<AdminUser>((cursor, signal) =>
        managedClient().listAdminUsers({
          status: status ?? "all",
          cursor,
          limit: ADMIN_PAGE_LIMIT,
          signal,
        }),
      ),
    [status],
  );
  const state = usePager<AdminUser>(pager);
  useEffect(() => {
    if (status === null) return;
    void pager.load();
    return () => pager.abort();
  }, [pager, status]);
  return { pager, state };
}

export function AdminUsersTab({
  selfId,
  paused,
  onSelfChanged,
}: {
  selfId: string | null;
  paused: boolean;
  /** The signed-in administrator's own role changed: read the session again. */
  onSelfChanged?: () => void;
}) {
  const id = useId();
  const panelId = `${id}-panel`;
  const [chip, setChip] = useState<UserChip>("all");
  const [needle, setNeedle] = useState("");
  const [sort, setSort] = useState<UserSort>({
    key: "name",
    direction: "ascending",
  });
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [folders, setFolders] = useState<{
    person: AdminUser;
    mode: "view" | "hand-over";
  } | null>(null);
  const [roleChange, setRoleChange] = useState<Change | null>(null);
  const [bulk, setBulk] = useState<{
    kind: "suspend" | "sign-out";
    people: AdminUser[];
  } | null>(null);
  // The control that opened a dialog (a panel action): focus goes back there when the dialog
  // closes, or to the person's row when that control is gone (Suspend became Reactivate).
  const returnTo = useRef<{ element: HTMLElement | null; userId: string }>(
    null,
  );
  const backToPerson = (event: Event) => {
    const target = returnTo.current;
    if (!target) return;
    const { element, userId } = target;
    const usable =
      element?.isConnected && !(element as HTMLButtonElement).disabled;
    const fallback = [
      ...document.querySelectorAll<HTMLElement>("[data-user-id]"),
    ]
      .find((row) => row.dataset.userId === userId && row.tagName === "TR")
      ?.querySelector<HTMLElement>("[data-user-open]");
    const focus = usable ? element : fallback;
    if (!focus) return;
    event.preventDefault();
    focus.focus();
  };
  const [inviting, setInviting] = useState(false);
  const personal = useSignInMethods() !== null;
  const emailInvitations = useEmailInvitations(personal);
  const server = chipServerStatus(chip);
  const everyone = useUserList("all");
  const byStatus = useUserList(server === "all" ? null : server);
  const { pager, state } = server === "all" ? everyone : byStatus;
  const orphans = useOrphanedFolders(true);
  // Coming back to the window re-reads the first page quietly (a person who just signed in),
  // keeping the loaded list and its scroll position, at most every few seconds.
  const lastRead = useRef(Date.now());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "hidden" || paused) return;
      if (Date.now() - lastRead.current < 5000) return;
      lastRead.current = Date.now();
      managedClient()
        .listAdminUsers({ status: server, limit: ADMIN_PAGE_LIMIT })
        .then(
          ({ items }) => {
            const known = new Set(
              pager.store.get().items.map((item) => item.id),
            );
            if (items.some((item) => !known.has(item.id)))
              return void pager.load();
            for (const item of items) pager.replace(item);
          },
          () => undefined,
        );
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pager, server, paused]);

  const shown = useMemo(
    () =>
      sortUsers(
        filterUsers(state.items, { needle, chip }, orphans.folders),
        sort,
      ),
    [state.items, needle, chip, orphans.folders, sort],
  );
  const counts = useMemo(
    () => chipCounts(everyone.state.items, orphans.folders),
    [everyone.state.items, orphans.folders],
  );
  const more = Boolean(everyone.state.cursor);
  // "Needs new owner" shows only while folders wait for one (or while it is the chosen chip).
  const chips = USER_CHIPS.filter(
    (option) =>
      option !== "handover" ||
      orphans.folders.length > 0 ||
      chip === "handover",
  );
  const current =
    (currentId &&
      (state.items.find((user) => user.id === currentId) ??
        everyone.state.items.find((user) => user.id === currentId))) ||
    null;
  const selectedPeople = shown.filter(
    (user) => selected.has(user.id) && user.id !== selfId,
  );
  const filtering = needle.trim() !== "";
  const list = listState(state, () => void pager.retry());
  const handoverWaiting =
    chip === "handover" &&
    (orphans.status === "loading" || orphans.status === "idle") &&
    orphans.folders.length === 0;

  const replace = (user: AdminUser) => {
    everyone.pager.replace(user);
    byStatus.pager.replace(user);
  };
  const reloadPeople = () => {
    void everyone.pager.load();
    if (server !== "all") void byStatus.pager.load();
  };
  const reload = () => {
    reloadPeople();
    orphans.reload();
  };
  const onPanelAction = (kind: RowAction, user: AdminUser) => {
    // Every dialog an action opens hands focus back to that action (`backToPerson`).
    returnTo.current = {
      element:
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null,
      userId: user.id,
    };
    switch (kind) {
      case "view-folders":
        return setFolders({ person: user, mode: "view" });
      case "hand-over":
        return setFolders({ person: user, mode: "hand-over" });
      case "change-role":
        return setRoleChange({ user, granted: !user.administrator.atlas });
      case "suspend":
      case "reactivate":
        return setAction({ kind, user });
      case "sign-out":
        return setAction({ kind: "sign-out", user });
      case "revoke-invitation":
        return setAction({ kind: "cancel-invitation", user });
      case "copy-invitation":
        return void copyInvitationWithToast();
      case "resend-invitation":
        return void sendInvitationEmailWithToast(user.id);
    }
  };
  const sortBy = (key: UserSortKey) =>
    setSort((current) => ({
      key,
      direction:
        current.key === key && current.direction === "ascending"
          ? "descending"
          : "ascending",
    }));
  const select = (userId: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(userId);
      else next.delete(userId);
      return next;
    });
  const selectAll = (on: boolean) =>
    setSelected(
      on
        ? new Set(shown.filter((user) => user.id !== selfId).map((u) => u.id))
        : new Set(),
    );
  const toggleSelecting = () => {
    // Leaving Select clears the selection.
    setSelected(new Set());
    setSelecting((on) => !on);
  };
  const replaceMany = (users: readonly AdminUser[]) => {
    for (const user of users) replace(user);
  };
  const suspendBlocked = selectedPeople.some(
    (user) => user.status === "suspended",
  );

  return (
    <DialogSection
      data-settings-section="admin-users"
      title={USERS_LABELS.title}
      description={USERS_LABELS.description}
    >
      {paused ? (
        <Text variant="caption" tone="muted">
          {ADMIN_LABELS.paused}
        </Text>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={`${id}-filter`}
            type="search"
            aria-label={USERS_LABELS.filter}
            className="pl-8"
            autoComplete="off"
            value={needle}
            placeholder={USERS_LABELS.filterPlaceholder}
            onChange={(event) => setNeedle(event.target.value)}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          data-slot="admin-select-mode"
          aria-pressed={selecting}
          disabled={paused && !selecting}
          onClick={toggleSelecting}
        >
          {USERS_LABELS.select}
        </Button>
        <Button
          type="button"
          data-slot="admin-invite-open"
          disabled={paused}
          onClick={() => setInviting(true)}
        >
          <MailPlus aria-hidden="true" />
          {INVITE_LABELS.open}
        </Button>
      </div>
      {selecting ? (
        <div
          role="group"
          aria-label={USERS_LABELS.bulkBar}
          data-slot="admin-bulk-bar"
          className="flex min-h-7 flex-wrap items-center gap-2"
        >
          <Text role="status" variant="caption">
            {USERS_LABELS.selected(selectedPeople.length)}
          </Text>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={paused || selectedPeople.length === 0 || suspendBlocked}
            title={suspendBlocked ? USERS_LABELS.bulkSuspendBlocked : undefined}
            onClick={() => setBulk({ kind: "suspend", people: selectedPeople })}
          >
            {USERS_LABELS.bulkSuspend}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={paused || selectedPeople.length === 0}
            onClick={() =>
              setBulk({ kind: "sign-out", people: selectedPeople })
            }
          >
            {USERS_LABELS.bulkSignOut}
          </Button>
          {suspendBlocked ? (
            <Text variant="meta" tone="muted">
              {USERS_LABELS.bulkSuspendBlocked}
            </Text>
          ) : null}
        </div>
      ) : (
        <div
          role="group"
          aria-label={USERS_LABELS.chips}
          data-slot="admin-user-chips"
          className="flex flex-wrap gap-1.5"
        >
          {chips.map((option) => (
            <button
              key={option}
              type="button"
              data-chip={option}
              aria-pressed={chip === option}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm focus-ring",
                chip === option
                  ? "bg-foreground text-background"
                  : "bg-surface-muted hover:bg-muted",
              )}
              onClick={() => setChip(option)}
            >
              {USERS_LABELS.chipLabels[option]}
              <span
                data-slot="admin-chip-count"
                className={cn(
                  "tabular-nums",
                  chip === option ? "opacity-80" : "text-muted-foreground",
                )}
              >
                {chipCount(counts[option], more)}
              </span>
            </button>
          ))}
        </div>
      )}
      {personal &&
      emailInvitations.items &&
      (chip === "all" || chip === "not-signed-in") ? (
        <EmailInvitationsList
          items={emailInvitations.items}
          paused={paused}
          onChanged={emailInvitations.reload}
        />
      ) : null}
      {list ??
        (handoverWaiting ? (
          <Text tone="muted" role="status">
            {USERS_LABELS.loadingFolders}
          </Text>
        ) : (
          <>
            {/* The chips show the counts; this line tells a screen reader what the search left. */}
            <span className="sr-only" role="status">
              {USERS_LABELS.count(shown.length)}
            </span>
            {chip === "handover" && orphans.status === "error" ? (
              <div data-slot="admin-load-failure">
                <LoadFailure
                  neutral
                  message={orphans.error}
                  onRetry={orphans.reload}
                />
              </div>
            ) : null}
            <div className="@container" data-slot="admin-users-layout">
              <div className="grid gap-4 @2xl:grid-cols-[minmax(0,1fr)_18rem] @2xl:items-start">
                <div className="min-w-0">
                  {shown.length === 0 ? (
                    <PageEmptyState
                      title={
                        filtering
                          ? USERS_LABELS.noMatch
                          : USERS_LABELS.emptyFor[chip]
                      }
                    />
                  ) : (
                    <div
                      className="[&_td]:px-1.5 [&_th]:px-1.5"
                      data-slot="admin-users-table-box"
                    >
                      <UsersTable
                        users={shown}
                        selfId={selfId}
                        paused={paused}
                        sort={sort}
                        onSort={sortBy}
                        selecting={selecting}
                        selected={selected}
                        onSelect={select}
                        onSelectAll={selectAll}
                        currentId={current?.id ?? null}
                        onOpen={(user) => setCurrentId(user.id)}
                        panelId={panelId}
                      />
                    </div>
                  )}
                  {state.cursor ? (
                    <Text variant="caption" tone="muted">
                      {filtering || chip !== "all"
                        ? ADMIN_LABELS.partial
                        : ADMIN_LABELS.sortedPartial}
                    </Text>
                  ) : null}
                  <ListFooter state={state} pager={pager} />
                </div>
                {current ? (
                  <div className="order-first @2xl:order-none">
                    <UserPanel
                      id={panelId}
                      user={current}
                      self={current.id === selfId}
                      paused={paused}
                      answers={
                        <AdminAnswersSection
                          subjectId={current.id}
                          name={current.displayName}
                          paused={paused}
                        />
                      }
                      onAction={onPanelAction}
                      onClose={() => {
                        const closed = current.id;
                        setCurrentId(null);
                        // Focus goes back to the person's row once the panel is gone.
                        requestAnimationFrame(() =>
                          [
                            ...document.querySelectorAll<HTMLElement>(
                              "tr[data-user-id]",
                            ),
                          ]
                            .find((row) => row.dataset.userId === closed)
                            ?.querySelector<HTMLElement>("[data-user-open]")
                            ?.focus(),
                        );
                      }}
                      selfExtra={
                        <TestEmailButton
                          subjectId={current.id}
                          disabled={paused}
                        />
                      }
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </>
        ))}
      <InviteDialog
        open={inviting}
        onOpenChange={setInviting}
        onEmailInvited={emailInvitations.reload}
        onInvited={(users) => {
          const known = new Set(everyone.state.items.map((item) => item.id));
          if (users.every((user) => known.has(user.id))) replaceMany(users);
          else reloadPeople();
        }}
      />
      <PersonFoldersDialog
        person={folders?.person ?? null}
        mode={folders?.mode ?? "view"}
        selfId={selfId}
        sharesName={
          folders ? sharesName(folders.person, everyone.state.items) : false
        }
        onCloseAutoFocus={backToPerson}
        onOpenChange={(open) => {
          if (!open) setFolders(null);
        }}
        onChanged={reload}
      />
      <RoleChangeDialog
        change={roleChange}
        self={roleChange?.user.id === selfId}
        selfId={selfId}
        onOpenChange={(open) => {
          if (!open) setRoleChange(null);
        }}
        onDone={(user) => {
          replace(user);
          if (user.id === selfId) onSelfChanged?.();
        }}
      />
      <BulkSuspendDialog
        people={bulk?.kind === "suspend" ? bulk.people : null}
        onOpenChange={(open) => {
          if (!open) setBulk(null);
        }}
        onDone={(users) => {
          replaceMany(users);
          setSelected(new Set());
        }}
      />
      <BulkSignOutDialog
        people={bulk?.kind === "sign-out" ? bulk.people : null}
        onOpenChange={(open) => {
          if (!open) setBulk(null);
        }}
        onDone={() => {
          setSelected(new Set());
          reloadPeople();
        }}
      />
      <CancelInvitationDialog
        onCloseAutoFocus={backToPerson}
        user={action?.kind === "cancel-invitation" ? action.user : null}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
        onDone={replace}
      />
      <SuspendDialog
        onCloseAutoFocus={backToPerson}
        user={action?.kind === "suspend" ? action.user : null}
        selfId={selfId}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
        onDone={replace}
      />
      <ReactivateDialog
        onCloseAutoFocus={backToPerson}
        user={action?.kind === "reactivate" ? action.user : null}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
        onDone={replace}
      />
      <SignOutDialog
        onCloseAutoFocus={backToPerson}
        user={action?.kind === "sign-out" ? action.user : null}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
        onDone={replace}
      />
    </DialogSection>
  );
}

/**
 * Owner request 2026-10-12: the administrator emails themselves the invitation colleagues
 * receive, to see it in their own mail program. One request at a time. A bare icon in the
 * administrator's own details panel; its name is in the tooltip.
 */
function TestEmailButton({
  subjectId,
  disabled,
}: {
  subjectId: string;
  disabled: boolean;
}) {
  const [sending, setSending] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="shrink-0"
      title={USERS_LABELS.testEmail}
      aria-label={
        sending ? USERS_LABELS.testEmailSending : USERS_LABELS.testEmail
      }
      data-slot="admin-test-email"
      disabled={disabled || sending}
      onClick={() => {
        setSending(true);
        void sendInvitationEmailWithToast(subjectId, {
          sent: USERS_LABELS.testEmailSent,
          unavailable: USERS_LABELS.testEmailUnavailable,
        }).finally(() => setSending(false));
      }}
    >
      <Mail aria-hidden="true" />
    </Button>
  );
}

function SuspendDialog({
  user,
  selfId,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
}: {
  user: AdminUser | null;
  selfId: string | null;
  onOpenChange: (open: boolean) => void;
  onDone: (user: AdminUser) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const id = useId();
  const fresh = useFreshUser(user);
  const guard = useCommandGuard();
  const { finish } = guard;
  const [reason, setReason] = useState("");
  const [reasonProblem, setReasonProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setReason("");
    setReasonProblem(null);
    setError(null);
    finish();
  }, [user, finish]);

  const submit = async () => {
    if (!guard.mayClose() || !user || fresh.kind !== "ready") return;
    const problem = reasonError(reason);
    setReasonProblem(problem);
    setError(null);
    if (problem) return;
    if (fresh.tagged.value.status === "suspended")
      return setError(USERS_LABELS.alreadySuspended);
    guard.start();
    try {
      const { value } = await managedClient().suspendUser(
        user.id,
        reason.trim(),
        fresh.tagged.etag,
      );
      onDone(value);
      toast.success(USERS_LABELS.suspendedToast(value.displayName));
      guard.finish();
      onOpenChange(false);
    } catch (caught) {
      guard.finish();
      const message = adminErrorMessage(caught, suspendRefusal(user, selfId));
      if (guard.alive()) setError(message);
      else
        toast.error(USERS_LABELS.suspendFailed(user.displayName), {
          description: message,
        });
    }
  };

  const name = user?.displayName ?? "";
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => {
        if (open || guard.mayClose()) onOpenChange(open);
      }}
    >
      <DialogShell
        data-slot="admin-suspend"
        size="md"
        variant="destructive"
        onCloseAutoFocus={onCloseAutoFocus}
        title={USERS_LABELS.suspendTitle(name)}
        description={USERS_LABELS.suspendDescription}
        bodyClassName="flex flex-col gap-4"
        onEscapeKeyDown={(event) => {
          if (!guard.mayClose()) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (!guard.mayClose()) event.preventDefault();
        }}
        secondary={{ label: USERS_LABELS.cancel, disabled: guard.pending }}
        primary={{
          label: guard.pending
            ? USERS_LABELS.suspending
            : USERS_LABELS.confirmSuspend,
          busy: guard.pending || fresh.kind === "loading",
          onClick: () => void submit(),
        }}
      >
        <OneLineField
          id={`${id}-reason`}
          name="reason"
          label={USERS_LABELS.reason}
          hint={USERS_LABELS.reasonHint}
          value={reason}
          max={SUSPENSION_REASON_MAX}
          error={reasonProblem}
          onChange={(next) => {
            setReason(next);
            setReasonProblem(null);
          }}
        />
        <FreshState fresh={fresh} />
        {error ? (
          <Alert variant="destructive" data-slot="admin-command-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

/** While the dialog's fresh read is pending or failed, say so. */
function FreshState({ fresh }: { fresh: Fresh }) {
  if (fresh.kind === "loading")
    return (
      <Text variant="caption" tone="muted" role="status">
        {USERS_LABELS.reading}
      </Text>
    );
  if (fresh.kind === "error")
    return (
      <LoadFailure neutral message={fresh.message} onRetry={fresh.retry} />
    );
  return null;
}

function ReactivateDialog({
  user,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
}: {
  user: AdminUser | null;
  onOpenChange: (open: boolean) => void;
  onDone: (user: AdminUser) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const fresh = useFreshUser(user);
  const guard = useCommandGuard();
  const { finish } = guard;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    finish();
  }, [user, finish]);
  const name = user?.displayName ?? "";
  const onConfirm = () => {
    if (!user || fresh.kind !== "ready" || !guard.mayClose()) return;
    guard.start();
    setError(null);
    managedClient()
      .reactivateUser(user.id, fresh.tagged.etag)
      .then(
        ({ value }) => {
          guard.finish();
          onDone(value);
          toast.success(USERS_LABELS.reactivatedToast(value.displayName));
          onOpenChange(false);
        },
        (caught: unknown) => {
          guard.finish();
          const message = adminErrorMessage(caught, reactivateRefusal(user));
          if (guard.alive()) setError(message);
          else
            toast.error(USERS_LABELS.reactivateFailed(user.displayName), {
              description: message,
            });
        },
      );
  };
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => {
        if (open || guard.mayClose()) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant="form"
        // Like the alert dialog it was, a click outside does not close it.
        role="alertdialog"
        onInteractOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={onCloseAutoFocus}
        title={USERS_LABELS.reactivateTitle(name)}
        description={USERS_LABELS.reactivateDescription}
        secondary={{ label: USERS_LABELS.cancel }}
        primary={{
          label: USERS_LABELS.confirmReactivate,
          busy: guard.pending || fresh.kind === "loading",
          onClick: onConfirm,
        }}
      >
        {fresh.kind === "error" ? <FreshState fresh={fresh} /> : null}
        {error ? (
          <p
            role="alert"
            data-slot="admin-command-error"
            className="text-meta text-destructive"
          >
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

function SignOutDialog({
  user,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
}: {
  user: AdminUser | null;
  onOpenChange: (open: boolean) => void;
  onDone: (user: AdminUser) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const guard = useCommandGuard();
  const { finish } = guard;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    finish();
  }, [user, finish]);
  const name = user?.displayName ?? "";
  const onConfirm = () => {
    if (!user || !guard.mayClose()) return;
    guard.start();
    setError(null);
    void (async () => {
      try {
        const result = await managedClient().signOutUser(user.id);
        toast.success(USERS_LABELS.signedOutToast(user.displayName), {
          description: USERS_LABELS.signedOutDetail(
            result.revokedSessions,
            result.revokedApiKeys,
          ),
        });
        // The counts in the row are stale now: read the person again.
        const fresh = await managedClient()
          .getAdminUser(user.id)
          .catch(() => null);
        onDone(
          fresh?.value ?? { ...user, activeSessions: 0, activeApiKeys: 0 },
        );
        guard.finish();
        onOpenChange(false);
      } catch (caught) {
        guard.finish();
        const message = adminErrorMessage(caught, signOutRefusal(user));
        if (guard.alive()) setError(message);
        else
          toast.error(USERS_LABELS.signOutFailed(user.displayName), {
            description: message,
          });
      }
    })();
  };
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => {
        if (open || guard.mayClose()) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant="destructive"
        onCloseAutoFocus={onCloseAutoFocus}
        title={USERS_LABELS.signOutTitle(name)}
        description={USERS_LABELS.signOutDescription}
        secondary={{ label: USERS_LABELS.cancel }}
        primary={{
          label: USERS_LABELS.confirmSignOut,
          busy: guard.pending,
          onClick: onConfirm,
        }}
      >
        {error ? (
          <p
            role="alert"
            data-slot="admin-command-error"
            className="text-meta text-destructive"
          >
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

function CancelInvitationDialog({
  user,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
}: {
  user: AdminUser | null;
  onOpenChange: (open: boolean) => void;
  onDone: (user: AdminUser) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const fresh = useFreshUser(user);
  const guard = useCommandGuard();
  const { finish } = guard;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    finish();
  }, [user, finish]);
  const name = user?.displayName ?? "";
  const onConfirm = () => {
    if (!user || fresh.kind !== "ready" || !guard.mayClose()) return;
    guard.start();
    setError(null);
    managedClient()
      .cancelInvitation(user.id, fresh.tagged.etag)
      .then(
        ({ value }) => {
          guard.finish();
          onDone(value);
          toast.success(
            USERS_LABELS.invitationCancelledToast(value.displayName),
          );
          onOpenChange(false);
        },
        (caught: unknown) => {
          guard.finish();
          const message = adminErrorMessage(
            caught,
            cancelInvitationRefusal(user),
          );
          if (guard.alive()) setError(message);
          else
            toast.error(USERS_LABELS.cancelInvitationFailed(user.displayName), {
              description: message,
            });
        },
      );
  };
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => {
        if (open || guard.mayClose()) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant="destructive"
        onCloseAutoFocus={onCloseAutoFocus}
        title={USERS_LABELS.cancelInvitationTitle(name)}
        description={USERS_LABELS.cancelInvitationDescription}
        secondary={{ label: USERS_LABELS.keepInvitation }}
        primary={{
          label: USERS_LABELS.confirmCancelInvitation,
          busy: guard.pending || fresh.kind === "loading",
          onClick: onConfirm,
        }}
      >
        {fresh.kind === "error" ? <FreshState fresh={fresh} /> : null}
        {error ? (
          <p
            role="alert"
            data-slot="admin-command-error"
            className="text-meta text-destructive"
          >
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}
