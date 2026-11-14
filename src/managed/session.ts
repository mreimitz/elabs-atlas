import { isAdministratorSession } from "../settings/settings-tabs";
import { useGateSession } from "../shell/sign-in-screen";
import type { ManagedFolder } from "./guards";
import { coOwnsPublicFolder, inOpenAreaTree } from "./library-collections";
import type {
  ManagedCapabilityName,
  ManagedSession,
} from "../workspace/client";

/** The gate's session when it is a managed (version 2) one; `null` in local mode. */
export function useManagedSession(): ManagedSession | null {
  const session = useGateSession();
  return session && session.version === 2 ? session : null;
}

/**
 * Whether the session lists an action as allowed. An absent action is not granted. This only
 * decides what the UI offers; the server evaluates every request again.
 */
export function can(
  session: ManagedSession | null,
  action: ManagedCapabilityName,
): boolean {
  return session?.capabilities[action]?.allowed === true;
}

/**
 * Whether to offer an action whose authority is per resource. The server lists write actions
 * in the session only to refuse them (read-only directory-outage grace); outside grace it
 * omits them, because "write authority is per resource and never asserted session-wide"
 * (server/managed/read-services.mjs). So: offered unless the session explicitly refuses it.
 * The server still decides every request.
 */
export function offered(
  session: ManagedSession | null,
  action: ManagedCapabilityName,
): boolean {
  if (!session) return false;
  return session.capabilities[action]?.allowed !== false;
}

/** The signed-in person is a listed owner of the folder (may manage its sharing). */
export function ownsFolder(
  session: ManagedSession | null,
  folder: { ownerIds: readonly string[] },
): boolean {
  return Boolean(session && folder.ownerIds.includes(session.subject.id));
}

/**
 * The signed-in person manages the folder: may edit it, its subfolders and its people. Outside
 * Public that is a listed owner. Inside Public it is an administrator, or a co-owner of an
 * ordinary folder at or above it (DG-134); the owner recorded on a fixed folder counts for
 * nothing there.
 */
export function managesFolder(
  session: ManagedSession | null,
  folder: Pick<ManagedFolder, "id" | "ownerIds">,
  folders: readonly Pick<
    ManagedFolder,
    "id" | "parentId" | "slot" | "ownerIds"
  >[],
): boolean {
  if (!session) return false;
  if (!inOpenAreaTree(folder.id, folders)) return ownsFolder(session, folder);
  return (
    isAdministratorSession(session) ||
    coOwnsPublicFolder(session.subject.id, folder.id, folders)
  );
}

const FORMAT = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** A contract `date-time` in the reader's locale and time zone. */
export function formatWhen(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : FORMAT.format(date);
}
