/**
 * DG-77 step 1, DG-213: display-only grouping of the history timeline.
 *
 * - Autosave sessions: since DG-212 every revision carries its `kind`, so an autosave is a
 *   revision of kind `autosave`, never recognised by its summary text. A session is a run of
 *   autosaves by the same author where each is within the session window of the next and all
 *   fall on one local day. The current draft, published versions and versions with problems
 *   always stay rows of their own (their dot and pills must stay visible), as do restores,
 *   imports and edits (not autosaves).
 * - Days: the timeline is cut into local days (newest first), each under its own header.
 *
 * Grouping never removes, reorders or hides data: every revision remains in the result.
 */
import type { HistoryEntry } from "../history/history-client";

/** The summary the hosted editor writes for each autosave (`editing/managed-editing.ts`). */
export const AUTOSAVE_SUMMARY = "Edited in Atlas";
/** Consecutive autosaves further apart than this start a new session. */
export const SESSION_WINDOW_MS = 30 * 60 * 1000;

export type GroupedEntry = Pick<
  HistoryEntry,
  "id" | "actorId" | "createdAt" | "kind" | "valid" | "publications"
>;

export type TimelineEntry<T extends GroupedEntry = HistoryEntry> =
  | { kind: "revision"; revision: T }
  | {
      kind: "group";
      /** Stable across page loads while its newest member stays the same. */
      id: string;
      /** Newest first, as listed. At least two. */
      revisions: T[];
      actorId: string;
      newestAt: string;
      oldestAt: string;
    };

export interface TimelineDay<T extends GroupedEntry = HistoryEntry> {
  /** The local calendar day, `YYYY-MM-DD`. */
  day: string;
  entries: TimelineEntry<T>[];
}

/** The local calendar day of an ISO time, `YYYY-MM-DD`. */
export function localDayKey(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isSessionMember(entry: GroupedEntry, headId: string | null): boolean {
  return (
    entry.kind === "autosave" &&
    entry.id !== headId &&
    entry.valid &&
    entry.publications.length === 0
  );
}

/** Newest-first revisions to timeline entries, autosave sessions collapsed. */
export function groupRevisions<T extends GroupedEntry>(
  revisions: readonly T[],
  headId: string | null,
  windowMs: number = SESSION_WINDOW_MS,
  dayKey: (iso: string) => string = localDayKey,
): TimelineEntry<T>[] {
  const entries: TimelineEntry<T>[] = [];
  let run: T[] = [];
  const flush = () => {
    if (run.length >= 2) {
      entries.push({
        kind: "group",
        id: `group-${run[0]!.id}`,
        revisions: run,
        actorId: run[0]!.actorId,
        newestAt: run[0]!.createdAt,
        oldestAt: run[run.length - 1]!.createdAt,
      });
    } else {
      for (const revision of run) entries.push({ kind: "revision", revision });
    }
    run = [];
  };
  for (const revision of revisions) {
    if (!isSessionMember(revision, headId)) {
      flush();
      entries.push({ kind: "revision", revision });
      continue;
    }
    const previous = run[run.length - 1];
    if (
      previous &&
      (previous.actorId !== revision.actorId ||
        Math.abs(
          Date.parse(previous.createdAt) - Date.parse(revision.createdAt),
        ) > windowMs ||
        dayKey(previous.createdAt) !== dayKey(revision.createdAt))
    )
      flush();
    run.push(revision);
  }
  flush();
  return entries;
}

/** Newest-first revisions to local days, each with its sessions collapsed. */
export function groupByDay<T extends GroupedEntry>(
  revisions: readonly T[],
  headId: string | null,
  windowMs: number = SESSION_WINDOW_MS,
  dayKey: (iso: string) => string = localDayKey,
): TimelineDay<T>[] {
  const days: TimelineDay<T>[] = [];
  for (const entry of groupRevisions(revisions, headId, windowMs, dayKey)) {
    const day = dayKey(
      entry.kind === "group" ? entry.newestAt : entry.revision.createdAt,
    );
    const last = days[days.length - 1];
    if (last && last.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}
