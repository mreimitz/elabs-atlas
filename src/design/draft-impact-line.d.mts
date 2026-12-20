/** DG-608 (C7): the count `draftImpactLine` reads, a `DesignDraftImpact`'s fields. */
export interface DraftImpactCounts {
  published: boolean;
  valid: boolean;
  follows: number;
  /** DG-608: assets that stay on an older version (a major step holds them back). */
  stays?: number;
  pinned: number;
  complete: boolean;
}
/**
 * The line a design draft's editor shows: "Publishing this changes N assets that follow the latest
 * version; M are pinned and stay." Null when no line is drawn.
 */
export function draftImpactLine(
  impact: DraftImpactCounts | null | undefined,
): string | null;
