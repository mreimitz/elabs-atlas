/**
 * The small sketch beside a layout's name in the chooser (owner decision 2026-11-09): the slide's
 * shape, drawn from the regions the template itself declares, so a custom template's layouts are
 * right with nothing to add here. There is no picture per layout name.
 */
import type { CSSProperties } from "react";

/** One region of a sketch, in shares (0 to 100) of the template's canvas. */
export interface SketchRegion {
  name: string;
  type: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LayoutSketchShape {
  /** The canvas's width over its height. */
  aspect: number;
  regions: SketchRegion[];
  /**
   * The surface the layout draws on (P8): two layouts that differ only in it ("Title content" and
   * "Title content light") read apart. Absent: the light frame.
   */
  surface?: "dark" | "light";
}

interface PlacedRegion {
  name: string;
  type?: string;
  at?: { x: number; y: number; w: number; h: number };
}

const share = (part: number, whole: number) =>
  Math.round((part / whole) * 10_000) / 100;

/** A layout's sketch, or null when the template places none of its regions. */
export function layoutSketchOf(
  regions: readonly PlacedRegion[] | undefined,
  canvas: { width?: number; height?: number } | undefined,
  surface?: string,
): LayoutSketchShape | null {
  const { width, height } = canvas ?? {};
  if (!width || !height) return null;
  const placed = (regions ?? []).flatMap(({ name, type, at }) =>
    at
      ? [
          {
            name,
            type: type ?? "blocks",
            left: share(at.x, width),
            top: share(at.y, height),
            width: share(at.w, width),
            height: share(at.h, height),
          },
        ]
      : [],
  );
  if (!placed.length) return null;
  return {
    aspect: width / height,
    regions: placed,
    ...(surface === "dark" || surface === "light" ? { surface } : {}),
  };
}

/** Words are a solid bar, a picture a soft block, an area that holds content an outlined one. */
const REGION_TONE: Record<string, string> = {
  inline: "bg-current opacity-60",
  lines: "bg-current opacity-40",
  list: "bg-current opacity-40",
  image: "bg-current opacity-25",
  blocks: "border border-current opacity-50",
};

/** The frame takes the layout's surface; the regions draw in the colour that reads on it. */
const SURFACE_TONE = {
  dark: "bg-foreground/80 text-background",
  light: "bg-background text-foreground",
} as const;

export function LayoutSketch({ shape }: { shape: LayoutSketchShape }) {
  return (
    <span
      aria-hidden="true"
      data-slot="chooser-layout-sketch"
      data-surface={shape.surface ?? "light"}
      style={{ aspectRatio: String(shape.aspect) }}
      className={`relative block w-12 shrink-0 overflow-hidden rounded-xs border border-border ${
        SURFACE_TONE[shape.surface ?? "light"]
      }`}
    >
      {shape.regions.map((region) => {
        const place: CSSProperties = {
          left: `${region.left}%`,
          top: `${region.top}%`,
          width: `${region.width}%`,
          height: `${region.height}%`,
        };
        return (
          <span
            key={region.name}
            data-region={region.name}
            data-region-type={region.type}
            style={place}
            className={`absolute min-h-0.5 min-w-0.5 ${
              REGION_TONE[region.type] ?? REGION_TONE.blocks
            }`}
          />
        );
      })}
    </span>
  );
}
