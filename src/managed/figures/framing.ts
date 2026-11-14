/**
 * DG-161: how a picture or a diagram figure is framed in a document, as the grammar's `width`,
 * `align` and `crop` attributes (and a picture's `aspect` and `fit`) say it (`server/managed/document-references.mjs`), and the
 * styles that draw it. One model for the editor, the preview, the published view and the PDF,
 * so a crop looks the same everywhere. Nothing here changes the stored bytes: a crop is a
 * window on the picture, drawn with a clipping box and an offset image.
 */

export type FramingAlign = "left" | "center" | "right" | "full";

/** Owner request 2026-10-19: the shapes a picture's frame takes (`aspect`), width:height. */
export const FRAMING_ASPECTS = [
  "16:9",
  "4:3",
  "3:2",
  "1:1",
  "3:4",
  "9:16",
] as const;
export type FramingAspect = (typeof FRAMING_ASPECTS)[number];
/** How the picture fills its shape: `cover` cuts its edges off, `contain` shows it whole. */
export type FramingFit = "cover" | "contain";

export interface Crop {
  /** Fractions of the drawn picture, 0-1; `w` and `h` above 0; the window stays inside. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Framing {
  /** `60%` of the text width or `480px`; absent: the picture's own width, at most the text's. */
  width?: string;
  align: FramingAlign;
  crop?: Crop;
  /** DG-167 `frame="card"`: the figure stands on a white card (a hairline border in print). */
  card?: true;
  /**
   * Owner request 2026-10-19 `aspect`: the frame's shape; absent, the picture's own. A crop has
   * its own shape, so a framing never holds both.
   */
  aspect?: FramingAspect;
  /** `fit="contain"`: the whole picture shows in its shape; absent, it fills it (`cover`). */
  fit?: "contain";
}

const WIDTH =
  /^(?:(?:[5-9]|[1-9][0-9]|100)%|(?:1[6-9]|[2-9][0-9]|[1-9][0-9]{2,3})px)$/;
const ALIGNS: readonly FramingAlign[] = ["left", "center", "right", "full"];

/** `x,y,w,h` as the grammar reads it, or null for anything else. */
export function parseCrop(value: string | undefined): Crop | null {
  if (!value) return null;
  const parts = value.split(",");
  if (parts.length !== 4) return null;
  const [x, y, w, h] = parts.map((part) =>
    /^(?:0|0?\.[0-9]{1,4}|1(?:\.0{1,4})?)$/.test(part) ? Number(part) : NaN,
  ) as [number, number, number, number];
  if ([x, y, w, h].some((n) => Number.isNaN(n))) return null;
  if (w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) return null;
  return { x, y, w, h };
}

/** The crop as the grammar writes it (4 decimals, trailing zeros dropped). */
export function formatCrop(crop: Crop): string {
  const n = (v: number) =>
    String(Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000);
  return [crop.x, crop.y, crop.w, crop.h].map(n).join(",");
}

/** Whether a crop shows the whole picture (nothing to write). */
export function isWholeCrop(crop: Crop | null | undefined): boolean {
  return (
    !crop || (crop.x === 0 && crop.y === 0 && crop.w === 1 && crop.h === 1)
  );
}

/** The framing a directive's attributes name; invalid values fall back (the parser reports them). */
export function framingOf(attributes: {
  width?: string;
  align?: string;
  crop?: string;
  frame?: string;
  aspect?: string;
  fit?: string;
}): Framing {
  const width =
    attributes.width && WIDTH.test(attributes.width)
      ? attributes.width
      : undefined;
  const align = ALIGNS.includes(attributes.align as FramingAlign)
    ? (attributes.align as FramingAlign)
    : "left";
  const crop = parseCrop(attributes.crop);
  const cropped = crop !== null && !isWholeCrop(crop);
  // A crop's own shape wins: the shape and its fit apply to a picture without one.
  const aspect =
    !cropped && FRAMING_ASPECTS.includes(attributes.aspect as FramingAspect)
      ? (attributes.aspect as FramingAspect)
      : undefined;
  return {
    ...(width ? { width } : {}),
    align,
    ...(cropped && crop ? { crop } : {}),
    ...(attributes.frame === "card" ? { card: true as const } : {}),
    ...(aspect ? { aspect } : {}),
    ...(aspect && attributes.fit === "contain"
      ? { fit: "contain" as const }
      : {}),
  };
}

/** The attributes a framing writes (nothing for the defaults). */
export function framingAttributes(framing: Framing): Record<string, string> {
  return {
    ...(framing.width ? { width: framing.width } : {}),
    ...(framing.align !== "left" ? { align: framing.align } : {}),
    ...(framing.crop && !isWholeCrop(framing.crop)
      ? { crop: formatCrop(framing.crop) }
      : {}),
    ...(framing.card ? { frame: "card" } : {}),
    ...(framing.aspect && !framing.crop ? { aspect: framing.aspect } : {}),
    ...(framing.aspect && !framing.crop && framing.fit === "contain"
      ? { fit: "contain" }
      : {}),
  };
}

/** DG-167: the attributes a framed figure's outer box carries for its card frame. */
export function cardFrameProps(framing: Pick<Framing, "card">): {
  "data-frame"?: "card";
} {
  return framing.card ? { "data-frame": "card" } : {};
}

/**
 * GitHub #20: whether left, centre and right visibly place a picture framed `width` wide (as
 * written: `60%`, `480px`, or none for its own width): only one narrower than the text moves.
 * `own` is the picture's own drawn width and `text` the text width, in CSS pixels, when known; a
 * size that is not known counts as narrower, so nothing is turned off on a guess. A cropped
 * picture at its own width fills the text (its window takes the text's width).
 */
export function alignmentShows(
  framing: Pick<Framing, "width" | "crop">,
  { own, text }: { own?: number | null; text?: number | null } = {},
): boolean {
  const { width } = framing;
  if (width?.endsWith("%")) return Number(width.slice(0, -1)) < 100;
  if (!width && framing.crop && !isWholeCrop(framing.crop)) return false;
  if (!text || text <= 0) return true;
  const drawn = width?.endsWith("px") ? Number(width.slice(0, -2)) : own;
  // Half a pixel of rounding is the text's width, not narrower.
  return !drawn || drawn <= 0 || drawn < text - 0.5;
}

/** Whether the picture fills its box (the box has a width) or keeps its own size. */
export function pictureFills(framing: Framing): boolean {
  return framing.align === "full" || Boolean(framing.width);
}

export interface FrameStyles {
  /** The outer box: its width and placement. */
  box: Record<string, string>;
  /** The clipping window around the picture (the crop); empty for no crop. */
  window: Record<string, string>;
  /** The picture inside the window: scaled and offset for the crop. */
  picture: Record<string, string>;
}

/**
 * Styles that draw `framing` for a picture whose intrinsic ratio (width / height) is `ratio`
 * when known. Without a crop the picture keeps its own proportions; with one, the window's
 * proportions follow the crop once the ratio is known (the picture's `onLoad` gives it).
 *
 * `ownSize`: the box holds one picture with a size of its own (a figure, an image). Centred or
 * at the right at its own width, the box then fits the picture and puts it on that side, so the
 * alignment shows; before, the box filled the text and the picture stayed at the left
 * (GitHub #20). A box of other content (a chart, a story) keeps the text's width.
 */
export function frameStyles(
  framing: Framing,
  ratio?: number | null,
  { ownSize = false }: { ownSize?: boolean } = {},
): FrameStyles {
  const box: Record<string, string> = {};
  if (framing.align === "full") box.width = "100%";
  else if (framing.width) {
    box.width = framing.width;
    // Owner decision 2026-10-27: a width in pixels is drawn at most as wide as the text.
    if (framing.width.endsWith("px")) box.maxWidth = "100%";
  } else if (
    ownSize &&
    !(framing.crop && !isWholeCrop(framing.crop)) &&
    (framing.align === "center" || framing.align === "right")
  ) {
    box.width = "fit-content";
    box.maxWidth = "100%";
    // A caption longer than the picture widens the box; the picture still keeps to its side.
    box.alignItems = framing.align === "center" ? "center" : "flex-end";
  }
  if (framing.align === "center") {
    box.marginInline = "auto";
  } else if (framing.align === "right") {
    box.marginInlineStart = "auto";
  }
  const crop = framing.crop;
  // Without a crop the picture needs no inline style: it keeps its own size, or fills a box
  // that has a width (`pictureFills`, a class), so a figure's `height` cap still applies.
  // A shape (`aspect`) is the picture's own box, its height following its width: the picture
  // is scaled to cover it (its edges cut off) or to fit in it whole.
  if (!crop || isWholeCrop(crop))
    return {
      box,
      window: {},
      picture: framing.aspect
        ? {
            aspectRatio: framing.aspect.replace(":", " / "),
            objectFit: framing.fit ?? "cover",
          }
        : {},
    };
  const window: Record<string, string> = {
    overflow: "hidden",
    position: "relative",
    width: "100%",
  };
  if (ratio && ratio > 0)
    window.aspectRatio = String((crop.w / crop.h) * ratio);
  return {
    box,
    window,
    picture: {
      display: "block",
      width: `${(100 / crop.w).toFixed(4)}%`,
      maxWidth: "none",
      height: "auto",
      // Percentages of the picture's own size, so the offset needs no intrinsic ratio.
      transform: `translate(-${(crop.x * 100).toFixed(4)}%, -${(crop.y * 100).toFixed(4)}%)`,
    },
  };
}
