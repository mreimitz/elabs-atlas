import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useReactFlow, type Node } from "../compat/flow";
// P4: flow exposes the instance but not this pure viewport helper.
import { getViewportForBounds, type Viewport } from "@xyflow/react";
import { chromeFit } from "../chrome/fit-padding";
import {
  FOLLOW_READABLE_ZOOM,
  STORY_COLLAPSED_CONTEXT,
  STORY_COLLAPSED_MAX_ZOOM,
  STORY_MARK_RISE,
  STORY_READABLE_ZOOM,
  overlayInsets,
  storyFrameViewport,
  type FrameRect,
} from "./frame-math";
import { storyOverlays } from "./story-overlays";
import { canvasChrome } from "../chrome/canvas-chrome";
import { motionMs, prefersReducedMotion } from "../motion";
import { useLens } from "../shell/lens-store";
import { storyPartsOf } from "../illustration/runtime/story-parts";
import { litStoryNodes, visibleStoryTarget } from "./visible-targets";
import {
  advanceProgress,
  followPosition,
  storyBoundsMatch,
} from "./camera-math";
import { storyActions, storyStore, useStory } from "./story-store";
import { sequenceCameraFrame } from "./sequence-story"; // DG-92
import { processCameraFrame } from "./process-story"; // DG-94
import {
  illustrationCameraFrame,
  illustrationCutMarkers,
  illustrationStoryChrome,
} from "./illustration-frame";
import { treeCameraFrame } from "./tree-story"; // DG-96
import { SEQ_PARTICIPANT_TYPE } from "../spec/flow-spec/sequence";

export function useStoryCamera(
  paneRef: RefObject<HTMLDivElement | null>,
  ready: boolean,
  nodes: readonly Node[],
  structure: string,
) {
  const flow = useReactFlow();
  const state = useStory((s) => s);
  const step =
    state.index === null ? undefined : state.story.steps[state.index];
  const technical = useLens(
    (s) => s.position === 0 && s.target === "technical",
  );
  const generation = useRef(0);
  const [litNodes, litEdges] = useMemo(
    () =>
      step
        ? [litStoryNodes(step.nodeIds, nodes), new Set(step.edgeIds)]
        : [null, null],
    [step, nodes],
  );
  const geometry = JSON.stringify(
    nodes.map((node) => [
      node.id,
      node.parentId,
      node.position.x,
      node.position.y,
      node.width,
      node.height,
      node.measured?.width,
      node.measured?.height,
      node.hidden,
    ]),
  );
  const fit = useRef<Viewport | null>(null);
  const original = useRef<{ source: string; viewport: Viewport } | null>(null);
  const cameraReady = useRef(false);
  const active = Boolean(step && technical);
  const [paneGeometry, setPaneGeometry] = useState("");
  useEffect(() => {
    const pane = paneRef.current?.querySelector<HTMLElement>(".react-flow");
    if (!pane) return;
    const chrome = canvasChrome(pane);
    const bar = chrome?.querySelector<HTMLElement>('[data-slot="story-bar"]');
    const observer = new ResizeObserver(() => measure());
    const watched = new Set<Element>();
    // Every overlay (title, legend, minimap, caption) can resize or appear: re-frame then.
    const watch = () => {
      for (const el of [
        pane,
        bar,
        ...pane.querySelectorAll(
          '.react-flow__panel,[data-slot="story-reading-panel"]',
        ),
        ...(chrome?.querySelectorAll(
          '.react-flow__panel,[data-slot="story-reading-panel"]',
        ) ?? []),
      ]) {
        if (el && !watched.has(el)) {
          watched.add(el);
          observer.observe(el);
        }
      }
    };
    const measure = () => {
      watch();
      const box = pane.getBoundingClientRect();
      const overlays = storyOverlays(pane)
        .map((r) => [r.x, r.y, r.width, r.height].map(Math.round).join(","))
        .join(";");
      setPaneGeometry(`${box.width}:${box.height}:${overlays}`);
    };
    const mutations = new MutationObserver(measure);
    // Story playback can lift the legend a row without resizing it.
    mutations.observe(chrome ?? pane, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-story-legend-lift"],
    });
    measure();
    return () => {
      observer.disconnect();
      mutations.disconnect();
    };
  }, [paneRef, active]);
  useEffect(() => {
    if (ready && technical && state.pendingPlay) storyActions.play();
  }, [ready, technical, state.pendingPlay]);
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane || !active) return;
    const manual = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          '[data-slot="story-bar"],[data-slot="diagram-title"],[data-slot="diagram-legend"]',
        )
      )
        return;
      storyActions.manual();
      generation.current++;
    };
    const chrome = canvasChrome(
      pane.querySelector<HTMLElement>(".react-flow") ?? pane,
    );
    for (const element of new Set([pane, chrome].filter(Boolean))) {
      element?.addEventListener("pointerdown", manual, true);
      element?.addEventListener("wheel", manual, true);
      element?.addEventListener("touchstart", manual, true);
    }
    const hidden = () => {
      if (document.hidden) manual(new Event("hidden"));
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      for (const element of new Set([pane, chrome].filter(Boolean))) {
        element?.removeEventListener("pointerdown", manual, true);
        element?.removeEventListener("wheel", manual, true);
        element?.removeEventListener("touchstart", manual, true);
      }
    };
  }, [active, paneRef]);
  useEffect(() => {
    const token = ++generation.current;
    cameraReady.current = false;
    const host = paneRef.current;
    if (host) {
      host.dataset.storyCameraReady = "false";
      host.dataset.storyCameraStep = step?.id ?? "";
    }
    if (!active || !step) {
      // A source/lens change invalidates the old camera; only an ordinary End restores it.
      if (original.current?.source !== state.source) original.current = null;
      else if (original.current && ready) {
        void flow.setViewport(original.current.viewport);
        original.current = null;
      }
      return;
    }
    if (!ready || !state.camera) return;
    const pane = paneRef.current?.querySelector<HTMLElement>(".react-flow");
    if (!pane) return;
    const selected = step.nodeIds.flatMap((id) => {
      const visible = visibleStoryTarget(id, flow.getNodes());
      const node = visible ? flow.getInternalNode(visible.id) : undefined;
      return node && !node.hidden
        ? [
            {
              ...node,
              parentId: undefined,
              position: node.internals.positionAbsolute,
            },
          ]
        : [];
    });
    if (!selected.length) return;
    if (!original.current)
      original.current = { source: state.source, viewport: flow.getViewport() };
    // DG-92: a sequence step frames its message rows, not the full height of the lifelines
    // its ends are; the participants stay `selected` for the settle check below.
    // Callout pins stand on their lifelines just above the rows (`StoryCallouts`), on any
    // column: the frame takes them in too.
    // DG-94: a process step frames its lit steps, bands, routes and labels (a route may bend
    // outside both of its ends); a sequence its message rows.
    const processFrame = processCameraFrame(
      step,
      flow.getNodes(),
      flow.getEdges(),
    );
    // DG-96: a tree step frames its lit subtree: cards, links, cross routes and labels.
    const treeFrame =
      processFrame ?? treeCameraFrame(step, flow.getNodes(), flow.getEdges());
    const illustrationFrame = illustrationCameraFrame(
      step,
      flow.getNodes(),
      (id) => {
        const n = selected.find((n) => n.id === id);
        return n
          ? {
              x: n.position.x,
              y: n.position.y,
              width: n.measured?.width ?? n.width ?? 0,
              height: n.measured?.height ?? n.height ?? 0,
            }
          : undefined;
      },
    );
    const row =
      illustrationFrame ??
      treeFrame ??
      sequenceCameraFrame(step, flow.getEdges(), (id) => {
        const node = flow.getInternalNode(id);
        if (!node || node.hidden || node.type !== SEQ_PARTICIPANT_TYPE)
          return undefined;
        const width = node.measured.width ?? node.width ?? 0;
        return node.internals.positionAbsolute.x + width / 2;
      });
    const framed = row
      ? [{ id: "", position: { x: row.x, y: row.y }, data: {}, ...row }]
      : selected;
    const bounds = row ?? flow.getNodesBounds(selected);
    const box = pane.getBoundingClientRect();
    // The chrome fit of what the step frames. A row frame (process, sequence) is one box, so the
    // fit's own `bounds` is that box. For lit nodes the camera keeps `getNodesBounds`, which also
    // places nodes inside zones (the fit's top-level node box skips them), as it always has; a
    // numeric padding would be read as a fraction, so the empty fallback is in px.
    const fitted = chromeFit(pane, framed, {
      minZoom: 0.05,
      maxZoom: 1.25,
    });
    let target = getViewportForBounds(
      row && fitted ? fitted.bounds : bounds,
      box.width,
      box.height,
      0.1,
      1.25,
      fitted?.padding ?? "24px",
    );
    if (!row) {
      // Every other step frames the union of everything it shows (lit nodes with the marker
      // standing above them, and the drawn paths of its flows) in the room the caption leaves.
      const rects: FrameRect[] = selected.map((node) => ({
        x: node.position.x,
        y: node.position.y - STORY_MARK_RISE,
        width: node.measured?.width ?? node.width ?? 0,
        height: (node.measured?.height ?? node.height ?? 0) + STORY_MARK_RISE,
      }));
      for (const id of step.edgeIds) {
        const path = edgePath(pane, id);
        if (!path) continue;
        const b = path.getBBox();
        rects.push({ x: b.x, y: b.y, width: b.width, height: b.height });
      }
      // Targets stay clear of every overlay, not only the caption (title, legend, minimap, zoom).
      const insets = overlayInsets(
        { width: box.width, height: box.height },
        storyOverlays(pane),
      );
      const nodesNow = flow.getNodes();
      const firstTarget = step.nodeIds
        .map((id) => visibleStoryTarget(id, nodesNow))
        .find((n) => n !== undefined);
      const focusNode =
        firstTarget && selected.find((n) => n.id === firstTarget.id);
      // A target folded into a collapsed zone shows the zone card with its surroundings.
      const substituted = step.nodeIds.some((id) => {
        const v = visibleStoryTarget(id, nodesNow);
        return (
          v !== undefined &&
          (v.id !== id ||
            Boolean((v.data as { collapsed?: boolean }).collapsed))
        );
      });
      const cardBox = selected.length
        ? flow.getNodesBounds(selected)
        : { width: 0, height: 0 };
      const free = storyFrameViewport(
        rects,
        { width: box.width, height: box.height },
        insets,
        { minZoom: 0.05, maxZoom: 1.25 },
        32,
        {
          ...(substituted
            ? {
                maxZoom: STORY_COLLAPSED_MAX_ZOOM,
                context:
                  Math.max(cardBox.width, cardBox.height) *
                  STORY_COLLAPSED_CONTEXT,
              }
            : {}),
          ...(step.camera !== "follow" && focusNode
            ? {
                readableZoom: STORY_READABLE_ZOOM,
                focus: [
                  {
                    x: focusNode.position.x,
                    y: focusNode.position.y - STORY_MARK_RISE,
                    width: focusNode.measured?.width ?? focusNode.width ?? 0,
                    height:
                      (focusNode.measured?.height ?? focusNode.height ?? 0) +
                      STORY_MARK_RISE,
                  },
                ],
              }
            : {}),
        },
      );
      if (free) target = free;
    }
    if (illustrationFrame) {
      const size = { width: box.width, height: box.height };
      const insets = overlayInsets(size, storyOverlays(pane));
      const toFlow = (point: { x: number; y: number }) =>
        flow.screenToFlowPosition(point, { snapToGrid: false });
      const rects: FrameRect[] = [
        illustrationFrame,
        ...illustrationStoryChrome(
          step,
          flow.getNodes(),
          (id) => {
            const node = flow.getInternalNode(id);
            return node && !node.hidden
              ? {
                  ...node.internals.positionAbsolute,
                  width: node.measured.width ?? node.width ?? 0,
                  height: node.measured.height ?? node.height ?? 0,
                }
              : undefined;
          },
          pane,
          toFlow,
        ),
      ];
      const fitRects = () =>
        storyFrameViewport(
          rects,
          size,
          insets,
          { minZoom: 0.05, maxZoom: 2 },
          44,
        );
      let framed = fitRects();
      // A neighbouring part's marker the frame would slice at the stage's edge is framed whole;
      // the wider frame may reach one more, so this settles in at most two refits.
      for (let pass = 0; framed && pass < 2; pass++) {
        const z = framed.zoom;
        const view = {
          x: -framed.x / z,
          y: -framed.y / z,
          width: box.width / z,
          height: box.height / z,
        };
        const inner = {
          x: view.x + insets.left / z,
          y: view.y + insets.top / z,
          width: view.width - (insets.left + insets.right) / z,
          height: view.height - (insets.top + insets.bottom) / z,
        };
        const cut = illustrationCutMarkers(step, pane, toFlow, view, inner);
        if (!cut.length) break;
        rects.push(...cut);
        framed = fitRects();
      }
      target = framed ?? target;
    }
    fit.current = target;
    // Follow pans along the flows only when the whole union cannot be read at once.
    const follows =
      step.camera === "follow" &&
      !prefersReducedMotion() &&
      target.zoom < FOLLOW_READABLE_ZOOM;
    if (follows) {
      target =
        followViewport(
          pane,
          step.follow,
          storyStore.get().progress,
          target.zoom,
        ) ?? target;
    }
    const from = flow.getViewport();
    const duration = motionMs("camera");
    const start = performance.now();
    let frame = 0;
    const apply = (time: number) => {
      if (token !== generation.current) return;
      const amount =
        duration === 0 ? 1 : Math.min(1, (time - start) / duration);
      const eased = amount * amount * (3 - 2 * amount);
      const viewport = {
        x: from.x + (target.x - from.x) * eased,
        y: from.y + (target.y - from.y) * eased,
        zoom: from.zoom + (target.zoom - from.zoom) * eased,
      };
      if (amount < 1) {
        void flow.setViewport(viewport);
        frame = requestAnimationFrame(apply);
      } else {
        const latest = follows
          ? followViewport(
              pane,
              step.follow,
              storyStore.get().progress,
              fit.current?.zoom ?? target.zoom,
            )
          : null;
        // The viewport API resolves asynchronously; publish readiness only after its DOM
        // commit. A superseding step/layout/source still owns the cancellation token.
        void flow.setViewport(latest ?? viewport).then(() => {
          if (token !== generation.current) return;
          let committed = latest ?? viewport;
          const deadline = performance.now() + 2000;
          const confirmGeometry = () => {
            if (token !== generation.current) return;
            const sought = follows
              ? followViewport(
                  pane,
                  step.follow,
                  storyStore.get().progress,
                  committed.zoom,
                )
              : null;
            if (
              sought &&
              (sought.x !== committed.x ||
                sought.y !== committed.y ||
                sought.zoom !== committed.zoom)
            ) {
              committed = sought;
              void flow.setViewport(sought).then(() => {
                if (token === generation.current)
                  frame = requestAnimationFrame(confirmGeometry);
              });
              return;
            }
            const paneBox = pane.getBoundingClientRect();
            const elements = new Map(
              [...pane.querySelectorAll<HTMLElement>(".react-flow__node")].map(
                (element) => [element.dataset.id, element],
              ),
            );
            const matches = selected.every((node) => {
              const element = elements.get(node.id);
              if (!element) return false;
              const rendered = element.getBoundingClientRect();
              return storyBoundsMatch(rendered, {
                x: paneBox.x + committed.x + node.position.x * committed.zoom,
                y: paneBox.y + committed.y + node.position.y * committed.zoom,
                width:
                  (node.measured?.width ?? node.width ?? 0) * committed.zoom,
                height:
                  (node.measured?.height ?? node.height ?? 0) * committed.zoom,
              });
            });
            if (!matches) {
              // A hidden or superseded graph must never run an unseen step indefinitely.
              if (performance.now() >= deadline) storyActions.manual();
              else frame = requestAnimationFrame(confirmGeometry);
              return;
            }
            cameraReady.current = true;
            if (host) host.dataset.storyCameraReady = "true";
          };
          frame = requestAnimationFrame(confirmGeometry);
        });
      }
    };
    frame = requestAnimationFrame(apply);
    return () => {
      if (generation.current === token) generation.current = token + 1;
      cancelAnimationFrame(frame);
    };
  }, [
    active,
    step,
    state.source,
    state.camera,
    technical,
    ready,
    structure,
    geometry,
    paneGeometry,
    flow,
    paneRef,
  ]);
  useEffect(() => {
    if (!active || !step || !state.playing || !ready) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const current = storyStore.get();
      if (
        !current.playing ||
        current.index !== state.index ||
        current.source !== state.source
      )
        return;
      const elapsed = cameraReady.current ? Math.min(100, now - last) : 0;
      last = now;
      const progress = advanceProgress(
        current.progress,
        elapsed,
        step.duration,
      );
      storyStore.set({ progress });
      if (progress >= 1) {
        if ((current.index ?? 0) + 1 < current.story.steps.length)
          storyActions.go((current.index ?? 0) + 1, true);
        else storyActions.pause();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, ready, step, state.index, state.source, state.playing]);
  useEffect(() => {
    if (
      !active ||
      !step ||
      !ready ||
      !state.camera ||
      !cameraReady.current ||
      !fit.current ||
      prefersReducedMotion() ||
      step.camera !== "follow" ||
      fit.current.zoom >= FOLLOW_READABLE_ZOOM
    )
      return;
    const pane = paneRef.current?.querySelector<HTMLElement>(".react-flow");
    const viewport = pane
      ? followViewport(pane, step.follow, state.progress, fit.current.zoom)
      : null;
    if (viewport) void flow.setViewport(viewport);
  }, [active, step, ready, state.progress, state.camera, flow, paneRef]);
  // Changes to positions caused by layout must settle before fitting. Node dim attributes do
  // not invalidate the camera, and neither does ordinary selection.
  const releaseForDrill = useCallback(() => {
    if (storyStore.get().index === null) return undefined;
    const viewport = original.current?.viewport ?? flow.getViewport();
    generation.current++;
    original.current = null;
    storyActions.end();
    return viewport;
  }, [flow]);
  // DG-173: the step's `<element>.<part>` targets, for inline illustrations to hold.
  const storyParts = useMemo(() => storyPartsOf(step), [step]);
  return { litNodes, litEdges, storyParts, releaseForDrill };
}

/**
 * The drawn path of a flow (or the folded-group proxy that carries it), in flow space. DG-138:
 * exported for the step figure's frame.
 */
export function edgePath(
  pane: HTMLElement,
  flowId: string,
): SVGPathElement | null {
  const edge = [
    ...pane.querySelectorAll<SVGGElement>(".react-flow__edge"),
  ].find(
    (element) =>
      element.dataset.id === flowId ||
      (element.dataset.id?.startsWith("flow-group-proxy__") &&
        element.dataset.id.endsWith(`__${flowId}`)),
  );
  return (
    edge?.querySelector<SVGPathElement>("path.react-flow__edge-path") ?? null
  );
}

function followViewport(
  pane: HTMLElement,
  follow: readonly { edgeId: string; reverse: boolean }[],
  progress: number,
  fitZoom: number,
): Viewport | null {
  const at = followPosition(progress, follow.length);
  const item = at ? follow[at.index] : undefined;
  if (!at || !item) return null;
  const edge = [
    ...pane.querySelectorAll<SVGGElement>(".react-flow__edge"),
  ].find(
    (element) =>
      element.dataset.id === item.edgeId ||
      (element.dataset.id?.startsWith("flow-group-proxy__") &&
        element.dataset.id.endsWith(`__${item.edgeId}`)),
  );
  const path = edge?.querySelector<SVGPathElement>(
    "path.react-flow__edge-path",
  );
  if (!path) return null;
  const point = path.getPointAtLength(
    path.getTotalLength() * (item.reverse ? 1 - at.fraction : at.fraction),
  );
  const box = pane.getBoundingClientRect();
  const chrome = canvasChrome(pane);
  const bar = (
    chrome?.querySelector<HTMLElement>('[data-slot="story-reading-panel"]') ??
    chrome?.querySelector<HTMLElement>('[data-slot="story-bar"]')
  )?.getBoundingClientRect();
  const usable = bar ? Math.max(80, bar.top - box.top - 16) : box.height * 0.65;
  const zoom = Math.min(1.25, Math.max(fitZoom, 0.65));
  return {
    x: box.width / 2 - point.x * zoom,
    y: usable / 2 - point.y * zoom,
    zoom,
  };
}
