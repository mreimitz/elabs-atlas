import { organizationName } from "../pack/wording";
import { useEffect, useState } from "react";
import {
  Button,
  DialogSection,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  Text,
  useLocale,
  useSidebar,
} from "@elabs-ai/components-ui";
import { ChevronsUpDown, LogOut, Settings } from "lucide-react";
import { MANAGED_CAPABILITIES, signOut } from "../managed/session-api";
import { profileActions, useProfile } from "../managed/profile/profile-store";
import { PersonFace } from "../managed/person-face";
import { SessionUnavailableNote } from "./session-unavailable";
import {
  clearAccountStorage,
  currentStorageAccount,
  setStorageAccount,
} from "../managed/account-storage";
import { pauseSessionEnd } from "../managed/session-end";
import {
  clearAllKeptEdits,
  keptEditStorage,
} from "../managed/editing/kept-edits";
import { pendingEdits } from "../whiteboard/pending-edits";
import type {
  AtlasSession,
  ManagedCapability,
  ManagedCapabilityName,
  ManagedDeploymentRole,
  ManagedSession,
} from "../managed/session-api";

const LABELS = {
  managedMode: `${organizationName} workspace`,
  permissions: "Effective capabilities",
  managedPermissionsHint:
    "Atlas still checks your access to each folder and document when you open it.",
  allowed: "Available",
  unavailable: "Unavailable",
  temporarilyUnavailable: "Temporarily unavailable",
  noCapabilities: "This session lists no capabilities.",
  readOnlyTitle: "Editing is paused",
  readOnlyBody: `Atlas cannot reach the ${organizationName} directory right now, so this session is read-only. You can keep reading; editing returns once the directory answers again.`,
  signedInAs: "Signed in as",
  identity: "Identity",
  deploymentRole: "Deployment role",
  signOut: "Sign out",
  signingOut: "Signing out…",
  signOutError: "Sign-out failed. You are still signed in. Try again.",
} as const;

/** The two company-wide roles (owner decision of 2026-10-04): Employee and Administrator. */
const MANAGED_ROLE_LABELS: Record<ManagedDeploymentRole, string> = {
  employee: "Employee",
  "platform-administrator": "Administrator",
};

const MANAGED_CAPABILITY_LABELS: Record<ManagedCapabilityName, string> = {
  "session.read": "View your session",
  "folder.list": "List folders",
  "folder.read": "Open folders",
  "folder.create": "Create folders",
  "folder.manage": "Manage folders",
  "resource.move": "Move documents and folders",
  "document.read": "Open documents",
  "document.create": "Create documents",
  "document.write": "Edit documents",
  "document.delete": "Delete documents",
  "copy.create": "Make private copies",
  "proposal.submit": "Submit changes for review",
  "proposal.read": "Read review requests",
  "proposal.decide": "Decide review requests",
  "publication.approve": "Approve publications",
  "publication.read": "Read publications",
  "history.read": "Read version history",
  "history.restore": "Restore earlier versions",
  "asset.read": "Open assets",
  "asset.write": "Upload assets",
  "export.create": "Create exports",
  "export.download": "Download exports",
  "event.subscribe": "Receive live updates",
  "audit.read": "Read the audit log",
  "recovery.reassign": "Reassign ownership for recovery",
  "reference.read": "Read references",
  "component.write": "Edit components",
  "catalog.write": "Edit the catalog",
  "spec.evaluate": "Check diagram definitions",
  "mcp.connect": "Connect through MCP",
  "health.public": "Check service health",
  "version.public": "Check service version",
  "document.owner.manage": "Change document owners",
  "document.deleted.read": "See deleted documents",
  "document.restore": "Restore deleted documents",
  "table.rows.write": "Change table rows",
};

/**
 * Actions that change state or release data; the managed server lists each as
 * `{allowed:false, reason:"unavailable"}` during directory-outage grace
 * (`READ_ONLY_REFUSED_CAPABILITIES` in server/managed/read-services.mjs, pinned by
 * scripts/tests/session-v2-contract.test.mjs).
 */
export const MANAGED_WRITE_ACTIONS: ReadonlySet<ManagedCapabilityName> =
  new Set([
    "folder.create",
    "folder.manage",
    "resource.move",
    "document.create",
    "document.write",
    "document.delete",
    "copy.create",
    "proposal.submit",
    "proposal.decide",
    "publication.approve",
    "history.restore",
    "asset.write",
    "export.create",
    "export.download",
    "recovery.reassign",
    "component.write",
    "catalog.write",
    "document.owner.manage",
    "document.restore",
    "table.rows.write",
  ]);

function managedStatus(capability: ManagedCapability) {
  if (capability.allowed) return LABELS.allowed;
  return capability.reason === "unavailable"
    ? LABELS.temporarilyUnavailable
    : LABELS.unavailable;
}

/** True when the server reports a write action as temporarily unavailable (outage grace). */
export function writesPausedByOutage(session: ManagedSession) {
  return MANAGED_CAPABILITIES.some((name) => {
    const capability = session.capabilities[name];
    return (
      MANAGED_WRITE_ACTIONS.has(name) &&
      capability !== undefined &&
      !capability.allowed &&
      capability.reason === "unavailable"
    );
  });
}

function reloadAfterSignOut() {
  window.location.assign("/");
}

/** Sign out, then remove the recent diagrams and tabs this browser kept for managed accounts. */
async function signOutAndForget() {
  // DG-278: the answers this sign-out ends are not a session that ended by itself.
  const resume = pauseSessionEnd();
  try {
    await signOut();
  } catch (error) {
    resume();
    throw error;
  }
  // No account any more: nothing written until the reload can bring the data back.
  const account = currentStorageAccount();
  setStorageAccount(null);
  clearAccountStorage();
  const kept = keptEditStorage();
  if (kept) clearAllKeptEdits(kept);
  // DG-541: the unsaved whiteboard edits of this account leave the device too.
  await pendingEdits()?.forget(account);
}

function SignOutControl({
  onSignedOut,
  signOutAction,
}: {
  onSignedOut: () => void;
  signOutAction: () => Promise<void>;
}) {
  const [signOutState, setSignOutState] = useState<
    "idle" | "pending" | "error"
  >("idle");
  const endSession = () => {
    setSignOutState("pending");
    void signOutAction().then(
      () => onSignedOut(),
      () => setSignOutState("error"),
    );
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        size="sm"
        disabled={signOutState === "pending"}
        onClick={endSession}
      >
        {signOutState === "pending" ? LABELS.signingOut : LABELS.signOut}
      </Button>
      {signOutState === "error" ? (
        <Text role="alert">{LABELS.signOutError}</Text>
      ) : null}
    </div>
  );
}

function Identity({
  displayName,
  id,
  role,
}: {
  displayName: string;
  id: string;
  role: string;
}) {
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
      <dt className="text-muted-foreground">{LABELS.signedInAs}</dt>
      <dd className="font-medium break-words">{displayName}</dd>
      <dt className="text-muted-foreground">{LABELS.identity}</dt>
      <dd className="font-mono break-all">{id}</dd>
      <dt className="text-muted-foreground">{LABELS.deploymentRole}</dt>
      <dd>{role}</dd>
    </dl>
  );
}

function CapabilityList({
  rows,
}: {
  rows: readonly { name: string; label: string; status: string }[];
}) {
  return (
    <dl className="mt-2 divide-y divide-border-strong">
      {rows.map(({ name, label, status }) => (
        <div key={name} className="grid grid-cols-[1fr_auto] gap-3 py-2">
          <dt>{label}</dt>
          <dd className="text-muted-foreground">{status}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Version 2 (managed server) session: identity, deployment role and the server's capabilities. */
function ManagedAccess({
  session,
  onSignedOut,
  signOutAction,
}: {
  session: ManagedSession;
  onSignedOut: () => void;
  signOutAction: () => Promise<void>;
}) {
  const rows = MANAGED_CAPABILITIES.flatMap((name) => {
    const capability = session.capabilities[name];
    return capability
      ? [
          {
            name,
            label: MANAGED_CAPABILITY_LABELS[name],
            status: managedStatus(capability),
          },
        ]
      : [];
  });
  return (
    <>
      <div className="rounded-md border border-border p-4">
        <Text as="div" className="font-medium">
          {LABELS.managedMode}
        </Text>
        <Identity
          displayName={session.subject.displayName}
          id={session.subject.id}
          role={MANAGED_ROLE_LABELS[session.deploymentRole]}
        />
        <SignOutControl
          onSignedOut={onSignedOut}
          signOutAction={signOutAction}
        />
      </div>
      {writesPausedByOutage(session) ? (
        <div
          data-slot="session-read-only"
          className="mt-4 rounded-md border border-border-strong p-4"
        >
          <Text as="div" className="font-medium">
            {LABELS.readOnlyTitle}
          </Text>
          <Text as="p" tone="muted" className="mt-1">
            {LABELS.readOnlyBody}
          </Text>
        </div>
      ) : null}
      <Text as="div" className="mt-5 font-medium">
        {LABELS.permissions}
      </Text>
      <Text as="p" tone="muted" className="mt-1">
        {LABELS.managedPermissionsHint}
      </Text>
      {rows.length ? (
        <CapabilityList rows={rows} />
      ) : (
        <Text as="p" tone="muted" className="mt-2">
          {LABELS.noCapabilities}
        </Text>
      )}
    </>
  );
}

export function AccessSection({
  session,
  onSignedOut = reloadAfterSignOut,
  signOutAction = signOutAndForget,
}: {
  session: AtlasSession;
  onSignedOut?: () => void;
  signOutAction?: () => Promise<void>;
}) {
  return (
    <ManagedAccess
      session={session}
      onSignedOut={onSignedOut}
      signOutAction={signOutAction}
    />
  );
}

const PANEL_LABELS = {
  access: "Access",
  accessHint: `Your ${organizationName} account and what this Atlas deployment lets you do.`,
  loadingAccess: "Loading access information…",
  accessError: "Access information could not be loaded.",
  retry: "Retry",
} as const;

/** The Settings dialog's own GET /api/session state for the Access tab. */
export type SessionState =
  | { status: "loading" }
  | { status: "ready"; session: AtlasSession }
  | { status: "error" };

/**
 * The Settings Access tab: the person's account and real role. Without a session (the gate's
 * probe failed and this tab's own fetch has not answered) it says the session could not be loaded.
 */
export function AccessPanel({
  state,
  gateSession,
  onRetry,
  signOutAction,
  onSignedOut,
}: {
  state: SessionState;
  /** The gate's probe result: decides the wording before this tab's own fetch lands. */
  gateSession: AtlasSession | null;
  onRetry: () => void;
  /** Replaces the real sign-out (the Settings preview's sample session); default: sign out. */
  signOutAction?: () => Promise<void>;
  /** After signing out; default: reload Atlas. */
  onSignedOut?: () => void;
}) {
  const known = state.status === "ready" ? state.session : gateSession;
  return (
    <DialogSection
      title={PANEL_LABELS.access}
      description={PANEL_LABELS.accessHint}
    >
      {state.status === "loading" ? (
        <Text role="status" tone="muted">
          {PANEL_LABELS.loadingAccess}
        </Text>
      ) : state.status === "error" ? (
        <div role="alert" className="flex items-center justify-between gap-3">
          <Text>{PANEL_LABELS.accessError}</Text>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {PANEL_LABELS.retry}
          </Button>
        </div>
      ) : (
        <AccessSection
          session={state.session}
          signOutAction={signOutAction}
          onSignedOut={onSignedOut}
        />
      )}
      {known ? null : (
        <SessionUnavailableNote section="access" className="mt-5" />
      )}
    </DialogSection>
  );
}

const ACCOUNT_LABELS = {
  managedWorkspace: `${organizationName} workspace`,
  // The single session probe failed (503 or network): say so rather than guess a mode.
  unknown: { name: "Atlas workspace", email: "Account details unavailable" },
} as const;

/** The sidebar account row's name and secondary line for the gate's session. */
export function accountUser(session: AtlasSession | null): {
  name: string;
  email: string;
} {
  if (session === null) return ACCOUNT_LABELS.unknown;
  return {
    name: session.subject.displayName,
    email: ACCOUNT_LABELS.managedWorkspace,
  };
}

/**
 * The sidebar footer's account menu. A session shows the signed-in person and ends from
 * "Sign out"; a failed probe keeps the honest account-unavailable row. It is composed from the
 * library's parts as its `NavUser` is, which cannot show a face of ours (DG-664, owner
 * decision 2026-12-31); it returns to `NavUser` once the library takes one.
 */
export function SessionAccount({
  session,
  onSettings,
  signOutAction = signOut,
  onSignedOut = reloadAfterSignOut,
}: {
  session: AtlasSession | null;
  onSettings: () => void;
  signOutAction?: () => Promise<void>;
  onSignedOut?: () => void;
}) {
  const signedIn = session !== null;
  // The person's own name and picture (Settings → Profile), once loaded.
  const profile = useProfile();
  useEffect(() => {
    if (signedIn) void profileActions.load();
  }, [signedIn]);
  const account = accountUser(session);
  const name = signedIn && profile ? profile.displayName : account.name;
  const { isMobile } = useSidebar();
  const { t } = useLocale();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              tooltip={name}
              // Written out: collapsed, the trigger is only a face. The visible text, in
              // reading order (WCAG 2.5.3).
              aria-label={`${name} ${account.email}`}
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <PersonFace
                subjectId={session?.subject.id ?? null}
                name={name}
                size="md"
              />
              <div className="grid flex-1 text-start text-body leading-tight group-data-[collapsible=icon]:hidden">
                <span className="truncate font-medium">{name}</span>
                <span className="truncate text-meta text-sidebar-muted-foreground">
                  {account.email}
                </span>
              </div>
              <ChevronsUpDown
                aria-hidden="true"
                className="ms-auto size-4 group-data-[collapsible=icon]:hidden"
              />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            data-slot="nav-user-menu"
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="text-meta text-muted-foreground">
              {t("ui.navUser.label")}
            </DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onSettings}>
                <Settings aria-hidden="true" />
                {t("ui.navUser.settings")}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              // A failed sign-out also reloads: the gate then shows whether the session survived.
              onSelect={
                signedIn
                  ? () => void signOutAction().then(onSignedOut, onSignedOut)
                  : undefined
              }
            >
              <LogOut aria-hidden="true" />
              {t("ui.navUser.signOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
