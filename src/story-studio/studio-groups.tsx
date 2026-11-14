/**
 * DG-293 (owner decision 2026-11-07, "a group is a section"): grouping scenes on the story map.
 * The author picks two or more scenes (Shift or Cmd/Ctrl click, or Shift drag a box) and Groups
 * them into one named section; its frame collapses to one stacked card and expands again, and
 * dragging the frame moves the whole group in the story order at once, with an Undo message.
 *
 * Everything written is a story operation (`groupPlan` in section-model.ts: createSection plus
 * the default route's stops; `ungroupSection`; `moveStop` through `slotDrop`; `layoutMove`), run
 * as one undoable studio step, so the map, the outline and an MCP client write the same bytes.
 * This module holds the gestures, the frame's name field and menu, and the motion; the map
 * (studio-map.tsx) only calls in, so the two stay apart. Reduced motion: no animation.
 */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from "@elabs-ai/components-ui";
import { Ellipsis, GripVertical, Group, Pencil, Ungroup } from "lucide-react";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { flushSync } from "react-dom";
import { useStore } from "@xyflow/react";
import type { Node, NodeChange, NodeProps } from "../compat/flow";
import { MOTION, motionMs, prefersReducedMotion } from "../motion";
import { dispatchStoryOperations } from "../spec/story-ops/dispatch";
import type { StudioContext } from "./extensions";
import {
  SECTION_ANIMATIONS,
  sectionMotion,
  slotDrop,
  type IsRestricted,
  type MapDecision,
  type SectionMotionHost,
  type SectionRun,
} from "./map-drop";
import {
  GROUP_LABELS,
  groupPlan,
  isOwnedSection,
  ungroupRefusal,
} from "./section-model";
import {
  CARD,
  FRAME,
  ancestorsOf,
  nearestSlot,
  titleOf,
  type MapCard,
  type MapFrame,
  type MapGraph,
  type RouteSlot,
  type StudioModel,
} from "./studio-model";
import {
  STUDIO_MESSAGES,
  studioActions,
  studioState,
  useStudioState,
} from "./studio-store";
import { studioRefusedToast, studioUndoToast } from "./studio-toast";
import { lockProps } from "./studio-model";

/**
 * How long a frame takes to close before its stacked card shows: the tokens' base rung, the one
 * studio-groups.css animates on (0 under reduced motion, so nothing waits).
 */
export const groupMotionMs = (): number => motionMs("base");
/** The last card of a section whose entry waits longer than the one before it. */
const ENTRY_STEPS = 6;
/**
 * How long a section's card waits to come in as its section opens (studio-groups.css,
 * `--group-index`): a quarter of the fast rung per card before it, the first at once (critic r4:
 * at the stack's place, it fades in as the stack fades out); 0 under reduced motion.
 */
export const enterDelayMs = (index: number): number =>
  (Math.min(Math.max(index, 0), ENTRY_STEPS) * motionMs("fast")) / 4;
/**
 * Runs `run` two frames on, once React Flow has measured what mounted unseen (its ports are read
 * in the frame after a node mounts).
 */
const afterMeasure = (run: () => void) =>
  requestAnimationFrame(() => requestAnimationFrame(run));
/** A set of section ids less one, the same set when it holds no such id. */
const without = (ids: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  if (!ids.has(id)) return ids;
  const next = new Set(ids);
  next.delete(id);
  return next;
};
/** The frame's drag handle: its header row. */
export const FRAME_HANDLE = "studio-section-frame-handle";
const FRAME_PREFIX = "frame:";

/** The section a dragged node id stands for: a frame's section, or the id itself. */
export const draggedId = (id: string): string =>
  id.startsWith(FRAME_PREFIX) ? id.slice(FRAME_PREFIX.length) : id;

/**
 * The point of a dragged node that finds its route slot: a card's centre, or for an open frame
 * the centre of its first card's place, so a group lands where its first scene would.
 */
export function dragPoint(drag: { id: string; x: number; y: number }): {
  x: number;
  y: number;
} {
  const frame = drag.id.startsWith(FRAME_PREFIX);
  return {
    x: drag.x + (frame ? FRAME.pad : 0) + CARD.width / 2,
    y: drag.y + (frame ? FRAME.top : 0) + CARD.height / 2,
  };
}

/**
 * Shows a change's message with the studio's Undo, bottom centre; Undo after a later change
 * undoes nothing and says so (studio-toast.ts, shared with the map's reorder).
 */
function undoToast(
  context: StudioContext,
  message: string,
  what: string,
): void {
  studioUndoToast({
    path: context.path,
    message,
    what,
    undo: context.undo ? () => context.undo?.() : null,
    duration: 8000,
  });
}

/** Says why nothing was written, on screen and to the live region. */
function refusedToast(context: StudioContext, reason: string): void {
  studioRefusedToast(context, reason);
}

/**
 * Groups `ids` into a new section as one undoable step: refused in words, otherwise the frame
 * shows open, the map greets it and the message offers Undo. Returns the new section's id.
 */
export function groupScenes(
  context: StudioContext,
  ids: readonly string[],
  renameOnMap = true,
): string | null {
  if (!context.editable) return null;
  const plan = groupPlan(context.model, context.text, ids);
  if (!plan.ok) {
    refusedToast(context, plan.reason);
    return null;
  }
  if (!context.apply(plan.operations, plan.label)) return null;
  studioActions.grouped(context.path, plan.id, renameOnMap);
  context.announce(plan.done);
  undoToast(context, plan.done, "grouping");
  return plan.id;
}

/** Ungroups an owned section as one undoable step; its scenes take its place in the order. */
export function ungroupScenes(context: StudioContext, id: string): boolean {
  if (!context.editable || !isOwnedSection(context.model, id)) return false;
  const operations = [{ op: "ungroupSection" as const, id }];
  const dry = dispatchStoryOperations(context.text, operations);
  if (!dry.ok) {
    // Review R4: the sentence names what holds the section (the link, by its scenes' titles).
    refusedToast(
      context,
      STUDIO_MESSAGES.refused(ungroupRefusal(context.model, id, dry)),
    );
    return false;
  }
  const title = titleOf(context.model, id);
  if (!context.apply(operations, GROUP_LABELS.ungroupLabel(title)))
    return false;
  const done = GROUP_LABELS.ungrouped(title);
  context.announce(done);
  undoToast(context, done, "ungrouping");
  return true;
}

/**
 * The Group button's box on the map (its node centres the button in it). Its clearance is 12 px
 * on screen at the map's 0.8 first view: 15 map units (critic 2026-11-08 measured 9 px at 12).
 */
export const GROUP_BAR = { width: 220, height: 32, clearance: 15 } as const;
/** How far above a row its go-to lane runs (`gotoLane`'s gap). */
const GOTO_GAP = 28;

/**
 * Where the Group button stands: centred over the picked cards, its bottom `clearance` above the
 * highest go-to lane of their row (28 above the row's highest card or frame header), so it sits
 * clear of the cards, the frames' headers and any line along the row.
 */
export function groupBarPlace(
  graph: MapGraph,
  cards: readonly Pick<MapCard, "x" | "y" | "width" | "height">[],
): { x: number; y: number } {
  const left = Math.min(...cards.map((c) => c.x));
  const right = Math.max(...cards.map((c) => c.x + c.width));
  const top = Math.min(...cards.map((c) => c.y));
  const bottom = Math.max(...cards.map((c) => c.y + c.height));
  const row = [...graph.cards, ...graph.frames].filter(
    (box) => box.y < bottom && box.y + box.height > top,
  );
  const rowTop = Math.min(top, ...row.map((box) => box.y));
  return {
    x: Math.round((left + right) / 2 - GROUP_BAR.width / 2),
    y: rowTop - GOTO_GAP - GROUP_BAR.clearance - GROUP_BAR.height,
  };
}

// ---------------------------------------------------------------------------------------------
// The map's part

interface GroupApi {
  readOnly: boolean;
  /** The section whose name field is open on its frame. */
  renaming: string | null;
  startRename(id: string): void;
  /** Writes the name (null leaves it); `refocus` returns focus to the frame (Enter, Escape). */
  rename(id: string, title: string | null, refocus?: boolean): void;
  ungroup(id: string, byKey?: boolean): void;
  group(ids: readonly string[]): void;
  /** The section whose frame is closing (it animates out, then collapses). */
  closing: string | null;
  /** Sections whose frame and cards are animating in (a fresh group, an expand). */
  entering: ReadonlySet<string>;
  /** The section whose frame takes focus back after its name field closed (Enter, Escape). */
  refocus: string | null;
  refocused(): void;
  /** A section's place on the default route (0-based), or null. */
  stopOf(id: string): number | null;
}

/** A press of a section's Expand or Collapse. */
export interface SectionPress {
  button: HTMLElement;
  /** Enter or Space (a keyboard's click has no detail): only they draw the ring on what is next. */
  byKey: boolean;
}
export const sectionPress = (
  event: ReactMouseEvent<HTMLElement>,
): SectionPress => ({
  button: event.currentTarget,
  byKey: event.detail === 0,
});

interface FocusHanding {
  section: string;
  to: "expand" | "collapse" | "card";
  /** The section's cards, nested sections opened, first to last. */
  cards: readonly string[];
  /** What holds focus now, and the node it stands on, which leaves whole. */
  from: Element | null;
  leaving: Element | null;
  ring: boolean;
  map: HTMLElement | null;
  /** Where what held focus stood, when it held it: the place its nearest neighbour is told from. */
  place?: MapPoint | null;
  /** When a line held focus, its two cards: they win a tie for nearest. */
  ends?: readonly string[];
}
/** A place on the map, in the map's own units. */
interface MapPoint {
  x: number;
  y: number;
}
/** An element's centre in the map's units: the camera can move between noting it and using it. */
const placeOf = (
  element: Element,
  map: HTMLElement | null,
): MapPoint | null => {
  const viewport = map?.querySelector<HTMLElement>(".react-flow__viewport");
  if (!map || !viewport) return null;
  const { a: zoom, e, f } = new DOMMatrix(viewport.style.transform);
  const box = element.getBoundingClientRect();
  const pane = map.getBoundingClientRect();
  return {
    x: (box.left + box.width / 2 - pane.left - e) / zoom,
    y: (box.top + box.height / 2 - pane.top - f) / zoom,
  };
};
/**
 * The control focus goes to, once it can take it: a stack still trading places with its frame is
 * `inert` or hidden from assistive technology, and its Expand is not the section's yet.
 */
const partnerOf = ({ section, to, cards, map }: FocusHanding) => {
  const id = CSS.escape(section);
  if (to === "collapse")
    return map?.querySelector<HTMLElement>(
      `[data-slot="studio-section-frame"][data-section-id="${id}"] [data-slot="studio-section-collapse"]`,
    );
  if (to === "expand")
    return map?.querySelector<HTMLElement>(
      `.react-flow__node:not([inert], [aria-hidden="true"]) [data-slot="studio-section-card"][data-section-id="${id}"] [data-slot="studio-section-expand"]`,
    );
  for (const card of cards) {
    const node = map?.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(card)}"][tabindex]:not([aria-hidden="true"])`,
    );
    if (node) return node;
  }
  return null;
};
/** A section's direct members in order, each nested section followed by its own. */
const cardsOf = (
  model: StudioModel,
  id: string,
  seen = new Set<string>([id]),
): string[] => {
  const section = model.story?.sections.find((s) => s.id === id);
  if (!section) return [];
  return [...section.scenes, ...section.details].flatMap((member) => {
    if (seen.has(member)) return [];
    seen.add(member);
    return [member, ...cardsOf(model, member, seen)];
  });
};
/** The change messages' host: focus on it is on no part of the map. */
const MESSAGES = "[data-sonner-toaster]";
/** The sections around `id`, innermost first. */
const ownersOf = (
  model: StudioModel,
  id: string,
  seen: readonly string[] = [],
): string[] => {
  const owner = model.story?.sections.find(
    ({ id: own, scenes, details }) =>
      own &&
      !seen.includes(own) &&
      (scenes.includes(id) || details.includes(id)),
  )?.id;
  return owner ? [owner, ...ownersOf(model, owner, [...seen, owner])] : [];
};
const handleOf = (section: string) =>
  `[data-slot="studio-section-frame"][data-section-id="${CSS.escape(section)}"] [data-slot="${FRAME_HANDLE}"]`;
/**
 * Settles a pressed Expand or Collapse in the commit React Flow draws its nodes in, before the
 * browser paints: the store is what moves them, a frame or so after the map's own state.
 */
export function SectionFocusHandover({ settle }: { settle(): void }) {
  const nodes = useStore((store) => store.nodes);
  useLayoutEffect(settle, [nodes, settle]);
  return null;
}

const GroupContext = createContext<GroupApi | null>(null);
export const GroupProvider = GroupContext.Provider;
const useGroups = () => useContext(GroupContext);

interface Drag {
  id: string;
  x: number;
  y: number;
}

export interface SectionGroupsArgs {
  path: string;
  context: StudioContext;
  model: StudioModel;
  graph: MapGraph;
  readOnly: boolean;
  slots: readonly RouteSlot[];
  drag: Drag | null;
  isRestricted: IsRestricted;
  /** The map's own collapse (store + selection + announcement). */
  onToggle(section: string, collapsed: boolean): void;
  /** Brings a control focus was handed to into view, when it lies outside it. */
  reveal(control: HTMLElement): void;
  /** Brings a section's whole frame into view: a new group is what the person looks for. */
  revealFrame(section: string): void;
  /** The map's way to show a refused or unchanged drop at its target. */
  decide(
    decision: MapDecision,
    at: { x: number; y: number; card: string; move: boolean },
  ): void;
}

/** The map's grouping: picks, Group, frame drags, the frame's name and menu, and motion. */
export function useSectionGroups({
  path,
  context,
  model,
  graph,
  readOnly,
  slots,
  drag,
  isRestricted,
  onToggle,
  reveal,
  revealFrame,
  decide,
}: SectionGroupsArgs) {
  const state = useStudioState(path);
  const picked = state.picked;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  // The section whose expand was reversed on the way (`sectionMotion.turn`).
  const [turned, setTurned] = useState<string | null>(null);
  const [stacking, setStacking] = useState<string | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const [refocus, setRefocus] = useState<string | null>(null);
  const [entering, setEntering] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // Only reduced motion's swaps wait on the wall: a timer and two frames, nothing to keep step with.
  const timers = useRef<number[]>([]);
  const later = useCallback((ms: number, run: () => void) => {
    timers.current.push(window.setTimeout(run, ms));
  }, []);
  const swapping = useRef(new Set<string>());
  // Everything else runs on its transition's one clock (`sectionMotion`).
  const motion = useMemo(() => sectionMotion(sectionMotionHost(path)), [path]);
  useEffect(
    () => () => {
      motion.stop();
      for (const t of timers.current) window.clearTimeout(t);
      timers.current = [];
      swapping.current.clear();
      setClosing(null);
      setOpening(null);
      setTurned(null);
      setStacking(null);
      setPreparing(null);
      setEntering(new Set());
    },
    [motion],
  );
  const greet = useCallback(
    (run: SectionRun) => {
      const id = run.section;
      setEntering((s) => new Set(s).add(id));
      motion.after(run, groupMotionMs() * 3, () =>
        setEntering((s) => without(s, id)),
      );
    },
    [motion],
  );
  // A fresh group: its frame animates in and its name opens for editing.
  const fresh = state.fresh;
  const seen = useRef(fresh?.request ?? 0);
  const freshShown = state.freshShown;
  const placed = state.camera !== null;
  useEffect(() => {
    if (!fresh) return;
    // Shown once, whichever map comes first: a phone's opens later, with its tab, and a greeting or
    // a name field has no place by then. Each opening after that keeps the camera it finds. A map
    // opening for the first time places its camera first, which would undo this.
    if (fresh.request !== freshShown && placed) {
      studioActions.freshShown(path, fresh.request);
      revealFrame(fresh.id);
    }
    if (fresh.request === seen.current) return;
    seen.current = fresh.request;
    if (!prefersReducedMotion()) greet(motion.begin(fresh.id, "enter"));
    if (!readOnly && fresh.rename) setRenaming(fresh.id);
  }, [fresh, freshShown, placed, path, greet, motion, readOnly, revealFrame]);

  /**
   * Focus never falls to the page (`story-studio.tsx`): a section's Expand and Collapse hand it to
   * each other. The pressed one leaves with what it stands on, at a moment the motion decides, so
   * the press is only noted here; `settleFocus` hands it over in the commit that draws the other.
   * A press that changes nothing (the way back already running) notes nothing.
   */
  const handing = useRef<FocusHanding | null>(null);
  const handOver = useCallback(
    (section: string, collapsed: boolean, press?: SectionPress) => {
      if (!press) return;
      handing.current = {
        section,
        to: collapsed ? "expand" : "collapse",
        cards: cardsOf(model, section),
        from: press.button,
        leaving: press.button.closest(".react-flow__node"),
        ring: press.byKey,
        map: press.button.closest<HTMLElement>(".react-flow"),
      };
    },
    [model],
  );
  /**
   * What holds focus on this map, should an Undo or Redo take it with no press under way: nothing
   * tells the map, it only finds focus fallen. What it stood on is noted now, while the model knows.
   */
  const holding = useRef<{
    control: Element;
    id: string;
    cards: readonly string[];
    map: HTMLElement | null;
    travels: number;
    place: MapPoint | null;
    ends?: readonly string[];
  } | null>(null);
  const byKey = useRef(false);
  useEffect(() => {
    const note = ({ target }: FocusEvent) => {
      const control = target instanceof Element ? target : null;
      // The message's own Undo, pressed: what it takes away is what held focus before the press.
      if (control?.closest(MESSAGES)) return;
      const map = control?.closest<HTMLElement>(
        `[data-slot="studio-map"][data-path="${CSS.escape(path)}"] .react-flow`,
      );
      const id =
        control
          ?.closest("[data-section-id]")
          ?.getAttribute("data-section-id") ??
        control?.closest(".react-flow__node")?.getAttribute("data-id") ??
        "";
      holding.current =
        control && map
          ? {
              control,
              id,
              cards: cardsOf(model, id),
              map,
              travels: studioState(path).travels,
              place: placeOf(control, map),
            }
          : null;
    };
    const key = () => (byKey.current = true);
    const pointer = () => (byKey.current = false);
    document.addEventListener("focusin", note);
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", pointer, true);
    return () => {
      document.removeEventListener("focusin", note);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", pointer, true);
    };
  }, [model, path]);
  const settleFocus = useCallback(() => {
    const at = document.activeElement;
    const fell = !at || at === document.body;
    // On a message whose Undo took what held focus: it goes with the message, a moment later.
    const inMessage = !!at?.closest(MESSAGES);
    const held = holding.current;
    if (
      !handing.current &&
      (fell || inMessage) &&
      held &&
      !held.control.isConnected &&
      held.travels !== studioState(path).travels
    ) {
      // The section's own place first (the frame or stack that is left), then what it held, then
      // what now holds it.
      const owners = ownersOf(model, held.id);
      holding.current = null;
      handing.current = {
        section: owners[0] ?? held.id,
        to: "card",
        cards: [held.id, ...held.cards, ...owners],
        from: inMessage ? at : held.control,
        leaving: null,
        ring: byKey.current,
        map: held.map,
        place: held.place,
        ends: held.ends,
      };
    }
    // Where a card will stand: the commit that draws an Undo has not moved the cards yet.
    const centreOf = (id: string | null | undefined) => {
      const drawn = graph.cards.find((c) => c.id === id);
      return drawn
        ? { x: drawn.x + drawn.width / 2, y: drawn.y + drawn.height / 2 }
        : null;
    };
    // A control inside a card measures from its card, so a frame's own controls match nothing; a
    // line stands halfway between its two cards.
    const lineOf = (control: Element) => {
      const id = control.closest(".react-flow__edge")?.getAttribute("data-id");
      return graph.edges.find((e) => e.id === id);
    };
    const standing = (control: Element) => {
      const line = lineOf(control);
      if (!line)
        return centreOf(
          control.closest(".react-flow__node")?.getAttribute("data-id"),
        );
      const from = centreOf(line.source);
      const to = centreOf(line.target);
      return from && to
        ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
        : null;
    };
    // `note` measures what holds focus when focus comes, and a card can glide after that with no
    // focus event: this keeps the place where it rests, for the next Undo to measure from.
    const heldWhereItStands = (control: Element) => {
      const place = standing(control);
      if (!place || holding.current?.control !== control) return;
      holding.current.place = place;
      const line = lineOf(control);
      holding.current.ends = line ? [line.source, line.target] : [];
    };
    if (held) heldWhereItStands(held.control);
    const hand = handing.current;
    if (!hand) return;
    // Tabbed or clicked away meanwhile: focus is where the author put it. A Tab that stayed on what
    // is leaving (the frame's menu) is still handed over, when that goes.
    if (!fell && at !== hand.from && !hand.leaving?.contains(at)) {
      handing.current = null;
      return;
    }
    const to = partnerOf(hand);
    if (to) {
      handing.current = null;
      to.focus({ preventScroll: true, focusVisible: hand.ring });
      heldWhereItStands(to);
      // What focus lands on can stand outside the map, on a section wider than the room left for
      // it. Only a key needs the camera to follow; a pointer's person is looking where they pressed.
      if (hand.ring) reveal(to);
      return;
    }
    if (!fell) return;
    // Mid-way, neither control stands yet: what does holds focus until one comes.
    if (model.story?.sections.some((s) => s.id === hand.section)) {
      const holder =
        hand.map?.querySelector<HTMLElement>(handleOf(hand.section)) ??
        hand.map;
      holder?.focus({ preventScroll: true, focusVisible: false });
      hand.from = holder ?? null;
      hand.leaving = null;
      return;
    }
    // Undo took what held it, so none will: the nearest card it did not hold takes focus, as one can
    // show a key's ring and a Redo that brings the section back leaves it standing. Focus there ends
    // the hand, above: the Redo must not take it from there either.
    const place = hand.place ?? held?.place;
    const cards = [
      ...(hand.map?.querySelectorAll<HTMLElement>(
        '.react-flow__node[tabindex]:not([aria-hidden="true"])',
      ) ?? []),
    ].filter((card) => !hand.cards.includes(card.dataset.id ?? ""));
    const distance = (card: HTMLElement) => {
      if (!place) return 0;
      const there = standing(card) ?? placeOf(card, hand.map);
      return there ? Math.hypot(there.x - place.x, there.y - place.y) : 0;
    };
    // A line's two cards are equally far from its midpoint, and on an even map others can be too: a
    // card the line touched wins that over one it did not.
    const ends = hand.ends ?? held?.ends ?? [];
    const isEnd = (card: HTMLElement) => ends.includes(card.dataset.id ?? "");
    const nearest = cards.reduce<HTMLElement | null>((best, card) => {
      if (!best) return card;
      const gap = distance(card) - distance(best);
      return gap < 0 || (gap === 0 && isEnd(card) && !isEnd(best))
        ? card
        : best;
    }, null);
    (nearest ?? hand.map)?.focus({
      preventScroll: true,
      focusVisible: hand.ring,
    });
    if (nearest) heldWhereItStands(nearest);
    if (hand.ring && nearest) reveal(nearest);
  }, [graph, model, path, reveal]);
  /** Focus on the frame (its Focus and Collapse go): on to the first of its cards drawn. */
  const focusCards = useCallback(
    (section: string, press?: SectionPress) => {
      if (!press) return;
      handing.current = {
        section,
        to: "card",
        cards: cardsOf(model, section),
        from: press.button,
        leaving: press.button.closest(".react-flow__node"),
        ring: press.byKey,
        map: press.button.closest<HTMLElement>(".react-flow"),
      };
    },
    [model],
  );
  /**
   * What holds focus in a stack leaving an expand, when it goes: the press that began the expand was
   * settled long ago, and a Tab or a press may have taken focus back into it since.
   */
  const handOverLeaving = useCallback(() => {
    const at = document.activeElement;
    const leaving = at?.closest(".studio-stack-leaving");
    const section = leaving?.getAttribute("data-id");
    if (!at || !leaving || !section) return;
    handing.current = {
      section,
      to: "collapse",
      cards: cardsOf(model, section),
      from: at,
      leaving,
      ring: at.matches(":focus-visible"),
      map: leaving.closest<HTMLElement>(".react-flow"),
    };
  }, [model]);

  /**
   * Collapse closes the frame onto its first card's place while the cards and their lines leave
   * together and the stack fades in there (no beat with neither, critic 2026-11-08 and r8); expand
   * animates the frame in while the stack fades out and the cards fade in (critic r4). Over
   * either, the lines that cross the section's edge travel between the stack's ports and the
   * cards' (`handover`); opening, until the last card's entry is over, and handed back to their
   * own lines a frame after. All of it runs on the transition's one clock (`sectionMotion`), and a
   * toggle the other way ends whatever the section had running: its animations, its waits and its
   * states go together. A second click the same way changes nothing.
   *
   * Under reduced motion it takes no time. The swap waits only until React Flow has measured what
   * comes in, unseen, so frame, cards and every line arrive in one painted frame (critic r4 and
   * r5: it blinked the crossing lines out for two frames, then the inner line for one): closing,
   * the stack is mounted unseen under the closing frame (`handover`); opening, the cards are, under
   * the stack (`preparing`).
   */
  const toggle = useCallback(
    (section: string, collapsed: boolean, press?: SectionPress) => {
      const ms = groupMotionMs();
      if (!ms) {
        handOver(section, collapsed, press);
        if (swapping.current.has(section)) return;
        swapping.current.add(section);
        if (collapsed) setClosing(section);
        else setPreparing(section);
        later(0, () =>
          afterMeasure(() => {
            // The map went meanwhile: nothing to swap.
            if (!swapping.current.delete(section)) return;
            setClosing((s) => (s === section ? null : s));
            setPreparing((s) => (s === section ? null : s));
            onToggle(section, collapsed);
          }),
        );
        return;
      }
      const way = collapsed ? "close" : "open";
      // Coming back from a reversed expand: it arrives closed, there is no third way to draw.
      if (motion.clockOf(section)?.back) return;
      handOver(section, collapsed, press);
      if (motion.way(section) === way) return;
      // A collapse during an expand runs the expand back from where it is (critic r6). Everything
      // keeps its class until it stands at its start; then the classes go and the section closes in
      // one commit, as a class gone a frame early would show the cards at full strength.
      if (
        collapsed &&
        motion.way(section) === "open" &&
        motion.turn(section, () => {
          // The expand stopped the stack's paper edges on their way out: they go on from there, as
          // the stack stands again (their full way in one frame, at this landing).
          const sliding = motion.sliding(section);
          flushSync(() => {
            setTurned((s) => (s === section ? null : s));
            setOpening((s) => (s === section ? null : s));
            if (!sliding) setStacking((s) => (s === section ? null : s));
            setEntering((s) => without(s, section));
            onToggle(section, true);
          });
          if (!sliding) return;
          const run = motion.begin(section, "close");
          motion.after(run, Math.max(0, ms * 2 - run.carried), () =>
            setStacking((s) => (s === section ? null : s)),
          );
        })
      ) {
        setTurned(section);
        return;
      }
      const run = motion.begin(section, way);
      setEntering((s) => without(s, section));
      setOpening((s) => (s === section ? null : s));
      if (!collapsed) {
        setClosing((s) => (s === section ? null : s));
        onToggle(section, false);
        greet(run);
        setOpening(section);
        motion.after(run, ms + enterDelayMs(ENTRY_STEPS), () =>
          afterMeasure(() => {
            handOverLeaving();
            setOpening(null);
            setStacking((s) => (s === section ? null : s));
          }),
        );
        return;
      }
      setStacking((s) => (s === section ? null : s));
      setClosing(section);
      motion.after(run, ms, () => {
        setClosing(null);
        onToggle(section, true);
        setStacking(section);
        motion.mark(run);
        motion.after(run, ms * 2, () => setStacking(null));
      });
    },
    [onToggle, greet, later, motion, handOver, handOverLeaving],
  );

  const group = useCallback(
    (ids: readonly string[]) => {
      if (readOnly) return;
      groupScenes(context, ids);
    },
    [context, readOnly],
  );
  const ungroup = useCallback(
    (id: string, byKey = false) => {
      if (readOnly) return;
      setRenaming(null);
      // The menu's trigger leaves with the frame, so its returned focus would reach nothing.
      const cards = cardsOf(context.model, id);
      const from = document.activeElement;
      if (!ungroupScenes(context, id)) return;
      const map = document.querySelector<HTMLElement>(
        `[data-slot="studio-map"][data-path="${CSS.escape(path)}"] .react-flow`,
      );
      handing.current = {
        section: id,
        to: "card",
        cards,
        from,
        leaving:
          map
            ?.querySelector(
              `[data-slot="studio-section-frame"][data-section-id="${CSS.escape(id)}"]`,
            )
            ?.closest(".react-flow__node") ?? null,
        ring: byKey,
        map,
      };
    },
    [context, readOnly, path],
  );
  const rename = useCallback(
    (id: string, title: string | null, refocus = false) => {
      setRenaming(null);
      if (refocus) setRefocus(id);
      const old = titleOf(model, id);
      const next = title?.trim() ?? "";
      if (readOnly || !next || next === old) return;
      context.apply([{ op: "renameScene", id, title: next }], `Rename ${old}`);
    },
    [context, model, readOnly],
  );
  const api = useMemo<GroupApi>(
    () => ({
      readOnly,
      renaming,
      startRename: (id) => !readOnly && setRenaming(id),
      rename,
      ungroup,
      group,
      closing,
      entering,
      refocus,
      refocused: () => setRefocus(null),
      stopOf: (id) => {
        const index = model.route?.stops.indexOf(id) ?? -1;
        return index === -1 ? null : index;
      },
    }),
    [
      readOnly,
      renaming,
      rename,
      ungroup,
      group,
      closing,
      entering,
      refocus,
      model,
    ],
  );

  /** Shift or Cmd/Ctrl click and a Shift box pick cards together; a plain click picks one. */
  const onSelectChanges = useCallback(
    (changes: NodeChange[]): boolean => {
      const selects = changes.filter(
        (c): c is Extract<NodeChange, { type: "select" }> =>
          c.type === "select" && !c.id.includes(":"),
      );
      if (!selects.length) return false;
      const current = new Set(
        picked.length ? picked : state.selection ? [state.selection] : [],
      );
      for (const c of selects)
        if (c.selected) current.add(c.id);
        else current.delete(c.id);
      const ids = [...current].filter((id) =>
        graph.cards.some((card) => card.id === id),
      );
      const added = selects.filter((c) => c.selected).map((c) => c.id);
      const last = added[added.length - 1] ?? null;
      if (ids.length >= 2) {
        studioActions.select(path, last ?? ids[ids.length - 1]!);
        studioActions.pick(path, ids);
      } else if (last) studioActions.select(path, last);
      else if (picked.length && ids.length === 1)
        studioActions.select(path, ids[0]!);
      return true;
    },
    [picked, state.selection, graph, path],
  );

  /** A frame or section card dropped: on a slot the group moves at once (Undo in the message). */
  const onDragStop = useCallback(
    (node: Node): boolean => {
      if (readOnly) return false;
      const isFrame = node.id.startsWith(FRAME_PREFIX);
      const id = draggedId(node.id);
      const card = graph.cards.find((c) => c.id === id);
      if (!isFrame && card?.kind !== "section") return false;
      const point = dragPoint({ id: node.id, ...node.position });
      const slot = nearestSlot(slots, point.x, point.y);
      if (slot) {
        const decision = slotDrop(
          model,
          context.text,
          id,
          slot.index,
          isRestricted,
        );
        if (decision.kind !== "propose") {
          decide(decision, {
            x: slot.x - 144,
            y: slot.y + 28,
            card: id,
            move: true,
          });
          return true;
        }
        if (context.apply(decision.operations, decision.label)) {
          context.announce(decision.done);
          undoToast(context, decision.done, "move");
        }
        return true;
      }
      if (!isFrame) return false; // a collapsed card moves as any card does
      const frame = graph.frames.find((f) => f.id === id);
      if (!frame) return true;
      const dx = Math.round(node.position.x - frame.x);
      const dy = Math.round(node.position.y - frame.y);
      if (!dx && !dy) return true;
      const inside = graph.cards.filter((c) =>
        ancestorsOf(model, c.id).includes(id),
      );
      const own = model.positions[id];
      const operations = [
        ...inside.map((c) => ({
          op: "layoutMove" as const,
          id: c.id,
          x: Math.round(c.x + dx),
          y: Math.round(c.y + dy),
        })),
        ...(own
          ? [
              {
                op: "layoutMove" as const,
                id,
                x: Math.round(own.x + dx),
                y: Math.round(own.y + dy),
              },
            ]
          : []),
      ];
      context.apply(operations, GROUP_LABELS.movedOnMap(titleOf(model, id)));
      return true;
    },
    [readOnly, graph, slots, model, context, isRestricted, decide],
  );

  const dragging = drag?.id.startsWith(FRAME_PREFIX) ? drag : null;
  const draggedFrame = dragging
    ? (graph.frames.find((f) => f.id === draggedId(dragging.id)) ?? null)
    : null;

  /** A frame node: draggable by its header, following the drag, animating in or out. */
  const frameNode = useCallback(
    (frame: MapFrame, base: Node): Node => {
      const moved = draggedFrame?.id === frame.id ? dragging : null;
      return {
        ...base,
        position: moved ? { x: moved.x, y: moved.y } : base.position,
        // A dragged group draws above the cards it passes over, below the route slots (10).
        ...(moved ? { zIndex: 4 } : {}),
        draggable: !readOnly,
        dragHandle: `[data-slot="${FRAME_HANDLE}"]`,
        className: "studio-frame-node",
        // When its scenes move (a reorder, a collapse or expand, Undo) the frame glides to its
        // new place and size on the tokens' base rung; held in a drag it follows the pointer, and
        // reduced motion (motionMs is 0) puts it there at once (studio-groups.css).
        style: {
          ...base.style,
          ["--frame-glide" as string]: `${moved ? 0 : motionMs("base")}ms`,
          ["--frame-ease" as string]: MOTION.ease,
        },
      };
    },
    [draggedFrame, dragging, readOnly],
  );

  /** A card's place among the cards of the section it comes in with, or -1. */
  const enterIndex = useCallback(
    (id: string): number => {
      const chain = ancestorsOf(model, id);
      const enteringIn = chain.find((at) => entering.has(at));
      return enteringIn
        ? graph.cards
            .filter((c) => ancestorsOf(model, c.id).includes(enteringIn))
            .findIndex((c) => c.id === id)
        : -1;
    },
    [model, entering, graph],
  );

  /** A card node: carried along with its dragged frame, animating with its group. */
  const cardNode = useCallback(
    (card: MapCard, base: Node): Node => {
      const chain = ancestorsOf(model, card.id);
      let node = base;
      if (draggedFrame && dragging && chain.includes(draggedFrame.id))
        node = {
          ...node,
          position: {
            x: card.x + dragging.x - draggedFrame.x,
            y: card.y + dragging.y - draggedFrame.y,
          },
          zIndex: 5,
        };
      const inGroup = enterIndex(card.id);
      const motion =
        closing && chain.includes(closing)
          ? "studio-group-card-close"
          : inGroup >= 0
            ? "studio-group-card-enter"
            : stacking === card.id
              ? "studio-group-stack-enter"
              : null;
      if (!motion) return node;
      return {
        ...node,
        className: motion,
        style: { ...node.style, ["--group-index" as string]: inGroup },
      };
    },
    [model, draggedFrame, dragging, enterIndex, closing, stacking],
  );

  /**
   * A line that leaves with a closing section's cards: both its ends are inside it. A line with one
   * end outside stays drawn and lands on the stack, as expand keeps it (critic 2026-11-08 r2: the
   * section blinked to a bare box with no line in or out).
   */
  const edgeLeaves = useCallback(
    (source: string, target: string): boolean =>
      closing !== null &&
      [source, target].every((id) => ancestorsOf(model, id).includes(closing)),
    [closing, model],
  );

  /**
   * The section whose stack and cards are trading places: closing (the stack takes over at the
   * end) or opening (the cards took over at the start), for the base rung either way. The map
   * keeps the stack mounted unseen meanwhile and draws a line that crosses the section's edge
   * from the side being arrived at, its end travelling there (studio-map.tsx, StudioEdge).
   */
  const handover = useMemo(
    () =>
      closing
        ? {
            section: closing,
            way: "close" as const,
            instant: prefersReducedMotion(),
            clock: motion.clockOf(closing),
            back: false,
          }
        : opening
          ? {
              section: opening,
              way: "open" as const,
              instant: prefersReducedMotion(),
              clock: motion.clockOf(opening),
              back: turned === opening,
              // Clicked while its paper edges slide out: they go on (`sectionMotion.begin`).
              sliding: stacking === opening,
            }
          : null,
    [closing, opening, turned, stacking, motion],
  );

  /**
   * Opening, a line inside the section comes in with the later of its two cards (critic r4: it
   * drew at full strength between two unseen cards): that card's place in the section, or null.
   */
  const edgeEnters = useCallback(
    (source: string, target: string): number | null => {
      if (!opening) return null;
      if (
        ![source, target].every((id) =>
          ancestorsOf(model, id).includes(opening),
        )
      )
        return null;
      const index = Math.max(enterIndex(source), enterIndex(target));
      return index >= 0 ? index : null;
    },
    [opening, model, enterIndex],
  );
  /** How long a line that crosses the section's edge waits for the card it travels to. */
  const enterDelay = useCallback(
    (id: string): number => enterDelayMs(enterIndex(id)),
    [enterIndex],
  );

  /**
   * The floating Group button over two or more picked cards (never on a read-only map): centred
   * over them and above the row's go-to lane (critic f6, C3), so no line runs under it.
   */
  const extraNodes = useMemo<Node[]>(() => {
    if (readOnly || picked.length < 2) return [];
    const cards = graph.cards.filter((c) => picked.includes(c.id));
    if (cards.length < 2) return [];
    const { x, y } = groupBarPlace(graph, cards);
    return [
      {
        id: "group:bar",
        type: "studio-group-bar",
        position: { x, y },
        width: GROUP_BAR.width,
        height: GROUP_BAR.height,
        data: { ids: cards.map((c) => c.id) },
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: 30,
      },
    ];
  }, [readOnly, picked, graph]);

  /** Cmd/Ctrl+G groups the picked cards. */
  const onKeyDown = useCallback(
    (event: {
      key: string;
      metaKey: boolean;
      ctrlKey: boolean;
      preventDefault(): void;
    }) => {
      if (readOnly) return;
      if (event.key.toLowerCase() !== "g" || !(event.metaKey || event.ctrlKey))
        return;
      if (picked.length < 2) return;
      event.preventDefault();
      group(picked);
    },
    [readOnly, picked, group],
  );

  // One object while its parts hold: the map's node list depends on it, and a fresh object on
  // each of a glide's frames rebuilt every node, so every card, the frame and every line drew
  // again 60 times a second (review r4: frames about 33 ms apart through an expand).
  return useMemo(
    () => ({
      api,
      picked,
      toggle,
      settleFocus,
      focusCards,
      onSelectChanges,
      onDragStop,
      frameNode,
      cardNode,
      edgeLeaves,
      edgeEnters,
      enterDelay,
      handover,
      preparing,
      extraNodes,
      onKeyDown,
    }),
    [
      api,
      picked,
      toggle,
      settleFocus,
      focusCards,
      onSelectChanges,
      onDragStop,
      frameNode,
      cardNode,
      edgeLeaves,
      edgeEnters,
      enterDelay,
      handover,
      preparing,
      extraNodes,
      onKeyDown,
    ],
  );
}

/**
 * What `sectionMotion` drives on this map: the section's CSS animations, not the Group button's
 * rise, which shares the card's keyframes and belongs to no transition.
 */
function sectionMotionHost(path: string): SectionMotionHost {
  return {
    animations: () =>
      (
        document
          .querySelector(
            `[data-slot="studio-map"][data-path="${CSS.escape(path)}"]`,
          )
          ?.getAnimations({ subtree: true }) ?? []
      ).filter(
        (animation) =>
          animation instanceof CSSAnimation &&
          SECTION_ANIMATIONS.has(animation.animationName) &&
          !(
            animation.effect instanceof KeyframeEffect &&
            animation.effect.target?.matches('[data-slot="studio-group-bar"]')
          ),
      ),
    now: () => performance.now(),
    frame: (run) => requestAnimationFrame(run),
    cancelFrame: (id) => cancelAnimationFrame(id),
    reduced: prefersReducedMotion,
    slack: groupMotionMs,
  };
}

// ---------------------------------------------------------------------------------------------
// What the frame and the bar draw

/** The frame's motion attribute: entering, closing or none. */
export function useFrameMotion(id: string): "enter" | "close" | undefined {
  const groups = useGroups();
  if (!groups) return undefined;
  if (groups.closing === id) return "close";
  return groups.entering.has(id) ? "enter" : undefined;
}

/**
 * The frame's title, or its name field while it is being named (Enter keeps, Escape leaves, and
 * both give focus back to the frame's menu, review R3). Like a card's head (critic f6, C4) it
 * carries a grip, first in the header, while the frame can be dragged, and its "Stop n" while the
 * section is a stop of the default route.
 */
export function FrameTitle({ id, title }: { id: string; title: string }) {
  const groups = useGroups();
  const field = useRef<HTMLInputElement | null>(null);
  const label = useRef<HTMLSpanElement | null>(null);
  const done = useRef(false);
  const naming = groups?.renaming === id && !groups.readOnly;
  const refocus = !naming && groups?.refocus === id;
  useEffect(() => {
    if (!refocus || !groups) return;
    groups.refocused();
    const frame = label.current?.closest('[data-slot="studio-section-frame"]');
    const menu = frame?.querySelector<HTMLElement>(
      '[data-slot="studio-section-menu"]',
    );
    (menu ?? label.current)?.focus({ preventScroll: true });
  }, [refocus, groups]);
  const stop = groups?.stopOf(id) ?? null;
  // The grip goes first in the header (order-first), before the section glyph, as on a card.
  const lead =
    groups && !groups.readOnly ? (
      <GripVertical
        aria-hidden="true"
        data-slot="studio-section-frame-grip"
        className="order-first size-3.5 shrink-0 text-muted-foreground"
      />
    ) : null;
  const after =
    stop !== null ? (
      <span
        className="shrink-0 text-meta text-muted-foreground"
        data-slot="studio-section-frame-stop"
      >
        · {GROUP_LABELS.stop(stop + 1)}
      </span>
    ) : null;
  if (naming && groups) {
    return (
      <>
        {lead}
        <Input
          ref={(el) => {
            field.current = el;
            if (el && document.activeElement !== el) {
              done.current = false;
              el.focus();
              el.select();
            }
          }}
          defaultValue={title}
          aria-label={GROUP_LABELS.renameField(title)}
          data-slot="studio-section-rename"
          className="nodrag h-7 max-w-56 text-body"
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") {
              event.preventDefault();
              done.current = true;
              groups.rename(id, event.currentTarget.value, true);
            } else if (event.key === "Escape") {
              event.preventDefault();
              done.current = true;
              groups.rename(id, null, true);
            }
          }}
          onBlur={(event) => {
            if (!done.current) groups.rename(id, event.currentTarget.value);
          }}
        />
        {after}
      </>
    );
  }
  return (
    <>
      {lead}
      <span
        ref={label}
        tabIndex={-1}
        className="min-w-0 truncate font-medium outline-none"
        data-slot="studio-section-frame-title"
        onDoubleClick={() => groups?.startRename(id)}
      >
        {title}
      </span>
      {after}
    </>
  );
}

/** The frame's menu: Rename and Ungroup (an owned section only). */
export function FrameMenu({ id, title }: { id: string; title: string }) {
  const groups = useGroups();
  // Review R1: Rename opens the name field only once the menu has closed. Opened from the item's
  // select, the field took focus while the closing menu still held it: the menu took focus back
  // (and then gave it to its trigger), the field blurred at once and kept the old name.
  const naming = useRef(false);
  // Enter or Space on the item: only they draw the ring on what is next. Radix's click is no sign:
  // it has no detail either for a pointer that opened the menu and let go on the item.
  const keyed = useRef(false);
  if (!groups) return null;
  const lock = lockProps(groups.readOnly);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-sm"
          variant="ghost"
          className="nodrag"
          data-slot="studio-section-menu"
          aria-label={GROUP_LABELS.menu(title)}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        data-slot="studio-section-actions"
        onCloseAutoFocus={(event) => {
          if (!naming.current) return;
          naming.current = false;
          event.preventDefault();
          groups.startRename(id);
        }}
      >
        <DropdownMenuItem
          {...lock}
          data-slot="studio-section-rename-item"
          onSelect={() => {
            naming.current = true;
          }}
        >
          <Pencil aria-hidden="true" />
          {GROUP_LABELS.rename}
        </DropdownMenuItem>
        <DropdownMenuItem
          {...lock}
          data-slot="studio-section-ungroup"
          onKeyDown={(event) => {
            keyed.current = event.key === "Enter" || event.key === " ";
          }}
          onPointerUp={() => {
            keyed.current = false;
          }}
          onSelect={() => groups.ungroup(id, keyed.current)}
        >
          <Ungroup aria-hidden="true" />
          {GROUP_LABELS.ungroup}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The Group button floating over the picked cards. */
export const GroupBarNode = memo(function GroupBarNode({
  data,
}: NodeProps<Node<{ ids: string[] }>>) {
  const groups = useGroups();
  return (
    <div className="studio-group-bar nodrag nopan" data-slot="studio-group-bar">
      <Button
        size="sm"
        className="shadow-md"
        data-slot="studio-group"
        aria-keyshortcuts="Meta+G Control+G"
        onClick={() => groups?.group(data.ids)}
      >
        <Group aria-hidden="true" />
        {GROUP_LABELS.group(data.ids.length)}
      </Button>
    </div>
  );
});
