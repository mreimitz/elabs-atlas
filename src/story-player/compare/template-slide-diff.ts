/**
 * DG-228 D4: which slides of a story changed between two template versions. Pure: no React, no
 * network, no DOM. The caller draws each slide under each version (`slideMarkup`) and hands in
 * what decides how it looks:
 *
 * - `markup`, the renderer's markup of the slide under that version;
 * - `layout`, a fingerprint of the layout the slide uses in that version's manifest
 *   (`layoutFingerprint`), since a layout's geometry lives in the stylesheet, not the markup;
 * - `shared`, a fingerprint of everything in the manifest that draws every slide
 *   (`sharedFingerprint`: tokens, surfaces, fonts and the like), so a token change marks every
 *   slide changed.
 *
 * A slide is matched across versions by its key (its stable id, else its place). A slide that
 * draws under only one version (the other version refused it) is `added` or `removed`. The rows
 * keep the order of the newer version, a removed slide in its older place.
 */

export type SlideChange = "changed" | "unchanged" | "added" | "removed";

export interface VersionSlide {
  /** The slide's stable id in the story source, else `#<index>`. Never shown. */
  key: string;
  /** The slide's place among the story's slides (1 and up), or null when it is not numbered. */
  number: number | null;
  /** The slide's plain title, or null. */
  title: string | null;
  markup: string;
  layout: string;
}

export interface VersionRender {
  /** The template version, as "1.1.0". */
  version: string;
  shared: string;
  slides: readonly VersionSlide[];
}

export interface SlideDiffRow {
  key: string;
  number: number | null;
  title: string | null;
  change: SlideChange;
  before: VersionSlide | null;
  after: VersionSlide | null;
}

export function templateSlideDiff(
  before: VersionRender,
  after: VersionRender,
): SlideDiffRow[] {
  const older = new Map(before.slides.map((slide) => [slide.key, slide]));
  const newer = new Set(after.slides.map((slide) => slide.key));
  const sharedChanged = before.shared !== after.shared;
  const rows: SlideDiffRow[] = [];
  const removedBefore = (index: number) => {
    // Older slides missing from the newer version, up to the older slide at `index`.
    while (pending < before.slides.length && pending <= index) {
      const slide = before.slides[pending++]!;
      if (!newer.has(slide.key))
        rows.push({
          key: slide.key,
          number: slide.number,
          title: slide.title,
          change: "removed",
          before: slide,
          after: null,
        });
    }
  };
  let pending = 0;
  for (const slide of after.slides) {
    const old = older.get(slide.key) ?? null;
    if (old) removedBefore(before.slides.indexOf(old));
    rows.push({
      key: slide.key,
      number: slide.number,
      title: slide.title ?? old?.title ?? null,
      change: !old
        ? "added"
        : sharedChanged ||
            old.markup !== slide.markup ||
            old.layout !== slide.layout
          ? "changed"
          : "unchanged",
      before: old,
      after: slide,
    });
  }
  removedBefore(before.slides.length);
  return rows;
}

/** How many rows changed in any way (changed, added or removed). */
export function changedCount(rows: readonly SlideDiffRow[]): number {
  return rows.filter((row) => row.change !== "unchanged").length;
}

/** JSON with object keys sorted, so two equal manifests give the same text. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/**
 * The manifest keys that do not change how a slide looks: its name, version and description,
 * its layouts (each slide takes its own, `layoutFingerprint`), and the authoring kinds.
 */
const NOT_SHARED = new Set([
  "template",
  "version",
  "description",
  "layouts",
  "kinds",
]);

/** Everything in a template manifest that draws every slide. */
export function sharedFingerprint(manifest: object): string {
  return stableJson(
    Object.fromEntries(
      Object.entries(manifest).filter(([key]) => !NOT_SHARED.has(key)),
    ),
  );
}

/** The definition of the layout `name` in a template manifest ("" when it has none). */
export function layoutFingerprint(manifest: object, name: unknown): string {
  const layouts = (manifest as { layouts?: Record<string, unknown> }).layouts;
  if (typeof name !== "string" || !layouts || !Object.hasOwn(layouts, name))
    return "";
  return stableJson(layouts[name]);
}

/**
 * The slides of a story source by id, as people name them: their place (1 and up) and plain
 * title. `slides` is `parsePresentation(text).slides`, passed in so this module stays free of
 * the parser.
 */
export function slideNames(
  slides: readonly {
    attributes: { id: string | null };
    header?: { id: string | null } | null;
    title: { text: string } | null;
  }[],
): Map<string, { number: number; title: string | null }> {
  const names = new Map<string, { number: number; title: string | null }>();
  slides.forEach((slide, index) => {
    const id = slide.header?.id ?? slide.attributes.id;
    if (!id) return;
    const title = slide.title?.text.replace(/[=*_`]/g, "").trim() || null;
    names.set(id, { number: index + 1, title });
  });
  return names;
}
