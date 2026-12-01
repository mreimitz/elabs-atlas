// One module graph for the DG-499 tests: Administration › Audit (its pure model, its guards,
// the client function and the tab itself).
export * from "../../../src/managed/admin/audit-model";
export {
  AUDIT_PAGE_MAX,
  parseAuditRecord,
  parseAuditRecordPage,
} from "../../../src/managed/admin/guards";
export {
  AUDIT_LABELS,
  AdminAuditTab,
} from "../../../src/managed/admin/audit-tab";
export {
  ADMIN_TABS,
  SETTINGS_TAB_LABELS,
} from "../../../src/settings/settings-tabs";
export { createManagedClient } from "../../../src/managed/client";
