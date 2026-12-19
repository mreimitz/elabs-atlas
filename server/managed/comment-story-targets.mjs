import { parsePresentation, walkSlide } from "./story-source.mjs";
import { STORY_ID, compileStory } from "./story-envelope.mjs";

/**
 * DG-229: what a comment on a story may point at, read from one revision's text: the parsed
 * slides (story-source.mjs) and the envelope (story-envelope.mjs `compileStory`, without
 * resolving shared sections). Pure: no I/O. comment-anchors.mjs `readSource` gives a story
 * source this as its `story`; the story anchors (comment-anchors-story.mjs), `element` and
 * `rect` with a `slide` read it.
 *
 *   { slides, scenes, connections, elements, linked }
 *
 * - `slides`: the ids of the story's slide scenes (each slide's `{#s-…}`).
 * - `scenes`: the ids of every scene of whatever type (slides included).
 * - `connections`: the ids of the envelope's connections.
 * - `elements`: the ids written on a slide (box, embed, heading and primitive ids, the title
 *   and subtitle headings' too), never a slide's own id.
 * - `linked`: each linked section of the story (a section instance), by its instance id, as
 *   `{ source, sectionId }`, the two halves of its `link` (`<source>#<section id>`).
 *
 * Null when the text does not parse or its envelope cannot be read: the targets are then
 * unknown, so nothing is found in it and the re-anchor hook changes nothing.
 *
 * An anchor names a target by its id, or by its runtime address (docs/story-envelope.md §3):
 * the instance path plus the id, `in-first/s-why`, at most three instances deep. `storyPath`
 * reads either; an address whose first part is a linked section of this story points into that
 * section, whose parts belong to its source story (DG-294).
 */
export const STORY_PATH_DEPTH = 4;

/** The parts of a story id or runtime address, or null when it is neither. */
export function storyPath(value) {
  if (typeof value !== "string" || value.length > 300) return null;
  const parts = value.split("/");
  if (parts.length > STORY_PATH_DEPTH || !parts.every((p) => STORY_ID.test(p)))
    return null;
  return parts;
}

export function storyTargetsOf(text) {
  let parsed;
  let story;
  try {
    parsed = parsePresentation(text);
    story = compileStory(text, parsed.slides).story;
  } catch {
    return null;
  }
  if (!story) return null;
  const slides = new Set();
  const scenes = new Set();
  for (const scene of story.scenes) {
    if (typeof scene.id !== "string") continue;
    scenes.add(scene.id);
    if (scene.type === "slide") slides.add(scene.id);
  }
  const connections = new Set(
    story.connections.map((c) => c.id).filter((id) => typeof id === "string"),
  );
  const elements = new Set();
  for (const slide of parsed.slides) {
    for (const heading of [slide.title, slide.subtitle])
      if (heading?.id) elements.add(heading.id);
    for (const node of walkSlide(slide))
      if ((node.type === "directive" || node.type === "heading") && node.id)
        elements.add(node.id);
  }
  const linked = new Map();
  for (const section of story.sections)
    if (
      section.kind === "linked" &&
      typeof section.id === "string" &&
      typeof section.link === "string"
    ) {
      const at = section.link.indexOf("#");
      linked.set(section.id, {
        source: at < 0 ? section.link : section.link.slice(0, at),
        sectionId: at < 0 ? null : section.link.slice(at + 1),
      });
    }
  return { slides, scenes, connections, elements, linked };
}
