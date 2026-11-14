/**
 * The Users table (DG-198): Name, Role, Status, Directory, Last sign-in, Sessions and Keys, a
 * header that sorts, a status pill with its text, a checkbox column for bulk actions and a
 * `…` menu per row. Drawing only: the tab owns the data and the dialogs.
 */
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FolderOpen,
  LogOut,
  Mail,
  MoreHorizontal,
  MailX,
  ShieldCheck,
  UserCheck,
  UserX,
} from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from "@elabs-ai/components-ui";
import { formatWhen } from "../session";
import { ADMIN_LABELS, AdministratorBadges, PersonName } from "./common";
import { isAdministrator, type AdminUser, type Eligibility } from "./guards";
import {
  personStatus,
  type PersonStatus,
  type UserSort,
  type UserSortKey,
} from "./users-model";

/** The gap between a row's Actions button and its menu: the menu opens under the button. */
export const ROW_MENU_SIDE_OFFSET = 2;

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
  name: "Name",
  role: "Role",
  status: "Status",
  directory: "Directory",
  lastSignIn: "Last sign-in",
  sessions: "Sessions",
  keys: "Keys",
  actionsColumn: "Actions",
  selectAll: "Select everyone shown",
  selectPerson: (name: string) => `Select ${name}`,
  never: "Never",
  roles: { employee: "Employee", administrator: "Administrator" },
  statuses: {
    active: "Active",
    invited: "Invited",
    suspended: "Suspended",
  } satisfies Record<PersonStatus, string>,
  directories: {
    eligible: "Eligible",
    ineligible: "Not eligible",
    unknown: "Unchecked",
  } satisfies Record<Eligibility, string>,
  actions: (name: string) => `Actions for ${name}`,
  viewFolders: "View folders owned…",
  changeRole: "Change role…",
  suspend: "Suspend…",
  reactivate: "Reactivate…",
  signOut: "Sign out and revoke keys…",
  handOver: "Hand over folders…",
  copyInvitation: "Copy invitation",
  resendInvitation: "Resend invitation",
  revokeInvitation: "Revoke invitation…",
  directoryManaged: "Managed in the company directory",
  selfRole: "Your role",
  invitedBy: (name: string, when: string) => `Invited by ${name} on ${when}`,
} as const;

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

const STATUS_VARIANT = {
  active: "success",
  invited: "info",
  suspended: "destructive",
} as const;

export function StatusPill({ user }: { user: AdminUser }) {
  const status = personStatus(user);
  return (
    <Badge
      variant={STATUS_VARIANT[status]}
      appearance="tint"
      data-slot="admin-user-status"
      data-status={status}
    >
      {status === "suspended" ? (
        <UserX aria-hidden="true" className="size-3 text-destructive" />
      ) : null}
      {TABLE_LABELS.statuses[status]}
    </Badge>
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
  selected,
  onSelect,
  onSelectAll,
  onAction,
  renderSelf,
}: {
  users: readonly AdminUser[];
  selfId: string | null;
  paused: boolean;
  sort: UserSort;
  onSort: (key: UserSortKey) => void;
  selected: ReadonlySet<string>;
  onSelect: (id: string, selected: boolean) => void;
  onSelectAll: (selected: boolean) => void;
  onAction: (action: RowAction, user: AdminUser) => void;
  /** What the signed-in administrator's own row shows instead of the menu. */
  renderSelf: (user: AdminUser) => React.ReactNode;
}) {
  const selectable = users.filter((user) => user.id !== selfId);
  const all =
    selectable.length > 0 && selectable.every((user) => selected.has(user.id));
  const some = selectable.some((user) => selected.has(user.id));
  return (
    <Table aria-label={TABLE_LABELS.table} data-slot="admin-users-table">
      <TableHeader>
        <TableRow>
          <TableHead className="w-0">
            <Checkbox
              aria-label={TABLE_LABELS.selectAll}
              checked={all ? true : some ? "indeterminate" : false}
              disabled={selectable.length === 0 || paused}
              onCheckedChange={(next) => onSelectAll(next === true)}
            />
          </TableHead>
          <SortHead
            label={TABLE_LABELS.name}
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
            label={TABLE_LABELS.status}
            sortKey="status"
            sort={sort}
            onSort={onSort}
          />
          <SortHead
            label={TABLE_LABELS.directory}
            sortKey="directory"
            sort={sort}
            onSort={onSort}
            className="@max-[44rem]:hidden"
          />
          <SortHead
            label={TABLE_LABELS.lastSignIn}
            sortKey="lastSignIn"
            sort={sort}
            onSort={onSort}
            className="@max-2xl:hidden"
          />
          <SortHead
            label={TABLE_LABELS.sessions}
            sortKey="sessions"
            sort={sort}
            onSort={onSort}
            className="text-right @max-[44rem]:hidden"
          />
          <SortHead
            label={TABLE_LABELS.keys}
            sortKey="keys"
            sort={sort}
            onSort={onSort}
            className="text-right @max-[44rem]:hidden"
          />
          <TableHead className="w-0">
            <span className="sr-only">{TABLE_LABELS.actionsColumn}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {users.map((user) => (
          <UserTableRow
            key={user.id}
            user={user}
            self={user.id === selfId}
            paused={paused}
            selected={selected.has(user.id)}
            onSelect={(next) => onSelect(user.id, next)}
            onAction={onAction}
            renderSelf={renderSelf}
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
  selected,
  onSelect,
  onAction,
  renderSelf,
}: {
  user: AdminUser;
  self: boolean;
  paused: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onAction: (action: RowAction, user: AdminUser) => void;
  renderSelf: (user: AdminUser) => React.ReactNode;
}) {
  const status = personStatus(user);
  const suspended = status === "suspended";
  return (
    <TableRow
      data-slot="admin-user"
      data-user-id={user.id}
      data-status={status}
      data-state={selected ? "selected" : undefined}
      className={cn(suspended && "bg-destructive/5")}
    >
      <TableCell>
        {self ? null : (
          <Checkbox
            aria-label={TABLE_LABELS.selectPerson(user.displayName)}
            checked={selected}
            disabled={paused}
            onCheckedChange={(next) => onSelect(next === true)}
          />
        )}
      </TableCell>
      <TableCell data-column="name" className="max-w-40 @max-md:max-w-12">
        <PersonName user={user} self={self} />
      </TableCell>
      <TableCell data-column="role">
        <span className="flex flex-wrap items-center gap-1">
          <span>
            {isAdministrator(user)
              ? TABLE_LABELS.roles.administrator
              : TABLE_LABELS.roles.employee}
          </span>
          <span className="contents @max-md:hidden">
            <AdministratorBadges user={user} />
          </span>
        </span>
      </TableCell>
      <TableCell data-column="status">
        <div className="flex flex-col items-start gap-0.5">
          <StatusPill user={user} />
          {user.suspendedAt ? (
            <span className="text-meta text-muted-foreground @max-md:hidden">
              {ADMIN_LABELS.suspendedOn(formatWhen(user.suspendedAt))}
            </span>
          ) : null}
          {user.invitation ? (
            <span className="text-meta text-muted-foreground @max-md:hidden">
              {TABLE_LABELS.invitedBy(
                user.invitation.invitedBy.displayName,
                formatWhen(user.invitation.invitedAt),
              )}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell data-column="directory" className="@max-[44rem]:hidden">
        {TABLE_LABELS.directories[user.eligibility]}
      </TableCell>
      <TableCell
        data-column="last-sign-in"
        className="whitespace-nowrap @max-2xl:hidden"
      >
        {user.lastSignInAt ? (
          <span title={formatWhen(user.lastSignInAt)}>
            {formatDay(user.lastSignInAt)}
          </span>
        ) : (
          TABLE_LABELS.never
        )}
      </TableCell>
      <TableCell
        data-column="sessions"
        data-count={user.activeSessions}
        className="text-right tabular-nums @max-[44rem]:hidden"
      >
        {user.activeSessions}
      </TableCell>
      <TableCell
        data-column="keys"
        data-count={user.activeApiKeys}
        className="text-right tabular-nums @max-[44rem]:hidden"
      >
        {user.activeApiKeys}
      </TableCell>
      <TableCell className="text-right">
        {/* Nobody suspends or force-signs-out themselves here: Access has their own sign-out. */}
        {self ? (
          <span className="flex items-center justify-end gap-1 @max-md:flex-col @max-md:items-end">
            {renderSelf(user)}
            <RowMenu
              user={user}
              status={status}
              paused={paused}
              onAction={onAction}
              selfRow
            />
          </span>
        ) : (
          <RowMenu
            user={user}
            status={status}
            paused={paused}
            onAction={onAction}
          />
        )}
      </TableCell>
    </TableRow>
  );
}

function RowMenu({
  user,
  status,
  paused,
  onAction,
  selfRow = false,
}: {
  user: AdminUser;
  status: PersonStatus;
  paused: boolean;
  onAction: (action: RowAction, user: AdminUser) => void;
  /** Your own row: only Change role (you suspend nobody, yourself included). */
  selfRow?: boolean;
}) {
  const managed = user.administrator.group;
  const item = (
    action: RowAction,
    label: string,
    icon: React.ReactNode,
    disabledReason?: string,
  ) => (
    <DropdownMenuItem
      key={action}
      disabled={disabledReason !== undefined}
      title={disabledReason}
      onSelect={() => onAction(action, user)}
    >
      {icon}
      <span className="flex flex-col">
        {label}
        {disabledReason ? (
          <span className="text-meta text-muted-foreground">
            {disabledReason}
          </span>
        ) : null}
      </span>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          disabled={paused}
          aria-label={
            selfRow
              ? TABLE_LABELS.selfRole
              : TABLE_LABELS.actions(user.displayName)
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={ROW_MENU_SIDE_OFFSET}>
        {selfRow
          ? null
          : item(
              "view-folders",
              TABLE_LABELS.viewFolders,
              <FolderOpen aria-hidden="true" />,
            )}
        {item(
          "change-role",
          TABLE_LABELS.changeRole,
          <ShieldCheck aria-hidden="true" />,
          managed ? TABLE_LABELS.directoryManaged : undefined,
        )}
        {selfRow ? null : (
          <>
            {suspended(status)
              ? item(
                  "reactivate",
                  TABLE_LABELS.reactivate,
                  <UserCheck aria-hidden="true" />,
                )
              : item(
                  "suspend",
                  TABLE_LABELS.suspend,
                  <UserX aria-hidden="true" />,
                )}
            {item(
              "sign-out",
              TABLE_LABELS.signOut,
              <LogOut aria-hidden="true" />,
            )}
            {suspended(status)
              ? item(
                  "hand-over",
                  TABLE_LABELS.handOver,
                  <FolderOpen aria-hidden="true" />,
                )
              : null}
            {status === "invited" ? (
              <>
                {item(
                  "copy-invitation",
                  TABLE_LABELS.copyInvitation,
                  <Copy aria-hidden="true" />,
                )}
                {item(
                  "resend-invitation",
                  TABLE_LABELS.resendInvitation,
                  <Mail aria-hidden="true" />,
                )}
                {item(
                  "revoke-invitation",
                  TABLE_LABELS.revokeInvitation,
                  <MailX aria-hidden="true" />,
                )}
              </>
            ) : null}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function suspended(status: PersonStatus) {
  return status === "suspended";
}
