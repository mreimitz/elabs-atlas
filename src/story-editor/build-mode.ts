/**
 * DG-368 (RS-32 plan 3.5, motion contract section 6, operations contract section 3): the model of
 * the slide editor's Build mode, pure TypeScript and React free. It reads a compiled slide's
 * builds into an ordered list of steps and turns every Build mode action into story operations:
 * add to, remove from and reorder the build (`setBuildOrder`), and per element an effect, a
 * behaviour, a speed, a delay and an easing (`setBuild`). One action is one operation run, so
 * one undo step (`applyEditorOperations`, then the pane's `edit`).
 *
 * Behaviour is the step value an element's `reveal=` (or `only=`, when it uses that) holds, at
 * the step k the element belongs to:
 *
 * - appears: `k-` (hidden until step k, then shown);
 * - appears then leaves: `k` (shown at step k only, it leaves at step k + 1);
 * - leaves: `1-(k-1)` (shown from the first step, it leaves at step k; so k is 2 or more, since
 *   beat 0, the opening, shows no build).
 *
 * Any other value (a list, or a range that starts after step 1) is `custom`: listed with its
 * value, kept as written by every reorder, and turned into a standard behaviour only when the
 * author picks one. The badge number of an element is its step: equal numbers appear together.
 */
import { MOTION_DEFAULTS } from "../../server/managed/story-compile.mjs";
import type { PresentationTreeNode } from "../../server/managed/story-compile.mjs";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { parseStepSpec, slideNodes } from "../story-player/slide/slide-steps";
import type { EditorOperation } from "./slide-actions";

export type BuildBehaviour =
  "appears" | "appears-then-leaves" | "leaves" | "custom";

/** The build keys an element carries besides its step value. */
export interface BuildTiming {
  animate: string | null;
  exit: string | null;
  speed: string | null;
  delay: number | null;
  easing: string | null;
}

export interface BuildItem extends BuildTiming {
  id: string;
  /** What the element is, for its row: a box, a card, a diagram. */
  kind: string;
  /** A name a person recognises: the element's title, else its id. */
  label: string;
  /** The key holding the step value: `reveal` (keeps its space) or `only` (takes none). */
  key: "reveal" | "only";
  value: string;
  behaviour: BuildBehaviour;
  /** The step it belongs to: when it enters (appears, appears then leaves) or leaves (leaves). */
  step: number;
}

export interface BuildModel {
  /** The elements with a standard behaviour, by step, then in document order. */
  items: BuildItem[];
  /** The elements with a custom step value, in document order. */
  custom: BuildItem[];
  /** Every element of the slide with an id, in document order (what a click may add). */
  elements: { id: string; kind: string; label: string }[];
}

/** The motion vocabulary of a design, with the section 1 defaults for the optional keys. */
export interface DesignMotion {
  animations: string[];
  exits: string[];
  speeds: { fast: number; base: number; slow: number };
  easings: string[];
}

export function designMotion(manifest: TemplateManifest): DesignMotion {
  const motion = ((manifest as { motion?: Record<string, unknown> }).motion ??
    {}) as Record<string, unknown>;
  const names = (value: unknown, fallback: readonly string[]) =>
    Array.isArray(value) && value.every((v) => typeof v === "string")
      ? [...(value as string[])]
      : [...fallback];
  const speeds = (motion.speeds ?? {}) as Record<string, unknown>;
  const speed = (key: "fast" | "base" | "slow") =>
    typeof speeds[key] === "number"
      ? (speeds[key] as number)
      : MOTION_DEFAULTS.speeds[key];
  return {
    animations: names(motion.animations, []),
    exits: names(motion.exits, MOTION_DEFAULTS.exits),
    speeds: { fast: speed("fast"), base: speed("base"), slow: speed("slow") },
    easings: names(motion.easings, MOTION_DEFAULTS.easings),
  };
}

const OPEN = /^([1-9]\d{0,2})-$/;
const SINGLE = /^([1-9]\d{0,2})$/;
const FROM_FIRST = /^1-([1-9]\d{0,2})$/;

/** The behaviour and step of a step value, or null when it is no step value. */
export function behaviourOf(
  value: string,
): { behaviour: BuildBehaviour; step: number } | null {
  const open = OPEN.exec(value);
  if (open) return { behaviour: "appears", step: Number(open[1]) };
  const single = SINGLE.exec(value);
  if (single)
    return { behaviour: "appears-then-leaves", step: Number(single[1]) };
  const first = FROM_FIRST.exec(value);
  if (first) return { behaviour: "leaves", step: Number(first[1]) + 1 };
  const spec = parseStepSpec(value);
  if (!spec) return null;
  const step =
    spec.kind === "list" ? (spec.values[0] ?? 1) : (spec.from as number);
  return { behaviour: "custom", step };
}

/** The step value of a standard behaviour at step `step`, or null when it cannot be written. */
export function stepValue(
  behaviour: Exclude<BuildBehaviour, "custom">,
  step: number,
): string | null {
  if (!Number.isInteger(step) || step < 1) return null;
  if (behaviour === "appears") return `${step}-`;
  if (behaviour === "appears-then-leaves") return `${step}`;
  return step >= 2 ? `1-${step - 1}` : null;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

function describe(node: PresentationTreeNode): { kind: string; label: string } {
  const attributes = (node.attributes ?? {}) as Record<string, unknown>;
  const kind =
    node.type === "box"
      ? "box"
      : (text(node.name) ?? text(node.type) ?? "element");
  const label =
    text(attributes.title) ??
    text(attributes.alt) ??
    text(attributes.ref) ??
    String(node.id);
  return { kind, label };
}

/** The Build mode model of one compiled slide. */
export function buildModel(slide: PresentationTreeNode): BuildModel {
  const items: (BuildItem & { order: number })[] = [];
  const custom: BuildItem[] = [];
  const elements: BuildModel["elements"] = [];
  for (const node of slideNodes(slide)) {
    if (typeof node.id !== "string" || !node.id) continue;
    const { kind, label } = describe(node);
    elements.push({ id: node.id, kind, label });
    const build = (node.build ?? {}) as Record<string, unknown>;
    const key =
      typeof build.reveal === "string"
        ? "reveal"
        : typeof build.only === "string"
          ? "only"
          : null;
    if (!key) continue;
    const value = build[key] as string;
    const read = behaviourOf(value);
    if (!read) continue;
    const item: BuildItem = {
      id: node.id,
      kind,
      label,
      key,
      value,
      behaviour: read.behaviour,
      step: read.step,
      animate: text(build.animate),
      exit: text(build.exit),
      speed: text(build.speed),
      delay: typeof build.delay === "number" ? build.delay : null,
      easing: text(build.easing),
    };
    if (read.behaviour === "custom") custom.push(item);
    else items.push({ ...item, order: items.length });
  }
  items.sort((a, b) => a.step - b.step || a.order - b.order);
  return {
    items: items.map(({ order: _order, ...item }) => item),
    custom,
    elements,
  };
}

/** Whether row `index` of the list enters with the row before it (the same step). */
export const withPrevious = (items: readonly BuildItem[], index: number) =>
  index > 0 && items[index]!.step === items[index - 1]!.step;

/** The badge number of every element in the build, by id. */
export function buildBadges(model: BuildModel): Map<string, number> {
  const badges = new Map<string, number>();
  for (const item of [...model.items, ...model.custom])
    badges.set(item.id, item.step);
  return badges;
}

/** One row of an arrangement of the list: an element and whether it joins the row before. */
export interface BuildRow {
  item: BuildItem;
  withPrevious: boolean;
}

/** The list as it is now, as rows. */
export const rowsOf = (model: BuildModel): BuildRow[] =>
  model.items.map((item, index) => ({
    item,
    withPrevious: withPrevious(model.items, index),
  }));

export type BuildPlan =
  { ok: true; operations: EditorOperation[] } | { ok: false; message: string };

export const BUILD_MESSAGES = {
  leavesFirst: (label: string) =>
    `${label} leaves, so it needs a step before it: it shows from the first step until it leaves. Move it later or give it another behaviour.`,
} as const;

const TIMING_KEYS = ["animate", "exit", "speed", "delay", "easing"] as const;

/**
 * The setBuild that removes every build key `item` carries (`timingOnly`: all but its step
 * value, which `setBuildOrder` already drops), or null when there is nothing to remove.
 */
function removal(
  slideId: string,
  item: BuildItem,
  timingOnly = false,
): EditorOperation | null {
  const set: Record<string, null> = timingOnly ? {} : { [item.key]: null };
  for (const key of TIMING_KEYS) if (item[key] !== null) set[key] = null;
  return Object.keys(set).length
    ? { op: "setBuild", slideId, elementId: item.id, set }
    : null;
}

const present = <T>(values: readonly (T | null)[]): T[] =>
  values.filter((value): value is T => value !== null);

/**
 * The operations that give the slide the arrangement `rows` (standard behaviours, in order;
 * row k's step counts the rows that do not join the one before). `removed` are elements that
 * leave the build. When every row appears through `reveal=`, one `setBuildOrder` writes the
 * order (it also drops the open `reveal` of the removed ones); otherwise one `setBuild` per
 * element whose value changes. Custom elements keep their value.
 */
export function arrangementPlan(
  slideId: string,
  rows: readonly BuildRow[],
  removed: readonly BuildItem[] = [],
): BuildPlan {
  const groups: BuildItem[][] = [];
  for (const [index, row] of rows.entries()) {
    if (index === 0 || !row.withPrevious || !groups.length)
      groups.push([row.item]);
    else groups[groups.length - 1]!.push(row.item);
  }
  const placed: { item: BuildItem; value: string }[] = [];
  for (const [index, group] of groups.entries())
    for (const item of group) {
      const value = stepValue(
        item.behaviour as Exclude<BuildBehaviour, "custom">,
        index + 1,
      );
      if (value === null)
        return { ok: false, message: BUILD_MESSAGES.leavesFirst(item.label) };
      placed.push({ item, value });
    }
  const operations: EditorOperation[] = [];
  const simple = placed.every(
    ({ item }) => item.behaviour === "appears" && item.key === "reveal",
  );
  if (simple) {
    operations.push({
      op: "setBuildOrder",
      slideId,
      order: groups.map((group) => group.map((item) => item.id)),
    });
    operations.push(
      ...present(
        removed.map((item) =>
          removal(
            slideId,
            item,
            item.key === "reveal" && OPEN.test(item.value),
          ),
        ),
      ),
    );
    return { ok: true, operations };
  }
  for (const { item, value } of placed)
    if (value !== item.value)
      operations.push({
        op: "setBuild",
        slideId,
        elementId: item.id,
        set: { [item.key]: value },
      });
  operations.push(...present(removed.map((item) => removal(slideId, item))));
  return { ok: true, operations };
}

/** Adds element `id` to the build as the last step, appearing. */
export function addPlan(
  model: BuildModel,
  slideId: string,
  id: string,
): BuildPlan {
  const element = model.elements.find((e) => e.id === id);
  if (!element) return { ok: true, operations: [] };
  const item: BuildItem = {
    ...element,
    key: "reveal",
    value: "",
    behaviour: "appears",
    step: 0,
    animate: null,
    exit: null,
    speed: null,
    delay: null,
    easing: null,
  };
  return arrangementPlan(slideId, [
    ...rowsOf(model),
    { item, withPrevious: false },
  ]);
}

/** Removes element `id` from the build (every build key it carries). */
export function removePlan(
  model: BuildModel,
  slideId: string,
  id: string,
): BuildPlan {
  const custom = model.custom.find((item) => item.id === id);
  if (custom)
    return { ok: true, operations: present([removal(slideId, custom)]) };
  const gone = model.items.find((item) => item.id === id);
  if (!gone) return { ok: true, operations: [] };
  return arrangementPlan(
    slideId,
    rowsOf(model)
      .filter((row) => row.item.id !== id)
      .map((row, index) =>
        index === 0 ? { ...row, withPrevious: false } : row,
      ),
    [gone],
  );
}

/** Adds the element when it is not in the build, removes it when it is (a click in Build mode). */
export function togglePlan(
  model: BuildModel,
  slideId: string,
  id: string,
): BuildPlan {
  const built =
    model.items.some((item) => item.id === id) ||
    model.custom.some((item) => item.id === id);
  return built ? removePlan(model, slideId, id) : addPlan(model, slideId, id);
}

/**
 * Moves row `from` of the list to position `to` (a drag, or a move button). The moved row
 * becomes its own step; the row that followed it and joined it now joins the row before.
 */
export function movePlan(
  model: BuildModel,
  slideId: string,
  from: number,
  to: number,
): BuildPlan {
  const rows = rowsOf(model);
  if (from < 0 || from >= rows.length || to < 0 || to >= rows.length)
    return { ok: true, operations: [] };
  if (from === to) return { ok: true, operations: [] };
  const [moved] = rows.splice(from, 1);
  rows.splice(to, 0, { item: moved!.item, withPrevious: false });
  if (rows[0]) rows[0] = { ...rows[0], withPrevious: false };
  return arrangementPlan(slideId, rows);
}

/** Row `index` joins the row before it (true) or becomes its own step (false). */
export function withPreviousPlan(
  model: BuildModel,
  slideId: string,
  index: number,
  join: boolean,
): BuildPlan {
  const rows = rowsOf(model);
  if (index <= 0 || index >= rows.length) return { ok: true, operations: [] };
  rows[index] = { ...rows[index]!, withPrevious: join };
  return arrangementPlan(slideId, rows);
}

/** Gives element `id` behaviour `behaviour` at its step (a custom element: at its first step). */
export function behaviourPlan(
  model: BuildModel,
  slideId: string,
  id: string,
  behaviour: Exclude<BuildBehaviour, "custom">,
): BuildPlan {
  const item = [...model.items, ...model.custom].find((i) => i.id === id);
  if (!item) return { ok: true, operations: [] };
  const value = stepValue(behaviour, item.step);
  if (value === null)
    return { ok: false, message: BUILD_MESSAGES.leavesFirst(item.label) };
  if (value === item.value) return { ok: true, operations: [] };
  return {
    ok: true,
    operations: [
      { op: "setBuild", slideId, elementId: id, set: { [item.key]: value } },
    ],
  };
}

export type TimingKey = (typeof TIMING_KEYS)[number];

/** Sets one timing key of element `id` (null: the design's default). */
export function timingPlan(
  slideId: string,
  id: string,
  key: TimingKey,
  value: string | number | null,
): BuildPlan {
  return {
    ok: true,
    operations: [
      { op: "setBuild", slideId, elementId: id, set: { [key]: value } },
    ],
  };
}

/** Removes every build of the slide. */
export function clearPlan(model: BuildModel, slideId: string): BuildPlan {
  return {
    ok: true,
    operations: present(
      [...model.items, ...model.custom].map((item) => removal(slideId, item)),
    ),
  };
}

/** Whether a behaviour enters (shows an enter effect) or leaves (shows an exit effect). */
export const enters = (behaviour: BuildBehaviour) => behaviour !== "leaves";
export const leaves = (behaviour: BuildBehaviour) => behaviour !== "appears";
