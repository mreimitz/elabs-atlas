/**
 * Two texts in the brand-ui side-by-side diff editor, read-only. One column on a phone.
 * Every comparison (review, history, an original's update, a save conflict) draws with it; the
 * texts are YAML unless the caller says they are Markdown (a document, DG-136).
 */
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useMemo,
  useState,
} from "react";
import { Text, cn, useIsMobile } from "@elabs-ai/components-ui";

export const YAML_DIFF_LABELS = {
  loading: "Opening the comparison…",
} as const;

/** Monaco's diff view loads with the comparison, never with the page. */
const DiffEditor = lazy(() =>
  import("@elabs-ai/components-editor").then((module) => ({
    default: module.DiffEditor,
  })),
);

/**
 * DG-215: a comparison drawn in a narrow column (the Reviews modal's entry) keeps its two
 * columns. Monaco otherwise turns a diff narrower than 900px into one inline column; the review
 * page that showed this comparison before was always wider than that. Unset everywhere else.
 */
export const KeepSideBySideContext = createContext(false);

export function YamlDiff({
  before,
  after,
  label,
  language = "yaml",
}: {
  before: string;
  after: string;
  /** The accessible name; each side adds "(original)" or "(modified)". */
  label: string;
  /** The texts' language; a document's revisions are Markdown. */
  language?: "yaml" | "markdown";
}) {
  const phone = useIsMobile();
  const keepSideBySide = useContext(KeepSideBySideContext);
  return (
    <Suspense fallback={<Text role="status">{YAML_DIFF_LABELS.loading}</Text>}>
      <DiffEditor
        original={before}
        modified={after}
        language={language}
        readOnly
        renderSideBySide={!phone}
        height="min(60dvh, 36rem)"
        ariaLabel={label}
        options={
          keepSideBySide && !phone
            ? { useInlineViewWhenSpaceIsLimited: false }
            : undefined
        }
      />
    </Suspense>
  );
}

// ── DG-214: hunk mode ───────────────────────────────────────────────────────────────────────
// The compare review's Text tab: only the changed hunks the server sent, each changed line with
// its changed words marked, and the unchanged runs between hunks folded behind a button.

/** One run of a line: `changed` words are the ones that differ from the paired line. */
export interface WordSegment {
  text: string;
  changed: boolean;
}

const WORD = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
/** Past this many token pairs a line is marked changed as a whole (the table would be large). */
const WORD_TABLE_LIMIT = 250_000;

function mergeSegments(parts: readonly WordSegment[]): WordSegment[] {
  const merged: WordSegment[] = [];
  for (const part of parts) {
    const last = merged.at(-1);
    if (last && last.changed === part.changed) last.text += part.text;
    else merged.push({ ...part });
  }
  return merged;
}

/**
 * The words of two paired lines that differ: `before` carries the removed words, `after` the
 * added ones; shared words (and the whitespace between them) are unchanged on both sides.
 */
export function wordSegments(
  before: string,
  after: string,
): { before: WordSegment[]; after: WordSegment[] } {
  const a = before.match(WORD) ?? [];
  const b = after.match(WORD) ?? [];
  const whole = () => ({
    before: before === "" ? [] : [{ text: before, changed: true }],
    after: after === "" ? [] : [{ text: after, changed: true }],
  });
  if (a.length * b.length > WORD_TABLE_LIMIT) return whole();
  // Longest common subsequence of tokens.
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
  const left: WordSegment[] = [];
  const right: WordSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      left.push({ text: a[i]!, changed: false });
      right.push({ text: b[j]!, changed: false });
      i++;
      j++;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      left.push({ text: a[i++]!, changed: true });
    } else {
      right.push({ text: b[j++]!, changed: true });
    }
  }
  while (i < a.length) left.push({ text: a[i++]!, changed: true });
  while (j < b.length) right.push({ text: b[j++]!, changed: true });
  return { before: mergeSegments(left), after: mergeSegments(right) };
}

export interface HunkInput {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  section: string | null;
  /** Each line prefixed " ", "-" or "+". */
  lines: readonly string[];
}

export interface HunkRow {
  sign: " " | "-" | "+";
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
  /** Word-level marks, only for a removed line paired with an added one (and that one). */
  segments: WordSegment[] | null;
}

/** The rows of one hunk: line numbers, and word marks on the lines of each -/+ pair. */
export function hunkRows(hunk: HunkInput): HunkRow[] {
  const rows: HunkRow[] = [];
  let oldNumber = hunk.oldStart;
  let newNumber = hunk.newStart;
  for (const line of hunk.lines) {
    const sign = line[0] === "-" || line[0] === "+" ? line[0] : " ";
    const text = line.slice(1);
    rows.push({
      sign,
      text,
      oldNumber: sign === "+" ? null : oldNumber++,
      newNumber: sign === "-" ? null : newNumber++,
      segments: null,
    });
  }
  // A run of removed lines followed by a run of added lines: pair them in order.
  for (let i = 0; i < rows.length;) {
    if (rows[i]!.sign !== "-") {
      i++;
      continue;
    }
    let removedEnd = i;
    while (rows[removedEnd]?.sign === "-") removedEnd++;
    let addedEnd = removedEnd;
    while (rows[addedEnd]?.sign === "+") addedEnd++;
    const pairs = Math.min(removedEnd - i, addedEnd - removedEnd);
    for (let k = 0; k < pairs; k++) {
      const out = rows[i + k]!;
      const inn = rows[removedEnd + k]!;
      const words = wordSegments(out.text, inn.text);
      out.segments = words.before;
      inn.segments = words.after;
    }
    i = Math.max(addedEnd, i + 1);
  }
  return rows;
}

export type HunkItem =
  | {
      kind: "hunk";
      /** Position among the changes, for J and K. */
      index: number;
      hunk: HunkInput;
      rows: HunkRow[];
    }
  | {
      kind: "gap";
      key: string;
      /** The first folded line's number in the new text. */
      from: number;
      count: number;
      /** The folded lines when the new text is known; else they cannot be expanded. */
      lines: string[] | null;
    };

/**
 * The hunks in order with the unchanged runs between them (and before the first and after the
 * last) as folded gaps. `after` is the new text, which the folded lines are read from.
 */
export function hunkLayout(
  hunks: readonly HunkInput[],
  after: string | null,
  { complete = true }: { complete?: boolean } = {},
): HunkItem[] {
  const all = after === null ? null : after.split("\n");
  const items: HunkItem[] = [];
  const gap = (from: number, to: number) => {
    const count = to - from;
    if (count <= 0) return;
    items.push({
      kind: "gap",
      key: `gap-${from}`,
      from,
      count,
      lines: all ? all.slice(from - 1, to - 1) : null,
    });
  };
  let next = 1;
  hunks.forEach((hunk, index) => {
    gap(next, hunk.newStart);
    items.push({ kind: "hunk", index, hunk, rows: hunkRows(hunk) });
    next = hunk.newStart + hunk.newLines;
  });
  // A truncated list stops mid-text: what follows the last hunk is unknown, not unchanged.
  if (all && complete) gap(next, all.length + 1);
  return items;
}

export const HUNK_DIFF_LABELS = {
  unchanged: (count: number) =>
    `${count} unchanged ${count === 1 ? "line" : "lines"}`,
  expand: (count: number) =>
    `Show ${count} unchanged ${count === 1 ? "line" : "lines"}`,
  collapse: "Hide unchanged lines",
  added: "Added line",
  removed: "Removed line",
  hunk: (index: number, total: number) => `Change ${index + 1} of ${total}`,
  noChanges: "The two versions have identical text.",
  truncated: "Only the first part of the difference is shown.",
} as const;

function RowText({ row }: { row: HunkRow }) {
  if (!row.segments) return <>{row.text === "" ? " " : row.text}</>;
  return (
    <>
      {row.segments.map((part, index) =>
        part.changed ? (
          <mark
            key={index}
            data-word-change=""
            className={cn(
              "rounded-sm px-px text-inherit",
              row.sign === "+"
                ? "bg-success/30"
                : "bg-destructive/30 line-through decoration-destructive/60",
            )}
          >
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

/**
 * Only the changed hunks of a comparison: a header naming the hunk's section, changed lines with
 * their changed words marked, and the unchanged runs between hunks folded behind a button that
 * shows them again. `label` names the region; each hunk is `data-change-item` for J and K.
 */
export function HunkDiff({
  hunks,
  after,
  label,
  truncated = false,
  language = "yaml",
  current = -1,
}: {
  /** The hunk J and K stopped on; drawn emphasised. */
  current?: number;
  hunks: readonly HunkInput[];
  /** The new text, to show folded lines from; absent: they stay folded. */
  after: string | null;
  label: string;
  truncated?: boolean;
  language?: "yaml" | "markdown";
}) {
  const items = useMemo(
    () => hunkLayout(hunks, after, { complete: !truncated }),
    [hunks, after, truncated],
  );
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  if (hunks.length === 0)
    return (
      <Text tone="muted" role="status">
        {HUNK_DIFF_LABELS.noChanges}
      </Text>
    );
  return (
    <div
      data-slot="hunk-diff"
      data-language={language}
      role="group"
      aria-label={label}
      className="flex min-w-0 flex-col gap-2"
    >
      {items.map((item) =>
        item.kind === "gap" ? (
          <div key={item.key} data-slot="hunk-gap">
            {item.lines && open.has(item.key) ? (
              <div className="rounded-md border border-border font-mono text-meta">
                <button
                  type="button"
                  aria-expanded="true"
                  className="focus-ring w-full rounded-t-md bg-muted px-3 py-1 text-start text-muted-foreground"
                  onClick={() => toggle(item.key)}
                >
                  {HUNK_DIFF_LABELS.collapse}
                </button>
                {item.lines.map((line, k) => (
                  <div key={k} className="flex gap-2 px-3 whitespace-pre-wrap">
                    <span
                      aria-hidden="true"
                      className="w-10 shrink-0 text-end text-muted-foreground select-none"
                    >
                      {item.from + k}
                    </span>
                    <span className="min-w-0 break-all">{line || " "}</span>
                  </div>
                ))}
              </div>
            ) : (
              <button
                type="button"
                aria-expanded="false"
                disabled={item.lines === null}
                className="focus-ring w-full rounded-md border border-dashed border-border bg-muted/50 px-3 py-1 text-start text-meta text-muted-foreground"
                onClick={() => toggle(item.key)}
              >
                {"… "}
                {HUNK_DIFF_LABELS.unchanged(item.count)}
                <span className="sr-only">
                  . {HUNK_DIFF_LABELS.expand(item.count)}
                </span>
              </button>
            )}
          </div>
        ) : (
          <section
            key={`hunk-${item.index}`}
            data-slot="hunk"
            data-change-item=""
            data-change-index={item.index}
            data-current={current === item.index}
            tabIndex={-1}
            aria-label={HUNK_DIFF_LABELS.hunk(item.index, hunks.length)}
            className="focus-ring min-w-0 rounded-md border border-border data-[current=true]:border-primary data-[current=true]:shadow-ring-sm"
          >
            <p className="rounded-t-md bg-muted px-3 py-1 font-mono text-meta text-muted-foreground">
              {`@@ -${item.hunk.oldStart},${item.hunk.oldLines} +${item.hunk.newStart},${item.hunk.newLines} @@`}
              {item.hunk.section ? ` ${item.hunk.section}` : ""}
            </p>
            <div className="overflow-x-auto font-mono text-meta">
              {item.rows.map((row, k) => (
                <div
                  key={k}
                  data-line={
                    row.sign === "+"
                      ? "add"
                      : row.sign === "-"
                        ? "remove"
                        : "same"
                  }
                  className={cn(
                    "flex gap-2 px-3 whitespace-pre-wrap",
                    row.sign === "+" && "bg-success/10",
                    row.sign === "-" && "bg-destructive/10",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="w-10 shrink-0 text-end text-muted-foreground select-none"
                  >
                    {row.sign === "-" ? row.oldNumber : row.newNumber}
                  </span>
                  <span aria-hidden="true" className="w-3 shrink-0 select-none">
                    {row.sign === " " ? "" : row.sign}
                  </span>
                  {row.sign !== " " ? (
                    <span className="sr-only">
                      {row.sign === "+"
                        ? HUNK_DIFF_LABELS.added
                        : HUNK_DIFF_LABELS.removed}
                      :{" "}
                    </span>
                  ) : null}
                  <span className="min-w-0 break-all">
                    <RowText row={row} />
                  </span>
                </div>
              ))}
            </div>
          </section>
        ),
      )}
      {truncated ? (
        <Text tone="muted" role="status">
          {HUNK_DIFF_LABELS.truncated}
        </Text>
      ) : null}
    </div>
  );
}
