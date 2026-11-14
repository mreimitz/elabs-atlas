/**
 * DG-225 D3: the box layer over the slide stage (milestone: "Box drag/resize with snapping →
 * exactly one line of the source changes per drop"). It sits in `SlideStage`'s `overlay` and
 * draws, over the presented canvas, one frame per positionable box (`[data-box][data-id]` inside
 * a `[data-region][data-positionable]`):
 *
 * - The selected box shows a selection frame, a move handle and eight resize handles. A drag
 *   previews on the slide itself (the rendered box follows the pointer) and writes nothing; the
 *   drop writes once, through `setBoxGeometry`: only that box's `x y w h` values change, one
 *   source line (P14, positions are directive attributes).
 * - Snapping is `snapBox`'s: 8 screen px, at most one guide per axis, to the box's region, the
 *   other boxes and the template's fixed chrome (manifest rectangles), drawn by `SnapLines`
 *   while the drag lasts. `RegionOutlines` shows the layout's regions while a box is selected.
 * - Keyboard: a box frame is in the Tab order; focus selects it, arrows nudge it through `nudge`
 *   (`NUDGE_STEP` per cent of its region, Shift `NUDGE_STEP_LARGE`), Escape (the app's layer
 *   stack, `useLayer`) clears the selection, and Escape during a drag cancels the drag.
 * - Fixed chrome (the manifest's `fixed` zones) is locked: it gets a target that shows a lock and
 *   a short hint and never moves; every engine call passes the zone names as `options.chrome`.
 * - A refusal from the engine is shown as it is worded; nothing partial is written.
 * - Read-only (`editable` false), or before the stage has a canvas, the layer draws nothing.
 *
 * The canvas may be letterboxed in the stage's box, so the layer places its own canvas box from
 * `canvas.getBoundingClientRect()` relative to its root (the overlay box), and scales canvas px
 * to screen px with `scale`. Stacking inside the overlay is `OVERLAY_Z`'s (`overlay-order.ts`),
 * shared with the slot layer: chrome targets at `chrome`, box frames at `box`, guides and notices
 * at `notice`; the layer's root makes no stacking context. A double-click on a frame is handed to
 * `onFrameDoubleClick` (the slides pane opens the text slot under the pointer).
 *
 * DG-327 step 1b: the drag, snap, keyboard and drawing are `RectLayer`'s (rect-layer.tsx), the
 * frame-agnostic layer the design editors share; this file is its slide adapter. It keeps what is
 * the slide's: reading the presented scene, the regions and chrome of the template, the preview
 * on the rendered box in per cent of its region, and the writes through `setBoxGeometry` and
 * `nudge`. Its behaviour, attributes and wording are the DG-225 ones.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { canvasOf } from "../story-player/slide/slide-view";
import {
  nudge,
  setBoxGeometry,
  type BoxGeometry,
  type SlideEditResult,
} from "../story/slide-source-edit";
import { toRegionPercent, type SnapRect } from "../story/slide-snap";
import { type RegionOutline } from "./region-outlines";
import { RectLayer, type LayerRect, type RectChange } from "./rect-layer";
import type { SlideEditingProps } from "./types";

export interface BoxLayerProps extends SlideEditingProps {
  /**
   * A double-click on a box frame, at screen point (`clientX`, `clientY`): the slides pane hands
   * it to the text slot under the pointer (`OVERLAY_Z`), which the frame covers.
   */
  onFrameDoubleClick?: (clientX: number, clientY: number) => void;
}

/** An arrow key moves the focused box this many per cent of its region. */
export const NUDGE_STEP = 1;
/** Shift and an arrow key move it this many per cent. */
export const NUDGE_STEP_LARGE = 10;
/** A resize never makes a box smaller than this, canvas px. */
const MIN_SIZE = 24;

// --- Manifest geometry ---

const rectOf = (value: unknown): SnapRect | null => {
  const r = value as Partial<SnapRect> | null | undefined;
  if (!r || typeof r !== "object") return null;
  const { x, y, w, h } = r;
  return [x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))
    ? { x: x!, y: y!, w: w!, h: h! }
    : null;
};

/** The template's fixed chrome zone names (`manifest.fixed`), for the engine's `options.chrome`. */
export function chromeZoneNames(manifest: TemplateManifest): string[] {
  const fixed = (manifest as { fixed?: unknown }).fixed;
  return fixed && typeof fixed === "object" ? Object.keys(fixed) : [];
}

/** The fixed chrome zones with their rectangles, canvas px. */
export function chromeZones(
  manifest: TemplateManifest,
): { zone: string; rect: SnapRect }[] {
  const fixed = (manifest as { fixed?: Record<string, unknown> }).fixed;
  if (!fixed || typeof fixed !== "object") return [];
  return Object.entries(fixed).flatMap(([zone, spec]) => {
    const rect = rectOf(spec);
    return rect ? [{ zone, rect }] : [];
  });
}

/** The regions of layout `layoutId` with their rectangles (`at`, canvas px), in manifest order. */
export function layoutRegions(
  manifest: TemplateManifest,
  layoutId: string | null,
): RegionOutline[] {
  if (!layoutId) return [];
  const layouts = (manifest as { layouts?: Record<string, unknown> }).layouts;
  const regions = (
    layouts?.[layoutId] as { regions?: Record<string, unknown> } | undefined
  )?.regions;
  if (!regions || typeof regions !== "object") return [];
  return Object.entries(regions).flatMap(([name, def]) => {
    const rect = rectOf((def as { at?: unknown } | null)?.at);
    return rect ? [{ name, rect }] : [];
  });
}

// --- The rendered slide ---

interface SceneBox {
  id: string;
  region: string;
  /** Canvas px, as drawn. */
  rect: SnapRect;
}

interface Scene {
  layout: string | null;
  boxes: SceneBox[];
}

const EMPTY_SCENE: Scene = { layout: null, boxes: [] };

/** Reads the presented slide: its layout and its positionable boxes, in canvas px. */
function readScene(canvas: HTMLElement, scale: number): Scene {
  const slide = canvas.querySelector<HTMLElement>(".pr-slide");
  if (!slide) return EMPTY_SCENE;
  const origin = canvas.getBoundingClientRect();
  const s = scale > 0 ? scale : 1;
  const boxes: SceneBox[] = [];
  for (const el of Array.from(
    slide.querySelectorAll<HTMLElement>(
      '[data-region][data-positionable="true"] [data-box][data-id]',
    ),
  )) {
    const id = el.getAttribute("data-id");
    const region = el
      .closest<HTMLElement>("[data-region]")
      ?.getAttribute("data-region");
    const r = el.getBoundingClientRect();
    if (!id || !region || !r.width || !r.height) continue;
    boxes.push({
      id,
      region,
      rect: {
        x: (r.left - origin.left) / s,
        y: (r.top - origin.top) / s,
        w: r.width / s,
        h: r.height / s,
      },
    });
  }
  return { layout: slide.getAttribute("data-layout"), boxes };
}

/** The rendered element of box `id` on the canvas. */
const boxElement = (canvas: HTMLElement, id: string): HTMLElement | null =>
  canvas.querySelector<HTMLElement>(
    `.pr-slide [data-box][data-id="${CSS.escape(id)}"]`,
  );

/** Draws a live place on the rendered box: per cent of its region, as the source stores it. */
const previewOn = (el: HTMLElement, rect: SnapRect, region: SnapRect) => {
  const p = toRegionPercent(rect, region);
  el.style.left = `${p.x}%`;
  el.style.top = `${p.y}%`;
  el.style.width = `${p.w}%`;
  el.style.height = `${p.h}%`;
};

/** The box's rendered element and its style before a preview touched it. */
interface Preview {
  id: string;
  el: HTMLElement | null;
  style: string | null;
  region: SnapRect | null;
}

const restore = (preview: Preview) => {
  if (!preview.el) return;
  if (preview.style === null) preview.el.removeAttribute("style");
  else preview.el.setAttribute("style", preview.style);
};

export function BoxLayer({
  source,
  onSourceEdit,
  canvas,
  scale,
  slideId,
  manifest,
  selection,
  onSelectionChange,
  editable,
  onFrameDoubleClick,
}: BoxLayerProps) {
  const active = editable && !!canvas;
  const { width, height } = canvasOf(manifest);
  const frame = useMemo(() => ({ width, height }), [width, height]);
  const chrome = useMemo(() => chromeZones(manifest), [manifest]);
  const chromeNames = useMemo(() => chromeZoneNames(manifest), [manifest]);

  // The box being previewed by a drag: its rendered element, put back when the drag ends.
  const previewRef = useRef<Preview | null>(null);

  // Where the canvas sits in the layer (it may be letterboxed), and what is drawn on it.
  const rootRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState({ left: 0, top: 0 });
  const [scene, setScene] = useState<Scene>(EMPTY_SCENE);
  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root || !canvas) return;
    const a = root.getBoundingClientRect();
    const b = canvas.getBoundingClientRect();
    setOffset((o) =>
      o.left === b.left - a.left && o.top === b.top - a.top
        ? o
        : { left: b.left - a.left, top: b.top - a.top },
    );
    setScene(readScene(canvas, scale));
  }, [canvas, scale]);
  useLayoutEffect(() => {
    if (!active || !canvas) return;
    measure();
    // The slide is re-rendered from the source after every edit: read it again then.
    const mutations = new MutationObserver(() => {
      if (!previewRef.current) measure();
    });
    mutations.observe(canvas, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "data-id", "data-layout"],
    });
    const host = rootRef.current?.parentElement ?? null;
    const resize =
      typeof ResizeObserver === "function" && host
        ? new ResizeObserver(() => measure())
        : null;
    if (resize && host) resize.observe(host);
    return () => {
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [active, canvas, measure]);
  useLayoutEffect(() => {
    if (active) measure();
  }, [active, source, measure]);

  const selectedId =
    selection?.slideId === slideId && selection.kind === "box"
      ? selection.nodeId
      : null;
  const regions = useMemo(
    () => layoutRegions(manifest, scene.layout),
    [manifest, scene.layout],
  );
  const regionRect = useCallback(
    (name: string): SnapRect | null =>
      regions.find((r) => r.name === name)?.rect ?? null,
    [regions],
  );

  // The layer's rectangles: the fixed chrome (locked), then the slide's boxes in their regions.
  const rects = useMemo<LayerRect[]>(
    () => [
      ...chrome.map(({ zone, rect }) => ({
        id: zone,
        rect,
        label: zone,
        locked: true,
        data: { "data-chrome-zone": zone } as const,
      })),
      ...scene.boxes.map((box) => {
        const region = regionRect(box.region);
        return {
          id: box.id,
          rect: box.rect,
          label: `Box ${box.id}`,
          within: region ? { id: box.region, rect: region } : null,
        };
      }),
    ],
    [chrome, regionRect, scene.boxes],
  );

  const onSelect = useCallback(
    (id: string | null) =>
      onSelectionChange(
        id === null ? null : { slideId, kind: "box", nodeId: id },
      ),
    [onSelectionChange, slideId],
  );

  const latest = useRef({ source, onSourceEdit, slideId, chromeNames });
  latest.current = { source, onSourceEdit, slideId, chromeNames };
  /** Applies an engine result: the next source when it changed, its message when refused. */
  const apply = useCallback((result: SlideEditResult): string | void => {
    if (!result.ok) return result.message;
    if (result.changed) latest.current.onSourceEdit(result.text);
  }, []);

  /** A drag's live place, drawn on the rendered box; `null` puts the box back. */
  const onPreview = useCallback(
    (id: string, rect: SnapRect | null) => {
      if (!rect) {
        const done = previewRef.current;
        previewRef.current = null;
        if (done) restore(done);
        measure();
        return;
      }
      if (previewRef.current?.id !== id) {
        const el = canvas ? boxElement(canvas, id) : null;
        const box = scene.boxes.find((b) => b.id === id);
        previewRef.current = {
          id,
          el,
          style: el?.getAttribute("style") ?? null,
          region: box ? regionRect(box.region) : null,
        };
      }
      const current = previewRef.current;
      if (current.el && current.region)
        previewOn(current.el, rect, current.region);
    },
    [canvas, measure, regionRect, scene.boxes],
  );

  /** A drop writes once: only the values the handle moved, per cent of the box's region. */
  const onCommit = useCallback(
    (id: string, rect: SnapRect, change: RectChange): string | void => {
      const box = scene.boxes.find((b) => b.id === id);
      const region = box ? regionRect(box.region) : null;
      if (!region || change.handle === "nudge") return;
      const p = toRegionPercent(rect, region);
      const geometry: Partial<BoxGeometry> = {};
      for (const key of change.keys) geometry[key] = p[key];
      const { source, slideId, chromeNames } = latest.current;
      return apply(
        setBoxGeometry(source, slideId, id, geometry, { chrome: chromeNames }),
      );
    },
    [apply, regionRect, scene.boxes],
  );

  /** Arrow keys move the box by per cent of its region, through the engine. */
  const onNudge = useCallback(
    (id: string, dx: number, dy: number): string | void => {
      const { source, slideId, chromeNames } = latest.current;
      return apply(nudge(source, slideId, id, dx, dy, { chrome: chromeNames }));
    },
    [apply],
  );

  if (!active) return null;

  return (
    <div
      ref={rootRef}
      data-story-box-layer=""
      className="absolute inset-0"
      style={{ pointerEvents: "none" }}
    >
      <RectLayer
        rects={rects}
        frame={frame}
        scale={scale}
        offset={offset}
        selectedId={selectedId}
        onSelect={onSelect}
        onCommit={onCommit}
        editable={active}
        onPreview={onPreview}
        onNudge={onNudge}
        keyResize={false}
        minSize={MIN_SIZE}
        outlines={regions}
        lockedHint="Fixed by the template: it cannot be moved."
        help={`Drag to move. Arrow keys move it by ${NUDGE_STEP} per cent, with Shift by ${NUDGE_STEP_LARGE}.`}
        helpId="story-box-layer-help"
        layerId="story-box-selection"
        onFrameDoubleClick={onFrameDoubleClick}
      />
    </div>
  );
}
