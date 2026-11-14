/**
 * DG-178: a page design's picture layout as an administrator stores it. Pure: the hosted server
 * validates every layout write with it and the browser reads stored layouts through it, so both
 * accept exactly the same lists.
 *
 * A layout is the design's whole placement list (`DesignPlacement` in
 * `src/managed/document-export/designs/types.ts`): at most `DESIGN_LAYOUT_LIMIT` rules, each
 * `{ on, art, at, size, bleed, every?, alternate?, x?, y? }`:
 * - `on` `cover` or `chapter`; `art` `design/<slug>` naming a release piece;
 * - `at` a decoration anchor; `size` the width as a share of the page width (0.05 to 1);
 *   `bleed` a boolean;
 * - `every` a whole number 1 to 12 (chapter rules); `alternate` a boolean;
 * - `x` and `y` together or neither: the picture's centre as shares of the page width and
 *   height, -0.5 to 1.5 (a picture may run off the page). With them the picture sits there and
 *   `at` only names the side `alternate` mirrors from.
 * Any other key or value is refused with the reason.
 */
import { DECORATION_ANCHORS } from "./document-references.mjs";
import { DESIGN_SLUGS } from "./design-catalog.mjs";
import { DOCUMENT_DESIGN_IDS } from "./document-kinds.mjs";

export const DESIGN_LAYOUT_LIMIT = 24;
const KEYS = new Set([
  "on",
  "art",
  "at",
  "size",
  "bleed",
  "every",
  "alternate",
  "x",
  "y",
]);
const POSITION = { min: -0.5, max: 1.5 };

/** Why `value` is not a stored layout, or null. `slugs` defaults to the release's pieces. */
export function designLayoutProblem(value, slugs = DESIGN_SLUGS) {
  if (!Array.isArray(value)) return "A layout is a list of placements.";
  if (value.length > DESIGN_LAYOUT_LIMIT)
    return `A design holds at most ${DESIGN_LAYOUT_LIMIT} pictures.`;
  for (const [index, rule] of value.entries()) {
    const at = `Picture ${index + 1}`;
    if (!rule || typeof rule !== "object" || Array.isArray(rule))
      return `${at} is not a placement.`;
    const unknown = Object.keys(rule).find((key) => !KEYS.has(key));
    if (unknown) return `${at} has an unknown field "${unknown}".`;
    if (rule.on !== "cover" && rule.on !== "chapter")
      return `${at}: on must be cover or chapter.`;
    const slug =
      typeof rule.art === "string" && rule.art.startsWith("design/")
        ? rule.art.slice("design/".length)
        : null;
    if (!slug || !slugs.includes(slug))
      return `${at}: art must name a design piece (design/<slug>).`;
    if (!DECORATION_ANCHORS.includes(rule.at))
      return `${at}: at must be a placement anchor.`;
    if (
      typeof rule.size !== "number" ||
      !Number.isFinite(rule.size) ||
      rule.size < 0.05 ||
      rule.size > 1
    )
      return `${at}: size must be a number from 0.05 to 1.`;
    if (typeof rule.bleed !== "boolean")
      return `${at}: bleed must be true or false.`;
    if (
      rule.every !== undefined &&
      (!Number.isInteger(rule.every) || rule.every < 1 || rule.every > 12)
    )
      return `${at}: every must be a whole number from 1 to 12.`;
    if (rule.alternate !== undefined && typeof rule.alternate !== "boolean")
      return `${at}: alternate must be true or false.`;
    const hasX = rule.x !== undefined,
      hasY = rule.y !== undefined;
    if (hasX !== hasY) return `${at}: x and y come together.`;
    for (const name of ["x", "y"])
      if (
        rule[name] !== undefined &&
        (typeof rule[name] !== "number" ||
          !Number.isFinite(rule[name]) ||
          rule[name] < POSITION.min ||
          rule[name] > POSITION.max)
      )
        return `${at}: ${name} must be a number from ${POSITION.min} to ${POSITION.max}.`;
  }
  return null;
}

/** The layout as stored: each rule's known keys in a fixed order, numbers rounded to 0.0001. */
export function normalizeDesignLayout(value) {
  const round = (n) => Math.round(n * 10000) / 10000;
  return value.map((rule) => ({
    on: rule.on,
    art: rule.art,
    at: rule.at,
    size: round(rule.size),
    bleed: rule.bleed,
    ...(rule.every === undefined ? {} : { every: rule.every }),
    ...(rule.alternate === undefined ? {} : { alternate: rule.alternate }),
    ...(rule.x === undefined ? {} : { x: round(rule.x), y: round(rule.y) }),
  }));
}

/** Whether `id` names a document design. */
export const isDocumentDesign = (id) =>
  typeof id === "string" && DOCUMENT_DESIGN_IDS.includes(id);
