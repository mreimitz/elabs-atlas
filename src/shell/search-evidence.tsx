/**
 * Search evidence rows (DG-111 step 6): a
 * title with its matched words highlighted, and one second line per matched field with a
 * bounded snippet. The hosted sidebar search (`src/managed/navigation.tsx`) renders these rows
 * from `FieldMatch` data (local mode's sidebar search left with its tree, DG-113).
 */
import type { ReactNode } from "react";
import {
  normalizeText,
  type FieldMatch,
  type MatchField,
  type MatchRange,
} from "../spec/search-fields";

/** A matched field's second-line prefix ("Box: Snowflake", "File: lakehouse-aws.yaml"). */
export const MATCH_FIELD_LABELS = {
  title: "Title",
  fileName: "File",
  folder: "Folder",
  id: "ID",
  ref: "Ref",
  boxTitle: "Box",
  subtitle: "Box",
  icon: "Icon",
  description: "Description",
} as const satisfies Record<MatchField, string>;

/**
 * The surface the evidence sits on: the sidebar's own, or a popover (DG-192: the ⌘K palette),
 * whose ink tokens differ.
 */
export type EvidenceInk = "sidebar" | "popover" | "mark";

const INK = {
  sidebar: {
    match: "text-sidebar-foreground",
    line: "text-sidebar-muted-foreground",
  },
  popover: { match: "text-popover-foreground", line: "text-muted-foreground" },
  mark: { match: "text-highlight-foreground", line: "text-muted-foreground" },
} as const satisfies Record<EvidenceInk, { match: string; line: string }>;

/**
 * Where the query's words sit in `text`: bold (never colour alone, WCAG 1.4.1) for the
 * sidebar and popover inks. Ink `mark` is the search modal's fill, which its build spec fixes
 * as fill only ("weight unchanged in snippets, 600 in titles", build spec, Mark row), so a
 * snippet mark rests on the `<mark>` element and the fill's contrast, a title mark is also semibold.
 */
export function HighlightedText({
  text,
  ranges,
  ink = "sidebar",
  bold = false,
}: {
  text: string;
  ranges: readonly MatchRange[];
  ink?: EvidenceInk;
  /** Ink `mark` only: a title mark is also semibold, so a hit never rests on colour. */
  bold?: boolean;
}) {
  if (ranges.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((range, index) => {
    if (range.start > cursor) parts.push(text.slice(cursor, range.start));
    if (ink === "mark") {
      // DG-482: the search modal's highlight: a filled mark in the highlight token. The build
      // spec (search modal, section Mark) says fill only: "weight unchanged in snippets, 600 in
      // titles"; the mark element (a screen reader's cue) and the title weight are the non-colour cues.
      parts.push(
        <mark
          key={index}
          data-search-mark=""
          className={`-mx-0.5 rounded-xs bg-highlight px-0.5 text-highlight-foreground${bold ? " font-semibold" : ""}`}
        >
          {text.slice(range.start, range.end)}
        </mark>,
      );
      cursor = range.end;
      return;
    }
    parts.push(
      <strong
        key={index}
        data-match-range={index}
        className={`font-semibold ${INK[ink].match} underline decoration-2 underline-offset-2`}
      >
        {text.slice(range.start, range.end)}
      </strong>,
    );
    cursor = range.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/**
 * Keep the matched portion intact. The prefix gives up space first, at its START; the
 * suffix may lose its END. The matched portion wraps when even the word itself is wider
 * than a deeply nested row. Whitespace belongs to the LTR content, never the RTL prefix.
 */
function MatchText({
  text,
  ranges,
  ink,
}: {
  text: string;
  ranges: readonly MatchRange[];
  ink: EvidenceInk;
}) {
  const first = ranges[0]?.start ?? 0;
  const last = ranges.at(-1)?.end ?? text.length;
  const prefix = text.slice(0, first);
  const space = prefix.match(/\s+$/)?.[0] ?? "";
  const lead = prefix.slice(0, prefix.length - space.length);
  const core = space + text.slice(first, last);
  const coreRanges = ranges.map((range) => ({
    start: range.start - first + space.length,
    end: range.end - first + space.length,
  }));
  return (
    <span className="flex min-w-0 max-w-full" title={text} data-search-evidence>
      {lead ? (
        <span dir="rtl" className="min-w-3 shrink-[9999] truncate">
          <bdi dir="ltr">{lead}</bdi>
        </span>
      ) : null}
      <span className="min-w-0 whitespace-pre-wrap break-all">
        <HighlightedText text={core} ranges={coreRanges} ink={ink} />
      </span>
      <span className="min-w-0 shrink-[9999] truncate whitespace-pre">
        {text.slice(last)}
      </span>
    </span>
  );
}

/** Each field gets the full available width; long labels cannot crowd out its match. */
export function MatchLine({
  reason,
  ink = "sidebar",
}: {
  reason: FieldMatch;
  ink?: EvidenceInk;
}) {
  const label = MATCH_FIELD_LABELS[reason.field];
  // One snippet per distinct matching term. Distant matches never expand the intervening
  // description, and repeated occurrences of the same word do not repeat the explanation.
  const seen = new Set<string>();
  const snippets = reason.ranges.filter((range) => {
    const term = normalizeText(reason.text.slice(range.start, range.end));
    if (seen.has(term)) return false;
    seen.add(term);
    return true;
  });
  return (
    <>
      <span
        aria-hidden="true"
        className={`flex min-w-0 flex-col text-meta ${INK[ink].line}`}
      >
        <span>{label}:</span>
        {snippets.map((range) => (
          <MatchText
            key={range.start}
            text={reason.text}
            ranges={[range]}
            ink={ink}
          />
        ))}
      </span>
      {reason.field === "title" ? null : (
        <span className="sr-only">
          {label}: {reason.text}
        </span>
      )}
    </>
  );
}
