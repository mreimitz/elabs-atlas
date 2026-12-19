/**
 * DG-229: a story's comments where its editor draws it. On the slide canvas each open thread on
 * the slide, an element on it or an area of it is a pin at that place's top right corner (pins
 * closer than 24 px share one); on the story's map each scene card and each connection with a
 * thread has its pin. An area's rectangle is drawn while its thread is open or being written.
 *
 * A new one starts from the right-click menu (or Shift+F10, the Menu key): Add comment on the
 * slide, the element under the pointer, a scene card or a connection; Mark an area… on a slide,
 * then a drag draws it. C toggles the same area mode on the slide and Shift+C comments on the
 * selected element, else the slide. While a thread waits to be re-attached (its scene or
 * connection was removed) the same menu offers Attach comment here.
 *
 * Only where the story's comments are bound (`DiagramComments` with `surface="story"`): the
 * reader and the presentation never bind them, so they show none of this.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
} from "react";
import { FlowEdgeLabel } from "../compat/flow";
import {
  PointContextMenu,
  type PointMenuHandle,
} from "../interaction/context-menu-entries";
import { registerContextAction } from "../interaction/context-actions";
import {
  AREA_LABEL,
  type ContextTarget,
  type StoryTargetKind,
} from "../interaction/context-targets";
import { useCommentKeys, type CommentKeys } from "../shell/keymap";
import {
  COMMENT_ACTION_LABELS,
  canComment,
  commentModeOn,
  setCommentMode,
  useCommentMode,
} from "./comment-mode";
import { holdFocus } from "./hold-focus";
import {
  CLUSTER_SIZE,
  clusterTargets,
  clusterWidth,
} from "./marks/chip-layout";
import { CommentCluster } from "./marks/comment-chip";
import type { MarkThread } from "./marks/types";
import type { CommentAnchor } from "./model";
import { comments, storyThreads } from "./store";
import {
  connectionAnchorOf,
  sceneAnchorOf,
  slideArea,
  slidePick,
  slidePinAt,
  type Fraction,
  type FractionBox,
  type MapCardLike,
  threadPlace,
} from "./story-anchors";
import { useComments } from "./use-comments";

/** How far a press moves before it draws an area. */
const DRAG_PX = 4;
/** How much of a pin lies over its target's corner. */
const PIN_OVER = 10;

// ── The menu entries ─────────────────────────────────────────────────────────────────

let registrations = 0;
let removeActions: (() => void) | null = null;

function registerStoryActions(): () => void {
  const removals = [
    registerContextAction({
      id: "story-comment",
      group: "comment",
      label: COMMENT_ACTION_LABELS.add,
      story: true,
      when: ({ story }) => !!story?.anchor && canComment(),
      run: ({ story }) => {
        if (story?.anchor) comments.startComposer(story.anchor, story.label);
      },
    }),
    registerContextAction({
      id: "story-comment-area",
      group: "comment",
      label: COMMENT_ACTION_LABELS.area,
      story: true,
      when: ({ story }) => !!story?.markArea && canComment(),
      run: ({ story }) => story?.markArea?.(),
    }),
    registerContextAction({
      id: "story-reattach-comment",
      group: "comment",
      label: COMMENT_ACTION_LABELS.reattach,
      story: true,
      when: ({ story }) =>
        !!story?.anchor && comments.store.get().reattaching !== null,
      run: ({ story }) => {
        if (story?.anchor) void comments.reattach(story.anchor, story.label);
      },
    }),
  ];
  return () => removals.forEach((remove) => remove());
}

/** Where an opened thread is, in the story editor (`threadPlace`). */
export type ThreadPlace = ReturnType<typeof threadPlace>;

/**
 * DG-229 slice 3: a thread opened in the Comments panel (or from a pin) takes its view to its
 * place: the slides pane presents its slide, the map selects its card or connection. `go` runs
 * once per opened thread, with the source the editor holds then; an orphaned thread, a
 * read-only binding and a place outside the story's own (a linked section's part) go nowhere.
 */
export function useThreadPlace(
  text: string,
  go: (place: ThreadPlace) => void,
): void {
  const openId = useComments((s) =>
    s.host !== null && !s.host.readOnly ? s.openThreadId : null,
  );
  const latest = useRef({ text, go });
  useLayoutEffect(() => {
    latest.current = { text, go };
  });
  useEffect(() => {
    if (!openId) return;
    const state = comments.store.get();
    // A thread just posted here opens where the person already is: the view stays.
    if (state.postedThreadId === openId) return;
    const thread = state.threads.find((t) => t.id === openId);
    if (!thread || thread.orphaned) return;
    const place = threadPlace(thread.anchor, latest.current.text);
    if (place.slideId === null && place.mapId === null) return;
    latest.current.go(place);
  }, [openId]);
}

/** The story's menu entries, while a slide stage or a map that offers them is mounted. */
export function useStoryCommentActions(): void {
  useEffect(() => {
    registrations += 1;
    if (registrations === 1) removeActions = registerStoryActions();
    return () => {
      registrations -= 1;
      if (registrations === 0) {
        removeActions?.();
        removeActions = null;
      }
    };
  }, []);
}

/** A story target for the menu. */
export function storyTarget(
  kind: StoryTargetKind,
  anchor: CommentAnchor | null,
  label: string,
  markArea?: () => void,
): ContextTarget {
  return {
    kind,
    label,
    story: { anchor, label, ...(markArea ? { markArea } : {}) },
  };
}

/** The menu a story surface opens itself; `handle.openAt` is false when no entry applies. */
export function StoryCommentMenu({ handle }: { handle: Ref<PointMenuHandle> }) {
  return (
    <PointContextMenu
      handle={handle}
      slot="story-context-menu"
      headerSlot="story-context-menu-header"
    />
  );
}

/** Whether a right-click or a menu key on `target` is the editor's own (text being edited). */
export function editsText(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("input, textarea, select, [contenteditable='true']") !== null
  );
}

/** Whether a key opens the menu of what has focus (Shift+F10, the Menu key). */
export const isMenuKey = (event: { key: string; shiftKey: boolean }) =>
  event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");

// ── Pins ─────────────────────────────────────────────────────────────────────────────

interface Pin {
  threads: MarkThread[];
  x: number;
  y: number;
}

function Pins({ pins }: { pins: Pin[] }) {
  const focusedId = useComments((s) => s.focusedThreadId);
  return pins.map(({ threads, x, y }) => (
    <CommentCluster
      key={threads[0]!.id}
      threads={threads}
      x={x}
      y={y}
      width={clusterWidth(threads.length)}
      height={CLUSTER_SIZE}
      focused={threads.some((thread) => thread.id === focusedId)}
      onOpenMany={(ids) =>
        ids.length === 1
          ? comments.openThread(ids[0]!)
          : comments.openThreads(ids)
      }
      onFocus={(id) => comments.focus(id)}
    />
  ));
}

const sameAnchor = (a: CommentAnchor, b: CommentAnchor): boolean =>
  (a.kind === "scene" && b.kind === "scene" && a.sceneId === b.sceneId) ||
  (a.kind === "connection" &&
    b.kind === "connection" &&
    a.connectionId === b.connectionId);

function useAnchorThreads(anchor: CommentAnchor | null): MarkThread[] {
  const state = useComments((s) => s);
  return useMemo(
    () =>
      anchor
        ? storyThreads(state).filter((thread) =>
            sameAnchor(thread.anchor as CommentAnchor, anchor),
          )
        : [],
    [state, anchor],
  );
}

/** The pin of one map card, over the top right corner of the card it is drawn in. */
export function MapCommentPin({ anchor }: { anchor: CommentAnchor | null }) {
  const threads = useAnchorThreads(anchor);
  if (threads.length === 0) return null;
  const width = clusterWidth(threads.length);
  return (
    <span
      data-slot="story-map-comment-pin"
      className="nodrag nopan pointer-events-none absolute top-0 right-0 z-10"
      style={{
        width,
        height: CLUSTER_SIZE,
        transform: `translate(${width - PIN_OVER}px, ${PIN_OVER - CLUSTER_SIZE}px)`,
      }}
    >
      <Pins pins={[{ threads, x: 0, y: 0 }]} />
    </span>
  );
}

/** How far below a connection's label point its pin stands, clear of the label's pill. */
const EDGE_PIN_BELOW = 26;

/** The pin of one connection, just below its label point (`x`, `y`, flow coordinates). */
export function EdgeCommentPin({
  anchor,
  x,
  y,
}: {
  anchor: CommentAnchor | null;
  x: number;
  y: number;
}) {
  const threads = useAnchorThreads(anchor);
  if (threads.length === 0) return null;
  return (
    <FlowEdgeLabel
      x={x}
      y={y + EDGE_PIN_BELOW}
      data-slot="story-map-comment-pin"
      className="z-10"
      style={{ width: clusterWidth(threads.length), height: CLUSTER_SIZE }}
    >
      <Pins pins={[{ threads, x: 0, y: 0 }]} />
    </FlowEdgeLabel>
  );
}

/**
 * The map's menu (a right-click on a card or a connection, or Shift+F10 and the Menu key on the
 * one that has focus); `targetOf` reads which card or connection an element of the map is.
 */
export function MapCommentMenu({
  targetOf,
}: {
  targetOf: (element: Element) => ContextTarget | null;
}) {
  useStoryCommentActions();
  const point = useRef<HTMLSpanElement | null>(null);
  const menu = useRef<PointMenuHandle>(null);
  const latest = useRef(targetOf);
  useEffect(() => {
    latest.current = targetOf;
  });
  useEffect(() => {
    const map = point.current?.closest<HTMLElement>('[data-slot="studio-map"]');
    if (!map) return;
    const open = (
      event: Event,
      element: Element,
      at: { x: number; y: number },
    ) => {
      if (editsText(element)) return;
      const target = latest.current(element);
      if (target && menu.current?.openAt(target, at.x, at.y))
        event.preventDefault();
    };
    const onContextMenu = (event: MouseEvent) => {
      // The menu opens on its own point: that event is the menu's, not another right-click.
      if (point.current?.contains(event.target as Node)) return;
      if (event.target instanceof Element)
        open(event, event.target, { x: event.clientX, y: event.clientY });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isMenuKey(event) || !(event.target instanceof Element)) return;
      const box = event.target.getBoundingClientRect();
      open(event, event.target, {
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
      });
    };
    map.addEventListener("contextmenu", onContextMenu);
    map.addEventListener("keydown", onKeyDown);
    return () => {
      map.removeEventListener("contextmenu", onContextMenu);
      map.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  return (
    <span ref={point} hidden>
      <StoryCommentMenu handle={menu} />
    </span>
  );
}

/** A map card's and a map edge's target, for the menu. */
export function mapCardTarget(card: MapCardLike, label: string): ContextTarget {
  return storyTarget("story-scene", sceneAnchorOf(card), label);
}
export function mapEdgeTarget(
  edge: { connection: { id?: string | null } | null },
  label: string | null,
): ContextTarget {
  return storyTarget(
    "story-connection",
    connectionAnchorOf(edge),
    label || COMMENT_ACTION_LABELS.connectionLabel,
  );
}

// ── The slide canvas ─────────────────────────────────────────────────────────────────

interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The element ids drawn on the canvas under a client point, the innermost (smallest) first. */
export function elementsAt(
  canvas: HTMLElement,
  x: number,
  y: number,
): { id: string; label: string }[] {
  const hits: { id: string; label: string; area: number }[] = [];
  for (const element of canvas.querySelectorAll<HTMLElement>("[data-id]")) {
    const id = element.getAttribute("data-id");
    const box = element.getBoundingClientRect();
    if (
      !id ||
      box.width === 0 ||
      box.height === 0 ||
      x < box.left ||
      x > box.right ||
      y < box.top ||
      y > box.bottom
    )
      continue;
    const text = (element.getAttribute("aria-label") ?? element.textContent)
      ?.replace(/\s+/g, " ")
      .trim();
    hits.push({
      id,
      label: text ? text.slice(0, 60) : id,
      area: box.width * box.height,
    });
  }
  return hits.sort((a, b) => a.area - b.area);
}

/** What a press at a client point of the slide is on: an element written there, else the slide. */
export function slideTargetAt(
  canvas: HTMLElement | null,
  slideId: string,
  slideLabel: string,
  known: ReadonlySet<string> | null,
  at: { x: number; y: number } | null,
): { anchor: CommentAnchor | null; label: string } {
  const hits = canvas && at ? elementsAt(canvas, at.x, at.y) : [];
  const anchor = slidePick(
    slideId,
    hits.map((hit) => hit.id),
    known,
  );
  const label =
    anchor?.kind === "element"
      ? (hits.find((hit) => hit.id === anchor.elementId)?.label ??
        anchor.elementId)
      : slideLabel;
  return { anchor, label };
}

function boxOf(canvas: HTMLElement, frame: DOMRect) {
  return (id: string): FractionBox | null => {
    const element = canvas.querySelector<HTMLElement>(
      `[data-id="${CSS.escape(id)}"]`,
    );
    if (!element || frame.width === 0 || frame.height === 0) return null;
    const box = element.getBoundingClientRect();
    return {
      x: (box.left - frame.left) / frame.width,
      y: (box.top - frame.top) / frame.height,
      w: box.width / frame.width,
      h: box.height / frame.height,
    };
  };
}

function AreaBox({ area, frame }: { area: FractionBox; frame: Frame }) {
  return (
    <div
      data-slot="story-comment-area"
      aria-hidden="true"
      className="absolute border-2 border-dashed border-primary"
      style={{
        left: frame.left + area.x * frame.width,
        top: frame.top + area.y * frame.height,
        width: area.w * frame.width,
        height: area.h * frame.height,
      }}
    />
  );
}

export interface SlideCommentsProps {
  slideId: string;
  /** The slide's name, for a comment on it. */
  slideLabel: string;
  /** The presented slide's canvas (`SlideStage`'s `onCanvas`). */
  canvas: HTMLElement | null;
  /** The ids the story writes on its slides (`storyTargetsOf`); null: not read yet. */
  known: ReadonlySet<string> | null;
  /** The selected element's id on this slide, for Shift+C and Enter in area mode. */
  selected: string | null;
  /** Something that changes whenever the slide redraws (its source, the beat). */
  revision: string;
}

/** The slide stage's comment layer: its pins, an open area, and area mode. */
export function SlideComments(props: SlideCommentsProps) {
  const { slideId, canvas, revision } = props;
  const root = useRef<HTMLDivElement | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [tick, setTick] = useState(0);
  const mode = useCommentMode();
  const state = useComments((s) => s);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const element = root.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setTick((n) => n + 1));
    observer.observe(element);
    if (canvas) observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvas]);

  // The canvas sits letterboxed in the stage: the layer draws in the canvas's own box.
  const [pins, setPins] = useState<Pin[]>([]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !canvas) {
      setFrame(null);
      setPins([]);
      return;
    }
    const outer = element.getBoundingClientRect();
    const box = canvas.getBoundingClientRect();
    const next = {
      left: box.left - outer.left,
      top: box.top - outer.top,
      width: box.width,
      height: box.height,
    };
    setFrame(next);
    const measure = boxOf(canvas, box);
    const targets = storyThreads(state).flatMap((thread) => {
      const at: Fraction | null = slidePinAt(
        thread.anchor as CommentAnchor,
        slideId,
        measure,
      );
      if (!at) return [];
      const x = next.left + at.x * next.width;
      const y = next.top + at.y * next.height;
      return [
        {
          thread,
          kind: "frame" as const,
          box: { x, y, width: 0, height: 0 },
        },
      ];
    });
    setPins(
      clusterTargets(targets).map((group) => {
        const threads = group.map((target) => target.thread);
        const { x, y } = group[0]!.box;
        const width = clusterWidth(threads.length);
        return {
          threads,
          x: Math.min(x - PIN_OVER, outer.width - width),
          y: Math.max(0, y - CLUSTER_SIZE + PIN_OVER),
        };
      }),
    );
  }, [state, canvas, slideId, tick, revision]);

  const keys = useMemo<CommentKeys>(
    () => ({
      toggleMode: () => setCommentMode(!commentModeOn() && canComment()),
      commentOn: () => {
        setCommentMode(false);
        const { slideId, slideLabel, selected, known } = latest.current;
        if (!canComment()) return;
        const anchor = slidePick(slideId, [selected], known);
        if (anchor)
          comments.startComposer(
            anchor,
            anchor.kind === "element" ? anchor.elementId : slideLabel,
          );
      },
    }),
    [],
  );
  useCommentKeys(keys);
  useEffect(() => () => setCommentMode(false), []);

  const open = useComments((s) => {
    const thread = s.threads.find((entry) => entry.id === s.openThreadId);
    return thread?.orphaned ? undefined : thread?.anchor;
  });
  const composing = useComments((s) => s.composer?.anchor);
  const visible = useComments((s) => s.visible && s.host !== null);
  const shownArea = [composing, open].find(
    (anchor) => anchor?.kind === "rect" && anchor.slide === slideId,
  ) as FractionBox | undefined;

  return (
    <div
      ref={root}
      data-slot="story-slide-comments"
      className="pointer-events-none absolute inset-0"
    >
      {visible && shownArea && frame ? (
        <AreaBox area={shownArea} frame={frame} />
      ) : null}
      <Pins pins={pins} />
      {mode && frame ? <SlideAreaMode {...props} frame={frame} /> : null}
    </div>
  );
}

/** Area mode: a drag on the canvas marks an area, a click takes what is under it. */
function SlideAreaMode({
  slideId,
  slideLabel,
  canvas,
  known,
  selected,
  frame,
}: SlideCommentsProps & { frame: Frame }) {
  const layer = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ from: Fraction; to: Fraction } | null>(
    null,
  );
  useEffect(
    () =>
      holdFocus(
        () => layer.current,
        () => layer.current,
        undefined,
        undefined,
        { preventScroll: true },
      ),
    [],
  );
  const at = (event: PointerEvent<HTMLDivElement>): Fraction => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
    };
  };
  const moved =
    drag &&
    Math.hypot(
      (drag.to.x - drag.from.x) * frame.width,
      (drag.to.y - drag.from.y) * frame.height,
    ) >= DRAG_PX;
  const area = drag && moved ? slideArea(slideId, drag.from, drag.to) : null;
  const finish = (anchor: CommentAnchor | null, label: string) => {
    setCommentMode(false);
    if (anchor && canComment()) comments.startComposer(anchor, label);
  };
  return (
    <div
      ref={layer}
      data-slot="story-comment-mode"
      tabIndex={-1}
      aria-label={COMMENT_ACTION_LABELS.area}
      className="pointer-events-auto absolute cursor-crosshair touch-none outline-none"
      style={{
        left: frame.left,
        top: frame.top,
        width: frame.width,
        height: frame.height,
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDrag({ from: at(event), to: at(event) });
      }}
      onPointerMove={(event) => {
        if (drag) setDrag({ from: drag.from, to: at(event) });
      }}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={(event) => {
        if (!drag) return;
        setDrag(null);
        if (area) return finish(area, AREA_LABEL);
        const picked = slideTargetAt(canvas, slideId, slideLabel, known, {
          x: event.clientX,
          y: event.clientY,
        });
        finish(picked.anchor, picked.label);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        const anchor = slidePick(slideId, [selected], known);
        finish(
          anchor,
          anchor?.kind === "element" ? anchor.elementId : slideLabel,
        );
      }}
    >
      {area ? (
        <AreaBox
          area={area}
          frame={{ left: 0, top: 0, width: frame.width, height: frame.height }}
        />
      ) : null}
    </div>
  );
}
