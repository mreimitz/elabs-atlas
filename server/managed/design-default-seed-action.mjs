/**
 * Audit action of a design default the release seed writes (on the tenant).
 *
 * Its own module so the restore (an ops CLI) can tell a seeded default from a chosen one
 * without importing the seed, whose review services reach the chart checks (DG-572 C6a).
 */
export const DESIGN_DEFAULT_SEED_AUDIT_ACTION = "admin.design-defaults.seed";
