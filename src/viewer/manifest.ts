import { parseDocument, stringify } from "yaml";
import { countedColours, readBrand } from "../spec/brand-rules.mjs"; // DG-610
import { checkText } from "../spec/check-text";
import {
  catalogLookupOf,
  suppliedBy,
  type CatalogLookup,
} from "../spec/dialect/catalog-refs";
import { catalogNameOf, refFileOf } from "../spec/dialect/ids";
import { keyAliasesOf } from "../spec/dialect/aliases";
// DG-93 D2b1: derived marketecture ids, as the editor derives them.
import { normalizeArch, parseArchYaml } from "../spec/dialect";
import type {
  MkChildSpec,
  ProcLaneSpec,
  ProcStepSpec,
  TreeNodeSpec,
} from "../spec/dialect/types";
import { marketectureChildren } from "../spec/dialect/validate-marketecture";
import { linkTarget } from "../spec/dialect/element-links"; // DG-286
import {
  ILLUSTRATION_COMMON_KEYS,
  ILLUSTRATION_DETAIL_KEYS,
  ILLUSTRATION_DETAIL_PRESETS,
  ILLUSTRATION_ELEMENT_KEYS,
} from "../spec/dialect/illustration-types"; // DG-174
import {
  DIAGRAM_KINDS,
  LAYOUT_ROLES,
  isSuppliedKeyWritten,
} from "../spec/dialect/types";
import { LUCIDE_NAMES } from "../icons/lucide-names";
import { buildComponentTable } from "../spec/compose/resolver";
import { asksExpansion } from "../spec/compose/expand-process"; // DG-94 P4d
import type { CatalogEntry } from "../catalog/catalog-entry";
import type { DarkMark } from "../icons/theme-aware-mark";
import {
  estimateNoteLines,
  isNotePlaceholder,
  notePlaceholder,
} from "../nodes/note-placeholder";
import { validatePublishedStyle, type PublishedStyle } from "./published-style";
import {
  validateResolvedContentTheme,
  type ResolvedContentTheme,
} from "../themes/content-root.mjs";
import { DARK_THEME, LIGHT_THEME } from "../themes/app-theme";
import { MAX_SNAPSHOT_BYTES } from "./snapshot-json";
import { typefaceHashes } from "../spec/theme-typefaces.mjs"; // DG-549 part 2
export { MAX_SNAPSHOT_BYTES, safeSnapshotJson } from "./snapshot-json";
export interface EmbeddedIcon {
  label: string;
  src: string;
  dark?: DarkMark;
  preserveColors?: boolean;
}
export interface ViewerSnapshot {
  version: 1;
  root: "published.yaml";
  theme: string;
  style: PublishedStyle;
  /** DG-324: a theme other than the corporate default, as resolved values. */
  contentTheme?: ResolvedContentTheme;
  /**
   * DG-549 part 2: every font file `contentTheme.typefaces` names, embedded by bare hash as a
   * `data:font/<format>;base64,` address, so the page draws them without reading the network.
   */
  themeFonts?: Record<string, string>;
  documents: Record<string, string>;
  catalog: CatalogEntry[];
  icons: Record<string, EmbeddedIcon>;
  /**
   * DG-234: the technical lens's detail level the diagram was published in; absent is
   * `faithful`. A link's own `?detail=` wins over it in the viewer.
   */
  detail?: "balanced" | "simplified";
}
const ROOT_KEYS =
  "diagram title description documentation direction nodeStyle theme brand legend layout labelMode labelPlacement acts stages overview zones nodes flows styles component story visual style".split(
    " ",
  );
const ZONE_KEYS =
  "id parent kind owner badge provider role title subtitle description icon class collapsed direction flow arrangement align notes peers stages stage layoutRole supports crosscut position docs status audience children emphasis links fill outline".split(
    " ",
  );
const NODE_KEYS =
  "id parent type variant title subtitle description icon art badges artifacts replicas class tone href position docs status audience ref expand layoutRole supports stage emphasis links fill outline".split(
    " ",
  );
const FLOW_KEYS =
  "from to direction kind animated animation frequency label labelMode labelPlacement shareLabel style secure protocol protocolRef schedule step class layoutRole emphasis".split(
    " ",
  );
// DG-92: a `diagram: "2"` file keeps its `kind`; a sequence file keeps its own vocabulary,
// notes included (owner decision 2026-10-04: a sequence note is part of the picture, so the
// viewer draws exactly what the canvas draws). Architecture notes stay private, as before.
// DG-116: `expand` draws another kind's diagram in a frame on every host that takes a `ws/` ref.
const PARTICIPANT_KEYS = "id title type ref expand icon".split(" ");
const MESSAGE_KEYS =
  "id from to label kind protocol protocolRef security step".split(" ");
const FRAGMENT_KEYS = "type title from to else and fragments".split(" ");
const OPERAND_KEYS = ["at", "title"];
const SEQUENCE_NOTE_KEYS = ["at", "side", "text", "after"];
// DG-93 D2b1: a marketecture file keeps its own vocabulary (dialect v2 section 8). One key list
// for every `children` entry: the dialect tells a region, tile, caption and badge apart by keys.
// DG-121: `role`, `span` and `emphasis` steer the published layout too. DG-415: `fill` and
// `outline` are part of the picture; DG-417: so are a region's `titlePlacement` and `titleFill`,
// and an arrow's `direction`.
const MK_CHILD_KEYS =
  "id type role title icon art ref expand direction gap padding align justify weight slot span columns connector children label caption size emphasis badges members text badge fill outline titlePlacement titleFill".split(
    " ",
  );
const PROTOCOL_KEYS = ["protocol", "protocolRef", "secure"];
const MK_ARROW_KEYS = [
  "id",
  "from",
  "to",
  "label",
  "route",
  "direction",
  ...PROTOCOL_KEYS,
];
// DG-94 P4a: a process file keeps its own vocabulary (dialect v2 section 9). Notes are not drawn
// on a process, so they stay private, as an architecture file's do.
const PROC_LANE_KEYS = ["id", "title", "ref", "icon"];
const PROC_PHASE_KEYS = ["id", "title"];
const PROC_STEP_KEYS =
  "id type title lane phase description icon ref expand gateway at position protocol protocolRef secure".split(
    " ",
  );
const PROC_NEXT_KEYS =
  "id from to label condition default step protocol protocolRef secure".split(
    " ",
  );
// DG-95 E5: an ERD file keeps its own vocabulary (dialect v2 section 10). Notes are not drawn on
// an ERD, so they stay private, as an architecture file's do. A model hint's `source` (a QVD path
// or a connection name) is not drawn either and can name internal storage, so it stays private
// too; the published picture is the same.
const ERD_ROOT_KEYS = ["detail", "arrangement", "center"];
const ERD_SCHEMA_KEYS = ["id", "name", "title", "description"];
// DG-115: a table's or view's `ref` (a catalog entry, embedded; or a diagram, embedded and renamed).
// DG-354: an entity's model hints are kept under the key as written: the canonical `hints` or the
// active pack's spelling of it (src/spec/dialect/aliases.ts).
const ERD_HINTS_KEYS = ["hints", ...keyAliasesOf("hints")];
const ERD_ENTITY_KEYS = [
  ..."id name schema title description rows".split(" "),
  ...ERD_HINTS_KEYS,
  "columns",
  "ref",
  "expand",
];
const ERD_HINT_KEYS = ["role", "synthetic-key", "link-table", "data-island"];
const ERD_COLUMN_KEYS = "name type pk fk nullable pii description".split(" ");
const ERD_RELATION_KEYS =
  "id from to cardinality identifying label description protocol protocolRef secure".split(
    " ",
  );
const ERD_END_KEYS = ["entity", "column"];
// DG-96 T3: a tree file keeps its own vocabulary (dialect v2 section 11): nested nodes (a title
// scalar or a mapping) and cross links in any written form. Notes are not drawn on a tree.
const TREE_NODE_KEYS =
  "id title description details linkLabel icon ref expand children protocol protocolRef secure".split(
    " ",
  );
const TREE_CROSS_KEYS = ["id", "from", "to", "label", ...PROTOCOL_KEYS];
// DG-174: an illustration file keeps its own vocabulary (dialect v2 section 14): every element
// key of every type (the dialect refuses a key of another type), layers, segments and arrows.
const ILLUSTRATION_ELEMENT_KEY_LIST = [
  ...new Set([
    ...ILLUSTRATION_COMMON_KEYS,
    ...Object.values(ILLUSTRATION_ELEMENT_KEYS).flat(),
  ]),
];
const ILLUSTRATION_LAYER_KEYS = ["id", "emphasis", "texture"];
const ILLUSTRATION_SEGMENT_KEYS = ["id", "label", "emphasis"];
// DG-183: a free drawing's part entry.
const ILLUSTRATION_PART_KEYS = ["title", "documentation"];
/** DG-476: a figure file's `display` (docs/dialect-v2.md §16.6): its style and hero drawing. */
const FIGURE_DISPLAY_KEYS = ["style", "hero"];
const ILLUSTRATION_ARROW_KEYS =
  "id from to label line head route emphasis".split(" ");
// DG-182: an iso solid's face details (a preset and its options) and the root `scene`.
const ILLUSTRATION_DETAIL_KEY_LIST = [
  ...new Set([
    ...ILLUSTRATION_DETAIL_PRESETS,
    ...Object.values(ILLUSTRATION_DETAIL_KEYS).flat(),
  ]),
];
const ILLUSTRATION_SCENE_KEYS = ["plinth", "grid", "float"];
const ILLUSTRATION_PLINTH_KEYS = ["at", "size", "height"];
const CATALOG_KEYS =
  "name vendor slug label capability description documentation docs kind tags aliases part icon curated generic docsUnverified layoutRole tile legacyName usableIn".split(
    " ",
  );
export const MAX_DOCUMENTS = 100;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function pick(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!object(value)) throw new Error("Published fields must be mappings.");
  const out: Record<string, unknown> = {};
  for (const key of keys) if (Object.hasOwn(value, key)) out[key] = value[key];
  return out;
}
function bounded(
  value: unknown,
  seen = new Set<object>(),
  depth = 0,
  count = { value: 0 },
): void {
  if (++count.value > 50000 || depth > 48)
    throw new Error("The document exceeds the publish complexity limit.");
  if (!value || typeof value !== "object") return;
  if (seen.has(value))
    throw new Error("Recursive YAML aliases cannot be published.");
  seen.add(value);
  for (const child of Object.values(value))
    bounded(child, seen, depth + 1, count);
  seen.delete(value);
}
const list = (
  value: unknown,
  map: (item: unknown, index: number) => unknown,
) =>
  Array.isArray(value) ? value.map((item, index) => map(item, index)) : value;
function isPrivateNote(value: unknown, catalog: CatalogLookup): boolean {
  if (!object(value)) return false;
  if (isSuppliedKeyWritten(value, "type")) return value.type === "note";
  const name =
    typeof value.ref === "string" ? catalogNameOf(value.ref) : undefined;
  const inherited = name ? catalog.get(name) : undefined;
  return (
    inherited !== undefined && suppliedBy(inherited, catalog).type === "note"
  );
}
const entries = (
  value: unknown,
  catalog: CatalogLookup,
  forceZone = false,
): unknown =>
  Array.isArray(value)
    ? value
        .filter((item) => !isPrivateNote(item, catalog))
        .map((item) => entry(item, catalog, forceZone))
    : value;
function entry(
  value: unknown,
  catalog: CatalogLookup,
  forceZone = false,
): unknown {
  if (!object(value)) return value;
  const zone =
    forceZone ||
    Object.hasOwn(value, "children") ||
    Object.hasOwn(value, "kind");
  const out = pick(value, zone ? ZONE_KEYS : NODE_KEYS);
  if (Object.hasOwn(out, "children"))
    out.children = entries(out.children, catalog);
  if (object(out.position)) out.position = pick(out.position, ["x", "y"]);
  if (Object.hasOwn(out, "links")) {
    const links = publicLinks(out.links);
    if (links.length > 0) out.links = links;
    else delete out.links;
  }
  return out;
}
/**
 * DG-286: an element's `links` keep only web addresses, each as its target and title. A
 * published page links to no hosted document (DG-147's rule for `docs`): no workspace item,
 * section or story is named.
 */
function publicLinks(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): unknown[] => {
    const link = object(item) ? pick(item, ["to", "title"]) : item;
    const to = object(link) ? link.to : link;
    return linkTarget(to)?.kind === "web" ? [link] : [];
  });
}
function visual(value: unknown): unknown {
  if (!object(value)) return value;
  const out = pick(value, ["lanes", "boxes", "flows", "hide", "controlPlane"]);
  for (const [key, fields] of Object.entries({
    lanes: ["id", "role", "title", "of"],
    boxes: ["id", "lane", "title", "members", "processes", "sub", "aside"],
    flows: ["from", "to", "label", "process"],
  }))
    if (Object.hasOwn(out, key))
      out[key] = list(out[key], (item) => pick(item, fields));
  return out;
}
/**
 * An edge entry of a v2 kind in any written form, public `keys` only: the arrow string as written
 * (`a -> b`), the map form (`from`/`to`), or the shorthand's one-key map (`a -> b: label` or
 * `a -> b: { … }`). `noun` names the entry in the error for a shorthand with more than one
 * expression. A sequence message, a marketecture arrow and a process next edge (DG-94) share it.
 */
function edgeEntry(
  keys: readonly string[],
  noun: string,
): (item: unknown) => unknown {
  return (item) => {
    if (typeof item === "string" || !object(item)) return item;
    if (Object.hasOwn(item, "from") || Object.hasOwn(item, "to"))
      return pick(item, keys);
    const own = Object.keys(item);
    if (own.length !== 1)
      throw new Error(`A shorthand ${noun} must have one expression.`);
    const key = own[0]!;
    const value = item[key];
    return { [key]: object(value) ? pick(value, keys) : value };
  };
}
const message = edgeEntry(MESSAGE_KEYS, "message");
/** A combined fragment with its operands and nested fragments, public keys only. */
function fragment(item: unknown): unknown {
  if (!object(item)) return item;
  const out = pick(item, FRAGMENT_KEYS);
  for (const key of ["else", "and"])
    if (Object.hasOwn(out, key))
      out[key] = list(out[key], (operand) =>
        object(operand) ? pick(operand, OPERAND_KEYS) : operand,
      );
  if (Object.hasOwn(out, "fragments"))
    out.fragments = list(out.fragments, fragment);
  return out;
}
/**
 * A participant, public keys only. DG-115 (owner 2026-10-27): its `ws/` ref is kept, so its card
 * and drill-in work in the published page: the snapshot embeds the diagram and renames the ref to
 * `ws/embedded/component-N.yaml`. A participant writes its id, and a `ws/` ref supplies no title
 * or icon (dialect v2 section 7.1), so the renamed ref changes nothing in the picture. A
 * `catalog/` ref stays: its entry is embedded.
 */
function participant(item: unknown): unknown {
  return object(item) ? pick(item, PARTICIPANT_KEYS) : item;
}
/** The last path segment of a ref without its extension: what a `ws/` tile shows as its label. */
const refTail = (ref: string) =>
  ref
    .split("/")
    .at(-1)
    ?.replace(/\.ya?ml$/i, "") ?? "";
/** What the dialect made of each marketecture entry, by its path (`regions[0].children[1]`). */
type MkEntries = ReadonlyMap<string, MkChildSpec>;
/** The normalized entries of a marketecture text (ids derived exactly as the editor derives them). */
function marketectureEntries(text: string): MkEntries {
  const parsed = parseArchYaml(text);
  const regions = normalizeArch(parsed.raw, parsed.sourceMap).ast?.marketecture
    ?.regions;
  return new Map(
    regions
      ? marketectureChildren(regions).map(({ child }) => [child.path, child])
      : [],
  );
}
/**
 * A marketecture region, tile, caption or badge with its children, public keys only. DG-115
 * (owner 2026-10-27): a `ws/` ref is kept, as a participant's is, so the published drill-in works;
 * the snapshot embeds the diagram and renames the ref to `ws/embedded/component-N.yaml`. What the
 * original ref gave the picture is written, so the published scene is the same: an entry that
 * wrote no `id` gets the id the dialect derived (section 8.5: from the ref's file name before the
 * label, so the renamed ref would derive another and break the arrows, notes and story steps that
 * name it), and a tile without a label gets the file name it showed (a region's `ws/` ref supplies
 * no title, so none is written). A `catalog/` ref stays: its entry is embedded.
 */
function mkChild(item: unknown, path: string, entries: MkEntries): unknown {
  if (!object(item)) return item;
  let out = pick(item, MK_CHILD_KEYS);
  if (typeof out.ref === "string" && refFileOf(out.ref) !== undefined) {
    const tail = refTail(out.ref);
    const entry = entries.get(path);
    if (entry && !entry.idWritten) out.id = entry.id;
    // A tile without a label showed the file name; a region's `ws/` ref supplies no title.
    if (
      entry?.item === "tile" &&
      (out.label === undefined || out.label === null)
    )
      out.label = tail;
    // Key order as a second pass writes it: published text must sanitize to itself.
    out = pick(out, MK_CHILD_KEYS);
  }
  if (Object.hasOwn(out, "children"))
    out.children = list(out.children, (child, index) =>
      mkChild(child, `${path}.children[${index}]`, entries),
    );
  if (Object.hasOwn(out, "members"))
    out.members = list(out.members, (member) =>
      object(member) ? pick(member, ["label", "icon"]) : member,
    );
  return out;
}
const mkArrow = edgeEntry(MK_ARROW_KEYS, "arrow");
/**
 * The normalized lanes and steps of a process text by path (`lanes[0]`, `steps[3]`), ids derived
 * exactly as the editor derives them.
 */
function processEntries(
  text: string,
): ReadonlyMap<string, ProcStepSpec | ProcLaneSpec> {
  const parsed = parseArchYaml(text);
  const process = normalizeArch(parsed.raw, parsed.sourceMap).ast?.process;
  return new Map(
    [...(process?.lanes ?? []), ...(process?.steps ?? [])].map((entry) => [
      entry.path,
      entry,
    ]),
  );
}
/**
 * A process lane, public keys only. DG-115 (owner 2026-10-27): a `ws/` ref is kept (embedded and
 * renamed by the snapshot, so the lane's card and drill-in work); a lane that wrote no `id` gets
 * the one the dialect derived from the original ref's file name, which the renamed ref would not.
 */
function procLane(
  item: unknown,
  path: string,
  entries: ReadonlyMap<string, ProcStepSpec | ProcLaneSpec>,
): unknown {
  if (!object(item)) return item;
  const out = pick(item, PROC_LANE_KEYS);
  if (typeof out.ref !== "string" || refFileOf(out.ref) === undefined)
    return out;
  const lane = entries.get(path);
  if (lane && !lane.idWritten) out.id = lane.id;
  // Key order as a second pass writes it: published text must sanitize to itself.
  return pick(out, PROC_LANE_KEYS);
}
/**
 * DG-94 P4d: whether the subprocess step at `path` (`steps[3]`) draws its inline expansion on the
 * canvas. `createViewerSnapshot` builds it from the canvas's own compile of the document (its
 * reference table and expansion marks, `canvasExpansions`), so a published file keeps the `ref`
 * and `expand: true` of exactly the steps the canvas expands. Without a judge none is kept: every
 * subprocess `ws/` ref is dropped, as before P4d.
 */
export type PublishedExpansion = (path: string) => boolean;
/**
 * A process step, public keys only. A subprocess's `ws/` ref is kept and renamed by the snapshot
 * (`ws/embedded/component-N.yaml`). DG-94 P4d: an expanding subprocess keeps `expand: true`, so
 * the published picture keeps the steps drawn inline. DG-115 (owner 2026-10-27): one that only
 * opens its document (a drill-in, or an expansion the canvas does not draw: `expandsInline`)
 * keeps its ref without `expand`, so the published drill-in works and nothing expands that the
 * canvas did not. A step that wrote no `id` gets the id the dialect derived (section 9.5: from
 * the ref's file name before the title, which the renamed ref would not give, breaking the next
 * edges, notes and story steps that name it). A `catalog/` ref stays: its entry is embedded.
 */
function procStep(
  item: unknown,
  path: string,
  entries: ReadonlyMap<string, ProcStepSpec | ProcLaneSpec>,
  expandsInline: PublishedExpansion,
): unknown {
  if (!object(item)) return item;
  const out = pick(item, PROC_STEP_KEYS);
  const file = typeof out.ref === "string" ? refFileOf(out.ref) : undefined;
  const step = entries.get(path) as ProcStepSpec | undefined;
  if (file === undefined) return out;
  if (!(step && asksExpansion(step) && expandsInline(path))) delete out.expand;
  if (step && !step.idWritten) out.id = step.id;
  // Key order as a second pass writes it: published text must sanitize to itself.
  return pick(out, PROC_STEP_KEYS);
}
const procNext = edgeEntry(PROC_NEXT_KEYS, "next edge");
/** What the dialect made of each tree node, by its path (`nodes[0].children[1]`). */
function treeEntries(text: string): ReadonlyMap<string, TreeNodeSpec> {
  const parsed = parseArchYaml(text);
  const nodes =
    normalizeArch(parsed.raw, parsed.sourceMap).ast?.tree?.nodes ?? [];
  return new Map(nodes.map((node) => [node.path, node]));
}
/**
 * DG-96 T3: a tree node, public keys only, its children too (`bounded` caps the nesting). A
 * drill-in `ws/` ref is kept (the snapshot embeds its document and renames the ref to
 * `ws/embedded/component-N.yaml`), so a node that wrote no `id` gets the id the dialect derived
 * from the original ref: the renamed ref would derive another, and the cross links, notes and
 * story steps that name the node would break.
 */
function treeNode(
  item: unknown,
  path: string,
  entries: ReadonlyMap<string, TreeNodeSpec>,
): unknown {
  if (!object(item)) return item;
  let out = pick(item, TREE_NODE_KEYS);
  if (typeof out.ref === "string" && refFileOf(out.ref) !== undefined) {
    const entry = entries.get(path);
    if (entry && !entry.idWritten) out.id = entry.id;
    // Key order as a second pass writes it: published text must sanitize to itself.
    out = pick(out, TREE_NODE_KEYS);
  }
  if (Object.hasOwn(out, "details"))
    out.details = list(out.details, (detail) =>
      pick(detail, ["label", "value"]),
    );
  if (Object.hasOwn(out, "children"))
    out.children = list(out.children, (child, index) =>
      treeNode(child, `${path}.children[${index}]`, entries),
    );
  return out;
}
const treeCross = edgeEntry(TREE_CROSS_KEYS, "cross link");
/** DG-95 E5: an ERD table or view, public keys only (its columns and model hints too). */
function erdEntity(item: unknown): unknown {
  if (!object(item)) return item;
  const out = pick(item, ERD_ENTITY_KEYS);
  for (const key of ERD_HINTS_KEYS)
    if (object(out[key])) out[key] = pick(out[key], ERD_HINT_KEYS);
  if (Object.hasOwn(out, "columns"))
    out.columns = list(out.columns, (column) =>
      object(column) ? pick(column, ERD_COLUMN_KEYS) : column,
    );
  return out;
}
/** A relation's map end (`{ entity, column }`), public keys only; a string end as written. */
const erdEnd = (end: unknown): unknown =>
  object(end) ? pick(end, ERD_END_KEYS) : end;
/**
 * DG-95 E5: an ERD relation in any written form (the sugar string, the map, or the sugar's
 * one-key map whose value is a cardinality or a map), public keys only, map ends included.
 */
function erdRelation(item: unknown): unknown {
  const out = edgeEntry(ERD_RELATION_KEYS, "relation")(item);
  if (!object(out)) return out;
  if (Object.hasOwn(out, "from")) out.from = erdEnd(out.from);
  if (Object.hasOwn(out, "to")) out.to = erdEnd(out.to);
  return out;
}
/** DG-174: an illustration element, public keys only (its layers and segments too). */
function illustrationElement(item: unknown): unknown {
  if (!object(item)) return item;
  const out = pick(item, ILLUSTRATION_ELEMENT_KEY_LIST);
  if (Object.hasOwn(out, "layers"))
    out.layers = list(out.layers, (layer) =>
      object(layer) ? pick(layer, ILLUSTRATION_LAYER_KEYS) : layer,
    );
  if (Object.hasOwn(out, "segments"))
    out.segments = list(out.segments, (segment) =>
      object(segment) ? pick(segment, ILLUSTRATION_SEGMENT_KEYS) : segment,
    );
  // DG-182: a panel's details are one list, any other solid's a mapping of face lists.
  if (Object.hasOwn(out, "details")) {
    const details = (value: unknown) =>
      list(value, (detail) =>
        object(detail) ? pick(detail, ILLUSTRATION_DETAIL_KEY_LIST) : detail,
      );
    out.details = object(out.details)
      ? Object.fromEntries(
          Object.entries(out.details).map(([face, value]) => [
            face,
            details(value),
          ]),
        )
      : details(out.details);
  }
  return out;
}
/** DG-182: an iso figure's `scene`, its plinth's keys only. */
function illustrationScene(value: unknown): unknown {
  if (!object(value)) return value;
  const out = pick(value, ILLUSTRATION_SCENE_KEYS);
  if (object(out.plinth))
    out.plinth = pick(out.plinth, ILLUSTRATION_PLINTH_KEYS);
  return out;
}
const illustrationArrow = edgeEntry(ILLUSTRATION_ARROW_KEYS, "arrow");
/** DG-92: the kind of a v2 file, and the own keys of a sequence file, its notes included. */
function sequenceKeys(
  raw: Record<string, unknown>,
  out: Record<string, unknown>,
  text: string,
  expandsInline: PublishedExpansion, // DG-94 P4d
): void {
  if (!["2", 2].includes(raw.diagram as string)) return;
  if (Object.hasOwn(raw, "kind")) out.kind = raw.kind;
  // DG-93 D2b1: a marketecture keeps its regions and arrows (it draws no notes, so none stay).
  if (raw.kind === "marketecture") {
    if (Object.hasOwn(raw, "regions")) {
      const entries = marketectureEntries(text);
      out.regions = list(raw.regions, (region, index) =>
        mkChild(region, `regions[${index}]`, entries),
      );
    }
    if (Object.hasOwn(raw, "arrows")) out.arrows = list(raw.arrows, mkArrow);
    // DG-121: the sheet decides the published shape (16:9 by default, `free` opts out).
    if (Object.hasOwn(raw, "sheet")) out.sheet = raw.sheet;
    return;
  }
  // DG-94 P4a: a process keeps its lanes, phases, steps and next edges.
  if (raw.kind === "process") {
    const entries = processEntries(text);
    if (Object.hasOwn(raw, "lanes"))
      out.lanes = list(raw.lanes, (item, index) =>
        procLane(item, `lanes[${index}]`, entries),
      );
    if (Object.hasOwn(raw, "phases"))
      out.phases = list(raw.phases, (item) =>
        object(item) ? pick(item, PROC_PHASE_KEYS) : item,
      );
    if (Object.hasOwn(raw, "steps"))
      out.steps = list(raw.steps, (item, index) =>
        procStep(item, `steps[${index}]`, entries, expandsInline),
      );
    if (Object.hasOwn(raw, "next")) out.next = list(raw.next, procNext);
    return;
  }
  // DG-96 T3: a tree keeps its variant, its nested nodes and its cross links.
  if (raw.kind === "tree") {
    if (Object.hasOwn(raw, "variant")) out.variant = raw.variant;
    if (Object.hasOwn(raw, "nodes")) {
      const entries = treeEntries(text);
      out.nodes = list(raw.nodes, (item, index) =>
        treeNode(item, `nodes[${index}]`, entries),
      );
    }
    if (Object.hasOwn(raw, "cross")) out.cross = list(raw.cross, treeCross);
    return;
  }
  // DG-95 E5: an ERD keeps its view keys, schemas, tables, views and relations.
  if (raw.kind === "erd") {
    for (const key of ERD_ROOT_KEYS)
      if (Object.hasOwn(raw, key)) out[key] = raw[key];
    if (Object.hasOwn(raw, "schemas"))
      out.schemas = list(raw.schemas, (item) =>
        object(item) ? pick(item, ERD_SCHEMA_KEYS) : item,
      );
    // In the order written: tables and views are one ordered list (dialect v2 section 10.1), so
    // `views:` before `entities:` must stay first or the published layout would differ.
    for (const key of Object.keys(raw))
      if (key === "entities" || key === "views")
        out[key] = list(raw[key], erdEntity);
    if (Object.hasOwn(raw, "relations"))
      out.relations = list(raw.relations, erdRelation);
    return;
  }
  // DG-174: an illustration keeps its projection, elements and arrows (DG-182: and its scene;
  // DG-183: and its free drawing with its parts; DG-472: and its figure model).
  if (raw.kind === "illustration") {
    if (Object.hasOwn(raw, "projection")) out.projection = raw.projection;
    if (Object.hasOwn(raw, "elements"))
      out.elements = list(raw.elements, illustrationElement);
    if (Object.hasOwn(raw, "arrows"))
      out.arrows = list(raw.arrows, illustrationArrow);
    if (Object.hasOwn(raw, "scene")) out.scene = illustrationScene(raw.scene);
    // DG-183: a free drawing and its parts' title and documentation (the hover card).
    if (Object.hasOwn(raw, "svg")) out.svg = raw.svg;
    if (Object.hasOwn(raw, "parts"))
      out.parts = object(raw.parts)
        ? Object.fromEntries(
            Object.entries(raw.parts).map(([id, entry]) => [
              id,
              object(entry) ? pick(entry, ILLUSTRATION_PART_KEYS) : entry,
            ]),
          )
        : raw.parts;
    // DG-472: a figure model, kept as written as a free drawing's svg is: it is plain data and
    // the compile refuses a model with any finding, so nothing outside the model is drawn.
    if (Object.hasOwn(raw, "figure")) out.figure = raw.figure;
    // DG-476: how the figure is shown (its style and hero drawing), beside the model; without it
    // a published figure in a shader style was drawn as a line figure.
    if (Object.hasOwn(raw, "display"))
      out.display = object(raw.display)
        ? pick(raw.display, FIGURE_DISPLAY_KEYS)
        : raw.display;
    return;
  }
  if (raw.kind !== "sequence") return;
  if (Object.hasOwn(raw, "participants"))
    out.participants = list(raw.participants, participant);
  if (Object.hasOwn(raw, "messages"))
    out.messages = list(raw.messages, message);
  if (Object.hasOwn(raw, "fragments"))
    out.fragments = list(raw.fragments, fragment);
  if (Object.hasOwn(raw, "notes"))
    out.notes = list(raw.notes, (item) =>
      object(item) ? pick(item, SEQUENCE_NOTE_KEYS) : item,
    );
}
/**
 * What the canvas showed when the diagram was published, beyond the file's own text, so the
 * viewer lays out the same scene: the viewer's direction and node style choice (view mode),
 * the zones folded on the canvas, and the lines each note took (index = `notes[]` position).
 */
export interface PublishedViewState {
  direction?: "LR" | "TB";
  nodeStyle?: string;
  collapsed?: readonly string[];
  noteLines?: readonly (number | undefined)[];
}

/** Writes `collapsed` for exactly the folded zones into every zone entry of `value`. */
function foldZones(value: unknown, folded: ReadonlySet<string>): void {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    if (!object(item)) continue;
    const isZone =
      Object.hasOwn(item, "children") || Object.hasOwn(item, "kind");
    if (isZone && typeof item.id === "string") {
      if (folded.has(item.id)) item.collapsed = true;
      else delete item.collapsed;
    }
    foldZones(item.children, folded);
  }
}

/** Comments, internal notes/metrics and unknown extension fields never enter compilation. */
export function sanitizePublishedText(
  text: string,
  catalog: CatalogLookup = new Map(),
  expandsInline: PublishedExpansion = () => false, // DG-94 P4d
  view: PublishedViewState = {},
): string {
  if (text.length > 2_000_000)
    throw new Error("A diagram exceeds the publish text limit.");
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length)
    throw new Error(`Cannot publish invalid YAML: ${doc.errors[0]!.message}`);
  const raw: unknown = doc.toJS({ maxAliasCount: 100 });
  bounded(raw);
  // DG-610: `brand` is kept below, so the check of the published text refuses a wrong value of it
  // (`Off`, empty, `false`, anything unknown), colour or not; such a diagram published before. A
  // line under another name (`Brand: off`) or from a merge key is dropped there instead, and the
  // check would ask for the very line its author thinks they wrote: with a colour, refuse here.
  const brand = readBrand(raw);
  if (brand.state === "invalid" && countedColours(raw).length > 0)
    throw new Error(`Cannot publish: ${brand.message}`);
  const out = pick(raw, ROOT_KEYS);
  if (object(raw)) sequenceKeys(raw, out, text, expandsInline); // DG-92
  for (const key of ["nodes", "zones"])
    // DG-96 T3: a tree's `nodes` are tree nodes, already sanitized above.
    if (Object.hasOwn(out, key) && !(key === "nodes" && out.kind === "tree"))
      out[key] = entries(out[key], catalog, key === "zones");
  if (view.direction) out.direction = view.direction;
  if (view.nodeStyle) out.nodeStyle = view.nodeStyle;
  if (view.collapsed) foldZones(out.zones, new Set(view.collapsed));
  // Notes are private, but their room is part of the layout: keep each as an invisible
  // placeholder of the same height (see `note-placeholder.ts`).
  if (
    object(raw) &&
    Array.isArray(raw.notes) &&
    (raw.kind === undefined || raw.kind === "architecture")
  )
    out.notes = raw.notes.map((note: unknown, index: number) => {
      const at = object(note) ? note.at : undefined;
      const words =
        object(note) && typeof note.text === "string" ? note.text : "";
      // Idempotent: `validateSnapshot` sanitizes the published text again and requires the
      // same text back, so a placeholder already in place is kept as it is.
      return {
        at,
        text: isNotePlaceholder(words)
          ? words
          : notePlaceholder(
              view.noteLines?.[index] ?? estimateNoteLines(words),
            ),
      };
    });
  if (Object.hasOwn(out, "flows"))
    out.flows = list(out.flows, (item) => {
      if (typeof item === "string") return item;
      if (!object(item)) return item;
      if (Object.hasOwn(item, "from") || Object.hasOwn(item, "to"))
        return pick(item, FLOW_KEYS);
      const keys = Object.keys(item);
      if (keys.length !== 1)
        throw new Error("A shorthand flow must have one expression.");
      const key = keys[0]!;
      return {
        [key]: !object(item[key]) ? item[key] : pick(item[key], FLOW_KEYS),
      };
    });
  if (object(out.styles))
    out.styles = Object.fromEntries(
      Object.entries(out.styles).map(([key, value]) => [
        key,
        pick(value, ["tone", "badge"]),
      ]),
    );
  if (object(out.component))
    out.component = pick(out.component, ["icon", "description", "state"]);
  if (object(out.style)) out.style = pick(out.style, ["technical", "visual"]);
  // DG-234: the overview hint keeps only its two keys (zone ids and one element id).
  if (object(out.overview))
    out.overview = pick(out.overview, ["fold", "focal"]);
  if (Object.hasOwn(out, "visual")) out.visual = visual(out.visual);
  if (object(out.story)) {
    out.story = pick(out.story, ["autoplay", "steps"]);
    const story = out.story as Record<string, unknown>;
    story.steps = list(story.steps, (item) => {
      const step = pick(item, [
        "title",
        "targets",
        "text",
        "duration",
        "callouts",
      ]);
      if (Object.hasOwn(step, "callouts"))
        step.callouts = list(step.callouts, (callout) =>
          pick(callout, ["at", "text"]),
        );
      return step;
    });
  }
  return stringify(out, { lineWidth: 0 });
}
export function publicCatalogEntry(value: CatalogEntry): CatalogEntry {
  const out = pick(value, CATALOG_KEYS);
  // DG-240: a part's default artifacts and replicas are drawn like the node's own.
  if (object(out.part))
    out.part = pick(out.part, ["subtitle", "badges", "artifacts", "replicas"]);
  // DG-93 D2b1: a marketecture tile's label and caption come from `tile` (dialect v2 section
  // 8.2), and a ref may name the entry by its `legacyName`, so the viewer draws what the canvas
  // draws.
  if (object(out.tile)) out.tile = pick(out.tile, ["short", "caption"]);
  return out as unknown as CatalogEntry;
}
/** Validate the envelope before any embedded adapter reads it. Rendering validation follows. */
export function validateSnapshot(
  value: unknown,
): asserts value is ViewerSnapshot {
  if (!object(value) || value.version !== 1 || value.root !== "published.yaml")
    throw new Error("This published diagram uses an unsupported version.");
  if (
    Object.keys(value).some(
      (key) =>
        ![
          "version",
          "root",
          "theme",
          "style",
          "contentTheme",
          "themeFonts", // DG-549 part 2
          "documents",
          "catalog",
          "icons",
          "detail", // DG-234
        ].includes(key),
    )
  )
    throw new Error("The published snapshot has unsupported fields.");
  if (
    Object.hasOwn(value, "detail") &&
    value.detail !== "balanced" &&
    value.detail !== "simplified"
  )
    throw new Error("The published detail level is not supported.");
  if (
    typeof value.theme !== "string" ||
    ![
      "light",
      "dark",
      // The organization pack's own scheme names (src/themes/app-theme.ts).
      LIGHT_THEME,
      DARK_THEME,
      "clickhouse-light",
      "clickhouse-dark",
      "salesforce-light",
      "salesforce-dark",
      "snowflake-light",
      "snowflake-dark",
    ].includes(value.theme)
  )
    throw new Error("The published theme is not supported.");
  if (
    !object(value.documents) ||
    !Object.hasOwn(value.documents, value.root) ||
    Object.keys(value.documents).length > MAX_DOCUMENTS
  )
    throw new Error(
      "Published diagrams are missing or exceed the document limit.",
    );
  for (const [path, text] of Object.entries(value.documents)) {
    if (
      !/^[a-zA-Z0-9_./ -]+\.ya?ml$/.test(path) ||
      path.startsWith("/") ||
      path.split("/").some((part) => part === ".." || part === "." || !part)
    )
      throw new Error("Invalid embedded diagram path.");
    // DG-94 P4d: an expansion's `ref` and `expand: true` are public content (the publisher kept
    // them because the canvas draws the expansion), so the check keeps them too.
    if (
      typeof text !== "string" ||
      sanitizePublishedText(text, new Map(), () => true) !== text
    )
      throw new Error(
        "An embedded diagram contains unfiltered authoring fields.",
      );
  }
  if (!Array.isArray(value.catalog) || value.catalog.length > 500)
    throw new Error("Invalid embedded catalog.");
  const strings = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  for (const entry of value.catalog) {
    if (
      !object(entry) ||
      JSON.stringify(publicCatalogEntry(entry as unknown as CatalogEntry)) !==
        JSON.stringify(entry) ||
      typeof entry.name !== "string" ||
      typeof entry.icon !== "string" ||
      typeof entry.label !== "string" ||
      !strings(entry.tags) ||
      !strings(entry.aliases) ||
      typeof entry.vendor !== "string" ||
      typeof entry.slug !== "string" ||
      typeof entry.curated !== "boolean" ||
      ["description", "documentation", "docs", "kind", "capability"].some(
        (key) => entry[key] !== undefined && typeof entry[key] !== "string",
      ) ||
      (typeof entry.documentation === "string" &&
        new TextEncoder().encode(entry.documentation).length > 100_000) ||
      (entry.layoutRole !== undefined &&
        !LAYOUT_ROLES.includes(
          entry.layoutRole as (typeof LAYOUT_ROLES)[number],
        )) ||
      (entry.usableIn !== undefined &&
        (!strings(entry.usableIn) ||
          entry.usableIn.some(
            (kind) => !(DIAGRAM_KINDS as readonly string[]).includes(kind),
          ))) ||
      (entry.generic !== undefined && entry.generic !== true) ||
      (entry.docsUnverified !== undefined &&
        typeof entry.docsUnverified !== "boolean") ||
      (entry.part !== undefined &&
        (!object(entry.part) ||
          Object.keys(entry.part).some(
            (key) =>
              !["subtitle", "badges", "artifacts", "replicas"].includes(key),
          ) ||
          (entry.part.subtitle !== undefined &&
            typeof entry.part.subtitle !== "string") ||
          (entry.part.badges !== undefined && !strings(entry.part.badges)) ||
          (entry.part.artifacts !== undefined &&
            (!Array.isArray(entry.part.artifacts) ||
              entry.part.artifacts.length < 1 ||
              entry.part.artifacts.length > 8 ||
              entry.part.artifacts.some(
                (item) =>
                  !object(item) ||
                  Object.keys(item).length !== 2 ||
                  typeof item.name !== "string" ||
                  !item.name ||
                  typeof item.version !== "string" ||
                  !item.version,
              ))) ||
          (entry.part.replicas !== undefined &&
            (!Number.isInteger(entry.part.replicas) ||
              (entry.part.replicas as number) < 1 ||
              (entry.part.replicas as number) > 999))))
    )
      throw new Error("Invalid embedded catalog entry.");
  }
  const publicCatalog = catalogLookupOf(
    value.catalog as unknown as CatalogEntry[],
  );
  for (const text of Object.values(value.documents)) {
    // DG-94 P4d: kept expansions are public, as in `validateSnapshot`'s check.
    if (
      sanitizePublishedText(text as string, publicCatalog, () => true) !== text
    )
      throw new Error(
        "An embedded diagram contains a private catalog-supplied note.",
      );
  }
  if (!object(value.icons) || Object.keys(value.icons).length > 500)
    throw new Error("Invalid embedded icon set.");
  const image = (src: unknown) =>
    typeof src === "string" &&
    /^data:image\/(svg\+xml|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(src) &&
    src.length <= 1_000_000;
  for (const icon of Object.values(value.icons)) {
    if (
      !object(icon) ||
      Object.keys(icon).some(
        (key) => !["label", "src", "dark", "preserveColors"].includes(key),
      ) ||
      (icon.preserveColors !== undefined &&
        typeof icon.preserveColors !== "boolean") ||
      typeof icon.label !== "string" ||
      !image(icon.src) ||
      !(
        icon.dark === undefined ||
        icon.dark === "keep" ||
        icon.dark === "mono" ||
        (object(icon.dark) &&
          Object.keys(icon.dark).length === 1 &&
          image(icon.dark.src))
      )
    )
      throw new Error("Invalid embedded icon.");
  }
  const rootData = parseDocument(value.documents[value.root] as string).toJS({
    maxAliasCount: 100,
  }) as Record<string, unknown>;
  validatePublishedStyle(value.style, value.theme, rootData.style);
  if (value.contentTheme !== undefined)
    validateResolvedContentTheme(value.contentTheme);
  validateThemeFonts(value.themeFonts, value.contentTheme);
  if (JSON.stringify(value).length > MAX_SNAPSHOT_BYTES)
    throw new Error("The published snapshot exceeds its size limit.");
}

const EMBEDDED_FONT =
  /^data:font\/(?:woff2|ttf|otf);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * DG-549 part 2: the embedded font files are exactly those the content theme's typefaces name,
 * each a font data address. A file named but not embedded would make the page read the network;
 * one embedded but not named is content no theme asked for. Either refuses the snapshot.
 */
function validateThemeFonts(
  fonts: unknown,
  contentTheme: ResolvedContentTheme | undefined,
): void {
  const named = typefaceHashes(contentTheme?.typefaces);
  if (fonts === undefined) {
    if (named.length)
      throw new Error(
        "The published theme names font files it does not embed.",
      );
    return;
  }
  if (!object(fonts))
    throw new Error("The published snapshot has invalid theme fonts.");
  const keys = Object.keys(fonts).sort();
  if (
    keys.length !== named.length ||
    keys.some((key, index) => key !== named[index]) ||
    Object.values(fonts).some(
      (url) => typeof url !== "string" || !EMBEDDED_FONT.test(url),
    )
  )
    throw new Error("The published snapshot has invalid theme fonts.");
}

/** Validate references and story targets against exactly what the customer receives. */
export function validateSnapshotContent(snapshot: ViewerSnapshot): void {
  const catalog = catalogLookupOf(snapshot.catalog);
  const files = new Map(
    Object.entries(snapshot.documents).map(([path, text]) => [
      path,
      { text, mtime: 1 },
    ]),
  );
  const iconNames = new Set([
    ...Object.keys(snapshot.icons),
    ...LUCIDE_NAMES.map((name) => `lucide/${name}`),
  ]);
  for (const [path, text] of Object.entries(snapshot.documents)) {
    const checked = checkText(text, iconNames, { catalog, files });
    if (!checked.ok || !checked.ast || !checked.spec)
      throw new Error(
        `Invalid embedded diagram ${path}: ${checked.issues.find((issue) => issue.severity === "error")?.message ?? "Not a diagram."}`,
      );
    const table = buildComponentTable(checked.ast, files, {
      catalog,
      iconNames,
    });
    for (const ref of table.values())
      if (ref.status !== "ok")
        throw new Error(`Invalid embedded reference: ${ref.status}.`);
  }
}
export function freezeSnapshot(snapshot: ViewerSnapshot): ViewerSnapshot {
  const freeze = (value: unknown) => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  };
  freeze(snapshot);
  return snapshot;
}
