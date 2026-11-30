/**
 * DG-472: the size of a drawn illustration SVG, shared by the dialect (a free drawing's size and
 * a figure model's still, `src/spec/dialect/normalize-illustration-svg.ts`) and the hosted figure
 * build (`server/managed/illustration-build-services.mjs`), so a still has a size in both or in
 * neither. Pure and React-free.
 */

/** The longest side of the sheet in pixels (the dialect's `ILLUSTRATION_MAX`). */
export const ILLUSTRATION_MAX = 4096;

/** A number attribute of the drawing's root start tag (`width="320"`, `width="320px"`). */
function rootNumber(tag, name) {
  const match = new RegExp(
    `\\s${name}\\s*=\\s*(["'])\\s*([^"']*?)\\s*\\1`,
  ).exec(tag);
  if (!match) return undefined;
  const value = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(match[2] ?? "");
  const n = value ? Number(value[1]) : NaN;
  return n > 0 ? n : undefined;
}

/**
 * The drawing's size: its width and height, else its viewBox (one side from the other through
 * the viewBox's ratio); capped at `ILLUSTRATION_MAX` and rounded. Undefined when it has none.
 */
export function drawingSize(svg) {
  const tag = /<svg\b[^>]*>/.exec(svg)?.[0] ?? "";
  const box = /\sviewBox\s*=\s*(["'])([^"']*)\1/
    .exec(tag)?.[2]
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const boxed =
    box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0
      ? { width: box[2], height: box[3] }
      : undefined;
  const w = rootNumber(tag, "width");
  const h = rootNumber(tag, "height");
  let size =
    w && h
      ? { width: w, height: h }
      : boxed && w
        ? { width: w, height: (w * boxed.height) / boxed.width }
        : boxed && h
          ? { width: (h * boxed.width) / boxed.height, height: h }
          : boxed;
  if (!size) return undefined;
  const scale = Math.min(
    1,
    ILLUSTRATION_MAX / Math.max(size.width, size.height),
  );
  size = { width: size.width * scale, height: size.height * scale };
  return { width: Math.round(size.width), height: Math.round(size.height) };
}
