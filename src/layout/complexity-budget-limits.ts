/**
 * DG-235 — the complexity budget (RS-19 rule 5), the one module its thresholds live in. Read by
 * the budget advisories (`complexity-budget.ts`), the MCP guide (`layout-guide.ts`) and the
 * tests. No imports, so the dialect guide can read it without the layout runtime.
 */
export const COMPLEXITY_BUDGET = {
  /** Drawn nodes before `budget.nodes` (a folded zone or a referenced component counts once). */
  leaves: 9,
  /** Drawn nodes before `budget.nodes` when root `stages` is written (DG-233). */
  leavesWithStages: 20,
  /** Drawn flows before `budget.flows`. */
  flows: 12,
  /** Zones side by side at the top level before `budget.zones`. */
  topLevelZones: 3,
} as const;
