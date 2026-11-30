// DG-347: the organization pack's catalog layered over the base catalog (docs/organization-pack.md,
// "Catalog"). Pure and text-preserving: the release catalog is source text (the hosted seed stores
// it byte for byte), so a pack that only adds entries yields exactly base text plus pack text.
// Shared by the browser bundle and the content engine (`release-catalog.ts`), the catalog
// file modules and the tests. No filesystem, no pack loading: callers pass the texts in.
import { isMap, isScalar, parse, parseDocument, stringify } from "yaml";
import { layerMap, PackLayerError } from "../spec/pack-layering.mjs";

const isRecord = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function mapDocument(text, label) {
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length)
    throw new PackLayerError(
      `${label} is not valid YAML (${doc.errors[0].message.split("\n")[0]})`,
    );
  if (doc.contents === null) return doc;
  if (!isMap(doc.contents))
    throw new PackLayerError(`${label} must be a map of entries by id`);
  return doc;
}

const withNewline = (text) =>
  text === "" || text.endsWith("\n") ? text : `${text}\n`;

const lineStart = (text, at) => text.lastIndexOf("\n", at - 1) + 1;

/** The offset after the line holding the last character before `end` (its newline included). */
function lineEnd(text, end) {
  const at = text.indexOf("\n", Math.max(0, end - 1));
  return at === -1 ? text.length : at + 1;
}

/** A written one-line scalar token (plain or quoted), the kind whose text can be swapped in place. */
const inlineScalar = (node) =>
  isScalar(node) &&
  Boolean(node.range) &&
  node.range[1] > node.range[0] &&
  node.type !== "BLOCK_LITERAL" &&
  node.type !== "BLOCK_FOLDED";

/** One field of a block entry as source lines: its key line through the last line of its value. */
function fieldLines(text, pair) {
  const start = lineStart(text, pair.key.range[0]);
  const end = lineEnd(text, pair.value?.range?.[1] ?? pair.key.range[1]);
  return { start, end, indent: pair.key.range[0] - start };
}

/** `lines` moved from one field indentation to another (blank lines stay blank). */
function reindent(lines, from, to) {
  const pad = " ".repeat(to);
  return lines
    .split("\n")
    .map((line, index, all) =>
      index === all.length - 1 && line === ""
        ? line
        : line.trim() === ""
          ? ""
          : pad + line.slice(Math.min(from, line.length - line.trimStart().length)),
    )
    .join("\n");
}

/**
 * One base entry with a pack entry over it, as text edits of the base file. Both block maps: each
 * pack field is copied as the pack file writes it. A one-line scalar over a one-line scalar swaps
 * the value token only; a field the base entry has is replaced line for line; a field it lacks is
 * inserted after its last field. Every other byte of the base file stays. Otherwise (a flow map on
 * either side) the entry is re-rendered alone.
 */
function overrideEdits(text, pair, packText, packPair, id) {
  const entry = pair.value;
  const over = packPair.value;
  if (!isMap(entry) || entry.flow || !entry.items.length || over.flow)
    return wholeEntry(
      text,
      pair,
      { ...entry?.toJSON?.(), ...over.toJSON() },
      id,
    );
  const indent = fieldLines(text, entry.items[0]).indent;
  const last = entry.items[entry.items.length - 1];
  const insertAt = fieldLines(text, last).end;
  const edits = [];
  const inserted = [];
  for (const field of over.items) {
    const name = field.key?.value;
    const target = entry.items.find((item) => item.key?.value === name);
    if (target && inlineScalar(target.value) && inlineScalar(field.value)) {
      edits.push({
        start: target.value.range[0],
        end: target.value.range[1],
        text: packText.slice(field.value.range[0], field.value.range[1]),
      });
      continue;
    }
    const source = fieldLines(packText, field);
    const lines = reindent(
      withNewline(packText.slice(source.start, source.end)),
      source.indent,
      indent,
    );
    if (target) {
      const { start, end } = fieldLines(text, target);
      edits.push({ start, end, text: lines });
    } else inserted.push(lines);
  }
  if (inserted.length) {
    // The entry's last line may lack a newline at the end of the file.
    const lead = text.slice(0, insertAt).endsWith("\n") ? "" : "\n";
    edits.push({ start: insertAt, end: insertAt, text: lead + inserted.join("") });
  }
  return edits;
}

/**
 * The pack file's replacement for the base file's leading comment: the lines between a `---` line
 * and the first entry. Comment lines above `---` (all of them, without one) describe the pack file
 * only. `null`: the base file keeps its own.
 */
function headerText(doc, text) {
  const first = doc.contents?.items?.[0]?.key;
  const end = first?.range ? lineStart(text, first.range[0]) : text.length;
  const lines = text.slice(0, end).split("\n");
  const marker = lines.findIndex((line) => line.trimEnd() === "---");
  return marker === -1 ? null : lines.slice(marker + 1).join("\n");
}

function wholeEntry(text, pair, merged, id) {
  const start = text.lastIndexOf("\n", pair.key.range[0] - 1) + 1;
  const end = pair.value?.range ? pair.value.range[2] : pair.key.range[2];
  const rendered = stringify({ [id]: merged }, { lineWidth: 0 });
  const tail = text.slice(start, end).endsWith("\n") ? "" : "\n";
  return [{ start, end, text: rendered.slice(0, rendered.length - tail.length) }];
}

/**
 * Layers a pack's entries file over the base entries file of the same vendor (`catalog/<vendor>.yaml`
 * or `catalog/parts/<vendor>.yaml`). Every base entry stays in base order; a pack entry with a base id
 * replaces only the fields it names, in place (`overrideEdits`); a new id is appended in pack order,
 * as the pack file writes it. A pack that adds only new ids yields the base text followed by the
 * pack text from its first entry on. Comment lines between a `---` line and the pack's first entry
 * replace the base file's leading comment.
 *
 * DG-350: `placement` (the manifest's `catalog.placement.<vendor>`) puts a new id right after a
 * base entry instead of at the end: `{ "<new id>": { after: "<base id>" } }`. Its text goes in
 * front of the base entry that follows the anchor (after the anchor's own field edits); several
 * new ids after one anchor keep pack order. A placement whose id the pack file does not add, or
 * whose anchor names no base entry, is an error.
 *
 * @param {string} baseText
 * @param {string} packText
 * @param {string} [label] names the files in an error
 * @param {Record<string, { after: string }>} [placement]
 * @returns {string}
 */
export function layerEntriesText(
  baseText,
  packText,
  label = "catalog",
  placement = {},
) {
  const base = mapDocument(baseText, `base ${label}`);
  const pack = mapDocument(packText, `pack ${label}`);
  const baseItems = base.contents?.items ?? [];
  const basePairs = new Map(
    baseItems.map((pair) => [String(pair.key?.value), pair]),
  );
  const edits = [];
  const placed = [];
  // Placed after a last base entry that ends without a newline: first of the appended entries.
  const afterLast = [];
  const additions = [];
  const packPairs = pack.contents?.items ?? [];
  const packIds = new Set(packPairs.map((pair) => String(pair.key?.value)));
  for (const [id, rule] of Object.entries(placement ?? {})) {
    if (!packIds.has(id) || basePairs.has(id))
      throw new PackLayerError(
        `placement of "${id}" in ${label}: the pack file adds no entry "${id}"`,
        { id },
      );
    if (!isRecord(rule) || !basePairs.has(String(rule.after)))
      throw new PackLayerError(
        `placement of "${id}" in ${label}: "after" must name a base entry (got ${JSON.stringify(rule?.after)})`,
        { id },
      );
  }
  packPairs.forEach((pair, index) => {
    const id = String(pair.key?.value);
    const target = basePairs.get(id);
    if (!target) {
      // A new entry is taken as the pack file writes it, up to the next pack entry.
      const next = packPairs[index + 1]?.key?.range;
      const entry = withNewline(
        packText.slice(
          lineStart(packText, pair.key.range[0]),
          next ? lineStart(packText, next[0]) : packText.length,
        ),
      );
      const anchor = Object.hasOwn(placement ?? {}, id)
        ? basePairs.get(String(placement[id].after))
        : null;
      // After the anchor's last line, where a field it gains would go (`overrideEdits`).
      const at = anchor
        ? lineEnd(baseText, anchor.value?.range?.[1] ?? anchor.key.range[1])
        : -1;
      if (anchor && baseText.slice(0, at).endsWith("\n"))
        placed.push({ start: at, end: at, text: entry });
      else if (anchor) afterLast.push(entry);
      else additions.push(entry);
      return;
    }
    if (!isMap(pair.value))
      throw new PackLayerError(
        `pack ${label} entry "${id}" must be a map of fields`,
        { id },
      );
    edits.push(...overrideEdits(baseText, target, packText, pair, id));
  });
  const header = headerText(pack, packText);
  if (header !== null) {
    const first = base.contents?.items?.[0]?.key?.range;
    edits.push({
      start: 0,
      end: first ? lineStart(baseText, first[0]) : baseText.length,
      text: header,
    });
  }
  // Edits apply from the end of the file backwards; of two at one offset, the one applied later
  // lands in front. So placed entries go first (they follow the anchor's own field edits), each
  // anchor's entries in reverse (they keep pack order). The sort is stable.
  const ordered = [...placed.reverse(), ...edits];
  let next = baseText;
  for (const edit of ordered.sort((a, b) => b.start - a.start || b.end - a.end))
    next = next.slice(0, edit.start) + edit.text + next.slice(edit.end);
  const appended = [...afterLast, ...additions];
  if (!appended.length) return next;
  return withNewline(next) + appended.join("");
}

const LAYOUT_MAPS = ["labels", "folders", "entries"];

function layoutData(text, label) {
  let value;
  try {
    value = parse(text, { uniqueKeys: true }) ?? {};
  } catch (error) {
    throw new PackLayerError(
      `${label} is not valid YAML (${String(error.message).split("\n")[0]})`,
    );
  }
  if (!isRecord(value)) throw new PackLayerError(`${label} must be a map`);
  return value;
}

function rootId(root, label) {
  if (!isRecord(root) || typeof root.id !== "string" || !root.id)
    throw new PackLayerError(`${label} roots must each have an id`);
  return root.id;
}

/**
 * The folder layout (`catalog/.folders.yaml`) with the pack's layout over it. `labels`, `folders`
 * and `entries` layer as maps (a pack key replaces or adds); other top-level fields (`version`, a
 * curation marker) take the pack's value. `roots`: the pack's list orders the roots it names (a
 * named base root keeps its fields unless the pack sets them); base roots it does not name follow
 * in base order. When the pack's layout already holds every base key, it is the result, byte for
 * byte; otherwise the missing base keys are added to the pack's text.
 *
 * @param {string} baseText
 * @param {string} packText
 * @returns {string}
 */
export function layerLayoutText(baseText, packText) {
  const base = layoutData(baseText, "base catalog layout");
  const pack = layoutData(packText, "pack catalog layout");
  const doc = parseDocument(packText);
  let changed = false;
  for (const [key, value] of Object.entries(base)) {
    if (key === "roots" || LAYOUT_MAPS.includes(key)) continue;
    if (!Object.hasOwn(pack, key)) {
      doc.set(key, value);
      changed = true;
    }
  }
  for (const section of LAYOUT_MAPS) {
    const baseMap = base[section] ?? {};
    const packMap = pack[section] ?? {};
    const merged = layerMap(baseMap, packMap);
    for (const key of Object.keys(merged))
      if (!Object.hasOwn(packMap, key)) {
        if (!doc.has(section)) doc.set(section, doc.createNode({}));
        doc.setIn([section, key], merged[key]);
        changed = true;
      }
  }
  const baseRoots = base.roots ?? [];
  const packRoots = pack.roots ?? [];
  const named = new Set(packRoots.map((root) => rootId(root, "pack layout")));
  const baseById = new Map(
    baseRoots.map((root) => [rootId(root, "base layout"), root]),
  );
  const roots = [
    ...packRoots.map((root) => ({ ...baseById.get(root.id), ...root })),
    ...baseRoots.filter((root) => !named.has(root.id)),
  ];
  const sameRoots =
    roots.length === packRoots.length &&
    roots.every(
      (root, index) =>
        JSON.stringify(root) === JSON.stringify(packRoots[index]),
    );
  if (!sameRoots) {
    doc.set("roots", roots);
    changed = true;
  }
  return changed ? doc.toString({ lineWidth: 0 }) : packText;
}

/**
 * The release catalog with the pack's catalog over it: `{ vendors, parts, hierarchy }` source texts
 * by vendor id. A pack vendor or parts file whose id names no base file is added as it is; one that
 * names a base file layers over it by entry id (`layerEntriesText`); a pack layout layers over the
 * base layout (`layerLayoutText`). Base files always stay; vendors come in file-name order.
 * `pack.placement` (manifest `catalog.placement`, DG-350) places new parts entries by parts file:
 * `{ "<vendor>": { "<new id>": { after: "<base id>" } } }`; it must name a pack parts file that
 * layers over a base parts file.
 *
 * @param {{ vendors: Record<string,string>, parts: Record<string,string>, hierarchy: string|null }} base
 * @param {{ vendors?: Record<string,string>, parts?: Record<string,string>, hierarchy?: string|null, placement?: Record<string, Record<string, { after: string }>> }} [pack]
 */
export function layerReleaseCatalog(base, pack = {}) {
  const placement = pack.placement ?? {};
  if (!isRecord(placement))
    throw new PackLayerError("catalog.placement must be a map of parts files");
  for (const [vendor, rules] of Object.entries(placement))
    if (
      !isRecord(rules) ||
      !Object.hasOwn(pack.parts ?? {}, vendor) ||
      !Object.hasOwn(base.parts ?? {}, vendor)
    )
      throw new PackLayerError(
        `catalog.placement.${vendor}: names no pack parts file that layers over a base parts file catalog/parts/${vendor}.yaml`,
        { id: vendor },
      );
  // Vendors in file-name order (`<vendor>.yaml`), the order the base folder lists them in.
  const layer = (baseTexts, packTexts = {}, folder, placed = {}) => {
    const out = { ...baseTexts };
    for (const [vendor, text] of Object.entries(packTexts))
      out[vendor] = Object.hasOwn(baseTexts, vendor)
        ? layerEntriesText(
            baseTexts[vendor],
            text,
            `${folder}${vendor}.yaml`,
            placed[vendor],
          )
        : text;
    const file = (vendor) => `${vendor}.yaml`;
    return Object.fromEntries(
      Object.keys(out)
        .sort((a, b) => (file(a) < file(b) ? -1 : file(a) > file(b) ? 1 : 0))
        .map((vendor) => [vendor, out[vendor]]),
    );
  };
  const hierarchy =
    typeof pack.hierarchy === "string"
      ? typeof base.hierarchy === "string"
        ? layerLayoutText(base.hierarchy, pack.hierarchy)
        : pack.hierarchy
      : base.hierarchy;
  return {
    vendors: layer(base.vendors, pack.vendors, "catalog/"),
    parts: layer(base.parts, pack.parts, "catalog/parts/", placement),
    hierarchy,
  };
}

/** `"catalog/parts/generic.yaml"` → `"generic"`: a pack catalog file's vendor id. */
export function catalogFileVendor(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.endsWith(".yaml") ? name.slice(0, -".yaml".length) : name;
}
