/**
 * What a slide without a heading is called, wherever a person reads its name: the map's card and
 * outline row, the sentences that name a slide, the presenter's Next and Explore (owner ruling
 * 2026-11-09). Its first text, then its layout's display name; never its id, and never a position
 * number, because the row or sentence holding the name has its own.
 *
 * React free, and its one import imports nothing: the server's manifest and the client's studio read
 * the same rule.
 */
import { linkText } from "./story-linktext.mjs";

export const UNTITLED_SLIDE = "Untitled slide";

const TEMPLATE_TOKEN = /\{\{[^{}]*\}\}/;

/**
 * DG-612: whether a text still holds a template's raw placeholder, such as `{{title}}` on the
 * cover of a story started without a name. Such a text is no name: a person never reads the token.
 */
export function holdsTemplateToken(text) {
  return typeof text === "string" && TEMPLATE_TOKEN.test(text);
}

/**
 * The name a layout is listed under (owner decision 2026-11-07, "generated from the id"): dashes
 * and underscores become spaces and the first letter is capitalised, so `title-2-content` reads
 * "Title 2 content". The id stays the value; the template contract carries no display name.
 */
export function layoutDisplayName(id) {
  const words = String(id ?? "")
    .replace(/[-_]+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `<…>` out, up to the last `>`: after it no tag closes, and each `<` would read to the end. */
function withoutTags(text) {
  const end = text.lastIndexOf(">") + 1;
  return text.slice(0, end).replace(/<[^>]*>/g, " ") + text.slice(end);
}

/** Markdown and HTML marks out of a line of slide text. */
export function plainSlideText(text) {
  const marked = String(text ?? "").replace(/==(.+?)==/g, "$1");
  return linkText(withoutTags(marked), "[")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/^\s*(?:[-*+]\s+|#+\s+|>\s*)/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first non-empty line of text among nodes, depth first (fenced code skipped). */
export function firstNodeText(nodes) {
  for (const node of nodes ?? []) {
    if (node.type === "text") {
      if (node.fenced) continue;
      for (const line of node.lines ?? []) {
        const text = plainSlideText(line.text);
        if (text) return text;
      }
    } else if (node.type === "heading") {
      const text = plainSlideText(node.text);
      if (text) return text;
    } else {
      const title = node.attributes?.find((a) => a.key === "title")?.value;
      if (title && plainSlideText(title)) return plainSlideText(title);
      const inner = firstNodeText(node.children);
      if (inner) return inner;
    }
  }
  return null;
}

/** A slide's first text: its heading, its named areas in order, its subtitle, then its body. */
export function slideFirstText(slide) {
  if (!slide) return null;
  const heading = slide.title ? plainSlideText(slide.title.text) : "";
  if (heading) return heading;
  const regions = slide.regions ?? [];
  for (const region of regions) {
    if (!region.name) continue;
    const text = firstNodeText(region.nodes);
    if (text) return text;
  }
  const subtitle = slide.subtitle ? plainSlideText(slide.subtitle.text) : "";
  if (subtitle) return subtitle;
  return firstNodeText(
    regions.filter((region) => !region.name).flatMap((region) => region.nodes),
  );
}

/** A slide's name as a person reads it. */
export function slideShownName(slide) {
  const layout = slide?.attributes?.attributes?.find(
    (a) => a.key === "layout",
  )?.value;
  const first = slideFirstText(slide);
  return (
    (first && !holdsTemplateToken(first) ? first : "") ||
    (layout ? layoutDisplayName(layout) : "") ||
    UNTITLED_SLIDE
  );
}
