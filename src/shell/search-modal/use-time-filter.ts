/**
 * DG-483: the search window's time state in one hook, so the window and its tests run the same
 * wiring. It owns the date field, the range (`from`, `to`), the quick range (`preset`), the
 * handle window being dragged (`draft`), asks for the answer (`useFindAnswer`, with the range) and
 * derives what the window draws: the answer's timeline and the answer the draft narrows
 * (`draftAnswer`).
 *
 * DG-514: the window keeps no timeline of its own. The server counts the timeline before the date
 * range, also when the range keeps nothing (RS-38 contract 3), so the bars are always the current
 * answer's; `timelineOfTab` gives a kind tab its own bars (`timeline.byKind`).
 */
import { useCallback, useMemo, useState } from "react";
import { useFindAnswer, type FindState } from "../../managed/full-text-search";
import type { ManagedClient } from "../../managed/client";
import { draftAnswer } from "./draft-answer";
import type { Area, DateField, Preset, TabId } from "./model";
import type { TimeWindow } from "./time-range-chart";

type Timeline = NonNullable<NonNullable<FindState["answer"]>["timeline"]>;

/**
 * DG-514: the bars of one tab. All draws the whole timeline; a kind tab draws its own series from
 * `byKind` (the same axis, so its bars sum to the tab's count); a kind the timeline does not count
 * (Comments, or an answer without `byKind`) draws none.
 */
export function timelineOfTab(
  timeline: Timeline | null | undefined,
  tab: TabId,
): Timeline | undefined {
  if (!timeline) return undefined;
  if (tab === "all") return timeline;
  const series = timeline.byKind?.[tab];
  if (!series) return undefined;
  return {
    unit: timeline.unit,
    start: timeline.start,
    end: timeline.end,
    updated: series.updated,
    created: series.created,
  };
}

export interface TimeQuestion {
  text: string;
  titlesOnly: boolean;
  newestFirst: boolean;
  literal: boolean;
  area: Area | null;
  tags: string[];
}

export function useTimeFilter(
  question: TimeQuestion,
  /** Ask the server at all (hosted, open, a question). */
  enabled: boolean,
  /** The window draws an answer (a question is typed, not an action). */
  asking: boolean,
  client?: Pick<ManagedClient, "searchDocuments">,
) {
  const [dateField, setDateField] = useState<DateField>("updated");
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [draft, setDraft] = useState<TimeWindow | null>(null);
  const find: FindState = useFindAnswer(
    {
      text: question.text,
      titlesOnly: question.titlesOnly,
      newestFirst: question.newestFirst,
      literal: question.literal,
      area: question.area ?? undefined,
      tags: question.tags,
      dateField,
      from,
      to,
    },
    enabled,
    client,
  );
  const loaded = asking ? find.answer : null;
  // The timeline carries both dates and is counted before the range: switching Updated and
  // Created, or a range that keeps nothing, keeps the bars because the answer still holds them.
  const timeline = loaded?.timeline;
  // The window being dragged: the loaded list follows it; the request waits for the release.
  const answer = useMemo(
    () => draftAnswer(loaded, timeline, dateField, draft),
    [loaded, timeline, dateField, draft],
  );
  const setRange = useCallback(
    (
      nextFrom: string | null,
      nextTo: string | null,
      nextPreset: Preset | null,
    ) => {
      setFrom(nextFrom);
      setTo(nextTo);
      setPreset(nextPreset);
    },
    [],
  );
  /** The range goes (Clear filters). */
  const clearRange = useCallback(() => {
    setFrom(null);
    setTo(null);
    setPreset(null);
    setDraft(null);
  }, []);
  /** The window opens: the field and the range start over. */
  const reopen = useCallback(() => {
    setDateField("updated");
    clearRange();
  }, [clearRange]);
  return {
    find,
    /** The answer the window draws: the loaded one, narrowed by the draft while a handle moves. */
    answer,
    timeline,
    dateField,
    from,
    to,
    preset,
    draft,
    ranged: from !== null || to !== null,
    setDateField,
    setDraft,
    setRange,
    clearRange,
    reopen,
  };
}
