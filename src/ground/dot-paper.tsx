import { useId, type Ref } from "react";

/** Where the paper lies: over its whole surface, under everything, never taking the pointer. */
const PAPER_STYLE = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  pointerEvents: "none",
} as const;

/** The dot's ink (index.css `.dot-ground`), as a style: a custom property, not an attribute. */
const INK = { fill: "var(--dot-ground-ink)" } as const;

/**
 * The paper's svg (DG-534): two dot patterns, the base level and the in-between dots fading
 * in, each filling the surface. It renders once; `paintGround` (`ground-painter.ts`) sets its
 * tiles, opacities and halo mask as the camera and the boxes move. `gap` is the grid in flow
 * units and `size` the dot's on-screen diameter. Exports and thumbnails leave it out.
 */
export function DotPaper({
  ref,
  gap,
  size,
}: {
  ref?: Ref<SVGSVGElement>;
  gap: number;
  size: number;
}) {
  // Every React Flow instance names its pattern `pattern-1`; the lenses mount two at once, and
  // `url(#pattern-1)` resolved to the first, so a lens drew its dots from the other, hidden one.
  const id = `dot-ground-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg
      ref={ref}
      className="react-flow__background dot-ground"
      style={PAPER_STYLE}
      aria-hidden
      data-diagram-export="exclude"
      data-gap={gap}
      data-size={size}
    >
      <pattern id={`${id}-0`} data-dot-level="0" patternUnits="userSpaceOnUse">
        <circle style={INK} />
      </pattern>
      <pattern id={`${id}-1`} data-dot-level="1" patternUnits="userSpaceOnUse">
        <circle style={INK} />
        <circle style={INK} />
        <circle style={INK} />
      </pattern>
      <rect
        data-dot-layer="0"
        width="100%"
        height="100%"
        fill={`url(#${id}-0)`}
      />
      <rect
        data-dot-layer="1"
        width="100%"
        height="100%"
        fill={`url(#${id}-1)`}
        opacity={0}
      />
    </svg>
  );
}
