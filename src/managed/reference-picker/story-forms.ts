/**
 * DG-224 (amendment 2026-10-31, S23): what the reference picker offers of a chosen story. A story
 * is embedded as one of its scenes (`::scene{ref scene}`) or as the scenes of one of its sections
 * (`::section{ref section?}`; without `section` the scenes on its default route). The scene and
 * section ids come from the story's own source, compiled as the server compiles it
 * (`parsePresentation` and `compileStory`, both pure), so the picker lists exactly the ids the
 * document resolver will look up. "As a scene" (turning a diagram into a scene) is not a form.
 *
 * The preview draws the chosen part as a document draws it (`StoryPart`): the scenes as tiles of
 * their type and title. It is the author's view of their own story; what a reader sees of each
 * scene is decided by the server when the document is read.
 */
import { compileStory } from "../../../server/managed/story-envelope.mjs";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import type { StoryPartScene, StorySceneType } from "../document-embeds";

export interface StoryOutlineScene {
  id: string;
  type: StorySceneType;
  title: string;
}

export interface StoryOutlineSection {
  id: string;
  title: string;
  /** The scenes the section shows, in order (owned sections nested inside it flattened). */
  scenes: string[];
}

export interface StoryOutline {
  scenes: StoryOutlineScene[];
  sections: StoryOutlineSection[];
  /** The scenes on the default route; empty when the story declares none. */
  route: string[];
}

const EMPTY: StoryOutline = { scenes: [], sections: [], route: [] };
const MAX_STORY_CHARS = 1_000_000;

/** The scenes and sections a story's source declares; empty when it cannot be read. */
export function storyOutline(text: string | undefined): StoryOutline {
  if (typeof text !== "string" || text.length > MAX_STORY_CHARS) return EMPTY;
  try {
    const { story } = compileStory(text, parsePresentation(text).slides);
    if (!story) return EMPTY;
    const scenes: StoryOutlineScene[] = [];
    for (const scene of story.scenes)
      if (scene.id)
        scenes.push({
          id: scene.id,
          type: scene.type,
          title: scene.title?.trim() ?? "",
        });
    const byId = new Map(
      story.sections.flatMap((s) => (s.id ? [[s.id, s] as const] : [])),
    );
    const flatten = (id: string): string[] => {
      const out: string[] = [];
      const seen = new Set([id]);
      const walk = (members: readonly string[]) => {
        for (const member of members) {
          const inner = byId.get(member);
          if (inner?.kind === "owned") {
            if (seen.has(member)) continue;
            seen.add(member);
            walk(inner.scenes);
          } else out.push(member);
        }
      };
      const section = byId.get(id);
      if (section?.kind === "owned") walk(section.scenes);
      return out;
    };
    const sections = [...byId.values()].map((section) => ({
      id: section.id!,
      title: section.title?.trim() ?? "",
      scenes: flatten(section.id!),
    }));
    const route =
      story.routes.find((r) => r.id === story.defaultRoute) ??
      story.routes.find((r) => r.default);
    // A source with no envelope gets an implicit route; its stops can be unnamed slides.
    const stops = (route?.stops ?? []).filter(
      (stop): stop is string => typeof stop === "string" && stop !== "",
    );
    return { scenes, sections, route: stops };
  } catch {
    return EMPTY;
  }
}

/**
 * The scenes a story part shows in the picker's preview, as tiles: one scene, a section's, or
 * the default route's. An id the story's own scenes do not hold (a shared section) is left out.
 */
export function previewScenes(
  outline: StoryOutline,
  form:
    { form: "scene"; scene: string } | { form: "section"; section?: string },
  part: { documentId: string; revisionId: string },
): StoryPartScene[] {
  const ids =
    form.form === "scene"
      ? form.scene
        ? [form.scene]
        : []
      : form.section
        ? (outline.sections.find((s) => s.id === form.section)?.scenes ?? [])
        : outline.route;
  const byId = new Map(outline.scenes.map((s) => [s.id, s]));
  return ids.flatMap((id) => {
    const scene = byId.get(id);
    return scene
      ? [
          {
            id,
            status: "ok" as const,
            type: scene.type,
            title: scene.title,
            documentId: part.documentId,
            revisionId: part.revisionId,
            revisionKind: "draft" as const,
          },
        ]
      : [];
  });
}
