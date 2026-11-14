/**
 * DG-225 D3: the snap guides of a box drag (binding design: one snap per axis, 8 px screen
 * threshold; the lines themselves come from `snapBox`, src/story/slide-snap.ts). Each guide is a
 * one-pixel line across the whole canvas at the snapped coordinate, in the diagram editor's
 * helper-line role (`--flow-helper-line`), so a snap looks the same in both editors. Drawn in the
 * box layer's canvas box: canvas px times `scale` are screen px. Takes no pointer events.
 */
import type { SnapGuide } from "../story/slide-snap";
import { OVERLAY_Z } from "./overlay-order";

export interface SnapLinesProps {
  guides: readonly SnapGuide[];
  /** The canvas size, canvas px (the template's, P30). */
  width: number;
  height: number;
  /** Screen px per canvas px. */
  scale: number;
}

export function SnapLines({ guides, width, height, scale }: SnapLinesProps) {
  if (!guides.length) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {guides.map((guide) => {
        const at = Math.round(guide.at * scale * 2) / 2;
        return (
          <div
            key={`${guide.axis}-${guide.at}`}
            data-snap-guide={guide.axis}
            data-at={guide.at}
            data-target={`${guide.target.kind}:${guide.target.id}`}
            className={`absolute ${OVERLAY_Z.notice}`}
            style={{
              background: "var(--flow-helper-line, var(--primary))",
              ...(guide.axis === "x"
                ? { left: at, top: 0, width: 1, height: height * scale }
                : { top: at, left: 0, height: 1, width: width * scale }),
            }}
          />
        );
      })}
    </div>
  );
}
