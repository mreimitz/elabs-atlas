import { organizationName } from "../pack/wording";
import { useEffect, useState, type CSSProperties } from "react";
import { Button, DialogSection, NavUser, Text } from "@elabs-ai/components-ui";
import { MANAGED_CAPABILITIES, signOut } from "../workspace/client";
import { profileActions, useProfile } from "../managed/profile/profile-store";
import { personInk } from "../comments/marks/ink";
import {
  clearAccountStorage,
  setStorageAccount,
} from "../managed/account-storage";
import { pauseSessionEnd } from "../managed/session-end";
import {
  clearAllKeptEdits,
  keptEditStorage,
} from "../managed/editing/kept-edits";
import type {
  AtlasSession,
  LocalSession,
  ManagedCapability,
  ManagedCapabilityName,
  ManagedDeploymentRole,
  ManagedSession,
  SessionCapabilityName,
} from "../workspace/client";

const LABELS = {
  localMode: "Local workspace",
  localModeHint: `No ${organizationName} sign-in or user roles are active. The local server permits workspace access from this computer.`,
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

const CAPABILITY_LABELS: readonly [SessionCapabilityName, string][] = [
  ["workspace.read", "Read workspace"],
  ["workspace.write", "Edit workspace"],
  ["catalog.read", "Read catalog"],
  ["catalog.documentation.write", "Edit catalog documentation"],
  ["mcp.connect", "Connect through MCP"],
  ["role.manage", "Manage roles"],
];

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
  setStorageAccount(null);
  clearAccountStorage();
  const kept = keptEditStorage();
  if (kept) clearAllKeptEdits(kept);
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

/** Version 1 (local dev server) session: the display is unchanged from the local model. */
function LocalAccess({
  session,
  onSignedOut,
  signOutAction,
}: {
  session: LocalSession;
  onSignedOut: () => void;
  signOutAction: () => Promise<void>;
}) {
  const managed = session.mode === "managed" && session.subject !== null;
  return (
    <>
      <div className="rounded-md border border-border p-4">
        <Text as="div" className="font-medium">
          {managed ? LABELS.managedMode : LABELS.localMode}
        </Text>
        {managed && session.subject ? (
          <>
            <Identity
              displayName={session.subject.displayName}
              id={session.subject.id}
              role={session.deploymentRole ?? ""}
            />
            <SignOutControl
              onSignedOut={onSignedOut}
              signOutAction={signOutAction}
            />
          </>
        ) : (
          <Text tone="muted">{LABELS.localModeHint}</Text>
        )}
      </div>
      <Text as="div" className="mt-5 font-medium">
        {LABELS.permissions}
      </Text>
      <CapabilityList
        rows={CAPABILITY_LABELS.map(([name, label]) => ({
          name,
          label,
          status: session.capabilities[name].allowed
            ? LABELS.allowed
            : LABELS.unavailable,
        }))}
      />
    </>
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
  return session.version === 2 ? (
    <ManagedAccess
      session={session}
      onSignedOut={onSignedOut}
      signOutAction={signOutAction}
    />
  ) : (
    <LocalAccess
      session={session}
      onSignedOut={onSignedOut}
      signOutAction={signOutAction}
    />
  );
}

const PANEL_LABELS = {
  access: "Access",
  accessHint: `Current workspace access. User and role management is planned for the ${organizationName} deployment.`,
  managedAccessHint: `Your ${organizationName} account and what this Atlas deployment lets you do.`,
  loadingAccess: "Loading access information…",
  accessError: "Access information could not be loaded.",
  retry: "Retry",
  deploymentRoles: "Planned deployment roles",
  // Owner decisions of 2026-10-04: two company-wide roles; access is granted per folder.
  documentRoles:
    "Access to diagrams will be granted per folder, as Reader, Contributor or Co-owner, to a colleague or, as Reader, to everyone signed in to Atlas. Local mode enforces none of this.",
  roles: [
    [
      "Employee",
      `Every signed-in ${organizationName} colleague: their Personal area and the folders shared with them.`,
    ],
    [
      "Administrator",
      "Also manages people, roles and folder handover. The role alone opens no diagram.",
    ],
  ],
} as const;

/** The Settings dialog's own GET /api/session state for the Access tab. */
export type SessionState =
  | { status: "loading" }
  | { status: "ready"; session: AtlasSession }
  | { status: "error" };

/**
 * The Settings Access tab. The local-only wording (planned role management and the planned
 * deployment roles) shows only when the session is not a managed v2 session; managed users
 * see their real role in the Access section instead.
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
  const managed = known?.version === 2;
  return (
    <DialogSection
      title={PANEL_LABELS.access}
      description={
        managed ? PANEL_LABELS.managedAccessHint : PANEL_LABELS.accessHint
      }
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
      {managed ? null : (
        <>
          <Text as="div" className="mt-5 font-medium">
            {PANEL_LABELS.deploymentRoles}
          </Text>
          <dl className="mt-2 divide-y divide-border-strong">
            {PANEL_LABELS.roles.map(([role, description]) => (
              <div
                key={role}
                className="grid gap-1 py-2 sm:grid-cols-[8rem_1fr] sm:gap-3"
              >
                <dt className="font-medium">{role}</dt>
                <dd className="text-muted-foreground">{description}</dd>
              </div>
            ))}
          </dl>
          <Text tone="muted" className="mt-3">
            {PANEL_LABELS.documentRoles}
          </Text>
        </>
      )}
    </DialogSection>
  );
}

const ACCOUNT_LABELS = {
  // Local mode has no accounts: Atlas runs on the person's own workspace. NavUser needs a
  // name and an email, so it says what is true rather than inventing a person.
  local: { name: "Local workspace", email: "Not signed in" },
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
  if (session.mode === "managed" && session.subject)
    return {
      name: session.subject.displayName,
      email: ACCOUNT_LABELS.managedWorkspace,
    };
  return ACCOUNT_LABELS.local;
}

/**
 * The sidebar footer's account menu. Managed sessions show the signed-in person and end the
 * session from "Sign out"; local mode keeps the honest no-account row.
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
  const signedIn = session?.mode === "managed" && session.subject !== null;
  // The person's own name and picture (Settings → Profile), once loaded.
  const profile = useProfile();
  useEffect(() => {
    if (signedIn) void profileActions.load();
  }, [signedIn]);
  const account = accountUser(session);
  // The signed-in person's initials take their own colour, as their avatar has everywhere
  // (owner decision 2026-10-29). `NavUser` draws its own avatar, so the colour reaches its
  // fallback through this wrapper, which adds no box of its own.
  const ink =
    signedIn && session.subject ? personInk(session.subject.id) : undefined;
  const user = (
    <NavUser
      user={
        signedIn && profile
          ? {
              ...account,
              name: profile.displayName,
              ...(profile.avatarUrl ? { avatar: profile.avatarUrl } : {}),
            }
          : account
      }
      onSettings={onSettings}
      // A failed sign-out also reloads: the gate then shows whether the session survived.
      onSignOut={
        signedIn
          ? () => void signOutAction().then(onSignedOut, onSignedOut)
          : undefined
      }
    />
  );
  if (!ink) return user;
  return (
    <div
      className="contents"
      data-person-ink={ink}
      style={{ "--person-ink": ink } as CSSProperties}
    >
      {user}
    </div>
  );
}
