/**
 * DG-158: the remark side of the visual editor's pipeline, the parts the stock presets lack.
 *
 * - Block directives (`::name`, `:::name` … `:::`) parse and serialize; the inline `:word`
 *   text directive is left out on purpose, so a colon in prose stays prose (the shared grammar
 *   in `server/managed/document-references.mjs` reads block directives only).
 * - DG-194: the one text directive the editor reads is the highlight, `:mark[text]`. Only a
 *   colon followed by `mark[` starts one, so `10:30` or `note:value` stay prose; a literal
 *   `:mark[` typed as text is written escaped (`\:mark[`) so it does not turn into one.
 * - A heading's trailing `{#id}` (the grammar's heading id) becomes `data.atlasId` on the
 *   heading node instead of text, and is written back at the end of the heading. The editor
 *   never invents an id; one the author or the server wrote survives every edit of the text.
 */
import {
  directiveFromMarkdown,
  directiveToMarkdown,
} from "mdast-util-directive";
import { directive } from "micromark-extension-directive";

/** The mdast shape this module reads (no `@types/mdast` needed for it). */
export interface MdNode {
  type: string;
  value?: string;
  depth?: number;
  data?: Record<string, unknown>;
  children?: MdNode[];
}

/** What a unified processor gives a plugin: its data bag. */
interface ProcessorLike {
  data(): Record<string, unknown[] | undefined>;
}

/** `[a-z][a-z0-9-]{0,63}` at the end of the heading text, as the grammar reads it. */
const TRAILING_ID = /\s*\{#([a-z][a-z0-9-]{0,63})\}\s*$/;

/** The micromark shapes this module reads (no `micromark-util-types` needed for them). */
type Code = number | null;
type State = (code: Code) => State | undefined;
interface Effects {
  enter(type: string): unknown;
  exit(type: string): unknown;
  consume(code: Code): void;
  check(construct: Construct, ok: State, nok: State): State;
}
interface Construct {
  name?: string;
  partial?: boolean;
  previous?: (this: unknown, code: Code) => boolean;
  tokenize: (this: unknown, effects: Effects, ok: State, nok: State) => State;
}

/**
 * The text directives the editor reads, each opening as character codes: the highlight and,
 * DG-596, the value `:value[` and the calculation `:calc[`.
 */
const OPENINGS = [":mark[", ":value[", ":calc["].map((text) =>
  Array.from(text, (ch) => ch.charCodeAt(0)),
);

const BACKSLASH = 92;
const OPEN_BRACKET = 91;
const CLOSE_BRACKET = 93;

/**
 * Looks ahead for `:mark[` and the `]` that closes it on the same line (brackets balanced, `\]`
 * skipped), so an unclosed `:mark[` stays prose instead of turning into an empty highlight. Keeps no token (it
 * runs inside `effects.check`).
 */
const markAhead: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    let index = 0;
    let open = OPENINGS;
    let depth = 0;
    let escaped = false;
    const label: State = (code) => {
      // The end of the text, or a line ending (micromark's codes -5..-3): no highlight.
      if (code === null || code < -2) return nok(code);
      effects.consume(code);
      if (escaped) escaped = false;
      else if (code === BACKSLASH) escaped = true;
      else if (code === OPEN_BRACKET) depth += 1;
      else if (code === CLOSE_BRACKET) {
        if (depth === 0) {
          effects.exit("atlasMarkAhead");
          return ok;
        }
        depth -= 1;
      }
      return label;
    };
    const step: State = (code) => {
      if (open.some((word) => word.length === index)) return label(code);
      open = open.filter((word) => word[index] === code);
      if (open.length === 0) return nok(code);
      index += 1;
      effects.consume(code);
      return step;
    };
    return (code) => {
      effects.enter("atlasMarkAhead");
      return step(code);
    };
  },
};

/** The text directive construct, started only by `:mark[`. */
function markTextConstruct(text: Construct): Construct {
  return {
    name: "atlasMarkText",
    ...(text.previous ? { previous: text.previous } : {}),
    tokenize(effects, ok, nok) {
      return effects.check(
        markAhead,
        text.tokenize.call(this, effects, ok, nok),
        nok,
      );
    },
  };
}

/** remark plugin: block directives in and out, and the `:mark[text]` highlight. */
export function remarkAtlasDirectives(this: ProcessorLike) {
  const data = this.data();
  const micromark = (data.micromarkExtensions ??= []);
  const from = (data.fromMarkdownExtensions ??= []);
  const to = (data.toMarkdownExtensions ??= []);
  const syntax = directive() as unknown as {
    flow: unknown;
    text: Record<number, Construct>;
  };
  micromark.push({
    flow: syntax.flow,
    text: { 58: markTextConstruct(syntax.text[58]!) },
  });
  from.push(directiveFromMarkdown());
  // DG-268: a chart's `id` is written `id="…"`, as the grammar reads it, not as the `#…` shortcut.
  const serializer = directiveToMarkdown({ preferShortcut: false });
  // The text-directive escape rule would write `word\:Word` for every inline colon; only the
  // highlight's own opening needs it.
  serializer.unsafe = [
    ...(serializer.unsafe ?? []).filter(
      (rule) =>
        !(
          rule.character === ":" &&
          rule.inConstruct !== undefined &&
          !rule.atBreak
        ),
    ),
    { character: ":", after: "(?:mark|value|calc)\\[" },
  ];
  to.push(serializer);
  return liftFormulaSources;
}

/** The node shape with a position, as the transformer reads it. */
interface PositionedNode extends MdNode {
  name?: string;
  position?: { start?: { offset?: number }; end?: { offset?: number } };
}

/**
 * DG-596: a `:value` or `:calc` is written back exactly as the author typed it, so its source
 * text (from the parser's offsets) is kept on `data.source`; the stock serializer would escape
 * the `*` of a formula.
 */
function liftFormulaSources(tree: MdNode, file: { value?: unknown }) {
  const text = typeof file?.value === "string" ? file.value : null;
  if (text === null) return;
  const walk = (node: PositionedNode) => {
    if (
      node.type === "textDirective" &&
      (node.name === "value" || node.name === "calc")
    ) {
      const from = node.position?.start?.offset;
      const to = node.position?.end?.offset;
      if (typeof from === "number" && typeof to === "number")
        node.data = { ...(node.data ?? {}), source: text.slice(from, to) };
      return;
    }
    (node.children as PositionedNode[] | undefined)?.forEach(walk);
  };
  walk(tree);
}

/** The heading id the grammar reads from `text`, and the text without it. */
export function splitHeadingId(text: string): {
  text: string;
  id: string | null;
} {
  const match = TRAILING_ID.exec(text);
  if (!match) return { text, id: null };
  return { text: text.slice(0, match.index), id: match[1]! };
}

/** Lifts every heading's trailing `{#id}` in `tree` into its `data.atlasId`; returns the tree. */
export function liftHeadingIds<T extends MdNode>(tree: T): T {
  const walk = (node: MdNode) => {
    if (node.type === "heading" && node.children) {
      const last = node.children.at(-1);
      if (last && last.type === "text" && typeof last.value === "string") {
        const { text, id } = splitHeadingId(last.value);
        if (id !== null) {
          last.value = text;
          if (text === "") node.children.pop();
          node.data = { ...(node.data ?? {}), atlasId: id };
        }
      }
      return;
    }
    node.children?.forEach(walk);
  };
  walk(tree);
  return tree;
}

/** remark plugin (transformer): `liftHeadingIds` on every parsed tree. */
export function remarkAtlasHeadingIds() {
  return (tree: MdNode) => {
    liftHeadingIds(tree);
  };
}
