/**
 * DG-223a: the step model of a slide scene, pure and DOM-free.
 *
 * A slide opens at beat 0 and each Continue advances one beat until its last one; then the
 * controller (DG-289) leaves the scene. A build names the beats it is visible at, in the
 * compiler's grammar (`story-compile.mjs` `STEPS`, contract §7.6):
 *
 * - open `n-`: visible from beat n on (`reveal="1-"` enters at the first Continue);
 * - closed `a-b`, and a single `n` (= `n-n`): visible at beats a..b only;
 * - list `a,b,…`: visible at exactly those beats.
 *
 * `reveal=` reserves the space while hidden (Beamer `\uncover`), `only=` does not (`\only`).
 * `{.fragment}` items and the list items of `:::incremental` enter one per beat in document
 * order (the k-th at beat k). A stepping story embed (`::story{mode=stepping}`) shows story
 * step k as current at beat k, earlier steps as shown, later ones not yet.
 *
 * Beat 0 is the opening with every build hidden: the convention study 10's static stepper
 * measured (RS-26, "steps 0–2" on `s-value`, "steps 0–3" on `s-missing`), the reveal.js
 * fidelity spike's `steps.png` and the pilot's `[click]` notes. The compiler's own `steps`
 * count reads step 1 as the opening; `slideBeats` therefore counts beats itself.
 */
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";

/** One build value: `n-`, `a-b` / `n`, or `a,b,…`. */
export type StepSpec =
  | { kind: "open"; from: number }
  | { kind: "range"; from: number; to: number }
  | { kind: "list"; values: readonly number[] };

/** The compiler's grammar (`story-compile.mjs` `STEPS`), restated: 1–999 per value. */
const STEP_VALUE = "[1-9]\\d{0,2}";
const OPEN = new RegExp(`^(${STEP_VALUE})-$`);
const RANGE = new RegExp(`^(${STEP_VALUE})(?:-(${STEP_VALUE}))?$`);
const LIST = new RegExp(`^${STEP_VALUE}(?:,${STEP_VALUE})+$`);

/** The step spec of a `reveal`/`only` value, or null when the compiler would refuse it. */
export function parseStepSpec(value: unknown): StepSpec | null {
  if (typeof value !== "string") return null;
  const open = OPEN.exec(value);
  if (open) return { kind: "open", from: Number(open[1]) };
  if (LIST.test(value)) {
    const values = [...new Set(value.split(",").map(Number))].sort(
      (a, b) => a - b,
    );
    return { kind: "list", values };
  }
  const range = RANGE.exec(value);
  if (range) {
    const from = Number(range[1]);
    const to = range[2] === undefined ? from : Number(range[2]);
    return to < from ? null : { kind: "range", from, to };
  }
  return null;
}

/** Whether a build is visible at `beat` (beat 0 is the opening). */
export function visibleAt(spec: StepSpec, beat: number): boolean {
  switch (spec.kind) {
    case "open":
      return beat >= spec.from;
    case "range":
      return beat >= spec.from && beat <= spec.to;
    case "list":
      return spec.values.includes(beat);
  }
}

/** The highest beat a build names (an open build names its first one). */
export function lastBeatOf(spec: StepSpec): number {
  switch (spec.kind) {
    case "open":
      return spec.from;
    case "range":
      return spec.to;
    case "list":
      return spec.values[spec.values.length - 1] ?? 0;
  }
}

/** The state of story step `step` at story position `position` (0: none reached). */
export type StoryStepState = "before" | "current" | "after";
export function storyStepState(step: number, position: number): StoryStepState {
  return step < position ? "after" : step === position ? "current" : "before";
}

/**
 * The story position of a stepping embed at `beat`: `step=n` (contract §7.6, "sets the first
 * visible one") starts the walk at story step n, so beat 1 shows step n and steps before it are
 * already shown at the opening; `step=all` or none starts at step 1.
 */
export function storyPosition(first: number, beat: number): number {
  const offset = Math.max(0, first - 1);
  return beat + offset;
}

/** `step=` of a story embed as a number (1 for `all`, absent or invalid). */
export function storyFirstStep(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

const children = (node: PresentationTreeNode): PresentationTreeNode[] => {
  const kids = node.children;
  return Array.isArray(kids) ? (kids as PresentationTreeNode[]) : [];
};

/** Every node of a slide, depth first in source order (regions, children, a box's leaf). */
export function slideNodes(
  slide: PresentationTreeNode,
): PresentationTreeNode[] {
  const out: PresentationTreeNode[] = [];
  const visit = (node: PresentationTreeNode) => {
    out.push(node);
    const leaf = node.primitive;
    if (leaf && typeof leaf === "object")
      visit({ type: "primitive", ...(leaf as Record<string, unknown>) });
    for (const child of children(node)) visit(child);
  };
  const regions = Array.isArray(slide.regions) ? slide.regions : [];
  for (const region of regions as { nodes?: PresentationTreeNode[] }[])
    for (const node of region.nodes ?? []) visit(node);
  return out;
}

/** The number of top-level list items of a Markdown text (the compiler's LIST_ITEM rows). */
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const listItems = (node: PresentationTreeNode): number =>
  node.type === "markdown" && typeof node.text === "string"
    ? node.text.split("\n").filter((row) => LIST_ITEM.test(row)).length
    : 0;

export interface SlideBeatOptions {
  /**
   * The steps of a stepping story embed's story. Without it a stepping story adds no beats, as
   * in the compiler when its resolver cannot name the story's steps.
   */
  storySteps?: (embed: PresentationTreeNode) => number;
}

/** What steps on a slide: the highest beat any build, fragment or story step needs. */
export function slideBuilds(
  slide: PresentationTreeNode,
  options: SlideBeatOptions = {},
): { builds: number; fragments: number; story: number; last: number } {
  let builds = 0;
  let fragments = 0;
  let story = 0;
  for (const node of slideNodes(slide)) {
    const build =
      node.build && typeof node.build === "object"
        ? (node.build as Record<string, unknown>)
        : {};
    for (const key of ["reveal", "only"]) {
      const spec = parseStepSpec(build[key]);
      if (spec) builds = Math.max(builds, lastBeatOf(spec));
    }
    const classes = Array.isArray(node.classes) ? node.classes : [];
    if (classes.includes("fragment") && !build.reveal && !build.only)
      fragments++;
    if (typeof node.fragments === "number") fragments += node.fragments;
    if (node.type === "container" && node.name === "incremental")
      for (const child of children(node)) fragments += listItems(child);
    const attributes =
      node.attributes && typeof node.attributes === "object"
        ? (node.attributes as Record<string, unknown>)
        : {};
    if (
      node.type === "embed" &&
      node.name === "story" &&
      attributes.mode === "stepping"
    ) {
      const steps = options.storySteps?.(node) ?? 0;
      const first = storyFirstStep(attributes.step);
      story = Math.max(story, steps - (first - 1));
    }
  }
  return {
    builds,
    fragments,
    story,
    last: Math.max(builds, fragments, story, 0),
  };
}

/** The number of beats of a slide: the opening plus one per step something enters or changes at. */
export function slideBeats(
  slide: PresentationTreeNode,
  options: SlideBeatOptions = {},
): number {
  return slideBuilds(slide, options).last + 1;
}

/** A beat clamped into a slide's range. */
export function clampBeat(beat: number, beats: number): number {
  if (!Number.isFinite(beat)) return 0;
  return Math.min(Math.max(0, Math.trunc(beat)), Math.max(0, beats - 1));
}
