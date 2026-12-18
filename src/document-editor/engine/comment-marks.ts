/**
 * DG-208 — where a document comment sits in the visual editor, and where a thread's anchor is
 * found again. React-free, so the tests run it on a real editor under jsdom; the page draws
 * the marks (`src/comments/document-comments.tsx`) from the ranges this module returns, and
 * nothing here writes to the document: the Markdown stays exactly as it was.
 *
 * - A block is a heading's section, named by its `{#id}` (`server/managed/document-sections.mjs`):
 *   from the heading to the next heading of any level, or to the end. A heading without an id
 *   ends the section before it and starts none. The text before the first heading (the whole
 *   body without one) is the opening section, `OPENING_BLOCK_ID` (owner decision 2026-10-27:
 *   commentable without a heading or an id added to the file), while it holds words, a chart
 *   or a figure.
 * - A text anchor's quote is found by its words, as the server finds it (`normalizeQuote`):
 *   letters and digits, lower-cased, every other run one space. Its prefix and suffix break
 *   ties between repeated quotes; with none matching, the first one counts.
 * - A chart anchor names its chart by the chart's hidden name, its `id` (DG-268, owner decision
 *   2026-11-02), or for a chart without one by its place among the section's charts, and a
 *   chart part by its CSV names (`anchoredChart`); an anchor written before DG-268 is on the
 *   first chart in the section that has the part. An embed anchor names a figure or a placed
 *   chart (`::chart-asset`, DG-557) by its `ws/` reference, the chart's part by the names it
 *   shows.
 * - `commentMarksPlugin` reports the editor's view on every change (so the page measures the
 *   marks again) and binds Cmd/Ctrl+Alt+M on a text selection (`isCommentKey`), in Edit and
 *   View mode alike (owner decision 2026-10-27; it replaces Shift+C for documents).
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { documentReferenceOf } from "../../../server/managed/document-references.mjs";
import {
  normalizeQuote,
  OPENING_BLOCK_ID,
} from "../../../server/managed/document-sections.mjs";
import {
  anchoredChart,
  chartNaming,
  type DocumentAnchor,
} from "../../comments/model";
import type {
  ContextTarget,
  DocumentRange,
} from "../../interaction/context-targets";
import {
  chartModelOf,
  DOCUMENT_TARGET_LABELS,
  FIGURE_DIRECTIVES,
  PLACED_CHART,
  shortText,
} from "../../interaction/document-targets";
import { directiveNameOf } from "../block-names";

/** The server's limits (`DOCUMENT_ANCHOR_LIMITS`), in code points. */
export const COMMENT_ANCHOR_LIMITS = {
  quoteChars: 1000,
  contextChars: 64,
} as const;

export interface DocumentSection extends DocumentRange {
  /** The heading's `{#id}`, or `OPENING_BLOCK_ID` for the text before the first heading. */
  id: string;
  /** The heading's text, for a block thread's header ("" for the opening section). */
  title: string;
}

/** A block thread's header on the text before the first heading. */
export const OPENING_SECTION_LABEL = "Opening text";

/** Whether `from`..`to` holds what the server counts in a block: words, a chart or a figure. */
function holdsContent(doc: ProseNode, from: number, to: number): boolean {
  if (to <= from) return false;
  if (normalizeQuote(readText(doc, from, to)) !== "") return true;
  let found = false;
  doc.nodesBetween(from, to, (node) => {
    if (found) return false;
    if (chartModelOf(node) || embedRefOf(node) !== null) found = true;
    return !found;
  });
  return found;
}

/** The sections of `doc` in reading order (the first section of a repeated id only). */
export function documentSections(doc: ProseNode): DocumentSection[] {
  const headings: { pos: number; id: string | null; title: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return true;
    const id = node.attrs.atlasId;
    headings.push({
      pos,
      id: typeof id === "string" && id !== "" ? id : null,
      title: node.textContent,
    });
    return false;
  });
  const seen = new Set<string>();
  const sections: DocumentSection[] = [];
  const openingEnd = headings[0]?.pos ?? doc.content.size;
  if (holdsContent(doc, 0, openingEnd))
    sections.push({ id: OPENING_BLOCK_ID, title: "", from: 0, to: openingEnd });
  headings.forEach((heading, index) => {
    if (heading.id === null || seen.has(heading.id)) return;
    seen.add(heading.id);
    sections.push({
      id: heading.id,
      title: heading.title,
      from: heading.pos,
      to: headings[index + 1]?.pos ?? doc.content.size,
    });
  });
  return sections;
}

/** The section a position is in, or null outside every section. */
export function sectionAt(doc: ProseNode, pos: number): DocumentSection | null {
  return (
    documentSections(doc).find(
      (section) => pos >= section.from && pos < section.to,
    ) ?? null
  );
}

export function sectionOf(doc: ProseNode, id: string): DocumentSection | null {
  return documentSections(doc).find((section) => section.id === id) ?? null;
}

/** The text a picture stands for inside a run of text: its description, as the server reads it. */
function leafText(node: ProseNode): string {
  const alt = node.attrs?.alt;
  return typeof alt === "string" && alt !== "" ? ` ${alt} ` : " ";
}

/** The text between two positions as a reader sees it (blocks apart, pictures by their description). */
export function readText(doc: ProseNode, from: number, to: number): string {
  return doc.textBetween(from, to, " ", leafText);
}

/**
 * The normalized words between `from` and `to`, with the document range each character came
 * from (`from[i]` to `to[i]`), so a quote found in the words maps back to a range.
 */
export function textIndex(
  doc: ProseNode,
  from: number,
  to: number,
): { text: string; from: number[]; to: number[] } {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  const space = (at: number) => {
    if (text === "" || text.endsWith(" ")) return;
    text += " ";
    starts.push(at);
    ends.push(at);
  };
  const letters = (chars: string, at: number, end: number) => {
    for (const char of chars) {
      if (/[\p{L}\p{N}]/u.test(char)) {
        // One entry per UTF-16 unit, as `indexOf` counts.
        const lower = char.normalize("NFC").toLowerCase();
        text += lower;
        for (let unit = 0; unit < lower.length; unit += 1) {
          starts.push(at);
          ends.push(end);
        }
      } else space(at);
    }
  };
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText) {
      const value = node.text ?? "";
      let at = pos;
      for (const char of value) {
        const next = at + char.length;
        if (next > from && at < to) letters(char, at, next);
        at = next;
      }
      return false;
    }
    if (node.isBlock) {
      space(Math.max(pos, from));
      return true;
    }
    if (node.isLeaf) {
      space(pos);
      const alt = node.attrs?.alt;
      if (typeof alt === "string") letters(alt, pos, pos + node.nodeSize);
      space(pos + node.nodeSize);
    }
    return true;
  });
  return { text, from: starts, to: ends };
}

/** The last (or first) `count` code points of a text. */
const lastChars = (text: string, count: number) =>
  [...text].slice(-count).join("");
const firstChars = (text: string, count: number) =>
  [...text].slice(0, count).join("");

/**
 * Where a quote is in a section: the occurrence whose words before and after match the
 * prefix and suffix best (the first on a tie), or null when the quote is not there.
 */
export function locateQuote(
  doc: ProseNode,
  section: DocumentRange,
  anchor: { quote: string; prefix?: string; suffix?: string },
): DocumentRange | null {
  const wanted = normalizeQuote(anchor.quote);
  if (wanted === "") return null;
  const index = textIndex(doc, section.from, section.to);
  const before = anchor.prefix ? normalizeQuote(anchor.prefix) : "";
  const after = anchor.suffix ? normalizeQuote(anchor.suffix) : "";
  let best: { at: number; score: number } | null = null;
  for (
    let at = index.text.indexOf(wanted);
    at >= 0;
    at = index.text.indexOf(wanted, at + 1)
  ) {
    const score =
      (before !== "" && index.text.slice(0, at).trimEnd().endsWith(before)
        ? 1
        : 0) +
      (after !== "" &&
      index.text
        .slice(at + wanted.length)
        .trimStart()
        .startsWith(after)
        ? 1
        : 0);
    if (!best || score > best.score) best = { at, score };
  }
  if (!best) return null;
  return {
    from: index.from[best.at]!,
    to: index.to[best.at + wanted.length - 1]!,
  };
}

/**
 * The text anchor of a selection: the passage inside the section it starts in (a selection
 * that runs past the section is cut at its end), with up to 64 characters of the text around
 * it. Null outside every section, or when the passage has no words.
 */
export function anchorOfSelection(
  doc: ProseNode,
  range: DocumentRange,
): { anchor: DocumentAnchor; section: DocumentSection } | null {
  const sections = documentSections(doc);
  const section =
    sections.find((s) => range.from >= s.from && range.from < s.to) ??
    sections.find((s) => s.from > range.from && s.from < range.to) ??
    null;
  if (!section) return null;
  const from = Math.max(range.from, section.from);
  const to = Math.min(range.to, section.to);
  if (to <= from) return null;
  const quote = firstChars(
    readText(doc, from, to).trim(),
    COMMENT_ANCHOR_LIMITS.quoteChars,
  );
  if (normalizeQuote(quote) === "") return null;
  const prefix = lastChars(
    readText(doc, section.from, from).replace(/\s+$/u, " "),
    COMMENT_ANCHOR_LIMITS.contextChars,
  ).replace(/\0/g, "");
  const suffix = firstChars(
    readText(doc, to, section.to).replace(/^\s+/u, " "),
    COMMENT_ANCHOR_LIMITS.contextChars,
  ).replace(/\0/g, "");
  return {
    anchor: {
      kind: "text",
      blockId: section.id,
      quote: quote.replace(/\0/g, ""),
      ...(prefix.trim() ? { prefix } : {}),
      ...(suffix.trim() ? { suffix } : {}),
    },
    section,
  };
}

/** A block thread's header: the section's heading, as DG-206 names a heading block. */
export function sectionLabel(section: DocumentSection): string {
  if (section.id === OPENING_BLOCK_ID) return OPENING_SECTION_LABEL;
  const text = shortText(section.title);
  return text ? `Section${DOCUMENT_TARGET_LABELS.separator}${text}` : "Section";
}

function refOf(
  node: ProseNode,
  embeds: (directive: string) => boolean,
): string | null {
  const name = directiveNameOf(node);
  if (name === null || !embeds(name)) return null;
  const ref = (node.attrs.attributes as Record<string, unknown> | undefined)
    ?.ref;
  return typeof ref === "string" ? ref : null;
}

const figureRefOf = (node: ProseNode) =>
  refOf(node, (name) => FIGURE_DIRECTIVES.has(name));

/** The reference of what an embed anchor can be on: a figure or a placed chart. */
const embedRefOf = (node: ProseNode) =>
  refOf(node, (name) => name === PLACED_CHART || FIGURE_DIRECTIVES.has(name));

/** The `ws/` reference of the saved chart placed at `pos`, or null when none is there. */
function placedChartAt(doc: ProseNode, pos: number): string | null {
  const node = doc.nodeAt(pos);
  const ref = node && refOf(node, (name) => name === PLACED_CHART);
  return ref && documentReferenceOf(ref)?.form === "ws" ? ref : null;
}

/** The `ws/` figure reference a document target names, or null (a catalog part, no figure). */
export function figureDocumentId(target: ContextTarget): string | null {
  if (target.kind !== "figure" || !target.ref) return null;
  const ref = documentReferenceOf(target.ref);
  return ref?.form === "ws" ? ref.documentId : null;
}

/**
 * The anchor a DG-206 document target puts a new thread on: a selection's passage, a block's
 * section, a chart (or one of its parts), an embedded figure's placement; null where it holds
 * none (outside every section, a figure that is not a `ws/` reference).
 */
export function anchorOfDocumentTarget(
  doc: ProseNode,
  target: ContextTarget,
): { anchor: DocumentAnchor; label: string } | null {
  if (!target.range) return null;
  if (target.kind === "selection") {
    const found = anchorOfSelection(doc, target.range);
    return found ? { anchor: found.anchor, label: target.label } : null;
  }
  const section = sectionAt(doc, target.range.from);
  if (!section) return null;
  const part = {
    ...(target.series ? { series: target.series } : {}),
    ...(target.category !== undefined ? { category: target.category } : {}),
  };
  if (target.kind === "chart-part" || target.kind === "block") {
    const ref = placedChartAt(doc, target.range.from);
    if (ref !== null)
      return {
        anchor: { kind: "embed", blockId: section.id, ref, ...part },
        label: target.label,
      };
  }
  if (target.kind === "chart-part") {
    const naming = chartNamingAt(doc, section, target.range.from);
    if (!naming) return null;
    return {
      anchor: {
        kind: "chart",
        blockId: section.id,
        ...naming,
        ...part,
      },
      label: target.label,
    };
  }
  if (target.kind === "figure") {
    if (figureDocumentId(target) === null || !target.ref) return null;
    return {
      anchor: { kind: "embed", blockId: section.id, ref: target.ref },
      label: target.label,
    };
  }
  if (target.kind !== "block") return null;
  const naming = chartNamingAt(doc, section, target.range.from);
  if (naming)
    return {
      anchor: { kind: "chart", blockId: section.id, ...naming },
      label: target.label,
    };
  return {
    anchor: { kind: "block", blockId: section.id },
    label: sectionLabel(section),
  };
}

/** Where a thread's anchor is in the editor, for its mark. */
export type LocatedAnchor =
  /** A passage of text. */
  | { kind: "text"; from: number; to: number }
  /** A whole section (a block thread, or a text thread whose passage is not found). */
  | { kind: "section"; from: number; to: number }
  /** A chart or a figure: the block drawn by its own view, at `pos`. */
  | { kind: "node"; pos: number; series?: string; category?: string };

/** The blocks of a section that `match` names, in order. */
function nodesIn(
  doc: ProseNode,
  section: DocumentRange,
  match: (node: ProseNode) => boolean,
): number[] {
  const found: number[] = [];
  doc.nodesBetween(section.from, section.to, (node, pos) => {
    if (pos < section.from) return true;
    if (match(node)) {
      found.push(pos);
      return false;
    }
    return !node.isAtom;
  });
  return found;
}

/** How a new anchor names the chart at `pos` in `section` (DG-268), or null when none is there. */
function chartNamingAt(doc: ProseNode, section: DocumentRange, pos: number) {
  const charts = nodesIn(doc, section, (node) => chartModelOf(node) !== null);
  const place = charts.indexOf(pos);
  const node = doc.nodeAt(pos);
  const model = node ? chartModelOf(node) : null;
  return place < 0 || !model ? null : chartNaming(model.id, place + 1);
}

/** Where `anchor` is in `doc` now, or null when its block (or its chart, its figure) is gone. */
export function locateDocumentAnchor(
  doc: ProseNode,
  anchor: DocumentAnchor,
): LocatedAnchor | null {
  const section = sectionOf(doc, anchor.blockId);
  if (!section) return null;
  const part = {
    ...("series" in anchor && anchor.series !== undefined
      ? { series: anchor.series }
      : {}),
    ...("category" in anchor && anchor.category !== undefined
      ? { category: anchor.category }
      : {}),
  };
  if (anchor.kind === "text") {
    const found = locateQuote(doc, section, anchor);
    return found
      ? { kind: "text", ...found }
      : { kind: "section", from: section.from, to: section.to };
  }
  if (anchor.kind === "block")
    return { kind: "section", from: section.from, to: section.to };
  if (anchor.kind === "chart") {
    const charts = nodesIn(doc, section, (node) => chartModelOf(node) !== null);
    const pos = anchoredChart(charts, anchor, (at) =>
      chartModelOf(doc.nodeAt(at)!)!,
    );
    return pos === undefined ? null : { kind: "node", pos, ...part };
  }
  const [pos] = nodesIn(
    doc,
    section,
    (node) => embedRefOf(node) === anchor.ref,
  );
  return pos === undefined ? null : { kind: "node", pos, ...part };
}

/** The embedded `ws/` figures of a document: each one's position, reference and asset id. */
export function documentFigures(
  doc: ProseNode,
): { pos: number; ref: string; documentId: string }[] {
  const found: { pos: number; ref: string; documentId: string }[] = [];
  doc.descendants((node, pos) => {
    const ref = figureRefOf(node);
    if (ref === null) return !node.isAtom;
    const parsed = documentReferenceOf(ref);
    if (parsed?.form === "ws")
      found.push({ pos, ref, documentId: parsed.documentId });
    return false;
  });
  return found;
}

export const COMMENT_MARKS_KEY = new PluginKey("atlas-comment-marks");

export interface CommentMarksOptions {
  /**
   * The editor's view after every change, for measuring the marks; `null` when it goes, with
   * the view that went (a remounted editor's new view may already be reported).
   */
  onView?(view: EditorView | null, gone?: EditorView): void;
  /**
   * Cmd/Ctrl+Alt+M on a text selection, whether or not the editor can be typed in; true when
   * it opened the composer.
   */
  onCommentKey?(view: EditorView, state: EditorState): boolean;
}

/**
 * Whether a key press is the document comment shortcut, Cmd+Option+M on macOS and Ctrl+Alt+M
 * elsewhere. Read by `code`: Option changes `key` on macOS (Option+M types "µ").
 */
export function isCommentKey(event: {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    event.code === "KeyM" &&
    event.altKey &&
    !event.shiftKey &&
    (event.metaKey || event.ctrlKey) &&
    !(event.metaKey && event.ctrlKey)
  );
}

/** The plugin the page passes through the editor's `plugins`: it reports, it never writes. */
export function commentMarksPlugin(options: CommentMarksOptions): Plugin {
  return new Plugin({
    key: COMMENT_MARKS_KEY,
    props: {
      handleKeyDown(view, event) {
        if (!isCommentKey(event) || view.state.selection.empty) return false;
        const handled = options.onCommentKey?.(view, view.state) ?? false;
        if (handled) event.preventDefault();
        return handled;
      },
    },
    view(view) {
      options.onView?.(view);
      return {
        update: (next) => options.onView?.(next),
        destroy: () => options.onView?.(null, view),
      };
    },
  });
}
