/**
 * DG-111 step 6: the searchable fields of one Atlas document and the query matcher, shared by
 * the hosted browser and the managed
 * server's full-text search (through the private content engine). Pure and React-free: no
 * workspace, network or store access. A "box" is any object in the document carrying an `id`,
 * `title`, `subtitle`, `description`, `icon`, `ref` or `component` string, found by walking
 * every object generically, so every dialect (v0 zones/nodes, v1 `ref:`/`component:`) indexes.
 */
import { parseDocument } from "yaml";
import { ARROW_RE } from "./dialect/ids";
import { MARKDOWN_KIND, markdownSearchFields } from "./markdown-search-fields";
import { STORY_KIND, storySearchSource } from "./story-search-fields";

/** Any object in the document naming a box: a node, a zone, or (v1) a `ref:`/`component:`. */
export interface IndexedBox {
  id?: string;
  title?: string;
  subtitle?: string;
  description?: string;
  icon?: string;
  ref?: string;
  component?: string;
}

const BOX_KEYS = [
  "id",
  "title",
  "subtitle",
  "description",
  "icon",
  "ref",
  "component",
] as const;

export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function pickBox(obj: Record<string, unknown>): IndexedBox | undefined {
  const box: IndexedBox = {};
  for (const key of BOX_KEYS) {
    const value = asString(obj[key]);
    if (value !== undefined) box[key] = value;
  }
  return Object.keys(box).length > 0 ? box : undefined;
}

/**
 * Every box anywhere under `value` (any depth, any key name — `zones`, `nodes`, `children`,
 * or whatever a future dialect calls its list). `depth` starts at 1 so the root's own fields
 * (handled separately by the caller) are never picked up as a box.
 */
function walkBoxes(value: unknown, depth: number, boxes: IndexedBox[]): void {
  if (Array.isArray(value)) {
    for (const item of value) walkBoxes(item, depth, boxes);
    return;
  }
  if (value === null || typeof value !== "object") return;
  const obj = value as Record<string, unknown>;
  if (depth > 0) {
    const box = pickBox(obj);
    if (box) boxes.push(box);
  }
  for (const [key, child] of Object.entries(obj)) {
    if (depth === 0 && (key === "title" || key === "description")) continue;
    walkBoxes(child, depth + 1, boxes);
  }
}

function asMap(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * DG-478 (RS-38 finding F2): a diagram's `story` (dialect v1, Stories), walked as `walkBoxes`
 * walks it except that each step of `steps` is one box with its `id`, its `title` and its `text`
 * as the description (one box, so a step's title and text never count twice). A step that already
 * has a `description` keeps it, followed by its text. Anything of another shape is walked as
 * before.
 */
function storyBoxes(story: Record<string, unknown>, boxes: IndexedBox[]): void {
  const own = pickBox(story);
  if (own) boxes.push(own);
  for (const [key, child] of Object.entries(story)) {
    if (key !== "steps" || !Array.isArray(child)) {
      walkBoxes(child, 2, boxes);
      continue;
    }
    for (const step of child) {
      const map = asMap(step);
      if (!map) {
        walkBoxes(step, 2, boxes);
        continue;
      }
      const box = pickBox(map) ?? {};
      const text = asString(map.text);
      if (text !== undefined)
        box.description =
          box.description === undefined ? text : `${box.description}\n${text}`;
      if (Object.keys(box).length > 0) boxes.push(box);
      for (const grandchild of Object.values(map))
        walkBoxes(grandchild, 3, boxes);
    }
  }
}

/**
 * DG-478 (RS-38 finding F2): one box per labelled flow of `flows`, `id` `from->to` and `title`
 * the label, in the written forms of dialect v0 §5: `a -> b: label`, `a -> b: { label: … }`
 * (either with `<-` or `<->`) and `{ from, to, label }`. An unlabelled flow, a key that is no
 * arrow and an item of any other shape add nothing.
 */
function flowBoxes(flows: unknown, boxes: IndexedBox[]): void {
  if (!Array.isArray(flows)) return;
  for (const item of flows) {
    const map = asMap(item);
    if (!map) continue;
    let ends: [string, string] | undefined;
    let label: string | undefined;
    const from = asString(map.from);
    const to = asString(map.to);
    if (from !== undefined && to !== undefined) {
      ends = [from.trim(), to.trim()];
      label = scalarText(map.label);
    } else {
      const keys = Object.keys(map);
      const arrow = keys.length === 1 ? ARROW_RE.exec(keys[0]!) : null;
      if (arrow) {
        ends = [arrow[1]!, arrow[3]!];
        const value = map[keys[0]!];
        label = scalarText(asMap(value)?.label ?? value);
      }
    }
    if (ends && label !== undefined)
      boxes.push({ id: `${ends[0]}->${ends[1]}`, title: label });
  }
}

/**
 * The root description and every box of a parsed document root. DG-478: besides every object
 * naming a box, each story step (with its text) and each labelled flow is a box.
 */
export function searchFieldsOfRoot(root: Record<string, unknown>): {
  description: string;
  boxes: IndexedBox[];
} {
  const boxes: IndexedBox[] = [];
  const component =
    root.component && typeof root.component === "object"
      ? (root.component as Record<string, unknown>)
      : null;
  const description =
    asString(root.description) ?? asString(component?.description) ?? "";
  for (const [key, value] of Object.entries(root)) {
    if (key === "title" || key === "description") continue;
    const story = key === "story" ? asMap(value) : undefined;
    if (story) storyBoxes(story, boxes);
    else walkBoxes(value, 1, boxes);
    if (key === "flows") flowBoxes(value, boxes);
  }
  return { description, boxes };
}

/** A scalar as searchable text, or undefined (objects, arrays, null and blanks have none). */
function scalarText(value: unknown): string | undefined {
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return asString(value);
}

/**
 * DG-260 (RS-23 contract §10): the searchable fields of a project file besides its title (its
 * `name`, which is the document's title): `slug`, `summary`, `type`, `stage`, every tag, every
 * link label, and every attribute key and value. Read generically and tolerantly, as the rest
 * of this file: a key of the wrong shape adds nothing.
 */
export function projectSearchFields(root: Record<string, unknown>): string[] {
  const fields: string[] = [];
  const add = (value: unknown) => {
    const text = scalarText(value);
    if (text !== undefined) fields.push(text);
  };
  for (const key of ["slug", "summary", "type", "stage"]) add(root[key]);
  if (Array.isArray(root.tags)) root.tags.forEach(add);
  if (Array.isArray(root.links))
    for (const link of root.links)
      if (link !== null && typeof link === "object" && !Array.isArray(link))
        add((link as Record<string, unknown>).label);
  const attributes = root.attributes;
  if (
    attributes !== null &&
    typeof attributes === "object" &&
    !Array.isArray(attributes)
  )
    for (const [key, value] of Object.entries(attributes)) {
      add(key);
      if (Array.isArray(value)) value.forEach(add);
      else add(value);
    }
  return fields;
}

/**
 * DG-256 (RS-22 contract §7): the searchable fields of a product file besides its title (its
 * `name`, which is the document's title): `slug`, `summary`, every attribute key and value
 * (a list's items each), and every `people` category key. Never a person's subject and never an
 * id. Read tolerantly, as `projectSearchFields`.
 */
export function productSearchFields(root: Record<string, unknown>): string[] {
  const fields: string[] = [];
  const add = (value: unknown) => {
    const text = scalarText(value);
    if (text !== undefined) fields.push(text);
  };
  const map = (value: unknown): Record<string, unknown> | undefined =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  for (const key of ["slug", "summary"]) add(root[key]);
  for (const [key, value] of Object.entries(map(root.attributes) ?? {})) {
    add(key);
    if (Array.isArray(value)) value.forEach(add);
    else add(value);
  }
  for (const key of Object.keys(map(root.people) ?? {})) add(key);
  return fields;
}

/**
 * DG-478 (RS-38 contract 1 §2): the searchable fields of an Image asset descriptor (stored kind
 * `image`, server/managed/image-descriptor.mjs) besides its title: `alt`, `caption` and
 * `credit`, each a string. Never its `asset` content hash.
 */
export function imageSearchFields(root: Record<string, unknown>): string[] {
  const fields: string[] = [];
  for (const key of ["alt", "caption", "credit"]) {
    const text = asString(root[key]);
    if (text !== undefined) fields.push(text);
  }
  return fields;
}

/** DG-554: the stored kind of a chart (server/managed/asset-kinds.mjs). */
export const CHART_KIND = "chart";

/**
 * DG-554: the searchable fields of a chart (src/spec/chart-source.mjs) besides its title: the
 * authored headline, subheader and source line, then every column label. Never a data value, a
 * column key or a mark: a chart is found by what it says, not by its numbers.
 */
export function chartSearchFields(root: Record<string, unknown>): string[] {
  const fields: string[] = [];
  const text = asMap(root.text);
  for (const key of ["headline", "subheader", "source"]) {
    const words = asString(asMap(text?.[key])?.text);
    if (words !== undefined) fields.push(words);
  }
  const columns = asMap(root.data)?.columns;
  for (const column of Array.isArray(columns) ? columns : []) {
    const label = asString(asMap(column)?.label);
    if (label !== undefined) fields.push(label);
  }
  return fields;
}

/** DG-584: the stored kind of a table (server/managed/asset-kinds.mjs). */
export const TABLE_KIND = "table";

/**
 * DG-584: the searchable fields of a table definition (src/spec/table-source.mjs) besides its
 * title: what one row is, the table's sentence, each column's label and sentence, then each
 * view's name. Never a column key, a cell value or a row (rows live in the row store, never in
 * the source), and never the words of an `internal` column, which some readers do not see.
 */
export function tableSearchFields(root: Record<string, unknown>): string[] {
  const fields: string[] = [];
  for (const key of ["one", "about"]) {
    const words = asString(root[key]);
    if (words !== undefined) fields.push(words);
  }
  const columns = root.columns;
  for (const column of Array.isArray(columns) ? columns : []) {
    const entry = asMap(column);
    if (!entry || entry.internal === true) continue;
    for (const key of ["label", "about"]) {
      const words = asString(entry[key]);
      if (words !== undefined) fields.push(words);
    }
  }
  const views = root.views;
  for (const view of Array.isArray(views) ? views : []) {
    const name = asString(asMap(view)?.name);
    if (name !== undefined) fields.push(name);
  }
  return fields;
}

/** DG-587: the stored kind of a workbook (server/managed/asset-kinds.mjs). */
export const WORKBOOK_KIND = "workbook";

/** DG-587: a workbook is found by its title and by what it is for; its tables are found alone. */
export function workbookSearchFields(root: Record<string, unknown>): string[] {
  const about = asString(root.about);
  return about === undefined ? [] : [about];
}

/** DG-590: the stored kind of a form (server/managed/asset-kinds.mjs). */
export const FORM_KIND = "form";

/**
 * DG-590: a form is found by its title alone, by everybody: its text names a table and its
 * columns, which most of its readers may not know, and the index keeps one text per document,
 * not one per reader.
 */
const formSearchFields = (): string[] => [];

/** DG-533: the stored kind of a whiteboard (server/managed/asset-kinds.mjs). */
export const WHITEBOARD_KIND = "whiteboard";

/**
 * DG-533: one thing a reader names on a whiteboard, with its authored words: an object, an
 * area or a step (src/spec/whiteboard-source.mjs). `label` is what the board calls it (a frame's
 * or layout's title, a shape's label, an area's name, a step's title), `text` its text (a
 * sticky's or text's words, a connector's label, an image's alt text, a step's caption).
 */
export interface WhiteboardTextItem {
  role: "object" | "area" | "step";
  /** The object's type (`sticky`, `frame`, …); `area` or `step` for the others. */
  type: string;
  id: string | null;
  label: string;
  text: string;
}

/** Object types read as scope targets even without words (a frame or layout is a region). */
const WHITEBOARD_REGIONS = new Set(["frame", "layout"]);

/**
 * DG-533 (Search: title, tag and authored text indexed): the authored text of a whiteboard
 * root, read tolerantly (a key of the wrong shape adds nothing). Frames and layouts come first
 * (in object order), then steps, then areas, then every other object with words in z-order,
 * so the scope targets a search links to are never the rows R2 of search-parts.ts merges.
 * Never a placement's asset ID or part (invariant 6: a placement holds no text of its own),
 * never geometry, ink, group membership or style.
 */
export function whiteboardTextItems(
  root: Record<string, unknown>,
): WhiteboardTextItem[] {
  const regions: WhiteboardTextItem[] = [];
  const others: WhiteboardTextItem[] = [];
  const words = (value: unknown) => asString(value)?.trim() ?? "";
  for (const item of Array.isArray(root.objects) ? root.objects : []) {
    const map = asMap(item);
    const type = asString(map?.type);
    if (!map || type === undefined) continue;
    const id = asString(map.id)?.trim() ?? null;
    let label = "";
    let text = "";
    if (type === "frame" || type === "layout") label = words(map.title);
    else if (type === "shape") label = words(map.label);
    else if (type === "sticky" || type === "text") text = words(map.text);
    else if (type === "connector") text = words(map.label);
    else if (type === "image") text = words(map.alt);
    const region = WHITEBOARD_REGIONS.has(type);
    if (!region && label === "" && text === "") continue;
    (region ? regions : others).push({ role: "object", type, id, label, text });
  }
  const steps: WhiteboardTextItem[] = [];
  for (const item of Array.isArray(root.steps) ? root.steps : []) {
    const map = asMap(item);
    if (!map) continue;
    steps.push({
      role: "step",
      type: "step",
      id: asString(map.id)?.trim() ?? null,
      label: words(map.title),
      text: words(map.caption),
    });
  }
  const areas: WhiteboardTextItem[] = [];
  for (const item of Array.isArray(root.areas) ? root.areas : []) {
    const map = asMap(item);
    const name = map ? words(map.name) : "";
    if (name !== "")
      areas.push({
        role: "area",
        type: "area",
        id: asString(map?.id)?.trim() ?? null,
        label: name,
        text: "",
      });
  }
  return [...regions, ...steps, ...areas, ...others];
}

/** DG-533: a whiteboard's search boxes: one per `whiteboardTextItems` item. */
export function whiteboardSearchBoxes(
  root: Record<string, unknown>,
): IndexedBox[] {
  return whiteboardTextItems(root).map(({ id, label, text }) => ({
    ...(id !== null ? { id } : {}),
    ...(label !== "" ? { title: label } : {}),
    ...(text !== "" ? { description: text } : {}),
  }));
}

/** The kinds whose files are searched by their own fields, not as diagrams. */
const PROFILE_SEARCH_FIELDS: Record<
  string,
  (root: Record<string, unknown>) => string[]
> = {
  project: projectSearchFields,
  product: productSearchFields,
  image: imageSearchFields,
  chart: chartSearchFields,
  table: tableSearchFields,
  workbook: workbookSearchFields,
  form: formSearchFields,
};

/**
 * `searchFieldsOfRoot` of YAML text. Never throws: unreadable text has no fields. A document of
 * `kind` `project` (DG-260) or `product` (DG-256) is a profile, not a diagram: its fields are
 * `projectSearchFields` or `productSearchFields`, each one a box with only a description.
 * DG-331: a document of `kind` `doc` is Markdown, never read as YAML: its fields are
 * `markdownSearchFields` (each heading a box with its title and `{#id}`, each text block a box
 * with only a description). DG-478: a document of `kind` `story` is read with the story grammar:
 * its front matter's fields as any YAML root's, then one box per slide (`storySearchSource`);
 * an `image` descriptor's fields are `imageSearchFields`, each a box with only a description.
 * DG-533: a `whiteboard`'s fields are `whiteboardSearchBoxes` (each object, area and step with
 * words, and every frame and layout).
 */
export function searchFieldsOfText(
  text: string,
  kind?: string,
): {
  description: string;
  boxes: IndexedBox[];
} {
  if (kind === MARKDOWN_KIND)
    try {
      return { description: "", boxes: markdownSearchFields(text) };
    } catch {
      return { description: "", boxes: [] };
    }
  if (kind === STORY_KIND)
    try {
      return searchFieldsOfStory(storySearchSource(text));
    } catch {
      return { description: "", boxes: [] };
    }
  let parsed: unknown;
  try {
    parsed = parseDocument(text).toJS();
  } catch {
    return { description: "", boxes: [] };
  }
  return searchFieldsOfYaml(parsed, kind);
}

/**
 * DG-479: `searchFieldsOfText` of a story's `storySearchSource`: its front matter's fields as
 * any YAML root's, then its slides' boxes. Throws only where the caller tolerates it.
 */
export function searchFieldsOfStory({
  envelope,
  boxes,
}: {
  envelope: Record<string, unknown> | null;
  boxes: IndexedBox[];
}): { description: string; boxes: IndexedBox[] } {
  const fields = envelope
    ? searchFieldsOfRoot(envelope)
    : { description: "", boxes: [] };
  return {
    description: fields.description,
    boxes: [...fields.boxes, ...boxes],
  };
}

/**
 * DG-479: `searchFieldsOfText` of a YAML source already parsed (`parseDocument(text).toJS()`),
 * so the search row's writer reads it once. Never throws.
 */
export function searchFieldsOfYaml(
  parsed: unknown,
  kind?: string,
): { description: string; boxes: IndexedBox[] } {
  try {
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    ) {
      const root = parsed as Record<string, unknown>;
      // DG-533: a whiteboard is read by its own fields, never walked as a diagram (a sticky's
      // text is under `text`, which no diagram box key names).
      if (kind === WHITEBOARD_KIND)
        return { description: "", boxes: whiteboardSearchBoxes(root) };
      const profileFields =
        kind === undefined || !Object.hasOwn(PROFILE_SEARCH_FIELDS, kind)
          ? undefined
          : PROFILE_SEARCH_FIELDS[kind];
      if (profileFields)
        return {
          description: "",
          boxes: profileFields(root).map((description) => ({
            description,
          })),
        };
      return searchFieldsOfRoot(root);
    }
  } catch {
    // Tolerant by design: any dialect, any mistake.
  }
  return { description: "", boxes: [] };
}

/** What `matchEntry` reads of an entry (a local `IndexEntry` is one). */
export interface SearchEntry {
  path: string;
  fileName: string;
  folder: string;
  title: string;
  description: string;
  boxes: readonly IndexedBox[];
}

// ── Matching and ranking ─────────────────────────────────────────────────────────────────

/** Case- and diacritic-folded. */
export function normalizeText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The query, folded and split on whitespace — every word must match somewhere (AND). A
 * repeated word is kept once: it adds nothing to the AND, only matching work. */
export function queryWords(query: string): string[] {
  return [...new Set(normalizeText(query).trim().split(/\s+/).filter(Boolean))];
}

export type MatchField =
  | "title"
  | "fileName"
  | "folder"
  | "id"
  | "ref"
  | "boxTitle"
  | "subtitle"
  | "icon"
  | "description";

/**
 * The planned Home search weights (title exact 1, prefix .95, contains .9, id exact .8, id
 * contains .7, node title .6, icon .5, description .3), reused here instead. `fileName` and
 * `folder` sit at the title tier — the maintainer's answer is "found
 * by its title OR file name". `subtitle` has no weight in the original table: .4, a rung
 * between a box's own title and its description. `ref` (a v1 node's `ref:`/`component:`
 * target — DG-26) sits at the id tier: it is the same kind of machine name.
 */
const NAME_TIER = { exact: 1, prefix: 0.95, contains: 0.9 };
const ID_TIER = { exact: 0.8, contains: 0.7 };
const BOX_TITLE_WEIGHT = 0.6;
const SUBTITLE_WEIGHT = 0.4;
const ICON_WEIGHT = 0.5;
const DESCRIPTION_WEIGHT = 0.3;

export interface MatchRange {
  start: number;
  end: number;
}

export interface FieldMatch {
  field: MatchField;
  text: string;
  /** Where the query's words sit in `text` (original, un-normalized indices), merged. */
  ranges: MatchRange[];
}

export interface EntryMatch {
  /** The row's own title already satisfies the query: no second line needed. */
  titleMatch: boolean;
  /** Where the query's words sit in the row's own title, when any do (even a partial cover,
   * shown alongside `reason`) — `TreeItem` highlights the title with these. */
  titleRanges?: MatchRange[];
  /** Fields that together explain every query word not already present in the title. */
  reasons?: FieldMatch[];
}

/**
 * At most this many match ranges per field: per query word while collecting, and after merging.
 * A snippet shows the text around the first range, so later ones only cost work (DG-111 step 6
 * security review: a field of "a a a …" must not collect a range per occurrence).
 */
export const MAX_FIELD_RANGES = 64;

/** A field folded per UTF-16 unit, with each folded unit's original index (`null`: identity). */
interface FoldedField {
  folded: string;
  map: number[] | null;
}

// eslint-disable-next-line no-control-regex -- the ASCII fast path tests for exactly these
const ASCII = /^[\u0000-\u007f]*$/;

/** `haystack` folded once per field (not once per query word); ASCII text maps 1:1. */
function foldField(haystack: string): FoldedField {
  if (ASCII.test(haystack))
    return { folded: haystack.toLowerCase(), map: null };
  let folded = "";
  const map: number[] = [];
  for (let i = 0; i < haystack.length; i += 1) {
    const code = haystack.charCodeAt(i);
    const unit =
      code < 0x80 ? haystack[i]!.toLowerCase() : normalizeText(haystack[i]!);
    for (let j = 0; j < unit.length; j += 1) map.push(i);
    folded += unit;
  }
  return { folded, map };
}

/** The first `MAX_FIELD_RANGES` occurrences of the (already-normalized) `word`, as original
 * indices into the field `folded` came from. */
function findRanges(
  { folded, map }: FoldedField,
  word: string,
  into: MatchRange[],
): void {
  let from = 0;
  for (let found = 0; found < MAX_FIELD_RANGES; found += 1) {
    const at = folded.indexOf(word, from);
    if (at < 0) break;
    const start = map ? (map[at] ?? 0) : at;
    const end =
      (map ? (map[at + word.length - 1] ?? start) : at + word.length - 1) + 1;
    into.push({ start, end });
    from = at + Math.max(word.length, 1);
  }
}

function mergeRanges(ranges: MatchRange[]): MatchRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: MatchRange[] = [sorted[0]!];
  for (const range of sorted.slice(1)) {
    const last = merged[merged.length - 1]!;
    if (range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  return merged;
}

interface Candidate {
  field: MatchField;
  text: string;
  /** Which of `entry.boxes` this came from — lets `matchEntry` prefer a box's own title over
   * its id when both match. */
  boxIndex?: number;
}

interface FieldHit extends Candidate {
  weight: number;
  words: Set<number>;
  ranges: MatchRange[];
}

function weightOf(field: MatchField, normalized: string, word: string): number {
  switch (field) {
    case "title":
    case "fileName":
    case "folder":
      return normalized === word
        ? NAME_TIER.exact
        : normalized.startsWith(word)
          ? NAME_TIER.prefix
          : normalized.includes(word)
            ? NAME_TIER.contains
            : 0;
    case "id":
    case "ref":
      return normalized === word
        ? ID_TIER.exact
        : normalized.includes(word)
          ? ID_TIER.contains
          : 0;
    case "boxTitle":
      return normalized.includes(word) ? BOX_TITLE_WEIGHT : 0;
    case "subtitle":
      return normalized.includes(word) ? SUBTITLE_WEIGHT : 0;
    case "icon":
      return normalized.includes(word) ? ICON_WEIGHT : 0;
    case "description":
      return normalized.includes(word) ? DESCRIPTION_WEIGHT : 0;
  }
}

function scoreField(
  candidate: Candidate,
  words: readonly string[],
): FieldHit | undefined {
  const { field, text, boxIndex } = candidate;
  const normalized = normalizeText(text);
  let weight = 0;
  const words_ = new Set<number>();
  const ranges: MatchRange[] = [];
  // Folded once per field, and only when some word matches it.
  let folded: FoldedField | undefined;
  words.forEach((word, index) => {
    const hit = weightOf(field, normalized, word);
    if (hit <= 0) return;
    words_.add(index);
    weight = Math.max(weight, hit);
    folded ??= foldField(text);
    findRanges(folded, word, ranges);
  });
  if (words_.size === 0) return undefined;
  const merged = mergeRanges(ranges);
  return {
    field,
    text,
    boxIndex,
    weight,
    words: words_,
    ranges:
      merged.length > MAX_FIELD_RANGES
        ? merged.slice(0, MAX_FIELD_RANGES)
        : merged,
  };
}

/** Every other searchable string on `entry`: its file name (with extension), its full path (so
 * a folder-and-file query like "examples/lakehouse" or the header breadcrumb's own text also
 * finds it), its ancestor folders' names, and each box's id, ref/component, title, subtitle,
 * icon and description — each tagged with the box it came from (`boxIndex`), so a box's id and
 * its own title are never confused for two different boxes' matches. */
function candidatesOf(
  entry: SearchEntry,
  ancestorFolders: readonly string[],
): Candidate[] {
  const list: Candidate[] = [{ field: "fileName", text: entry.fileName }];
  // Root-level files: `entry.path` already equals `entry.fileName`, so a second candidate
  // would only duplicate the one above.
  if (entry.folder !== "") list.push({ field: "fileName", text: entry.path });
  list.push(
    ...ancestorFolders.map((name) => ({
      field: "folder" as const,
      text: name,
    })),
  );
  if (entry.description)
    list.push({ field: "description", text: entry.description });
  entry.boxes.forEach((box, boxIndex) => {
    // id, ref and component are separate candidates (not `id ?? ref ?? component`): a v1
    // reference node (DG-26) always carries an id ALONGSIDE its `ref:`, and the maintainer's
    // "found by its icon" promise must keep working once catalog refs replace `icon:` — so the
    // ref itself has to stay searchable even though the same box also has an id.
    if (box.id) list.push({ field: "id", text: box.id, boxIndex });
    if (box.ref) list.push({ field: "ref", text: box.ref, boxIndex });
    if (box.component)
      list.push({ field: "ref", text: box.component, boxIndex });
    if (box.title) list.push({ field: "boxTitle", text: box.title, boxIndex });
    if (box.subtitle)
      list.push({ field: "subtitle", text: box.subtitle, boxIndex });
    if (box.icon) list.push({ field: "icon", text: box.icon, boxIndex });
    if (box.description)
      list.push({ field: "description", text: box.description, boxIndex });
  });
  return list;
}

/**
 * DG-245: the separator between two fields of `searchIndexText`. A query word never contains
 * whitespace (`queryWords` splits on it), so no word can match across two fields.
 */
export const SEARCH_INDEX_SEPARATOR = "\n";

/**
 * DG-245: every field `matchDocumentText` matches in `text` besides the title, each folded by
 * `normalizeText` exactly as the matcher folds it, joined by `SEARCH_INDEX_SEPARATOR`. A folded
 * query word occurs in this text exactly when `matchDocumentText` finds it in one of these
 * fields, so the hosted search index can pre-select candidates with a substring test. The
 * fields are `candidatesOf`'s own list (the root description, then each box's id, ref,
 * component, title, subtitle, icon and description), without the name fields: a hosted
 * document's name is its title, indexed separately because a rename changes it. `kind` is the
 * stored document kind: a project file's fields are `projectSearchFields` (DG-260), a product
 * file's `productSearchFields` (DG-256), matched by
 * `matchDocumentText` with the same kind.
 */
export function searchIndexText(text: string, kind?: string): string {
  return searchIndexTextOfFields(searchFieldsOfText(text, kind));
}

/** DG-479: `searchIndexText` of fields already read (`searchFieldsOfText`'s answer). */
export function searchIndexTextOfFields({
  description,
  boxes,
}: {
  description: string;
  boxes: readonly IndexedBox[];
}): string {
  const entry = {
    path: "",
    fileName: "",
    folder: "",
    title: "",
    description,
    boxes,
  };
  return candidatesOf(entry, [])
    .filter((candidate) => candidate.field !== "fileName")
    .map((candidate) => normalizeText(candidate.text))
    .join(SEARCH_INDEX_SEPARATOR);
}

/** How many of `hit`'s words are NOT already covered by the row's own title — the words that
 * actually explain why a row with no title match showed up. */
function uncoveredByTitle(
  hit: FieldHit,
  titleWords: ReadonlySet<number>,
): number {
  let count = 0;
  hit.words.forEach((word) => {
    if (!titleWords.has(word)) count += 1;
  });
  return count;
}

/** Match every query word and retain enough field explanations to cover the whole query. */
export function matchEntry(
  entry: SearchEntry,
  ancestorFolders: readonly string[],
  words: readonly string[],
): EntryMatch | null {
  if (words.length === 0) return { titleMatch: false };
  const titleHit = scoreField({ field: "title", text: entry.title }, words);
  const covered = new Set<number>(titleHit?.words ?? []);
  const hits = candidatesOf(entry, ancestorFolders)
    .map((candidate) => scoreField(candidate, words))
    .filter((hit): hit is FieldHit => hit !== undefined);
  const allWords = new Set(covered);
  for (const hit of hits) for (const word of hit.words) allWords.add(word);
  if (allWords.size < words.length) return null;
  const reasons: FieldMatch[] = [];
  while (covered.size < words.length) {
    // The first hit in rank order (most uncovered words, then most words, then weight; ties
    // keep document order), found in one linear pass: a document with many boxes must not be
    // sorted once per query word.
    const uncovered = hits.map((hit) => uncoveredByTitle(hit, covered));
    const ranksBefore = (a: number, b: number) =>
      (uncovered[b]! - uncovered[a]! ||
        hits[b]!.words.size - hits[a]!.words.size ||
        hits[b]!.weight - hits[a]!.weight) < 0;
    const first = (accept: (hit: FieldHit) => boolean) => {
      let at = -1;
      for (let i = 0; i < hits.length; i += 1)
        if (
          uncovered[i]! > 0 &&
          accept(hits[i]!) &&
          (at < 0 || ranksBefore(i, at))
        )
          at = i;
      return at < 0 ? undefined : hits[at];
    };
    let best = first(() => true)!;
    if (best.field === "id" || best.field === "ref") {
      // Only prefer a readable label when it explains the SAME words, not just as many.
      const chosen = best;
      best =
        first(
          (hit) =>
            hit.boxIndex === chosen.boxIndex &&
            (hit.field === "boxTitle" || hit.field === "subtitle") &&
            [...chosen.words].every((word) => hit.words.has(word)),
        ) ?? best;
    }
    reasons.push({ field: best.field, text: best.text, ranges: best.ranges });
    for (const word of best.words) covered.add(word);
  }
  return {
    titleMatch: reasons.length === 0,
    titleRanges: titleHit?.ranges,
    reasons,
  };
}

/** A letter or digit (the end of a stemmed token runs to the last of these). */
const WORD_UNIT = /[\p{L}\p{N}]/u;

/**
 * DG-480: where the ranked search's words sit in `text` (a title, a part label or a part
 * body), as original indices, merged and bounded by `MAX_FIELD_RANGES`. Each word matches
 * as a substring (today's highlight); each stem (the English stem of a word, from the
 * database) also matches a whole token it starts, so "architectures" lights "architecture".
 */
export function searchRangesOf(
  text: string,
  words: readonly string[],
  stems: readonly string[] = [],
): MatchRange[] {
  if (!text) return [];
  const field = foldField(text);
  const ranges: MatchRange[] = [];
  for (const word of words.slice(0, SEARCH_MAX_WORDS)) {
    const needle = normalizeText(word);
    if (needle) findRanges(field, needle, ranges);
  }
  for (const stem of stems.slice(0, SEARCH_MAX_WORDS)) {
    const needle = normalizeText(stem);
    if (needle.length < 2) continue;
    const found: MatchRange[] = [];
    findRanges(field, needle, found);
    for (const range of found) {
      if (range.start > 0 && WORD_UNIT.test(text[range.start - 1]!)) continue;
      let end = range.end;
      while (end < text.length && WORD_UNIT.test(text[end]!)) end += 1;
      ranges.push({ start: range.start, end });
    }
  }
  return mergeRanges(ranges).slice(0, MAX_FIELD_RANGES);
}

/** At most this many characters of a field value go into one search snippet. */
export const SNIPPET_MAX = 160;

/**
 * A bounded snippet of `match`: the text around its first range, at most `SNIPPET_MAX`
 * characters, with an ellipsis where text was cut; ranges are re-based and clipped.
 */
export function snippetOf(match: FieldMatch, max = SNIPPET_MAX): FieldMatch {
  if (match.text.length <= max)
    return match.ranges.length > MAX_FIELD_RANGES
      ? { ...match, ranges: match.ranges.slice(0, MAX_FIELD_RANGES) }
      : match;
  const first = match.ranges[0] ?? { start: 0, end: 0 };
  const lead = Math.min(40, Math.floor(max / 4));
  const start = Math.max(
    0,
    Math.min(first.start - lead, match.text.length - max),
  );
  const end = Math.min(match.text.length, start + max);
  const prefix = start > 0 ? "\u2026" : "";
  const suffix = end < match.text.length ? "\u2026" : "";
  const shift = prefix.length - start;
  return {
    field: match.field,
    text: `${prefix}${match.text.slice(start, end)}${suffix}`,
    ranges: match.ranges
      .filter((range) => range.start < end && range.end > start)
      .slice(0, MAX_FIELD_RANGES)
      .map((range) => ({
        start: Math.max(range.start, start) + shift,
        end: Math.min(range.end, end) + shift,
      })),
  };
}

/**
 * `text` safe to return as a search title or snippet: every control character (C0, DEL, C1;
 * a YAML `"\0"` escape puts a NUL into a description) becomes a space and every lone surrogate
 * (a snippet cut may split a pair) becomes U+FFFD. One unit for one unit, so match ranges stay
 * valid.
 */
export function searchDisplayText(text: string): string {
  return text.replace(
    // eslint-disable-next-line no-control-regex -- exactly these are replaced
    /[\u0000-\u001f\u007f-\u009f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    (unit) => (unit >= "\ud800" ? "�" : " "),
  );
}

/** At most this many query words; the server refuses a longer query. */
export const SEARCH_MAX_WORDS = 16;

/**
 * DG-111 step 6, the server's matcher: `matchEntry` over one hosted document's title and YAML
 * text (no file name, path or folder: a hosted document's name is its title), with every reason
 * cut to a bounded snippet. `null` when some query word matches nothing.
 */
export function matchDocumentText(input: {
  title: string;
  text: string;
  query: string;
  kind?: string;
}): EntryMatch | null {
  const words = queryWords(input.query);
  if (words.length === 0 || words.length > SEARCH_MAX_WORDS) return null;
  const { description, boxes } = searchFieldsOfText(input.text, input.kind);
  const match = matchEntry(
    {
      path: input.title,
      fileName: input.title,
      folder: "",
      title: input.title,
      description,
      boxes,
    },
    [],
    words,
  );
  if (!match) return null;
  return {
    ...match,
    reasons: match.reasons?.map((reason) => {
      const snippet = snippetOf(reason);
      return { ...snippet, text: searchDisplayText(snippet.text) };
    }),
  };
}
