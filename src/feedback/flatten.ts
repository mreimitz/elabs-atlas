/**
 * DG-308 — draw the marks into the picture before it is sent: the GitHub issue shows one PNG
 * with every box, arrow and stroke and its number, at the capture's full resolution. Marks are
 * in viewport CSS pixels; the canvas is scaled by picture width / viewport width (the device
 * pixel ratio for a DOM capture), so a mark lands exactly where it was drawn. The path strings
 * are the overlay's own (`feedbackMarkPaths`), drawn with `Path2D`.
 */
import {
  badgeCenter,
  feedbackMarkPaths,
  PEN_WIDTH,
  type FeedbackMark,
} from "./marks";

/** The number badge's radius and font size, in viewport pixels. */
export const BADGE = { radius: 11, font: 13 } as const;

/** The canvas transform that maps viewport pixels onto the picture. */
export function flattenScale(
  picture: { width: number; height: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: viewport.width > 0 ? picture.width / viewport.width : 1,
    y: viewport.height > 0 ? picture.height / viewport.height : 1,
  };
}

/** The minimal 2D context the flattening draws with (the browser's, or a test double). */
export interface FlattenContext {
  drawImage(
    image: CanvasImageSource,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fill(path?: Path2D): void;
  stroke(path?: Path2D): void;
  fillText(text: string, x: number, y: number): void;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
}

export interface FlattenOptions {
  viewport: { width: number; height: number };
  /** The resolved colour of the marks' ink (a CSS variable resolved by the caller). */
  ink: string;
  /** The badge's text colour. */
  onInk: string;
  /** Builds a path from an SVG path string (`new Path2D(d)` in the browser). */
  path: (d: string) => Path2D;
}

/**
 * Draw the picture at `size` (its own size, or smaller when the PNG must shrink), then every
 * mark and its number, onto `context`.
 */
export function drawFlattened(
  context: FlattenContext,
  picture: CanvasImageSource,
  size: { width: number; height: number },
  marks: readonly FeedbackMark[],
  options: FlattenOptions,
) {
  context.drawImage(picture, 0, 0, size.width, size.height);
  const scale = flattenScale(size, options.viewport);
  context.save();
  context.scale(scale.x, scale.y);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = options.ink;
  marks.forEach((mark) => {
    feedbackMarkPaths(mark).forEach((d, index) => {
      context.lineWidth = PEN_WIDTH[index === 0 ? 0 : 1];
      context.globalAlpha = index === 0 ? 1 : 0.7;
      context.stroke(options.path(d));
    });
  });
  context.globalAlpha = 1;
  context.font = `600 ${BADGE.font}px system-ui, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  marks.forEach((mark, index) => {
    const center = badgeCenter(mark, options.viewport, BADGE.radius + 2);
    context.fillStyle = options.ink;
    context.beginPath();
    context.arc(center.x, center.y, BADGE.radius, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = options.onInk;
    context.fillText(String(index + 1), center.x, center.y + 0.5);
  });
  context.restore();
}

/** A CSS colour (a variable among them) as the browser resolves it; the value itself if it cannot. */
export function resolveColor(value: string): string {
  const probe = document.createElement("span");
  probe.style.color = value;
  probe.style.display = "none";
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved || value;
}

function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("empty picture"))),
      "image/png",
    ),
  );
}

/**
 * The marked-up PNG: the captured picture with the marks drawn in. A picture over `maxBytes`
 * (a very large, dense screen) is drawn again at one pixel per CSS pixel.
 */
export async function flattenToPng(
  pictureUrl: string,
  marks: readonly FeedbackMark[],
  options: Omit<FlattenOptions, "path"> & { maxBytes: number },
): Promise<Blob> {
  const image = new Image();
  image.decoding = "async";
  image.src = pictureUrl;
  await image.decode();
  const sizes = [
    { width: image.naturalWidth, height: image.naturalHeight },
    options.viewport,
  ];
  let blob: Blob | null = null;
  for (const size of sizes) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(size.width);
    canvas.height = Math.round(size.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    drawFlattened(context, image, size, marks, {
      ...options,
      path: (d) => new Path2D(d),
    });
    blob = await toPng(canvas);
    if (blob.size <= options.maxBytes) return blob;
  }
  return blob!;
}
