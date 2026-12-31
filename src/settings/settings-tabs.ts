/**
 * The Settings dialog's sections (DG-56/DG-82 owner decisions of 2026-10-04) and who sees
 * them. React-free, so the visibility rule is unit-tested on its own.
 *
 * - Everyone: Personal (theme; API keys for a managed session), Activity (the person's own
 *   views, comments and revisions over 30 days, DG-217), MCP connection, Access, Shortcuts,
 *   About Atlas (the running release and the release notes, 2026-10-14).
 * - Administrators only (a managed Session v2 whose `deploymentRole` is
 *   `platform-administrator`): Users (roles and folder handover are its Role column, Change
 *   role, the "Folders to hand over" filter and a row action, DG-198), Statistics (platform
 *   totals over 30 days, DG-217), Feedback (the GitHub repository for user feedback and every
 *   submission, DG-308), Announcements (an email to everyone who uses Atlas, its preview, a
 *   test to oneself and the sent ones, DG-312), Sign-in (the enterprise single sign-on settings
 *   after setup, DG-399; the page itself says when they cannot be changed here), Audit (the
 *   audit record by range and action, a table page and an NDJSON download, DG-499),
 *   Provisioning (the SCIM base address and provisioning tokens, DG-400; the page itself says
 *   when the deployment does not offer provisioning), Public (what may be published to Public
 *   although it leaves the design system, DG-610), Updates,
 *   GitHub backup.
 *   Hiding them is presentation; the server answers a non-administrator 404 on every
 *   administrator route.
 * - Updates and GitHub backup also need the deployment to offer them (DG-190): the server answers
 *   their route 404 `not-found` where it has no operations service, and the tab is then hidden.
 *   Hidden until that is known, so a tab never appears and vanishes.
 */
import type { AtlasSession } from "../managed/session-api";

export const GENERAL_TABS = [
  "personal",
  "activity",
  "mcp",
  "access",
  "shortcuts",
  "about",
] as const;
export const ADMIN_TABS = [
  "users",
  "statistics",
  "feedback",
  "announcements",
  "sign-in",
  "audit",
  "provisioning",
  "public",
  "updates",
  "backup",
] as const;

export type SettingsTabId =
  (typeof GENERAL_TABS)[number] | (typeof ADMIN_TABS)[number];

export const SETTINGS_TAB_LABELS: Record<SettingsTabId, string> = {
  personal: "Personal",
  activity: "Activity",
  mcp: "MCP connection",
  access: "Access",
  shortcuts: "Shortcuts",
  about: "About Atlas",
  users: "Users",
  statistics: "Statistics",
  feedback: "Feedback",
  announcements: "Announcements",
  "sign-in": "Sign-in",
  public: "Public",
  audit: "Audit",
  provisioning: "Provisioning",
  updates: "Updates",
  backup: "GitHub backup",
};

/** The two tabs of the operations service; a deployment without it offers neither. */
export const OPERATIONS_TABS = ["updates", "backup"] as const;

/** Whether the deployment offers the operations service (see `operationsAvailability`). */
export type OperationsOffer = "unknown" | "offered" | "absent";

/** The Administration tabs this deployment can serve, in order. */
export function adminTabs(operations: OperationsOffer = "offered") {
  return ADMIN_TABS.filter(
    (id) =>
      operations === "offered" ||
      !(OPERATIONS_TABS as readonly SettingsTabId[]).includes(id),
  );
}

/** A session of a platform administrator. */
export function isAdministratorSession(session: AtlasSession | null): boolean {
  return session?.deploymentRole === "platform-administrator";
}

/** The sections this session may open, in order. */
export function visibleTabs(
  session: AtlasSession | null,
  operations: OperationsOffer = "offered",
): SettingsTabId[] {
  return [
    ...GENERAL_TABS,
    ...(isAdministratorSession(session) ? adminTabs(operations) : []),
  ];
}

/** A section's id from text (a link's `tab=`), or `null` when it names none. */
export function settingsTabOf(value: string | null | undefined) {
  return [...GENERAL_TABS, ...ADMIN_TABS].find((id) => id === value) ?? null;
}

/** The requested section when this session may open it, else Personal. */
export function resolveTab(
  requested: SettingsTabId,
  session: AtlasSession | null,
  operations: OperationsOffer = "offered",
): SettingsTabId {
  return visibleTabs(session, operations).includes(requested)
    ? requested
    : "personal";
}
