/**
 * The static slide renderer of a story (DG-222 hardened check 7; RS-18 template contract
 * §1, §4-§6). It turns ONE compiled slide (a `slide` node of `compilePresentation(...).tree`) and
 * the template manifest into static HTML markup for a 1920 × 1080 canvas: surface, layout
 * regions placed from the manifest's geometry, primitives, positioned boxes, embeds, the fixed
 * zones and the artwork placed by its `anchor`/`flip`. No reveal, no script, no measurement.
 *
 * Pure and client-safe (no Node built-ins, no DOM, no I/O): artwork, images and icons come
 * through injected functions, so the same code runs in the server route, the client bundle and
 * the tests, and art may be SVG or raster.
 *
 * Exports
 * - `renderSlide(slide, manifest, options)` the markup of one slide (one `.pr-slide` element).
 * - `rendererCss(manifest)` the CSS the markup needs beyond the vocabulary, for the `layouts`
 *   layer: surfaces, region geometry, primitive looks, artwork placement and the template's
 *   inline parts (each layout's part scoped to that layout). Colours only as `var(--pr-<role>)`.
 * - `presentationStylesheet(manifest, { engine })` the whole layered stack (stylesheet module).
 * - `slideDocument({ stylesheet, slides, title, lang })` a self-contained HTML page.
 * - `STRUCTURAL_CLASSES` the only classes the renderer adds besides issued vocabulary classes.
 *
 * Markup rules: every class is an issued vocabulary class or a structural class the stylesheet
 * module defines (`pr-slide`, `pr-fixed-<zone>`); everything else is addressed by data
 * attributes (`data-layout`, `data-surface`, `data-region`, `data-primitive`, `data-part`,
 * `data-zone`, `data-artwork`, `data-anchor`, `data-flip`, `data-embed`, `data-box`,
 * `data-table` on a Markdown table and `data-align` on its aligned cells). Every
 * top-level block of a region carries `data-block` with its kind (`paragraph`, `list`, `table`,
 * `code`, `quote`, `heading`; RS-32 identity contract §4), so a scene's text can pair. All text
 * and attribute values are escaped; HTML from the tree is re-parsed and rebuilt from the custom
 * HTML allow-list (never passed through), so a hand-made tree cannot inject markup either.
 */
import {
  HTML_TAGS,
  LEGEND_LABEL_MAX,
  sanitizeHtml,
  slideAllowsColours,
  storyColourStyle,
  storyStyleText,
  tagStartsOf,
} from "./story-html.mjs";
import { inlineIcon } from "./story-icons.mjs";
import { buildStylesheet } from "./story-stylesheet.mjs";
import {
  ARTWORK_PLACEMENT,
  LEADING,
  TITLE_LEADING,
  artworkShape,
  COVER_GROUND,
  CUSTOMER_LOGO,
  customerLogoCover,
  customerLogoShift,
  fixedFor,
  footerCover,
  fixedLook,
  listRule,
  logoRegionFit,
  logoFor,
  regionStep,
  regionTypeCss,
  regionWeight,
  surfaceRoles,
} from "./story-look.mjs";
import { templateVocabulary } from "./story-template.mjs";

/**
 * The engine's structural classes (`pr-fixed-` is a prefix: `pr-fixed-<zone>`). They are never
 * issued to authors, on purpose: `templateVocabulary(manifest).issued` lists what slide text may
 * use, and the compiler refuses these names in slide text (`pr-fixed-<zone>` with L-110, the
 * fixed-chrome rule, `pr-slide` with L-102), so no slide can claim to be a slide frame or a fixed
 * zone. The engine alone writes them and styles them in its own layers of the stack
 * (story-stylesheet.mjs): `.pr-slide` in `base`, `.pr-fixed-<zone>` in `fixed`, the
 * highest layer, which is what keeps the chrome out of reach of `content`. A test holds the
 * issued list and these names disjoint.
 */
export const STRUCTURAL_CLASSES = Object.freeze(["pr-slide", "pr-fixed-"]);

const NAME = /^[a-z][a-z0-9-]*$/;
const ALLOWED = new Set(HTML_TAGS);
const VOID = new Set(["br", "img"]);
const SAFE_URL =
  /^(?:https?:\/\/[^\s"'<>]+|\/(?!\/)[^\s"'<>]*|blob:[^\s"'<>]+|data:image\/(?:png|jpeg|gif|webp|svg\+xml)[;,][^\s"'<>]*)$/i;
const LIST_ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
const FRAGMENT_ITEM = /[ \t]*\{\.fragment\}[ \t]*$/;
const ENTITY =
  /^&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});/;
const RATIO = /^\d{1,2}(?::\d{1,2}){1,3}$/;

/** Escapes text for an element body or a quoted attribute value. */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Text that may hold entity references the author wrote: a bare `&` is escaped, `&lt;` kept. */
function escapeText(value) {
  const text = String(value ?? "");
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "&") {
      const entity = ENTITY.exec(text.slice(i, i + 40));
      if (entity) {
        out += entity[0];
        i += entity[0].length - 1;
      } else out += "&amp;";
    } else if (c === "<") out += "&lt;";
    else if (c === ">") out += "&gt;";
    else if (c === '"') out += "&quot;";
    else out += c;
  }
  return out;
}

const attr = (name, value) =>
  value === undefined || value === null || value === false
    ? ""
    : ` ${name}="${escapeHtml(value)}"`;

const safeUrl = (value) =>
  typeof value === "string" && SAFE_URL.test(value) ? value : null;

/**
 * The renderer's state for one slide: the manifest's lookups, the vocabulary and the injected
 * resolvers, with an icon cache that a caller may share between slides (`options.iconCache`).
 */
function context(manifest, options = {}) {
  const vocabulary = options.vocabulary ?? templateVocabulary(manifest);
  return {
    manifest,
    issued: new Set(vocabulary?.issued ?? []),
    resolve: typeof options.resolve === "function" ? options.resolve : null,
    icon: typeof options.icon === "function" ? options.icon : null,
    embed: typeof options.embed === "function" ? options.embed : null,
    annotate: typeof options.annotate === "function" ? options.annotate : null,
    icons: options.iconCache instanceof Map ? options.iconCache : new Map(),
    omitInternal: options.omitInternal === true,
    // DG-610: `renderSlide` alone sets it, for a slide the compiler allowed (story off brand).
    customColours: false,
  };
}

/** Extra attributes a caller adds to a node (DG-223's reveal seam): `data-*` and a class list. */
function annotation(ctx, node) {
  if (!ctx.annotate) return { attrs: "", classes: [] };
  const extra = ctx.annotate(node);
  if (!extra || typeof extra !== "object") return { attrs: "", classes: [] };
  let attrs = "";
  const classes = [];
  for (const [key, value] of Object.entries(extra)) {
    if (key === "class")
      classes.push(
        ...String(value)
          .split(/\s+/)
          .filter((name) => NAME.test(name)),
      );
    else if (/^data-[a-z][a-z0-9-]*$/.test(key)) attrs += attr(key, value);
  }
  return { attrs, classes };
}

/** Common attributes of a tree node: id, issued classes, builds, caller annotations. */
function nodeAttributes(ctx, node, own = []) {
  const classes = [...own];
  let fragment = false;
  for (const name of Array.isArray(node.classes) ? node.classes : []) {
    if (name === "fragment") fragment = true;
    else if (ctx.issued.has(name)) classes.push(name);
  }
  let out = "";
  if (typeof node.id === "string" && NAME.test(node.id))
    out += attr("data-id", node.id);
  if (fragment) out += attr("data-fragment", "true");
  const build = node.build && typeof node.build === "object" ? node.build : {};
  for (const key of ["reveal", "only", "animate"])
    if (typeof build[key] === "string") out += attr(`data-${key}`, build[key]);
  // DG-370: an element's link (linkElement), data only; the player makes it a link.
  const link = node.link && typeof node.link === "object" ? node.link : null;
  if (typeof link?.scene === "string" && NAME.test(link.scene))
    out += attr("data-link-scene", link.scene);
  else if (typeof link?.url === "string" && /^https?:\/\//i.test(link.url))
    out += attr("data-link-url", link.url);
  const extra = annotation(ctx, node);
  out += extra.attrs;
  classes.push(...extra.classes);
  return (classes.length ? attr("class", classes.join(" ")) : "") + out;
}

// ---- Text -----------------------------------------------------------------------------

/**
 * Inline Markdown on already escaped text: code, strong, em, highlight mark, links. A web link
 * opens in a new tab (`target="_blank"`, `rel="noopener noreferrer"`), never in place of the
 * page; a link to a scene (`[words](#scene)`, DG-370) keeps its `#scene` address and gains
 * `data-link-scene`, which the player follows as a go-to.
 */
function inlineMarkdown(escaped) {
  const codes = [];
  let text = escaped.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code);
    return `\uE000${codes.length - 1}\uE000`;
  });
  text = text
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_, label, url) =>
        `<a${attr("href", url.replace(/&amp;/g, "&"))} target="_blank" rel="noopener noreferrer">${label}</a>`,
    )
    .replace(
      /(?<!!)\[([^\]]+)\]\(#([a-z][a-z0-9-]{0,63})\)/g,
      (_, label, scene) =>
        `<a${attr("href", `#${scene}`)}${attr("data-link-scene", scene)}>${label}</a>`,
    )
    .replace(/\*\*(?=\S)(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(?=\S)(.+?)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?=\S)([^*]+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_(?=\S)([^_]+?)_(?![_\w])/g, "$1<em>$2</em>")
    .replace(/==(?=\S)(.+?)==/g, '<span data-mark="highlight">$1</span>');
  return text.replace(
    /\uE000(\d+)\uE000/g,
    (_, i) => `<code>${codes[i]}</code>`,
  );
}

// DG-610: the mark below may stand in place of the `<`; `rebuildHtml` says where it may.
const TAG =
  /^[<\uE001](\/?)([A-Za-z][A-Za-z0-9]*)((?:\s+[A-Za-z-]+(?:\s*=\s*"[^"]*")?)*)\s*\/?>/;
const TAG_ATTRIBUTE = /([A-Za-z-]+)(?:\s*=\s*"([^"]*)")?/g;
const unescapeAttribute = (value) =>
  value.replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// DG-610: stands for a `<` that starts no tag for the sanitizer (in a code span, in a quoted
// attribute) while a text is drawn off brand. The text is then split into lines, items and cells,
// and a piece may read as a tag from such a `<`: it is drawn as on brand, but takes no style.
const NO_TAG = "\uE001";
const unmark = (value) => value.replaceAll(NO_TAG, "<");

/** Markdown with each `<` that starts no tag marked, when the slide takes custom colours. */
function markTags(ctx, source) {
  const text = String(source ?? "");
  if (!ctx.customColours) return text;
  const plain = text.replaceAll(NO_TAG, "\uFFFD");
  const out = [];
  let from = 0;
  for (const start of tagStartsOf(plain)) {
    out.push(plain.slice(from, start).replaceAll("<", NO_TAG), "<");
    from = start + 1;
  }
  out.push(plain.slice(from).replaceAll("<", NO_TAG));
  return out.join("");
}

/**
 * DG-610: the `style` attribute of a tag's raw attributes, read again and written from the
 * colours' numbers, or "" when it is not exactly one accepted style. Nothing is decoded.
 */
function colourStyle(name, attributes, icon) {
  const styles = [...attributes.matchAll(TAG_ATTRIBUTE)].filter(
    ([, key]) => key.toLowerCase() === "style",
  );
  if (styles.length !== 1 || styles[0][1] !== "style") return "";
  if (VOID.has(name) || icon) return "";
  const style = storyColourStyle(styles[0][2]);
  return style ? attr("style", storyStyleText(style)) : "";
}

/**
 * Custom HTML and Markdown with inline HTML, rebuilt: allow-listed tags keep only issued classes,
 * an `img` keeps a resolved `asset:` source and its alt text; closing tags only close what this
 * fragment opened; everything else is text. `markdown` applies inline Markdown to text runs.
 * `top`: the fragment is a region's top level, so each element it opens there that is a text
 * block gains `data-block` (`TOP_BLOCK_KINDS`). `colours` (DG-610): exactly true where the text is
 * the author's own on a slide that takes custom colours; a call without it draws no style.
 */
function rebuildHtml(ctx, source, markdown, top = false, colours = false) {
  const text = String(source ?? "");
  const open = [];
  let out = "";
  let run = "";
  const flush = () => {
    if (!run) return;
    const escaped = escapeText(colours === true ? unmark(run) : run);
    out += markdown ? inlineMarkdown(escaped) : escaped;
    run = "";
  };
  for (let i = 0; i < text.length;) {
    const marked = colours === true && text[i] === NO_TAG;
    const match = text[i] === "<" || marked ? TAG.exec(text.slice(i)) : null;
    const name = match?.[2].toLowerCase();
    if (!match || !ALLOWED.has(name)) {
      run += text[i];
      i += 1;
      continue;
    }
    flush();
    i += match[0].length;
    if (match[1]) {
      const index = open.lastIndexOf(name);
      if (index === -1 || VOID.has(name)) continue;
      for (let pop = open.length - 1; pop >= index; pop -= 1)
        out += `</${open[pop]}>`;
      open.length = index;
      continue;
    }
    const values = {};
    for (const [, key, value] of match[3].matchAll(TAG_ATTRIBUTE))
      values[key.toLowerCase()] = unescapeAttribute(
        colours === true ? unmark(value ?? "") : (value ?? ""),
      );
    const classes = (values.class ?? "")
      .split(/\s+/)
      .filter((c) => ctx.issued.has(c));
    // DG-418 (RS-36 B4): an icon span of free HTML draws its icon like a primitive does, sized by
    // its ic-* class (the design's md size, or its first, when it names none).
    const iconRef = name === "span" ? iconOf(ctx, values["data-icon"]) : null;
    if (iconRef && !classes.some((c) => c.startsWith("ic-"))) {
      const size = ctx.issued.has("ic-md")
        ? "ic-md"
        : [...ctx.issued].find((c) => c.startsWith("ic-"));
      if (size) classes.push(size);
    }
    let attrs = classes.length ? attr("class", classes.join(" ")) : "";
    if (iconRef) {
      const label = values["aria-label"]?.trim();
      const svg = iconSvg(ctx, iconRef);
      attrs +=
        attr("data-icon", iconRef) +
        (label
          ? attr("role", "img") + attr("aria-label", label)
          : attr("aria-hidden", "true")) +
        (svg ? "" : attr("data-missing", "true"));
      out += `<span${attrs}>${svg ?? ""}`;
      open.push(name);
      continue;
    }
    // DG-430 (RS-37 P4): a legend label rides on its element; it draws nothing by itself.
    const legend = values["data-legend"]?.replace(/\s+/g, " ").trim();
    if (legend && legend.length <= LEGEND_LABEL_MAX)
      attrs += attr("data-legend", legend);
    if (name === "img") {
      const url = values.src?.startsWith("asset:")
        ? resolved(ctx, values.src)
        : null;
      attrs += url ? attr("src", url) : attr("data-missing", "true");
      attrs += attr("alt", values.alt ?? "");
      if (values.src) attrs += attr("data-ref", values.src);
    }
    if (colours === true && !marked)
      attrs += colourStyle(name, match[3], "data-icon" in values);
    if (top && !open.length && TOP_BLOCK_KINDS[name])
      attrs = attr("data-block", TOP_BLOCK_KINDS[name]) + attrs;
    out += `<${name}${attrs}>`;
    if (!VOID.has(name)) open.push(name);
  }
  flush();
  for (let pop = open.length - 1; pop >= 0; pop -= 1) out += `</${open[pop]}>`;
  return arrowLabels(out);
}

// DG-430 (RS-37 P3): an arrow that holds plain text draws it as a label at the line's middle.
const ARROW_WITH_TEXT =
  /(<(div|span)\b[^>]*\bclass="[^"]*\bu-arrow-[a-z-]+\b[^"]*"[^>]*>)([^<]*[^<\s][^<]*)(<\/\2>)/g;
const arrowLabels = (html) =>
  html.includes("u-arrow-")
    ? html.replace(
        ARROW_WITH_TEXT,
        (_whole, open, _tag, text, close) =>
          `${open}<span data-arrow-label>${text.trim()}</span>${close}`,
      )
    : html;

// DG-430 (RS-37 P4): an empty `u-legend` lists the slide's data-legend elements in first-use
// order, each a swatch with the element's fill and outline classes and its label.
const LEGEND_SOURCE = /<[a-z0-9]+\b([^>]*\bdata-legend="([^"]*)"[^>]*)>/g;
const LEGEND_SLOT =
  /<div\b([^>]*\bclass="[^"]*\bu-legend\b[^"]*"[^>]*)><\/div>/g;
const SWATCH_CLASS = /^pr-(?:fill|outline|outline-dashed)-[a-z0-9-]+$/;
function fillLegends(html) {
  if (!html.includes("u-legend")) return html;
  const entries = [];
  const seen = new Set();
  for (const [, attributes, label] of html.matchAll(LEGEND_SOURCE)) {
    const classes = (/\bclass="([^"]*)"/.exec(attributes)?.[1] ?? "")
      .split(/\s+/)
      .filter((c) => SWATCH_CLASS.test(c));
    const key = `${label}\u0000${classes.join(" ")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(
      `<span data-legend-entry><span data-legend-swatch${classes.length ? ` class="${classes.join(" ")}"` : ""} aria-hidden="true"></span><span>${label}</span></span>`,
    );
  }
  return html.replace(
    LEGEND_SLOT,
    (_whole, attributes) => `<div${attributes}>${entries.join("")}</div>`,
  );
}

const BLOCK_START = /^\s*<(?:div|p|h3|h4|ul|ol|table)\b/i;
/** The `data-block` kind of an HTML element at a region's top level (identity contract §4). */
const TOP_BLOCK_KINDS = Object.freeze({
  p: "paragraph",
  ul: "list",
  ol: "list",
  table: "table",
  pre: "code",
  blockquote: "quote",
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  h5: "heading",
  h6: "heading",
});
const block = (top, kind) => (top ? attr("data-block", kind) : "");

/** A GFM table's delimiter row: `| --- | :---: | ---: |`, the outer pipes optional. */
const TABLE_DELIMITER =
  /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** A table row's cells: split at each pipe not escaped (`\|`), the outer pipes dropped. */
function tableCells(line) {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  const cells = [];
  let cell = "";
  for (let i = 0; i < row.length; i += 1) {
    if (row[i] === "\\" && row[i + 1] === "|") {
      cell += "|";
      i += 1;
    } else if (row[i] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += row[i];
  }
  cells.push(cell.trim());
  return cells;
}

/** The alignment a delimiter cell asks for (`:---` left, `:---:` center, `---:` right), or null. */
function cellAlign(delimiter) {
  const left = delimiter.startsWith(":");
  const right = delimiter.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
}

/**
 * DG-421 (RS-36 B8): a GFM table at `lines[at]` (a header row with a pipe, then a delimiter row
 * of as many cells), or null. Body rows run to the first blank line or line without a pipe; a
 * short row is padded, a long one cut to the header's width, as GFM does. The table carries
 * `data-table="markdown"`, which the layouts layer styles (`rendererCss`); each cell's text is
 * inline Markdown with inline HTML, rebuilt like a paragraph's.
 */
function markdownTable(ctx, lines, at, top) {
  const head = lines[at];
  const rule = lines[at + 1];
  if (!head?.includes("|") || rule === undefined || !TABLE_DELIMITER.test(rule))
    return null;
  const header = tableCells(head);
  const aligns = tableCells(rule).map(cellAlign);
  if (aligns.length !== header.length) return null;
  let end = at + 2;
  while (end < lines.length && lines[end].trim() && lines[end].includes("|"))
    end += 1;
  const row = (cells, tag) =>
    `<tr>${aligns
      .map(
        (align, i) =>
          `<${tag}${attr("data-align", align)}>${rebuildHtml(ctx, cells[i] ?? "", true, false, ctx.customColours)}</${tag}>`,
      )
      .join("")}</tr>`;
  const body = lines
    .slice(at + 2, end)
    .map((line) => row(tableCells(line), "td"));
  return {
    end,
    html: `<table${block(top, "table")}${attr("data-table", "markdown")}><thead>${row(header, "th")}</thead>${body.length ? `<tbody>${body.join("")}</tbody>` : ""}</table>`,
  };
}

/**
 * Block Markdown (paragraphs, lists, headings, GFM tables) with inline HTML; `{.fragment}` items
 * marked. `top`: the text sits at a region's top level, so each block carries `data-block`.
 */
function renderMarkdown(ctx, source, top = false) {
  const lines = markTags(ctx, source).split("\n");
  const blocks = [];
  let paragraph = [];
  let list = null;
  const endParagraph = () => {
    if (!paragraph.length) return;
    const body = paragraph.join("\n");
    const html = BLOCK_START.test(ctx.customColours ? unmark(body) : body);
    const inner = rebuildHtml(
      ctx,
      body.replace(/\n/g, " "),
      true,
      html && top,
      ctx.customColours,
    );
    blocks.push(html ? inner : `<p${block(top, "paragraph")}>${inner}</p>`);
    paragraph = [];
  };
  const endList = () => {
    if (!list) return;
    const tag = list.ordered ? "ol" : "ul";
    blocks.push(
      `<${tag}${block(top, "list")}>${list.items
        .map(
          (item) =>
            `<li${item.fragment ? attr("data-fragment", "true") : ""}>${rebuildHtml(ctx, item.text, true, false, ctx.customColours)}</li>`,
        )
        .join("")}</${tag}>`,
    );
    list = null;
  };
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at];
    if (!line.trim()) {
      endParagraph();
      endList();
      continue;
    }
    const table = markdownTable(ctx, lines, at, top);
    if (table) {
      endParagraph();
      endList();
      blocks.push(table.html);
      at = table.end - 1;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      endParagraph();
      const ordered = /\d/.test(item[1]);
      if (list && list.ordered !== ordered) endList();
      list ??= { ordered, items: [] };
      const raw = item[2] ?? "";
      list.items.push({
        text: raw.replace(FRAGMENT_ITEM, ""),
        fragment: FRAGMENT_ITEM.test(raw),
      });
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      list.items.at(-1).text += ` ${line.trim()}`;
      continue;
    }
    endList();
    const heading = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line);
    if (heading) {
      endParagraph();
      const tag = heading[1].length <= 3 ? "h3" : "h4";
      blocks.push(
        `<${tag}${block(top, "heading")}>${rebuildHtml(ctx, heading[2], true, false, ctx.customColours)}</${tag}>`,
      );
      continue;
    }
    paragraph.push(line);
  }
  endParagraph();
  endList();
  return blocks.join("");
}

/** A heading's segments; the key phrase and highlight marks become `data-mark` spans. */
function renderSegments(segments) {
  return (Array.isArray(segments) ? segments : [])
    .map((segment) => {
      const text = escapeText(segment?.text ?? "");
      return typeof segment?.mark === "string" && NAME.test(segment.mark)
        ? `<span${attr("data-mark", segment.mark)}>${text}</span>`
        : text;
    })
    .join("");
}

// ---- Resolved art and icons -------------------------------------------------------------

function resolved(ctx, ref) {
  if (!ctx.resolve || typeof ref !== "string") return null;
  return safeUrl(ctx.resolve(ref));
}

function renderImage(ctx, ref, alt, part) {
  const url = resolved(ctx, ref);
  return `<img${part ? attr("data-part", part) : ""}${url ? attr("src", url) : attr("data-missing", "true")}${attr("data-ref", ref)}${attr("alt", alt ?? "")}>`;
}

/** The inlined SVG of `set/name` (cached per context), or null. */
function iconSvg(ctx, ref) {
  if (!ctx.icons.has(ref)) {
    const set = String(ref).split("/")[0];
    const source = ctx.icon ? ctx.icon(ref) : null;
    const inlined =
      typeof source === "string" ? inlineIcon(source, ctx.manifest, set) : null;
    ctx.icons.set(ref, inlined?.svg ?? null);
  }
  return ctx.icons.get(ref);
}

/** `ref` when it names an icon of one of the manifest's sets (`set/name`), else null. */
function iconOf(ctx, ref) {
  const match =
    typeof ref === "string"
      ? /^([a-z0-9][a-z0-9-]{0,63})\/[a-z0-9][a-z0-9-]{0,63}$/.exec(ref)
      : null;
  return match && Object.hasOwn(ctx.manifest.icons?.sets ?? {}, match[1])
    ? ref
    : null;
}

function renderIcon(ctx, ref, part = "icon") {
  const svg = iconSvg(ctx, ref);
  return `<span${attr("data-part", part)}${attr("data-icon", ref)}${svg ? "" : attr("data-missing", "true")}>${svg ?? ""}</span>`;
}

/** An artwork piece of the manifest as an image placed by its anchor and flip. */
function renderArtwork(ctx, id) {
  const piece = ctx.manifest.artwork?.[id];
  if (!piece) return "";
  const url = resolved(ctx, piece.ref);
  const placement = `${attr("data-artwork", id)}${attr("data-anchor", piece.anchor)}${attr("data-flip", piece.flip ? "true" : "false")}${attr("data-ref", piece.ref)}`;
  return url
    ? `<img${placement}${attr("src", url)} alt="">`
    : `<span${placement}${attr("data-missing", "true")}></span>`;
}

// ---- Tree nodes ---------------------------------------------------------------------------

/**
 * The order in which a primitive's parts appear; others follow in declaration order. The manifest
 * declares a primitive's attributes (their types and budgets) but not the reading order of the
 * rendered parts, so this engine default stays here, keyed by the contract's generic primitive
 * names; a primitive it does not list falls back to its declaration order.
 */
const PART_ORDER = {
  card: ["icon", "title", "body"],
  "card-row": ["body", "band"],
  stat: ["icon", "kicker", "value", "label", "sublabel"],
  "stat-card": ["logo", "icon", "kicker", "value", "label", "sublabel", "body"],
  feature: ["icon", "title", "body"],
  "quote-panel": ["body", "logo", "name", "role"],
  comparison: ["left", "right", "body", "highlight"],
  badge: ["icon", "title", "text", "label"],
  milestone: ["date", "label", "body"],
  // DG-431 (RS-37 L): a design may declare a `kicker` on callout and band, a `date` on step.
  callout: ["icon", "kicker", "body"],
  band: ["icon", "kicker", "text"],
  step: ["icon", "title", "date", "body"],
};

/**
 * DG-610: the colours the compiler read from a box's or an element's own attributes, as CSS. They
 * are read again here, so only accepted colours are written, and only on a slide that may.
 */
function ownColours(ctx, colours) {
  if (!ctx.customColours || !colours || typeof colours !== "object")
    return null;
  return storyColourStyle(storyStyleText(colours));
}

/**
 * DG-610: how the element that a box names is drawn when the box has `colours` (`ownColours`): in
 * the box's text colour, and without a ground of its own where the box has one, so that the box's
 * ground shows once, over the whole box. `transparent` is written here only: no author's
 * attribute and no stored node can give it.
 */
function leafStyle(colours) {
  if (!colours) return "";
  const text = colours.color ? storyStyleText({ color: colours.color }) : "";
  const ground = colours["background-color"]
    ? "background-color:transparent"
    : "";
  return [text, ground].filter(Boolean).join(";");
}

/** `style`, when given, stands for the node's own colours: the element a box names has none. */
function renderPrimitive(ctx, node, style = null) {
  const name = String(node.name ?? "");
  if (!NAME.test(name)) return "";
  const def = ctx.manifest.primitives?.[name] ?? { attributes: {} };
  const schema = def.attributes ?? {};
  const values =
    node.attributes && typeof node.attributes === "object"
      ? node.attributes
      : {};
  let flags = "";
  const parts = new Map();
  for (const [key, value] of Object.entries(values)) {
    if (!NAME.test(key) || value === undefined || value === null) continue;
    // DG-431 (RS-37 L): `look` selects one of the design's looks; it is a flag like an enum.
    const type =
      key === "look" && def.looks
        ? "enum"
        : (schema[key]?.type ??
          (typeof value === "string" ? "string" : "enum"));
    if (type === "icon") parts.set(key, renderIcon(ctx, String(value)));
    else if (type === "image")
      parts.set(key, renderImage(ctx, String(value), "", key));
    else if (type === "image-list")
      parts.set(
        key,
        `<div${attr("data-part", key)}>${(Array.isArray(value) ? value : [])
          .map((ref) => renderImage(ctx, String(ref), ""))
          .join("")}</div>`,
      );
    else if (type === "string")
      parts.set(
        key,
        `<div${attr("data-part", key)}>${escapeText(value)}</div>`,
      );
    else flags += attr(`data-${key}`, String(value));
  }
  if (Array.isArray(node.children))
    parts.set(
      "body",
      `<div data-part="body">${renderNodes(ctx, node.children)}</div>`,
    );
  const order = [
    ...(PART_ORDER[name] ?? ["icon"]),
    ...Object.keys(schema),
    "body",
  ];
  const seen = new Set();
  let inner = "";
  for (const key of [...order, ...parts.keys()]) {
    if (seen.has(key) || !parts.has(key)) continue;
    seen.add(key);
    inner += parts.get(key);
  }
  const colours = style === null ? ownColours(ctx, node.colours) : null;
  const drawn = colours ? storyStyleText(colours) : style;
  return `<div${attr("data-primitive", name)}${flags}${drawn ? attr("style", drawn) : ""}${nodeAttributes(ctx, node)}>${inner}</div>`;
}

const percent = (value) =>
  Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;

function renderBox(ctx, node) {
  const style = `left: ${percent(node.x)}%; top: ${percent(node.y)}%; width: ${percent(node.w)}%; height: ${percent(node.h)}%;${Number.isInteger(node.z) ? ` z-index: ${node.z};` : ""}`;
  const colours = ownColours(ctx, node.colours);
  const leaf =
    node.primitive && typeof node.primitive === "object"
      ? renderPrimitive(
          ctx,
          { type: "primitive", ...node.primitive },
          leafStyle(colours),
        )
      : "";
  return `<div data-box="true"${attr("style", colours ? `${style} ${storyStyleText(colours)};` : style)}${nodeAttributes(ctx, node)}>${leaf}${renderNodes(ctx, node.children ?? [])}</div>`;
}

function renderEmbed(ctx, node) {
  const name = String(node.name ?? "");
  const a =
    node.attributes && typeof node.attributes === "object"
      ? node.attributes
      : {};
  const own = ctx.embed ? ctx.embed(node) : null;
  if (typeof own === "string") return own;
  if (name === "image" && typeof a.ref === "string")
    return `<figure${attr("data-embed", name)}${nodeAttributes(ctx, node)}>${renderImage(ctx, a.ref, a.alt ?? a.caption ?? "")}${a.caption ? `<figcaption>${escapeText(a.caption)}</figcaption>` : ""}</figure>`;
  return `<figure${attr("data-embed", NAME.test(name) ? name : "unknown")}${attr("data-ref", a.ref)}${nodeAttributes(ctx, node)}><figcaption>${escapeText(a.caption ?? a.title ?? a.ref ?? name)}</figcaption></figure>`;
}

/** One node; `top` when it is a top-level block of a region (its blocks get `data-block`). */
function renderNode(ctx, node, top = false) {
  if (!node || typeof node !== "object") return "";
  switch (node.type) {
    case "heading": {
      const depth = Number(node.depth);
      const tag =
        depth === 1 ? "h1" : depth === 2 ? "h2" : depth === 3 ? "h3" : "h4";
      return `<${tag}${block(top, "heading")}${nodeAttributes(ctx, node)}>${renderSegments(node.segments)}</${tag}>`;
    }
    case "markdown":
      return renderMarkdown(ctx, node.text, top);
    case "html":
      // DG-610: this text is not split, so nothing in it needs the mark: one in it is no text.
      return rebuildHtml(
        ctx,
        ctx.customColours
          ? String(node.html ?? "").replaceAll(NO_TAG, "\uFFFD")
          : node.html,
        false,
        top,
        ctx.customColours,
      );
    case "code":
      return `<pre${block(top, "code")}><code>${escapeHtml(node.text)}</code></pre>`;
    case "primitive":
      return renderPrimitive(ctx, node);
    case "box":
      return renderBox(ctx, node);
    case "embed":
      return renderEmbed(ctx, node);
    case "container":
      if (node.name === "guidance") return "";
      if (node.name === "internal" && ctx.omitInternal) return "";
      return `<div${attr("data-container", NAME.test(node.name) ? node.name : "container")}${nodeAttributes(ctx, node)}>${renderNodes(ctx, node.children ?? [])}</div>`;
    case "unknown":
      return `<div data-unknown="true"${nodeAttributes(ctx, node)}>${renderNodes(ctx, node.children ?? [])}</div>`;
    default:
      return "";
  }
}

/** `nodes` in order; `top` when they are the top level of a region. */
function renderNodes(ctx, nodes, top = false) {
  return (Array.isArray(nodes) ? nodes : [])
    .map((n) => renderNode(ctx, n, top))
    .join("");
}

/**
 * A `lines` region: each non-empty Markdown line is its own line element, a top-level block of
 * the region (`data-block="paragraph"`).
 */
function renderLines(ctx, nodes) {
  return nodes
    .map((node) =>
      node?.type === "markdown"
        ? markTags(ctx, node.text)
            .split("\n")
            .filter((line) => line.trim())
            .map(
              (line) =>
                `<div data-line="true" data-block="paragraph">${rebuildHtml(ctx, line, true, false, ctx.customColours)}</div>`,
            )
            .join("")
        : renderNode(ctx, node, true),
    )
    .join("");
}

/**
 * DG-418 (RS-36 B4): every icon reference `renderSlide` will ask `icon(ref)` for in `tree` (a
 * slide node, a deck or a whole compiled tree): the icons of primitives and parts (`"icon"`) and
 * the icon spans of free slide HTML (`data-icon`, written by the sanitizer in double quotes).
 * Hosts read these before rendering; an icon they never read draws as missing.
 */
export function slideIconRefs(tree) {
  const text = JSON.stringify(tree ?? null);
  const refs = new Set();
  for (const m of text.matchAll(/"icon":"([^"\\]+)"/g)) refs.add(m[1]);
  for (const m of text.matchAll(/data-icon=\\"([^"\\]+)\\"/g)) refs.add(m[1]);
  return [...refs];
}

/**
 * One slide's markup.
 *
 * `slide`: a `slide` node of the compiled tree. `manifest`: the validated template manifest.
 * `options`:
 * - `resolve(ref)`: a URL for `design/<slug>` and `asset:<id>` (artwork, images, logos), or null;
 *   only `http(s):`, root-relative, `blob:` and `data:image/…` URLs are used.
 * - `icon(ref)`: the catalog SVG text of `set/name`, or null; inlined by story-icons.mjs.
 * - `number`: the page number shown in the page-number zone (string or number), or null.
 * - `confidentiality`: the text of the confidentiality zone when the slide carries no `stamp`
 *   (DG-386: the compiler writes the story's front matter `stamp` onto every slide), or null.
 * - `footnote`: the presentation-wide footnote when the slide sets none.
 * - `embed(node)`: trusted markup for an embed node (DG-223's live embeds), or null for the
 *   static placeholder.
 * - `annotate(node)`: extra `data-*` attributes and a `class` list for a node (DG-223 maps
 *   `data-reveal`/`data-only` to reveal fragments here), or null.
 * - `omitInternal`: drop `:::internal` blocks (customer audiences). `iconCache`: a Map shared
 *   between slides. `vocabulary`: a precomputed `templateVocabulary(manifest)`.
 */
export function renderSlide(slide, manifest, options = {}) {
  const ctx = context(manifest, options);
  ctx.customColours = slideAllowsColours(slide);
  const layoutId = NAME.test(String(slide?.layout)) ? slide.layout : null;
  const layout = (layoutId && manifest.layouts?.[layoutId]) || null;
  const surfaces = layout?.surfaces ?? (layout ? [layout.surface] : []);
  const surface =
    (surfaces.includes(slide?.surface) && slide.surface) ||
    layout?.surface ||
    manifest.defaultSurface;
  const surfaceClass = [`pr-surface-${surface}`, `pr-fill-${surface}`].find(
    (c) => ctx.issued.has(c),
  );
  const classes = ["pr-slide", ...(surfaceClass ? [surfaceClass] : [])];

  // Layout artwork: the slide's choice when the layout offers it or kept it for the stories that
  // name it, else the first variant.
  const variants = layout?.artwork ?? [];
  const artworkId =
    variants.includes(slide?.artwork) ||
    (layout?.retiredArtwork ?? []).includes(slide?.artwork)
      ? slide.artwork
      : variants[0];
  const byName = new Map(
    (Array.isArray(slide?.regions) ? slide.regions : []).map((r) => [
      r.name,
      r.nodes,
    ]),
  );
  // The art's way clear of a customer logo, a fade or a move: only a slide that has one draws it.
  const hasLogo = byName.get(CUSTOMER_LOGO)?.length;
  const logoCover =
    hasLogo && customerLogoCover(layout, manifest.artwork?.[artworkId])
      ? "<div data-artwork-cover></div>"
      : "";
  const logoShift =
    hasLogo && customerLogoShift(layout, manifest.artwork?.[artworkId])
      ? " data-clear-of-logo"
      : "";
  const art = artworkId
    ? `<div data-layer="artwork"${logoShift}>${renderArtwork(ctx, artworkId)}${logoCover}</div>`
    : "";

  let regions = "";
  for (const [name, def] of Object.entries(layout?.regions ?? {})) {
    const nodes = byName.get(name) ?? [];
    if (!nodes.length) continue;
    const body =
      def.type === "lines"
        ? renderLines(ctx, nodes)
        : renderNodes(ctx, nodes, true);
    regions += `<div${attr("data-region", name)}${attr("data-type", def.type)}${def.positionable ? attr("data-positionable", "true") : ""}>${body}</div>`;
  }

  regions = fillLegends(regions);

  // Template part HTML (decorations), rebuilt like custom HTML.
  const partHtml = layoutId && manifest.parts?.[layoutId]?.html;
  const decoration = partHtml
    ? // The design's own HTML is no text of the story: both cleaners keep it on brand (DG-610).
      `<div data-layer="part">${rebuildHtml(ctx, sanitizeHtml(partHtml, { vocabulary: { pattern: /^(t-|u-|ic-|pr-)[a-z0-9-]+$/, issued: ctx.issued } }).html, false)}</div>`
    : "";

  const footnote =
    typeof slide?.footnote === "string" ? slide.footnote : options.footnote;
  let fixed = "";
  for (const [zone, def] of Object.entries(fixedFor(manifest, layoutId))) {
    if (!NAME.test(zone)) continue;
    let inner = "";
    if (def.artwork) inner = renderArtwork(ctx, def.artwork);
    else if (def.logo)
      inner = renderArtwork(ctx, logoFor(def, manifest, surface));
    else if (def.text === "footnote") inner = escapeText(footnote ?? "");
    else if (def.text === "page-number")
      inner =
        options.number === null || options.number === undefined
          ? ""
          : escapeText(options.number);
    else if (def.text === "confidentiality")
      // DG-386: the story's stamp (front matter `stamp`, compiled onto every slide) first.
      inner = escapeText(
        typeof slide?.stamp === "string"
          ? slide.stamp
          : (options.confidentiality ?? ""),
      );
    fixed += `<div${attr("class", `pr-fixed-${zone}`)}${attr("data-zone", zone)}>${inner}</div>`;
  }

  const id =
    typeof slide?.id === "string" && NAME.test(slide.id) ? slide.id : null;
  return `<div${attr("class", classes.join(" "))}${attr("data-slide", id)}${attr("data-layout", layoutId)}${attr("data-surface", surface)}${attr("data-artwork", artworkId)}${annotation(ctx, slide).attrs}>${art}${regions}${decoration}${fixed}</div>`;
}

// ---- Stylesheet ---------------------------------------------------------------------------

/**
 * DG-421 (RS-36 B10): a layout whose `kicker` region sits below its `title` in the same column
 * (same left edge and width, starting at or below the title's box) flows the two: the title is
 * placed in the slide's flow at its own corner with its box height as the least it takes, and
 * the kicker follows it at the authored gap, so a title that wraps past its box pushes the
 * kicker down instead of running into it. A title that fits leaves both exactly where the
 * geometry puts them. Every other child of the slide is absolute, so nothing else moves; a slide
 * without a title keeps the kicker's absolute place (the rule needs the title before it).
 */
function titleKickerFlow(layout) {
  const title = layout?.regions?.title?.at;
  const kicker = layout?.regions?.kicker?.at;
  const finite = (at) =>
    at && ["x", "y", "w", "h"].every((k) => Number.isFinite(at[k]));
  if (!finite(title) || !finite(kicker)) return null;
  const gap = kicker.y - (title.y + title.h);
  if (kicker.x !== title.x || kicker.w !== title.w || gap < 0) return null;
  const flowed = (at, top) =>
    `position: relative; left: auto; top: auto; height: auto; min-height: ${at.h}px; margin: ${top}px 0 0 ${at.x}px;`;
  return { title: flowed(title, title.y), kicker: flowed(kicker, gap) };
}

const v = (role) => (role && NAME.test(role) ? `var(--pr-${role})` : "inherit");

/**
 * The CSS of the `layouts` layer: surfaces, region geometry and type, primitive looks, artwork
 * placement and the template's parts. Everything derives from the manifest; colours are role
 * variables only.
 */
export function rendererCss(manifest) {
  const scale = manifest.scale ?? {};
  const px = (step) =>
    Number.isFinite(scale[step]) ? `${scale[step]}px` : null;
  const weights = manifest.fonts?.weights ?? {};
  const bold = weights.bold ?? 600;
  const light = weights.light ?? 300;
  const medium = weights.medium ?? 500;
  const spacing = manifest.vocabulary?.spacing ?? {};
  const steps = Object.values(spacing)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const space = (n) => `${steps[Math.min(n, steps.length) - 1] ?? 8 * n}px`;
  const weightOf = (weight) => regionWeight(manifest, { weight });
  const radius = `${manifest.vocabulary?.panels?.card?.radius ?? 8}px`;
  const out = [];
  const rule = (selector, body) => out.push(`${selector} { ${body} }`);

  // Surfaces: background, ink, title and subtitle roles, icon roles.
  for (const id of Object.keys(manifest.surfaces ?? {})) {
    if (!NAME.test(id)) continue;
    const r = surfaceRoles(manifest, id);
    rule(
      `.pr-slide[data-surface="${id}"]`,
      `background-color: ${v(r.background)}; ${COVER_GROUND}: ${v(r.background)}; color: ${v(r.ink)}; --pr-r-title: ${v(r.title)}; --pr-r-subtitle: ${v(r.subtitle)}; --pr-icon-base: ${v(r.iconBase)}; --pr-icon-accent: ${v(r.iconAccent)};`,
    );
  }
  const keyPhrase = manifest.title?.keyPhrase ?? "accent";
  rule(".pr-slide", `line-height: ${LEADING.slide};`);
  rule(".pr-slide :where(h1, h2, h3, h4, p, ul, ol, figure)", "margin: 0;");
  rule(".pr-slide :where(ul, ol)", listRule(manifest));
  rule(".pr-slide a", `color: ${v("link")};`);
  rule('.pr-slide [data-mark="key-phrase"]', `color: ${v(keyPhrase)};`);
  // A surface where the template's key-phrase role does not hold says which role does.
  for (const id of Object.keys(manifest.surfaces ?? {})) {
    if (!NAME.test(id)) continue;
    const own = surfaceRoles(manifest, id).keyPhrase;
    if (own !== keyPhrase)
      rule(
        `.pr-slide[data-surface="${id}"] [data-mark="key-phrase"]`,
        `color: ${v(own)};`,
      );
  }
  rule('.pr-slide [data-mark="highlight"]', `color: ${v("highlight")};`);

  // Artwork: anchored to an edge (full height, natural width) or full-bleed, mirrored by flip.
  rule('.pr-slide [data-layer="artwork"]', ARTWORK_PLACEMENT.layer);
  rule(
    '.pr-slide [data-layer="part"]',
    "position: absolute; inset: 0; pointer-events: none;",
  );
  rule(".pr-slide [data-anchor]", ARTWORK_PLACEMENT.anchored);
  rule('.pr-slide [data-anchor="left"]', ARTWORK_PLACEMENT.left);
  rule('.pr-slide [data-anchor="right"]', ARTWORK_PLACEMENT.right);
  rule('.pr-slide [data-anchor="full"]', ARTWORK_PLACEMENT.full);
  rule('.pr-slide [data-flip="true"]', ARTWORK_PLACEMENT.flip);
  rule(".pr-slide span[data-anchor]", "width: 100%;");
  for (const [id, piece] of Object.entries(manifest.artwork ?? {})) {
    const shape = artworkShape(piece);
    if (NAME.test(id) && shape)
      rule(`.pr-slide img[data-artwork="${id}"]`, shape);
    const cover = footerCover(manifest, piece);
    if (NAME.test(id) && cover)
      rule(
        `.pr-slide[data-artwork="${id}"] [data-layer="artwork"]::after`,
        `content: ""; ${cover}`,
      );
  }
  for (const [id, layout] of Object.entries(manifest.layouts ?? {})) {
    if (!NAME.test(id)) continue;
    for (const name of [
      ...(layout.artwork ?? []),
      ...(layout.retiredArtwork ?? []),
    ]) {
      const cover = customerLogoCover(layout, manifest.artwork?.[name]);
      if (NAME.test(name) && cover)
        rule(
          `.pr-slide[data-layout="${id}"][data-artwork="${name}"] [data-artwork-cover]`,
          cover,
        );
      const shift = customerLogoShift(layout, manifest.artwork?.[name]);
      if (NAME.test(name) && shift)
        rule(
          `.pr-slide[data-layout="${id}"][data-artwork="${name}"] [data-clear-of-logo] img[data-artwork]`,
          shift,
        );
    }
  }
  rule(".pr-slide [data-zone]", `line-height: ${LEADING.fixed};`);
  for (const [zone, def] of Object.entries(manifest.fixed ?? {})) {
    if (!NAME.test(zone)) continue;
    if (def.text)
      rule(
        `.pr-fixed-${zone}`,
        `color: ${v("muted")}; line-height: ${def.h}px; white-space: nowrap; text-overflow: ellipsis;`,
      );
    if (def.text === "page-number")
      rule(`.pr-fixed-${zone}`, "text-align: right;");
    if (!def.text) continue;
    // A surface whose rules forbid muted takes its own ink.
    for (const id of Object.keys(manifest.surfaces ?? {})) {
      const colour = fixedLook(manifest, def, id).colour;
      if (NAME.test(id) && colour !== "muted")
        rule(
          `.pr-slide[data-surface="${id}"] .pr-fixed-${zone}`,
          `color: ${v(colour)};`,
        );
    }
  }

  // Regions: absolute, placed from the manifest geometry, typed from the scale.
  rule(
    ".pr-slide > [data-region]",
    "position: absolute; box-sizing: border-box; display: flex; flex-direction: column; min-width: 0;",
  );
  rule('.pr-slide > [data-region][data-type="blocks"]', `gap: ${space(3)};`);
  rule(
    '.pr-slide > [data-region][data-positionable="true"]',
    "display: block;",
  );
  rule(
    '.pr-slide > [data-region][data-type="image"] > figure, .pr-slide > [data-region][data-type="image"] img',
    "width: 100%; height: 100%;",
  );
  rule(
    '.pr-slide > [data-region][data-type="image"] img',
    "object-fit: cover; display: block;",
  );
  for (const [id, layout] of Object.entries(manifest.layouts ?? {})) {
    if (!NAME.test(id)) continue;
    for (const [name, region] of Object.entries(layout.regions ?? {})) {
      const fit = logoRegionFit(name, region, manifest.canvas?.width);
      if (NAME.test(name) && fit)
        rule(
          `.pr-slide[data-layout="${id}"] > [data-region="${name}"][data-type="image"] img`,
          fit,
        );
    }
  }
  rule(
    ".pr-slide [data-box]",
    "position: absolute; box-sizing: border-box; display: flex; flex-direction: column; overflow: visible;",
  );
  rule(".pr-slide :where(h1, h2)", "font-size: inherit; line-height: 1.15;");
  rule(
    '.pr-slide > [data-region][data-type="inline"]',
    `line-height: ${LEADING.inline};`,
  );
  if (px("body"))
    rule(
      '.pr-slide > [data-region][data-type="blocks"]',
      `font-size: ${px("body")};`,
    );
  for (const [id, layout] of Object.entries(manifest.layouts ?? {})) {
    if (!NAME.test(id)) continue;
    for (const [name, def] of Object.entries(layout.regions ?? {})) {
      if (!NAME.test(name) || !def.at) continue;
      const step = regionStep(name, def, layout, scale);
      const size = step && px(step) ? ` font-size: ${px(step)};` : "";
      rule(
        `.pr-slide[data-layout="${id}"] > [data-region="${name}"]`,
        `left: ${def.at.x}px; top: ${def.at.y}px; width: ${def.at.w}px; height: ${def.at.h}px;${size}`,
      );
    }
    const flow = titleKickerFlow(layout);
    if (flow) {
      rule(
        `.pr-slide[data-layout="${id}"] > [data-region="title"]`,
        flow.title,
      );
      rule(
        `.pr-slide[data-layout="${id}"] > [data-region="title"] ~ [data-region="kicker"]`,
        flow.kicker,
      );
    }
  }
  rule(
    '.pr-slide > [data-region="title"]',
    `color: var(--pr-r-title); font-weight: ${bold}; line-height: ${TITLE_LEADING};`,
  );
  rule(
    '.pr-slide > [data-region="subtitle"]',
    `color: var(--pr-r-subtitle); font-weight: ${light};`,
  );
  rule(
    '.pr-slide > [data-region="title"], .pr-slide > [data-region="subtitle"]',
    "justify-content: flex-start;",
  );
  // DG-429 (RS-37 F2): a region's own weight, ink and alignment from the design. The weight
  // reaches the heading the compiler makes inside a title or subtitle, which otherwise keeps the
  // browser's bold.
  for (const [id, layout] of Object.entries(manifest.layouts ?? {})) {
    if (!NAME.test(id)) continue;
    for (const [name, def] of Object.entries(layout.regions ?? {})) {
      const own = NAME.test(name) ? regionTypeCss(manifest, def) : "";
      if (!own) continue;
      const at = `.pr-slide[data-layout="${id}"] > [data-region="${name}"]`;
      rule(at, own);
      if (regionWeight(manifest, def) !== null)
        rule(`${at} > :is(h1, h2, h3)`, "font-weight: inherit;");
    }
  }

  // DG-421 (RS-36 B8): a Markdown table, ruled in the design's roles; an authored HTML table
  // (no data-table) keeps its own classes.
  rule(
    '.pr-slide table[data-table="markdown"]',
    "border-collapse: collapse; width: 100%;",
  );
  rule(
    '.pr-slide table[data-table="markdown"] :where(th, td)',
    `padding: ${space(1)} ${space(2)}; text-align: left; vertical-align: top; border-bottom: 1px solid ${v("muted")};`,
  );
  rule(
    '.pr-slide table[data-table="markdown"] th',
    `font-weight: ${medium}; color: var(--pr-r-title); border-bottom: 2px solid ${v("accent")};`,
  );
  tableCss(manifest, rule, { px, weightOf, space });
  rule(
    '.pr-slide table[data-table="markdown"] [data-align="center"]',
    "text-align: center;",
  );
  rule(
    '.pr-slide table[data-table="markdown"] [data-align="right"]',
    "text-align: right;",
  );

  // Primitives.
  rule(
    "[data-primitive]",
    `box-sizing: border-box; min-width: 0; display: flex; flex-direction: column; gap: ${space(2)};`,
  );
  rule(
    '[data-primitive] > [data-part="body"]',
    `display: flex; flex-direction: column; gap: ${space(2)}; min-width: 0;`,
  );
  rule(
    '[data-part="icon"]',
    `display: inline-flex; width: ${manifest.icons?.sizes?.md ?? 48}px; height: ${manifest.icons?.sizes?.md ?? 48}px; flex: none;`,
  );
  rule('[data-part="icon"] svg', "width: 100%; height: 100%;");
  // DG-418 (RS-36 B4): an icon placed in free HTML; its ic-* class (content layer) sizes it.
  rule(
    ".pr-slide span[data-icon]:not([data-part])",
    "display: inline-flex; flex: none; vertical-align: middle;",
  );
  rule(
    ".pr-slide span[data-icon]:not([data-part]) svg",
    "width: 100%; height: 100%;",
  );
  rule(
    '[data-primitive] img[data-missing], [data-primitive] [data-part="logo"]',
    `display: block; height: ${space(4)}; min-width: ${space(4)};`,
  );
  rule(
    '[data-primitive] :where([data-part="title"], [data-part="label"], [data-part="name"])',
    `font-weight: ${medium};`,
  );
  // Tones that are roles with a fill (vocabulary fills): filled panels with the fill's ink.
  const fills = manifest.vocabulary?.fills ?? {};
  const accentRoles = new Set(
    Object.values(manifest.surfaces ?? {})
      .map((s) => s.iconAccent)
      .filter(Boolean),
  );
  for (const [role, ink] of Object.entries(fills)) {
    if (!NAME.test(role)) continue;
    rule(
      `[data-primitive][data-tone="${role}"]`,
      `background-color: ${v(role)}; color: ${v(ink)}; --pr-icon-base: ${v(ink)};${accentRoles.has(role) ? ` --pr-icon-accent: ${v(ink)};` : ""}`,
    );
  }
  // Tones that name a surface (quote-panel `dark`): that surface's roles.
  for (const id of Object.keys(manifest.surfaces ?? {})) {
    if (!NAME.test(id) || fills[id]) continue;
    const r = surfaceRoles(manifest, id);
    rule(
      `[data-primitive][data-tone="${id}"]`,
      `background-color: ${v(r.background)}; color: ${v(r.ink)}; --pr-icon-base: ${v(r.iconBase)}; --pr-icon-accent: ${v(r.iconAccent)};`,
    );
  }
  rule(
    '[data-primitive][data-tone="neutral"]',
    `border: 2px solid ${v("muted")};`,
  );
  const panel = `padding: ${space(3)}; border-radius: ${radius};`;
  for (const id of ["card", "stat", "stat-card", "quote-panel", "callout"])
    rule(`[data-primitive="${id}"]`, panel);
  rule(
    '[data-primitive="card"] > [data-part="title"]',
    px("card-title") ? `font-size: ${px("card-title")};` : "",
  );
  rule(
    '[data-primitive="card"] > [data-part="body"]',
    px("card-body") ? `font-size: ${px("card-body")};` : "",
  );
  // Grids: `cols`/`columns` integer attributes and `ratio` enum values of the manifest.
  for (const [id, def] of Object.entries(manifest.primitives ?? {})) {
    if (!NAME.test(id)) continue;
    for (const [key, type] of Object.entries(def.attributes ?? {})) {
      if ((key === "cols" || key === "columns") && type.type === "int")
        for (let n = type.min ?? 1; n <= (type.max ?? 1); n += 1)
          rule(
            `[data-primitive="${id}"][data-${key}="${n}"] > [data-part="body"]`,
            `display: grid; grid-template-columns: repeat(${n}, minmax(0, 1fr)); gap: ${space(3)};`,
          );
      if (key === "ratio" && type.type === "enum")
        for (const value of type.values ?? [])
          if (RATIO.test(value))
            rule(
              `[data-primitive="${id}"][data-ratio="${value}"] > [data-part="body"]`,
              `display: grid; grid-template-columns: ${value
                .split(":")
                .map((n) => `minmax(0, ${n}fr)`)
                .join(" ")}; gap: ${space(4)};`,
            );
    }
  }
  rule(
    '[data-primitive="card-row"] > [data-part="band"], [data-primitive="band"]',
    `background-color: ${v("accent")}; color: ${v("ink-inverse")}; padding: ${space(2)} ${space(3)}; border-radius: ${radius}; text-align: center; font-weight: ${medium};`,
  );
  rule('[data-primitive="band"] > [data-part="text"]', "");
  rule(
    '[data-primitive="stat"], [data-primitive="stat-card"]',
    "align-items: flex-start;",
  );
  rule(
    '[data-part="value"]',
    `${px("stat") ? `font-size: ${px("stat")}; ` : ""}font-weight: ${bold}; line-height: 1;`,
  );
  rule(
    '[data-part="kicker"], [data-part="sublabel"], [data-part="role"], [data-part="date"]',
    px("small") ? `font-size: ${px("small")};` : "",
  );
  rule(
    '[data-primitive="stat-grid"] > [data-part="body"]',
    `display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); gap: ${space(3)};`,
  );
  rule(
    '[data-primitive="feature"]',
    "display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: " +
      space(3) +
      ";",
  );
  rule(
    '[data-primitive="feature"] > :not([data-part="icon"])',
    "grid-column: 2;",
  );
  rule(
    '[data-primitive="feature"] > [data-part="icon"]',
    "grid-row: 1 / span 2;",
  );
  rule(
    '[data-primitive="feature-list"] > [data-part="body"]',
    px("card-body") ? `font-size: ${px("card-body")};` : "",
  );
  rule(
    '[data-primitive="quote-panel"] > [data-part="body"]',
    px("body") ? `font-size: ${px("body")}; font-weight: ${light};` : "",
  );
  rule(
    '[data-primitive="comparison"]',
    `display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: ${space(2)} ${space(4)};`,
  );
  rule(
    '[data-primitive="comparison"] > [data-part="body"], [data-primitive="comparison"] > [data-part="highlight"]',
    "grid-column: 1 / -1;",
  );
  rule(
    '[data-primitive="comparison"] > [data-part="body"]',
    `display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: ${space(4)};`,
  );
  rule(
    '[data-primitive="comparison"] > [data-part="left"]',
    `color: ${v("contrast")}; font-weight: ${bold};`,
  );
  rule(
    '[data-primitive="comparison"] > [data-part="right"]',
    `color: ${v("accent")}; font-weight: ${bold};`,
  );
  rule(
    '[data-primitive="comparison"] > [data-part="highlight"]',
    `background-color: ${v("accent")}; color: ${v("ink-inverse")}; padding: ${space(2)} ${space(3)}; border-radius: ${radius}; text-align: center; font-weight: ${bold};`,
  );
  rule(
    '[data-primitive="side"]',
    `border-top: 2px solid ${v("muted")}; padding-top: ${space(2)};`,
  );
  rule(
    '[data-primitive="logo-grid"] > [data-part="logos"]',
    `display: grid; grid-template-columns: repeat(var(--pr-r-cols, 4), minmax(0, 1fr)); gap: ${space(3)}; align-items: center;`,
  );
  for (let n = 1; n <= 8; n += 1)
    rule(
      `[data-primitive="logo-grid"][data-cols="${n}"]`,
      `--pr-r-cols: ${n};`,
    );
  rule(
    '[data-primitive="logo-grid"] [data-part="logos"] img',
    `width: 100%; height: ${space(4)}; object-fit: contain;`,
  );
  rule(
    '[data-primitive="step-list"] > [data-part="body"]',
    `display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: ${space(3)}; counter-reset: pr-step;`,
  );
  rule(
    '[data-primitive="step-list"][data-direction="column"] > [data-part="body"]',
    "grid-auto-flow: row;",
  );
  rule(
    '[data-primitive="step"]',
    `counter-increment: pr-step; border-top: 4px solid ${v("accent")}; padding-top: ${space(2)};`,
  );
  rule(
    '[data-primitive="step"]::before',
    `content: counter(pr-step); color: ${v("accent")}; font-weight: ${bold};`,
  );
  rule(
    '[data-primitive="badge-list"] > [data-part="body"]',
    `display: flex; flex-direction: row; align-items: flex-start; gap: ${space(4)};`,
  );
  rule(
    '[data-primitive="badge-list"][data-separator="plus"] > [data-part="body"] > [data-primitive="badge"] + [data-primitive="badge"]::before',
    `content: "+"; position: absolute; left: -${space(4)}; top: 0; color: ${v("accent")}; font-weight: ${bold};`,
  );
  rule(
    '[data-primitive="badge"]',
    "position: relative; flex: 1 1 0; align-items: center; text-align: center;",
  );
  rule(
    '[data-primitive="badge"] > [data-part="icon"]',
    `width: ${manifest.icons?.sizes?.lg ?? 64}px; height: ${manifest.icons?.sizes?.lg ?? 64}px; padding: ${space(2)}; border: 2px solid var(--pr-icon-accent); border-radius: 50%;`,
  );
  rule(
    '[data-primitive="badge"] > [data-part="label"]',
    "display: none; text-transform: uppercase;",
  );
  rule(
    '[data-primitive="badge-list"][data-labels="true"] [data-primitive="badge"] > [data-part="label"]',
    "display: block;",
  );
  rule(
    '[data-primitive="badge"] > [data-part="text"], [data-primitive="step"] > [data-part="body"], [data-primitive="milestone"] > [data-part="body"]',
    px("card-body") ? `font-size: ${px("card-body")};` : "",
  );
  rule(
    '[data-primitive="timeline"] > [data-part="body"]',
    `display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: ${space(3)}; border-top: 4px solid ${v("muted")}; padding-top: ${space(3)};`,
  );
  rule(
    '[data-primitive="milestone"] > [data-part="date"]',
    `color: ${v("accent")}; font-weight: ${bold};`,
  );
  rule('[data-primitive="column"]', "justify-content: flex-start;");
  rule(
    '[data-primitive="callout"]',
    `border-left: ${space(1)} solid ${v("accent")}; flex-direction: row; align-items: flex-start;`,
  );
  rule(
    "[data-embed]",
    `box-sizing: border-box; display: flex; align-items: center; justify-content: center; min-height: ${space(4)}; border: 2px dashed ${v("muted")};`,
  );
  rule('[data-embed="image"]', "border: none;");
  rule("[data-embed] img", "width: 100%; height: 100%; object-fit: contain;");
  looksCss(manifest, rule, { px, weightOf, space, bold });

  // The template's inline parts: a layout's CSS applies only to that layout.
  const parts = [];
  for (const [id, part] of Object.entries(manifest.parts ?? {})) {
    if (!NAME.test(id) || typeof part?.css !== "string" || !part.css.trim())
      continue;
    parts.push(
      id === "master"
        ? `.pr-slide {\n${part.css.trim()}\n}`
        : `.pr-slide[data-layout="${id}"] {\n${part.css.trim()}\n}`,
    );
  }
  return [...out.filter((line) => !line.endsWith("{  }")), ...parts].join("\n");
}

/**
 * DG-431 (RS-37 T): the design's table styling (`vocabulary.table`), after the engine's table
 * rules so it wins; nothing without it.
 */
function tableCss(manifest, rule, { px, weightOf, space }) {
  const table = manifest.vocabulary?.table;
  if (!table || typeof table !== "object") return;
  const at = '.pr-slide table[data-table="markdown"]';
  const weight = (w) =>
    weightOf(w) === null ? "" : ` font-weight: ${weightOf(w)};`;
  const ink = (name) => (NAME.test(name ?? "") ? ` color: ${v(name)};` : "");
  const fill = (name) =>
    NAME.test(name ?? "") ? ` background-color: ${v(name)};` : "";
  if (px(table.scale)) rule(at, `font-size: ${px(table.scale)};`);
  const cell = [
    Number.isInteger(table.padding)
      ? `padding-top: ${space(table.padding)}; padding-bottom: ${space(table.padding)};`
      : "",
    table.valign === "middle" ? "vertical-align: middle;" : "",
  ].filter(Boolean);
  if (cell.length) rule(`${at} :is(th, td)`, cell.join(" "));
  if (NAME.test(table.rule ?? ""))
    rule(`${at} :is(th, td)`, `border-bottom-color: ${v(table.rule)};`);
  if (table.header)
    rule(
      `${at} th`,
      `${fill(table.header.fill)}${ink(table.header.ink)}${weight(table.header.weight)}`.trim(),
    );
  if (table.body) rule(`${at} td`, weight(table.body.weight).trim());
  if (NAME.test(table.stripe ?? ""))
    rule(`${at} tbody tr:nth-child(even)`, fill(table.stripe).trim());
  if (table.firstColumn)
    rule(
      `${at} tbody td:first-child`,
      `${weight(table.firstColumn.weight)}${ink(table.firstColumn.ink)}`.trim(),
    );
  if (px(table.note))
    rule(`${at} + p`, `font-size: ${px(table.note)}; margin-top: 8px;`);
}

/**
 * DG-431 (RS-37 L): the CSS of every primitive look, `[data-primitive="<id>"][data-look="<name>"]`,
 * printed after the engine's primitive rules (a look wins over a tone at the same specificity).
 * A callout or band that declares a `kicker` puts it above the body; nothing for a design
 * without looks or kickers.
 */
function looksCss(manifest, rule, { px, weightOf, space, bold }) {
  const sizes = manifest.icons?.sizes ?? {};
  const token = (name) => (NAME.test(name ?? "") ? v(name) : null);
  if (manifest.primitives?.callout?.attributes?.kicker) {
    const at = '[data-primitive="callout"]:has(> [data-part="kicker"])';
    rule(
      at,
      `display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: ${space(2)}; row-gap: ${space(1)}; align-items: start;`,
    );
    rule(`${at} > *`, "grid-column: 1 / -1;");
    rule(`${at} > [data-part="icon"]`, "grid-column: 1; grid-row: 1 / span 2;");
    rule(`${at} > [data-part="icon"] ~ *`, "grid-column: 2;");
  }
  for (const id of ["callout", "band"])
    if (manifest.primitives?.[id]?.attributes?.kicker)
      rule(
        `[data-primitive="${id}"] > [data-part="kicker"]`,
        `font-weight: ${bold};`,
      );
  for (const [id, def] of Object.entries(manifest.primitives ?? {})) {
    if (!NAME.test(id) || !def?.looks) continue;
    for (const [name, look] of Object.entries(def.looks)) {
      if (!NAME.test(name) || !look) continue;
      const at = `[data-primitive="${id}"][data-look="${name}"]`;
      const own = [];
      if (token(look.fill)) own.push(`background-color: ${token(look.fill)};`);
      if (token(look.ink))
        own.push(
          `color: ${token(look.ink)}; --pr-icon-base: ${token(look.ink)};`,
        );
      if (look.border === "none") own.push("border: none;");
      else if (token(look.border))
        own.push(`border: 1px solid ${token(look.border)};`);
      if (Number.isInteger(look.radius))
        own.push(`border-radius: ${look.radius}px;`);
      if (px(look.bodyScale)) own.push(`font-size: ${px(look.bodyScale)};`);
      if (look.icon === "inline")
        own.push(
          `display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; column-gap: ${space(2)}; row-gap: ${space(2)};`,
        );
      if (own.length) rule(at, own.join(" "));
      if (look.icon === "inline") {
        rule(`${at} > *`, "grid-column: 1 / -1;");
        rule(`${at} > [data-part="icon"]`, "grid-column: 1;");
        rule(
          `${at} > [data-part="icon"] + [data-part="title"]`,
          "grid-column: 2;",
        );
      }
      const title = [
        token(look.titleInk) ? `color: ${token(look.titleInk)};` : "",
        weightOf(look.titleWeight) === null
          ? ""
          : `font-weight: ${weightOf(look.titleWeight)};`,
        px(look.titleScale) ? `font-size: ${px(look.titleScale)};` : "",
      ].filter(Boolean);
      if (title.length) rule(`${at} > [data-part="title"]`, title.join(" "));
      if (token(look.marker))
        rule(
          `${at} > [data-part="title"]::before`,
          `content: ""; display: inline-block; width: 0.55em; height: 0.55em; margin-right: 0.45em; border-radius: 50%; vertical-align: 0.08em; background-color: ${token(look.marker)};`,
        );
      const body = [
        weightOf(look.bodyWeight) === null
          ? ""
          : `font-weight: ${weightOf(look.bodyWeight)};`,
        px(look.bodyScale) ? `font-size: ${px(look.bodyScale)};` : "",
      ].filter(Boolean);
      if (body.length) rule(`${at} > [data-part="body"]`, body.join(" "));
      if (Number.isFinite(sizes[look.iconSize]))
        rule(
          `${at} > [data-part="icon"]`,
          `width: ${sizes[look.iconSize]}px; height: ${sizes[look.iconSize]}px;`,
        );
      if (token(look.kickerInk))
        rule(
          `${at} > [data-part="kicker"]`,
          `color: ${token(look.kickerInk)};`,
        );
      if (look.fit === "box")
        rule(
          `[data-box] > ${at}`,
          "flex: 1 1 auto; min-height: 0; align-content: start;",
        );
      if (look.header === "chevron")
        chevronCss(rule, at, look, { token, space, bold });
    }
  }
}

/**
 * DG-431 (RS-37 L): a look whose children's titles are filled chevron headers in a row. Each
 * child is a grid: its `::before` is the chevron behind the title and the date, its `::after` the
 * panel (fill, the look's border and radius) behind the icon and body, a spacing step below it.
 */
function chevronCss(rule, at, look, { token, space, bold }) {
  const child = `${at} > [data-part="body"] > [data-primitive]`;
  const tip = space(4);
  const ink = token(look.headerInk) ? ` color: ${token(look.headerInk)};` : "";
  rule(`${at} > [data-part="body"]`, `gap: ${space(3)}; flex: 1 1 auto;`);
  if (token(look.border) || Number.isInteger(look.radius))
    rule(at, "border: none; border-radius: 0;");
  rule(
    child,
    `display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto ${space(1)} auto 1fr; border-top: none; padding-top: 0; gap: 0; counter-increment: none;`,
  );
  rule(
    `${child}::before`,
    [
      'content: ""; grid-row: 1 / 3; grid-column: 1;',
      token(look.headerFill)
        ? `background-color: ${token(look.headerFill)};`
        : "",
      `clip-path: polygon(0 0, calc(100% - ${tip}) 0, 100% 50%, calc(100% - ${tip}) 100%, 0 100%);`,
    ]
      .filter(Boolean)
      .join(" "),
  );
  rule(
    `${child} > [data-part="title"]`,
    `grid-row: 1; grid-column: 1; position: relative; font-weight: ${bold}; padding: ${space(2)} calc(${tip} + ${space(1)}) ${space(2)} ${space(2)};${ink}`,
  );
  rule(
    `${child}:has(> [data-part="date"]) > [data-part="title"]`,
    "padding-bottom: 0;",
  );
  rule(
    `${child} > [data-part="date"]`,
    `grid-row: 2; grid-column: 1; position: relative; padding: 0 calc(${tip} + ${space(1)}) ${space(2)} ${space(2)};${ink}`,
  );
  if (token(look.lastFill))
    rule(
      `${child}:last-child::before`,
      `background-color: ${token(look.lastFill)};`,
    );
  rule(
    `${child}::after`,
    [
      'content: ""; grid-row: 4 / 6; grid-column: 1;',
      token(look.bodyFill) ? `background-color: ${token(look.bodyFill)};` : "",
      token(look.border) ? `border: 1px solid ${token(look.border)};` : "",
      Number.isInteger(look.radius) ? `border-radius: ${look.radius}px;` : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
  rule(
    `${child} > [data-part="icon"]`,
    `grid-row: 4; grid-column: 1; position: relative; margin: ${space(2)} ${space(2)} 0;`,
  );
  rule(
    `${child} > [data-part="body"]`,
    `grid-row: 5; grid-column: 1; position: relative; padding: ${space(2)};${token(look.bodyInk) ? ` color: ${token(look.bodyInk)};` : ""}`,
  );
}

/**
 * The whole stylesheet of slides rendered by `renderSlide`: the layer order, engine CSS, tokens,
 * base, the generated vocabulary (content), `rendererCss` (layouts) and the fixed zones. Throws
 * when a template part could escape its layer (story-stylesheet.mjs `assertContained`).
 */
export function presentationStylesheet(
  manifest,
  { engine = [], base = "" } = {},
) {
  const vocabulary = templateVocabulary(manifest);
  return buildStylesheet(manifest, {
    vocabulary: vocabulary?.css ?? "",
    engine,
    base,
    layouts: rendererCss(manifest),
  });
}

/**
 * A self-contained static page: the stylesheet inline and the slides one after another. The page
 * carries no script and a content security policy that allows none; images only from `data:`,
 * `blob:`, the same origin and https.
 */
export function slideDocument({ stylesheet, slides, title = "", lang = "en" }) {
  const css = String(stylesheet ?? "").replace(/<\/style/gi, "<\\/style");
  return `<!doctype html>
<html${attr("lang", lang)}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: https: 'self'; style-src 'unsafe-inline'; font-src data: 'self'">
<meta name="viewport" content="width=1920">
<title>${escapeHtml(title)}</title>
<style>
${css}
</style>
</head>
<body>
${(Array.isArray(slides) ? slides : []).join("\n")}
</body>
</html>
`;
}
