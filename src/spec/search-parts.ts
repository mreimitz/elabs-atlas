/**
 * DG-479 (RS-38 contract 1, section 2 and rules R1 to R5): the parts of one revision's source,
 * the rows the hosted search's part index stores (`document_search_parts`, migration 111) and
 * the text its document vectors hold. Pure and React-free, tolerant by design (R5): any text
 * yields parts, a source that does not parse yields none, and nothing throws.
 *
 * A part is one thing a reader names inside a document, read with DG-478's field rules
 * (search-fields.ts, markdown-search-fields.ts, story-search-fields.ts):
 *
 * | kind | parts, in document order |
 * | diagram (and any YAML kind without its own reader) | `root` (the root description, when it has one), then every `element` (any object with an id, title, subtitle, description, icon, ref or component, at any depth), `flow` (a flow with a label or description) and `step` (a story step) |
 * | `doc` | the `lead` (text before the first heading, when there is any), then one `section` per heading |
 * | `story` | one `slide` per slide, then each `scene`, `section` and `route` of the front matter's `story` |
 * | `product`, `project`, `image`, `chart` (DG-554), `table` (DG-584) | one `card` |
 * | `whiteboard` (DG-533) | one `element` per frame and layout, one `step` per step, one `element` without an id per named area, then one `element` per other object with words (`whiteboardTextItems`) |
 *
 * Each part has its `type`, its `id` as written in the source (null when it has none; a card
 * has none), its `label` (what a reader calls it), its `identifiers` (its id and references,
 * joined by a space) and its `body` (its text, blocks joined by a newline). Text is kept as
 * written (R3, R4: a `{{placeholder}}` is text); Markdown marks are reduced to their words as
 * DG-478 reads them. Folding is the index's job (`normalizeText`), not this module's.
 *
 * R1: a body longer than `SEARCH_PART_BODY_MAX` characters is cut into several rows at block
 * boundaries (a block longer than a row at a space), each row carrying the part's type, id,
 * label and identifiers. A label or identifiers longer than that is cut to it.
 * R2: at most `SEARCH_PART_ROWS_MAX` rows. Every row past it joins the last kept row of its type
 * (or the last kept row): its label (for the first row of its part) and body are added to that
 * row's body, its identifiers to that row's identifiers, and the source is `truncated`.
 */
import { parseDocument } from "yaml";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { slideShownName } from "../../server/managed/story-slide-name.mjs";
import { ARROW_RE } from "./dialect/ids";
import { MARKDOWN_KIND, markdownSearchFields } from "./markdown-search-fields";
import {
  asString,
  CHART_KIND,
  chartSearchFields,
  FORM_KIND,
  imageSearchFields,
  productSearchFields,
  projectSearchFields,
  searchFieldsOfStory,
  searchFieldsOfYaml,
  searchIndexTextOfFields,
  TABLE_KIND,
  tableSearchFields,
  WORKBOOK_KIND,
  workbookSearchFields,
  WHITEBOARD_KIND,
  whiteboardTextItems,
  type IndexedBox,
} from "./search-fields";
import {
  STORY_KIND,
  storySearchSourceOfParsed,
  storySlideLines,
  type ParsedStory,
} from "./story-search-fields";

/** What a part is (contract 1 section 2; `document_search_parts.part_type`). */
export type SearchPartType =
  | "element"
  | "flow"
  | "step"
  | "root"
  | "section"
  | "lead"
  | "slide"
  | "scene"
  | "route"
  | "card";

/** One stored part row. `ordinal` is its position among the source's rows, from 0. */
export interface SearchPart {
  type: SearchPartType;
  id: string | null;
  ordinal: number;
  label: string;
  identifiers: string;
  body: string;
}

/** R1: the most characters of body (and of label or identifiers) one row holds. */
export const SEARCH_PART_BODY_MAX = 1200;
/** R2: the most rows one source keeps. */
export const SEARCH_PART_ROWS_MAX = 2000;
/** How deep a YAML source is walked; deeper objects add nothing (R5). */
const MAX_DEPTH = 64;

/** A part before R1 and R2: its body as blocks. */
interface RawPart {
  type: SearchPartType;
  id: string | null;
  label: string;
  identifiers: string[];
  blocks: string[];
}

type YamlMap = Record<string, unknown>;

function asMap(value: unknown): YamlMap | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as YamlMap)
    : undefined;
}

/** A scalar as text, or undefined (objects, arrays, null and blanks have none). */
function scalarText(value: unknown): string | undefined {
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return asString(value);
}

function texts(...values: unknown[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const text = asString(value);
    if (text !== undefined) out.push(text.trim());
  }
  return out;
}

/** The last segment of a reference (`catalog/aws/networking/api-gateway` reads `api-gateway`). */
function refName(value: unknown): string {
  const text = asString(value)?.trim();
  return text ? (text.split("/").filter(Boolean).at(-1) ?? "") : "";
}

/** The keys that make an object a box (search-fields.ts `BOX_KEYS`). */
const BOX_KEYS = [
  "id",
  "title",
  "subtitle",
  "description",
  "icon",
  "ref",
  "component",
] as const;

function isBox(map: YamlMap): boolean {
  return BOX_KEYS.some((key) => asString(map[key]) !== undefined);
}

/** An element: a node, a zone, a v1 reference, or any other object naming a box. */
function elementOf(map: YamlMap, skipDescription = false): RawPart {
  const badges = Array.isArray(map.badges) ? map.badges : [];
  return {
    type: "element",
    id: asString(map.id)?.trim() ?? null,
    label:
      asString(map.title)?.trim() || refName(map.ref) || refName(map.component),
    identifiers: texts(map.id, map.ref, map.component, map.icon),
    blocks: texts(
      map.subtitle,
      skipDescription ? undefined : map.description,
      map.badge,
      ...badges,
    ),
  };
}

/** The first sentence of a text (a step without a title is called by it). */
function firstSentence(text: string): string {
  const trimmed = text.trim();
  return /^[\s\S]*?[.!?](?=\s|$)/.exec(trimmed)?.[0] ?? trimmed;
}

class YamlWalk {
  readonly parts: RawPart[] = [];
  private readonly seen = new WeakSet<object>();

  /** Every element anywhere under `value`; `depth` 0 is the root (never a box itself). */
  walk(value: unknown, depth: number): void {
    if (depth > MAX_DEPTH || value === null || typeof value !== "object")
      return;
    if (this.seen.has(value)) return;
    this.seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) this.walk(item, depth);
      return;
    }
    const map = value as YamlMap;
    if (depth > 0 && isBox(map)) this.parts.push(elementOf(map));
    for (const child of Object.values(map)) this.walk(child, depth + 1);
  }

  /** A flow item: a flow part when it is a flow in a written form, else walked. */
  flow(item: unknown): void {
    const map = asMap(item);
    if (!map) return this.walk(item, 2);
    let ends: string | undefined;
    let ids: string[] = [];
    let label: string | undefined;
    let description: string | undefined;
    const from = asString(map.from)?.trim();
    const to = asString(map.to)?.trim();
    if (from !== undefined && to !== undefined) {
      ends = `${from} -> ${to}`;
      ids = [from, to];
      label = scalarText(map.label);
      description = asString(map.description);
    } else {
      const keys = Object.keys(map);
      const arrow = keys.length === 1 ? ARROW_RE.exec(keys[0]!) : null;
      if (arrow) {
        ends = `${arrow[1]} ${arrow[2]} ${arrow[3]}`;
        ids = [arrow[1]!, arrow[3]!];
        const value = map[keys[0]!];
        const options = asMap(value);
        label = scalarText(options ? options.label : value);
        description = asString(options?.description);
      }
    }
    if (ends === undefined) return this.walk(item, 2);
    if (label === undefined && description === undefined) return;
    this.parts.push({
      type: "flow",
      id: ends,
      label: label?.trim() ?? "",
      identifiers: ids,
      blocks: texts(description),
    });
  }

  /** A diagram's `story`: its own box, one step part per step, anything else walked. */
  story(story: YamlMap): void {
    this.seen.add(story);
    if (isBox(story)) this.parts.push(elementOf(story));
    for (const [key, child] of Object.entries(story)) {
      if (key !== "steps" || !Array.isArray(child)) {
        this.walk(child, 2);
        continue;
      }
      for (const step of child) {
        const map = asMap(step);
        if (!map) {
          this.walk(step, 2);
          continue;
        }
        this.seen.add(map);
        const text = asString(map.text);
        if (isBox(map) || text !== undefined)
          this.parts.push({
            type: "step",
            id: asString(map.id)?.trim() ?? null,
            label:
              asString(map.title)?.trim() ||
              (text === undefined ? "" : firstSentence(text)),
            identifiers: texts(map.id, map.ref, map.component, map.icon),
            blocks: texts(map.subtitle, map.description, text),
          });
        for (const grandchild of Object.values(map)) this.walk(grandchild, 3);
      }
    }
  }
}

/** A YAML diagram's (or any other YAML kind's) parts. */
function diagramParts(root: YamlMap): RawPart[] {
  const walk = new YamlWalk();
  walk.parts.push({
    type: "root",
    id: null,
    label: "",
    identifiers: [],
    blocks: [],
  });
  const component = asMap(root.component);
  const description =
    asString(root.description) ?? asString(component?.description);
  for (const [key, value] of Object.entries(root)) {
    if (key === "title" || key === "description") continue;
    const map = asMap(value);
    if (key === "story" && map) walk.story(map);
    else if (key === "flows" && Array.isArray(value))
      for (const item of value) walk.flow(item);
    else if (
      key === "component" &&
      map &&
      asString(root.description) === undefined &&
      asString(map.description) !== undefined
    ) {
      // A component's own description is the root's; the rest of its box is an element.
      walk.parts.push(elementOf(map, true));
      for (const child of Object.values(map)) walk.walk(child, 2);
    } else walk.walk(value, 1);
  }
  const [rootPart, ...rest] = walk.parts;
  const elements = rest.filter(
    (part) =>
      part.type !== "element" ||
      part.id !== null ||
      part.label !== "" ||
      part.identifiers.length > 0 ||
      part.blocks.length > 0,
  );
  if (description === undefined) return elements;
  rootPart!.blocks = [description.trim()];
  return [rootPart!, ...elements];
}

/** A Markdown document's lead and sections, from its `markdownSearchFields` boxes. */
function docParts(boxes: readonly IndexedBox[]): RawPart[] {
  const lead: RawPart = {
    type: "lead",
    id: null,
    label: "",
    identifiers: [],
    blocks: [],
  };
  const parts: RawPart[] = [lead];
  let current = lead;
  for (const box of boxes) {
    if (box.title !== undefined || box.id !== undefined) {
      current = {
        type: "section",
        id: box.id ?? null,
        label: box.title ?? "",
        identifiers: texts(box.id),
        blocks: [],
      };
      parts.push(current);
    } else if (box.description !== undefined)
      current.blocks.push(box.description);
  }
  return lead.blocks.length > 0 ? parts : parts.slice(1);
}

/** A story's slides, then its front matter's scenes, sections and routes. */
function storyParts(parsed: ParsedStory): RawPart[] {
  const parts: RawPart[] = parsed.slides.map((slide) => ({
    type: "slide",
    id: slide.attributes.id?.trim() || null,
    label: slideShownName(slide),
    identifiers: texts(slide.attributes.id),
    blocks: storySlideLines(slide),
  }));
  const story = asMap(asMap(parsed.frontMatter?.data)?.story);
  const each = (key: string, read: (map: YamlMap) => RawPart) => {
    const list = story?.[key];
    if (Array.isArray(list))
      for (const item of list) {
        const map = asMap(item);
        if (map) parts.push(read(map));
      }
  };
  const named = (type: SearchPartType, map: YamlMap, ...ids: unknown[]) => ({
    type,
    id: asString(map.id)?.trim() ?? null,
    label: asString(map.title)?.trim() ?? "",
    identifiers: texts(map.id, ...ids),
  });
  each("scenes", (map) => ({
    ...named("scene", map, map.ref),
    blocks: texts(map.explanation),
  }));
  each("sections", (map) => ({ ...named("section", map), blocks: [] }));
  each("routes", (map) => ({
    ...named("route", map),
    blocks: texts(map.audience),
  }));
  return parts;
}

/**
 * DG-533: a whiteboard's parts (`whiteboardTextItems`, in its order). An object or step part's
 * id is its board ID, so the hit's link opens that object or step (search-query.mjs `partLink`);
 * an area's part has no id (its link names the area by name, which a part row does not keep),
 * so it opens the board. A part without a label is called by its text's first sentence.
 */
function whiteboardParts(root: YamlMap): RawPart[] {
  return whiteboardTextItems(root).map((item) => ({
    type: item.role === "step" ? "step" : "element",
    id: item.role === "area" ? null : item.id,
    label: item.label || (item.text === "" ? "" : firstSentence(item.text)),
    identifiers: item.role === "area" ? [] : texts(item.id),
    blocks: texts(item.text),
  }));
}

const CARD_FIELDS: Record<string, (root: YamlMap) => string[]> = {
  product: productSearchFields,
  project: projectSearchFields,
};

/** The parts of `text` before R1 and R2. */
function rawParts(text: string, kind: string | undefined): RawPart[] {
  if (kind === MARKDOWN_KIND) return docParts(markdownSearchFields(text));
  if (kind === STORY_KIND) return storyParts(parsePresentation(text));
  return yamlParts(parseDocument(text).toJS(), kind);
}

/** The parts of a YAML source already parsed (`parseDocument(text).toJS()`). */
function yamlParts(parsed: unknown, kind: string | undefined): RawPart[] {
  const root = asMap(parsed);
  if (!root) return [];
  if (kind === WHITEBOARD_KIND) return whiteboardParts(root);
  // DG-590: no part, not even the title its text holds: the document's own title is found.
  if (kind === FORM_KIND) return [];
  if (
    kind === "image" ||
    kind === CHART_KIND ||
    kind === TABLE_KIND ||
    kind === WORKBOOK_KIND
  )
    return [
      {
        type: "card",
        id: null,
        label: asString(root.title)?.trim() ?? "",
        identifiers: [],
        blocks: (kind === "image"
          ? imageSearchFields
          : kind === TABLE_KIND
            ? tableSearchFields
            : kind === WORKBOOK_KIND
              ? workbookSearchFields
              : chartSearchFields)(root).map((field) => field.trim()),
      },
    ];
  const card =
    kind !== undefined && Object.hasOwn(CARD_FIELDS, kind)
      ? CARD_FIELDS[kind]
      : undefined;
  if (card)
    return [
      {
        type: "card",
        id: null,
        label: asString(root.name)?.trim() ?? "",
        identifiers: texts(root.slug),
        // The slug is the card's identifier, not its text.
        blocks: card({ ...root, slug: undefined }).map((field) => field.trim()),
      },
    ];
  return diagramParts(root);
}

/** `text` cut to `max` UTF-16 units, never inside a surrogate pair. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text[max - 1]!) ? max - 1 : max;
  return text.slice(0, end);
}

/** R1: a body's blocks packed into row bodies of at most `max` characters. */
function chunks(blocks: string[], max: number): string[] {
  const pieces: string[] = [];
  for (const block of blocks) {
    let rest = block;
    while (rest.length > max) {
      const space = rest.lastIndexOf(" ", max);
      const at = space > 0 ? space : cut(rest, max).length;
      pieces.push(rest.slice(0, at));
      rest = rest.slice(space > 0 ? at + 1 : at);
    }
    if (rest) pieces.push(rest);
  }
  const rows: string[] = [];
  let row = "";
  for (const piece of pieces) {
    if (row && row.length + 1 + piece.length > max) {
      rows.push(row);
      row = piece;
    } else row = row ? `${row}\n${piece}` : piece;
  }
  if (row || rows.length === 0) rows.push(row);
  return rows;
}

/**
 * The stored rows of `text` of stored kind `kind` (see the module comment) and whether R2 cut
 * any. Never throws: a source that cannot be read has no rows.
 */
export function searchPartRowsOfText(
  text: string,
  kind: string | undefined,
): { parts: SearchPart[]; truncated: boolean } {
  let raw: RawPart[];
  try {
    raw = rawParts(String(text ?? ""), kind);
  } catch {
    return { parts: [], truncated: false };
  }
  return rowsOf(raw);
}

/** R1 and R2: the stored rows of a source's parts, and whether R2 cut any. */
function rowsOf(raw: RawPart[]): { parts: SearchPart[]; truncated: boolean } {
  const parts: SearchPart[] = [];
  const lastOfType = new Map<SearchPartType, SearchPart>();
  let truncated = false;
  for (const part of raw) {
    const label = cut(part.label, SEARCH_PART_BODY_MAX);
    const identifiers = cut(part.identifiers.join(" "), SEARCH_PART_BODY_MAX);
    chunks(part.blocks, SEARCH_PART_BODY_MAX).forEach((body, index) => {
      if (parts.length < SEARCH_PART_ROWS_MAX) {
        const row: SearchPart = {
          type: part.type,
          id: part.id,
          ordinal: parts.length,
          label,
          identifiers,
          body,
        };
        parts.push(row);
        lastOfType.set(row.type, row);
        return;
      }
      truncated = true;
      const into = lastOfType.get(part.type) ?? parts.at(-1)!;
      const added = [index === 0 ? label : "", body].filter(Boolean);
      if (added.length > 0)
        into.body = [into.body, ...added].filter(Boolean).join("\n");
      if (index === 0 && identifiers)
        into.identifiers = [into.identifiers, identifiers]
          .filter(Boolean)
          .join(" ");
    });
  }
  return { parts, truncated };
}

/** `rawParts` of a step that may throw; a step that throws has no parts (R5). */
function tolerant(read: () => RawPart[]): RawPart[] {
  try {
    return read();
  } catch {
    return [];
  }
}

/**
 * What the search row's writer stores of `text` of stored kind `kind`, the source parsed once:
 * `bodyText`, exactly `searchIndexText(text, kind)`, and the part rows and mark, exactly
 * `searchPartRowsOfText(text, kind)`. Never throws.
 */
export function searchIndexOfText(
  text: string,
  kind: string | undefined,
): { bodyText: string; parts: SearchPart[]; truncated: boolean } {
  const source = String(text ?? "");
  const NONE = { description: "", boxes: [] };
  let fields: { description: string; boxes: IndexedBox[] };
  let raw: RawPart[];
  if (kind === MARKDOWN_KIND) {
    let boxes: IndexedBox[] | undefined;
    try {
      boxes = markdownSearchFields(source);
    } catch {
      boxes = undefined;
    }
    fields = boxes ? { description: "", boxes } : NONE;
    raw = boxes ? tolerant(() => docParts(boxes)) : [];
  } else if (kind === STORY_KIND) {
    let parsed: ParsedStory | undefined;
    try {
      parsed = parsePresentation(source);
    } catch {
      parsed = undefined;
    }
    fields = NONE;
    raw = [];
    if (parsed) {
      try {
        fields = searchFieldsOfStory(storySearchSourceOfParsed(parsed));
      } catch {
        fields = NONE;
      }
      raw = tolerant(() => storyParts(parsed));
    }
  } else {
    let parsed: unknown;
    let read = true;
    try {
      parsed = parseDocument(source).toJS();
    } catch {
      read = false;
    }
    fields = read ? searchFieldsOfYaml(parsed, kind) : NONE;
    raw = read ? tolerant(() => yamlParts(parsed, kind)) : [];
  }
  return { bodyText: searchIndexTextOfFields(fields), ...rowsOf(raw) };
}

/** The stored rows of `text` of stored kind `kind`; `searchPartRowsOfText` without the mark. */
export function searchPartsOfText(
  text: string,
  kind: string | undefined,
): SearchPart[] {
  return searchPartRowsOfText(text, kind).parts;
}
