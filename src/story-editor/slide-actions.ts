/**
 * DG-365: every change the slide editor makes, as story operations (RS-32 operations contract
 * section 3, "From UI action to operation"). The editor never splices the source itself: typing
 * into a slot or an empty region's placeholder, insert, duplicate, the filmstrip's add, duplicate,
 * hide and delete, and a layout change with its remedy all build operations here and run them
 * through `applyEditorOperations`, so the bytes the editor writes are the bytes `story` (verb write)
 * writes for the same operations. One run is one source change, so one undo step.
 *
 * `addRegion` and `moveRegion` (`region-ops.ts`) are not in the dispatch yet; until the lead
 * registers them they run from their own table here, everything else through
 * `dispatchStoryOperations`. Pure TypeScript, React free.
 */
import { parsePresentation } from "../../server/managed/story-source.mjs";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import {
  dispatchStoryOperations,
  type AnyStoryOperation,
} from "../spec/story-ops/dispatch";
import {
  REGION_OPERATIONS,
  type RegionOperation,
} from "../spec/story-ops/region-ops";
import {
  primitiveStarter as starterFromDesign,
  STARTER_WORDS,
  type StarterPrimitive,
} from "../spec/story-primitive-starter";
import {
  readSlotText,
  setLayout,
  type SlideLayoutContract,
  type SlideSlot,
} from "../story/slide-source-edit";

export type EditorOperation = AnyStoryOperation | RegionOperation;

export type EditorApplyResult =
  | { ok: true; text: string; previews: string[] }
  | { ok: false; reason: string; message: string };

const isRegionOp = (op: EditorOperation): op is RegionOperation =>
  typeof (op as { op?: unknown }).op === "string" &&
  Object.hasOwn(REGION_OPERATIONS, (op as { op: string }).op);

/** Runs `operations` in order on `text`; the first refusal stops the run, nothing is written. */
export function applyEditorOperations(
  text: string,
  operations: readonly EditorOperation[],
): EditorApplyResult {
  let current = text;
  const previews: string[] = [];
  let batch: AnyStoryOperation[] = [];
  const flush = (): EditorApplyResult | null => {
    if (!batch.length) return null;
    const result = dispatchStoryOperations(current, batch);
    batch = [];
    if (!result.ok)
      return { ok: false, reason: result.reason, message: result.message };
    current = result.text;
    previews.push(...((result as { previews?: string[] }).previews ?? []));
    return null;
  };
  for (const operation of operations) {
    if (!isRegionOp(operation)) {
      batch.push(operation);
      continue;
    }
    const refused = flush();
    if (refused) return refused;
    const { op, ...args } = operation;
    const result = REGION_OPERATIONS[op]!(current, args);
    if (!result.ok)
      return { ok: false, reason: result.reason, message: result.message };
    current = result.text;
    if (result.preview) previews.push(result.preview);
  }
  return flush() ?? { ok: true, text: current, previews };
}

// --- Typing into a slot ---

/**
 * The operation that writes `body` into slot `slot` of slide `slideId` as the source is now:
 * `setSlot` for the title, the subtitle and a region the slide opens (or the default region),
 * `addRegion` for a named region the slide does not open yet. Null when nothing is to change
 * (an empty value into a region that is not there).
 */
export function fillSlotOperation(
  text: string,
  slideId: string,
  slot: SlideSlot,
  body: string,
): EditorOperation | null {
  if (slot === "title" || slot === "subtitle")
    return { op: "setSlot", slideId, region: slot, body };
  const region = slot.region;
  const read = readSlotText(text, slideId, slot);
  if (read.ok || region === null || read.reason !== "unknown-slot")
    return { op: "setSlot", slideId, region, body };
  return body.trim() ? { op: "addRegion", slideId, region, body } : null;
}

// --- The insert menu ---

type PrimitiveDef = StarterPrimitive;

function primitivesOf(
  manifest: TemplateManifest,
): Record<string, PrimitiveDef> {
  const primitives = (manifest as { primitives?: unknown }).primitives;
  return primitives && typeof primitives === "object"
    ? (primitives as Record<string, PrimitiveDef>)
    : {};
}

/** The design's primitives a region may hold directly (`parents` names `@region`), in order. */
export function insertablePrimitives(manifest: TemplateManifest): string[] {
  return Object.entries(primitivesOf(manifest))
    .filter(([, p]) => !p.parents || p.parents.includes("@region"))
    .map(([id]) => id);
}

/**
 * The starter text of primitive `id`: the design's own `starter` when its primitive entry has one
 * (the operations contract's `starter`, served by `story` (verb contract)), else one built from the
 * primitive's definition: its required attributes and title, its minimum children, a sentence.
 */
export function primitiveStarter(
  manifest: TemplateManifest,
  id: string,
): string | null {
  return starterFromDesign(primitivesOf(manifest), id);
}

export type InsertKind = "text" | "picture" | "primitive" | "diagram" | "box";

export interface InsertRequest {
  kind: InsertKind;
  slideId: string;
  /** The region it goes into: a `::slot` name or null for the default region. */
  region: string | null;
  /** primitive: its id. */
  primitive?: string;
  /** picture: `asset:<id>` or `ws/<id>`; diagram: `ws/<id>`. */
  ref?: string;
}

/** A box id not used anywhere in `text`. */
export function freeBoxId(text: string): string {
  const used = new Set(text.match(/#b-[a-z0-9-]+/g)?.map((m) => m.slice(1)));
  for (let n = 1; ; n++) if (!used.has(`b-box-${n}`)) return `b-box-${n}`;
}

const REF = /^(asset:[A-Za-z0-9._-]+|ws\/[A-Za-z0-9][A-Za-z0-9._-]*)$/;

/** The operations of one insert-menu choice, or why it cannot be made. */
export function insertOperations(
  text: string,
  manifest: TemplateManifest,
  request: InsertRequest,
): EditorOperation[] | { refusal: string } {
  const { slideId, region } = request;
  const into = (body: string): EditorOperation[] => {
    const filled =
      region === null ? true : readSlotText(text, slideId, { region }).ok;
    return filled
      ? [{ op: "appendSlot", slideId, region, body }]
      : [{ op: "addRegion", slideId, region: region!, body }];
  };
  switch (request.kind) {
    case "text":
      return into(STARTER_WORDS.text);
    case "primitive": {
      const starter = request.primitive
        ? primitiveStarter(manifest, request.primitive)
        : null;
      return starter
        ? into(starter)
        : { refusal: INSERT_REFUSALS.unknownPrimitive };
    }
    case "picture":
      if (!request.ref || !REF.test(request.ref))
        return { refusal: INSERT_REFUSALS.pictureRef };
      return into(`::image{src="${request.ref}"}`);
    case "diagram":
      if (!request.ref || !/^ws\//.test(request.ref) || !REF.test(request.ref))
        return { refusal: INSERT_REFUSALS.diagramRef };
      return [
        {
          op: "insertSlideAsset",
          slide: slideId,
          directive: "diagram",
          ref: request.ref,
        },
      ];
    case "box":
      return [
        {
          op: "insertBox",
          slideId,
          region,
          id: freeBoxId(text),
          attributes: { x: 10, y: 10, w: 30, h: 30 },
          body: STARTER_WORDS.text,
        },
      ];
  }
}

export const INSERT_REFUSALS = {
  unknownPrimitive: "This design has no such element.",
  pictureRef: "Choose a picture first.",
  diagramRef: "Choose a diagram first.",
} as const;

/** `duplicateBlock` for the selected box, primitive or embed. */
export function duplicateBlockOperation(
  slideId: string,
  blockId: string,
): EditorOperation {
  return { op: "duplicateBlock", slideId, blockId };
}

// --- The filmstrip ---

export interface StoryRoute {
  id: string;
  title: string;
  stops: string[];
  optional: string[];
  default: boolean;
}

export interface StorySection {
  id: string;
  title: string;
  scenes: string[];
}

/** The routes and sections of the story's envelope (empty for a slides-only story). */
export function storyStructure(text: string): {
  routes: StoryRoute[];
  sections: StorySection[];
} {
  const data = parsePresentation(text).frontMatter?.data as
    { story?: { routes?: unknown; sections?: unknown } } | null | undefined;
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const strings = (value: unknown) =>
    list(value).filter((v): v is string => typeof v === "string");
  const routes = list(data?.story?.routes).flatMap((r) => {
    const route = r as Record<string, unknown>;
    return typeof route?.id === "string"
      ? [
          {
            id: route.id,
            title: typeof route.title === "string" ? route.title : route.id,
            stops: strings(route.stops),
            optional: strings(route.optional),
            default: route.default === true,
          },
        ]
      : [];
  });
  const sections = list(data?.story?.sections).flatMap((s) => {
    const section = s as Record<string, unknown>;
    return typeof section?.id === "string"
      ? [
          {
            id: section.id,
            title:
              typeof section.title === "string" ? section.title : section.id,
            scenes: strings(section.scenes),
          },
        ]
      : [];
  });
  return { routes, sections };
}

export interface FilmstripEntry {
  slideId: string;
  /** Its section, when the stop is a section's scene. */
  section: string | null;
  optional: boolean;
}

export interface FilmstripGroup {
  /** The route id, or null for the slides on no route (and for a slides-only story). */
  route: string | null;
  title: string;
  entries: FilmstripEntry[];
}

/**
 * The filmstrip's groups: one per route in its stop order (a section stop lists its slides
 * under the section's title), then the slides no route stops at. A slides-only story is one
 * group in source order.
 */
export function filmstripGroups(
  text: string,
  slideIds: readonly string[],
  labels: { onNoRoute: string; slides: string },
): FilmstripGroup[] {
  const { routes, sections } = storyStructure(text);
  const known = new Set(slideIds);
  if (!routes.length)
    return [
      {
        route: null,
        title: labels.slides,
        entries: slideIds.map((slideId) => ({
          slideId,
          section: null,
          optional: false,
        })),
      },
    ];
  const placed = new Set<string>();
  const groups: FilmstripGroup[] = [];
  const ordered = [...routes].sort(
    (a, b) => Number(b.default) - Number(a.default),
  );
  for (const route of ordered) {
    const entries: FilmstripEntry[] = [];
    for (const stop of route.stops) {
      const section = sections.find((s) => s.id === stop);
      const ids = section ? section.scenes : [stop];
      for (const id of ids)
        if (known.has(id)) {
          placed.add(id);
          entries.push({
            slideId: id,
            section: section?.id ?? null,
            optional: route.optional.includes(stop),
          });
        }
    }
    groups.push({ route: route.id, title: route.title, entries });
  }
  const rest = slideIds.filter((id) => !placed.has(id));
  if (rest.length)
    groups.push({
      route: null,
      title: labels.onNoRoute,
      entries: rest.map((slideId) => ({
        slideId,
        section: null,
        optional: false,
      })),
    });
  return groups;
}

/**
 * The section heading above each entry of one filmstrip group, index for index: the section's
 * title (its id when it has none) where a run of that section's slides starts within the group,
 * else null. A section met again after other stops gets its heading again.
 */
export function filmstripHeadings(
  entries: readonly FilmstripEntry[],
  sections: readonly StorySection[],
): (string | null)[] {
  let previous: string | null = null;
  return entries.map((entry) => {
    const heading =
      entry.section && entry.section !== previous
        ? (sections.find((s) => s.id === entry.section)?.title ?? entry.section)
        : null;
    previous = entry.section;
    return heading;
  });
}

/** The layout a new slide takes: the one shown, else the design's first. */
function newSlideLayout(
  layouts: readonly string[],
  current: string | null,
): string {
  return current && layouts.includes(current)
    ? current
    : (layouts[0] ?? "title-content");
}

export type FilmstripAction =
  "add" | "duplicate" | "duplicate-animate" | "hide" | "show" | "delete";

/**
 * The operations of a filmstrip action on slide `slideId`. Add puts a slide after it (on
 * `route` when the group is a route other than the default); duplicate and animate copies it
 * with `auto-animate=true` on the copy (DG-369: the copy keeps every element id, so the two
 * slides pair and Play morphs them; RS-32 identity contract section 6); hide, in a story with routes,
 * takes the slide off every route (`setSceneVisibility`, owner decision 2026-11-21: `hidden` is
 * retired there) and, in a slides-only story, sets `hidden`.
 */
export function filmstripOperations(
  text: string,
  action: FilmstripAction,
  slideId: string,
  context: {
    layouts: readonly string[];
    layout: string | null;
    route: string | null;
  },
): EditorOperation[] {
  const { routes } = storyStructure(text);
  switch (action) {
    case "add": {
      const layout = newSlideLayout(context.layouts, context.layout);
      const route = routes.find((r) => r.id === context.route);
      if (route && !route.default)
        return [
          {
            op: "insertScene",
            after: route.stops.includes(slideId)
              ? slideId
              : (route.stops.at(-1) ?? null),
            route: route.id,
            scene: { kind: "slide", id: freeSlideId(text), layout },
          },
        ];
      return [
        { op: "insertSlide", after: slideId, layout, id: freeSlideId(text) },
      ];
    }
    case "duplicate":
      return [{ op: "duplicateScene", id: slideId }];
    case "duplicate-animate":
      return [{ op: "duplicateScene", id: slideId, autoAnimate: true }];
    case "hide":
      return routes.length
        ? [{ op: "setSceneVisibility", id: slideId, route: "*", state: "off" }]
        : [{ op: "setSlideHeader", slideId, set: { hidden: true } }];
    case "show":
      return routes.length
        ? [
            {
              op: "setSceneVisibility",
              id: slideId,
              route: (routes.find((r) => r.default) ?? routes[0])!.id,
              state: "stop",
            },
          ]
        : [{ op: "setSlideHeader", slideId, unset: ["hidden"] }];
    case "delete":
      return [{ op: "deleteSlide", slideId }];
  }
}

/** A slide id not used anywhere in `text`. */
export function freeSlideId(text: string): string {
  const used = new Set(text.match(/#s-[a-z0-9-]+/g)?.map((m) => m.slice(1)));
  for (let n = 1; ; n++) if (!used.has(`s-slide-${n}`)) return `s-slide-${n}`;
}

/** Whether slide `slideId` is shown to an audience: on a route, or not `hidden=true`. */
export function slideShown(text: string, slideId: string): boolean {
  const { routes, sections } = storyStructure(text);
  if (routes.length)
    return routes.some((r) =>
      r.stops.some(
        (stop) =>
          stop === slideId ||
          sections.find((s) => s.id === stop)?.scenes.includes(slideId),
      ),
    );
  const slide = parsePresentation(text).slides.find(
    (s) => s.attributes.id === slideId,
  );
  const hidden = slide?.attributes.attributes.find((a) => a.key === "hidden");
  return !hidden || (hidden as { value?: unknown }).value === "false";
}

// --- Changing the layout ---

export interface LayoutRemedy {
  /** The region whose content the new layout has no place for (null: the default region). */
  from: string | null;
  /** Where the remedy moves it: the new layout's main region, else its first text region. */
  to: string | null;
  operation: EditorOperation;
}

interface ContractLayout {
  id: string;
  main?: string | null;
  regions?: readonly { name: string; type?: string }[];
}

/**
 * What a layout change leaves without a place, and the move that gives it one: for each
 * orphaned region (the compiler's L-003, `orphans`), `moveRegion` into the new layout's main
 * region, or its first region that takes blocks or text other than the title and subtitle.
 */
export function layoutRemedies(
  layout: ContractLayout | undefined,
  orphans: readonly (string | null)[],
  slideId: string,
): LayoutRemedy[] {
  if (!layout) return [];
  const names = (layout.regions ?? []).filter(
    (r) => r.name !== "title" && r.name !== "subtitle" && r.type !== "image",
  );
  const target =
    layout.main ??
    names.find((r) => r.type === "blocks")?.name ??
    names[0]?.name;
  if (target === undefined) return [];
  // The main region of the layout is written as the default region.
  const to = target === layout.main ? null : target;
  return orphans
    .filter((from) => from !== to && !(from === null && to === null))
    .map((from) => ({
      from,
      to,
      operation: { op: "moveRegion", slideId, from, to },
    }));
}

export interface LayoutSwitchRemedy {
  /** The layout to switch to: the design's first one that leaves the slide without a problem. */
  layout: string;
  operation: EditorOperation;
}

/**
 * The remedy when the slide's layout has no place for its text and no region to move it into
 * (`layoutRemedies` answers none, e.g. a layout with a title only): switch to the design's
 * first other layout under which the compiler reports no L-003 for the slide, i.e. nothing
 * without a place and no required region empty. Layouts whose main region takes blocks are
 * tried first, in the design's order, then the rest. Null when no layout fits, or the slide cannot take a
 * layout change at all (unknown slide, malformed header).
 */
export function layoutSwitchRemedy(
  text: string,
  slideId: string,
  current: string,
  contract: SlideLayoutContract,
): LayoutSwitchRemedy | null {
  // A layout whose main region takes blocks keeps the text as text; it goes first.
  const layouts = [...((contract.layouts ?? []) as readonly ContractLayout[])];
  const takesBlocks = (l: ContractLayout) =>
    !!l.main && l.regions?.find((r) => r.name === l.main)?.type === "blocks";
  layouts.sort((a, b) => Number(takesBlocks(b)) - Number(takesBlocks(a)));
  for (const candidate of layouts) {
    if (candidate.id === current) continue;
    const result = setLayout(text, slideId, candidate.id, contract);
    if (!result.ok) {
      if (result.reason === "unknown-layout") continue;
      return null;
    }
    if (result.diagnostics !== null && result.diagnostics.length === 0)
      return {
        layout: candidate.id,
        operation: {
          op: "setSlideHeader",
          slideId,
          set: { layout: candidate.id },
        },
      };
  }
  return null;
}
