/**
 * DG-625: where a design system's usage counts are. The page draws from a read that does not count
 * (`getDesignSystemWithoutUsage`) and the counts follow, so every label built on one says that it
 * is being counted, or that the count did not load. It never says 0 for a count it does not have.
 * `ready` is the whole read: a null in it keeps its own meaning (the server stopped early).
 */
import { createContext, useContext } from "react";

export type SystemCounts = "loading" | "failed" | "ready";

const COUNTS_TEXT = {
  /** A sentence of its own: the hero, the health list, the usage card. */
  line: { loading: "Counting uses…", failed: "Use count not available" },
  /** A value beside its label ("Used by", "Used on"). */
  value: { loading: "Counting…", failed: "Not available" },
} as const;

/** What a label says in place of its count, or null once the counts are there. */
export function countsText(
  counts: SystemCounts,
  form: keyof typeof COUNTS_TEXT = "line",
): string | null {
  return counts === "ready" ? null : COUNTS_TEXT[form][counts];
}

const CountsContext = createContext<SystemCounts>("ready");

export const SystemCountsProvider = CountsContext.Provider;

export function useSystemCounts(): SystemCounts {
  return useContext(CountsContext);
}
