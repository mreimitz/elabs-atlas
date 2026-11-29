import type { CSSProperties } from "react";
import { cva } from "class-variance-authority";
import { cn } from "@elabs-ai/components-ui";
import type { NodeProps } from "../../compat/flow";
import type {
  LaneGridRect,
  LaneGridTextLine,
  LaneGridTileSize,
} from "../../layout/families/lane-grid-model";
import {
  itemMetricsOf,
  PRESENTATION_LIST,
} from "../../layout/families/lane-grid-items";
import { ArchMark } from "../arch-mark";
import { Frame, FrameToggle } from "../frame-slot";
import { MarketectureHandles } from "./marketecture-handles";
import {
  frameStyle,
  OutlineFrame,
  useBoxPaint,
  type BoxPaint,
} from "../fill-paint";
import { local, type MkTileNode } from "./marketecture-data";
import {
  KIND_BADGE,
  drillRefOf,
  type DrillRefData,
} from "../../interaction/drill-refs";

/**
 * DG-93 D4b — the drill-in mark of a tile whose `ws/` ref resolved: a second frame behind the
 * tile (the collapsed card's stack, inside the gap above it) and a kind badge on the frame's top
 * edge with the referenced document's icon. Neither changes the tile's rect or its text, so the
 * layout, the published picture (which has no drill-in) and the geometry check are unchanged.
 * The node's accessible name says it opens (`withDrillRefs`); the tooltip names the document.
 */
function DrillMark({
  drill,
  rect,
  origin,
  framed,
}: {
  drill: DrillRefData;
  rect: LaneGridRect;
  origin: Origin;
  framed: boolean;
}) {
  const right = rect.x + rect.width - origin.x;
  return (
    <>
      {framed ? (
        <div
          data-slot="mk-tile-stack"
          className="absolute rounded-sm border border-(--mk-tile-border) bg-(--mk-tile) opacity-70"
          style={{
            left: rect.x - origin.x + 8,
            top: rect.y - origin.y - 5,
            width: Math.max(0, rect.width - 16),
            height: rect.height,
          }}
        />
      ) : null}
      <span
        data-slot="mk-tile-drill"
        data-kind={drill.componentKind}
        className="absolute z-[1] flex h-[18px] -translate-x-full items-center gap-1 rounded-full border border-(--mk-badge-border) bg-(--mk-badge) px-1.5 text-eyebrow font-semibold whitespace-nowrap text-(--mk-badge-text)"
        style={{ left: right - 8, top: rect.y - origin.y - 9 }}
      >
        <ArchMark
          icon={drill.componentIcon ?? "lucide/layers"}
          size={11}
          variant="mono"
        />
        {KIND_BADGE[drill.componentKind]}
      </span>
    </>
  );
}

type Origin = { x: number; y: number };

/** The frame per size: a pill, an icon tile, a card, or no frame at all for a list line. */
export const tileFrameVariants = cva(
  "absolute border bg-(--mk-tile) text-(--mk-tile-text) border-(--mk-tile-border)",
  {
    variants: {
      size: {
        chip: "rounded-full",
        tile: "rounded-sm",
        card: "rounded-sm",
        bullet: "border-transparent bg-transparent",
      } satisfies Record<LaneGridTileSize, string>,
    },
  },
);

/**
 * DG-121: a `hero` tile's tinted frame: the accent as its border and a light accent wash over the
 * tile fill. Theme tokens only (`--mk-region-accent`, `--mk-tile`), so light, dark and a fixed
 * profile all follow; the text colour is the tile's own.
 */
const HERO_FRAME = {
  borderColor: "var(--mk-region-accent)",
  background:
    "color-mix(in oklab, var(--mk-region-accent) 12%, var(--mk-tile))",
} as const;

/**
 * DG-415: the paint variables of a filled tile, set on the tile's own element: the fill as the
 * tile ground and its contrast ink for every word and mark drawn inside it (pills keep theirs).
 * Empty without a fill, so an unfilled tile inherits the scene's variables as before.
 */
export function filledTileVars(paint: BoxPaint): CSSProperties {
  if (!paint.background || !paint.ink) return {};
  const ink = paint.ink;
  return {
    color: ink,
    "--mk-tile": paint.background,
    "--mk-tile-text": ink,
    "--mk-tile-muted": ink,
    "--mk-tile-border": `color-mix(in oklab, ${ink} 35%, transparent)`,
    "--mk-mark": ink,
    "--mk-region-title": ink,
    "--mk-caption": ink,
  } as CSSProperties;
}

/**
 * DG-417: `lines` moved up or down as one block so it sits in the middle of `frame` (a title
 * cell's words, whatever height its row stretched the cell to).
 */
export function middled(
  lines: readonly LaneGridTextLine[],
  frame: LaneGridRect,
): readonly LaneGridTextLine[] {
  if (!lines.length) return lines;
  const top = Math.min(...lines.map((line) => line.rect.y));
  const bottom = Math.max(
    ...lines.map((line) => line.rect.y + line.rect.height),
  );
  const shift = frame.y + (frame.height - (bottom - top)) / 2 - top;
  return shift === 0
    ? lines
    : lines.map((line) => ({
        ...line,
        rect: { ...line.rect, y: line.rect.y + shift },
      }));
}

/** Space kept between text and its frame's edge when real glyphs run past the estimate. */
const TEXT_INSET = 6;

/**
 * One block of text, each line where the layout put it. The layout sized it with the shared
 * estimate; the real glyphs are a little wider or narrower, so a line may use the room up to its
 * frame (`left`..`right`, absolute x) before it is clipped with an ellipsis. Centred lines are
 * centred on that room; start lines begin at their own x.
 */
function Lines({
  lines,
  left,
  right,
  origin,
  centred,
  className,
  slot,
  fontSize,
}: {
  lines: readonly LaneGridTextLine[];
  left: number;
  right: number;
  origin: Origin;
  centred: boolean;
  className: string;
  slot: string;
  /** An item style's own font size (px); absent: the class's. */
  fontSize?: number;
}) {
  return lines.map((line, index) => {
    const start = centred ? left : line.rect.x;
    const style: CSSProperties = {
      left: start - origin.x,
      top: line.rect.y - origin.y,
      width: Math.max(line.rect.width, right - start),
      height: line.rect.height,
      lineHeight: `${line.rect.height}px`,
      ...(fontSize ? { fontSize } : {}),
    };
    return (
      <span
        key={index}
        data-slot={slot}
        className={cn(
          "absolute overflow-hidden text-ellipsis whitespace-nowrap",
          centred ? "text-center" : "text-start",
          className,
        )}
        style={style}
      >
        {line.text}
      </span>
    );
  });
}

/** A pill: a tile's own badge or a standalone `mk/badge`. */
export function MkPill({
  label,
  rect,
  origin,
}: {
  label: string;
  rect: LaneGridRect;
  origin: Origin;
}) {
  return (
    <span
      data-slot="mk-badge"
      className="absolute overflow-hidden rounded-full border border-(--mk-badge-border) bg-(--mk-badge) text-center text-meta font-medium whitespace-nowrap text-(--mk-badge-text)"
      style={{ ...local(rect, origin), lineHeight: `${rect.height - 2}px` }}
    >
      {label}
    </span>
  );
}

/**
 * `mk/tile` — one tile in its size: `chip` (pill: icon, label, inline badges), `tile` (icon over
 * a centred label and caption), `card` (icon and label header, member rows, caption, badges),
 * `bullet` (dot or icon, label and caption as a list line). The node box is `geometry.outer`
 * (above-badges included); the frame is `geometry.rect`. A catalog icon resolves through
 * `ArchMark`, exactly as an architecture node's.
 *
 * The node's accessible name is the node object's `ariaLabel` (`tileAriaLabel`: label, caption,
 * members, badges); the drawn words repeat it, so the drawing is `aria-hidden`.
 */
export function TileNode({ id, data, selected }: NodeProps<MkTileNode>) {
  const paint = useBoxPaint(data.laneGrid.fill, data.laneGrid.outline); // DG-415
  const g = data.geometry;
  if (!g) return null;
  const origin = { x: g.outer.x, y: g.outer.y };
  const drill = drillRefOf(data); // DG-93 D4b
  const size = g.size;
  const icon = data.laneGrid.icon;
  const art = data.laneGrid.art;
  const hero = data.laneGrid.emphasis === "hero";
  // DG-417: a region's title drawn as its first cell: centred bold words.
  const titleCell = data.laneGrid.titleCell === true;
  // `items:` — an icon-led style (absent or `classic`: the original drawing, unchanged).
  const styled = itemMetricsOf(data.laneGrid.itemStyle, data.laneGrid.density);
  // DG-416 (RS-36 A5): presentation density frames a chip or tile (radius from the metrics),
  // centres its text and keeps an icon left of the label; a card and a list line keep their own.
  const framed =
    styled?.framed === true && (size === "chip" || size === "tile");
  // DG-463: under presentation density a list line keeps its dot (or icon) and its
  // left-aligned wrapped lines, at `PRESENTATION_LIST`'s sizes; it is drawn as a bullet.
  const list = data.laneGrid.density === "presentation" && size === "bullet";
  const flat = styled && size !== "card" && !framed && !list;
  const memberIcons = new Map(
    (data.laneGrid.members ?? []).map((m) => [m.id, m.icon]),
  );
  // The room text may use: the frame less an inset, and on a chip up to its first badge.
  const textInset = list
    ? 0
    : styled
      ? size === "card"
        ? styled.cardPad
        : styled.padX
      : TEXT_INSET;
  const frameLeft = g.rect.x + textInset;
  const firstInline =
    !flat && !framed && size === "chip" && g.badgePlacement === "inline"
      ? g.badges[0]
      : undefined;
  const frameRight = firstInline
    ? firstInline.rect.x - 4
    : g.rect.x + g.rect.width - textInset;
  return (
    <div
      className="relative"
      data-slot="mk-tile"
      data-size={size}
      data-emphasis={data.laneGrid.emphasis}
      data-selected={selected || undefined}
      data-drill={drill ? drill.component : undefined}
      data-fill={data.laneGrid.fill}
      data-outline={data.laneGrid.outline}
      data-title-cell={titleCell || undefined}
      style={{
        width: g.outer.width,
        height: g.outer.height,
        ...filledTileVars(paint),
      }}
    >
      <MarketectureHandles />
      <div aria-hidden="true" className="absolute inset-0">
        {drill && size !== "bullet" ? (
          <DrillMark drill={drill} rect={g.rect} origin={origin} framed />
        ) : null}
        <div
          data-slot="mk-tile-frame"
          className={cn(
            tileFrameVariants({
              size: flat ? "bullet" : framed ? "tile" : size,
            }),
            // DG-415: a list line drawn as a box once it is filled or outlined.
            (flat || size === "bullet") &&
              (paint.background || paint.outline) &&
              "rounded-sm",
            selected && "ring-2 ring-ring ring-offset-2 ring-offset-background",
          )}
          style={{
            ...local(g.rect, origin),
            ...(framed ? { borderRadius: styled.radius } : {}),
            // DG-415: a filled hero keeps its accent border as its marker; the fill is its ground.
            ...(hero && !paint.background ? HERO_FRAME : {}),
            ...frameStyle(paint),
            ...(hero && paint.background && !paint.outline
              ? { borderColor: HERO_FRAME.borderColor }
              : {}),
          }}
        >
          {paint.outline ? <OutlineFrame outline={paint.outline} /> : null}
        </div>
        {size === "card" && (g.members.length > 0 || g.caption) ? (
          <span
            data-slot="mk-card-rule"
            className="absolute h-px bg-(--mk-tile-border)"
            style={{
              left: g.rect.x - origin.x + (styled?.cardPad ?? 12),
              width: g.rect.width - (styled?.cardPad ?? 12) * 2,
              top: g.label.y + g.label.height - origin.y,
            }}
          />
        ) : null}
        {g.icon && flat ? (
          <span
            data-slot="mk-tile-icon"
            data-ground={styled.ground}
            className="absolute flex items-center justify-center text-(--mk-region-title)"
            style={local(g.icon, origin)}
          >
            <ArchMark
              icon={icon}
              art={art}
              elementId={id}
              size={styled.glyph}
              variant="mono"
            />
          </span>
        ) : null}
        {g.icon && framed ? (
          <span
            data-slot="mk-tile-icon"
            data-ground="none"
            className="absolute flex items-center justify-center text-(--mk-mark)"
            style={local(g.icon, origin)}
          >
            <ArchMark
              icon={icon}
              art={art}
              elementId={id}
              size={styled.glyph}
              variant="mono"
            />
          </span>
        ) : null}
        {g.icon && !flat && !framed && size === "tile" ? (
          <span
            data-slot="mk-tile-icon"
            className="absolute flex items-center justify-center text-(--mk-mark)"
            style={local(g.icon, origin)}
          >
            <ArchMark
              icon={icon}
              art={art}
              elementId={id}
              size={18}
              variant="mono"
            />
          </span>
        ) : null}
        {g.icon &&
        !flat &&
        !framed &&
        size !== "tile" &&
        (icon || size !== "bullet") ? (
          <span
            data-slot="mk-tile-icon"
            data-ground="none"
            className="absolute flex items-center justify-center text-(--mk-mark)"
            style={local(g.icon, origin)}
          >
            <ArchMark
              icon={icon}
              art={art}
              elementId={id}
              size={styled && size === "card" ? styled.cardGlyph : g.icon.width}
              variant="mono"
            />
          </span>
        ) : null}
        {g.icon && !flat && size === "bullet" && !icon ? (
          <span
            data-slot="mk-bullet-dot"
            className="absolute rounded-full bg-(--mk-mark)"
            style={local(g.icon, origin)}
          />
        ) : null}
        <Lines
          lines={titleCell ? middled(g.lines, g.rect) : g.lines}
          left={framed && g.icon ? g.label.x : frameLeft}
          right={framed && g.icon ? g.label.x + g.label.width : frameRight}
          origin={origin}
          centred={
            titleCell ||
            framed ||
            (flat ? styled.layout === "stack" : size === "tile")
          }
          slot="mk-tile-label"
          fontSize={
            list
              ? PRESENTATION_LIST.labelFont
              : flat || framed
                ? styled.labelFont
                : styled && size === "card"
                  ? styled.cardTitleFont
                  : undefined
          }
          className={cn(
            titleCell
              ? framed
                ? "font-bold text-(--mk-tile-text)"
                : flat
                  ? "font-bold text-(--mk-region-title)"
                  : "text-meta font-bold"
              : framed
                ? cn(
                    "text-(--mk-tile-text)",
                    styled.labelWeight === "bold"
                      ? "font-bold"
                      : "font-semibold",
                  )
                : flat
                  ? cn(
                      "text-(--mk-region-title)",
                      styled.labelWeight === "bold"
                        ? "font-bold"
                        : "font-semibold",
                    )
                  : size === "bullet"
                    ? "text-meta font-semibold text-(--mk-region-title)"
                    : size === "chip"
                      ? "text-meta font-medium"
                      : "text-meta font-semibold",
          )}
        />
        {g.members.map((member) => (
          <span
            key={member.id}
            data-slot="mk-card-member"
            className="absolute flex items-center gap-2 overflow-hidden text-meta whitespace-nowrap"
            style={{
              ...local(member.rect, origin),
              ...(styled ? { fontSize: styled.cardMemberFont } : {}),
            }}
          >
            {memberIcons.get(member.id) ? (
              <ArchMark
                icon={memberIcons.get(member.id)}
                size={styled ? styled.cardMemberIcon : 14}
                variant="mono"
                className="text-(--mk-mark)"
              />
            ) : (
              <span
                className={cn(
                  "shrink-0 rounded-full border border-(--mk-mark)",
                  styled ? "size-2" : "size-1.5",
                )}
              />
            )}
            <span className="truncate">{member.label}</span>
          </span>
        ))}
        {g.caption ? (
          <Lines
            lines={g.captionLines}
            left={framed && g.icon && g.caption ? g.caption.x : frameLeft}
            right={
              framed && g.icon && g.caption
                ? g.caption.x + g.caption.width
                : frameRight
            }
            origin={origin}
            centred={
              framed || (flat ? styled.layout === "stack" : size === "tile")
            }
            slot="mk-tile-caption"
            fontSize={
              list
                ? PRESENTATION_LIST.captionFont
                : flat || framed
                  ? styled.captionFont
                  : styled
                    ? styled.cardCaptionFont
                    : undefined
            }
            className={cn(
              "text-meta font-normal",
              size === "bullet" || flat
                ? "text-(--mk-caption)"
                : "text-(--mk-tile-muted)",
            )}
          />
        ) : null}
        {g.badges.map((badge, index) => (
          <MkPill
            key={`${index}:${badge.label}`}
            label={badge.label}
            rect={badge.rect}
            origin={origin}
          />
        ))}
        {drill && size === "bullet" ? (
          <DrillMark
            drill={drill}
            rect={g.rect}
            origin={origin}
            framed={false}
          />
        ) : null}
      </div>
      {drill ? (
        // DG-116: the expand toggle on the tile's top edge, opposite the kind badge.
        <div
          className="absolute z-[2] flex rounded-full bg-(--mk-badge)"
          style={{
            left: g.rect.x - origin.x + 8,
            top: g.rect.y - origin.y - 10,
          }}
        >
          <FrameToggle
            id={id}
            title={data.laneGrid.label}
            expanded={Boolean(data.frame)}
            className="size-5 p-0"
          />
        </div>
      ) : null}
      {g.frame && data.frame ? (
        <div className="absolute z-[2]" style={local(g.frame, origin)}>
          <Frame frame={data.frame} title={data.laneGrid.label} />
        </div>
      ) : null}
    </div>
  );
}
