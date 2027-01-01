/**
 * The person's details beside the Users list (DG-507, replacing the row's `…` menu): who they
 * are, their role (and whether the company group gives it), status, directory, sessions, API keys
 * and folders, and every action readable without a hover menu. Each action opens the dialog the
 * row menu opened before. The signed-in administrator's own panel offers only Change role and the
 * test invitation email (nobody suspends or force-signs-out themselves here).
 */
import { X } from "lucide-react";
import { Button, Text } from "@elabs-ai/components-ui";
import { formatWhen } from "../session";
import { PersonButton } from "../person-card";
import { isAdministrator, type AdminUser } from "./guards";
import { personStatus } from "./users-model";
import { TABLE_LABELS, type RowAction } from "./users-table";

export const PANEL_LABELS = {
  region: (name: string) => `Details for ${name}`,
  close: "Close details",
  role: "Role",
  throughGroup: "Through the company group",
  grantedInAtlas: "Granted in Atlas",
  status: "Status",
  suspendedSince: (when: string) => `Since ${when}`,
  invitedBy: (name: string, when: string) => `Invited by ${name} on ${when}`,
  directory: "Directory",
  sessions: "Sessions",
  sessionsOpen: (count: number) => (count === 0 ? "None" : `${count} open`),
  apiKeys: "API keys",
  folders: "Folders",
  actions: "Actions",
  viewFolders: "View folders",
  changeRole: "Change role…",
  directoryManaged: "Managed in the company directory",
  handOver: "Hand over folders…",
  signOut: "Sign out everywhere…",
  suspend: "Suspend…",
  reactivate: "Reactivate…",
  copyInvitation: "Copy invitation",
  resendInvitation: "Resend invitation",
  revokeInvitation: "Revoke invitation…",
} as const;

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

export function UserPanel({
  id,
  user,
  self,
  paused,
  onAction,
  onClose,
  selfExtra,
  answers,
}: {
  id?: string;
  user: AdminUser;
  self: boolean;
  paused: boolean;
  onAction: (action: RowAction, user: AdminUser) => void;
  onClose: () => void;
  /** What the signed-in administrator's own panel adds beside the name (the test email). */
  selfExtra?: React.ReactNode;
  /** DG-615: the person's Answers section (numbers only), drawn under the facts. */
  answers?: React.ReactNode;
}) {
  const status = personStatus(user);
  const managed = user.administrator.group;
  const action = (
    kind: RowAction,
    label: string,
    {
      danger = false,
      disabledReason,
    }: { danger?: boolean; disabledReason?: string } = {},
  ) => (
    <span key={kind} className="flex flex-col gap-0.5">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        data-user-action={kind}
        disabled={paused || disabledReason !== undefined}
        title={disabledReason}
        className={danger ? "text-destructive" : undefined}
        onClick={() => onAction(kind, user)}
      >
        {label}
      </Button>
      {disabledReason ? (
        <Text variant="meta" tone="muted">
          {disabledReason}
        </Text>
      ) : null}
    </span>
  );
  return (
    <section
      id={id}
      aria-label={PANEL_LABELS.region(user.displayName)}
      data-slot="admin-user-panel"
      data-user-id={user.id}
      className="flex min-w-0 flex-col gap-4 rounded-md bg-surface-muted p-4"
    >
      <div className="flex items-start gap-3">
        <PersonButton
          person={{
            subjectId: user.id,
            name: user.displayName,
            kind: status === "invited" ? "invited" : undefined,
          }}
          size="lg"
          place="other"
          // An account without a name is titled with its address.
          line={
            user.email && user.email !== user.displayName
              ? user.email
              : TABLE_LABELS.statuses[status]
          }
        />
        <div className="flex min-w-0 flex-1 flex-col">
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
            <span className="truncate text-meta text-muted-foreground">
              {user.email}
            </span>
          ) : null}
        </div>
        {self ? selfExtra : null}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={PANEL_LABELS.close}
          title={PANEL_LABELS.close}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <Row term={PANEL_LABELS.role}>
          {isAdministrator(user)
            ? TABLE_LABELS.roles.administrator
            : TABLE_LABELS.roles.employee}
          {managed ? (
            <span className="block text-meta text-muted-foreground">
              {PANEL_LABELS.throughGroup}
            </span>
          ) : user.administrator.atlas ? (
            <span className="block text-meta text-muted-foreground">
              {PANEL_LABELS.grantedInAtlas}
            </span>
          ) : null}
        </Row>
        <Row term={PANEL_LABELS.status}>
          <span data-slot="admin-user-status" data-status={status}>
            {TABLE_LABELS.statuses[status]}
          </span>
          {user.suspendedAt ? (
            <span className="block text-meta text-muted-foreground">
              {PANEL_LABELS.suspendedSince(formatWhen(user.suspendedAt))}
            </span>
          ) : null}
          {status === "invited" && user.invitation ? (
            <span className="block text-meta text-muted-foreground">
              {PANEL_LABELS.invitedBy(
                user.invitation.invitedBy.displayName,
                formatWhen(user.invitation.invitedAt),
              )}
            </span>
          ) : null}
        </Row>
        <Row term={PANEL_LABELS.directory}>
          {TABLE_LABELS.directories[user.eligibility]}
        </Row>
        <Row term={PANEL_LABELS.sessions}>
          <span
            data-count={user.activeSessions}
            data-slot="admin-user-sessions"
          >
            {PANEL_LABELS.sessionsOpen(user.activeSessions)}
          </span>
        </Row>
        <Row term={PANEL_LABELS.apiKeys}>
          <span
            data-count={user.activeApiKeys}
            data-slot="admin-user-keys"
            className="tabular-nums"
          >
            {user.activeApiKeys}
          </span>
        </Row>
        {self ? null : (
          <Row term={PANEL_LABELS.folders}>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-user-action="view-folders"
              disabled={paused}
              onClick={() => onAction("view-folders", user)}
            >
              {PANEL_LABELS.viewFolders}
            </Button>
          </Row>
        )}
      </dl>
      {answers}
      <div
        role="group"
        aria-label={PANEL_LABELS.actions}
        className="flex flex-wrap items-start gap-2"
      >
        {action("change-role", PANEL_LABELS.changeRole, {
          disabledReason: managed ? PANEL_LABELS.directoryManaged : undefined,
        })}
        {self ? null : (
          <>
            {status === "suspended"
              ? action("hand-over", PANEL_LABELS.handOver)
              : null}
            {action("sign-out", PANEL_LABELS.signOut)}
            {status === "suspended"
              ? action("reactivate", PANEL_LABELS.reactivate)
              : action("suspend", PANEL_LABELS.suspend, { danger: true })}
            {status === "invited" ? (
              <>
                {action("copy-invitation", PANEL_LABELS.copyInvitation)}
                {action("resend-invitation", PANEL_LABELS.resendInvitation)}
                {action("revoke-invitation", PANEL_LABELS.revokeInvitation, {
                  danger: true,
                })}
              </>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
