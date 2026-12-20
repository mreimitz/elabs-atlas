/**
 * DG-294 studio: what the reusable-section extension reads, without React. The data the hosted
 * page supplies later (`SectionLibrary`: the published sections a person may read and the
 * source each linked instance resolves to this session), and the pure steps the dialogs and the
 * panel run on it:
 *
 * - `sectionBoundaryOf`: a selection's entry, continuation, details, the links that leave or
 *   enter it, and the parts linked to none of the rest (named by title, never by id);
 * - `insertSectionOperations` and `successorOf`: the live instance at an insertion point, whose
 *   `done` exit leads on to the scene that followed;
 * - `missingInputs`: the required inputs an instance leaves empty;
 * - `copyIdsOf`: a fresh id for every element "Make a copy" writes.
 *
 * Every change is one of the shared section operations (`src/spec/story-ops/section-ops.ts`),
 * so the studio and an MCP client write the same bytes.
 */
import {
  parsePresentation,
  type PresentationSourceSlide,
} from "../../server/managed/story-source.mjs";
import {
  STORY_COMPLETION_EXIT,
  STORY_ID,
  compileStory,
} from "../../server/managed/story-envelope.mjs";
import type {
  Story,
  StoryConnection,
  StoryScene,
  StorySection,
} from "../../server/managed/story-envelope.mjs";
import { storyIdsOf } from "../../server/managed/story-ids.mjs";
import type {
  SectionCrossing,
  SectionInputDeclaration,
  SectionSourceInterface,
} from "../spec/story-ops/section-ops";
import type { SectionOperation } from "../spec/story-ops/dispatch";
import type { PersonCardPerson } from "../managed/person-card";
import type { StudioInsertPoint } from "./extensions";
import type { StoryOperation } from "../spec/story-ops/story-ops";
import {
  curlyQuoted,
  freshId,
  titleOf,
  type StudioModel,
} from "./studio-model";

export const COMPLETION_EXIT = STORY_COMPLETION_EXIT;

// ---------------------------------------------------------------------------------------------
// The data source

/** One published reusable section the picker lists. */
export interface ReusableSectionEntry {
  /**
   * `<source story>#<id>`: what an instance's `link:` holds. The id names an owned section, or
   * (DG-613) one scene or one route of the source story.
   */
  link: string;
  /**
   * What the link's id names (DG-613); absent, an owned section. A scene or a route declares the
   * one exit `done` and no inputs, and is never copied.
   */
  part?: "section" | "scene" | "route";
  /** DG-613: the source story's title, where the card and the panel name it (a scene or route). */
  story?: string;
  /**
   * Whether the person may read the section and everything it shows. A restricted entry shows
   * "Content unavailable" and nothing else (owner decision): no title, owner or preview.
   */
  access: "available" | "restricted";
  title?: string;
  purpose?: string;
  /** Who owns the source story, shown with the shared avatar. */
  owner?: PersonCardPerson;
  /** Minutes. */
  estimate?: number;
  audience?: string;
  /** Declared exits; always holds `done`. */
  exits?: readonly string[];
  inputs?: readonly SectionInputDeclaration[];
  /** The section's scenes in order (the preview, the card's miniatures, the read-only list). */
  scenes?: readonly StoryScene[];
  /** The source story's slides, so the card's miniatures draw its slide scenes' schematics. */
  slides?: readonly PresentationSourceSlide[];
}

/** What a linked instance's source is this session (DG-288 resolves it at session start). */
export type SectionSourceState =
  | { state: "available"; entry: ReusableSectionEntry }
  /** The person may not read the source or something it shows: "Content unavailable". */
  | { state: "restricted" }
  /** The source was withdrawn or deleted: nothing of it is shown, never a cached copy. */
  | { state: "unavailable" };

/**
 * What a picker search found. `cut`: the answer stopped at a read bound, so the person is told.
 * `list`, more stories exist than the unsearched list reads; `search`, a query matched more.
 */
export interface SectionFindings {
  sections: readonly ReusableSectionEntry[];
  cut: "list" | "search" | null;
}

/**
 * DG-613 "Other story": one story the person may read, with the scenes and routes of it
 * an instance may link live (`part` "scene" or "route"): its routes first, the main one leading,
 * then its scenes in the source's order.
 */
export interface StoryParts {
  documentId: string;
  title: string;
  owner?: PersonCardPerson;
  parts: readonly ReusableSectionEntry[];
}

/** What a "Other story" search found; `cut` as `SectionFindings` says it. */
export interface StoryPartFindings {
  stories: readonly StoryParts[];
  cut: "list" | "search" | null;
}

/** DG-294 "Used by": one story that uses a section of the open story, as the person may read it. */
export interface SectionConsumer {
  documentId: string;
  title: string;
  /** The consuming story's address (opens in the app). */
  href: string;
  /** How often it uses this section. */
  instanceCount: number;
  /** The exits its instances lead on from, sorted. */
  exits: readonly string[];
}

/**
 * What "Used by" shows for one section. `unreadable` counts the stories using any of the open
 * story's sections that the person may not read (never named); `capped`, more exist than one
 * read examines.
 */
export interface SectionUsage {
  consumers: readonly SectionConsumer[];
  unreadable: number;
  capped: boolean;
}

/**
 * What the hosted page supplies (held with the hosted save); the harness supplies fixtures.
 * Every read is the server's: the studio never decides who may read a section.
 */
export interface SectionLibrary {
  /** The published sections matching a query that the person may list. */
  findSections(query: string, signal: AbortSignal): Promise<SectionFindings>;
  /**
   * DG-613: the stories matching a query whose scenes and routes the person may link live,
   * without their authors sharing them first (owner decision C). Absent, the chooser offers no
   * "Other story".
   */
  findStoryParts?(
    query: string,
    signal: AbortSignal,
  ): Promise<StoryPartFindings>;
  /** The source a linked instance resolves to; synchronous, from the session's manifest. */
  sourceOf(link: string): SectionSourceState;
  /** The source story's address, opened in a new tab ("Open source"). */
  sourceHref(link: string): string;
  /** The source story's text, for the confirmed "Make a copy". */
  readSource(link: string): Promise<{ text: string; title?: string }>;
  /**
   * DG-294 "Used by": the stories that use the open story's section `sectionId`. Null when the
   * person may not see them (only those who may edit the story do); absent, nothing is shown.
   */
  usedBy?(sectionId: string, signal: AbortSignal): Promise<SectionUsage | null>;
}

/** The interface a section operation checks an instance against. */
export function sourceInterfaceOf(
  entry: ReusableSectionEntry,
): SectionSourceInterface {
  return {
    title: entry.title ?? "",
    exits: entry.exits?.length ? entry.exits : [COMPLETION_EXIT],
    ...(entry.inputs?.length ? { inputs: entry.inputs } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// The boundary of a selection

/** A link with one end inside the selection. */
export interface BoundaryLink {
  connection: string;
  direction: "out" | "in";
  inside: string;
  outside: string;
  label: string | null;
  meaning: StoryConnection["meaning"];
}

export interface SectionBoundaryView {
  /** The first scene of the continuation: where the section starts. */
  entry: string | null;
  /** The continuation, in the default route's order; the first is the entry. */
  members: string[];
  /** Selected scenes reached only by explore from inside. */
  details: string[];
  /** Links that leave the selection (each may become an exit) and links into it. */
  links: BoundaryLink[];
  /** Parts linked to none of the rest, as the shared check finds them. */
  islands: string[][];
}

export function sectionBoundaryOf(
  model: StudioModel,
  selection: readonly string[],
): SectionBoundaryView {
  const story = model.story;
  const chosen = [...new Set(selection)];
  if (!story || !chosen.length)
    return { entry: null, members: [], details: [], links: [], islands: [] };
  const stops = model.route?.stops ?? [];
  const inside = new Set(chosen);
  const explored = new Set(
    story.connections
      .filter(
        (c) =>
          c.meaning === "explore" &&
          c.from !== null &&
          inside.has(c.from) &&
          c.to !== null,
      )
      .map((c) => c.to!),
  );
  const onRoute = chosen
    .filter((id) => stops.includes(id))
    .sort((a, b) => stops.indexOf(a) - stops.indexOf(b));
  const off = chosen.filter((id) => !stops.includes(id));
  const details = off.filter((id) => explored.has(id));
  const members = [...onRoute, ...off.filter((id) => !explored.has(id))];
  const links: BoundaryLink[] = [];
  for (const c of story.connections) {
    if (!c.id || !c.from || !c.to) continue;
    const fromIn = inside.has(c.from);
    const toIn = inside.has(c.to);
    if (fromIn === toIn) continue;
    links.push({
      connection: c.id,
      direction: fromIn ? "out" : "in",
      inside: fromIn ? c.from : c.to,
      outside: fromIn ? c.to : c.from,
      label: c.label,
      meaning: c.meaning,
    });
  }
  return {
    entry: members[0] ?? null,
    members,
    details,
    links,
    islands: islandsOf(story, chosen),
  };
}

/** The same connectedness the shared operation refuses on (connections and route neighbours). */
function islandsOf(story: Story, members: readonly string[]): string[][] {
  if (members.length < 2) return [];
  const parent = new Map(members.map((id) => [id, id]));
  const find = (id: string): string => {
    while (parent.get(id) !== id) id = parent.get(id)!;
    return id;
  };
  const union = (a: string | null, b: string | null) => {
    if (a !== null && b !== null && parent.has(a) && parent.has(b))
      parent.set(find(a), find(b));
  };
  for (const c of story.connections) union(c.from, c.to);
  for (const route of story.routes)
    route.stops.forEach((stop, index) => {
      if (index) union(route.stops[index - 1]!, stop);
    });
  const main = find(members[0]!);
  const groups = new Map<string, string[]>();
  for (const id of members) {
    const group = find(id);
    if (group === main) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(id);
  }
  return [...groups.values()];
}

export const SECTION_LABELS = {
  island: (names: readonly string[]) =>
    `${names.map((n) => `“${n}”`).join(", ")} ${
      names.length === 1 ? "is" : "are"
    } linked to none of the rest. Connect ${
      names.length === 1 ? "it" : "them"
    } or leave ${names.length === 1 ? "it" : "them"} out.`,
} as const;

/** The island sentence for a selection, naming its scenes by title; null when it is one set. */
export function islandSentence(
  model: StudioModel,
  islands: readonly (readonly string[])[],
): string | null {
  if (!islands.length) return null;
  return SECTION_LABELS.island(islands.flat().map((id) => titleOf(model, id)));
}

/** A default exit name from a link's label or target: a lower-case word (`STORY_ID`). */
export function exitNameFor(
  link: { label: string | null },
  taken: ReadonlySet<string>,
): string {
  const word =
    (link.label ?? "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/^[^a-z]+/, "")
      .slice(0, 40) || "exit";
  let name = word;
  for (let n = 2; taken.has(name) || !STORY_ID.test(name); n += 1)
    name = `${word}-${n}`;
  return name;
}

export function isExitName(name: string): boolean {
  return STORY_ID.test(name);
}

/** An exit name as the studio says it: `deep-dive` as "Deep dive", never the raw id. */
export function exitTitle(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

/** The `createReusableSection` crossing decisions for the links the author decided. */
export function crossingOf(
  links: readonly BoundaryLink[],
  decisions: Readonly<Record<string, "leave" | "include" | { exit: string }>>,
): Record<string, SectionCrossing> {
  const out: Record<string, SectionCrossing> = {};
  for (const link of links) {
    const decision = decisions[link.connection] ?? "leave";
    out[link.connection] =
      typeof decision === "object" && link.direction === "out"
        ? { exit: decision.exit }
        : decision === "include"
          ? "include"
          : "leave";
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Inserting a live instance

/** The stop that follows the insertion point on its route: the instance's `done` destination. */
export function successorOf(
  model: StudioModel,
  at: StudioInsertPoint,
): string | null {
  const route =
    model.story?.routes.find((r) => r.id === at.route) ?? model.route;
  const stops = route?.stops ?? [];
  if (at.after === null) return stops[0] ?? null;
  const index = stops.indexOf(at.after);
  return index === -1 ? null : (stops[index + 1] ?? null);
}

/** The operations that insert the instance: what an MCP client sends for the same insertion. */
export function insertSectionOperations(
  at: StudioInsertPoint,
  id: string,
  entry: ReusableSectionEntry,
  exits: Readonly<Record<string, string>>,
): SectionOperation[] {
  const mapped = Object.fromEntries(
    Object.entries(exits).filter(
      ([name, to]) => name !== COMPLETION_EXIT && to,
    ),
  );
  return [
    {
      op: "insertSectionInstance",
      id,
      link: entry.link,
      after: at.after,
      ...(at.route ? { route: at.route } : {}),
      // DG-626: a scene or a route of another story says so, so the preview names it.
      source:
        entry.part === "scene" || entry.part === "route"
          ? { ...sourceInterfaceOf(entry), kind: entry.part }
          : sourceInterfaceOf(entry),
      ...(Object.keys(mapped).length ? { exits: mapped } : {}),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Inputs

/** An input's name for the author: its label, else its name. */
export function inputName(input: SectionInputDeclaration): string {
  return input.label?.trim() || input.name;
}

/** The required inputs the instance leaves empty, by their names for the author. */
export function missingInputs(
  instance: StorySection,
  entry: ReusableSectionEntry,
): string[] {
  const given = instance.inputs ?? {};
  return (entry.inputs ?? [])
    .filter((input) => {
      const value = given[input.name];
      return (
        input.required &&
        (value === undefined ||
          value === null ||
          (typeof value === "string" && !value.trim()))
      );
    })
    .map(inputName);
}

export const ASSET_REFERENCE = /^ws\/\S+$/;

// ---------------------------------------------------------------------------------------------
// Make a copy

/** Every id "Make a copy" writes, fresh against the host story, and the completion link's id. */
export function copyIdsOf(
  hostText: string,
  sourceText: string,
  instance: StorySection,
): { ids: Record<string, string>; completionId: string } | null {
  const source = compileStory(
    sourceText,
    parsePresentation(sourceText).slides,
  ).story;
  const sectionId = String(instance.link ?? "").split("#")[1];
  const owned = source?.sections.find(
    (s) => s.kind === "owned" && s.id === sectionId,
  );
  if (!source || !owned) return null;
  const members = [...owned.scenes, ...owned.details];
  const memberSet = new Set(members);
  const needed = [...members];
  for (const id of members)
    for (const beat of source.scenes.find((s) => s.id === id)?.beats ?? [])
      if (beat.id) needed.push(beat.id);
  for (const c of source.connections)
    if (c.from !== null && memberSet.has(c.from) && c.id) needed.push(c.id);
  const taken = new Set<string>(storyIdsOf(hostText));
  for (const match of hostText.matchAll(/\{#([a-z][a-z0-9-]{0,63})/g))
    taken.add(match[1]!);
  const fresh = (base: string): string => {
    const stem = base.slice(0, 56);
    let id = `${stem}-copy`;
    for (let n = 2; taken.has(id); n += 1) id = `${stem}-copy-${n}`;
    taken.add(id);
    return id;
  };
  const ids: Record<string, string> = {};
  for (const id of needed) ids[id] = fresh(id);
  const completionId = fresh(`cn-${instance.id ?? "section"}-done`);
  return { ids, completionId };
}

// ---------------------------------------------------------------------------------------------
// Groups on the map (owner decision 2026-11-07: a group is a section)

/** The words the map and the outline use for grouping. */
export const GROUP_LABELS = {
  group: (count: number) => `Group ${count} stops`,
  groupNext: "Group with next stop",
  ungroup: "Ungroup",
  rename: "Rename",
  menu: (title: string) => `More actions for section ${title}`,
  renameField: (title: string) => `Name of section ${title}`,
  grouped: (count: number, title: string) =>
    `Grouped ${count} stops into ${curlyQuoted(title)}.`,
  ungrouped: (title: string) =>
    `Ungrouped ${curlyQuoted(title)}; its stops are back in the story order.`,
  groupLabel: (count: number) => `Group ${count} stops`,
  ungroupLabel: (title: string) => `Ungroup ${title}`,
  moved: (title: string, stop: number, of: number) =>
    `Moved ${title} to stop ${stop} of ${of}.`,
  movedOnMap: (title: string) => `Moved ${title} on the map.`,
  undo: "Undo",
  few: "Select two or more stops to group them.",
  notStops: (name: string) =>
    `${name} is not in the story order, so it cannot be grouped. Group stops on the default route.`,
  inSection: (name: string) =>
    `${name} is already in a section. Ungroup that section first.`,
  isSection: (name: string) =>
    `${name} is a section; group stops, not sections.`,
  stop: (n: number) => `Stop ${n}`,
  heldByLink: (name: string, from: string, to: string) =>
    `${name} cannot be ungrouped while the link from ${from} to ${to} leads to it. Point that link at a stop first.`,
  heldByExit: (name: string, from: string, exit: string) =>
    `${name} cannot be ungrouped while the link from ${from} leaves through its exit ${curlyQuoted(exit)}. Change that link first.`,
  apart: (between: string) =>
    `Only stops that follow one another can be grouped; ${between} ${between.includes(" and ") ? "lie" : "lies"} between them.`,
} as const;

/** What grouping a selection writes, or why it cannot be grouped. */
export type GroupPlan =
  | {
      ok: true;
      /** The new section's id and default title. */
      id: string;
      title: string;
      /** The scenes, in story order. */
      members: string[];
      operations: StoryOperation[];
      label: string;
      done: string;
    }
  | { ok: false; reason: string };

/** The first free "Section N" title, counting the sections the story has. */
export function defaultSectionTitle(model: StudioModel): string {
  const taken = new Set(
    (model.story?.sections ?? []).map((s) => (s.title ?? "").trim()),
  );
  for (let n = (model.story?.sections.length ?? 0) + 1; ; n += 1)
    if (!taken.has(`Section ${n}`)) return `Section ${n}`;
}

/**
 * Grouping the selected scenes into one new owned section (the map's Group, the outline's Group
 * with next scene). The dialect's section is one continuation, so the scenes must follow one
 * another on the default route: a selection with another stop between its scenes is refused
 * (never silently reordered). The section takes their place as one stop of the default route;
 * every link that crosses the new boundary is kept exactly as written. Other routes keep their
 * stops.
 */
export function groupPlan(
  model: StudioModel,
  text: string,
  selection: readonly string[],
): GroupPlan {
  const ids = [...new Set(selection)];
  const story = model.story;
  if (ids.length < 2 || !story) return { ok: false, reason: GROUP_LABELS.few };
  const stops = model.route?.stops ?? [];
  const quoted = (id: string) => curlyQuoted(titleOf(model, id));
  for (const id of ids) {
    if (model.parent[id])
      return { ok: false, reason: GROUP_LABELS.inSection(quoted(id)) };
    if (story.sections.some((s) => s.id === id))
      return { ok: false, reason: GROUP_LABELS.isSection(quoted(id)) };
    if (!stops.includes(id) || !story.scenes.some((s) => s.id === id))
      return { ok: false, reason: GROUP_LABELS.notStops(quoted(id)) };
  }
  const members = [...ids].sort((a, b) => stops.indexOf(a) - stops.indexOf(b));
  const first = stops.indexOf(members[0]!);
  const last = stops.indexOf(members[members.length - 1]!);
  const between = stops
    .slice(first, last + 1)
    .filter((id) => !ids.includes(id));
  if (between.length)
    return {
      ok: false,
      reason: GROUP_LABELS.apart(
        between.length === 1
          ? quoted(between[0]!)
          : `${between.slice(0, -1).map(quoted).join(", ")} and ${quoted(between[between.length - 1]!)}`,
      ),
    };
  const id = freshId(text, "se-");
  const title = defaultSectionTitle(model);
  const inside = new Set(members);
  const crossing: Record<string, "leave"> = {};
  for (const c of story.connections)
    if (c.id && c.from && c.to && inside.has(c.from) !== inside.has(c.to))
      crossing[c.id] = "leave";
  const route = model.route!.id!;
  return {
    ok: true,
    id,
    title,
    members,
    operations: [
      { op: "createSection", id, title, members, crossing },
      { op: "addStop", route, stop: id, at: first },
      ...members.map((stop) => ({ op: "removeStop" as const, route, stop })),
    ],
    label: GROUP_LABELS.groupLabel(members.length),
    done: GROUP_LABELS.grouped(members.length, title),
  };
}

/** The scene after `id` on the default route, when grouping the two is possible. */
export function nextToGroup(model: StudioModel, id: string): string | null {
  const stops = model.route?.stops ?? [];
  const index = stops.indexOf(id);
  const next = index === -1 ? undefined : stops[index + 1];
  if (!next || model.parent[id] || model.parent[next]) return null;
  const scene = (s: string) => model.story?.scenes.some((x) => x.id === s);
  return scene(id) && scene(next) ? next : null;
}

/**
 * The sentence for a refused Ungroup (review R4): the link that holds the section, named by its
 * scenes' titles, found by the line the operation refused at; any other refusal in the
 * operation's own words.
 */
export function ungroupRefusal(
  model: StudioModel,
  id: string,
  refusal: { reason: string; message: string; line?: number },
): string {
  const quoted = (x: string) => curlyQuoted(titleOf(model, x));
  const link =
    refusal.line === undefined
      ? undefined
      : model.story?.connections.find((c) => c.line === refusal.line);
  if (link?.from && refusal.reason === "in-use" && link.to)
    return GROUP_LABELS.heldByLink(
      quoted(id),
      quoted(link.from),
      quoted(link.to),
    );
  if (link?.from && refusal.reason === "exit-connection" && link.exit)
    return GROUP_LABELS.heldByExit(quoted(id), quoted(link.from), link.exit);
  return refusal.message;
}

/** Whether `id` is an owned section of the story (one the map can ungroup). */
export function isOwnedSection(model: StudioModel, id: string): boolean {
  return Boolean(
    model.story?.sections.some((s) => s.id === id && s.kind === "owned"),
  );
}
