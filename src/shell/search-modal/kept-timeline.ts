/**
 * DG-483: the timeline the window keeps while a range is set.
 *
 * Temporary until DG-514: the server counts the timeline before the date range (contract 3), but
 * it leaves `timeline` out of an answer whose range keeps nothing (it computes facets only after
 * a stage finds rows; a DG-480 defect, recorded in DG-483's log.md). Until DG-514 lands, the bars
 * of the last answer for the same question, scope, tags and date field stay so the range can be
 * widened again. The key also holds the opening count, so a closed and reopened window starts
 * over. Remove this file with DG-514.
 */
import { useState } from "react";

export function useKeptTimeline<T extends object>(
  timeline: T | undefined,
  key: string,
  ranged: boolean,
): T | undefined {
  const [kept, setKept] = useState<{ key: string; timeline: T } | null>(null);
  // Only a timeline that newly arrived is stored. `useFindAnswer` keeps the previous question's
  // answer on screen while the next is awaited, so storing on a changed key would file that old
  // timeline under the new question.
  if (timeline && kept?.timeline !== timeline) setKept({ key, timeline });
  return timeline ?? (ranged && kept?.key === key ? kept.timeline : undefined);
}
