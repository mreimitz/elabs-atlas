/**
 * DG-293 S1: the story studio's model, React free. It reads the authored story source (the same
 * parser and envelope reader the story operations and the compiler use) into what the map and the
 * outline draw: scene and section cards with positions, edges labelled by meaning, route-only
 * transitions, and the outline tree with the default route first.
 *
 * Positions: an id with a `layout` entry is where the author put it (owner decision P14); every
 * other id is placed here, never written back: the default route left to right, an owned section's
 * continuation in its place on the route, its details and every explore or go-to target below the
 * scene that leads to it (owner decision S3: right continues, down explores), anything still
 * unplaced on a row below. A placement never changes navigation; navigation never reads it.
 */
import {
  holdsTemplateToken,
  slideShownName,
  UNTITLED_SLIDE,
} from "../../server/managed/story-slide-name.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  compileStory,
  type Story,
  type StoryConnection,
  type StoryMeaning,
  type StoryPosition,
  type StoryRoute,
  type StoryScene,
  type StorySection,
} from "../../server/managed/story-envelope.mjs";
import type { StoryDiagnostic } from "../../server/managed/story-diagnostics.mjs";
import { storyIdsOf } from "../../server/managed/story-ids.mjs";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";

/**
 * A scene or section card's size in map units: the studio mockup's card width (owner directive
 * 2026-11-07, the minimum), a 36px head, a 164px preview band, a 74px copy block and the action
 * row (`CARD_ROWS`). The band is a default scene's 16:9 across the card's 290px inner width
 * (163px plus its 1px rule), so a slide fills it edge to edge (owner report 2026-11-15).
 */
export const CARD = { width: 292, height: 316 } as const;
/** The card's rows, top to bottom; the action row takes what is left of `CARD.height`. */
export const CARD_ROWS = { head: 36, preview: 164, copy: 74 } as const;
/**
 * The distance between two cards on the route (right) and between a scene and its detail (down).
 * The gaps it leaves are what an edge's pill needs: 209 between columns (the 183px pill
 * "Continue · The architecture" and 12px each side), 96 between rows (a down pill and a detour lane under the row).
 */
export const STEP = { x: CARD.width + 209, y: CARD.height + 96 } as const;
/** A section frame's padding around its cards; `top` holds its header. */
export const FRAME = { pad: 20, top: 48 } as const;

export interface StudioModel {
  /** Null when the envelope cannot be read (the Validation tab says why). */
  story: Story | null;
  diagnostics: StoryDiagnostic[];
  /** The default route, or null. */
  route: StoryRoute | null;
  /** Every place id's position: authored ones as written, the rest placed. */
  positions: Record<string, StoryPosition>;
  /** The ids whose position the source holds. */
  authored: ReadonlySet<string>;
  /** The owned section a scene or section is a member or detail of. */
  parent: Readonly<Record<string, string>>;
  /** The scenes reached only by explore inside their section. */
  details: ReadonlySet<string>;
  /**
   * The names this session shows instead of a place's own title (`withShownNames`): a linked
   * section reads its source's current title, or "Content unavailable" / "Source unavailable"
   * when nothing of the source shows, never a copied local title (DG-294 criteria 9 and 11).
   */
  shown?: ReadonlyMap<string, string>;
  /**
   * Linked sections whose source is still being read: their title and count are not known yet,
   * so the card and the outline draw a skeleton bar rather than a fallback name or "0 stops".
   */
  reading?: ReadonlySet<string>;
  /** A slide's name where it has no title: its first text, then its layout's name. */
  slideNames: ReadonlyMap<string, string>;
}

export function readStudio(text: string): StudioModel {
  const slides = parsePresentation(text).slides;
  const { story, diagnostics } = compileStory(text, slides);
  const slideNames = new Map<string, string>();
  for (const slide of slides)
    if (slide.attributes.id)
      slideNames.set(slide.attributes.id, slideShownName(slide));
  if (!story)
    return {
      story: null,
      diagnostics,
      route: null,
      positions: {},
      authored: new Set(),
      parent: {},
      details: new Set(),
      slideNames,
    };
  return studioModel(story, diagnostics, slideNames);
}

/** Builds the shared map model from an already authorized story structure. No source writes. */
export function studioModel(
  story: Story,
  diagnostics: StoryDiagnostic[] = [],
  slideNames: ReadonlyMap<string, string> = new Map(),
): StudioModel {
  const parent: Record<string, string> = {};
  const details = new Set<string>();
  for (const section of story.sections) {
    if (!section.id || section.kind !== "owned") continue;
    for (const id of section.scenes) parent[id] ??= section.id;
    for (const id of section.details) {
      parent[id] ??= section.id;
      details.add(id);
    }
  }
  const route = story.routes.find((r) => r.id === story.defaultRoute) ?? null;
  return {
    story,
    diagnostics,
    route,
    positions: placeAll(story, route),
    authored: new Set(Object.keys(story.layout)),
    parent,
    details,
    slideNames,
  };
}

function placeAll(
  story: Story,
  route: StoryRoute | null,
): Record<string, StoryPosition> {
  const pos: Record<string, StoryPosition> = {};
  const authored = story.layout;
  const place = (id: string, x: number, y: number) => {
    if (pos[id]) return;
    pos[id] = authored[id] ? { ...authored[id]! } : { x, y };
  };
  const sections = new Map(
    story.sections.filter((s) => s.id).map((s) => [s.id!, s]),
  );
  let column = 0;
  const placeSection = (section: StorySection, y: number) => {
    const start = column;
    place(section.id!, start * STEP.x, y);
    for (const member of section.scenes) placeStop(member, y);
    if (column === start) column += 1;
    section.details.forEach((detail, index) =>
      place(detail, (start + index) * STEP.x, y + STEP.y),
    );
  };
  const placeStop = (id: string, y: number) => {
    const section = sections.get(id);
    if (section && section.kind === "owned" && !pos[id]) {
      placeSection(section, y);
      return;
    }
    if (pos[id]) return;
    place(id, column * STEP.x, y);
    column += 1;
  };
  for (const stop of route?.stops ?? []) placeStop(stop, 0);
  // Below the scene that leads there: explore and go-to targets, then continues off the route.
  for (let changed = true; changed;) {
    changed = false;
    for (const meaning of ["explore", "goto", "continue"] as StoryMeaning[]) {
      const below = new Map<string, number>();
      for (const c of story.connections) {
        if (c.meaning !== meaning || !c.from || !c.to) continue;
        if (!pos[c.from] || pos[c.to]) continue;
        const count = below.get(c.from) ?? 0;
        below.set(c.from, count + 1);
        const from = pos[c.from]!;
        const section = sections.get(c.to);
        if (section && section.kind === "owned") {
          const saved = column;
          column = Math.round(from.x / STEP.x) + count;
          placeSection(section, from.y + STEP.y);
          column = saved;
        } else place(c.to, from.x + count * STEP.x, from.y + STEP.y);
        changed = true;
      }
    }
  }
  const lowest = Object.values(pos).reduce((y, p) => Math.max(y, p.y), 0);
  let x = 0;
  const rest = [
    ...story.scenes.map((s) => s.id),
    ...story.sections.map((s) => s.id),
  ];
  for (const id of rest) {
    if (!id || pos[id]) continue;
    place(id, x, lowest + STEP.y);
    x += STEP.x;
  }
  return pos;
}

// ---------------------------------------------------------------------------------------------
// The map graph

/** What the person has opened or closed on the map: not the source, never saved. */
export interface MapView {
  /** Per section: true when collapsed. A section not listed is collapsed. */
  collapsed: Readonly<Record<string, boolean>>;
  /** The focused section, or null for the whole story. */
  focus: string | null;
}

export type EdgeKind = StoryMeaning | "route";

export interface MapCard {
  id: string;
  kind: "scene" | "section";
  /** The card's top-left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
  scene?: StoryScene;
  section?: StorySection;
  /** A collapsed section: up to three member scenes drawn as miniatures, and the member count. */
  miniatures?: StoryScene[];
  count?: number;
  /** A detail of its section (reached only by explore). */
  detail?: boolean;
  /** Its stop index on the default route, or null when it is off the route. */
  stop: number | null;
  optional: boolean;
}

export interface MapFrame {
  /** The section id. */
  id: string;
  section: StorySection;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
}

export interface MapEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label: string | null;
  /** The connection drawn, null for a route-only transition. */
  connection: StoryConnection | null;
}

export interface MapGraph {
  cards: MapCard[];
  frames: MapFrame[];
  edges: MapEdge[];
}

export const EDGE_NAMES: Record<EdgeKind, string> = {
  continue: "Continue",
  explore: "Explore",
  goto: "Go to",
  route: "Route",
};

/** The owned sections containing `id`, outermost first. */
export function ancestorsOf(model: StudioModel, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let at = model.parent[id]; at && !seen.has(at); at = model.parent[at]) {
    seen.add(at);
    out.unshift(at);
  }
  return out;
}

export const isCollapsed = (view: MapView, id: string): boolean =>
  view.collapsed[id] ?? true;

/**
 * The id a place is drawn as: itself, the outermost collapsed section holding it, or null when
 * a focused section leaves it out.
 */
export function shownAs(
  model: StudioModel,
  view: MapView,
  id: string,
): string | null {
  const chain = ancestorsOf(model, id);
  if (view.focus) {
    if (id === view.focus) return null;
    const at = chain.indexOf(view.focus);
    if (at === -1) return null;
    chain.splice(0, at + 1);
  }
  const closed = chain.find((section) => isCollapsed(view, section));
  if (closed) return closed;
  const section = model.story?.sections.find((s) => s.id === id);
  if (section?.kind === "owned" && frameShown(model, view, id)) return null; // a frame
  return id;
}

/** The scenes of a section, nested sections opened, in continuation order then details. */
export function sceneMembers(model: StudioModel, sectionId: string): string[] {
  const story = model.story;
  const section = story?.sections.find((s) => s.id === sectionId);
  if (!story || !section) return [];
  const out: string[] = [];
  const visit = (id: string, seen: Set<string>) => {
    if (seen.has(id)) return;
    seen.add(id);
    const nested = story.sections.find((s) => s.id === id);
    if (nested)
      [...nested.scenes, ...nested.details].forEach((m) => visit(m, seen));
    else out.push(id);
  };
  [...section.scenes, ...section.details].forEach((m) =>
    visit(m, new Set([sectionId])),
  );
  return out;
}

/** Whether an owned section is drawn as an open frame (expanded, or focused, inside open frames). */
export function frameShown(
  model: StudioModel,
  view: MapView,
  id: string,
): boolean {
  if (id !== view.focus && isCollapsed(view, id)) return false;
  let chain = ancestorsOf(model, id);
  if (view.focus) {
    if (id === view.focus) return true;
    const at = chain.indexOf(view.focus);
    if (at === -1) return false;
    chain = chain.slice(at + 1);
  }
  return !chain.some((a) => isCollapsed(view, a));
}

/**
 * A collapsed section takes one column (design review): the columns its hidden places were laid
 * out in, where no drawn card stands, close up, so the next stop sits in the next column and the
 * route's continue stays a straight row edge. Only placed (unauthored) cards move; a card with a
 * `layout` entry stays where the author put it (P14). Positions in the source never change.
 */
function closeCollapsedColumns(
  model: StudioModel,
  view: MapView,
  cards: MapCard[],
): void {
  const column = (x: number) => Math.round(x / STEP.x);
  const hidden = new Set<number>();
  for (const [id, p] of Object.entries(model.positions)) {
    if (model.authored.has(id)) continue;
    const as = shownAs(model, view, id);
    if (as && as !== id) hidden.add(column(p.x));
  }
  // A column any drawn card stands in stays.
  for (const card of cards)
    for (
      let c = Math.floor(card.x / STEP.x);
      c * STEP.x < card.x + card.width;
      c += 1
    )
      hidden.delete(c);
  if (!hidden.size) return;
  const freed = [...hidden].sort((a, b) => a - b);
  for (const card of cards) {
    if (model.authored.has(card.id)) continue;
    const at = column(card.x);
    const shift = freed.filter((c) => c < at).length;
    card.x -= shift * STEP.x;
  }
}

export function mapGraph(model: StudioModel, view: MapView): MapGraph {
  const story = model.story;
  if (!story) return { cards: [], frames: [], edges: [] };
  const stops = model.route?.stops ?? [];
  const optional = new Set(model.route?.optional ?? []);
  const scenes = new Map(
    story.scenes.filter((s) => s.id).map((s) => [s.id!, s]),
  );
  const cards: MapCard[] = [];
  const cardOf = (id: string): MapCard => {
    const p = model.positions[id] ?? { x: 0, y: 0 };
    const at = stops.indexOf(id);
    const base = {
      id,
      x: p.x,
      y: p.y,
      width: CARD.width,
      height: CARD.height,
      stop: at === -1 ? null : at,
      optional: optional.has(id),
      detail: model.details.has(id),
    };
    const section = story.sections.find((s) => s.id === id);
    if (section) {
      const members = sceneMembers(model, id);
      return {
        ...base,
        kind: "section",
        section,
        miniatures: members.slice(0, 3).flatMap((m) => scenes.get(m) ?? []),
        count: members.length,
      };
    }
    return { ...base, kind: "scene", scene: scenes.get(id) };
  };
  const shown = new Set<string>();
  for (const id of [...scenes.keys(), ...story.sections.map((s) => s.id!)]) {
    if (!id) continue;
    const as = shownAs(model, view, id);
    if (as && !shown.has(as)) {
      shown.add(as);
      cards.push(cardOf(as));
    }
  }
  closeCollapsedColumns(model, view, cards);
  // Expanded owned sections: a frame around their shown cards, deepest last (drawn on top).
  const frames: MapFrame[] = [];
  for (const section of story.sections) {
    const id = section.id;
    if (!id || section.kind !== "owned" || !frameShown(model, view, id))
      continue;
    const inside = cards.filter((c) => ancestorsOf(model, c.id).includes(id));
    if (!inside.length) continue;
    const left = Math.min(...inside.map((c) => c.x)) - FRAME.pad;
    const top = Math.min(...inside.map((c) => c.y)) - FRAME.top;
    const right = Math.max(...inside.map((c) => c.x + c.width)) + FRAME.pad;
    const bottom = Math.max(...inside.map((c) => c.y + c.height)) + FRAME.pad;
    frames.push({
      id,
      section,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      depth: ancestorsOf(model, id).length,
    });
  }
  frames.sort((a, b) => a.depth - b.depth);
  // Frames nest: an outer frame grows around its inner frames' headers.
  for (const frame of [...frames].reverse()) {
    const outer = frames.filter((f) =>
      ancestorsOf(model, frame.id).includes(f.id),
    );
    for (const f of outer) {
      const left = Math.min(f.x, frame.x - FRAME.pad);
      const top = Math.min(f.y, frame.y - FRAME.top);
      f.width =
        Math.max(f.x + f.width, frame.x + frame.width + FRAME.pad) - left;
      f.height =
        Math.max(f.y + f.height, frame.y + frame.height + FRAME.pad) - top;
      f.x = left;
      f.y = top;
    }
  }
  const edges: MapEdge[] = [];
  const seen = new Set<string>();
  // The card a link end is drawn on: the place itself or the collapsed section holding it. A
  // section shown expanded as a frame has no card of its own: a link into it ends on its first
  // stop, a link out of it leaves from its last (nested open frames followed inward).
  const endOf = (id: string | null, side: "from" | "to"): string | null => {
    const visited = new Set<string>();
    for (let at = id; at && !visited.has(at);) {
      visited.add(at);
      const as = shownAs(model, view, at);
      if (as) return shown.has(as) ? as : null;
      const section = story.sections.find((s) => s.id === at);
      if (section?.kind !== "owned" || !frameShown(model, view, at))
        return null;
      at =
        side === "to"
          ? (section.scenes[0] ?? null)
          : (section.scenes[section.scenes.length - 1] ?? null);
    }
    return null;
  };
  const linked = new Set<string>();
  // The drawn ends a connection joins: a route-only transition between them is not drawn again.
  const joined = new Set<string>();
  for (const c of story.connections) {
    if (c.from && c.to) linked.add(`${c.from}>${c.to}`);
    const source = endOf(c.from, "from");
    const target = endOf(c.to, "to");
    if (!source || !target || source === target || !c.meaning) continue;
    const id = c.id ?? `connection:${c.from}>${c.to}`;
    if (seen.has(id)) continue;
    seen.add(id);
    joined.add(`${source}>${target}`);
    edges.push({
      id,
      source,
      target,
      kind: c.meaning,
      label: c.label,
      connection: c,
    });
  }
  // Route-only transitions: consecutive stops of the default route (and of an expanded owned
  // section's continuation) that no connection joins.
  const chains: { name: string; ids: string[] }[] = [];
  if (model.route)
    chains.push({ name: model.route.title ?? "Route", ids: model.route.stops });
  for (const s of story.sections)
    if (s.id && s.kind === "owned")
      chains.push({ name: s.title ?? s.id, ids: s.scenes });
  for (const chain of chains)
    for (let i = 1; i < chain.ids.length; i++) {
      const a = chain.ids[i - 1]!;
      const b = chain.ids[i]!;
      if (linked.has(`${a}>${b}`)) continue;
      const source = endOf(a, "from");
      const target = endOf(b, "to");
      if (!source || !target || source === target) continue;
      if (joined.has(`${source}>${target}`)) continue;
      const id = `route:${source}>${target}`;
      if (seen.has(id)) continue;
      seen.add(id);
      edges.push({
        id,
        source,
        target,
        kind: "route",
        label: chain.name,
        connection: null,
      });
    }
  return { cards, frames, edges };
}

// ---------------------------------------------------------------------------------------------
// The outline

export interface OutlineItem {
  id: string;
  kind: "scene" | "section";
  title: string;
  type: StoryScene["type"] | "section";
  /** The index on the default route when the place is a stop of it (also inside a section); else null. */
  stop: number | null;
  optional: boolean;
  detail: boolean;
  hidden: boolean;
  linked: boolean;
  /** A scene the author may not see: its title reads "Content unavailable". */
  restricted: boolean;
  children: OutlineItem[];
}

export interface OutlineGroup {
  id: "route" | "off-route";
  title: string;
  items: OutlineItem[];
}

export const OUTLINE_GROUP_TITLES = {
  route: (title: string) => `${title} · default route`,
  offRoute: "Not on the default route",
} as const;

/** A title as plain text: the slide syntax's `==highlight==` marks removed. */
export function plainTitle(title: string): string {
  return title.replace(/==(.+?)==/g, "$1");
}

/** What a control says while the studio is read only (a reader without edit rights). */
export const READ_ONLY_NOTE = "You can view this story but not change it.";

/** The id of the read-only note, which the locked controls point to as their description. */
export const READ_ONLY_ID = "studio-readonly-note";

/**
 * The props of an editing control while the studio is read only: it stays visible, is announced
 * as disabled (aria-disabled keeps it focusable, so a keyboard user finds the reason) and says
 * why. A click on it does nothing.
 */
export function lockProps(readOnly: boolean) {
  return readOnly
    ? ({
        "aria-disabled": true,
        "aria-describedby": READ_ONLY_ID,
        "data-locked": "true",
        className: "opacity-50 cursor-not-allowed",
        title: READ_ONLY_NOTE,
        onClickCapture: (event: {
          preventDefault(): void;
          stopPropagation(): void;
        }) => {
          event.preventDefault();
          event.stopPropagation();
        },
      } as const)
    : {};
}

/** What the studio calls each kind of place. */
export const SCENE_TYPE_NAMES: Record<StoryScene["type"] | "section", string> =
  {
    slide: "Slide",
    diagram: "Diagram",
    illustration: "Illustration",
    chart: "Chart",
    whiteboard: "Whiteboard",
    "document-excerpt": "Document excerpt",
    image: "Image",
    demo: "Web demo",
    video: "Video",
    section: "Section",
  };

/** The name of a place without a title: its kind and its position among places of that kind. */
export const UNTITLED = (type: string, n: number) => `${type} ${n} (no title)`;

/**
 * A place's title as the studio shows it: its title (plain). A slide without one goes by its text
 * or layout (`slideNames`); any other place by its kind and position ("Diagram 2 (no title)").
 * Never an id, though an id the story does not hold is shown as written.
 */
export function titleOf(model: StudioModel, id: string): string {
  const shown = model.shown?.get(id);
  if (shown) return shown;
  const story = model.story;
  const scene = story?.scenes.find((s) => s.id === id);
  const section = story?.sections.find((s) => s.id === id);
  const title = plainTitle(scene?.title ?? section?.title ?? "").trim();
  // DG-612: a template's raw `{{title}}` is no title; the place goes by its other names.
  if (title && !holdsTemplateToken(title)) return title;
  if (scene?.type === "slide")
    return model.slideNames?.get(id) ?? UNTITLED_SLIDE;
  if (story && scene)
    return UNTITLED(
      SCENE_TYPE_NAMES[scene.type] ?? SCENE_TYPE_NAMES.slide,
      story.scenes.filter((s) => s.type === scene.type).indexOf(scene) + 1,
    );
  if (story && section)
    return UNTITLED(
      SCENE_TYPE_NAMES.section,
      story.sections.indexOf(section) + 1,
    );
  return id;
}

/** What a restricted scene shows in place of its title and content (the map's wording). */
export const CONTENT_UNAVAILABLE = "Content unavailable";

/** The sentence announced when a restricted scene is asked to open. */
export const RESTRICTED_OPEN =
  "Content unavailable: this stop cannot be opened with your access.";

const NONE: ReadonlySet<string> = new Set();
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * The ids of the scenes the author may not see, by the studio's `sceneAccess` extension point
 * (none without one).
 */
export function restrictedIds(
  model: StudioModel,
  access?: (scene: StoryScene) => "available" | "restricted",
): ReadonlySet<string> {
  if (!access || !model.story) return NONE;
  const out = new Set<string>();
  for (const scene of model.story.scenes)
    if (scene.id && access(scene) === "restricted") out.add(scene.id);
  return out;
}

/**
 * The model with the names this session shows for its places (`StudioModel.shown`), so every
 * name an author sees (outline, map, Scene and Routes tabs, change and validation sentences)
 * reads one lookup. A new object: the model it is given is left as it is.
 */
export function withShownNames(
  model: StudioModel,
  names: ReadonlyMap<string, string>,
  reading: ReadonlySet<string> = NONE,
): StudioModel {
  if (!names.size && !reading.size) return model;
  return {
    ...model,
    ...(names.size ? { shown: names } : {}),
    ...(reading.size ? { reading } : {}),
  };
}

/** A place's name as the studio shows it: "Content unavailable" for a restricted scene. */
export function shownTitle(
  model: StudioModel,
  id: string,
  restricted: ReadonlySet<string> = NONE,
): string {
  return restricted.has(id) ? CONTENT_UNAVAILABLE : titleOf(model, id);
}

/**
 * A route's name for an author: its title; the default route without one is "Main", any other
 * route without one is named by its order after it ("Route 2", "Route 3").
 */
export function routeName(model: StudioModel, route: StoryRoute): string {
  if (route.title) return route.title;
  const main = model.route;
  if (route === main || (route.id && route.id === main?.id)) return "Main";
  const others = (model.story?.routes ?? []).filter(
    (r) => r !== main && !(r.id && r.id === main?.id),
  );
  const at = others.indexOf(route);
  return `Route ${(at < 0 ? others.length : at) + 2}`;
}

/** A name in the words the map says to its author, in typographic quotes (critic r6). */
export const curlyQuoted = (text: string) => `\u201c${text}\u201d`;

/** A title in a sentence the map says, shortened when it is long. */
export const quoted = (title: string) =>
  curlyQuoted(
    title.length > 40 ? `${title.slice(0, 39).trimEnd()}\u2026` : title,
  );

/** Ends a sentence with a full stop, unless a quoted title already closes it with one. */
const sentence = (text: string) =>
  /[.?!]\u201d$/.test(text) ? text : `${text}.`;

/**
 * The sentence a pending change shows the author before it is confirmed: titles, stop numbers and
 * route names, never ids. Operations it does not describe fall back to `fallback`. (The story
 * operations' own previews, which MCP clients read, keep their ids.)
 */
export function proposalSentence(
  model: StudioModel,
  operations: readonly AnyStoryOperation[],
  fallback: string,
  restricted: ReadonlySet<string> = NONE,
): string {
  const parts = operations.map((op) =>
    describeOperation(model, op, restricted),
  );
  return parts.every(Boolean) && parts.length ? parts.join(" ") : fallback;
}

function describeOperation(
  model: StudioModel,
  op: AnyStoryOperation,
  restricted: ReadonlySet<string>,
): string | null {
  const story = model.story;
  if (!story) return null;
  const name = (id: string) => quoted(shownTitle(model, id, restricted));
  if (op.op === "moveStop") {
    const route = op.route
      ? story.routes.find((r) => r.id === op.route)
      : model.route;
    const from = route?.stops.indexOf(op.stop) ?? -1;
    if (!route || from < 0) return null;
    const rest = route.stops.filter((s) => s !== op.stop);
    const before = rest[op.to - 1];
    const after = rest[op.to];
    const where =
      before && after
        ? `, between ${name(before)} and ${name(after)}`
        : before
          ? `, after ${name(before)}`
          : after
            ? `, before ${name(after)}`
            : "";
    return sentence(
      `Move ${name(op.stop)} from stop ${from + 1} to stop ${op.to + 1} of ${routeName(model, route)}${where}`,
    );
  }
  if (op.op === "removeScene") {
    const route = model.route;
    const stop = route?.stops.indexOf(op.id) ?? -1;
    const at =
      route && stop >= 0
        ? ` (stop ${stop + 1} of ${routeName(model, route)})`
        : "";
    const links =
      op.connections === "keep"
        ? ", keeping its connections"
        : ", with its connections";
    return sentence(`Delete ${name(op.id)}${at}${links}`);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Validation in plain words

/**
 * A story diagnostic as the Validation tab says it: a plain sentence built from scene, section
 * and route titles, never an id or a code (the diagnostics themselves keep their ids and codes
 * for MCP clients; the tab keeps the code as `data-code`). A title that cannot be found gives the
 * code's general sentence; a restricted scene reads "Content unavailable".
 */
export function plainDiagnostic(
  model: StudioModel,
  diagnostic: StoryDiagnostic,
  restricted: ReadonlySet<string> = NONE,
): string {
  const story = model.story;
  const place = (id: string | null | undefined): string | null =>
    id &&
    (story?.scenes.some((s) => s.id === id) ||
      story?.sections.some((s) => s.id === id))
      ? quoted(shownTitle(model, id, restricted))
      : null;
  const route = (id: string | undefined): string | null => {
    const found = id ? story?.routes.find((r) => r.id === id) : undefined;
    return found ? quoted(routeName(model, found)) : null;
  };
  const link = diagnostic.connectionId
    ? story?.connections.find((c) => c.id === diagnostic.connectionId)
    : undefined;
  const from = place(link?.from ?? diagnostic.sceneId);
  const scene = place(diagnostic.sceneId);
  const section = place(diagnostic.sectionId);
  const onRoute = route(diagnostic.routeId);
  switch (diagnostic.code) {
    case "L-001":
      return `Part of ${scene ?? "the story"} is not written the way the story format expects.`;
    case "L-401":
      return "Two parts of the story share an id, or an id is not written as an id should be.";
    case "L-402": {
      if (diagnostic.connectionId) {
        const to = place(link?.to);
        if (link && !place(link.from) && to)
          return `A link to ${to} starts from a stop this story does not have.`;
        return from
          ? `A link from ${from} leads to a stop this story does not have.`
          : "A link names a stop this story does not have.";
      }
      if (diagnostic.sectionId)
        return section
          ? `The section ${section} names a stop this story does not have.`
          : "A section names a stop this story does not have.";
      return "A slide stop names a slide this story does not have.";
    }
    case "L-403":
      return from
        ? `${from} has more than one continue link.`
        : "A stop has more than one continue link.";
    case "L-404":
      return scene
        ? `The continue links run in a loop back to ${scene}.`
        : "The continue links run in a loop.";
    case "L-405":
      return `${scene ?? "A stop"} is on no route, and no link from a route leads to it.`;
    case "L-406":
      return onRoute
        ? `The route ${onRoute} has a stop this story does not have.`
        : "A route has a stop this story does not have.";
    case "L-407":
      if (diagnostic.connectionId) {
        if (from && link?.from && !model.parent[link.from])
          return `A link from ${from} ends in an exit, but ${from} is in no section.`;
        return from
          ? `A link from ${from} ends in an exit its section does not declare.`
          : "A link ends in an exit its section does not declare.";
      }
      return section
        ? `The section ${section} maps an exit its source does not declare.`
        : "A section maps an exit its source does not declare.";
    case "L-408":
      if (diagnostic.routeId)
        return onRoute
          ? `The route ${onRoute} is a second default route.`
          : "More than one route is the default route.";
      return story?.routes.length === 0
        ? "The story has no route."
        : "No route is the default route.";
    case "L-409":
      return scene
        ? `${scene} is a demo without a static fallback.`
        : "A demo stop has no static fallback.";
    case "L-410":
      return "A stop has a type the studio does not know.";
    case "L-411":
      return onRoute
        ? `The route ${onRoute} marks a stop optional that is not one of its stops.`
        : "A route marks a stop optional that is not one of its stops.";
    case "L-412":
      return "The map holds a position for a stop this story does not have.";
    // RS-32 motion contract section 7 (DG-363): `hidden` is retired where routes exist; the fix is
    // the eye control, which runs setSceneVisibility (every route, off) and removes the flag.
    case "L-413":
      return `${scene ?? "A slide"} is marked hidden, which a story with routes no longer uses: readers skip it on every route. Use the eye control to take it off every route; that removes the mark.`;
    default:
      return "The story has a problem in its source.";
  }
}

/**
 * DG-363: the fix a diagnostic offers in place on the story page, as the operations it runs; null
 * when the page can only show the scene. L-413 (the retired hidden flag) runs setSceneVisibility
 * on every route, off, which removes the stops and the flag (RS-32 motion contract section 7).
 */
export function diagnosticFix(diagnostic: StoryDiagnostic): {
  label: string;
  operations: {
    op: "setSceneVisibility";
    id: string;
    route: "*";
    state: "off";
  }[];
} | null {
  if (diagnostic.code === "L-413" && diagnostic.sceneId)
    return {
      label: "Take it off every route",
      operations: [
        {
          op: "setSceneVisibility",
          id: diagnostic.sceneId,
          route: "*",
          state: "off",
        },
      ],
    };
  return null;
}

export function outline(
  model: StudioModel,
  restricted: ReadonlySet<string> = NONE,
  /** Row titles that replace the source's: a linked instance's unavailable state. */
  names: ReadonlyMap<string, string> = NO_NAMES,
): OutlineGroup[] {
  const story = model.story;
  if (!story) return [];
  const used = new Set<string>();
  const optional = new Set(model.route?.optional ?? []);
  const stopsOf = model.route?.stops ?? [];
  const stopOf = (id: string): number | null => {
    const at = stopsOf.indexOf(id);
    return at < 0 ? null : at;
  };
  const item = (
    id: string,
    stop: number | null,
    depth: Set<string>,
  ): OutlineItem => {
    used.add(id);
    const scene = story.scenes.find((s) => s.id === id);
    const section = story.sections.find((s) => s.id === id);
    const children: OutlineItem[] = [];
    if (section && !depth.has(id)) {
      const next = new Set(depth).add(id);
      for (const m of section.scenes) children.push(item(m, stopOf(m), next));
      for (const m of section.details)
        children.push({ ...item(m, stopOf(m), next), detail: true });
    }
    return {
      id,
      kind: section ? "section" : "scene",
      title: names.get(id) ?? shownTitle(model, id, restricted),
      type: section ? "section" : (scene?.type ?? "slide"),
      restricted: restricted.has(id),
      stop,
      optional: stop !== null && optional.has(id),
      detail: model.details.has(id),
      hidden: Boolean(scene?.hidden),
      linked: section?.kind === "linked",
      children,
    };
  };
  // The outermost section a place belongs to: a stop inside a section is listed under it, once,
  // where its first stop is, so the section never reappears among what is off the route.
  const outermost = (id: string): string => {
    const seen = new Set<string>([id]);
    let top = id;
    for (
      let up = model.parent[top];
      up && !seen.has(up);
      up = model.parent[up]
    ) {
      seen.add(up);
      top = up;
    }
    return top;
  };
  const route: OutlineItem[] = [];
  stopsOf.forEach((id, index) => {
    if (used.has(id)) return;
    const top = outermost(id);
    route.push(
      top === id ? item(id, index, new Set()) : item(top, null, new Set()),
    );
  });
  const rest: OutlineItem[] = [];
  for (const id of [
    ...story.sections.map((s) => s.id),
    ...story.scenes.map((s) => s.id),
  ]) {
    if (!id || used.has(id) || model.parent[id]) continue;
    rest.push(item(id, null, new Set()));
  }
  const groups: OutlineGroup[] = [
    {
      id: "route",
      title: OUTLINE_GROUP_TITLES.route(
        model.route ? routeName(model, model.route) : "Main",
      ),
      items: route,
    },
  ];
  if (rest.length)
    groups.push({
      id: "off-route",
      title: OUTLINE_GROUP_TITLES.offRoute,
      items: rest,
    });
  return groups;
}

// ---------------------------------------------------------------------------------------------
// Ids and route slots

/** A new id with `prefix` that the story does not use (callers name ids, story-ops never does). */
export function freshId(text: string, prefix: string): string {
  const taken = new Set<string>(storyIdsOf(text));
  for (const match of text.matchAll(/\{#([a-z][a-z0-9-]{0,63})/g))
    taken.add(match[1]!);
  for (let n = 1; ; n += 1) {
    const id = `${prefix}new${n === 1 ? "" : `-${n}`}`;
    if (!taken.has(id)) return id;
  }
}

/** A drop target between two stops of the default route: dropping there moves to stop `to`. */
export interface RouteSlot {
  /** The stop index the dropped stop takes (moveStop's `to`, before removal is accounted). */
  index: number;
  x: number;
  y: number;
}

/** The slots between the default route's shown stops, in map units (centre points). */
export function routeSlots(model: StudioModel, graph: MapGraph): RouteSlot[] {
  const stops = model.route?.stops ?? [];
  // A section stop shown open is its frame: the slots beside it sit at the frame's edges.
  type Box = Pick<MapCard, "x" | "y" | "width" | "height">;
  const byId = new Map<string, Box>([
    ...graph.frames.map((f) => [f.id, f] as const),
    ...graph.cards.map((c) => [c.id, c] as const),
  ]);
  const shown = stops.map((id) => byId.get(id) ?? null);
  const slots: RouteSlot[] = [];
  for (let i = 0; i <= stops.length; i++) {
    const a = shown[i - 1];
    const b = shown[i];
    if (!a && !b) continue;
    const cy = (c: Box) =>
      graph.frames.includes(c as MapFrame)
        ? c.y + FRAME.top + CARD.height / 2
        : c.y + c.height / 2;
    const x =
      a && b ? (a.x + a.width + b.x) / 2 : a ? a.x + a.width + 30 : b!.x - 30;
    const y = a && b ? (cy(a) + cy(b)) / 2 : cy((a ?? b)!);
    slots.push({ index: i, x, y });
  }
  return slots;
}

/**
 * The moveStop target for a stop dropped onto slot `slot` (the slot sits before stop `slot`); null
 * when the drop leaves it where it is.
 */
export function slotTarget(
  stops: readonly string[],
  stop: string,
  slot: number,
): number | null {
  const from = stops.indexOf(stop);
  if (from === -1) return null;
  const to = slot > from ? slot - 1 : slot;
  return to === from ? null : to;
}

/** The nearest slot within `reach` map units of a point, or null. */
export function nearestSlot(
  slots: readonly RouteSlot[],
  x: number,
  y: number,
  reach = 72,
): RouteSlot | null {
  let best: RouteSlot | null = null;
  let distance = reach;
  for (const slot of slots) {
    const d = Math.hypot(slot.x - x, slot.y - y);
    if (d <= distance) {
      best = slot;
      distance = d;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// The first view and the go-to lane

export interface StudioViewport {
  x: number;
  y: number;
  zoom: number;
}

/**
 * The studio map's readable floor (owner decision 2026-11-07, "Readable first scenes"): at 0.8 a
 * card's title is about 11px. A story too wide to fit at this zoom first opens at it, from the
 * default route's first stop (`fitViewport` in map-drop.ts); the rest is reached by scrolling or
 * Fit view. The studio's only first-open floor; the player and viewer keep their own
 * (`STORY_READABLE_ZOOM` in src/story/frame-math.ts).
 */
export const STUDIO_READABLE_ZOOM = 0.8;

/**
 * Below `enter` a map card shows only its type, title and ownership (spec §3 "Compact zoom":
 * suppress text too small to read); it shows its full face again above `leave`. The gap between
 * them is the hysteresis that keeps a card from flickering at the threshold.
 */
export const COMPACT_ZOOM = { enter: 0.5, leave: 0.6 } as const;

/**
 * The y of a go-to edge's own lane above its row: clear of every card and frame on the row between
 * its ends, so it crosses no card, frame header or explore label (those run below the row).
 */
export function gotoLane(
  graph: MapGraph,
  source: string,
  target: string,
  gap = 28,
): number | null {
  const boxes = [...graph.cards, ...graph.frames];
  const a = graph.cards.find((c) => c.id === source);
  const b = graph.cards.find((c) => c.id === target);
  if (!a || !b || Math.abs(a.y - b.y) >= a.height) return null;
  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  const tops = boxes
    .filter(
      (box) =>
        box.x < right &&
        box.x + box.width > left &&
        box.y < bottom &&
        box.y + box.height > top,
    )
    .map((box) => box.y);
  return Math.min(top, ...tops) - gap;
}
