/**
 * DG-119 B — the label budget: how a flow's label text is cut for `labelMode: short` and what a
 * `labelMode: numbered` flow draws instead. Pure (no React, no DOM), so the cluster that is
 * drawn (`EdgeLabelCluster`), the probe ELK measures (`measureLabelCluster`) and the DOM-free
 * estimate the layout report uses (`estimateLabelCluster`) cut the same text the same way.
 *
 * `short`: whitespace-separated words fill lines of at most `SHORT_LABEL_CHARS` characters
 * (code points) greedily; a longer word is broken every `SHORT_LABEL_CHARS` characters. At most
 * `SHORT_LABEL_LINES` lines are kept; when text is left over, the last kept line ends in "…"
 * and still has at most `SHORT_LABEL_CHARS` characters. Each line is drawn on its own row and
 * never re-wrapped by CSS, so the drawn and measured lines are these lines.
 *
 * `numbered`: the label row shows a circled index (`labelIndex`, assigned by the compiler in
 * flow order, one number per distinct label text) and the legend lists the text.
 *
 * DG-234 `overview` (the simplified detail level, never written in YAML): one caps token, the
 * protocol when written, else the label, at most `OVERVIEW_TOKEN_CHARS` characters; it is drawn
 * as a one-line `short` label whose hover card holds the rest (label, protocol, schedule).
 */

/** Characters per line of a `short` label (16 × the 7 px average glyph ≈ 110 px). */
export const SHORT_LABEL_CHARS = 16;
/** Lines of a `short` label. */
export const SHORT_LABEL_LINES = 2;
/** The ellipsis that ends a cut `short` label. */
export const LABEL_ELLIPSIS = "…";
/** Diameter of a `numbered` label's circled index, CSS px (`size-4`). */
export const LABEL_INDEX_SIZE = 16;

/** DG-234: characters of an `overview` token (RS-19 rule 4: one token, at most 14). */
export const OVERVIEW_TOKEN_CHARS = 14;

/** The label modes that change what the cluster draws; `inline` is the absence of one. */
export type BudgetLabelMode = "short" | "numbered" | "overview";

export interface ShortLabel {
  lines: string[];
  /** Text was left out (the last line ends in the ellipsis). */
  truncated: boolean;
}

const chars = (text: string) => [...text];

/** `text` cut to the `short` budget. */
export function shortLabelLines(
  text: string,
  max = SHORT_LABEL_CHARS,
  maxLines = SHORT_LABEL_LINES,
): ShortLabel {
  const tokens: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const cs = chars(word);
    for (let i = 0; i < cs.length; i += max)
      tokens.push(cs.slice(i, i + max).join(""));
  }
  const lines: string[] = [];
  let line = "";
  for (const token of tokens) {
    if (line === "") line = token;
    else if (chars(line).length + 1 + chars(token).length <= max)
      line += ` ${token}`;
    else {
      lines.push(line);
      line = token;
    }
  }
  if (line !== "") lines.push(line);
  if (lines.length <= maxLines) return { lines, truncated: false };
  const kept = lines.slice(0, maxLines);
  const last = chars(kept[maxLines - 1]!);
  kept[maxLines - 1] =
    (last.length + 1 <= max ? last : last.slice(0, max - 1))
      .join("")
      .trimEnd() + LABEL_ELLIPSIS;
  return { lines: kept, truncated: true };
}

/** The fields of a flow's edge data the label budget reads. */
export interface BudgetLabelData {
  label?: string;
  labelMode?: BudgetLabelMode;
  labelIndex?: number;
  /** DG-234: read by `overview` only (its token, and its hover text). */
  protocol?: string;
  schedule?: string;
}

/** DG-234: an `overview` flow's one caps token, or "" when it has neither protocol nor label. */
export function overviewToken(data: BudgetLabelData): string {
  const text = (data.protocol?.trim() || data.label?.trim() || "")
    .replace(/\s+/g, " ")
    .toUpperCase();
  const cs = chars(text);
  return cs.length <= OVERVIEW_TOKEN_CHARS
    ? text
    : cs
        .slice(0, OVERVIEW_TOKEN_CHARS - 1)
        .join("")
        .trimEnd() + LABEL_ELLIPSIS;
}

/** DG-234: what an `overview` flow's hover card says: every written part of its annotation. */
export function overviewDetail(data: BudgetLabelData): string {
  return [data.label, data.protocol, data.schedule]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" · ");
}

/** What the label row draws in place of the whole text, or `undefined` for `inline`. */
export type LabelBudget =
  | { mode: "short"; lines: string[]; truncated: boolean; full: string }
  | { mode: "numbered"; index: number; full: string };

export function labelBudget(data: BudgetLabelData): LabelBudget | undefined {
  if (data.labelMode === "overview") {
    const token = overviewToken(data);
    if (!token) return undefined;
    const full = overviewDetail(data);
    return { mode: "short", lines: [token], truncated: full !== token, full };
  }
  const full = data.label;
  if (!full) return undefined;
  if (data.labelMode === "short") {
    const short = shortLabelLines(full);
    // Only whitespace: nothing to cut, drawn as written.
    return short.lines.length > 0
      ? { mode: "short", ...short, full }
      : undefined;
  }
  if (data.labelMode === "numbered" && data.labelIndex !== undefined)
    return { mode: "numbered", index: data.labelIndex, full };
  return undefined;
}

/** A numbered label's legend line. */
export interface NumberedLabel {
  index: number;
  label: string;
}
