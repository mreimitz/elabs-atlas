/**
 * DG-227 m5: `from: document` (RS-18 MCP contract §2.3). Builds a new story's text from one
 * Markdown document, once; afterwards the story's texts are its own, and the figures it embeds
 * stay live (they are references, P19). The hosted MCP `story` tool's verb `from-document` runs
 * it over the document's text as the person reads it.
 *
 * Pure and React free, shared with the managed server (SHARED_SPEC_RUNTIME). It reads only the
 * brand template's own manifest (its `from-document` kind and the layouts by name, as
 * outline-story.ts does), so no company or layout look is known here:
 *
 * - the cover is the kind's first outlined layout: the document's title and its subtitle;
 * - every top-level `#` section with `##` subsections opens with a `section` divider (when the
 *   brand has that layout; its kicker is the section's first sentence) and gets one slide of
 *   the kind's default layout per `##`: its first paragraph, up to six list items and the
 *   figures it embeds (`::diagram`, `::image`, `::story`, `::element`, with the attributes a
 *   slide takes);
 * - a `#` section without subsections is one such slide of its own;
 * - the end is the kind's last outlined layout, its required regions left as `{{placeholders}}`.
 *
 * Code, tables, containers (`:::guidance`, `:::lead`, …), footnotes and HTML are left out. Text
 * longer than its region allows is shortened at a word. One default route visits every slide.
 */
import { parse, stringify } from "yaml";

/** The brand kind `from-document` builds. */
export const DOCUMENT_STORY_KIND = "from-document";
/** The most list items one slide takes from a subsection. */
export const DOCUMENT_STORY_LIST_ITEMS = 6;
/** The most slides one document builds (the cover and end included). */
export const DOCUMENT_STORY_SLIDES_MAX = 80;
/** The longest paragraph a content slide takes, in characters. */
const PARAGRAPH_MAX = 400;
const FIGURE = /^::(diagram|image|story|element)\{([^\n]*)\}\s*$/;
/**
 * The attributes a slide's embed takes (a copy of the story compiler's EMBED_FREE and
 * EMBED_ATTRIBUTES in server/managed/story-compile.mjs, which this shared module cannot import).
 * A document's figure may carry more (`view=`); a slide refuses those, so they are left out.
 */
const SLIDE_FREE = new Set(
  "ref scene caption step story element section n alt size width height align fit aspect type title".split(
    " ",
  ),
);
const LENSES = ["technical", "visual"];
const SLIDE_ENUMS = {
  diagram: { lens: LENSES, mode: ["figure", "live"], fit: ["region"] },
  story: { lens: LENSES, mode: ["figure", "stepping", "expand", "live"] },
  element: { lens: LENSES },
  image: {},
};
const ATTRIBUTE = /([A-Za-z][\w-]*)=("[^"]*"|'[^']*'|[^\s"'}]+)/g;
const FENCE = /^(`{3,}|~{3,})/;
const CONTAINER_OPEN = /^:{3,}[A-Za-z]/;
const CONTAINER_CLOSE = /^:{3,}\s*$/;

/** Why a document cannot be built into a story (refused as invalid-request by the tool). */
export class DocumentStoryError extends Error {
  constructor(message) {
    super(message);
    this.name = "DocumentStoryError";
  }
}

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The document's front matter (an object, or {}) and its body. */
function splitFront(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
  if (!match) return { front: {}, body: markdown };
  let front = {};
  try {
    const data = parse(match[1]);
    if (isRecord(data)) front = data;
  } catch {
    front = {};
  }
  return { front, body: markdown.slice(match[0].length) };
}

/** Plain slide text: no template placeholders, footnote marks or trailing HTML breaks. */
function clean(text) {
  return text
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/\{\{|\}\}/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** `text` at most `max` characters, shortened at a word with an ellipsis. */
function fit(text, max) {
  if (!max || text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A document figure as a slide embeds it: the attributes a slide takes, or null without a ref. */
function slideFigure(name, attributes) {
  const enums = SLIDE_ENUMS[name];
  const kept = [];
  for (const [, key, value] of attributes.matchAll(ATTRIBUTE)) {
    const bare = value.replace(/^["']|["']$/g, "");
    if (SLIDE_FREE.has(key) || enums[key]?.includes(bare))
      kept.push(`${key}=${value}`);
  }
  return kept.some((pair) => pair.startsWith("ref="))
    ? `::${name}{${kept.join(" ")}}`
    : null;
}

const firstSentence = (text) => /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;

/**
 * The document's sections: `{title, lead, subsections: [{title, paragraph, items, figures}]}`
 * with `lead` the section's own content before its first `##`.
 */
function sectionsOf(body) {
  const sections = [];
  let section = null;
  let part = null;
  let paragraph = [];
  let fence = null;
  let containers = 0;
  const empty = () => ({ paragraph: "", items: [], figures: [] });
  const flush = () => {
    if (part && paragraph.length && !part.paragraph)
      part.paragraph = clean(paragraph.join(" "));
    paragraph = [];
  };
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (fence) {
      if (line.trimStart().startsWith(fence)) fence = null;
      continue;
    }
    const opened = FENCE.exec(line.trimStart());
    if (opened) {
      flush();
      fence = opened[1];
      continue;
    }
    if (containers) {
      if (CONTAINER_OPEN.test(line)) containers += 1;
      else if (CONTAINER_CLOSE.test(line)) containers -= 1;
      continue;
    }
    if (CONTAINER_OPEN.test(line)) {
      flush();
      containers = 1;
      continue;
    }
    const heading = /^(#{1,2})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      const title = clean(heading[2]);
      if (heading[1] === "#") {
        section = { title, lead: empty(), subsections: [] };
        sections.push(section);
        part = section.lead;
      } else {
        if (!section) {
          section = { title: "", lead: empty(), subsections: [] };
          sections.push(section);
        }
        part = { title, ...empty() };
        section.subsections.push(part);
      }
      continue;
    }
    if (!part) continue;
    const figure = FIGURE.exec(line.trim());
    if (figure) {
      flush();
      const kept = slideFigure(figure[1], figure[2]);
      if (kept) part.figures.push(kept);
      continue;
    }
    const item = /^\s{0,3}(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) {
      flush();
      const text = clean(item[1]);
      if (text && part.items.length < DOCUMENT_STORY_LIST_ITEMS)
        part.items.push(text);
      continue;
    }
    if (
      !line.trim() ||
      /^\s*(?:\||>|#{3,}\s|\[\^|<|::|---|\*\*\*|___)/.test(line)
    ) {
      flush();
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return sections;
}

/** A slide id from a heading, unique among `taken`. */
function slideId(title, taken) {
  const slug =
    title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "slide";
  let id = `s-${slug}`;
  for (let n = 2; taken.has(id); n += 1) id = `s-${slug}-${n}`;
  taken.add(id);
  return id;
}

/** By id: a list of `{id, ...}` (the compiler contract's shape) or a record (a manifest's). */
const byId = (value, key = "id") =>
  Array.isArray(value)
    ? Object.fromEntries(
        value
          .filter((entry) => isRecord(entry) && typeof entry[key] === "string")
          .map((entry) => [entry[key], entry]),
      )
    : isRecord(value)
      ? value
      : {};

/**
 * The part of a brand template `buildDocumentStory` reads, from its compiler contract (what
 * `story` verb contract answers) or its manifest: `{template, kinds, layouts}`, by id, each
 * layout's regions by name.
 */
export function documentBrand(contract) {
  const template = isRecord(contract?.template)
    ? contract.template.name
    : contract?.template;
  const layouts = Object.fromEntries(
    Object.entries(byId(contract?.layouts)).map(([id, layout]) => [
      id,
      { ...layout, regions: byId(layout.regions, "name") },
    ]),
  );
  return {
    template: typeof template === "string" ? template : "",
    kinds: byId(contract?.kinds),
    layouts,
  };
}

const regionMax = (layout, name) => {
  const max = layout?.regions?.[name]?.max;
  return Number.isSafeInteger(max) && max > 0 ? max : undefined;
};

/**
 * The text of a new story of the brand's `from-document` kind from `markdown`.
 * `contract`: the brand template's compiler contract or manifest (documentBrand reads it). `documentId`: the source,
 * written as the story's `source` field (`ws/<documentId>`). `title`: the story's title
 * (default the document's front matter title, else `fallbackTitle`). `headings`: only these
 * `#` sections, by their heading text. `version`: pin the template version;
 * `packageVersion` (DG-547): pin the theme package version instead.
 * Returns `{text, slides, placeholders}`; throws DocumentStoryError when it cannot be built.
 */
export function buildDocumentStory({
  markdown,
  contract,
  documentId,
  title,
  fallbackTitle,
  headings,
  version,
  packageVersion,
}) {
  const brand = documentBrand(contract);
  const kind = brand.kinds[DOCUMENT_STORY_KIND];
  const outline = Array.isArray(kind?.outline) ? kind.outline : [];
  const { layouts } = brand;
  if (!kind || outline.length < 2)
    throw new DocumentStoryError(
      `The design${brand.template ? ` ${brand.template}` : ""} has no slide kind ${DOCUMENT_STORY_KIND} with an outline: choose a design that has one (template), or create the story with verb create.`,
    );
  const coverLayout = outline[0];
  const endLayout = outline.at(-1);
  const contentLayout = kind.defaultLayout ?? outline[1];
  for (const id of [coverLayout, endLayout, contentLayout])
    if (!isRecord(layouts[id]))
      throw new DocumentStoryError(
        `The design ${brand.template} names a layout it does not define (${id}).`,
      );
  const dividerLayout = isRecord(layouts.section) ? "section" : null;

  const { front, body } = splitFront(String(markdown ?? ""));
  const storyTitle = clean(
    String(
      title ??
        (typeof front.title === "string" &&
        !front.title.includes("{{") &&
        clean(front.title)
          ? front.title
          : (fallbackTitle ?? "")),
    ),
  );
  let sections = sectionsOf(body);
  if (headings !== undefined) {
    const wanted = new Set(headings.map((heading) => clean(heading)));
    const known = new Set(sections.map((section) => section.title));
    const unknown = [...wanted].filter((heading) => !known.has(heading));
    if (unknown.length)
      throw new DocumentStoryError(
        `Not a top-level (#) heading of the document: ${unknown.slice(0, 10).join(", ")}. Its headings: ${
          [...known].filter(Boolean).slice(0, 40).join(", ") || "none"
        }.`,
      );
    sections = sections.filter((section) => wanted.has(section.title));
  }

  const taken = new Set();
  const slides = [];
  const placeholders = [];
  const push = (id, layout, lines) => {
    slides.push({
      id,
      layout,
      text: `--- {#${id} layout=${layout}}\n${lines.join("\n")}\n`,
    });
  };
  const content = (heading, part) => {
    const layout = layouts[contentLayout];
    const lines = [`# ${fit(heading, regionMax(layout, "title"))}`];
    const main = [];
    if (part.paragraph) main.push(fit(part.paragraph, PARAGRAPH_MAX));
    if (part.items.length)
      main.push(part.items.map((item) => `- ${fit(item, 200)}`).join("\n"));
    main.push(...part.figures);
    lines.push(main.length ? main.join("\n\n") : `{{${slugOf(heading)}}}`);
    if (!main.length) placeholders.push(slugOf(heading));
    push(slideId(heading, taken), contentLayout, lines);
  };
  const slugOf = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "content";

  // The cover: the title and the document's subtitle.
  const cover = layouts[coverLayout];
  const subtitle =
    typeof front.subtitle === "string" && !front.subtitle.includes("{{")
      ? clean(front.subtitle)
      : "";
  taken.add("s-cover");
  push("s-cover", coverLayout, [
    `# ${fit(storyTitle || "{{title}}", regionMax(cover, "title"))}`,
    ...(subtitle && cover?.regions?.subtitle
      ? [`## ${fit(subtitle, regionMax(cover, "subtitle"))}`]
      : []),
  ]);
  if (!storyTitle) placeholders.push("title");
  taken.add("s-end");

  for (const section of sections) {
    const lead = section.lead;
    const hasLead = lead.paragraph || lead.items.length || lead.figures.length;
    if (!section.subsections.length) {
      if (section.title) content(section.title, lead);
      continue;
    }
    if (section.title && dividerLayout) {
      const divider = layouts[dividerLayout];
      const kicker = lead.paragraph
        ? fit(
            firstSentence(lead.paragraph),
            regionMax(divider, divider.main ?? "kicker"),
          )
        : "";
      push(slideId(section.title, taken), dividerLayout, [
        `# ${fit(section.title, regionMax(divider, "title"))}`,
        ...(kicker ? [kicker] : []),
      ]);
      if (lead.figures.length || lead.items.length)
        content(section.title, { ...lead, paragraph: "" });
    } else if (section.title && hasLead) content(section.title, lead);
    for (const sub of section.subsections) content(sub.title, sub);
  }

  // The end: its required regions as placeholders, as the starters leave them.
  const end = layouts[endLayout];
  const endLines = [];
  for (const [name, region] of Object.entries(end.regions ?? {})) {
    if (!region?.required || region.type === "image") continue;
    const key = name === "cta" ? "next-step" : name;
    placeholders.push(key);
    endLines.push(
      name === "title" ? `# {{${key}}}` : `::slot{name=${name}}\n{{${key}}}`,
    );
  }
  slides.push({
    id: "s-end",
    layout: endLayout,
    text: `--- {#s-end layout=${endLayout}}\n${endLines.join("\n")}\n`,
  });

  if (slides.length > DOCUMENT_STORY_SLIDES_MAX)
    throw new DocumentStoryError(
      `The document makes ${slides.length} slides, more than ${DOCUMENT_STORY_SLIDES_MAX}: choose some of its sections (headings).`,
    );

  const frontMatter = {
    kind: DOCUMENT_STORY_KIND,
    template: brand.template,
    // DG-547: the theme package pin freezes the design and its theme; the template pin stays for
    // a design in no package.
    ...(packageVersion
      ? { "package-version": packageVersion }
      : version
        ? { "template-version": version }
        : {}),
    title: storyTitle || "{{title}}",
    source: `ws/${documentId}`,
    story: {
      routes: [
        {
          id: "rt-main",
          title: "Main",
          default: true,
          stops: slides.map((slide) => slide.id),
        },
      ],
    },
  };
  const text = `---\n${stringify(frontMatter, { lineWidth: 0 }).trimEnd()}\n---\n\n${slides
    .map((slide) => slide.text)
    .join("\n")}`;
  return {
    text,
    slides: slides.map(({ id, layout }) => ({ id, layout })),
    placeholders: [...new Set(placeholders)],
  };
}
