/**
 * DG-478 (RS-38 finding F1): the searchable fields of a story (stored kind `story`). Before this
 * module a story was read as YAML, so only its front matter (the envelope's scene and route ids
 * and titles) was indexed and no slide text was. Pure and React-free, tolerant by design: any
 * text yields fields, a story that does not parse yields none and never throws.
 *
 * The source is read with the story grammar the server and the hosted editor share
 * (`parsePresentation`, `walkSlide` of server/managed/story-source.mjs). Each slide is one box:
 *
 * - `id` the slide's `{#id}` (its header's, `--- {#s-plan …}`), when it has one;
 * - `title` its heading (the slide's first `#` heading);
 * - `description` its text lines (its subtitle, every content heading and every text block, in
 *   any region or container, in document order) and its speaker notes (`::notes`), joined by a
 *   newline.
 *
 * Inline Markdown is reduced to its words as a Markdown document's (`markdownInlineText`), and
 * directive lines contribute nothing: their attributes are layout and references. The envelope
 * (`storySearchSource`'s `envelope`, the front matter's map) is searched as any YAML root is,
 * by `searchFieldsOfText`, so a story keeps the fields it was found by before.
 */
import {
  parsePresentation,
  walkSlide,
  type PresentationSourceSlide,
} from "../../server/managed/story-source.mjs";
import { markdownInlineText } from "./markdown-search-fields";
import type { IndexedBox } from "./search-fields";

/** The stored kind of a story (server/managed/asset-kinds.mjs `story`). */
export const STORY_KIND = "story";

/**
 * DG-479: a slide's text lines, its subtitle, every content heading and text line in document
 * order, then its speaker notes, each reduced to its words (`markdownInlineText`); blank lines
 * dropped. A slide box's description, and a slide part's body.
 */
export function storySlideLines(slide: PresentationSourceSlide): string[] {
  const lines: string[] = [];
  const add = (line: string) => {
    const words = markdownInlineText(line);
    if (words) lines.push(words);
  };
  if (slide.subtitle) add(slide.subtitle.text);
  for (const node of walkSlide(slide)) {
    if (node.type === "heading") add(node.text);
    else if (node.type === "text")
      for (const line of node.lines) add(line.text);
  }
  for (const line of slide.notes?.text.split(/\r\n|\r|\n/) ?? []) add(line);
  return lines;
}

/** A story source as `parsePresentation` reads it. */
export type ParsedStory = ReturnType<typeof parsePresentation>;

/** A story's front matter map (or null) and one box per slide. Never throws. */
export function storySearchSource(text: string): {
  envelope: Record<string, unknown> | null;
  boxes: IndexedBox[];
} {
  let parsed: ParsedStory;
  try {
    parsed = parsePresentation(text);
  } catch {
    return { envelope: null, boxes: [] };
  }
  return storySearchSourceOfParsed(parsed);
}

/** `storySearchSource` of a story already parsed (DG-479: parsed once for the search row). */
export function storySearchSourceOfParsed(parsed: ParsedStory): {
  envelope: Record<string, unknown> | null;
  boxes: IndexedBox[];
} {
  try {
    const boxes: IndexedBox[] = [];
    for (const slide of parsed.slides) {
      const lines = storySlideLines(slide);
      const box: IndexedBox = {};
      const id = slide.attributes.id?.trim();
      if (id) box.id = id;
      const title = markdownInlineText(slide.title?.text ?? "");
      if (title) box.title = title;
      if (lines.length > 0) box.description = lines.join("\n");
      if (Object.keys(box).length > 0) boxes.push(box);
    }
    const data = parsed.frontMatter?.data;
    return {
      envelope:
        data !== null && typeof data === "object" && !Array.isArray(data)
          ? data
          : null,
      boxes,
    };
  } catch {
    return { envelope: null, boxes: [] };
  }
}

/** One box per slide of the story `text` (see the module comment); `[]` when it does not parse. */
export function storySearchFields(text: string): IndexedBox[] {
  return storySearchSource(text).boxes;
}
