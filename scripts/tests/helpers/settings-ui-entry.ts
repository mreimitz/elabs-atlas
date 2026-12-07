// One module graph for the Settings, API key, administration, Access and managed Home tests:
// the stores the components read are the ones the tests prepare.
export {
  SETTINGS_DIALOG_CLASS,
  SETTINGS_SHEET_LABELS,
  SHORTCUT_GROUPS,
  SettingsSheet,
} from "../../../src/settings/settings-sheet";
export {
  ADMIN_TABS,
  GENERAL_TABS,
  SETTINGS_TAB_LABELS,
  isAdministratorSession,
  resolveTab,
  visibleTabs,
} from "../../../src/settings/settings-tabs";
export {
  API_KEY_PLACEHOLDER,
  hostedMcpConnection,
} from "../../../src/settings/hosted-mcp";
export { McpSkillsList } from "../../../src/settings/mcp-tab";
export {
  MCP_SKILL_LABELS,
  mcpSkillBundleUrl,
  parseMcpSkills,
} from "../../../src/managed/mcp-skills";
export {
  API_KEY_LABELS,
  ApiKeysSection,
  SecretBody,
  keyNameError,
} from "../../../src/managed/api-keys/api-keys-section";
export {
  API_KEY_ERRORS,
  activeKeyCount,
  apiKeysActions,
  apiKeysStore,
  createKeyErrorMessage,
} from "../../../src/managed/api-keys/store";
export { createKeyFlow } from "../../../src/managed/api-keys/create-flow";
export * as apiKeyGuards from "../../../src/managed/api-keys/guards";
export * as adminGuards from "../../../src/managed/admin/guards";
export {
  ADMIN_LABELS,
  AdministratorBadges,
  OneLineField,
  PersonFacts,
  StatusBadge as AdminStatusBadge,
  adminErrorMessage,
  byDisplayName,
  isAdminUnavailable,
  listState,
  oneLineTextError,
} from "../../../src/managed/admin/common";
export {
  AdminUsersTab,
  SUSPENSION_REASON_MAX,
  USERS_LABELS,
  reactivateRefusal,
  reasonError,
  signOutRefusal,
  suspendRefusal,
} from "../../../src/managed/admin/users-tab";
export {
  ROLES_LABELS,
  administrators,
  grantCandidates,
  inactiveAdministrators,
  inactiveRole,
  roleRefusal,
} from "../../../src/managed/admin/roles-tab";
export {
  HANDOVER_LABELS,
  HANDOVER_TEXT_MAX,
  HandoverFolderList,
  PersonFoldersDialog,
  handoverError,
  handoverOwners,
  handoverTextError,
} from "../../../src/managed/admin/handover-tab";
export { ACCESS_LABELS, AccessBody } from "../../../src/managed/access-dialog";
export {
  MANAGED_HOME_LABELS,
  ManagedHome,
} from "../../../src/managed/managed-home";
export { recentStore } from "../../../src/managed/recent-store";
export { setStorageAccount } from "../../../src/managed/account-storage";
export {
  createManagedClient,
  ManagedApiError,
} from "../../../src/managed/client";
export { createPager } from "../../../src/managed/pager";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { BrowserToolbarControls } from "../../../src/home/browser-toolbar-controls";
export { browserStateStore } from "../../../src/home/browser-state";
export {
  Dialog,
  SidebarProvider,
  TooltipProvider,
} from "@elabs-ai/components-ui";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
// The clients of Activity, Statistics, Feedback and Announcements, which the preview replaces.
export {
  createStatsClient,
  replaceStatsClient,
  statsClient,
} from "../../../src/stats/stats-client";
export {
  createFeedbackClient,
  feedbackClient,
  replaceFeedbackClient,
} from "../../../src/feedback/client";
export {
  createAnnouncementsClient,
  announcementsClient,
  replaceAnnouncementsClient,
} from "../../../src/settings/announcements-client";
// The Settings preview with sample data (`#dev/settings-preview`, review round 2).
export {
  PREVIEW_CSRF_TOKEN,
  PREVIEW_ORIGIN,
  PREVIEW_SELF_ID,
  createPreviewServer,
  previewSession,
} from "../../../src/settings/preview/preview-server";
export {
  PREVIEW_LABELS,
  SettingsPreviewPage,
} from "../../../src/settings/preview/settings-preview";
export {
  PERSONAL_LABELS,
  PersonalTab,
} from "../../../src/settings/personal-tab";
export { SESSION_UNAVAILABLE_LABELS } from "../../../src/shell/session-unavailable";
export { accountUser } from "../../../src/shell/access-section";
export {
  ABOUT_LABELS,
  AboutTab,
  focusedNoteIndex,
} from "../../../src/settings/about-tab";
export {
  RELEASE_NOTES,
  currentNoteIndex,
  parseVersionResponse,
  releaseTime,
} from "../../../src/settings/release-notes";
export {
  SETTINGS_PREVIEW_ROUTE,
  parseRoute,
  toHash,
} from "../../../src/routes/use-hash";
export { loginUrl, parseSession } from "../../../src/managed/session-api";
export {
  INVITE_LABELS,
  InviteDialog,
  directoryQuery,
  directorySearchMessage,
  emailAddressError,
  emailInviteRefusalMessage,
  invitationEmailOutcome,
  invitationEmailRefusal,
  invitationMessage,
  inviteRefusalMessage,
} from "../../../src/managed/admin/invite-dialog";
export { EMAIL_INVITATION_LABELS } from "../../../src/managed/admin/email-invitations";
export { SignInMethodsProvider } from "../../../src/managed/sign-in/sign-in-methods";
// DG-399 B2: the dialog tests watch which toast an answer ends in.
export { toast } from "@elabs-ai/components-ui";
export { cancelInvitationRefusal } from "../../../src/managed/admin/users-tab";
export {
  LastSignIn,
  TABLE_LABELS,
  UserTableRow,
  UsersTable,
  formatDay,
  signInDot,
} from "../../../src/managed/admin/users-table";
export {
  PANEL_LABELS,
  UserPanel,
} from "../../../src/managed/admin/users-panel";
export {
  chipCount,
  chipCounts,
  chipServerStatus,
  filterUsers,
  foldersLeftBy,
  matchesNeedle,
  personStatus,
  sortUsers,
} from "../../../src/managed/admin/users-model";
export {
  BULK_LABELS,
  BulkSignOutDialog,
  BulkSuspendDialog,
} from "../../../src/managed/admin/bulk-dialogs";
export {
  parseBulkSignOutResult,
  parseBulkSuspensionResult,
} from "../../../src/managed/admin/bulk-guards";
