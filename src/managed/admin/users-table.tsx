/**
 * The Users list (DG-198, redesigned in DG-507): three columns that always fit — Person (avatar,
 * name, the email where known), Role, and Last sign-in with a status dot — and a header that
 * sorts. Choosing a row opens the person's details beside the list; the checkbox column shows
 * only in Select mode. Drawing only: the tab owns the data, the panel and the dialogs.
 */
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  Checkbox,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from "@elabs-ai/components-ui";
import { formatWhen } from "../session";
import { PersonFace } from "../person-face";
import { isAdministrator, type AdminUser, type Eligibility } from "./guards";
import {
  personStatus,
  type PersonStatus,
  type UserSort,
  type UserSortKey,
} from "./users-model";

/** "Oct 3", with the year only when it is not this year; the full time is the cell's title. */
export function formatDay(iso: string, now: Date = new Date()): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  return when.toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    ...(when.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

export const TABLE_LABELS = {
  table: "People",
  person: "Person",
  role: "Role",
  lastSignIn: "Last sign-in",
  selectAll: "Select everyone shown",
  selectPerson: (name: string) => `Select ${name}`,
  you: "(you)",
  never: "Never",
  suspended: "Suspended",
  suspendedOn: (day: string) => `Suspended ${day}`,
  roles: { employee: "Employee", administrator: "Administrator" },
  statuses: {
    active: "Active",
    invited: "Invited",
    suspended: "Suspended",
  } satisfies Record<PersonStatus, string>,
  directories: {
    eligible: "Allowed to sign in",
    ineligible: "Not allowed to sign in",
    unknown: "Not checked yet",
  } satisfies Record<Eligibility, string>,
} as const;

/** What a person's details panel can start (each opens the dialog the row menu opened before). */
export type RowAction =
  | "view-folders"
  | "change-role"
  | "suspend"
  | "reactivate"
  | "sign-out"
  | "hand-over"
  | "copy-invitation"
  | "resend-invitation"
  | "revoke-invitation";

/** The dot before the Last sign-in cell: signed in, waiting for a first sign-in, or suspended. */
export type SignInDot = "ok" | "wait" | "off";

export function signInDot(
  user: Pick<AdminUser, "status" | "lastSignInAt">,
): SignInDot {
  if (user.status === "suspended") return "off";
  return user.lastSignInAt ? "ok" : "wait";
}

const DOT_CLASS: Record<SignInDot, string> = {
  ok: "bg-success",
  wait: "bg-muted-foreground/40",
  off: "bg-destructive",
};

/** The Last sign-in cell: a dot, then the day, "Never", or "Suspended Oct 1". */
export function LastSignIn({
  user,
}: {
  user: Pick<AdminUser, "status" | "lastSignInAt" | "suspendedAt">;
}) {
  const dot = signInDot(user);
  const text =
    dot === "off"
      ? user.suspendedAt
        ? TABLE_LABELS.suspendedOn(formatDay(user.suspendedAt))
        : TABLE_LABELS.suspended
      : user.lastSignInAt
        ? formatDay(user.lastSignInAt)
        : TABLE_LABELS.never;
  const when = dot === "off" ? user.suspendedAt : user.lastSignInAt;
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap"
      title={when ? formatWhen(when) : undefined}
    >
      <span
        aria-hidden="true"
        data-slot="admin-user-dot"
        data-dot={dot}
        className={cn("size-1.5 shrink-0 rounded-full", DOT_CLASS[dot])}
      />
      {text}
    </span>
  );
}

function ariaSort(sort: UserSort, key: UserSortKey) {
  return sort.key === key ? sort.direction : "none";
}

function SortHead({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: UserSortKey;
  sort: UserSort;
  onSort: (key: UserSortKey) => void;
  className?: string;
}) {
  const sorted = sort.key === sortKey;
  const Arrow = sort.direction === "ascending" ? ArrowUp : ArrowDown;
  return (
    <TableHead aria-sort={ariaSort(sort, sortKey)} className={className}>
      <button
        type="button"
        data-users-sort={sortKey}
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-sm font-medium hover:text-foreground focus-ring"
        onClick={() => onSort(sortKey)}
      >
        {label}
        {sorted ? (
          <Arrow aria-hidden="true" className="size-3.5 shrink-0" />
        ) : null}
      </button>
    </TableHead>
  );
}

export function UsersTable({
  users,
  selfId,
  paused,
  sort,
  onSort,
  selecting,
  selected,
  onSelect,
  onSelectAll,
  currentId,
  onOpen,
  panelId,
}: {
  users: readonly AdminUser[];
  selfId: string | null;
  paused: boolean;
  sort: UserSort;
  onSort: (key: UserSortKey) => void;
  /** Select mode: the checkbox column shows. */
  selecting: boolean;
  selected: ReadonlySet<string>;
  onSelect: (id: string, selected: boolean) => void;
  onSelectAll: (selected: boolean) => void;
  /** The person whose details are open beside the list. */
  currentId: string | null;
  onOpen: (user: AdminUser) => void;
  /** The details panel's id, for the row buttons' `aria-controls`. */
  panelId?: string;
}) {
  const selectable = users.filter((user) => user.id !== selfId);
  const all =
    selectable.length > 0 && selectable.every((user) => selected.has(user.id));
  const some = selectable.some((user) => selected.has(user.id));
  return (
    <Table aria-label={TABLE_LABELS.table} data-slot="admin-users-table">
      <TableHeader>
        <TableRow>
          {selecting ? (
            <TableHead className="w-0">
              <Checkbox
                aria-label={TABLE_LABELS.selectAll}
                checked={all ? true : some ? "indeterminate" : false}
                disabled={selectable.length === 0 || paused}
                onCheckedChange={(next) => onSelectAll(next === true)}
              />
            </TableHead>
          ) : null}
          <SortHead
            label={TABLE_LABELS.person}
            sortKey="name"
            sort={sort}
            onSort={onSort}
          />
          <SortHead
            label={TABLE_LABELS.role}
            sortKey="role"
            sort={sort}
            onSort={onSort}
          />
          <SortHead
            label={TABLE_LABELS.lastSignIn}
            sortKey="lastSignIn"
            sort={sort}
            onSort={onSort}
          />
        </TableRow>
      </TableHeader>
      <TableBody>
        {users.map((user) => (
          <UserTableRow
            key={user.id}
            user={user}
            self={user.id === selfId}
            paused={paused}
            selecting={selecting}
            selected={selected.has(user.id)}
            onSelect={(next) => onSelect(user.id, next)}
            current={user.id === currentId}
            onOpen={() => onOpen(user)}
            panelId={panelId}
          />
        ))}
      </TableBody>
    </Table>
  );
}

export function UserTableRow({
  user,
  self,
  paused,
  selecting,
  selected,
  onSelect,
  current,
  onOpen,
  panelId,
}: {
  user: AdminUser;
  self: boolean;
  paused: boolean;
  selecting: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  current: boolean;
  onOpen: () => void;
  panelId?: string;
}) {
  const status = personStatus(user);
  return (
    <TableRow
      data-slot="admin-user"
      data-user-id={user.id}
      data-status={status}
      data-state={selected ? "selected" : undefined}
      data-current={current ? "true" : undefined}
      // A click anywhere on the row opens the details; the Person button is its keyboard way.
      onClick={(event) => {
        if ((event.target as Element).closest("button, [role=checkbox]"))
          return;
        onOpen();
      }}
      className={cn("cursor-pointer", current && "bg-surface-muted")}
    >
      {selecting ? (
        <TableCell className="w-0">
          {self ? null : (
            <Checkbox
              aria-label={TABLE_LABELS.selectPerson(user.displayName)}
              checked={selected}
              disabled={paused}
              onCheckedChange={(next) => onSelect(next === true)}
            />
          )}
        </TableCell>
      ) : null}
      <TableCell data-column="person" className="max-w-0 w-full">
        <button
          type="button"
          data-user-open=""
          aria-expanded={current}
          aria-controls={current ? panelId : undefined}
          className="flex w-full min-w-0 items-center gap-2 rounded-sm text-left focus-ring"
          onClick={onOpen}
        >
          <PersonFace
            subjectId={user.id}
            name={user.displayName}
            kind={status === "invited" ? "invited" : "person"}
          />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium" title={user.displayName}>
              {user.displayName}
              {self ? (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  {TABLE_LABELS.you}
                </span>
              ) : null}
            </span>
            {user.email ? (
              <span
                data-slot="admin-user-email"
                className="truncate text-meta text-muted-foreground"
              >
                {user.email}
              </span>
            ) : null}
          </span>
        </button>
      </TableCell>
      <TableCell data-column="role" className="whitespace-nowrap">
        {isAdministrator(user)
          ? TABLE_LABELS.roles.administrator
          : TABLE_LABELS.roles.employee}
      </TableCell>
      <TableCell data-column="last-sign-in">
        <LastSignIn user={user} />
      </TableCell>
    </TableRow>
  );
}
