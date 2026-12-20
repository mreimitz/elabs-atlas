/**
 * DG-585: when the whole view's count of each group is asked for. Once per change of the view
 * (filter, group or sort), after a short pause so quick changes make one batch, never per page
 * and never for Find. More than `MAX_COUNTED_GROUPS` groups send nothing. A batch that is cancelled
 * (the view changed again) is ignored even if its answers arrive. React free.
 */
export const MAX_COUNTED_GROUPS = 20;
export const GROUP_COUNT_DELAY_MS = 300;

export type GroupCountResult =
  /** More groups than are counted: no request was sent. */
  | { readonly kind: "off" }
  /** The totals that arrived; a group missing from it failed and shows only what is loaded. */
  | {
      readonly kind: "counts";
      readonly totals: ReadonlyMap<string | null, number>;
    };

export interface GroupCountSchedule {
  /** The groups the first page of the view shows (null: rows with no value). */
  readonly values: readonly (string | null)[];
  readonly load: (
    values: readonly (string | null)[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<string | null, number>>;
  readonly onResult: (result: GroupCountResult) => void;
  readonly delayMs?: number;
}

/** Plans one batch of counts; the returned function cancels it (timer, request and answer). */
export function scheduleGroupCounts(plan: GroupCountSchedule): () => void {
  if (plan.values.length > MAX_COUNTED_GROUPS) {
    plan.onResult({ kind: "off" });
    return () => undefined;
  }
  if (plan.values.length === 0) return () => undefined;
  const controller = new AbortController();
  let cancelled = false;
  const timer = setTimeout(() => {
    plan
      .load(plan.values, controller.signal)
      .then((totals) => {
        if (!cancelled) plan.onResult({ kind: "counts", totals });
      })
      .catch(() => {
        // The whole batch failed: every heading shows what is loaded, never a total.
        if (!cancelled) plan.onResult({ kind: "counts", totals: new Map() });
      });
  }, plan.delayMs ?? GROUP_COUNT_DELAY_MS);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    controller.abort();
  };
}
