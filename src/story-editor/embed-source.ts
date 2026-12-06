/**
 * DG-225 D2: reading and writing a slide embed's attributes in the story source, React free.
 *
 * `setEmbedAttribute` is a span-scoped splice of one attribute token on the embed's directive
 * line, through the shared source grammar (`story-source.mjs`): one source line changes, every
 * other byte stays. The slide source-edit engine (`src/story/slide-source-edit.ts`) has no embed
 * operation yet; this module is written to its contract (same result and refusal shape) so it
 * can move there unchanged. The bubble and the Slide tab (`embed-bubble.tsx`) both use it.
 * `replaceEmbedDirective` (DG-227 `replaceEmbed`) swaps a leaf embed's whole directive line.
 */
import {
  EMBED_LEAVES,
  parseAttributes,
  parsePresentation,
  walkSlide,
  type PresentationSourceNode,
} from "../../server/managed/story-source.mjs";
import type {
  SlideEditRefusal,
  SlideEditResult,
} from "../story/slide-source-edit";

/**
 * What each embed directive takes, as the compiler checks it (`EMBED_ATTRIBUTES` in
 * `server/managed/story-compile.mjs`): the enumerated `mode` and `lens`, and the free keys the
 * controls offer. `scripts/tests/story-embed-source.test.mjs` holds the two equal.
 */
export const EMBED_SETTINGS: Record<
  string,
  { mode?: readonly string[]; lens?: boolean; step?: boolean; alt?: boolean }
> = {
  diagram: { mode: ["figure", "live"], lens: true },
  story: {
    mode: ["figure", "stepping", "expand", "live"],
    lens: true,
    step: true,
  },
  element: { lens: true },
  image: { alt: true },
  include: {},
  slide: {},
  catalog: {},
  scene: {},
  chart: {},
  // DG-554: a saved chart placed whole; only its free keys (title, caption, ...).
  "chart-asset": {},
  datatable: {},
};
export const LENSES = ["technical", "visual"] as const;

type Directive = Extract<PresentationSourceNode, { type: "directive" }>;

const refuse = (
  reason: SlideEditRefusal["reason"],
  message: string,
  line?: number,
): SlideEditRefusal =>
  line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };

/** The embed `embedId` on slide `slideId` in `text`, or a refusal. */
function embedNode(
  text: string,
  slideId: string,
  embedId: string,
): Directive | SlideEditRefusal {
  const slides = parsePresentation(text).slides.filter(
    (s) => s.attributes.id === slideId,
  );
  if (slides.length !== 1)
    return refuse(
      slides.length ? "duplicate-slide" : "unknown-slide",
      slides.length
        ? `${slides.length} slides have the id ${slideId}; fix the duplicate first.`
        : `No slide has the id ${slideId}.`,
    );
  const found: Directive[] = [];
  for (const node of walkSlide(slides[0]!))
    if (
      node.type === "directive" &&
      node.id === embedId &&
      node.name in EMBED_SETTINGS
    )
      found.push(node);
  if (found.length !== 1)
    return refuse(
      "unknown-box",
      found.length
        ? `Slide ${slideId} has ${found.length} embeds ${embedId}.`
        : `Slide ${slideId} has no embed ${embedId}.`,
    );
  const node = found[0]!;
  if (node.problems.length || !node.braceRange)
    return refuse(
      "malformed-attributes",
      `The attributes of ${embedId} do not parse: ${node.problems.map((p) => p.message).join(" ")}`,
      node.line,
    );
  return node;
}

export interface EmbedState {
  name: string;
  id: string;
  /** The written attributes, by key (`ref`, `mode`, `lens`, `caption`, …). */
  attributes: Record<string, string>;
  line: number;
}

/** The embed's directive name and attributes as the source writes them, or a refusal. */
export function readEmbed(
  text: string,
  slideId: string,
  embedId: string,
): ({ ok: true } & EmbedState) | SlideEditRefusal {
  const node = embedNode(text, slideId, embedId);
  if ("ok" in node) return node;
  return {
    ok: true,
    name: node.name,
    id: embedId,
    attributes: Object.fromEntries(
      node.attributes.map((a) => [a.key, a.value]),
    ),
    line: node.line,
  };
}

const BARE = /^[A-Za-z0-9._:/-]+$/;

/** A value as the source writes it: bare when it can be, else quoted; null when it cannot. */
function written(value: string): string | null {
  if (BARE.test(value)) return value;
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return null;
}

/**
 * Sets attribute `key` of embed `embedId` on slide `slideId` to `value` (an empty value removes
 * the attribute). Only that attribute's token changes: its value in place (the token is
 * rewritten with fresh quoting), a new one appended before the closing `}`, a removed one with
 * the space before it. Exactly one source line changes; writing the current value is a no-op.
 */
export function setEmbedAttribute(
  text: string,
  slideId: string,
  embedId: string,
  key: string,
  value: string,
): SlideEditResult {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key) || key === "ref")
    return refuse("invalid-value", `${key} cannot be set here.`);
  if (/[\r\n]/.test(value))
    return refuse("invalid-value", "An embed setting is one line.");
  const node = embedNode(text, slideId, embedId);
  if ("ok" in node) return node;
  const next = value.trim();
  const attribute = node.attributes.find((a) => a.key === key);
  const splice = (from: number, to: number, insert: string): SlideEditResult =>
    text.slice(from, to) === insert
      ? { ok: true, text, changed: null }
      : {
          ok: true,
          text: text.slice(0, from) + insert + text.slice(to),
          changed: { from, to: from + insert.length },
        };
  if (attribute && attribute.value === next)
    return { ok: true, text, changed: null };
  const token = next ? written(next) : "";
  if (token === null)
    return refuse(
      "invalid-value",
      "A setting cannot hold both kinds of quotation marks.",
      node.line,
    );
  if (attribute) {
    const start = attribute.at;
    const quoted =
      attribute.valueRange !== null &&
      (text[attribute.valueRange[1]] === '"' ||
        text[attribute.valueRange[1]] === "'");
    const end = attribute.valueRange
      ? attribute.valueRange[1] + (quoted ? 1 : 0)
      : start + key.length;
    if (!next) {
      // The space before the token goes with it.
      const from = /[ \t]/.test(text[start - 1] ?? "") ? start - 1 : start;
      return splice(from, end, "");
    }
    return splice(start, end, `${key}=${token}`);
  }
  if (!next) return { ok: true, text, changed: null };
  // `braceRange` ends one past the closing `}`; the new token goes before it.
  const close = node.braceRange![1] - 1;
  const before = text[close - 1];
  const space = before === "{" || before === " " ? "" : " ";
  return splice(close, close, `${space}${key}=${token}`);
}

const LEAF_DIRECTIVE = /^::([A-Za-z][A-Za-z0-9-]*)[ \t]*(\{.*\})[ \t]*$/;

/**
 * Replaces the directive line of leaf embed `embedId` on slide `slideId` with `directive`, a
 * full leaf directive line (`::diagram{ref=ws/… lens=visual}`, as the MCP `find` tool returns
 * it). The embed keeps its id: a line without `#id` gets `#embedId` after its `{`, a line with
 * another id is refused. The line's indentation and line break stay; one source line changes.
 */
export function replaceEmbedDirective(
  text: string,
  slideId: string,
  embedId: string,
  directive: string,
): SlideEditResult {
  if (typeof directive !== "string" || /[\r\n]/.test(directive))
    return refuse("invalid-value", "An embed directive is one line.");
  const line = directive.trim();
  const match = LEAF_DIRECTIVE.exec(line);
  if (!match || !EMBED_LEAVES.includes(match[1]!))
    return refuse(
      "invalid-value",
      `An embed is replaced by one leaf directive line: ${EMBED_LEAVES.map((n) => `::${n}{…}`).join(", ")}.`,
    );
  const braces = match[2]!;
  const parsed = parseAttributes(braces.slice(1, -1));
  if (parsed.problems.length)
    return refuse(
      "malformed-attributes",
      `The directive's attributes do not parse: ${parsed.problems.map((p) => p.message).join(" ")}`,
    );
  if (parsed.id !== null && parsed.id !== embedId)
    return refuse(
      "invalid-value",
      `The directive names the id ${parsed.id}; the embed keeps its id ${embedId}.`,
    );
  if (!parsed.attributes.some((a) => a.key === "ref" && a.value))
    return refuse("invalid-value", "The directive needs a ref.");
  const node = embedNode(text, slideId, embedId);
  if ("ok" in node) return node;
  if (node.form !== "leaf")
    return refuse(
      "invalid-value",
      `${embedId} is a :::${node.name} block; edit it in the source.`,
      node.line,
    );
  let next = line;
  if (parsed.id === null) {
    const open = line.indexOf("{", match[1]!.length + 2);
    const empty = braces === "{}";
    next = `${line.slice(0, open + 1)}#${embedId}${empty ? "" : " "}${line.slice(open + 1)}`;
  }
  const lineStart = text.lastIndexOf("\n", node.braceRange![0]) + 1;
  const lf = text.indexOf("\n", node.braceRange![1]);
  const stop = lf === -1 ? text.length : lf;
  const lineEnd = text[stop - 1] === "\r" ? stop - 1 : stop;
  const from =
    lineStart +
    (text.slice(lineStart, lineEnd).length -
      text.slice(lineStart, lineEnd).trimStart().length);
  if (text.slice(from, lineEnd) === next)
    return { ok: true, text, changed: null };
  return {
    ok: true,
    text: text.slice(0, from) + next + text.slice(lineEnd),
    changed: { from, to: from + next.length },
  };
}
