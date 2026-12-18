/**
 * DG-139 step 7: the embed inspector as a pure model (no Monaco, no React). From the editor
 * text, the caret offset and the resolver's references it describes the embed directive the
 * caret is in, and it builds the one edit that picks a story step.
 *
 * - The directive at the caret is a leaf directive's line, or a block directive's opening line
 *   (its body is prose). The boundaries count: just before the first colon and just after the
 *   last character. Between directives, in a `:::internal` block's opening line, in a fence
 *   or in front matter there is none.
 * - A restricted target is `{ restricted: true }` and nothing else: no title, lens, steps,
 *   override or route.
 * - The embed's status, target and override check come from DG-138's `documentBodyModel`, so a
 *   stale answer never lands on another directive.
 * - `chooseStep` rewrites only the value of the directive's `step` attribute (or adds the
 *   attribute after the last one), keeping every other attribute, the spacing and the quoting.
 */
import {
  EMBED_DIRECTIVES,
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import type { FigurePart } from "../figures/figure-renderer";
import { toHash } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import {
  documentBodyModel,
  type DocumentReferences,
  type EmbedEntry,
  type EmbedState,
} from "../document-embeds";

export const STEP_ID = /^st-[a-z0-9]{3,8}$/;

/** One step of a story target, as DG-138's `figureStory` lists it. */
export interface InspectorStep {
  /** 1-based position in story order. */
  number: number;
  /** The authored `st-` id; a step without one cannot be written into `step`. */
  id?: string;
  title: string;
}

export interface StepChoice extends InspectorStep {
  /** The directive's `step` names this step. */
  selected: boolean;
  /** The step has an id, so it can be chosen. */
  choosable: boolean;
}

/**
 * `unchecked`: a container the server makes no check for (`:::catalog`, a dot-qualified
 * `:::element`, an unresolved one); nothing is claimed about its source.
 */
export type OverrideState = "none" | "current" | "source-changed" | "unchecked";

export interface InspectedTarget {
  kind:
    | "diagram"
    | "component"
    | "catalog-entry"
    | "doc"
    | "project"
    | "product"
    | "story"
    // DG-554: a ::chart-asset's chart.
    | "chart"
    // DG-540: a ::whiteboard's board.
    | "whiteboard"
    | "catalog";
  title: string;
}

export interface InspectedDirective {
  restricted?: false;
  /** `diagram`, `story`, `element`, `catalog` or `include`. */
  directive: string;
  /** Offset range of the directive's own line (a block's opening line). */
  range: [number, number];
  state: EmbedState;
  /** Present only when the resolver named a target (or the reference is a catalog entry). */
  target: InspectedTarget | null;
  lens: "technical" | "visual";
  /** The `step` attribute as written (valid or not), for a story directive. */
  step: string | null;
  /** The story's steps with the selected one marked; only for a story with a target. */
  steps: StepChoice[] | null;
  override: OverrideState;
  /** The hosted route that opens the target; null when there is none to open. */
  route: string | null;
  /** The `ref` as written, with `range`, to tell this directive from another later. */
  reference: string | null;
  /** The part a story's steps are read from; null when there is none. */
  part: FigurePart | null;
}

export interface RestrictedDirective {
  restricted: true;
  range: [number, number];
}

export type Inspected = InspectedDirective | RestrictedDirective;

interface Parsed {
  directive: {
    name: string;
    container: boolean;
    attributes: Record<string, string>;
    attributeRanges?: Record<string, { key: number[]; value: number[] }>;
    headRange: [number, number];
    ref?: { form: string; ref: string };
  };
}

/** The embed directive whose own line holds `offset`, with its index among all directives. */
function directiveAt(text: string, offset: number) {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  for (const directive of parsed.directives as Parsed["directive"][]) {
    if (!(EMBED_DIRECTIVES as readonly string[]).includes(directive.name))
      continue;
    const [start, end] = directive.headRange;
    if (offset >= start && offset <= end) return directive;
  }
  return null;
}

function entryAt(
  text: string,
  start: number,
  references: DocumentReferences | null | undefined,
): EmbedEntry | undefined {
  return documentBodyModel(text, references).embeds.find(
    (entry) => entry.offset === start,
  );
}

function routeOf(entry: EmbedEntry, lens: string, step: number | null) {
  if (!entry.part) return null;
  return toHash({
    kind: "doc",
    path: managedPath(entry.part.documentId),
    ...(lens === "visual" ? { lens: "visual" as const } : {}),
    ...(step !== null ? { step } : {}),
  });
}

export function inspectAt(
  text: string,
  offset: number,
  references: DocumentReferences | null | undefined,
  steps?: readonly InspectorStep[] | null,
): Inspected | null {
  const directive = directiveAt(text, offset);
  if (!directive) return null;
  const range: [number, number] = [
    directive.headRange[0]!,
    directive.headRange[1]!,
  ];
  const entry = entryAt(text, range[0], references);
  if (entry?.state === "restricted") return { restricted: true, range };
  const written = directive.attributes.lens;
  const lens = written === "visual" ? "visual" : "technical";
  const step = directive.attributes.step ?? null;
  const target: InspectedTarget | null = entry?.target
    ? { kind: entry.target.kind, title: entry.target.title }
    : entry?.state === "catalog" && entry.reference
      ? { kind: "catalog", title: entry.reference }
      : null;
  const story = directive.name === "story" && target && entry?.part;
  const choices: StepChoice[] | null =
    story && steps
      ? steps.map((item) => ({
          ...item,
          selected: item.id !== undefined && item.id === step,
          choosable: item.id !== undefined && STEP_ID.test(item.id),
        }))
      : null;
  const chosen = choices?.find((item) => item.selected)?.number ?? null;
  return {
    directive: directive.name,
    range,
    state: entry?.state ?? "unresolved",
    target,
    lens,
    step,
    steps: choices,
    override: !entry?.container
      ? "none"
      : !entry.override
        ? "unchecked"
        : entry.override.sourceChanged
          ? "source-changed"
          : "current",
    route: entry ? routeOf(entry, lens, chosen) : null,
    reference: directive.attributes.ref ?? null,
    part: story && entry?.part ? { ...entry.part } : null,
  };
}

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

/**
 * The single edit that makes the directive at `offset` name step `id`. Null when there is no
 * such directive, `id` is not a step id, or the directive's attributes do not parse.
 */
export function chooseStep(
  text: string,
  offset: number,
  id: string,
): TextEdit | null {
  if (!STEP_ID.test(id)) return null;
  const directive = directiveAt(text, offset);
  if (!directive || directive.name !== "story") return null;
  const ranges = directive.attributeRanges ?? {};
  const present = ranges.step;
  if (present) {
    let [from, to] = present.value as [number, number];
    // An empty quoted value spans its quotes; the new value goes between them.
    if (text[from] === '"' && to - from === 2) {
      from += 1;
      to -= 1;
    }
    return { start: from, end: to, text: id };
  }
  let after = -1;
  for (const { value } of Object.values(ranges)) {
    const [, end] = value as [number, number];
    const stop = text[end] === '"' ? end + 1 : end;
    if (stop > after) after = stop;
  }
  if (after < 0) return null;
  return { start: after, end: after, text: ` step=${id}` };
}
