/**
 * DG-483: the search window's time state in one hook, so the window and its tests run the same
 * wiring. It owns the date field, the range (`from`, `to`), the quick range (`preset`), the
 * handle window being dragged (`draft`) and the opening count, asks for the answer
 * (`useFindAnswer`, with the range) and derives what the window draws: the timeline (kept while a
 * range keeps nothing, `useKeptTimeline`) and the answer the draft narrows (`draftAnswer`).
 */
import { useCallback, useMemo, useState } from "react";
import { useFindAnswer, type FindState } from "../../managed/full-text-search";
import type { ManagedClient } from "../../managed/client";
import { draftAnswer } from "./draft-answer";
import { useKeptTimeline } from "./kept-timeline";
import type { Area, DateField, Preset } from "./model";
import type { TimeWindow } from "./time-range-chart";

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
  // Each opening starts the kept timeline over.
  const [openings, setOpenings] = useState(0);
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
  // The date field is not in the key: the timeline carries both arrays and is counted before the
  // range, so switching Updated and Created keeps the bars.
  const timeline = useKeptTimeline(
    loaded?.timeline,
    JSON.stringify([
      openings,
      question.text,
      question.titlesOnly,
      question.literal,
      question.area,
      question.tags,
    ]),
    from !== null || to !== null,
  );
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
  /** The window opens: the field, the range and the kept bars start over. */
  const reopen = useCallback(() => {
    setDateField("updated");
    clearRange();
    setOpenings((n) => n + 1);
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
