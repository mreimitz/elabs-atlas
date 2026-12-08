/**
 * DG-490: what a cover shows of an asset, as pure data (React free, no request).
 *
 * - `coverKind`: which drawing a listing's kind gets (`AssetCover` picks by it).
 * - `documentCoverInfo`: the design and kind label a Markdown document's front matter names, read
 *   from the text the card already loaded for its excerpt.
 * - `documentCoverParts`: the miniature first page: the kind label and the title on the design's
 *   cover band, a few text lines below. Its colours are properties the web view reads (the
 *   design's own palette, `DocumentDesign.variables`) or theme utilities; never a literal.
 * - `storyFirstSlide`: the first slide of a story's main route, with its sketch for a story that
 *   cannot draw a picture.
 */
import type { CSSProperties } from "react";
import {
  documentDesignOf,
  documentKind,
  type DocumentDesignId,
} from "../../server/managed/document-kinds.mjs";
import {
  effectiveStops,
  storyFrontMatter,
  type Story,
  type StoryScene,
} from "../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { documentDesign } from "../managed/document-export/designs";
import type { DocumentKind } from "../managed/guards";
import { assetKind } from "../managed/asset-kinds";
import { sceneFace, type CardPreview } from "../story-studio/card-preview";
import { readStudio } from "../story-studio/studio-model";

export type CoverKind =
  "diagram" | "document" | "story" | "image" | "placeholder";

/** The drawing a kind's cover is: a drawing, a page, a first slide, a picture, or the glyph. */
export function coverKind(kind: DocumentKind): CoverKind {
  if (assetKind(kind).opensInDiagramEditor) return "diagram";
  if (kind === "doc") return "document";
  if (kind === "story") return "story";
  if (kind === "image") return "image";
  return "placeholder";
}

/** How many lines of the title a document cover keeps. */
export const COVER_TITLE_LINES = 3;
/** How many lines of text the page miniature keeps under the band. */
export const COVER_TEXT_LINES = 4;

export interface DocumentCoverInfo {
  design: DocumentDesignId;
  /** The label of the kind the front matter names ("Whitepaper"), or null when it names none. */
  kindLabel: string | null;
}

const PLAIN_INFO: DocumentCoverInfo = { design: "plain", kindLabel: null };

/** The design and kind a document's own text names; plain and no kind for anything else. */
export function documentCoverInfo(text: string): DocumentCoverInfo {
  try {
    const front = storyFrontMatter(text);
    const value = front ? (front.document.toJS() as unknown) : null;
    if (value === null || typeof value !== "object") return PLAIN_INFO;
    const record = value as Record<string, unknown>;
    return {
      design: documentDesignOf(record) as DocumentDesignId,
      kindLabel: documentKind(record.kind)?.label ?? null,
    };
  } catch {
    return PLAIN_INFO;
  }
}

export interface DocumentCoverParts {
  design: DocumentDesignId;
  /** The kind label on the band. */
  label: string;
  /** The title, real text; the page keeps `titleLines` lines of it. */
  title: string;
  titleLines: number;
  /** The text lines under the band (at most `COVER_TEXT_LINES`). */
  lines: string[];
  /**
   * The design's own palette as custom properties for the cover's root (`DocumentDesign.variables`,
   * the ones the web view reads); empty for the plain design.
   */
  palette: Readonly<Record<string, string>>;
  /** The band: the design's brand fill, or the neutral surface for a design with no palette. */
  band: { brand: boolean; style: CSSProperties };
  /** The ink of the lines under the band, from the design's palette when it has one. */
  bodyInk: string | null;
}

/** A trailing authoring marker, `{#s-abc}` or `{.class}` (as the web view's heading ids read it). */
const TRAILING_MARKER = /[ \t]*\{[#.][^{}]*\}$/;

/** The reader-facing text of one source line: no heading marks, no trailing `{#id}` marker. */
function coverLineText(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}[ \t]+/, "")
    .replace(TRAILING_MARKER, "")
    .trim();
}

/** Title, kind and design in, the cover's parts out. */
export function documentCoverParts({
  title,
  assetKindId = "doc",
  info = PLAIN_INFO,
  text = "",
}: {
  title: string;
  assetKindId?: DocumentKind;
  info?: DocumentCoverInfo;
  text?: string;
}): DocumentCoverParts {
  const design = documentDesign(info.design);
  const palette = design.variables;
  const brand = Object.hasOwn(palette, "--wp-navy");
  return {
    design: info.design,
    label: info.kindLabel ?? assetKind(assetKindId).label,
    title,
    titleLines: COVER_TITLE_LINES,
    lines: text
      .split("\n")
      .map(coverLineText)
      .filter(Boolean)
      // The band already shows the title: a first line that repeats it adds nothing.
      .filter(
        (line, index) =>
          index > 0 || line.toLowerCase() !== title.trim().toLowerCase(),
      )
      .slice(0, COVER_TEXT_LINES),
    palette,
    band: brand
      ? {
          brand: true,
          style: {
            backgroundColor: "var(--wp-navy)",
            color: "var(--chart-ink-on-dark)",
          },
        }
      : { brand: false, style: {} },
    bodyInk: Object.hasOwn(palette, "--wp-body") ? "var(--wp-body)" : null,
  };
}

export interface StoryFirstSlide {
  /** The scene's key on the story's default route (the thumbnail service's `scene`). */
  sceneId: string;
  /** What the scene's sketch draws when no picture comes. */
  preview: CardPreview;
}

const SECTION_DEPTH = 8;

/** The first scene a stop leads to: a scene itself, or an owned section's first scene. */
export function sceneOfStop(story: Story, stop: string): StoryScene | null {
  let id = stop;
  for (let depth = 0; depth < SECTION_DEPTH; depth += 1) {
    const scene = story.scenes.find((entry) => entry.id === id);
    if (scene) return scene;
    const section = story.sections.find(
      (entry) => entry.id === id && entry.kind === "owned",
    );
    const first = section?.scenes[0];
    if (!first) return null;
    id = first;
  }
  return null;
}

/**
 * The first slide of the story's main route, or null for a story without one (nothing readable,
 * no route, no slide on it). A section that opens the route is entered at its first scene.
 */
export function storyFirstSlide(text: string): StoryFirstSlide | null {
  return storySlide(text, null);
}

/**
 * A named slide of the story (the search preview's matched slide), drawn like the cover; null
 * when the story has no such slide scene. With no scene id it is the first slide of the route.
 */
export function storySlide(
  text: string,
  sceneId: string | null,
): StoryFirstSlide | null {
  try {
    const model = readStudio(text);
    const { story, route } = model;
    if (!story) return null;
    if (sceneId) {
      const scene = story.scenes.find((entry) => entry.id === sceneId);
      if (scene?.type !== "slide") return null;
      const slides = parsePresentation(text).slides;
      return {
        sceneId,
        preview: sceneFace(model, slides, scene, false).preview,
      };
    }
    if (!route?.id) return null;
    const stops = effectiveStops(story)[route.id] ?? [];
    const slides = parsePresentation(text).slides;
    for (const stop of stops) {
      const scene = sceneOfStop(story, stop);
      if (scene?.id && scene.type === "slide")
        return {
          sceneId: scene.id,
          preview: sceneFace(model, slides, scene, false).preview,
        };
    }
    return null;
  } catch {
    return null;
  }
}

export interface StorySceneFace extends StoryFirstSlide {
  /** The scene's own title, as its card in the studio names it. */
  title: string;
}

/**
 * DG-537: a scene of any type with its title and sketch, for a board's tile: the named scene, or
 * (with no scene id) the first scene of the main route. `"gone"` when the story reads and has no
 * such scene of its own; null when it does not read or leads nowhere.
 */
export function storyScene(
  text: string,
  sceneId: string | null,
): StorySceneFace | "gone" | null {
  try {
    const model = readStudio(text);
    const { story, route } = model;
    if (!story) return null;
    const first = () => {
      const stops = route?.id ? (effectiveStops(story)[route.id] ?? []) : [];
      for (const stop of stops) {
        const scene = sceneOfStop(story, stop);
        if (scene?.id) return scene;
      }
      return null;
    };
    const scene = sceneId
      ? story.scenes.find((entry) => entry.id === sceneId)
      : first();
    if (!scene?.id) return sceneId ? "gone" : null;
    const face = sceneFace(model, parsePresentation(text).slides, scene, false);
    return { sceneId: scene.id, title: face.title, preview: face.preview };
  } catch {
    return null;
  }
}
