/**
 * DG-225 D3: the outlines of the slide layout's regions while a box is selected or dragged, so
 * the author sees where a box may go (a box is placed in per cent of its region, template
 * contract §1). The box's own region is drawn in the selection role, the others as quiet dashed
 * frames. Geometry is the template manifest's (`layouts.<id>.regions.<name>.at`, canvas px),
 * drawn in the box layer's canvas box (canvas px times `scale`). Takes no pointer events.
 */
import type { SnapRect } from "../story/slide-snap";

export interface RegionOutline {
  /** The region name (`data-region`). */
  name: string;
  /** Its rectangle, canvas px. */
  rect: SnapRect;
}

export interface RegionOutlinesProps {
  regions: readonly RegionOutline[];
  /** The region of the selected or dragged box, drawn stronger; null for none. */
  active: string | null;
  /** Screen px per canvas px. */
  scale: number;
}

export function RegionOutlines({
  regions,
  active,
  scale,
}: RegionOutlinesProps) {
  if (!regions.length) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {regions.map((region) => (
        <div
          key={region.name}
          data-region-outline={region.name}
          data-active={region.name === active ? "" : undefined}
          className={
            region.name === active
              ? "absolute border border-dashed border-primary"
              : "absolute border border-dashed border-muted-foreground/60"
          }
          style={{
            left: region.rect.x * scale,
            top: region.rect.y * scale,
            width: region.rect.w * scale,
            height: region.rect.h * scale,
          }}
        />
      ))}
    </div>
  );
}
