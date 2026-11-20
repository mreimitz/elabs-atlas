/**
 * DG-226: the pages of a story's print page (`#story/<uuid>&print-pdf`), the handout of one
 * route. Pure: no DOM, no React.
 *
 * - Route: the one named by `route` (the print page's `&route=<id>`, owner decision 2026-11-20:
 *   any route may be exported), else the route marked `default`. A named route the manifest does
 *   not list, or a manifest without a default route, has nothing to print (`PrintPlanError`).
 * - Order: the route's stops, a readable linked-section instance expanded into its main
 *   continuation (depth first), each key once. This is the render job's own page plan
 *   (`planRenderPages`, server/managed/render-jobs.mjs, DG-226 base) so the browser fallback and
 *   the render service print the same pages (acceptance 4).
 * - Hidden scenes are excluded because they are off the default route: the envelope builds the
 *   default route from the visible slides only (server/managed/story-envelope.mjs).
 * - Kinds: `slide` (drawn at its last beat, every fragment shown: `finalBeat`), `static-fallback`
 *   (every native scene: its adapter's `staticFallback()`, DG-290) and `placeholder` (a scene or
 *   section the reader may not read, or a readable scene the manifest does not let the stage show,
 *   `showableScene`). A placeholder page carries no title: nothing of the unreadable source.
 * - Headings for the PDF's bookmarks: `sections` are the titles of the readable linked-section
 *   instances that start on the page (outermost first); `title` is the scene's title, null on a
 *   placeholder page; `depth` is how many readable shared sections the page sits in. Sections the
 *   story owns are flattened by the manifest (DG-288 ruling 9) and carry no title there, so only
 *   shared sections head a page. `headingLevels` turns these into heading levels, so the PDF's
 *   outline is the tree of sections and scenes.
 * - `scenes` (the print page's `&scene=<key>`, the render service's thumbnail of a scene off the
 *   default route): those keys' pages only, in that order, kinds as above; no route is needed.
 *   The render job's `request.scenes` plan, the same pages. A key the manifest does not list is
 *   a `missing` placeholder.
 * - `lostSlide`: a slide whose read is refused after the manifest was read becomes the restricted
 *   placeholder, with nothing of the refused source story (acceptance 3).
 */
import { showableScene, type AdapterScene } from "../adapter";
import {
  isPlaceholder,
  type ManifestScene,
  type ManifestSection,
  type PlaceholderEntry,
  type ReadableSection,
  type SceneKey,
  type StoryManifest,
} from "../manifest";

export type PrintPageKind = "slide" | "static-fallback" | "placeholder";

interface PrintPageBase {
  /** The page's position, 0-based (`data-render-page`). */
  readonly index: number;
  /** The scene or section key (`data-scene`). */
  readonly key: SceneKey;
  /** Titles of the shared sections starting on this page, outermost first. */
  readonly sections: readonly string[];
  /** Each of `sections`' source story (its `documentId`), in the same order. */
  readonly sectionSources: readonly string[];
  /** How many readable shared sections the page sits in (0: outside every section). */
  readonly depth: number;
}

export interface SlidePrintPage extends PrintPageBase {
  readonly kind: "slide";
  readonly scene: AdapterScene;
  /** The scene's title (`h2`). */
  readonly title: string;
  /** The beat drawn: the last one, so every fragment shows. */
  readonly beat: number;
}

export interface FallbackPrintPage extends PrintPageBase {
  readonly kind: "static-fallback";
  readonly scene: AdapterScene;
  readonly title: string;
}

export interface PlaceholderPrintPage extends PrintPageBase {
  readonly kind: "placeholder";
  /** The three-key placeholder: the consuming author's fallback only. */
  readonly placeholder: PlaceholderEntry;
  readonly title: null;
}

export type PrintPage =
  SlidePrintPage | FallbackPrintPage | PlaceholderPrintPage;

export class PrintPlanError extends Error {
  constructor(
    readonly code: "no-default-route" | "unknown-route",
    message: string,
  ) {
    super(message);
    this.name = "PrintPlanError";
  }
}

export const PRINT_PLAN_MESSAGES = {
  "no-default-route": "This story has no default route to print.",
  "unknown-route": "This story has no such route to print.",
} as const;

/** The deepest heading level HTML has; deeper sections and scenes stay at this level. */
export const MAX_HEADING_LEVEL = 6;

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface PageHeadings {
  /** The sections starting on the page, outermost first, with their levels. */
  readonly sections: readonly { title: string; level: HeadingLevel }[];
  /** The scene title's level: one below its innermost section, 1 outside every section. */
  readonly title: HeadingLevel;
}

const level = (n: number) =>
  Math.min(Math.max(1, n), MAX_HEADING_LEVEL) as HeadingLevel;

/**
 * The heading levels of a page, so Chromium's PDF outline (built from the headings, by level)
 * is the tree of sections and scenes: a section at depth d (0 outermost) is `h(d+1)`, a scene
 * title one level below its innermost section. Levels stop at `h6`: a section or scene deeper
 * than that (more than five nested sections, beyond the manifest's three-instance limit) is an
 * `h6`, a sibling of the `h6` above it rather than its child in the outline.
 */
export function headingLevels(page: PrintPage): PageHeadings {
  const first = page.depth - page.sections.length;
  return {
    sections: page.sections.map((title, i) => ({
      title,
      level: level(first + i + 1),
    })),
    title: level(page.depth + 1),
  };
}

/** The last beat of a scene with `beats` positions (one position when absent). */
export function finalBeat(beats: number | undefined): number {
  return Number.isSafeInteger(beats) && (beats as number) > 1
    ? (beats as number) - 1
    : 0;
}

const isReadableSection = (
  entry: ManifestSection | undefined,
): entry is ReadableSection => !!entry && !isPlaceholder(entry);

/** The instance keys a key sits in, outermost first: `a/b/s-x` → `a`, `a/b`. */
function instancesOf(key: SceneKey): SceneKey[] {
  const out: SceneKey[] = [];
  let at = key.indexOf("/");
  while (at > 0) {
    out.push(key.slice(0, at));
    at = key.indexOf("/", at + 1);
  }
  return out;
}

/**
 * The print page's plan for `manifest`: the route `route` names (its default route without one),
 * in order, or with `scenes` those scenes' pages only.
 */
export function planPrintPages(
  manifest: StoryManifest,
  {
    scenes: only,
    route: routeId,
  }: { scenes?: readonly SceneKey[]; route?: string } = {},
): PrintPage[] {
  const scenes = new Map<SceneKey, ManifestScene>(
    manifest.scenes.map((s) => [s.id, s]),
  );
  const sections = new Map<SceneKey, ManifestSection>(
    manifest.sections.map((s) => [s.id, s]),
  );
  const keys: SceneKey[] = [];
  if (only) {
    for (const key of only) if (!keys.includes(key)) keys.push(key);
  } else {
    const route =
      routeId === undefined
        ? manifest.routes.find((r) => r.default === true)
        : manifest.routes.find((r) => r.id === routeId);
    if (!route) {
      const code = routeId === undefined ? "no-default-route" : "unknown-route";
      throw new PrintPlanError(code, PRINT_PLAN_MESSAGES[code]);
    }
    const seen = new Set<SceneKey>();
    const visit = (key: SceneKey) => {
      if (seen.has(key)) return;
      seen.add(key);
      const section = sections.get(key);
      if (isReadableSection(section)) section.scenes.forEach(visit);
      else keys.push(key);
    };
    route.stops.forEach(visit);
  }

  const pages: PrintPage[] = [];
  let previous: readonly SceneKey[] = [];
  keys.forEach((key, index) => {
    // A section starts where the page sits in an instance the previous page did not.
    const inside = instancesOf(key);
    const started = inside
      .filter((instance) => !previous.includes(instance))
      .map((instance) => sections.get(instance))
      .filter(isReadableSection);
    const starts = started.map((section) => section.title);
    const sources = started.map((section) => section.documentId);
    const depth = inside.filter((instance) =>
      isReadableSection(sections.get(instance)),
    ).length;
    previous = inside;

    // A key asked for by `scenes` is a scene's; a section's key there is not a page.
    const entry = only
      ? scenes.get(key)
      : (scenes.get(key) ?? sections.get(key));
    const placeholder = (fallback: string, status = "restricted") =>
      ({
        index,
        key,
        sections: starts,
        sectionSources: sources,
        depth,
        kind: "placeholder",
        placeholder: {
          id: key,
          status: status as PlaceholderEntry["status"],
          fallback,
        },
        title: null,
      }) satisfies PlaceholderPrintPage;

    if (!entry) {
      pages.push(placeholder("", "missing"));
      return;
    }
    if (isPlaceholder(entry)) {
      pages.push(placeholder(entry.fallback, entry.status));
      return;
    }
    // A malformed scene (an entry without a type): nothing of it can be printed but a gap.
    if (!("type" in entry)) {
      pages.push(placeholder("", "missing"));
      return;
    }
    const scene = showableScene(entry);
    if (!scene) {
      pages.push(placeholder(entry.fallback ?? ""));
      return;
    }
    pages.push(
      scene.type === "slide"
        ? {
            index,
            key,
            sections: starts,
            sectionSources: sources,
            depth,
            kind: "slide",
            scene,
            title: scene.title,
            beat: finalBeat(scene.beats),
          }
        : {
            index,
            key,
            sections: starts,
            sectionSources: sources,
            depth,
            kind: "static-fallback",
            scene,
            title: scene.title,
          },
    );
  });
  return pages;
}

/**
 * The restricted placeholder for a slide of `story`'s print whose read was refused (403 or 404)
 * after the manifest was read. Untitled, and nothing of the refused source story (the slide's
 * `documentId`): its `fallback` is kept only when the root story's own author wrote it (a
 * linked story's fallback is that story's text, which the manifest gives as "" for an unreadable
 * section), and the titles of the sections starting on the page that come from that story are
 * dropped, `depth` lowered by as many so the remaining titles keep their levels.
 */
export function lostSlide(
  page: SlidePrintPage,
  story: string,
): PlaceholderPrintPage {
  const refused = page.scene.documentId;
  const keep = page.sectionSources.map((source) => source !== refused);
  const dropped = keep.filter((kept) => !kept).length;
  return {
    index: page.index,
    key: page.key,
    sections: page.sections.filter((_, i) => keep[i]),
    sectionSources: page.sectionSources.filter((_, i) => keep[i]),
    depth: page.depth - dropped,
    kind: "placeholder",
    placeholder: {
      id: page.key,
      status: "restricted",
      fallback: refused === story ? (page.scene.fallback ?? "") : "",
    },
    title: null,
  };
}
