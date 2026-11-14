import { createHash } from "node:crypto";

/**
 * Preserve paths and paint order; background fills erase rather than painting a tile. `artwork`
 * is the pack's curation settings `artwork` (scripts/pack-curation.mjs): `colorVariables` (the
 * source's foreground, accent and background paint, in that order), `maskPrefix` and
 * `maskAttribute` (the knockout mask's id prefix and its background rectangle's marker).
 */
export function renderPackArtwork(
  source,
  { neutral, accent },
  { colorVariables, maskPrefix, maskAttribute },
) {
  const paint = (text, colors) =>
    colorVariables.reduce(
      (out, token, index) => out.replaceAll(token, colors[index]),
      text,
    );
  const colored = paint(source, [neutral, accent, "#FFFFFF"]);
  if (!source.includes(colorVariables[2])) return colored;
  const open = /<svg\b[^>]*>/.exec(source);
  const close = source.lastIndexOf("</svg>");
  if (!open || close < open.index) throw new Error("Invalid SVG root.");
  const bodyStart = open.index + open[0].length;
  let maskBody = source.slice(bodyStart, close);
  const prefix = `${maskPrefix}${createHash("sha256").update(source).digest("hex").slice(0, 12)}-`;
  // Scope duplicated class selectors and SVG fragment references to the mask copy.
  const classes = new Set(
    [...maskBody.matchAll(/class="([^"]+)"/g)].flatMap((match) =>
      match[1].split(/\s+/),
    ),
  );
  maskBody = maskBody.replace(
    /class="([^"]+)"/g,
    (_, value) =>
      `class="${value
        .split(/\s+/)
        .map((name) => prefix + name)
        .join(" ")}"`,
  );
  for (const name of classes)
    maskBody = maskBody.replaceAll(`.${name}`, `.${prefix}${name}`);
  const ids = [...maskBody.matchAll(/\bid="([^"]+)"/g)].map(
    (match) => match[1],
  );
  for (const id of ids) {
    maskBody = maskBody
      .replaceAll(`id="${id}"`, `id="${prefix}${id}"`)
      .replaceAll(`url(#${id})`, `url(#${prefix}${id})`)
      .replaceAll(`href="#${id}"`, `href="#${prefix}${id}"`);
  }
  maskBody = paint(maskBody, ["#FFFFFF", "#FFFFFF", "#000000"]);
  const maskId = `${prefix}knockout`;
  const viewBox = /\bviewBox="([^"]+)"/
    .exec(open[0])?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (!viewBox || viewBox.length !== 4 || !viewBox.every(Number.isFinite)) {
    throw new Error("The SVG needs a finite viewBox for its knockout mask.");
  }
  const [x, y, width, height] = viewBox;
  // Opaque baseline avoids applying antialiased stroke alpha twice. Only the
  // source's background paint erases; subsequent foreground paint restores ink.
  const maskBounds = `x="${x}" y="${y}" width="${width}" height="${height}"`;
  const maskBackground = `<rect ${maskAttribute}="true" ${maskBounds} fill="#FFFFFF"/>`;
  const coloredOpen = /<svg\b[^>]*>/.exec(colored);
  const coloredBodyStart = coloredOpen.index + coloredOpen[0].length;
  const coloredClose = colored.lastIndexOf("</svg>");
  return `${colored.slice(0, coloredBodyStart)}\n<defs><mask id="${maskId}" style="mask-type:luminance" maskUnits="userSpaceOnUse" ${maskBounds}>${maskBackground}${maskBody}</mask></defs>\n<g mask="url(#${maskId})">${colored.slice(coloredBodyStart, coloredClose)}</g>\n${colored.slice(coloredClose)}`;
}
