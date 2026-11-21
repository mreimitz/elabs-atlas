/**
 * DG-247: the Web layout engine (RS-20 contract §5). Every block gets a track from the role
 * table (`ROLE_TRACKS`), then the rhythm rules run over the top-level blocks in order:
 *
 * - R1: a breakout (`wide`/`full`) right after another breakout gets one extra gap step.
 * - R2: the third consecutive breakout with no body block between is demoted one track
 *   (`full`→`wide`, `wide`→`body`). Exempt: a gallery (its figures stay together), a column
 *   block (DG-372, RS-33 spike F1: demoted to the 608 px text track it drew two 280 px columns)
 *   and a table, chart or data table that is wide because of its own content (demoting it would
 *   make it scroll); an exempt block keeps its track and the report says `exempt: true`.
 * - R3 never fires: it pushed one margin block below another. DG-372 keeps that behaviour with
 *   the margin track back; lane groups replace it (DG-374).
 * - R4: a column grid with a figure-only column stacks that column first (`figureFirst`).
 *
 * The rule of a table assignment is `table`, or `table[fact>n]` when a measured fact chose the
 * key. A block the table puts in the margin (an aside, a margin callout, the footnotes) takes
 * the margin track only when the frame has a lane (`lane`, DG-372; `reader-frame.ts`); without
 * one it falls back to the body and is drawn as a note in the text column (DG-253). Every
 * assignment and every rule firing is written to the report.
 */
import {
  BREAKOUTS,
  OUT_OF_FLOW,
  PRINT_FORMS,
  ROLE_TRACKS,
  type WebTrack,
} from "./role-tracks";
import type { WebBlock } from "./web-blocks";

/** The container the layout is for. */
export interface WebLayoutOptions {
  /** At or above the wide breakpoint (64rem): `@wide` keys apply. */
  wide?: boolean;
  /** DG-372: the frame has a lane (`hasLane`), so the margin track exists. */
  lane?: boolean;
}

/** The rule that placed a block: the role table (with the condition that matched), R1–R4, or a fallback. */
export type WebRule = string;

/** Where one block goes and why. */
export interface WebPlacement {
  block: string;
  role: string;
  offset: number;
  track: WebTrack;
  /** The last rule that applied to the block. */
  rule: WebRule;
  /** `heroDek`, `opener`, `figureFirst`, `long`: what the renderer draws differently. */
  flags: string[];
  /** R1: one extra gap step before this block. */
  gap?: true;
  /** R2 fired but the block is exempt. */
  exempt?: true;
  /** The placed children of a full-track container. */
  children?: WebPlacement[];
}

/** One line of the layout report: an assignment or a rule firing. */
export interface WebReportEntry {
  block: string;
  role: string;
  track: WebTrack;
  rule: WebRule;
  exempt?: true;
}

export interface WebLayout {
  placements: WebPlacement[];
  report: WebReportEntry[];
}

/** The marks the renderer draws; the others only steer the role table. */
const FLAGS = ["heroDek", "opener", "figureFirst", "long"];

interface TableKey<T = WebTrack> {
  track: T;
  alternatives: string[][] | null;
  wideOnly: boolean;
}

/** A table in the role table's key syntax, per role, in table order (`track:` keys skipped). */
function readTable<T>(table: Record<string, T>): Map<string, TableKey<T>[]> {
  const keys = new Map<string, TableKey<T>[]>();
  for (const [key, track] of Object.entries(table)) {
    if (key.startsWith("track:")) continue;
    const match = /^([A-Za-z]+)(?:\[(.+)\])?(@wide)?$/.exec(key);
    if (!match) throw new Error(`Bad role table key: ${key}`);
    const [, role, condition, wide] = match;
    const list = keys.get(role!) ?? [];
    list.push({
      track,
      alternatives: condition
        ? condition
            .split("||")
            .map((alt) => alt.split(",").map((part) => part.trim()))
        : null,
      wideOnly: Boolean(wide),
    });
    keys.set(role!, list);
  }
  return keys;
}

/** The role table, per role, in table order; built once. */
const KEYS: ReadonlyMap<string, TableKey[]> = readTable<WebTrack>(ROLE_TRACKS);
/** DG-249: the print mapping, read the same way. */
const PRINT_KEYS = readTable<string>(PRINT_FORMS);

function holds(part: string, block: WebBlock): boolean {
  const compare = /^(\w+)\s*(>=|<=|>|<|=)\s*(.+)$/.exec(part);
  if (!compare) return block.marks.includes(part);
  const [, name, op, raw] = compare as unknown as [
    string,
    string,
    string,
    string,
  ];
  if (op === "=") return block.attributes[name] === raw;
  const value = block.facts[name];
  const limit = Number(raw);
  if (value === undefined || !Number.isFinite(limit)) return false;
  return op === ">="
    ? value >= limit
    : op === "<="
      ? value <= limit
      : op === ">"
        ? value > limit
        : value < limit;
}

/** The role table's track for `block`, and the key (with the alternative) that gave it. */
function fromTable(
  block: WebBlock,
  options: WebLayoutOptions,
): { track: WebTrack; rule: WebRule } {
  let found: { track: WebTrack; rule: WebRule } | null = null;
  for (const key of KEYS.get(block.role) ?? []) {
    if (key.wideOnly && !options.wide) continue;
    if (!key.alternatives) {
      found = { track: key.track, rule: "table" };
      continue;
    }
    const alternative = key.alternatives.find((parts) =>
      parts.every((part) => holds(part, block)),
    );
    if (!alternative) continue;
    // A measured fact is not visible in the text, so the rule names it (`table[avgCell>60]`);
    // a key chosen by an attribute or a mark is plain `table`.
    const measured = alternative.filter((part) => /[<>]/.test(part));
    found = {
      track: key.track,
      rule: measured.length ? `table[${measured.join(",")}]` : "table",
    };
  }
  return found ?? { track: "body", rule: "fallback" };
}

/**
 * DG-249 (RS-20 contract §7): how `block` prints: the last print-mapping key of its role that
 * holds, else the mapping of `track` (its Web track), else the track's name.
 */
export function printFormOf(block: WebBlock, track: WebTrack): string {
  let found: string | null = null;
  for (const key of PRINT_KEYS.get(block.role) ?? [])
    if (
      !key.alternatives ||
      key.alternatives.some((parts) =>
        parts.every((part) => holds(part, block)),
      )
    )
      found = key.track;
  return (
    found ?? (PRINT_FORMS as Record<string, string>)[`track:${track}`] ?? track
  );
}

/** DG-252: the figure sequence forms a gallery prints in (RS-20 contract §7). */
export type GalleryPrintForm = "sheet" | "feature" | "sequence" | "adaptive";

/**
 * DG-252: the form a gallery with these attributes prints in: by style, `pages=` overriding it.
 * `adaptive` (a strip's default) is laid out as `feature` and becomes `sequence` when a panel
 * is taller than `ADAPTIVE_PANEL_SHARE` of the page's content height (`paged-layout.ts`).
 */
export function galleryPrintForm(
  attributes: Record<string, string>,
): GalleryPrintForm {
  const form = printFormOf(
    {
      id: "gallery",
      role: "gallery",
      offset: 0,
      attributes,
      facts: {},
      marks: [],
      children: [],
    },
    "wide",
  ).split(" ")[0];
  return form === "feature" || form === "sequence" || form === "adaptive"
    ? form
    : "sheet";
}

/** DG-252: an adaptive gallery prints one figure per page once a panel is taller than this. */
export const ADAPTIVE_PANEL_SHARE = 0.55;

/**
 * DG-252: whether an adaptive gallery prints one figure per page: a laid-out panel is taller
 * than `ADAPTIVE_PANEL_SHARE` of the page's content height.
 */
export function adaptiveNeedsSequence(
  panelHeights: readonly number[],
  pageContentHeight: number,
): boolean {
  return (
    pageContentHeight > 0 &&
    panelHeights.some((h) => h > ADAPTIVE_PANEL_SHARE * pageContentHeight)
  );
}

function place(
  block: WebBlock,
  options: WebLayoutOptions,
  report: WebReportEntry[],
): WebPlacement {
  const { track, rule } = fromTable(block, options);
  const placement: WebPlacement = {
    block: block.id,
    role: block.role,
    offset: block.offset,
    track,
    rule,
    flags: block.marks.filter((m) => FLAGS.includes(m)),
  };
  report.push({ block: block.id, role: block.role, track, rule });
  // DG-253: without a lane there is no margin track (DG-372: with one there is).
  if (track === "margin" && !options.lane) {
    placement.track = "body";
    placement.rule = "fallback";
    report.push({
      block: block.id,
      role: block.role,
      track: "body",
      rule: "fallback",
    });
  }
  if (placement.flags.includes("figureFirst")) {
    placement.rule = "R4";
    report.push({
      block: block.id,
      role: block.role,
      track: placement.track,
      rule: "R4",
    });
  }
  // DG-252: a gallery's items are drawn by the gallery, never placed on tracks of their own.
  if (placement.track === "full" && block.role !== "gallery")
    placement.children = block.children.map((child) =>
      place(
        { ...child, marks: [...child.marks, "inside full"] },
        options,
        report,
      ),
    );
  return placement;
}

/** Whether R2 leaves the block where the table put it. */
const exemptFromR2 = (p: WebPlacement) =>
  p.role === "gallery" ||
  p.role === "columns" ||
  (["table", "chart", "datatable"].includes(p.role) &&
    p.rule.startsWith("table["));

const DEMOTE: Partial<Record<WebTrack, WebTrack>> = {
  full: "wide",
  wide: "body",
};

/** Places every block of a body (from `readWebBody`) for a container described by `options`. */
export function layoutWebBody(
  blocks: readonly WebBlock[],
  options: WebLayoutOptions = {},
): WebLayout {
  const report: WebReportEntry[] = [];
  const placements = blocks.map((block) => place(block, options, report));
  let run = 0;
  let previous: WebPlacement | null = null;
  for (const p of placements) {
    if (OUT_OF_FLOW.has(p.track)) continue;
    const fire = (rule: WebRule, extra: Partial<WebReportEntry> = {}) => {
      p.rule = rule;
      report.push({
        block: p.block,
        role: p.role,
        track: p.track,
        rule,
        ...extra,
      });
    };
    if (BREAKOUTS.has(p.track)) {
      if (run >= 2) {
        if (exemptFromR2(p)) {
          p.exempt = true;
          fire("R2", { exempt: true });
        } else {
          p.track = DEMOTE[p.track] ?? p.track;
          fire("R2");
        }
      }
      run = BREAKOUTS.has(p.track) ? run + 1 : 0;
      if (BREAKOUTS.has(p.track) && previous && BREAKOUTS.has(previous.track)) {
        p.gap = true;
        // R1 widens the gap; it never outranks R2 as the rule that placed the block.
        if (p.rule === "R2")
          report.push({
            block: p.block,
            role: p.role,
            track: p.track,
            rule: "R1",
          });
        else fire("R1");
      }
    } else {
      run = 0;
    }
    previous = p;
  }
  return { placements, report };
}
