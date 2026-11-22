/**
 * DG-368 (RS-32 plan 3.5): the canvas half of Build mode. Over the presented slide it draws one
 * click target per element with an id (box, primitive, embed); a click (or Enter / Space, the
 * targets are buttons in the Tab order) adds the element to the build as the last step, or
 * removes it when it is in the build (`togglePlan`, `build-mode.ts`). An element in the build
 * wears a numbered badge, its step: equal numbers appear together.
 *
 * - Targets are drawn in document order, so an element inside another is on top of it; an
 *   element inside one that is in the build gets no target (the built one takes the click).
 * - An element the scrubbed beat hides keeps its target, drawn quieter (`data-build-hidden`);
 *   one that takes no space at that beat (`only=`) has no box and no target: the list has it.
 * - The layer replaces the slot and box layers while Build mode is on (`SlidesPane`); it reads
 *   the canvas as the box layer does, again after every re-render and resize.
 * - Read-only, or before the stage has a canvas, it draws nothing.
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { OVERLAY_Z } from "./overlay-order";

export const BUILD_LAYER_LABELS = {
  add: (label: string) => `Add ${label} to the build`,
  remove: (label: string, step: number) =>
    `Remove ${label} from the build (step ${step})`,
} as const;

interface Target {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
  hidden: boolean;
}

export interface BuildLayerProps {
  canvas: HTMLElement | null;
  scale: number;
  editable: boolean;
  /** The step of every element in the build, by id. */
  badges: ReadonlyMap<string, number>;
  /** A name per element id, for the targets' accessible names. */
  labels: ReadonlyMap<string, string>;
  onToggle: (id: string) => void;
  /** Changes whenever the slide may have been drawn again (the source, the beat). */
  revision: unknown;
}

function readTargets(
  canvas: HTMLElement,
  root: HTMLElement,
  built: ReadonlyMap<string, number>,
): Target[] {
  const slide = canvas.querySelector<HTMLElement>(".pr-slide");
  if (!slide) return [];
  const origin = root.getBoundingClientRect();
  const out: Target[] = [];
  for (const el of Array.from(
    slide.querySelectorAll<HTMLElement>("[data-id]"),
  )) {
    const id = el.getAttribute("data-id");
    if (!id) continue;
    let inside = el.parentElement?.closest<HTMLElement>("[data-id]") ?? null;
    let covered = false;
    while (inside && slide.contains(inside)) {
      if (built.has(inside.getAttribute("data-id") ?? "")) covered = true;
      inside = inside.parentElement?.closest<HTMLElement>("[data-id]") ?? null;
    }
    if (covered) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    out.push({
      id,
      left: r.left - origin.left,
      top: r.top - origin.top,
      width: r.width,
      height: r.height,
      hidden: el.getAttribute("data-sv-state") === "hidden",
    });
  }
  return out;
}

const same = (a: Target[], b: Target[]) =>
  a.length === b.length &&
  a.every((t, i) => {
    const u = b[i]!;
    return (
      t.id === u.id &&
      t.left === u.left &&
      t.top === u.top &&
      t.width === u.width &&
      t.height === u.height &&
      t.hidden === u.hidden
    );
  });

export function BuildLayer({
  canvas,
  scale,
  editable,
  badges,
  labels,
  onToggle,
  revision,
}: BuildLayerProps) {
  const active = editable && !!canvas;
  const rootRef = useRef<HTMLDivElement>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root || !canvas) return;
    const next = readTargets(canvas, root, badges);
    setTargets((current) => (same(current, next) ? current : next));
  }, [canvas, badges]);
  useLayoutEffect(() => {
    if (!active || !canvas) return;
    measure();
    const mutations = new MutationObserver(() => measure());
    mutations.observe(canvas, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "data-id", "data-sv-state"],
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
  }, [active, revision, scale, measure]);

  if (!active) return null;
  return (
    <div
      ref={rootRef}
      data-story-build-layer=""
      className="absolute inset-0"
      style={{ pointerEvents: "none" }}
    >
      {targets.map((target) => {
        const step = badges.get(target.id);
        const label = labels.get(target.id) ?? target.id;
        const built = step !== undefined;
        return (
          <button
            key={target.id}
            type="button"
            data-build-target={target.id}
            data-build-hidden={target.hidden || undefined}
            aria-pressed={built}
            aria-label={
              built
                ? BUILD_LAYER_LABELS.remove(label, step)
                : BUILD_LAYER_LABELS.add(label)
            }
            onClick={() => onToggle(target.id)}
            className={`absolute ${OVERLAY_Z.box} rounded-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
              built
                ? "border-2 border-primary bg-primary/5 hover:bg-primary/10"
                : "border border-dashed border-muted-foreground/60 hover:border-primary hover:bg-primary/5"
            } ${target.hidden ? "opacity-60" : ""}`}
            style={{
              left: target.left,
              top: target.top,
              width: target.width,
              height: target.height,
              pointerEvents: "auto",
            }}
          >
            {built ? (
              <span
                data-build-badge={step}
                aria-hidden="true"
                className="absolute -left-2.5 -top-2.5 flex size-6 items-center justify-center rounded-full bg-primary text-caption font-semibold tabular-nums text-primary-foreground shadow-sm"
              >
                {step}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
