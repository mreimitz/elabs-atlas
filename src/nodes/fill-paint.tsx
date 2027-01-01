/**
 * DG-415 (RS-36 contract A1, A3) — how a box paints its authored `fill` and `outline`, shared by
 * the marketecture tile and region and the architecture node and zone, so canvas, live view,
 * published viewer and embeds draw one thing.
 *
 * - `fill` paints the box background with the theme role (`fillProperty`); its text and icon
 *   strokes take the ink with the higher WCAG contrast on that fill (`useFillInk`); its own
 *   stroke goes transparent unless `outline` is written.
 * - DG-610: a custom colour paints the same value in light and dark. This is where it becomes a
 *   style, so it is parsed here again and only the text written from its numbers is used;
 *   anything else draws no fill. `data-fill` carries what it was given, and no style reads it.
 * - `outline` draws a 2 px line round the box (`dashed`: dash 8, gap 6), in the canvas line
 *   colour a dark canvas sets (`--atlas-diagram-canvas-line`), else the theme's `diagram.muted`
 *   when the theme writes it, else today's muted ink. A dashed box without a fill has a
 *   transparent background.
 *
 * A box without either key gets nothing from here: no property, no element.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { canonicalColour, parseCustomColour } from "../spec/brand-rules.mjs";
import { fillProperty } from "../spec/dialect/fill-names";
import { useDiagramCanvas } from "../style/react-style";
import { useFillInk } from "../themes/content-theme-context";

/** The outline's colour (see the header). */
export const OUTLINE_STROKE =
  "var(--atlas-diagram-canvas-line, var(--atlas-delta-diagram-muted, var(--muted-foreground)))";

export interface BoxPaint {
  /** `var(--atlas-brand-…)` or a custom `#rrggbb(aa)`; undefined without an accepted fill. */
  background?: string;
  /** The ink custom property on the fill; undefined without a fill. */
  ink?: string;
  outline?: "solid" | "dashed";
  /** The box's own stroke is not drawn: it is filled or outlined. */
  hideStroke: boolean;
  /** A dashed box without a fill: no background at all. */
  clear: boolean;
}

/** What `fill` and `outline` ask of a box. */
export function useBoxPaint(
  fill: string | undefined,
  outline: "solid" | "dashed" | undefined,
): BoxPaint {
  const property = fill ? fillProperty(fill) : undefined;
  const parsed = property ? null : parseCustomColour(fill);
  const custom = parsed ? canonicalColour(parsed) : undefined;
  const ink = useFillInk(property ?? custom, useDiagramCanvas() === "dark");
  const background = property ? `var(${property})` : custom;
  return {
    ...(background && { background, ink }),
    ...(outline && { outline }),
    hideStroke: Boolean(background || outline),
    clear: outline === "dashed" && !background,
  };
}

/** True when the box paints anything of its own. */
export const paints = (paint: BoxPaint) =>
  Boolean(paint.background || paint.outline);

/**
 * The background and stroke styles of a painted box's frame (merge last over the frame's own
 * style). Empty for a box without `fill` or `outline`.
 */
export function frameStyle(paint: BoxPaint): CSSProperties {
  return {
    ...(paint.hideStroke && { borderColor: "transparent" }),
    ...(paint.background && { background: paint.background }),
    ...(paint.clear && { background: "transparent" }),
  };
}

/**
 * A 2 px `solid` or `dashed` line on the outer edge of its parent (a positioned box), following
 * its corner radius. The parent's radius and border width are read once it is in the page; until
 * then (static markup) `radius` and `border` stand in.
 */
export function OutlineFrame({
  outline,
  radius = 4,
  border = 1,
}: {
  outline: "solid" | "dashed";
  /** The parent's corner radius in px before it is measured. */
  radius?: number;
  /** The parent's border width in px before it is measured. */
  border?: number;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState({ radius, border });
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent || typeof getComputedStyle !== "function") return;
    const style = getComputedStyle(parent);
    const measured = {
      radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
      border: Number.parseFloat(style.borderTopWidth) || 0,
    };
    // A pill (`rounded-full`) computes to a huge radius; the rect clamps it to half its side.
    setBox((was) =>
      was.radius === measured.radius && was.border === measured.border
        ? was
        : measured,
    );
  }, []);
  // The 2 px line sits inside the outer edge, centred 1 px in from it: the svg is the outer box
  // less 1 px a side, and the rect is the whole svg.
  const at = 1 - box.border;
  const grow = box.border * 2 - 2;
  return (
    <svg
      ref={ref}
      aria-hidden="true"
      data-slot="box-outline"
      data-outline={outline}
      className="pointer-events-none absolute overflow-visible"
      style={{
        left: at,
        top: at,
        width: `calc(100% + ${grow}px)`,
        height: `calc(100% + ${grow}px)`,
      }}
    >
      <rect
        width="100%"
        height="100%"
        rx={Math.max(0, box.radius - 1)}
        fill="none"
        // A presentation attribute cannot hold var(); the style property can.
        style={{ stroke: OUTLINE_STROKE }}
        strokeWidth={2}
        strokeDasharray={outline === "dashed" ? "8 6" : undefined}
      />
    </svg>
  );
}
