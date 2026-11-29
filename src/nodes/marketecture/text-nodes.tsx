import type { NodeProps } from "../../compat/flow";
import { PRESENTATION_LIST } from "../../layout/families/lane-grid-items";
import { useDiagramCanvas } from "../../style/react-style";
import { MkPill } from "./tile-node";
import type {
  MkBadgeNode,
  MkCaptionNode,
  MkSheetNode,
} from "./marketecture-data";

/**
 * `mk/caption` — free text in a region, each wrapped line where the layout put it. Not a tab
 * stop: its words are the DOM text, read in place.
 */
export function CaptionNode({ data }: NodeProps<MkCaptionNode>) {
  const g = data.geometry;
  if (!g) return null;
  // DG-463: presentation density draws free text at slide size, on the lines the layout made.
  const fontSize =
    data.laneGrid.density === "presentation"
      ? PRESENTATION_LIST.textFont
      : undefined;
  return (
    <div
      className="relative"
      data-slot="mk-caption"
      style={{ width: g.rect.width, height: g.rect.height }}
    >
      {g.lines.map((line, index) => (
        <span
          key={index}
          className="absolute text-meta font-normal whitespace-nowrap text-(--mk-caption)"
          style={{
            left: line.rect.x - g.rect.x,
            top: line.rect.y - g.rect.y,
            height: line.rect.height,
            lineHeight: `${line.rect.height}px`,
            ...(fontSize ? { fontSize } : {}),
          }}
        >
          {line.text}
        </span>
      ))}
    </div>
  );
}

/** `mk/badge` — a standalone pill in a region (the same pill as a tile's badges). */
export function BadgeNode({ data }: NodeProps<MkBadgeNode>) {
  const g = data.geometry;
  if (!g) return null;
  return (
    <div
      className="relative"
      data-slot="mk-badge-node"
      style={{ width: g.rect.width, height: g.rect.height }}
    >
      <MkPill
        label={data.laneGrid.label}
        rect={g.rect}
        origin={{ x: g.rect.x, y: g.rect.y }}
      />
    </div>
  );
}

/**
 * `mk/sheet` — the *Slide* lens's 16:9 sheet: the slide's ground and a hairline frame under the
 * whole picture. Not authored and not part of the scene the layout reads; decorative (no name,
 * no pointer events, not focusable).
 *
 * DG-468: on a frameless canvas (`style: { canvas: none }`, or an embed drawn without its ground)
 * the sheet keeps its box, so the slide is fitted and exported at the same size, but draws no
 * fill, border, radius or shadow: the regions stand on the host's surface.
 */
export function SheetNode({ data }: NodeProps<MkSheetNode>) {
  const { rect } = data.sheet;
  const frameless = useDiagramCanvas() === "none";
  return (
    <div
      aria-hidden="true"
      data-slot="mk-sheet"
      data-aspect={data.sheet.aspect.toFixed(3)}
      data-canvas={frameless ? "none" : undefined}
      className={
        frameless
          ? undefined
          : "rounded-2xl border border-(--mk-sheet-border) bg-(--mk-sheet) shadow-sm"
      }
      style={{ width: rect.width, height: rect.height }}
    />
  );
}
