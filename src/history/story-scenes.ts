/**
 * DG-226 milestone 5 (history and compare): the scenes of one story revision that the thumbnail
 * service draws, and how two revisions' scenes pair up. React free, so tests call it directly.
 *
 * - `routeScenes(text)`: the revision's default route in order, read with the studio's own model
 *   (`readStudio`) and drawn faces (`sceneFace`, `sectionFace` in card-preview.ts). The keys are
 *   the ones the service plans (`planRenderPages`): a route stop that is an owned section is its
 *   member scenes, depth first, each key once; a shared section stays one key (its members' keys
 *   live in the other story, so the service answers for it or the tile falls back to its sketch).
 *   A top-level scene's runtime key is its bare id (src/story-player/manifest.ts).
 * - `pairScenes(before, after)`: one row per key, in the newer revision's route order, with each
 *   scene only the older one has placed after the scene it followed there. A row is `added`,
 *   `removed`, `changed` (its source differs: the scene's envelope entry, or a slide's own text)
 *   or unchanged (`null`).
 */
import type {
  StoryScene,
  StorySection,
} from "../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  sceneFace,
  sectionFace,
  type CardFace,
} from "../story-studio/card-preview";
import { readStudio } from "../story-studio/studio-model";

export interface RouteScene {
  /** The scene's runtime key on the default route: the thumbnail's `scene`. */
  key: string;
  /** Its place on the route, from 0. */
  index: number;
  /** The sketch card's face (the fallback picture and the tile's title). */
  face: CardFace;
  /** What decides "changed": the scene's own source. */
  fingerprint: string;
}

export type SceneChange = "added" | "removed" | "changed";

export interface ScenePair {
  key: string;
  before: RouteScene | null;
  after: RouteScene | null;
  change: SceneChange | null;
}

/** The text of each slide by id, from its header to the next slide's. */
function slideTexts(
  text: string,
  slides: ReturnType<typeof parsePresentation>["slides"],
): Map<string, string> {
  const out = new Map<string, string>();
  slides.forEach((slide, index) => {
    const id = slide.attributes.id;
    if (!id) return;
    const end = slides[index + 1]?.firstLineStart ?? text.length;
    out.set(id, text.slice(slide.firstLineStart, end).trimEnd());
  });
  return out;
}

/** The default route's scenes of a story's source; empty when the story cannot be read. */
export function routeScenes(text: string): RouteScene[] {
  const model = readStudio(text);
  const story = model.story;
  if (!story || !model.route) return [];
  const slides = parsePresentation(text).slides;
  const sources = slideTexts(text, slides);
  const scenes = new Map<string, StoryScene>();
  for (const scene of story.scenes) if (scene.id) scenes.set(scene.id, scene);
  const sections = new Map<string, StorySection>();
  for (const section of story.sections)
    if (section.id) sections.set(section.id, section);
  const out: RouteScene[] = [];
  const seen = new Set<string>();
  const push = (key: string, face: CardFace, fingerprint: string) =>
    out.push({ key, index: out.length, face, fingerprint });
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const section = sections.get(key);
    if (section && section.kind === "owned") {
      section.scenes.forEach(visit);
      return;
    }
    if (section) {
      push(
        key,
        sectionFace(model, section, section.scenes.length),
        JSON.stringify(section),
      );
      return;
    }
    const scene = scenes.get(key);
    if (!scene) return;
    push(
      key,
      sceneFace(model, slides, scene, false),
      JSON.stringify([scene, sources.get(key) ?? null]),
    );
  };
  model.route.stops.forEach(visit);
  return out;
}

/** The two revisions' route scenes paired by key, in the newer route's order. */
export function pairScenes(
  before: readonly RouteScene[],
  after: readonly RouteScene[],
): ScenePair[] {
  const older = new Map(before.map((scene) => [scene.key, scene]));
  const newer = new Map(after.map((scene) => [scene.key, scene]));
  const rows: ScenePair[] = after.map((scene) => {
    const was = older.get(scene.key) ?? null;
    return {
      key: scene.key,
      before: was,
      after: scene,
      change: !was
        ? "added"
        : was.fingerprint !== scene.fingerprint
          ? "changed"
          : null,
    };
  });
  // A removed scene goes after the row of the scene it followed in the older route.
  let anchor = -1;
  for (const scene of before) {
    if (newer.has(scene.key)) {
      anchor = rows.findIndex((row) => row.key === scene.key);
      continue;
    }
    anchor += 1;
    rows.splice(anchor, 0, {
      key: scene.key,
      before: scene,
      after: null,
      change: "removed",
    });
  }
  return rows;
}

/** The rows the compare's J and K step through (and the legend counts), in order. */
export function changedPairs(pairs: readonly ScenePair[]): ScenePair[] {
  return pairs.filter((pair) => pair.change !== null);
}
