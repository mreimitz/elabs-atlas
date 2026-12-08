/**
 * DG-580: a new story's main route as the Create window draws it: the first scene, then every
 * stop in order, each with the scenes it leads aside to. React free.
 */
import {
  effectiveStops,
  type StoryScene,
} from "../../../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../../../server/managed/story-source.mjs";
import {
  sceneFace,
  type CardPreview,
} from "../../../story-studio/card-preview";
import { readStudio } from "../../../story-studio/studio-model";
import { sceneOfStop } from "../../asset-cover-model";

export interface StripScene {
  id: string;
  title: string;
  slide: boolean;
  preview: CardPreview;
}

export interface StripStop extends StripScene {
  /** Scenes off the main route this stop leads to. */
  detours: StripScene[];
}

/** The main route's stops, or null for a story that does not read or leads nowhere. */
export function storyStrip(text: string): StripStop[] | null {
  try {
    const model = readStudio(text);
    const { story, route } = model;
    if (!story || !route?.id) return null;
    const slides = parsePresentation(text).slides;
    const face = (scene: StoryScene): StripScene => {
      const { title, preview } = sceneFace(model, slides, scene, false);
      return { id: scene.id!, title, slide: scene.type === "slide", preview };
    };
    const main = (effectiveStops(story)[route.id] ?? [])
      .map((stop) => sceneOfStop(story, stop))
      .filter((scene): scene is StoryScene => Boolean(scene?.id));
    const onRoute = new Set(main.map((scene) => scene.id));
    const stops = main.map((scene) => ({
      ...face(scene),
      detours: story.connections
        .filter((link) => link.from === scene.id && link.to !== null)
        .map((link) => sceneOfStop(story, link.to!))
        .filter(
          (to): to is StoryScene => Boolean(to?.id) && !onRoute.has(to!.id),
        )
        .map(face),
    }));
    return stops.length > 0 ? stops : null;
  } catch {
    return null;
  }
}
