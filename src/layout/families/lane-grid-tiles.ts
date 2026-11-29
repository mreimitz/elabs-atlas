/**
 * DG-93 D1 — `lane-grid` tiles: intrinsic size (`measureTile`) and the placed parts
 * (`placeTile`) of a chip, tile, card or bullet. Pure; text sized by the shared estimate.
 */
import {
  LANE_GRID_METRICS,
  type LaneGridRect,
  type LaneGridTextLine,
  type LaneGridTile,
  type LaneGridTileBox,
} from "./lane-grid-model";
import {
  itemMetricsOf,
  PRESENTATION_LIST,
  type ItemStyleMetrics,
} from "./lane-grid-items";
import { rect, snap, sum, tw, twS, widest, wrapText } from "./lane-grid-util";

const K = LANE_GRID_METRICS;

export interface TileShape {
  /** Frame width and height. */
  w: number;
  h: number;
  /** Clearance above the frame for above-badges. */
  above: number;
}

/** Card constants: the original ones, or the style's larger ones. */
function cardParams(styled: ItemStyleMetrics | undefined) {
  return styled
    ? {
        pad: styled.cardPad,
        headerH: styled.cardHeaderH,
        memberH: styled.cardMemberH,
        captionLine: styled.cardCaptionLine,
        captionScale: styled.cardCaptionScale,
        iconBox: styled.cardIcon,
        iconW: styled.cardIconW,
        iconTop: Math.floor((styled.cardHeaderH - styled.cardIcon) / 2),
      }
    : {
        pad: K.CARD_PAD,
        headerH: K.CARD_HEADER_H,
        memberH: K.CARD_MEMBER_H,
        captionLine: K.CARD_CAPTION_LINE_H,
        captionScale: 1,
        iconBox: 20,
        iconW: 28,
        iconTop: 6,
      };
}

/** Wrapped text of a styled item: at most `max` lines, the last ending in an ellipsis if cut. */
function clampLines(texts: string[], max: number): string[] {
  if (texts.length <= max) return texts;
  const kept = texts.slice(0, max);
  kept[max - 1] = `${kept[max - 1]}…`;
  return kept;
}

function styledText(tile: LaneGridTile, m: ItemStyleMetrics, textMax: number) {
  const labels = clampLines(
    wrapText(tile.label, textMax, m.labelScale),
    m.labelMaxLines,
  );
  const captions = tile.caption
    ? clampLines(
        wrapText(tile.caption, textMax, m.captionScale),
        m.captionMaxLines,
      )
    : [];
  const labelW = Math.max(0, ...labels.map((l) => twS(l, m.labelScale)));
  const captionW = Math.max(0, ...captions.map((l) => twS(l, m.captionScale)));
  // Font families differ slightly, especially short all-capital labels (SAP, RDBMS).
  // Reserve a small glyph tolerance inside the column, not by consuming its padding.
  // DG-416: a framed (presentation) item never clamps its column below its widest line, so a
  // long word at the larger size widens the tile instead of running past its frame.
  const textW = m.framed
    ? Math.max(labelW, captionW) + 8
    : Math.min(textMax, Math.max(labelW, captionW) + 8);
  const textH =
    Math.max(1, labels.length) * m.labelLine +
    (captions.length ? m.captionGap + captions.length * m.captionLine : 0);
  return { labels, captions, textW, textH };
}

/**
 * DG-463: a list line under presentation density (`PRESENTATION_LIST`): every wrapped label and
 * caption line (no line limit, so nothing is cut) and the line's intrinsic size.
 */
const listLine = (tile: LaneGridTile) =>
  tile.density === "presentation" && (tile.size ?? "tile") === "bullet";

function listText(tile: LaneGridTile) {
  const L = PRESENTATION_LIST;
  const labels = wrapText(tile.label, L.textMaxW, L.labelScale);
  const captions = tile.caption
    ? wrapText(tile.caption, L.textMaxW, L.captionScale)
    : [];
  const labelH = Math.max(1, labels.length) * L.labelLine;
  const captionH = captions.length
    ? L.captionGap + captions.length * L.captionLine
    : 0;
  const textW = Math.max(
    0,
    ...labels.map((l) => twS(l, L.labelScale)),
    ...captions.map((l) => twS(l, L.captionScale)),
  );
  return { labels, captions, labelH, captionH, textW };
}

const textMaxOf = (tile: LaneGridTile, m: ItemStyleMetrics) => {
  const n = tile.itemSiblings ?? Infinity;
  return n <= 4 ? m.wideText : n === 5 ? m.roomyText : m.maxText;
};

/** Intrinsic frame of a chip, tile or bullet in an icon-led item style. */
function measureStyled(
  tile: LaneGridTile,
  m: ItemStyleMetrics,
  size: LaneGridTileBox["size"],
  badgesW: number,
  inlineBadges: boolean,
): { w: number; h: number } {
  const { textW, textH } = styledText(tile, m, textMaxOf(tile, m));
  const badgeRow = inlineBadges ? K.BADGE_ROW_GAP + K.BADGE_H : 0;
  const minW = size === "bullet" ? 0 : m.minW;
  if (m.layout === "side") {
    const iconW = tile.icon ? m.box + m.gap : 0;
    return {
      w: Math.max(
        tile.minWidth ?? minW,
        m.padX * 2 + iconW + Math.max(textW, inlineBadges ? badgesW : 0),
      ),
      h: Math.max(
        tile.minHeight ?? 0,
        m.padY * 2 + Math.max(tile.icon ? m.box : 0, textH + badgeRow),
      ),
    };
  }
  return {
    w: Math.max(
      tile.minWidth ?? minW,
      m.padX * 2 + Math.max(textW, inlineBadges ? badgesW : 0),
    ),
    h: Math.max(
      tile.minHeight ?? 0,
      m.padY * 2 + (tile.icon ? m.box + m.gap : 0) + textH + badgeRow,
    ),
  };
}

type TextLinesFn = (
  texts: string[],
  x: number,
  y: number,
  width: number,
  lineH: number,
  centred: boolean,
) => LaneGridTextLine[];

/** The placed parts of a styled item in its (possibly stretched) frame; content is centred in it. */
function placeStyled(
  tile: LaneGridTile,
  m: ItemStyleMetrics,
  r: LaneGridRect,
  textLines: TextLinesFn,
) {
  const badges = tile.badges ?? [];
  const inline = tile.badgePlacement !== "above" && badges.length > 0;
  const badgeRow = inline ? K.BADGE_ROW_GAP + K.BADGE_H : 0;
  const badgesW =
    sum(badges.map((b) => tw(b) + K.BADGE_PAD_X * 2)) +
    Math.max(0, badges.length - 1) * K.BADGE_GAP;
  const stack = m.layout === "stack";
  const textMax = textMaxOf(tile, m);
  const { labels, captions, textW, textH } = styledText(tile, m, textMax);
  const iconH = tile.icon ? m.box : 0;
  let icon: LaneGridRect | null = null;
  let caption: LaneGridRect | null = null;
  let captionLines: LaneGridTextLine[] = [];
  let label: LaneGridRect;
  let lines: LaneGridTextLine[];
  let badgeX: number;
  let badgeY: number;
  if (stack) {
    const contentH = (iconH ? iconH + m.gap : 0) + textH + badgeRow;
    let y = r.y + Math.max(m.padY, Math.floor((r.height - contentH) / 2));
    const x = r.x + m.padX;
    const width = r.width - m.padX * 2;
    if (tile.icon) {
      icon = rect(r.x + Math.floor((r.width - m.box) / 2), y, m.box, m.box);
      y += m.box + m.gap;
    }
    label = rect(x, y, width, Math.max(1, labels.length) * m.labelLine);
    lines = textLines(labels, x, y, width, m.labelLine, true);
    y += label.height;
    if (captions.length) {
      y += m.captionGap;
      caption = rect(x, y, width, captions.length * m.captionLine);
      captionLines = textLines(captions, x, y, width, m.captionLine, true);
      y += caption.height;
    }
    badgeX = r.x + Math.floor((r.width - badgesW) / 2);
    badgeY = y + K.BADGE_ROW_GAP;
  } else {
    const contentH = Math.max(iconH, textH + badgeRow);
    const top = r.y + Math.max(m.padY, Math.floor((r.height - contentH) / 2));
    const iconW = tile.icon ? m.box + m.gap : 0;
    // DG-416: a framed (presentation) item centres its icon and text group in the stretched
    // frame and its lines in their column; the icon stays left of the label.
    const x0 =
      r.x +
      (m.framed && tile.icon
        ? Math.max(m.padX, Math.floor((r.width - iconW - textW) / 2))
        : m.padX);
    if (tile.icon)
      icon = rect(x0, top + Math.floor((contentH - m.box) / 2), m.box, m.box);
    const x = x0 + iconW;
    const right = r.x + r.width - m.padX;
    const width = Math.max(
      0,
      m.framed && tile.icon ? Math.min(textW, right - x) : right - x,
    );
    const centred = m.framed === true;
    let y = top + Math.floor((contentH - textH - badgeRow) / 2);
    label = rect(x, y, width, Math.max(1, labels.length) * m.labelLine);
    lines = textLines(labels, x, y, width, m.labelLine, centred);
    y += label.height;
    if (captions.length) {
      y += m.captionGap;
      caption = rect(x, y, width, captions.length * m.captionLine);
      captionLines = textLines(captions, x, y, width, m.captionLine, centred);
      y += caption.height;
    }
    badgeX = x;
    badgeY = y + K.BADGE_ROW_GAP;
  }
  return { icon, label, lines, caption, captionLines, badgeX, badgeY };
}

/** Intrinsic frame size of a tile and the clearance its above-badges need. */
export function measureTile(tile: LaneGridTile): TileShape {
  const shape = measureTileContent(tile);
  const frame = tile.frameSize;
  // DG-116: the frame sits below the text, inside the tile, and takes its space in the row.
  if (!frame) return shape;
  return {
    ...shape,
    w: Math.max(shape.w, Math.ceil(frame.width + 2 * K.FRAME_GAP)),
    h: shape.h + Math.ceil(frame.height + 2 * K.FRAME_GAP),
  };
}

function measureTileContent(tile: LaneGridTile): TileShape {
  const size = tile.size ?? "tile";
  const badges = tile.badges ?? [];
  const above = tile.badgePlacement === "above";
  const inlineBadges = !above && badges.length > 0;
  const badgesW =
    sum(badges.map((b) => tw(b) + K.BADGE_PAD_X * 2)) +
    Math.max(0, badges.length - 1) * K.BADGE_GAP;
  let w: number;
  let h: number;
  const styled = itemMetricsOf(tile.itemStyle, tile.density);
  if (size === "card") {
    const c = cardParams(styled);
    const labels = [tile.label, ...(tile.members ?? []).map((m) => m.label)];
    const needed = styled
      ? Math.max(
          twS(tile.label, styled.cardTitleScale) +
            c.pad * 2 +
            (tile.icon ? styled.cardIconW : 0) +
            8,
          ...(tile.members ?? []).map(
            (m) =>
              twS(m.label, styled.cardMemberScale) +
              c.pad * 2 +
              styled.cardMemberIcon +
              16,
          ),
        )
      : widest(labels) + K.CARD_CHROME_X;
    w = snap(
      Math.max(
        tile.minWidth ?? styled?.cardMinW ?? K.CARD_MIN_W,
        Math.min(styled?.cardMaxW ?? K.CARD_MAX_W, needed),
      ),
      K.CARD_SNAP,
    );
    if (inlineBadges) w = Math.max(w, snap(badgesW + c.pad * 2, K.CARD_SNAP));
    const captionLines = tile.caption
      ? wrapText(tile.caption, w - c.pad * 2, c.captionScale).length
      : 0;
    h = Math.max(
      tile.minHeight ?? c.headerH + c.pad * 2,
      c.headerH +
        (styled && (tile.members?.length || tile.caption) ? 8 : 0) +
        (tile.members?.length ?? 0) * c.memberH +
        (captionLines ? K.CAPTION_GAP + captionLines * c.captionLine : 0) +
        (inlineBadges ? K.BADGE_ROW_GAP + K.BADGE_H : 0) +
        c.pad * 2,
    );
  } else if (listLine(tile)) {
    const L = PRESENTATION_LIST;
    const { labelH, captionH, textW } = listText(tile);
    w = Math.max(
      tile.minWidth ?? 0,
      L.indent + textW,
      inlineBadges ? L.indent + badgesW : 0,
    );
    h = Math.max(
      tile.minHeight ?? 0,
      labelH +
        captionH +
        (inlineBadges ? K.BADGE_ROW_GAP + K.BADGE_H : 0) +
        L.tail,
    );
  } else if (styled) {
    const shape = measureStyled(tile, styled, size, badgesW, inlineBadges);
    w = shape.w;
    h = shape.h;
  } else if (size === "chip") {
    w = Math.max(
      tile.minWidth ?? 48,
      K.CHIP_PAD_X * 2 +
        (tile.icon ? K.CHIP_ICON + K.CHIP_ICON_GAP : 0) +
        tw(tile.label) +
        (inlineBadges ? K.CHIP_ICON_GAP + badgesW : 0),
    );
    h = Math.max(tile.minHeight ?? K.CHIP_H, K.CHIP_H);
  } else if (size === "bullet") {
    const lines = wrapText(tile.label, K.BULLET_MAX_TEXT);
    const captions = tile.caption
      ? wrapText(tile.caption, K.BULLET_MAX_TEXT)
      : [];
    w = Math.max(
      tile.minWidth ?? 0,
      K.BULLET_INDENT + Math.max(widest(lines), widest(captions)),
      inlineBadges ? K.BULLET_INDENT + badgesW : 0,
    );
    h = Math.max(
      tile.minHeight ?? 0,
      Math.max(1, lines.length) * K.BULLET_LINE_H +
        captions.length * K.TILE_CAPTION_LINE_H +
        (inlineBadges ? K.BADGE_ROW_GAP + K.BADGE_H : 0) +
        K.BULLET_TAIL,
    );
  } else {
    const inner = K.TILE_MAX_W - K.TILE_PAD * 2;
    const lines = wrapText(tile.label, inner);
    const captions = tile.caption ? wrapText(tile.caption, inner) : [];
    w = Math.max(
      Math.max(
        tile.minWidth ?? K.TILE_MIN_W,
        Math.min(
          K.TILE_MAX_W,
          Math.max(widest(lines), widest(captions)) + K.TILE_PAD * 2,
        ),
      ),
      inlineBadges ? badgesW + K.TILE_PAD * 2 : 0,
    );
    h = Math.max(
      tile.minHeight ?? 0,
      K.TILE_PAD * 2 +
        (tile.icon ? K.TILE_ICON + K.TILE_ICON_GAP : 0) +
        Math.max(1, lines.length) * K.TILE_LINE_H +
        (captions.length
          ? K.CAPTION_GAP + captions.length * K.TILE_CAPTION_LINE_H
          : 0) +
        (inlineBadges ? K.BADGE_ROW_GAP + K.BADGE_H : 0),
    );
  }
  const shape = {
    w,
    h,
    above:
      above && badges.length
        ? badges.length * K.ABOVE_BADGE_ROW + K.ABOVE_BADGE_GAP
        : 0,
  };
  return shape;
}

/** Frame, icon, label lines, caption, member rows and badges of a tile placed in `outer`. */
export function placeTile(
  tile: LaneGridTile,
  outer: LaneGridRect,
  parent: string,
  position: number,
  extra: number,
  shape: TileShape,
): LaneGridTileBox {
  const frame = tile.frameSize;
  if (!frame)
    return placeTileContent(tile, outer, parent, position, extra, shape);
  // DG-116: the text is placed in the tile less the frame's band; the frame ends the tile.
  const band = Math.ceil(frame.height + 2 * K.FRAME_GAP);
  const box = placeTileContent(
    tile,
    { ...outer, height: Math.max(0, outer.height - band) },
    parent,
    position,
    extra,
    { ...shape, h: Math.max(0, shape.h - band) },
  );
  box.rect = { ...box.rect, height: box.rect.height + band };
  box.outer = { ...box.outer, height: box.outer.height + band };
  box.frame = rect(
    box.rect.x + Math.max(0, Math.floor((box.rect.width - frame.width) / 2)),
    box.rect.y + box.rect.height - K.FRAME_GAP - frame.height,
    frame.width,
    frame.height,
  );
  return box;
}

function placeTileContent(
  tile: LaneGridTile,
  outer: LaneGridRect,
  parent: string,
  position: number,
  extra: number,
  shape: TileShape,
): LaneGridTileBox {
  const size = tile.size ?? "tile";
  const top = outer.y + extra + shape.above;
  const r = rect(outer.x, top, outer.width, outer.height - extra - shape.above);
  const badgeLabels = tile.badges ?? [];
  const above = tile.badgePlacement === "above";
  let icon: LaneGridRect | null = null;
  let label: LaneGridRect;
  let lines: LaneGridTextLine[];
  let caption: LaneGridRect | null = null;
  let captionLines: LaneGridTextLine[] = [];
  const members: LaneGridTileBox["members"] = [];
  let badgeY = 0;
  let badgeX = 0;
  const textLines = (
    texts: string[],
    x: number,
    y: number,
    width: number,
    lineH: number,
    centred: boolean,
  ) =>
    texts.map((text, k) => {
      const w = Math.min(width, tw(text));
      return {
        text,
        rect: rect(
          centred ? x + Math.floor((width - w) / 2) : x,
          y + k * lineH,
          w,
          lineH,
        ),
      };
    });
  const styled = itemMetricsOf(tile.itemStyle, tile.density);
  if (size === "card") {
    const c = cardParams(styled);
    const inner = r.width - c.pad * 2;
    const iconW = tile.icon ? c.iconW : 0;
    // Cards use one left-aligned content column in every item style.
    const startX = r.x + c.pad;
    if (tile.icon)
      icon = rect(startX, r.y + c.pad + c.iconTop, c.iconBox, c.iconBox);
    label = rect(startX + iconW, r.y + c.pad, inner - iconW, c.headerH);
    lines = [{ text: tile.label, rect: label }];
    let y =
      label.y +
      c.headerH +
      (styled && (tile.members?.length || tile.caption) ? 8 : 0);
    for (const m of tile.members ?? []) {
      members.push({
        id: m.id,
        label: m.label,
        rect: rect(r.x + c.pad, y, inner, c.memberH),
      });
      y += c.memberH;
    }
    if (tile.caption) {
      // An icon-led card wraps its caption at its final width (never narrower than the measured
      // one, so it needs no more lines than the height allows); classic keeps its measured wrap.
      const texts = wrapText(
        tile.caption,
        styled ? inner : shape.w - c.pad * 2,
        c.captionScale,
      );
      y += K.CAPTION_GAP;
      caption = rect(r.x + c.pad, y, inner, texts.length * c.captionLine);
      captionLines = textLines(
        texts,
        caption.x,
        y,
        inner,
        c.captionLine,
        false,
      );
      y += caption.height;
    }
    badgeX = r.x + c.pad;
    badgeY = y + K.BADGE_ROW_GAP;
  } else if (listLine(tile)) {
    // DG-463: left-aligned wrapped lines after a dot (or the icon) centred on the first line.
    const L = PRESENTATION_LIST;
    const { labels, captions, labelH } = listText(tile);
    const mark = tile.icon ? L.icon : L.dot;
    icon = rect(
      r.x + Math.floor((L.indent - 8 - mark) / 2),
      r.y + Math.floor((L.labelLine - mark) / 2),
      mark,
      mark,
    );
    const x = r.x + L.indent;
    const width = Math.max(0, r.width - L.indent);
    const scaled = (texts: string[], y: number, lineH: number, scale: number) =>
      texts.map((text, k) => ({
        text,
        rect: rect(x, y + k * lineH, Math.min(width, twS(text, scale)), lineH),
      }));
    label = rect(x, r.y, width, labelH);
    lines = scaled(labels, r.y, L.labelLine, L.labelScale);
    let y = label.y + label.height;
    if (captions.length) {
      y += L.captionGap;
      caption = rect(x, y, width, captions.length * L.captionLine);
      captionLines = scaled(captions, y, L.captionLine, L.captionScale);
      y += caption.height;
    }
    badgeX = x;
    badgeY = y + K.BADGE_ROW_GAP;
  } else if (styled) {
    const placed = placeStyled(tile, styled, r, textLines);
    icon = placed.icon;
    label = placed.label;
    lines = placed.lines;
    caption = placed.caption;
    captionLines = placed.captionLines;
    badgeX = placed.badgeX;
    badgeY = placed.badgeY;
  } else if (size === "chip") {
    let x = r.x + K.CHIP_PAD_X;
    const y = r.y + Math.floor((r.height - K.BADGE_H) / 2);
    if (tile.icon) {
      icon = rect(
        x,
        r.y + Math.floor((r.height - K.CHIP_ICON) / 2),
        K.CHIP_ICON,
        K.CHIP_ICON,
      );
      x += K.CHIP_ICON + K.CHIP_ICON_GAP;
    }
    label = rect(x, y, tw(tile.label), K.BADGE_H);
    lines = [{ text: tile.label, rect: label }];
    badgeX = label.x + label.width + K.CHIP_ICON_GAP;
    badgeY = y;
  } else if (size === "bullet") {
    const texts = wrapText(tile.label, K.BULLET_MAX_TEXT);
    icon = tile.icon ? rect(r.x, r.y + 4, 12, 12) : rect(r.x, r.y + 7, 6, 6);
    const x = r.x + K.BULLET_INDENT;
    const width = r.width - K.BULLET_INDENT;
    label = rect(x, r.y, width, Math.max(1, texts.length) * K.BULLET_LINE_H);
    lines = textLines(texts, x, r.y, width, K.BULLET_LINE_H, false);
    let y = label.y + label.height;
    if (tile.caption) {
      const caps = wrapText(tile.caption, K.BULLET_MAX_TEXT);
      caption = rect(x, y, width, caps.length * K.TILE_CAPTION_LINE_H);
      captionLines = textLines(caps, x, y, width, K.TILE_CAPTION_LINE_H, false);
      y += caption.height;
    }
    badgeX = x;
    badgeY = y + K.BADGE_ROW_GAP;
  } else {
    const inner = r.width - K.TILE_PAD * 2;
    const x = r.x + K.TILE_PAD;
    let y = r.y + K.TILE_PAD;
    if (tile.icon) {
      icon = rect(
        r.x + Math.floor((r.width - K.TILE_ICON) / 2),
        y,
        K.TILE_ICON,
        K.TILE_ICON,
      );
      y += K.TILE_ICON + K.TILE_ICON_GAP;
    }
    const texts = wrapText(tile.label, K.TILE_MAX_W - K.TILE_PAD * 2);
    label = rect(x, y, inner, Math.max(1, texts.length) * K.TILE_LINE_H);
    lines = textLines(texts, x, y, inner, K.TILE_LINE_H, true);
    y += label.height;
    if (tile.caption) {
      const caps = wrapText(tile.caption, K.TILE_MAX_W - K.TILE_PAD * 2);
      y += K.CAPTION_GAP;
      caption = rect(x, y, inner, caps.length * K.TILE_CAPTION_LINE_H);
      captionLines = textLines(caps, x, y, inner, K.TILE_CAPTION_LINE_H, true);
      y += caption.height;
    }
    badgeX = x;
    badgeY = y + K.BADGE_ROW_GAP;
  }
  const badgeBoxes: LaneGridTileBox["badges"] = [];
  if (above) {
    badgeLabels.forEach((text, k) => {
      const w = tw(text) + K.BADGE_PAD_X * 2;
      badgeBoxes.push({
        label: text,
        rect: rect(
          r.x + r.width - K.ABOVE_BADGE_INSET - w,
          r.y -
            K.ABOVE_BADGE_GAP -
            (badgeLabels.length - k) * K.ABOVE_BADGE_ROW +
            K.BADGE_GAP,
          w,
          K.BADGE_H,
        ),
      });
    });
  } else {
    let x = badgeX;
    for (const text of badgeLabels) {
      const w = tw(text) + K.BADGE_PAD_X * 2;
      badgeBoxes.push({ label: text, rect: rect(x, badgeY, w, K.BADGE_H) });
      x += w + K.BADGE_GAP;
    }
  }
  return {
    id: tile.id,
    size,
    parent,
    index: position,
    rect: r,
    outer: rect(outer.x, outer.y + extra, outer.width, outer.height - extra),
    icon,
    label,
    lines,
    caption,
    captionLines,
    members,
    badges: badgeBoxes,
    badgePlacement: above ? "above" : "inline",
    slot: tile.slot ?? null,
  };
}
