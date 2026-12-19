/**
 * DG-229: what a comment on a story hangs on, worked out from what a person points at, and where
 * its pin stands. React-free, for the tests.
 *
 * On a slide: the slide itself, an element written on it (`element`) or an area of its canvas
 * (`rect` with `slide`, fractions of the canvas, as the server stores them). On the story's map: a
 * scene card (`scene`) or a connection (`connection`). The server checks every id against the
 * story's own revision (`server/managed/comment-anchors-story.mjs`); a part of a section the story
 * links from another story is refused there with `comment-on-source`, never guessed at here.
 */
import {
  parsePresentation,
  walkSlide,
} from "../../server/managed/story-source.mjs";
import type { CommentAnchor, StoryAnchor } from "./model";

/** A story id (docs/story-envelope.md §3), the same test the server applies to each part. */
const STORY_ID = /^[a-z][a-z0-9-]{0,63}$/;

/** Whether `value` is a story id or a runtime address of at most four parts. */
export function isStoryId(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 300) return false;
  const parts = value.split("/");
  return parts.length <= 4 && parts.every((part) => STORY_ID.test(part));
}

/** A point or a box in fractions 0..1 of a slide's canvas. */
export interface Fraction {
  x: number;
  y: number;
}
export interface FractionBox extends Fraction {
  w: number;
  h: number;
}

/** How long, as a fraction of the canvas, an area's shorter side is at least. */
export const MIN_AREA_SIDE = 0.01;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const round = (value: number) => Math.round(value * 10000) / 10000;

/**
 * The area between two points of a slide's canvas (fractions, either order, clamped to the
 * canvas), or null when it is too small to be one, a click rather than a drag.
 */
export function slideArea(
  slideId: string,
  from: Fraction,
  to: Fraction,
): Extract<CommentAnchor, { kind: "rect" }> | null {
  const left = round(clamp(Math.min(from.x, to.x)));
  const top = round(clamp(Math.min(from.y, to.y)));
  const w = round(clamp(Math.max(from.x, to.x)) - left);
  const h = round(clamp(Math.max(from.y, to.y)) - top);
  if (!isStoryId(slideId) || Math.min(w, h) < MIN_AREA_SIDE) return null;
  return { kind: "rect", slide: slideId, x: left, y: top, w, h };
}

/** What a press on a slide is on: the innermost element with a known id under it, else the slide. */
export function slidePick(
  slideId: string,
  elementIds: readonly (string | null | undefined)[],
  known: ReadonlySet<string> | null,
): CommentAnchor | null {
  for (const id of elementIds)
    if (id && isStoryId(id) && id !== slideId && (known?.has(id) ?? true))
      return { kind: "element", elementId: id };
  return isStoryId(slideId) ? { kind: "slide", slideId } : null;
}

/**
 * Where on the slide `slideId` a thread's pin stands, in canvas fractions: a slide's at its top
 * right corner, an element's at its box's top right corner, an area's at its own; null when the
 * thread is not on this slide (another slide's, a scene's, an element not drawn here).
 */
export function slidePinAt(
  anchor: CommentAnchor,
  slideId: string,
  boxOf: (elementId: string) => FractionBox | null,
): Fraction | null {
  if (anchor.kind === "slide")
    return anchor.slideId === slideId ? { x: 1, y: 0 } : null;
  if (anchor.kind === "rect")
    return anchor.slide === slideId
      ? { x: anchor.x + anchor.w, y: anchor.y }
      : null;
  if (anchor.kind === "element") {
    const box = boxOf(anchor.elementId);
    return box ? { x: box.x + box.w, y: box.y } : null;
  }
  return null;
}

/** A card of the story's map, as much of it as a comment needs. */
export interface MapCardLike {
  id: string;
  kind: "scene" | "section";
  section?: { id: string | null; kind: string; link?: string | null };
}

/**
 * What a comment on a map card hangs on: a scene card its scene. A section a story links from
 * another story stands for that story's section: the address into it, which the server refuses
 * with the source story's reference. A section the story owns has no anchor of its own (its
 * scenes do): null.
 */
export function sceneAnchorOf(card: MapCardLike): StoryAnchor | null {
  if (card.kind === "scene")
    return isStoryId(card.id) ? { kind: "scene", sceneId: card.id } : null;
  const section = card.section;
  if (section?.kind !== "linked" || typeof section.link !== "string")
    return null;
  const at = section.link.indexOf("#");
  const inner = at < 0 ? "" : section.link.slice(at + 1);
  const sceneId = `${section.id ?? ""}/${inner}`;
  return isStoryId(sceneId) ? { kind: "scene", sceneId } : null;
}

/** What a comment on a map edge hangs on: its connection, when it is one with an id. */
export function connectionAnchorOf(edge: {
  connection: { id?: string | null } | null;
}): StoryAnchor | null {
  const id = edge.connection?.id;
  return isStoryId(id) ? { kind: "connection", connectionId: id } : null;
}

/** The kinds a story's slide shows a pin for. */
export const isSlideAnchor = (anchor: CommentAnchor): boolean =>
  anchor.kind === "slide" ||
  anchor.kind === "element" ||
  (anchor.kind === "rect" && anchor.slide !== undefined);

/**
 * The source story a `comment-on-source` refusal names (`… Comment on the source story,
 * ws/<id>#<section>.`), for a link to it; null when the sentence names none.
 */
export function sourceStoryOf(
  message: string | null | undefined,
): { documentId: string; sectionId: string | null } | null {
  const found =
    /\bws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#([a-z][a-z0-9-]{0,63}))?/i.exec(
      message ?? "",
    );
  if (!found) return null;
  return { documentId: found[1]!.toLowerCase(), sectionId: found[2] ?? null };
}

/**
 * The ids a story writes on its slides, an element comment's possible targets: its boxes', embeds',
 * headings' and primitives' ids, a slide's title and subtitle too, never a slide's own (as the
 * server reads them, `comment-story-targets.mjs`); null when the text does not read.
 */
export function slideElementIds(text: string): Set<string> | null {
  try {
    const ids = new Set<string>();
    for (const slide of parsePresentation(text).slides) {
      for (const heading of [slide.title, slide.subtitle])
        if (heading?.id) ids.add(heading.id);
      for (const node of walkSlide(slide))
        if ((node.type === "directive" || node.type === "heading") && node.id)
          ids.add(node.id);
    }
    return ids;
  } catch {
    return null;
  }
}

/**
 * Whether a thread on `anchor` belongs to scene `sceneId` as its reader sees it: a comment on
 * the scene, on it as a slide (a slide is a scene of type slide, one id for both) or on an area
 * of that slide. An element is left out: its slide is known only from the story's text.
 */
export function onScene(anchor: CommentAnchor, sceneId: string): boolean {
  if (anchor.kind === "scene") return anchor.sceneId === sceneId;
  if (anchor.kind === "slide") return anchor.slideId === sceneId;
  return anchor.kind === "rect" && anchor.slide === sceneId;
}

/**
 * DG-229 slice 3: the threads the presenter view and the reader show for the scene on screen,
 * read-only: the open ones on that scene (`onScene`), never a resolved or an orphaned one.
 */
export function sceneThreadsOf<
  T extends { anchor: CommentAnchor; status: string; orphaned: boolean },
>(threads: readonly T[], sceneId: string | null): T[] {
  if (!sceneId) return [];
  return threads.filter(
    (thread) =>
      thread.status === "open" &&
      !thread.orphaned &&
      onScene(thread.anchor, sceneId),
  );
}

/** Whether a thread's place is one only a story has (a scene, connection, slide or slide area). */
export function isStoryPlace(anchor: CommentAnchor): boolean {
  return (
    anchor.kind === "scene" ||
    anchor.kind === "connection" ||
    anchor.kind === "slide" ||
    (anchor.kind === "rect" && anchor.slide !== undefined)
  );
}

/**
 * Where the story editor goes when a thread opens: the slide to present (a slide's, a slide
 * area's, the slide an element is written on, a scene that is a slide) and the card or
 * connection to select on the map. A runtime address (a part of a linked section) has no place
 * of its own here: null for both.
 */
export function threadPlace(
  anchor: CommentAnchor,
  text: string,
): { slideId: string | null; mapId: string | null } {
  const plain = (id: string | undefined) =>
    id && isStoryId(id) && !id.includes("/") ? id : null;
  if (anchor.kind === "slide") {
    const id = plain(anchor.slideId);
    return { slideId: id, mapId: id };
  }
  if (anchor.kind === "rect") {
    const id = plain(anchor.slide);
    return { slideId: id, mapId: id };
  }
  if (anchor.kind === "connection")
    return { slideId: null, mapId: plain(anchor.connectionId) };
  if (anchor.kind === "scene") {
    const id = plain(anchor.sceneId);
    return { slideId: id && slideIdsOf(text).has(id) ? id : null, mapId: id };
  }
  if (anchor.kind === "element") {
    const id = slideOfElement(text, anchor.elementId);
    return { slideId: id, mapId: id };
  }
  return { slideId: null, mapId: null };
}

function slideIdsOf(text: string): Set<string> {
  try {
    return new Set(
      parsePresentation(text).slides.flatMap((slide) =>
        slide.attributes.id ? [slide.attributes.id] : [],
      ),
    );
  } catch {
    return new Set();
  }
}

/** The id of the slide that writes element `elementId`, or null. */
function slideOfElement(text: string, elementId: string): string | null {
  try {
    for (const slide of parsePresentation(text).slides) {
      const id = slide.attributes.id;
      if (!id) continue;
      if (slide.title?.id === elementId || slide.subtitle?.id === elementId)
        return id;
      for (const node of walkSlide(slide))
        if (
          (node.type === "directive" || node.type === "heading") &&
          node.id === elementId
        )
          return id;
    }
  } catch {
    return null;
  }
  return null;
}
