/**
 * Company roles (DG-73, owner decisions of 2026-10-04), now part of the Users table (DG-198): the
 * Role column shows the role and why, and the Change role row action confirms a grant or removal.
 * Company-wide roles are Employee and Administrator only; folder permissions stay per folder.
 * Administrators are the members of the company administrator group (read-only here) plus
 * colleagues granted the role in Atlas. The server refuses removing the last administrator when
 * no group is configured, and granting to anyone not active and eligible; every change is
 * audited.
 *
 * Only a role in effect makes someone a current administrator (wave-2 review): a suspended
 * person, or one the directory last reported not eligible, keeps the grant or the group
 * membership but cannot use it, exactly as the server counts administrators
 * (`countAtlasAdministrators`).
 */
import { organizationName } from "../../pack/wording";
import { useEffect, useState } from "react";
import { Dialog, toast } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { managedClient } from "../store";
import {
  ADMIN_LABELS,
  adminErrorMessage,
  byDisplayName,
  useCommandGuard,
  type RefusalSentences,
} from "./common";
import { isAdministrator, type AdminUser } from "./guards";
import { useFreshUser } from "./fresh-user";

export const ROLES_LABELS = {
  rolesTitle: "Company roles",
  rolesDescription:
    "Atlas has two company-wide roles. Access to folders and diagrams is granted per folder, never by role.",
  employee: "Employee",
  employeeHint: `Every signed-in ${organizationName} colleague. Sees their Personal area and the folders shared with them.`,
  administrator: "Administrator",
  administratorHint:
    "Manages people, roles and folder handover. The role itself opens no folder or diagram.",
  adminsTitle: "Administrators",
  adminsDescription:
    "Members of the company administrator group, and colleagues granted the role here. Group membership is managed in the company directory.",
  list: "Administrators",
  none: "No administrators among the people loaded so far.",
  inactiveTitle: "Roles not in effect",
  inactiveDescription:
    "These people hold the administrator role but cannot use it while they are suspended in Atlas or not eligible in the company directory. It applies again once they are reactivated or eligible.",
  inactiveList: "Administrator roles not in effect",
  inactive: {
    suspended: "Suspended, role inactive",
    ineligible: "Not eligible in the directory, role inactive",
  },
  remove: "Remove role…",
  removeLabel: (name: string) => `Remove the administrator role from ${name}`,
  groupOnly: "Managed in the company directory",
  grantTitle: "Grant the administrator role",
  grantDescription:
    "Choose an active colleague whose directory status is eligible. Every change is recorded in the audit log.",
  person: "Colleague",
  personPlaceholder: "Choose a colleague…",
  personSearch: "Search loaded people…",
  personEmpty: "Nobody loaded so far matches.",
  noCandidates:
    "No colleague loaded so far can be granted the role. Only people who have signed in to Atlas at least once, or who were invited, can be chosen.",
  grant: "Grant role…",
  grantConfirmTitle: (name: string) => `Make ${name} an administrator?`,
  grantConfirmDescription:
    "They can manage people, roles and folder handover. The role opens no folder or diagram for them.",
  confirmGrant: "Make administrator",
  grantedToast: (name: string) => `${name} is now an administrator`,
  removeConfirmTitle: (name: string) =>
    `Remove the administrator role from ${name}?`,
  removeConfirmDescription:
    "They can no longer manage people, roles or folder handover. Membership of the company administrator group is not changed here.",
  removeSelfDescription:
    "You will lose access to Administration. Membership of the company administrator group is not changed here.",
  confirmRemove: "Remove role",
  removedToast: (name: string) =>
    `${name} no longer has the administrator role from Atlas`,
  lastAdministrator:
    "Atlas needs at least one administrator. Grant the role to someone else before removing it here.",
  grantRefused:
    "Only active colleagues whose directory status is eligible can become administrators.",
  selfGrant: "You cannot grant the administrator role to yourself.",
  groupRole:
    "This role comes from the company administrator group. Change the group membership in the company directory.",
  grantFailed: (name: string) => `${name} was not made an administrator`,
  removeFailed: (name: string) =>
    `The administrator role was not removed from ${name}`,
  cancel: "Cancel",
} as const;

export type Change = { granted: boolean; user: AdminUser };

/** Why someone's administrator role is not in effect, or `null` when it is. */
export function inactiveRole(
  user: Pick<AdminUser, "administrator" | "status" | "eligibility">,
): keyof typeof ROLES_LABELS.inactive | null {
  if (!isAdministrator(user)) return null;
  if (user.status === "suspended") return "suspended";
  if (user.eligibility === "ineligible") return "ineligible";
  return null;
}

/** The current administrators among the people loaded so far (role in effect), by name. */
export function administrators(users: readonly AdminUser[]): AdminUser[] {
  return byDisplayName(
    users.filter((user) => isAdministrator(user) && !inactiveRole(user)),
  );
}

/** People who hold the role but cannot use it now (suspended or not eligible), by name. */
export function inactiveAdministrators(
  users: readonly AdminUser[],
): AdminUser[] {
  return byDisplayName(users.filter((user) => inactiveRole(user) !== null));
}

/**
 * Who may be granted the role: active, last known eligible, and not an administrator already
 * (the server refuses the others with 409 as well), by name.
 */
export function grantCandidates(users: readonly AdminUser[]): AdminUser[] {
  return byDisplayName(
    users.filter(
      (user) =>
        user.status === "active" &&
        user.eligibility === "eligible" &&
        !isAdministrator(user),
    ),
  );
}

/** The sentences for a refused role change of `user` (the signed-in administrator is `selfId`). */
export function roleRefusal(
  user: Pick<AdminUser, "id" | "displayName" | "administrator">,
  granted: boolean,
  selfId: string | null,
): RefusalSentences {
  return {
    conflict: granted
      ? user.id === selfId
        ? ROLES_LABELS.selfGrant
        : ROLES_LABELS.grantRefused
      : user.administrator.atlas
        ? ROLES_LABELS.lastAdministrator
        : ROLES_LABELS.groupRole,
    stale: ADMIN_LABELS.personChanged(user.displayName),
  };
}

export function RoleChangeDialog({
  change,
  self,
  selfId,
  onOpenChange,
  onDone,
}: {
  change: Change | null;
  self: boolean;
  selfId: string | null;
  onOpenChange: (open: boolean) => void;
  onDone: (user: AdminUser, granted: boolean) => void;
}) {
  const fresh = useFreshUser(change?.user ?? null);
  const guard = useCommandGuard();
  const { finish } = guard;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    finish();
  }, [change, finish]);
  const name = change?.user.displayName ?? "";
  const granted = change?.granted ?? false;
  const onConfirm = () => {
    if (!change || fresh.kind !== "ready" || !guard.mayClose()) return;
    const { user } = change;
    guard.start();
    setError(null);
    managedClient()
      .setAdministrator(user.id, granted, fresh.tagged.etag)
      .then(
        ({ value }) => {
          guard.finish();
          onDone(value, granted);
          toast.success(
            granted
              ? ROLES_LABELS.grantedToast(value.displayName)
              : ROLES_LABELS.removedToast(value.displayName),
          );
          onOpenChange(false);
        },
        (caught: unknown) => {
          guard.finish();
          const message = adminErrorMessage(
            caught,
            roleRefusal(fresh.tagged.value, granted, selfId),
          );
          if (guard.alive()) setError(message);
          else
            toast.error(
              granted
                ? ROLES_LABELS.grantFailed(user.displayName)
                : ROLES_LABELS.removeFailed(user.displayName),
              { description: message },
            );
        },
      );
  };
  return (
    <Dialog
      open={change !== null}
      onOpenChange={(open) => {
        if (open || guard.mayClose()) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant={granted ? "form" : "destructive"}
        // A grant, like a removal, stays an alert dialog: a click outside does not close it.
        role="alertdialog"
        onInteractOutside={(event) => event.preventDefault()}
        title={
          granted
            ? ROLES_LABELS.grantConfirmTitle(name)
            : ROLES_LABELS.removeConfirmTitle(name)
        }
        description={
          granted
            ? ROLES_LABELS.grantConfirmDescription
            : self
              ? ROLES_LABELS.removeSelfDescription
              : ROLES_LABELS.removeConfirmDescription
        }
        secondary={{ label: ROLES_LABELS.cancel }}
        primary={{
          label: granted
            ? ROLES_LABELS.confirmGrant
            : ROLES_LABELS.confirmRemove,
          busy: guard.pending || fresh.kind === "loading",
          onClick: onConfirm,
        }}
      >
        {fresh.kind === "error" ? (
          <p role="alert" className="text-meta text-destructive">
            {fresh.message}
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            data-slot="admin-role-error"
            className="text-meta text-destructive"
          >
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}
