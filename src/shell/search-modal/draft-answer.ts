/**
 * DG-483 (RS-38 contract 4, section 4): the list follows a range while its handle is dragged.
 * The window being dragged filters the answer already loaded; the request for the narrowed
 * search follows on release.
 */
import {
  bucketsOf,
  inRange,
  rangeOf,
  type Answer,
  type DateField,
} from "./model";
import type { TimeWindow } from "./time-range-chart";

export function draftAnswer<A extends Pick<Answer, "items" | "counts">>(
  answer: A | null,
  timeline: Parameters<typeof bucketsOf>[0],
  dateField: DateField,
  draft: TimeWindow | null,
): A | null {
  if (!answer || !draft) return answer;
  const range = rangeOf(bucketsOf(timeline, dateField), draft);
  const items = inRange(answer.items, dateField, range.from, range.to);
  // The tab counts and the status line follow the rows listed, not the answer's first count.
  const byKind: Record<string, number> = {};
  for (const hit of items) byKind[hit.kind] = (byKind[hit.kind] ?? 0) + 1;
  return {
    ...answer,
    items,
    ...(answer.counts ? { counts: { all: items.length, byKind } } : {}),
  };
}
