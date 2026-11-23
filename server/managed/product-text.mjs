/**
 * The text of a product file written by the server (DG-256, RS-22 contract
 * §5 and §6): the first revision of a new product (`createProduct`), the
 * `children` edit a sub-product move makes ("Sub-product moved"), and the
 * key-by-key edits of DG-257 (the `PUT /api/v1/products/{id}/…` commands, the
 * `product_*` edit tools and the Product page's in-place editing, which runs
 * the same functions in the browser). Each keeps every other byte of the
 * author's text it can (comments, key order, the keys it does not touch).
 * Pure: no I/O, nothing but the YAML reader.
 *
 * DG-441: every function that reads a product's text holds it to the YAML write bounds first
 * (safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`, the bounds a product's save holds), so
 * a text stored before DG-64 that is past one is never parsed: it reads as a text that cannot be
 * edited in place (null), as an unreadable one does.
 */
import { parseDocument, isMap, isScalar, isSeq } from "yaml";
import { PRODUCT_ICON_CATALOG } from "./profile-kinds.mjs";
import { yamlWriteProblem } from "./safe-yaml.mjs";

const written = (doc) =>
  doc.toString({ lineWidth: 0, flowCollectionPadding: false });

/**
 * DG-441: product text `text` parsed, or null when it is not a string or is past a YAML write
 * bound (never parsed then).
 */
const parsed = (text) =>
  yamlWriteProblem(text) === null
    ? parseDocument(text, { uniqueKeys: true })
    : null;

/**
 * The first revision of a new product file: `name`, `slug` and `summary`
 * when given (contract §5: "summary empty" otherwise, so absent).
 */
export function newProductText({ name, slug, summary }) {
  const doc = parseDocument("{}");
  doc.contents = doc.createNode({
    name,
    slug,
    ...(typeof summary === "string" && summary.length ? { summary } : {}),
  });
  return written(doc);
}

/**
 * `text` with `ws/<drop>` removed from `children` (the key goes when it
 * empties) and/or `ws/<add>` appended (once). `null` when the text is not a
 * readable mapping or nothing changes: a product file the server cannot
 * edit in place keeps its text (its next save's checks report the child).
 */
export function productChildrenText(text, { drop = null, add = null }) {
  const doc = parsed(text);
  if (!doc || doc.errors.length || !isMap(doc.contents)) return null;
  const node = doc.get("children", true);
  if (node !== undefined && node !== null && !isSeq(node)) return null;
  const list = node ? node.items.map((item) => item?.value ?? item) : [];
  let next = list.filter((id) => drop === null || id !== `ws/${drop}`);
  if (add !== null && !next.includes(`ws/${add}`))
    next = [...next, `ws/${add}`];
  if (next.length === list.length && next.every((id, i) => id === list[i]))
    return null;
  if (!next.length) doc.delete("children");
  else if (node && add === null) {
    // Only a drop: remove the dropped items, keeping the others' comments.
    node.items = node.items.filter(
      (item) => (item?.value ?? item) !== `ws/${drop}`,
    );
  } else if (node) {
    node.items = node.items.filter(
      (item) => drop === null || (item?.value ?? item) !== `ws/${drop}`,
    );
    node.items.push(doc.createNode(`ws/${add}`));
  } else doc.set("children", doc.createNode(next));
  return written(doc);
}

/**
 * DG-259: the second revision of a product made from a catalog entry
 * (createProductFromCatalog and the starter products): `text` (the
 * product's first revision) with `catalog` set to the entry's reference,
 * `defaults.icon` to `ws/<icon>` when an Image asset was made from the
 * entry's icon (null: none, the entry's built-in icon shows instead), and
 * `attributes.help` to the entry's documentation address when it has one.
 * Every other key and comment stays. `null` when the text is not a
 * readable mapping.
 */
export function productFromCatalogText(text, { catalog, icon, help }) {
  const doc = parsed(text);
  if (!doc || doc.errors.length || !isMap(doc.contents)) return null;
  doc.set("catalog", catalog);
  if (icon !== null) doc.setIn(["defaults", "icon"], `ws/${icon}`);
  if (typeof help === "string" && help.length)
    doc.setIn(["attributes", "help"], help);
  return written(doc);
}

/** The top-level keys in the grammar's order (contract §1): a new key goes into it. */
export const PRODUCT_KEY_ORDER = Object.freeze([
  "name",
  "slug",
  "summary",
  "catalog",
  "defaults",
  "gallery",
  "children",
  "people",
  "attributes",
]);

/** The slots of `defaults` (contract §1), in the grammar's order. */
export const PRODUCT_DEFAULT_KINDS = Object.freeze([
  "icon",
  "illustration",
  "documentation",
  "presentation",
]);

/** The text as an editable mapping (an empty text is an empty one), or null (past a YAML bound too). */
function editable(text) {
  const doc = parsed(text);
  if (!doc || doc.errors.length) return null;
  if (doc.contents === null) {
    doc.contents = doc.createNode({});
    return doc;
  }
  return isMap(doc.contents) ? doc : null;
}

const keyOf = (pair) =>
  isScalar(pair?.key) ? String(pair.key.value) : String(pair?.key ?? "");

const block = (doc, value) => {
  const node = doc.createNode(value);
  if (isSeq(node) || isMap(node)) node.flow = false;
  return node;
};

const absent = (node) =>
  node === undefined ||
  node === null ||
  (isScalar(node) && node.value === null);

/**
 * A pair's value replaced by `node`, keeping the comment written after the old value (`name: X
 * # the brand name`): a scalar written over a scalar changes only its value (and drops a quoting
 * style the new text may not fit); another node takes the old one's trailing comment.
 */
function replaceValue(pair, node) {
  const old = pair.value;
  if (isScalar(old) && isScalar(node)) {
    old.value = node.value;
    old.type = undefined;
    return;
  }
  if (old && typeof old === "object" && old.comment && !node.comment)
    node.comment = old.comment;
  pair.value = node;
}

/** Sets `key` of `map` where it stands, else inserts it before the first key ranked after it. */
function setRanked(doc, map, key, node, order) {
  const pair = map.items.find((item) => keyOf(item) === key);
  if (pair) {
    replaceValue(pair, node);
    return;
  }
  const rank = order.indexOf(key);
  let at = map.items.length;
  for (let i = 0; i < map.items.length; i += 1)
    if (order.indexOf(keyOf(map.items[i])) > rank) {
      at = i;
      break;
    }
  map.items.splice(at, 0, doc.createPair(key, node));
}

const setTop = (doc, key, node) =>
  setRanked(doc, doc.contents, key, node, PRODUCT_KEY_ORDER);

/** The mapping at the top-level `key`: null when absent, false when it is not a mapping. */
function mapAt(doc, key) {
  const node = doc.get(key, true);
  if (absent(node)) return null;
  return isMap(node) ? node : false;
}

/**
 * `text` with the header fields written (the Product page's name and summary): `name` replaces
 * the value where it stands; a `summary` of null or "" removes the key. `null` when the text is
 * not a mapping the page can change (the person fixes it in Source).
 */
export function productHeaderText(text, { name, summary } = {}) {
  const doc = editable(text);
  if (!doc) return null;
  if (typeof name === "string") setTop(doc, "name", doc.createNode(name));
  if (summary === null || summary === "") doc.delete("summary");
  else if (typeof summary === "string")
    setTop(doc, "summary", doc.createNode(summary));
  return written(doc);
}

/**
 * `text` with `defaults.<kind>` set to `ws/<documentId>`, or removed for null (contract §6
 * `setProductDefault`); `defaults` goes when it empties. A catalog icon is
 * `productIconCatalogText`'s. `null` when `kind` is not a slot or the
 * text or its `defaults` cannot be edited in place.
 */
export function productDefaultText(text, kind, documentId) {
  if (!PRODUCT_DEFAULT_KINDS.includes(kind)) return null;
  return defaultText(
    text,
    kind,
    documentId === null ? null : `ws/${documentId}`,
  );
}

/**
 * Whether `value` is a catalog entry reference a product's `defaults.icon` may hold (DG-311:
 * `catalog/<vendor>/<entry>`, never `catalog/lucide/…`; profile-kinds.mjs PRODUCT_ICON_CATALOG).
 */
export function isProductIconCatalog(value) {
  return (
    typeof value === "string" &&
    value.length <= PRODUCT_ICON_CATALOG.max &&
    new RegExp(PRODUCT_ICON_CATALOG.pattern).test(value) &&
    !PRODUCT_ICON_CATALOG.refused.some((prefix) => value.startsWith(prefix))
  );
}

/**
 * DG-311: `text` with `defaults.icon` set to the catalog entry reference `catalog` (a reference
 * that follows the entry, not a copied image), kept where the slot stands or put in the
 * grammar's order, as `productDefaultText` writes a `ws/` icon; clear the slot with
 * `productDefaultText(text, "icon", null)`. `null` when `catalog` is not
 * `catalog/<vendor>/<entry>` (or names `catalog/lucide/…`) or the text or its `defaults` cannot
 * be edited in place.
 */
export function productIconCatalogText(text, catalog) {
  if (!isProductIconCatalog(catalog)) return null;
  return defaultText(text, "icon", catalog);
}

/** `text` with `defaults.<kind>` set to `value`, or removed for null (`productDefaultText`). */
function defaultText(text, kind, value) {
  const doc = editable(text);
  if (!doc) return null;
  const map = mapAt(doc, "defaults");
  if (map === false) return null;
  if (value === null) {
    if (map) {
      map.delete(kind);
      if (!map.items.length) doc.delete("defaults");
    }
    return written(doc);
  }
  const node = doc.createNode(value);
  if (map) setRanked(doc, map, kind, node, PRODUCT_DEFAULT_KINDS);
  else setTop(doc, "defaults", block(doc, { [kind]: value }));
  return written(doc);
}

/**
 * `text` with `gallery` or `children` set to `documentIds` in that order (contract §6
 * `setProductGallery`, `setProductChildren`; the page's reorder, add and remove): an item kept
 * keeps its node and comments, the key goes when the list empties. `null` when the text or the
 * list cannot be edited in place.
 */
export function productListText(text, key, documentIds) {
  if ((key !== "gallery" && key !== "children") || !Array.isArray(documentIds))
    return null;
  const doc = editable(text);
  if (!doc) return null;
  const wanted = documentIds.map((id) => `ws/${id}`);
  const node = doc.get(key, true);
  if (!wanted.length) doc.delete(key);
  else if (absent(node)) setTop(doc, key, block(doc, wanted));
  else if (!isSeq(node)) return null;
  else {
    const kept = new Map();
    for (const item of node.items) {
      const value = isScalar(item) ? item.value : null;
      if (typeof value === "string" && !kept.has(value)) kept.set(value, item);
    }
    node.items = wanted.map(
      (value) => kept.get(value) ?? doc.createNode(value),
    );
  }
  return written(doc);
}

/**
 * `text` with `people.<category>` set to `subjects` in that order (contract §6
 * `setProductPeople`): a person kept keeps their item and its comments, a new one is
 * `{subject}`; the category goes when it empties and `people` when no category is left. `null`
 * when the text or `people` cannot be edited in place.
 */
export function productPeopleText(text, category, subjects) {
  if (typeof category !== "string" || !Array.isArray(subjects)) return null;
  const doc = editable(text);
  if (!doc) return null;
  const people = mapAt(doc, "people");
  if (people === false) return null;
  const entries = (list) =>
    block(
      doc,
      list.map((subject) => ({ subject })),
    );
  if (!subjects.length) {
    if (people) {
      people.delete(category);
      if (!people.items.length) doc.delete("people");
    }
    return written(doc);
  }
  if (!people) {
    setTop(doc, "people", block(doc, {}));
    doc
      .get("people", true)
      .items.push(doc.createPair(category, entries(subjects)));
    return written(doc);
  }
  const list = people.get(category, true);
  if (absent(list)) {
    const pair = people.items.find((item) => keyOf(item) === category);
    if (pair) pair.value = entries(subjects);
    else people.items.push(doc.createPair(category, entries(subjects)));
    return written(doc);
  }
  if (!isSeq(list)) return null;
  const kept = new Map();
  for (const item of list.items) {
    const subject = isMap(item) ? item.get("subject") : undefined;
    if (typeof subject === "string" && !kept.has(subject))
      kept.set(subject, item);
  }
  list.items = subjects.map(
    (subject) => kept.get(subject) ?? block(doc, { subject }),
  );
  return written(doc);
}

/**
 * `text` with one attribute written (the Product page's facts column): `value` set at `key`
 * where it stands (renamed in place from `from` when given, so its position and comments stay),
 * appended at the end of `attributes` when new; a `value` of null removes the attribute, and
 * `attributes` goes when it empties. A list is written as a block sequence. `null` when the text
 * or `attributes` cannot be edited in place, or `key` already names another attribute.
 */
export function productAttributeText(text, key, value, { from = key } = {}) {
  if (typeof key !== "string" || typeof from !== "string") return null;
  const doc = editable(text);
  if (!doc) return null;
  const attributes = mapAt(doc, "attributes");
  if (attributes === false) return null;
  if (value === null) {
    if (attributes) {
      attributes.delete(from);
      if (!attributes.items.length) doc.delete("attributes");
    }
    return written(doc);
  }
  const node = block(doc, value);
  if (!attributes) {
    setTop(doc, "attributes", block(doc, {}));
    doc.get("attributes", true).items.push(doc.createPair(key, node));
    return written(doc);
  }
  if (key !== from && attributes.items.some((item) => keyOf(item) === key))
    return null;
  const pair = attributes.items.find((item) => keyOf(item) === from);
  if (!pair) attributes.items.push(doc.createPair(key, node));
  else {
    if (key !== from) {
      if (isScalar(pair.key)) pair.key.value = key;
      else pair.key = doc.createNode(key);
    }
    replaceValue(pair, node);
  }
  return written(doc);
}

/** A node's plain value (a scalar's value, a list's items), for comparison. */
const plainValue = (node) =>
  node && typeof node.toJSON === "function" ? node.toJSON() : node;
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * DG-314: `text` with its `attributes` written as a whole (`product_attributes_set`,
 * `PUT …/attributes`). Replace (`merge` false): `attributes` becomes exactly `attributes`;
 * merge: each key of `attributes` is set, and a key whose value is null removed. A key kept
 * stays where it stands with its comments, and is not touched when its value is unchanged; a
 * new key is appended at the end; `attributes` goes when it empties. A list is written as a
 * block sequence. The values are not checked here (product-attributes.mjs). `null` when the
 * text or `attributes` cannot be edited in place.
 */
export function productAttributesText(
  text,
  attributes,
  { merge = false } = {},
) {
  if (
    attributes === null ||
    typeof attributes !== "object" ||
    Array.isArray(attributes)
  )
    return null;
  const doc = editable(text);
  if (!doc) return null;
  let map = mapAt(doc, "attributes");
  if (map === false) return null;
  if (!merge && map)
    map.items = map.items.filter((item) =>
      Object.hasOwn(attributes, keyOf(item)),
    );
  for (const [key, value] of Object.entries(attributes)) {
    const pair = map ? map.items.find((item) => keyOf(item) === key) : null;
    if (value === null) {
      if (pair) map.items = map.items.filter((item) => item !== pair);
      continue;
    }
    if (pair) {
      if (!sameValue(plainValue(pair.value), value))
        replaceValue(pair, block(doc, value));
      continue;
    }
    if (!map) {
      setTop(doc, "attributes", block(doc, {}));
      map = doc.get("attributes", true);
    }
    map.items.push(doc.createPair(key, block(doc, value)));
  }
  if (map && !map.items.length) doc.delete("attributes");
  return written(doc);
}

/**
 * DG-314: `text` with the product's own `catalog` key set to the entry reference `catalog`
 * where it stands (else in the grammar's order), or removed for null (`product_catalog_set`,
 * `PUT …/catalog`). It is not `defaults.icon` (`productIconCatalogText`). The reference is not
 * checked here. `null` when the text cannot be edited in place.
 */
export function productCatalogText(text, catalog) {
  if (catalog !== null && typeof catalog !== "string") return null;
  const doc = editable(text);
  if (!doc) return null;
  if (catalog === null) doc.delete("catalog");
  else if (plainValue(doc.get("catalog", true)) !== catalog)
    setTop(doc, "catalog", doc.createNode(catalog));
  return written(doc);
}
