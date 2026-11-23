import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { STORY_MARKER_CLASS } from "../edges/edge-story-markers";
import type { NodeStoryMarker } from "./node-markers";
import { storyActions } from "./story-store";
import { MARKER_GAP, MARKER_SIZE } from "./story-nav";

interface Target {
  part: SVGGraphicsElement;
  markers: readonly NodeStoryMarker[];
  x: number;
  y: number;
}

/** Place controls inside the target part, so its animation carries them too. */
export function IllustrationStoryMarkers({
  root,
  nodeId,
  markers,
}: {
  root: HTMLElement | null;
  nodeId: string;
  markers: readonly NodeStoryMarker[];
}) {
  const [targets, setTargets] = useState<Target[]>([]);
  useLayoutEffect(() => {
    if (!root) return;
    // A marker sits above its part's top-right corner, so a part at the drawing's edge puts it
    // past the drawing's frame. An SVG clips its overflow, which would cut the marker off and
    // pass its click to the canvas below; while markers are placed the frame lets them show.
    let opened: SVGSVGElement | null = null;
    const close = () => {
      opened?.style.removeProperty("overflow");
      opened = null;
    };
    const update = () => {
      const svg = Array.from(
        root.querySelectorAll<SVGSVGElement>("svg[data-atlas-illustration]"),
      ).find((el) => el.getAttribute("data-element-id") === nodeId);
      const parts = svg
        ? Array.from(svg.querySelectorAll<SVGGraphicsElement>("[data-part]"))
        : [];
      const grouped = new Map<SVGGraphicsElement, NodeStoryMarker[]>();
      for (const marker of markers) {
        const part = parts.find(
          (el) => el.getAttribute("data-part") === marker.partId,
        );
        if (part) grouped.set(part, [...(grouped.get(part) ?? []), marker]);
      }
      const next = [...grouped].map(([part, own]) => {
        // A layer's leader starts at the plate edge. Other elements use their own bounds.
        const dot = part.querySelector<SVGCircleElement>(
          ':scope > [data-role="label"] circle',
        );
        const shapes = Array.from(part.children).filter(
          (el) => el.tagName !== "foreignObject",
        ) as SVGGraphicsElement[];
        const layerFaces = shapes.filter((el) => !el.hasAttribute("data-part"));
        const isLayer = part.getAttribute("data-role") === "slab";
        const boxes = (isLayer ? layerFaces : shapes)
          .filter((el) => typeof el.getBBox === "function")
          .map((el) => el.getBBox());
        // A plain external layer label needs its bubble on the same line, before the text.
        const plateRight = Math.max(
          0,
          ...shapes
            .filter((el) => !el.hasAttribute("data-part"))
            .filter((el) => typeof el.getBBox === "function")
            .map((el) => {
              const b = el.getBBox();
              return b.x + b.width;
            }),
        );
        const name =
          !dot && part.getAttribute("data-role") === "slab"
            ? Array.from(
                part.querySelectorAll<SVGTextElement>(
                  ':scope > [data-role="label"] text:not([transform])',
                ),
              )
                .map((el) => el.getBBox())
                .find((b) => b.x >= plateRight + MARKER_SIZE + 8)
            : undefined;
        if (name)
          return {
            part,
            markers: own,
            x: name.x - own.length * (MARKER_SIZE + MARKER_GAP) - 2,
            y: name.y + (name.height - MARKER_SIZE) / 2,
          };
        const x = dot
          ? Number(dot.getAttribute("cx"))
          : Math.max(0, ...boxes.map((b) => b.x + b.width));
        const y = dot
          ? Number(dot.getAttribute("cy"))
          : boxes.length
            ? isLayer
              ? (Math.min(...boxes.map((b) => b.y)) +
                  Math.max(...boxes.map((b) => b.y + b.height))) /
                2
              : Math.min(...boxes.map((b) => b.y))
            : 0;
        return { part, markers: own, x: x + 8, y: y - MARKER_SIZE - 6 };
      });
      if (svg !== opened || !next.length) close();
      if (svg && next.length && opened !== svg) {
        svg.style.setProperty("overflow", "visible");
        opened = svg;
      }
      setTargets((previous) =>
        previous.length === next.length &&
        previous.every(
          (old, i) =>
            old.part === next[i]!.part &&
            old.x === next[i]!.x &&
            old.y === next[i]!.y &&
            old.markers.length === next[i]!.markers.length &&
            old.markers.every((m, j) => m === next[i]!.markers[j]),
        )
          ? previous
          : next,
      );
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      close();
    };
  }, [root, nodeId, markers]);
  return targets.map(({ part, markers: own, x, y }) =>
    createPortal(
      <foreignObject
        x={x}
        y={y}
        width={own.length * (MARKER_SIZE + MARKER_GAP) + 8}
        height={MARKER_SIZE + 8}
        data-slot="illustration-story-markers"
        data-diagram-export="exclude"
        style={{ overflow: "visible" }}
      >
        <div className="flex gap-1.5" data-slot="illustration-story-marker-row">
          {own.map((marker) => (
            <button
              key={marker.stepIndex}
              type="button"
              data-slot="story-node-marker"
              aria-label={`Step ${marker.number}: ${marker.title}`}
              className={`${STORY_MARKER_CLASS} pointer-events-auto shadow-xs focus-ring`}
              onClick={(event) => {
                event.stopPropagation();
                storyActions.go(marker.stepIndex);
              }}
            >
              {marker.number}
            </button>
          ))}
        </div>
      </foreignObject>,
      part,
      part.getAttribute("data-part") ?? "part",
    ),
  );
}
