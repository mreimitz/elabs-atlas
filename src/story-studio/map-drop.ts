/**
 * DG-293 S2 (map): what a gesture on the story map means, React free. The map asks these helpers
 * and shows their answer; it never decides navigation itself.
 *
 * - `slotDrop`: a card dropped onto a route slot of the default route. A stop is proposed as a
 *   reorder (`moveStop`, with the sentence its slot shows while held); its own place changes
 *   nothing; anything else is refused with a named reason and the place "Move to…" leads to.
 * - `connectDrop`: a line drawn from a card's port to another card. The right port continues (a
 *   second continue retargets the first, as the design asks: the main successor is replaced
 *   only after the change is made explicit), the bottom port explores (owner decision S3).
 * - `reconnectDrop`: an edge's arrow end dragged onto another card (`retargetConnection`).
 * - `leavesRoute`: a go-to from the default route to a place off it, drawn and labelled as such.
 * - `cardIssues`: the story diagnostics L-402 and L-404 as plain sentences on the card they
 *   concern.
 * - `fitViewport`: the map's first view (the whole map when it fits at a readable zoom).
 * - `detourLanes`: the lane under the row a detour runs on (an explore to a card that is not
 *   below its source, a jump back or far along the row), staggered so detours never share one.
 * - `rovingOrder`: the one keyboard order of the map's cards and edges (one Tab stop, arrows).
 *
 * Every refusal and preview names scenes by title and routes by name, never by id (owner rule).
 * A scene whose content is unavailable to this author (`isRestricted`) is never named: it is
 * called by the label its card shows instead.
 * A connection change is dry-run on the source first; one that would make the continue
 * connections loop (L-404) is refused at the gesture instead of being written.
 */
import type { StoryConnection } from "../../server/managed/story-envelope.mjs";
import type { StudioIssue } from "./extensions";
import {
  applyStoryOperations,
  type StoryOperation,
  type StoryOpRefusalReason,
} from "../spec/story-ops/story-ops";
import {
  dispatchStoryOperations,
  type AnyStoryOperation,
} from "../spec/story-ops/dispatch";
import { readMotion } from "../motion";
import {
  CARD,
  STEP,
  STUDIO_READABLE_ZOOM,
  EDGE_NAMES,
  ancestorsOf,
  freshId,
  gotoLane,
  proposalSentence,
  quoted,
  readStudio,
  routeName,
  shownAs,
  slotTarget,
  titleOf,
  type EdgeKind,
  type MapCard,
  type MapEdge,
  type MapGraph,
  type MapView,
  type StudioModel,
  type StudioViewport,
} from "./studio-model";

/** What a gesture leads to. */
export type MapDecision =
  /** A change, made at once when dropped (DG-365: no Confirm); its sentence shows while held. */
  | {
      kind: "propose";
      operations: StoryOperation[];
      /** The Undo label and, when the shell has no sentence of its own, the preview. */
      label: string;
      /** The sentence shown while the card is held over the target. */
      preview: string;
      /** The status announced once applied. */
      done: string;
    }
  /** Nothing changes, and the person is told so. */
  | { kind: "stay"; message: string }
  /**
   * Refused: the reason is shown at the target and announced. `moveTo` is the stop the outline's
   * Move earlier / Move later act on for this card, or null when the card is not on the route
   * (then the note offers no "Move to…": a stop is added on the Flow tab, DG-413 milestone 7).
   */
  | { kind: "refuse"; reason: string; moveTo: string | null };

/** What a card whose content is unavailable to this author shows instead of its title. */
export const RESTRICTED_NAME = "Content unavailable";

/** Whether a scene's content is unavailable to this author. */
export type IsRestricted = (id: string) => boolean;

const NONE_RESTRICTED: IsRestricted = () => false;

function nameOf(
  model: StudioModel,
  id: string,
  isRestricted: IsRestricted,
): string {
  return quoted(isRestricted(id) ? RESTRICTED_NAME : titleOf(model, id));
}

function mainName(model: StudioModel): string {
  return model.route ? routeName(model, model.route) : "Main";
}

/** The default route's stop that holds `id`: itself, or the outermost section around it. */
export function stopHolding(model: StudioModel, id: string): string | null {
  const stops = model.route?.stops ?? [];
  if (stops.includes(id)) return id;
  return ancestorsOf(model, id).find((a) => stops.includes(a)) ?? null;
}

/**
 * A card dropped onto slot `slot` of the default route (the slot sits before stop `slot`).
 * `isRestricted`: whether a scene's content is unavailable to this author (its title is never
 * named).
 */
export function slotDrop(
  model: StudioModel,
  text: string,
  card: string,
  slot: number,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  const stops = model.route?.stops ?? [];
  const route = mainName(model);
  const restricted = isRestricted(card);
  const name = restricted ? "This stop" : nameOf(model, card, isRestricted);
  const section = model.parent[card];
  if (!stops.includes(card)) {
    if (section) {
      const holder = stopHolding(model, card);
      return {
        kind: "refuse",
        reason: `${name} is part of the section ${nameOf(model, section, isRestricted)}, so it cannot be a stop of ${route} on its own. Move the section, or change the order inside it.`,
        moveTo: holder,
      };
    }
    return {
      kind: "refuse",
      reason: `${name} is not a stop of ${route}. Add it to the route on the Flow tab first.`,
      moveTo: null,
    };
  }
  const to = slotTarget(stops, card, slot);
  if (to === null)
    return {
      kind: "stay",
      message: `${name} stays at stop ${stops.indexOf(card) + 1} of ${route}; nothing changed.`,
    };
  const operations = followMainLine(text, [
    { op: "moveStop", stop: card, to },
  ]) as StoryOperation[];
  const dry = applyStoryOperations(text, operations);
  if (!dry.ok)
    return {
      kind: "refuse",
      reason: refusalSentence(dry.reason, name),
      moveTo: card,
    };
  // A restricted card's sentences mid-line call it "the unavailable card" (owner rule: its
  // title is never named).
  const label = restricted ? "Move the unavailable card" : `Move ${name}`;
  const moved = restricted ? "the unavailable card" : name;
  return {
    kind: "propose",
    operations,
    label,
    preview: restricted
      ? `Move this stop from stop ${stops.indexOf(card) + 1} to stop ${to + 1} of ${route}.`
      : // The main line's connections follow the move: the sentence says the move.
        proposalSentence(model, operations.slice(0, 1), `${label}.`),
    done: `Moved ${moved} to stop ${to + 1} of ${stops.length}.`,
  };
}

/**
 * Several picked cards dragged together onto slot `slot` of the default route (groups builder
 * B1): they move as one block, in their route order, to stand together before the stop now at
 * that slot; one change, so one Undo. One pick is `slotDrop`. Every pick must be a stop of the
 * route: one that is not (a section member, a detail, an off-route scene) refuses the whole
 * drop with its reason, as `slotDrop` gives it. The block already standing there changes nothing.
 */
export function blockDrop(
  model: StudioModel,
  text: string,
  cards: readonly string[],
  slot: number,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  const stops = model.route?.stops ?? [];
  if (cards.length < 2)
    return slotDrop(model, text, cards[0] ?? "", slot, isRestricted);
  for (const card of cards)
    if (!stops.includes(card))
      return slotDrop(model, text, card, slot, isRestricted);
  const route = mainName(model);
  const picked = new Set(cards);
  const block = stops.filter((id) => picked.has(id));
  const rest = stops.filter((id) => !picked.has(id));
  const at = stops.slice(0, slot).filter((id) => !picked.has(id)).length;
  const goal = [...rest.slice(0, at), ...block, ...rest.slice(at)];
  const first = goal.indexOf(block[0]!);
  const count = `${block.length} stops`;
  if (goal.join(">") === stops.join(">"))
    return {
      kind: "stay",
      message: `The ${count} stay at stops ${stops.indexOf(block[0]!) + 1} to ${stops.indexOf(block.at(-1)!) + 1} of ${route}; nothing changed.`,
    };
  // Each place of the new order filled in turn: a stop moved to place i never disturbs places
  // before it, so the moves end in exactly that order.
  const moves: StoryOperation[] = [];
  const now = [...stops];
  goal.forEach((id, i) => {
    if (now[i] === id) return;
    now.splice(now.indexOf(id), 1);
    now.splice(i, 0, id);
    moves.push({ op: "moveStop", stop: id, to: i });
  });
  const operations = followMainLine(text, moves) as StoryOperation[];
  const dry = applyStoryOperations(text, operations);
  if (!dry.ok)
    return {
      kind: "refuse",
      reason: refusalSentence(
        dry.reason,
        nameOf(model, block[0]!, isRestricted),
      ),
      moveTo: block[0]!,
    };
  const names = block.some(isRestricted)
    ? `the ${count}`
    : block.map((id) => nameOf(model, id, isRestricted)).join(", ");
  const sentence = `Move ${names} together to stops ${first + 1} to ${first + block.length} of ${route}.`;
  return {
    kind: "propose",
    operations,
    label: `Move ${count} together`,
    preview: sentence,
    done: `Moved ${count} to stops ${first + 1} to ${first + block.length} of ${stops.length}.`,
  };
}

/**
 * The main line follows the route's order (critic round 2, finding 6). A reorder or an insertion
 * on the map changes the default route's stops; the `continue` connections that joined its
 * consecutive stops (the story's main line, docs/story-envelope.md section 6) would otherwise
 * still join the old order: the map then draws the new order as unlabelled route-only lines and
 * the old continues as detours under the row. So the operations are followed by the connection
 * changes that keep the main line in step, with each step's label going with the stop it leads
 * to:
 *
 * - each stop whose continue led to its old successor now leads to its new one (`retarget`),
 *   carrying the label of the old main-line link into that stop (`relabel`);
 * - a stop that gains a successor whose arrival was linked, and has no continue of its own, gets
 *   a new continue (`createConnection`); the step into a newly inserted stop, or into the old
 *   first stop, is linked (unlabelled) when it leaves a linked stop;
 * - a stop left last, or before a stop whose arrival was route-only, loses its main-line link.
 *
 * Only id-bearing continues between consecutive stops of the default route are touched; explore,
 * go-to, exits and an author's other continues stay as written. When nothing joined the stops
 * (a route-only story), or when the follow-up would be refused or make the continues loop
 * (L-404), the operations are returned unchanged.
 */
export function followMainLine(
  text: string,
  operations: readonly AnyStoryOperation[],
): AnyStoryOperation[] {
  const plain = [...operations];
  const dry = dispatchStoryOperations(text, plain);
  if (!dry.ok) return plain;
  const before = readStudio(text);
  const after = readStudio(dry.text);
  const old = before.route?.stops ?? [];
  const now = after.route?.stops ?? [];
  if (!before.route || before.route.id !== after.route?.id) return plain;
  if (old.join(">") === now.join(">")) return plain;
  const connections = after.story?.connections ?? [];
  // A stop that is an owned section is entered at its first scene and left from its last
  // (nested sections followed inward), as the author's own links into and out of it are written
  // (critic f6, C7: a moved group's main line follows it like a card's).
  const sections = new Map(
    (after.story?.sections ?? [])
      .filter((s) => s.id && s.kind === "owned" && s.scenes.length)
      .map((s) => [s.id!, s.scenes] as const),
  );
  const end = (id: string, side: "entry" | "exit"): string => {
    const seen = new Set<string>();
    let at = id;
    for (let scenes = sections.get(at); scenes && !seen.has(at);) {
      seen.add(at);
      at = side === "entry" ? scenes[0]! : scenes[scenes.length - 1]!;
      scenes = sections.get(at);
    }
    return at;
  };
  const continues = (from: string) =>
    connections.filter(
      (c) => c.from === end(from, "exit") && c.meaning === "continue",
    );
  const reaches = (link: StoryConnection, stop: string) =>
    link.to === stop || link.to === end(stop, "entry");
  // The main-line link that left each stop for its old successor, and what arrived at each stop.
  const chain = new Map<string, StoryConnection>();
  const into = new Map<string, { label: string | null }>();
  for (let i = 0; i + 1 < old.length; i++) {
    const a = old[i]!;
    const b = old[i + 1]!;
    const own = continues(a);
    const link = own.length === 1 ? own[0]! : undefined;
    if (!link || !reaches(link, b) || !link.id || link.exit !== null) continue;
    chain.set(a, link);
    into.set(b, { label: link.label ?? null });
  }
  if (!chain.size) return plain;
  const follow: StoryOperation[] = [];
  let working = dry.text;
  for (let i = 0; i < now.length; i++) {
    const a = now[i]!;
    const next = now[i + 1];
    const link = chain.get(a);
    // What the step into `next` should be: the old arrival's link and label.
    const arrival =
      next === undefined
        ? null
        : (into.get(next) ??
          // The old first stop, or a newly inserted one, had no arrival: linked when the step
          // that now reaches it leaves a linked stop.
          (link && old.indexOf(next) <= 0 ? { label: null } : null));
    if (link) {
      if (!arrival) {
        follow.push({ op: "deleteConnection", id: link.id! });
        continue;
      }
      if (!reaches(link, next!))
        follow.push({
          op: "retargetConnection",
          id: link.id!,
          to: end(next!, "entry"),
        });
      if ((link.label ?? null) !== arrival.label)
        follow.push({
          op: "relabelConnection",
          id: link.id!,
          label: arrival.label,
        });
      continue;
    }
    if (!arrival || !next || continues(a).length) continue;
    const create: StoryOperation = {
      op: "createConnection",
      id: freshId(working, "cn-"),
      from: end(a, "exit"),
      to: end(next, "entry"),
      meaning: "continue",
      ...(arrival.label ? { label: arrival.label } : {}),
    };
    // A second new link takes the next free id: the first is written before it is named.
    const made = dispatchStoryOperations(working, [create]);
    if (!made.ok) return plain;
    working = made.text;
    follow.push(create);
  }
  if (!follow.length) return plain;
  const all = [...plain, ...follow];
  const checked = dispatchStoryOperations(text, all);
  if (!checked.ok || loops(checked.text) > loops(dry.text)) return plain;
  return all;
}

/** A refusal of the story operations in words: the reason, never the operation's id-bearing text. */
function refusalSentence(reason: StoryOpRefusalReason, name: string): string {
  switch (reason) {
    case "not-on-route":
      return `${name} is not a stop of this route.`;
    case "out-of-range":
      return `The route has no stop there.`;
    case "exit-connection":
      return "This connection ends in a section exit; the section that links it decides where it leads.";
    case "unknown-scene":
      return "That place is not a stop or section of this story.";
    case "in-section":
      return `${name} belongs to a section; change it inside the section.`;
    default:
      return `${name} cannot be changed that way here.`;
  }
}

const loops = (text: string): number =>
  readStudio(text).diagnostics.filter((d) => d.code === "L-404").length;

/** Dry-runs `operations`; refuses a new continue loop (L-404) and any refusal, in words. */
function checked(
  model: StudioModel,
  text: string,
  operations: StoryOperation[],
  target: string,
  isRestricted: IsRestricted,
  decision: Omit<
    Extract<MapDecision, { kind: "propose" }>,
    "kind" | "operations"
  >,
): MapDecision {
  const dry = applyStoryOperations(text, operations);
  if (!dry.ok)
    return {
      kind: "refuse",
      reason: refusalSentence(dry.reason, nameOf(model, target, isRestricted)),
      moveTo: null,
    };
  if (loops(dry.text) > loops(text))
    return {
      kind: "refuse",
      reason: `The continue connections would loop back to ${nameOf(model, target, isRestricted)}. Use Explore or Go to for a way back.`,
      moveTo: null,
    };
  return { kind: "propose", operations, ...decision };
}

function connectionsFrom(model: StudioModel, from: string): StoryConnection[] {
  return (model.story?.connections ?? []).filter((c) => c.from === from);
}

/**
 * A line drawn from `from`'s port (`right` continues, `bottom` explores) onto `to`. `link`
 * (DG-413, the Flow tab's handle on a scene's right edge) makes a go-to: a link readers jump by.
 */
export function connectDrop(
  model: StudioModel,
  text: string,
  from: string,
  to: string,
  port: "right" | "bottom" | "link",
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  if (from === to)
    return {
      kind: "refuse",
      reason: "A stop cannot lead to itself. Drop the line on another card.",
      moveTo: null,
    };
  const meaning =
    port === "right" ? "continue" : port === "link" ? "goto" : "explore";
  const word = port === "link" ? "link" : EDGE_NAMES[meaning];
  const a = nameOf(model, from, isRestricted);
  const b = nameOf(model, to, isRestricted);
  const existing = connectionsFrom(model, from).filter(
    (c) => c.meaning === meaning,
  );
  if (existing.some((c) => c.to === to))
    return {
      kind: "stay",
      message: `${a} already ${meaning === "continue" ? "continues" : meaning === "goto" ? "links" : "explores"} to ${b}; nothing changed.`,
    };
  const main = meaning === "continue" ? existing.find((c) => c.id) : undefined;
  if (main?.id) {
    // One continue per scene (L-403): the new target replaces the main successor, said so.
    const before = main.to
      ? nameOf(model, main.to, isRestricted)
      : "its section exit";
    const label = `${a} continues to ${b} instead of ${before}`;
    return checked(
      model,
      text,
      [{ op: "retargetConnection", id: main.id, to }],
      to,
      isRestricted,
      { label, preview: `${label}.`, done: `${label}.` },
    );
  }
  const label = `New ${word} from ${a} to ${b}`;
  return checked(
    model,
    text,
    [
      {
        op: "createConnection",
        id: freshId(text, "cn-"),
        from,
        to,
        meaning,
      },
    ],
    to,
    isRestricted,
    { label, preview: `${label}.`, done: `Added: ${word} from ${a} to ${b}.` },
  );
}

/** A connection's arrow end dragged onto `to`. */
export function reconnectDrop(
  model: StudioModel,
  text: string,
  connection: string,
  to: string,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  const c = model.story?.connections.find((x) => x.id === connection);
  if (!c || !c.from)
    return {
      kind: "refuse",
      reason:
        "This line is drawn from the route, not from a connection; change the route’s order instead.",
      moveTo: null,
    };
  if (c.exit !== null)
    return {
      kind: "refuse",
      reason: refusalSentence("exit-connection", ""),
      moveTo: null,
    };
  if (to === c.from)
    return {
      kind: "refuse",
      reason: "A stop cannot lead to itself. Drop the arrow on another card.",
      moveTo: null,
    };
  const word = EDGE_NAMES[c.meaning ?? "continue"];
  const a = nameOf(model, c.from, isRestricted);
  const b = nameOf(model, to, isRestricted);
  if (c.to === to)
    return {
      kind: "stay",
      message: `${word} from ${a} already leads to ${b}; nothing changed.`,
    };
  const label = `${word} from ${a} leads to ${b} instead of ${c.to ? nameOf(model, c.to, isRestricted) : "its exit"}`;
  return checked(
    model,
    text,
    [{ op: "retargetConnection", id: connection, to }],
    to,
    isRestricted,
    {
      label,
      preview: `${label}.`,
      done: `${label}.`,
    },
  );
}

/** Whether a place is on the default route: a stop, or inside a section that is one. */
export function onRoute(model: StudioModel, id: string): boolean {
  return stopHolding(model, id) !== null;
}

/** A go-to from the default route to a place off it: it leaves the route and does not return. */
export function leavesRoute(
  model: StudioModel,
  edge: { kind: EdgeKind; source: string; target: string },
): boolean {
  return (
    edge.kind === "goto" &&
    onRoute(model, edge.source) &&
    !onRoute(model, edge.target)
  );
}

/** The words a go-to that leaves the default route shows after its meaning. */
export function leavesRouteWords(model: StudioModel): string {
  return `leaves ${mainName(model)}`;
}

export const ISSUE_SENTENCES = {
  missingTarget:
    "A connection from here leads to a stop this story does not have.",
  missingMember: "This section names a stop this story does not have.",
  loop: "The continue connections loop back here. Make one of them Explore or Go to.",
} as const;

/**
 * The L-402 and L-404 diagnostics as plain sentences, keyed by the card or frame that shows them
 * (a scene inside a collapsed section shows its issue on the section's card), with the surface's
 * own (`StudioExtensions.sceneIssues`).
 */
export function cardIssues(
  model: StudioModel,
  view: MapView,
  more?: ReadonlyMap<string, readonly StudioIssue[]>,
): Map<string, StudioIssue[]> {
  const out = new Map<string, StudioIssue[]>();
  const add = (id: string, issue: StudioIssue) => {
    const at = shownAs(model, view, id) ?? id;
    const list = out.get(at) ?? [];
    if (!list.some((known) => known.sentence === issue.sentence))
      list.push(issue);
    out.set(at, list);
  };
  const broken = (sentence: string): StudioIssue => ({
    sentence,
    tone: "error",
  });
  for (const d of model.diagnostics) {
    if (d.code === "L-402") {
      if (d.sceneId) add(d.sceneId, broken(ISSUE_SENTENCES.missingTarget));
      else if (d.sectionId)
        add(d.sectionId, broken(ISSUE_SENTENCES.missingMember));
    } else if (d.code === "L-404" && d.sceneId)
      add(d.sceneId, broken(ISSUE_SENTENCES.loop));
  }
  for (const [id, issues] of more ?? [])
    for (const issue of issues) add(id, issue);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The first view, the detour lanes and the keyboard order

/**
 * Where the camera goes to show a card: nowhere when it is whole in the pane, else by the smallest
 * move that brings it in, so the row it joined stays where the person left it. A card too big for
 * the pane shows its top and start.
 */
export function panToShow(
  card: { x: number; y: number; width: number; height: number },
  viewport: { x: number; y: number; zoom: number },
  pane: { width: number; height: number },
  margin = 16,
): { x: number; y: number } | null {
  const axis = (at: number, size: number, offset: number, room: number) => {
    const start = at * viewport.zoom + offset;
    const end = start + size * viewport.zoom;
    if (start >= 0 && end <= room) return offset;
    if (end - start + margin * 2 >= room) return margin - at * viewport.zoom;
    return start < 0 ? offset - start + margin : offset - (end - room) - margin;
  };
  const x = axis(card.x, card.width, viewport.x, pane.width);
  const y = axis(card.y, card.height, viewport.y, pane.height);
  return x === viewport.x && y === viewport.y ? null : { x, y };
}

/** Half a label pill's height in flow units: a lane's pill stands this far either side of it. */
export const LANE_PILL = 14;

/**
 * Everything the first view must show: every card and frame, the go-to lanes above a row and the
 * detour lanes under it, each with its label pill (`LANE_PILL`).
 */
export function mapExtent(graph: MapGraph): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  const boxes = [...graph.cards, ...graph.frames];
  let minY = Math.min(...boxes.map((b) => b.y));
  let maxY = Math.max(...boxes.map((b) => b.y + b.height));
  const onLane = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.kind !== "goto") continue;
    const lane = gotoLane(graph, edge.source, edge.target);
    if (lane === null) continue;
    onLane.add(edge.id);
    minY = Math.min(minY, lane - LANE_PILL);
  }
  for (const lane of detourLanes(graph, onLane).values())
    maxY = Math.max(maxY, lane + LANE_PILL);
  return {
    minX: Math.min(...boxes.map((b) => b.x)),
    minY,
    maxX: Math.max(...boxes.map((b) => b.x + b.width)),
    maxY,
  };
}

/**
 * The map's first view when no camera is stored (design review: fit on first open; critic
 * round 2, finding 16): the whole map (`mapExtent`, its detail and end scenes and lanes among
 * it) inside an even margin, centred, never above zoom 1, whenever it fits at the studio's
 * readable zoom (`STUDIO_READABLE_ZOOM`, 0.8). A larger story opens at that zoom. Along an axis
 * the map fits at 0.8 it is centred; along one it does not, the default route's first stop sits
 * at the left margin, and its row is centred but held so no empty band shows above the map's
 * top or below its bottom.
 */
export function fitViewport(
  model: StudioModel,
  graph: MapGraph,
  width: number,
  height: number,
  margin = 24,
  floor = STUDIO_READABLE_ZOOM,
): StudioViewport {
  const boxes = [...graph.cards, ...graph.frames];
  if (!boxes.length || width <= 0 || height <= 0)
    return { x: 0, y: 0, zoom: 1 };
  const { minX, minY, maxX, maxY } = mapExtent(graph);
  const fit = Math.min(
    (width - 2 * margin) / (maxX - minX),
    (height - 2 * margin) / (maxY - minY),
  );
  const centred = (size: number, min: number, max: number, zoom: number) =>
    (size - (max - min) * zoom) / 2 - min * zoom;
  if (fit >= floor) {
    const zoom = Math.min(fit, 1);
    return {
      x: centred(width, minX, maxX, zoom),
      y: centred(height, minY, maxY, zoom),
      zoom,
    };
  }
  const first = model.route?.stops[0];
  const start =
    boxes.find((b) => b.id === first) ??
    [...graph.cards].sort((a, b) => a.x - b.x || a.y - b.y)[0]!;
  const row = graph.cards.find((c) => c.id === first) ?? start;
  const fitsAcross = (maxX - minX) * floor <= width - 2 * margin;
  const fitsDown = (maxY - minY) * floor <= height - 2 * margin;
  const rowCentred = height / 2 - (row.y + row.height / 2) * floor;
  return {
    x: fitsAcross
      ? centred(width, minX, maxX, floor)
      : margin - start.x * floor,
    y: fitsDown
      ? centred(height, minY, maxY, floor)
      : Math.min(
          margin - minY * floor,
          Math.max(height - margin - maxY * floor, rowCentred),
        ),
    zoom: floor,
  };
}

/**
 * Where a line meets a card (critic f6, C7 and C8; critic round 2, finding 6): the middle of the
 * side its port is on, from the card's laid-out place and size, with the port centred on that
 * side (`size`, the port's own box, puts the end on its outer edge, as React Flow does). Routed
 * from the place and never from a port's measured screen box: a port measured while its card
 * was animating in (a group opening, a stack appearing) kept that offset, and the line jogged a
 * few pixels into a card on the same row.
 */
export function portPoint(
  box: { x: number; y: number; width: number; height: number },
  port: string,
  size: { width: number; height: number } = { width: 0, height: 0 },
): { x: number; y: number } {
  switch (port) {
    case "right":
      return {
        x: box.x + box.width + size.width / 2,
        y: box.y + box.height / 2,
      };
    case "left":
      return { x: box.x - size.width / 2, y: box.y + box.height / 2 };
    case "top":
    case "top-out":
      return { x: box.x + box.width / 2, y: box.y - size.height / 2 };
    default:
      return {
        x: box.x + box.width / 2,
        y: box.y + box.height + size.height / 2,
      };
  }
}

/**
 * Whether an edge runs as a detour under its row: an explore to a card that is not below its
 * source (right continues, down explores, S3), or another kind's jump back along the row or past
 * more than one card on it. A go-to with its own lane above the row (`gotoLane`) is not one.
 */
export function isDetour(
  kind: EdgeKind,
  source: MapCard | undefined,
  target: MapCard | undefined,
): boolean {
  if (!source || !target) return false;
  if (kind === "explore") return target.y < source.y + source.height;
  const sameRow = Math.abs(target.y - source.y) < source.height;
  return (
    sameRow &&
    (target.x < source.x || Math.abs(target.x - source.x) > source.width * 2)
  );
}

/** The gap under the lowest box a detour passes and between two stacked detour lanes. */
export const DETOUR = { gap: 28, step: 28 } as const;

/**
 * The y of each detour's lane (`isDetour`): under every card and frame between its ends that
 * stands on or below its row (a frame around both ends excepted), so it crosses no card; detours whose spans overlap get lanes one
 * step apart, the shorter span nearer the row. `skip` names the edges drawn another way (a go-to
 * on its lane above the row).
 */
export function detourLanes(
  graph: MapGraph,
  skip: ReadonlySet<string> = new Set(),
): Map<string, number> {
  const byId = new Map(graph.cards.map((c) => [c.id, c]));
  type Box = { x: number; y: number; width: number; height: number };
  const holds = (outer: Box, inner: Box) =>
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height;
  const detours = graph.edges
    .filter((e) => !skip.has(e.id))
    .flatMap((e) => {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b || !isDetour(e.kind, a, b)) return [];
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x + a.width, b.x + b.width);
      const top = Math.min(a.y, b.y);
      // A frame around both ends is the room the detour runs in, not a box to pass under.
      const boxes = [
        ...graph.cards,
        ...graph.frames.filter((f) => !(holds(f, a) && holds(f, b))),
      ];
      const base = Math.max(
        ...boxes
          .filter(
            (box) =>
              box.x < right &&
              box.x + box.width > left &&
              box.y + box.height > top,
          )
          .map((box) => box.y + box.height),
      );
      return [{ id: e.id, left, right, base }];
    })
    .sort((p, q) => p.right - p.left - (q.right - q.left) || p.left - q.left);
  const placed: { left: number; right: number; y: number }[] = [];
  const out = new Map<string, number>();
  for (const d of detours) {
    let y = d.base + DETOUR.gap;
    // The first free lane at or under the base: none of the overlapping placed lanes on it.
    while (
      placed.some(
        (p) =>
          p.left < d.right &&
          p.right > d.left &&
          Math.abs(p.y - y) < DETOUR.step,
      )
    )
      y += DETOUR.step;
    placed.push({ left: d.left, right: d.right, y });
    out.set(d.id, y);
  }
  return out;
}

/**
 * The map's keyboard order (design review: one Tab stop, arrow keys between the rest): cards in
 * reading order (row by row, left to right), each followed by the edges that leave it.
 */
export function rovingOrder(
  graph: Pick<MapGraph, "cards" | "edges">,
): string[] {
  const out: string[] = [];
  const cards = [...graph.cards].sort((a, b) => a.y - b.y || a.x - b.x);
  const from = new Map<string, MapEdge[]>();
  for (const e of graph.edges)
    from.set(e.source, [...(from.get(e.source) ?? []), e]);
  for (const card of cards) {
    out.push(card.id);
    for (const e of from.get(card.id) ?? []) out.push(e.id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Owner review 2026-11-07: insert on the line, the gap a dragged stop opens, the glide

/** Where the + on a line between two stops inserts: after `after`, on `route`. */
export interface InsertGap {
  after: string;
  route: string | null;
}

/**
 * The lines a + inserts on (owner review 2026-11-07: "a plus button should appear when I hover the
 * line between two slides"): each drawn continue or route-only edge between two consecutive stops
 * of the default route, by edge id, with the insertion it makes (after the first stop, on the
 * default route), the same insertion the outline's Insert and a card's + After make.
 */
export function insertGaps(
  model: StudioModel,
  graph: Pick<MapGraph, "edges">,
): Map<string, InsertGap> {
  const out = new Map<string, InsertGap>();
  const stops = model.route?.stops ?? [];
  const route = model.route?.id ?? null;
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    const edge = graph.edges.find(
      (e) =>
        e.source === a &&
        e.target === b &&
        (e.kind === "continue" || e.kind === "route"),
    );
    if (edge && !out.has(edge.id)) out.set(edge.id, { after: a, route });
  }
  return out;
}

/** The room a dragged card is given in an open gap, beyond its own width, on each side. */
export const GAP_MARGIN = 24;

/**
 * How far each neighbour of an open gap moves aside, in map units, for a dragged box `width`
 * wide: enough that it fits between them with `GAP_MARGIN` on each side (critic f6, C6: a
 * dragged group's gap is its frame's width, several picked cards' the width of their block).
 */
export function gapOpen(width: number = CARD.width): number {
  return Math.max(
    0,
    Math.ceil((width + 2 * GAP_MARGIN - (STEP.x - CARD.width)) / 2),
  );
}

/** How far each neighbour of a single card's open gap moves aside (`gapOpen` of a card). */
export const GAP_OPEN = gapOpen(CARD.width);

type Box = { x: number; y: number; width: number; height: number };

/**
 * The gap a dragged stop opens over slot `slot` of the default route (owner review 2026-11-07:
 * "the gap opens while dragging"): the stop before the slot moves left and the stop after it moves
 * right, by `gapOpen(width)` each; the dragged stops themselves never move aside. By stop id, the
 * x offset. `dragged` is one stop or the picked block; `width` the dragged box's width (a card's
 * by default).
 *
 * With `boxes` (each stop's drawn box: its card, or its frame when the section is open), a wide
 * gap pushes on along the row: a further stop moves as far as it must to stay `2 × GAP_MARGIN`
 * clear of the one before it, so a displaced stop never overlaps the next (critic f6, C6). A
 * card's gap never pushes past its neighbours.
 *
 * With `landing` (where the dragged box sits when its drag point is on the slot: a frame's first
 * card, a block's first card), each neighbour on the slot's row moves just far enough to stand
 * `GAP_MARGIN` clear of that box, so a wide frame held by its first card never covers the stop
 * after it. A neighbour on another row (the route wraps) moves by `gapOpen(width)`.
 */
export function gapShift(
  model: StudioModel,
  slot: number,
  dragged: string | readonly string[],
  width: number = CARD.width,
  boxes: ReadonlyMap<string, Box> = new Map(),
  landing?: { left: number; right: number; y: number },
): Map<string, number> {
  const held = new Set(typeof dragged === "string" ? [dragged] : dragged);
  const stops = (model.route?.stops ?? []).filter((id) => !held.has(id));
  // The slot's place among the stops that stay: it sits before stop `slot` of the whole route.
  const all = model.route?.stops ?? [];
  const cut = all.slice(0, slot).filter((id) => !held.has(id)).length;
  const open = gapOpen(width);
  const out = new Map<string, number>();
  const clear = 2 * GAP_MARGIN;
  const first = (box: Box | undefined, dir: 1 | -1): number => {
    if (!landing || !box || landing.y < box.y || landing.y > box.y + box.height)
      return open;
    return Math.max(
      0,
      Math.ceil(
        dir === 1
          ? landing.right + GAP_MARGIN - box.x
          : box.x + box.width - (landing.left - GAP_MARGIN),
      ),
    );
  };
  const push = (ids: string[], dir: 1 | -1) => {
    let shift = first(boxes.get(ids[0] ?? ""), dir);
    let prev: Box | undefined;
    for (const id of ids) {
      const box = boxes.get(id);
      if (prev && box) {
        // Another row: the push ends there.
        if (box.y >= prev.y + prev.height || box.y + box.height <= prev.y)
          break;
        const room =
          dir === 1
            ? box.x - (prev.x + prev.width + shift)
            : prev.x - shift - (box.x + box.width);
        shift = Math.max(0, clear - room);
      } else if (prev) break;
      if (!shift) break;
      out.set(id, dir * shift);
      prev = box;
      if (!box) break;
    }
  };
  // A side whose next stop is the dragged one keeps still: the place it leaves is the room.
  if (!held.has(all[slot - 1]!)) push(stops.slice(0, cut).reverse(), -1);
  if (!held.has(all[slot]!)) push(stops.slice(cut), 1);
  return new Map([...out].sort(([a], [b]) => all.indexOf(a) - all.indexOf(b)));
}

/**
 * A CSS `cubic-bezier(x1, y1, x2, y2)` as a function of time (0..1), solved for x by Newton's
 * method with a bisection fallback; anything else (a keyword the tokens never use) is linear.
 */
export function cssEasing(css: string): (t: number) => number {
  const m =
    /cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(
      css,
    );
  if (!m) return (t) => Math.min(1, Math.max(0, t));
  const [x1, y1, x2, y2] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const at = (a: number, b: number, u: number) =>
    3 * a * u * (1 - u) ** 2 + 3 * b * u ** 2 * (1 - u) + u ** 3;
  const slope = (a: number, b: number, u: number) =>
    3 * a * (1 - u) ** 2 + 6 * (b - a) * u * (1 - u) + 3 * (1 - b) * u ** 2;
  return (t) => {
    const x = Math.min(1, Math.max(0, t));
    if (x === 0 || x === 1) return x;
    let u = x;
    for (let i = 0; i < 8; i++) {
      const d = slope(x1, x2, u);
      if (Math.abs(d) < 1e-6) break;
      u -= (at(x1, x2, u) - x) / d;
    }
    if (!(u >= 0 && u <= 1) || Math.abs(at(x1, x2, u) - x) > 1e-5) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 40; i++) {
        u = (lo + hi) / 2;
        if (at(x1, x2, u) < x) lo = u;
        else hi = u;
      }
    }
    return at(y1, y2, u);
  };
}

/**
 * The glide's motion (critic round 2, finding 7): the tokens' `base` rung (`--duration-base`,
 * the `--t-base` utilities' raw value) on the tokens' `--ease-standard` curve, read from the page
 * like every other JS animation (`src/motion.ts`). The map turns it off under reduced motion.
 */
export const GLIDE_RUNG = "base" as const;

/** The token easing a card glides on (`--ease-standard`), as a function of time (0..1). */
export function glideEase(t: number): number {
  const css = readMotion().ease;
  if (eased?.css !== css) eased = { css, run: cssEasing(css) };
  return eased.run(t);
}
let eased: { css: string; run: (t: number) => number } | undefined;

/** One nominal frame at 60 fps (ms): the most a glide's clock moves on per painted frame. */
export const GLIDE_FRAME_MS = 1000 / 60;

/**
 * A glide's clock (studio-map.tsx useGlide, `sectionMotion`): when its first animation frame ran
 * (`start`, null until then), the time of its latest frame (`last`) and how far along it is
 * (`elapsed`, ms). A clock `back` runs towards nothing, the transition turned round on the way.
 */
export type GlideClock = {
  start: number | null;
  last: number;
  elapsed: number;
  back?: boolean;
};

/**
 * Moves a glide's clock on to an animation frame at `now` (review 2026-11-08 r5): the first
 * frame starts it at nothing; each later one adds the time since the last, but at most one
 * nominal frame (`GLIDE_FRAME_MS`), so a long frame (an expanded section mounting and being
 * measured) costs the glide time instead of a jump along its curve. The clock never falls more
 * than `slack` behind the wall (review r6: the caller gives the base rung), so on a machine whose
 * every frame is long a glide ends about one rung late rather than three or four times its token.
 * Until it is that far behind the cap does nothing, so a single long frame still costs time.
 * Running back it takes the same per-frame step and has no catching up to do: the curve's steep
 * part comes last that way, and a wall's catch-up would land on it as the jump this clock is for.
 */
export function tickGlide(clock: GlideClock, now: number, slack: number): void {
  if (clock.start === null) {
    clock.start = now;
    clock.last = now;
    clock.elapsed = 0;
    return;
  }
  if (clock.back) {
    const step = Math.min(Math.max(0, now - clock.last), GLIDE_FRAME_MS);
    clock.elapsed = Math.max(0, clock.elapsed - step);
    clock.last = now;
    return;
  }
  const stepped =
    clock.elapsed + Math.min(Math.max(0, now - clock.last), GLIDE_FRAME_MS);
  clock.elapsed = Math.max(stepped, now - clock.start - slack);
  clock.last = now;
}

/**
 * The CSS animations a section's collapse or expand draws (studio-groups.css). `sectionMotion`
 * drives them on the transition's one clock.
 */
export const SECTION_ANIMATIONS: ReadonlySet<string> = new Set([
  "studio-group-frame-in",
  "studio-group-frame-out",
  "studio-group-card-in",
  "studio-group-content-in",
  "studio-group-leave",
  "studio-group-stack-paper",
  "studio-group-arrive",
]);

const STACK_PAPER = "studio-group-stack-paper";

/** The part of a CSS animation `sectionMotion` drives. */
export interface DrivenAnimation {
  /** A CSS animation's name (`CSSAnimation.animationName`). */
  readonly animationName?: string;
  readonly playState: string;
  currentTime: CSSNumberish | null;
  readonly effect: {
    getComputedTiming(): { endTime?: CSSNumberish };
  } | null;
  pause(): void;
  cancel(): void;
}

/** What `sectionMotion` asks of the page. */
export interface SectionMotionHost {
  /** The section animations running on the map now. */
  animations(): readonly DrivenAnimation[];
  now(): number;
  frame(run: () => void): number;
  cancelFrame(id: number): void;
  reduced(): boolean;
  /** How far a clock may fall behind the wall (`tickGlide`): the base rung. */
  slack(): number;
}

export type SectionWay = "open" | "close" | "enter";

/** One section's transition: its one clock and what is due on it. */
export interface SectionRun {
  section: string;
  way: SectionWay;
  clock: GlideClock;
  /** The clock's time the transition's current phase began at (`mark`). */
  origin: number;
  /** The clock's time its animations were last written (`turn` runs back from there). */
  written: number;
  /** How far the stack's paper edges had come when this transition took them over (`begin`). */
  carried: number;
  due: { at: number; task: () => void }[];
}

export type SectionMotion = ReturnType<typeof sectionMotion>;

/**
 * One clock for one section transition (review 2026-11-08 r6: fades on one clock, the line's
 * hand-over and the waits on the wall, and they parted under load). A frame loop, running only
 * while a transition has something left to do, moves each transition's clock with `tickGlide`,
 * and everything in the transition reads that clock:
 * - its CSS animations (`SECTION_ANIMATIONS`), paused the frame they are first seen in and moved
 *   to the clock's time each frame, their keyframes, rungs, delays and curve staying the
 *   stylesheet's. One seen late (a line React Flow draws a frame after its cards) goes to where
 *   the others are. Each frame shows the time the clock had a frame before, which is what the
 *   lines and the gliding cards paint in that frame: their React render follows the frame;
 * - its waits (`after`), so the section's states clear when its fades end, in clock time;
 * - its lines' hand-over (`handoverAt`, given `clockOf(section)`'s time).
 *
 * An animation stays held at its end until the stylesheet takes it away with its class; it is
 * never finished. Script that touches a CSS animation the stylesheet has already cancelled revives
 * it for good, and one finished with `fill: both` then holds its last frame on the node: a stack
 * that came back at opacity 0 and stayed there (critic r5). So an animation found idle is dropped
 * untouched, and whatever a transition still holds as it ends, is replaced or is stopped is
 * cancelled. Reduced motion turning on ends everything at once, its waits run with it.
 *
 * A transition reversed on the way (`turn`) keeps all of that and runs its clock back, so nothing
 * jumps to where the other way would start from (critic r6: cards .52 to 1.00, the stack .48 to 0).
 */
export function sectionMotion(host: SectionMotionHost) {
  const runs = new Map<string, SectionRun>();
  const driven = new Map<
    DrivenAnimation,
    { run: SectionRun; origin: number }
  >();
  let handle: number | null = null;

  const release = (run: SectionRun | null) => {
    for (const [animation, drive] of driven) {
      if (run && drive.run !== run) continue;
      driven.delete(animation);
      if (animation.playState !== "idle") animation.cancel();
    }
  };
  /** Reduced motion came on: nothing more to draw, and every wait is over now. */
  const settle = () => {
    release(null);
    const live = [...runs.values()];
    for (let pending = true; pending;) {
      pending = false;
      for (const run of live) {
        const due = run.due;
        run.due = [];
        for (const { task } of due) {
          pending = true;
          task();
        }
      }
    }
    runs.clear();
  };
  const tick = () => {
    handle = null;
    if (host.reduced()) {
      settle();
      return;
    }
    const now = host.now();
    const newest = [...runs.values()].at(-1);
    if (newest)
      for (const animation of host.animations()) {
        if (driven.has(animation) || animation.playState === "idle") continue;
        animation.pause();
        driven.set(animation, {
          run: newest,
          origin:
            animation.animationName === STACK_PAPER
              ? newest.origin - newest.carried
              : newest.origin,
        });
      }
    for (const [animation, { run, origin }] of driven) {
      // The stylesheet took it away (its class went): it is over, and must not be touched.
      if (animation.playState === "idle") {
        driven.delete(animation);
        continue;
      }
      const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
      animation.currentTime = Math.min(run.clock.elapsed - origin, end);
    }
    const slack = host.slack();
    for (const run of [...runs.values()]) {
      // Running back, what is due waits until the animations stand at its time: they were written
      // the clock's time above, so that is the time before this frame's step.
      const back = run.clock.back === true;
      run.written = run.clock.elapsed;
      tickGlide(run.clock, now, slack);
      const isDue = (d: { at: number }) =>
        back ? run.written <= d.at : d.at <= run.clock.elapsed;
      const ready = run.due.filter(isDue);
      run.due = run.due.filter((d) => !isDue(d));
      for (const { task } of ready) task();
      if (run.due.length > 0 || runs.get(run.section) !== run) continue;
      release(run);
      runs.delete(run.section);
    }
    // A task above may have begun a transition, which asked for this frame already.
    if (runs.size > 0) handle ??= host.frame(tick);
  };
  return {
    /** Starts `section`'s transition on a clock of its own; one it has running ends here. */
    begin(section: string, way: SectionWay): SectionRun {
      const old = runs.get(section);
      const run: SectionRun = {
        section,
        way,
        clock: { start: null, last: 0, elapsed: 0 },
        origin: 0,
        written: 0,
        carried: 0,
        due: [],
      };
      if (old) {
        // A stack's paper edges still sliding out go on sliding on this clock as it fades (critic
        // r8: they jumped). React Flow may move the node, and that restarts them (`tick`).
        for (const [animation, drive] of driven)
          if (drive.run === old && animation.animationName === STACK_PAPER) {
            run.carried = old.written - drive.origin;
            driven.set(animation, { run, origin: -run.carried });
          }
        release(old);
      }
      runs.delete(section);
      runs.set(section, run);
      handle ??= host.frame(tick);
      return run;
    },
    /**
     * Sends `section`'s running transition back the way it came from where it is: its animations
     * keep running on its clock, now running back, and `arrived` runs when they stand at their
     * start, instead of everything that was due. False if nothing of it is still moving, or
     * nothing runs: then there is no way back to draw, and the caller goes on as usual.
     */
    turn(section: string, arrived: () => void): boolean {
      const run = runs.get(section);
      if (!run || run.clock.back) return false;
      const own = [...driven].filter(([, drive]) => drive.run === run);
      const moving = own.some(
        ([animation, { origin }]) =>
          animation.playState !== "idle" &&
          run.clock.elapsed - origin <
            Number(animation.effect?.getComputedTiming().endTime ?? 0),
      );
      if (own.length > 0 && !moving) return false;
      run.way = run.way === "open" ? "close" : "open";
      run.due = [{ at: 0, task: arrived }];
      run.clock.back = true;
      // From what shows: the clock stands a frame ahead of it, one more step the way it was going.
      run.clock.elapsed = run.written;
      return true;
    },
    /** Runs `task` once `ms` have passed on `run`'s clock; nothing if the run has been replaced. */
    after(run: SectionRun, ms: number, task: () => void): void {
      run.due.push({ at: run.clock.elapsed + ms, task });
    },
    /** The animations first seen from now on belong to a phase that begins now. */
    mark(run: SectionRun): void {
      run.origin = run.clock.elapsed;
    },
    /** Whether `section`'s running transition holds its stack's paper edges on their way out. */
    sliding(section: string): boolean {
      const run = runs.get(section);
      return [...driven].some(
        ([animation, drive]) =>
          drive.run === run && animation.animationName === STACK_PAPER,
      );
    },
    /** The way `section`'s running transition goes, if it has one. */
    way(section: string): SectionWay | null {
      return runs.get(section)?.way ?? null;
    },
    /** `section`'s running transition's clock, if it has one. */
    clockOf(section: string): GlideClock | null {
      return runs.get(section)?.clock ?? null;
    },
    /** Ends everything without running what was due (the map unmounted). */
    stop(): void {
      if (handle !== null) host.cancelFrame(handle);
      handle = null;
      release(null);
      runs.clear();
    },
  };
}

/** A line's two ends on screen. */
export type LineEnds = { sx: number; sy: number; tx: number; ty: number };

/**
 * A line handed between a section's stack and its cards (studio-map.tsx, useHandover): where it
 * showed (`from`), how long it waits for the card it travels to (`delay`, that card's entry delay,
 * so it lands with its card), and which of its ends is on that card (`inside`). `outerAt` is where
 * its other end's port stood when the hand-over began.
 */
export type Handover = {
  from: LineEnds;
  delay: number;
  inside: "source" | "target";
  outerAt: LineEnds | null;
};

/**
 * Where a handed-over line shows `elapsed` ms into its transition (on the transition's clock, so
 * it stays with the fades however long the frames are; review r6), on its way from `from` to `to`
 * over `ms` on the standard curve (`glideEase`), and whether its trip is over. Its end inside the
 * section waits at `from` until its delay is over; with no ends to go to (`to` null) it is not
 * drawn. Its outer end stays on its card's live port all along (critic r7: it let go of a card
 * stepping aside, a 70 px gap); only if that end changes port at the hand-over does the difference
 * close over the same trip, as a jump between ports would show. The trip is over once its time is
 * up, whether it has ends or not (review r4: a trip whose ends went away never ended, and its frame
 * loop ran on).
 */
export function handoverAt(
  glide: Handover,
  to: LineEnds | null,
  elapsed: number,
  ms: number,
): { at: LineEnds | null; done: boolean } {
  const along = elapsed - glide.delay;
  const done = along >= ms;
  if (!to || done) return { at: to, done };
  const t = glideEase(Math.max(0, along) / ms);
  const { from, inside, outerAt } = glide;
  const end = (side: "source" | "target", key: keyof LineEnds) =>
    side === inside
      ? from[key] + (to[key] - from[key]) * t
      : to[key] + (outerAt ? (from[key] - outerAt[key]) * (1 - t) : 0);
  return {
    at: {
      sx: end("source", "sx"),
      sy: end("source", "sy"),
      tx: end("target", "tx"),
      ty: end("target", "ty"),
    },
    done,
  };
}

/**
 * The map's first view of an empty story: the "Add first scene" placeholder, card-sized at the
 * map's origin, centred at the readable zoom (`STUDIO_READABLE_ZOOM`, 0.8).
 */
export function emptyViewport(
  width: number,
  height: number,
  card: { width: number; height: number },
  zoom = STUDIO_READABLE_ZOOM,
): StudioViewport {
  return {
    x: (width - card.width * zoom) / 2,
    y: (height - card.height * zoom) / 2,
    zoom,
  };
}
