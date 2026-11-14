/**
 * DG-357: the SVG text a slide icon is drawn from, for the studio, the presenter and the
 * template preview alike. A catalog icon is read from its file (`iconFileUrl`). A base line icon
 * (`lucide/<name>`, the freely licensed set every pack ships) has no file: its text is built
 * from the glyph data already in the bundle (`LUCIDE_ICONS`), stroked with the base stroke the
 * story design declares for that set, so `inlineIcon` (server/managed/story-icons.mjs) maps it
 * to `--pr-icon-base` like any catalog icon. A design that does not declare the set draws no
 * base line icon (the icon stays marked missing), as with any undeclared set.
 */
import type { LucideIcon } from "lucide-react";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { BASE_LINE_ICON_SET } from "../../server/catalog-hierarchy.mjs";
import { LUCIDE_ICONS } from "../icons/lucide-map";
import { iconFileUrl } from "./template-preview-model";

type IconNode = ReadonlyArray<
  readonly [string, Readonly<Record<string, string | number>>]
>;

/** Reads one icon file's text; null when it cannot be read. */
export type IconFileRead = (url: string) => Promise<string | null>;

const escapeAttribute = (value: string | number) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");

const kebab = (name: string) =>
  name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/**
 * A Lucide glyph's shapes. Each `lucide-react` icon is `createLucideIcon(name, iconNode)`, a
 * forward-ref component whose render hands `iconNode` to the shared `Icon`; calling that render
 * with no props reads the node without React rendering anything.
 */
function iconNodeOf(icon: LucideIcon): IconNode | null {
  const render = (
    icon as unknown as { render?: (p: object, r: null) => unknown }
  ).render;
  const element = render?.({}, null) as
    { props?: { iconNode?: IconNode } } | undefined;
  return Array.isArray(element?.props?.iconNode)
    ? element.props.iconNode
    : null;
}

/** The set's declared base stroke in the design, or null when the design does not declare it. */
function baseStrokeOf(
  manifest: TemplateManifest | null | undefined,
  set: string,
): string | null {
  const sets = (
    manifest as
      { icons?: { sets?: Record<string, unknown> } } | null | undefined
  )?.icons?.sets;
  const strokes = (sets?.[set] as { strokes?: { base?: unknown } } | undefined)
    ?.strokes;
  return typeof strokes?.base === "string" ? strokes.base : null;
}

/**
 * The SVG text of a base line icon `lucide/<name>` stroked with the design's base stroke for
 * that set; null for any other reference, an unknown name, a design that does not declare the
 * set, or a name the catalog ships as a file (the file wins, as it always did).
 */
export function baseLineIconText(
  ref: string,
  manifest: TemplateManifest | null | undefined,
): string | null {
  const [set, name, ...rest] = ref.split("/");
  if (set !== BASE_LINE_ICON_SET || !name || rest.length) return null;
  if (iconFileUrl(ref)) return null;
  const icon = (LUCIDE_ICONS as Record<string, LucideIcon | undefined>)[name];
  const node = icon ? iconNodeOf(icon) : null;
  const stroke = baseStrokeOf(manifest, set);
  if (!node || !stroke) return null;
  const shapes = node
    .map(([tag, attributes]) => {
      const written = Object.entries(attributes)
        .filter(([key]) => key !== "key")
        .map(([key, value]) => `${kebab(key)}="${escapeAttribute(value)}"`)
        .join(" ");
      return `<${tag}${written ? ` ${written}` : ""}/>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${escapeAttribute(stroke)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
}

const readWithFetch: IconFileRead = (url) =>
  fetch(url).then(
    (response) => (response.ok ? response.text() : null),
    () => null,
  );

/**
 * The SVG text a slide icon `ref` is drawn from under `manifest`: a base line icon's built text,
 * else the catalog file's text through `read`, else null (the icon is drawn as missing).
 */
export async function storyIconText(
  ref: string,
  manifest: TemplateManifest | null | undefined,
  read: IconFileRead = readWithFetch,
): Promise<string | null> {
  const line = baseLineIconText(ref, manifest);
  if (line) return line;
  const url = iconFileUrl(ref);
  return url ? read(url) : null;
}
