/**
 * DG-229 (slice 3): which comment threads belong to a scene tile in a story's history and
 * compare. React free, so the tests call it directly.
 *
 * A tile is one route scene, keyed as the thumbnail service keys it (`routeScenes`): a slide's
 * key is the slide's id, any other scene's its scene id. A thread belongs to a tile by its anchor:
 * `scene` by its scene id, `slide` by its slide id, `rect` with a `slide` by that slide, and
 * `element` by the slide that writes the element in the revision's own text (`elementSlides`; an
 * element the text does not hold stays unmatched rather than guessed at). Connections hang on the
 * map, not on a tile.
 */
import {
  parsePresentation,
  walkSlide,
} from "../../server/managed/story-source.mjs";
import type { CommentAnchor, CommentThreadSummary } from "../comments/model";

/** The slide that writes each element id of a story's source; empty when it does not read. */
export function elementSlides(text: string): Map<string, string> {
  const out = new Map<string, string>();
  try {
    for (const slide of parsePresentation(text).slides) {
      const slideId = slide.attributes.id;
      if (!slideId) continue;
      for (const heading of [slide.title, slide.subtitle])
        if (heading?.id) out.set(heading.id, slideId);
      for (const node of walkSlide(slide))
        if ((node.type === "directive" || node.type === "heading") && node.id)
          out.set(node.id, slideId);
    }
  } catch {
    // An unreadable source has no elements to place.
  }
  return out;
}

/** The tile key a thread's anchor points at, or null when it points at no tile. */
export function tileKeyOf(
  anchor: CommentAnchor,
  slideOfElement: ReadonlyMap<string, string>,
): string | null {
  switch (anchor.kind) {
    case "scene":
      return anchor.sceneId;
    case "slide":
      return anchor.slideId;
    case "rect":
      return anchor.slide ?? null;
    case "element":
      return slideOfElement.get(anchor.elementId) ?? null;
    default:
      return null;
  }
}

/** The threads on each tile key, in the order given. */
export function threadsByTile(
  threads: readonly CommentThreadSummary[],
  slideOfElement: ReadonlyMap<string, string>,
): Map<string, CommentThreadSummary[]> {
  const out = new Map<string, CommentThreadSummary[]>();
  for (const thread of threads) {
    const key = tileKeyOf(thread.anchor, slideOfElement);
    if (key === null) continue;
    const list = out.get(key);
    if (list) list.push(thread);
    else out.set(key, [thread]);
  }
  return out;
}

/** "1 comment", "2 comments": the count's accessible name (a thread is one conversation). */
export function commentsName(count: number): string {
  return `${count} ${count === 1 ? "comment" : "comments"}`;
}
