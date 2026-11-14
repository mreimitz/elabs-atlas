/**
 * The profile kinds (DG-260, RS-23 contract §1): one key table per kind of
 * profile file, the small YAML mapping that makes its folder a project (and,
 * from DG-256, a product). profile-descriptor.mjs is the one inspector of
 * every table; a new kind is one more table. Pure data: no I/O, no imports.
 *
 * A table is `{ kind, maxBytes, titleKey, keys }`: `maxBytes` the most UTF-8
 * bytes of a file, `titleKey` the key whose value is the document's title
 * and its folder's name, `keys` the top-level keys in form order. Each key is
 * `{ key, required?, onlyWhen?, ...spec }`; `onlyWhen: { key, equals }`
 * allows the key only while a sibling holds that value (else
 * `unknown-prop`). A spec is one of:
 *
 * - `{ type: "text", min, max }`: a string of `min`..`max` code points; with
 *   `min` 1 a blank one counts as missing;
 * - `{ type: "pattern", pattern }`: a string matching `pattern`;
 * - `{ type: "enum", values }`: one of `values`;
 * - `{ type: "date" }`: a calendar date `YYYY-MM-DD`;
 * - `{ type: "url", max, protocols }`: an absolute URL of at most `max`
 *   code points whose scheme is one of `protocols`;
 * - `{ type: "ref", role, targets?, exclude?, below?, frontMatterKind?,
 *   catalog? }`: a `ws/<document id>` reference, followed (pinned) under
 *   `role`. The server checks (profile-checks.mjs) read the rest: `targets`
 *   the document kinds it may name (all when absent), `exclude` the kinds it
 *   may not, `below: true` that the target is in the profile's folder or
 *   below it, `frontMatterKind` the front matter `kind` a target document
 *   declares. `catalog` (DG-311, a product's `defaults.icon` only) also
 *   accepts a catalog entry reference `{ pattern, max, refused }` as the
 *   `catalog` type checks one: a reference, not a pin, so it is never in
 *   `references` and no `ws/` rule (kind, place, publication) applies;
 * - `{ type: "list", max, item, unique?, uniqueBy?, distinctFrom? }`: at most
 *   `max` items of spec `item`; `unique` refuses a repeated item, `uniqueBy`
 *   a repeated value of the item key, `distinctFrom` an item key value equal
 *   to the value at that top-level path (all `duplicate-id`);
 * - `{ type: "object", keys }`: a mapping with exactly `keys` (key entries as
 *   above);
 * - `{ type: "attributes" }`: free attributes (RS-22 §1): at most 64 keys
 *   `^[a-z][a-z0-9-]{0,63}$`, each text of at most 2,000 code points, a
 *   number, a boolean, or a list of at most 64 of those;
 * - `{ type: "map", keyPattern, maxKeys, value }` (DG-256): a mapping of at
 *   most `maxKeys` keys matching `keyPattern`, each value of spec `value`;
 * - `{ type: "catalog", pattern, max, refused }` (DG-256): a catalog entry
 *   reference `catalog/<pack>/<entry>` matching `pattern`, at most `max`
 *   code points, never starting with one of `refused` (`bad-ref`); a
 *   binding, not a pin, so it is never in `references`.
 */

const WS = "ws";

/** Every role a `related` reference may not name (RS-23 §1). */
const NOT_RELATED = ["catalog-entry", "story-template"];

const PROJECT = {
  kind: "project",
  maxBytes: 16000,
  titleKey: "name",
  keys: [
    { key: "name", required: true, type: "text", min: 1, max: 200 },
    {
      key: "slug",
      required: true,
      type: "pattern",
      pattern: "^[a-z0-9][a-z0-9-]{0,63}$",
    },
    {
      key: "type",
      required: true,
      type: "enum",
      values: [
        "software",
        "extension",
        "mcp-server",
        "demo",
        "story",
        "research",
        "other",
      ],
    },
    {
      key: "stage",
      required: true,
      type: "enum",
      values: ["planning", "building", "testing", "released", "archived"],
    },
    { key: "summary", type: "text", min: 0, max: 280 },
    {
      key: "archivedReason",
      type: "text",
      min: 0,
      max: 500,
      onlyWhen: { key: "stage", equals: "archived" },
    },
    {
      key: "image",
      type: "ref",
      form: WS,
      role: "image",
      targets: ["image"],
      below: true,
    },
    {
      key: "about",
      type: "ref",
      form: WS,
      role: "about",
      targets: ["doc"],
      below: true,
    },
    {
      key: "releases",
      type: "ref",
      form: WS,
      role: "releases",
      targets: ["doc"],
      below: true,
      frontMatterKind: "release-notes",
    },
    {
      key: "gallery",
      type: "list",
      max: 64,
      unique: true,
      item: {
        type: "ref",
        form: WS,
        role: "gallery",
        targets: ["image"],
        below: true,
      },
    },
    {
      key: "owner",
      required: true,
      type: "object",
      keys: [
        { key: "subject", required: true, type: "text", min: 1, max: 256 },
      ],
    },
    {
      key: "contributors",
      type: "list",
      max: 256,
      uniqueBy: "subject",
      distinctFrom: "owner.subject",
      item: {
        type: "object",
        keys: [
          { key: "subject", required: true, type: "text", min: 1, max: 256 },
          { key: "since", required: true, type: "date" },
        ],
      },
    },
    {
      key: "links",
      type: "list",
      max: 32,
      item: {
        type: "object",
        keys: [
          { key: "label", required: true, type: "text", min: 1, max: 80 },
          {
            key: "url",
            required: true,
            type: "url",
            max: 2000,
            protocols: ["https:"],
          },
          {
            key: "kind",
            required: true,
            type: "enum",
            values: ["github", "sharepoint", "docs", "site", "other"],
          },
        ],
      },
    },
    {
      key: "tags",
      type: "list",
      max: 32,
      unique: true,
      item: { type: "pattern", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" },
    },
    {
      key: "products",
      type: "list",
      max: 32,
      unique: true,
      item: { type: "ref", form: WS, role: "product", targets: ["product"] },
    },
    {
      key: "related",
      type: "list",
      max: 64,
      unique: true,
      item: { type: "ref", form: WS, role: "related", exclude: NOT_RELATED },
    },
    { key: "attributes", type: "attributes" },
  ],
};

/** A person entry of a product's `people` category (RS-22 contract §1). */
const PERSON = {
  type: "object",
  keys: [{ key: "subject", required: true, type: "text", min: 1, max: 256 }],
};

/** A product default: one `ws/` reference below the product (RS-22 §1, §3). */
const productDefault = (key, targets) => ({
  key,
  type: "ref",
  form: WS,
  role: key,
  targets,
  below: true,
});

/**
 * DG-311 (owner decision 2026-11-02): a product's `defaults.icon` may name a
 * catalog vendor entry `catalog/<vendor>/<entry>`, the form a product's own
 * `catalog` key takes for a vendor entry, instead of an Image asset: the icon
 * then follows the entry. Never `catalog/lucide/…`, as `catalog`.
 */
export const PRODUCT_ICON_CATALOG = Object.freeze({
  pattern: "^catalog/[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*$",
  max: 512,
  refused: Object.freeze(["catalog/lucide/"]),
});

/** The product file (DG-256, RS-22 contract §1). */
const PRODUCT = {
  kind: "product",
  maxBytes: 16000,
  titleKey: "name",
  keys: [
    { key: "name", required: true, type: "text", min: 1, max: 200 },
    {
      key: "slug",
      required: true,
      type: "pattern",
      pattern: "^[a-z0-9][a-z0-9-]{0,63}$",
    },
    { key: "summary", type: "text", min: 0, max: 1000 },
    {
      key: "catalog",
      type: "catalog",
      // The document-references rule (CATALOG_REF_SOURCE in
      // src/spec/dialect/ids.ts): 2-9 segments after catalog/.
      pattern: "^catalog(?:/[a-z0-9][a-z0-9-]*){2,9}$",
      max: 512,
      refused: ["catalog/lucide/"],
    },
    {
      key: "defaults",
      type: "object",
      keys: [
        { ...productDefault("icon", ["image"]), catalog: PRODUCT_ICON_CATALOG },
        productDefault("illustration", ["diagram", "image"]),
        productDefault("documentation", ["doc"]),
        productDefault("presentation", ["story"]),
      ],
    },
    {
      key: "gallery",
      type: "list",
      max: 64,
      unique: true,
      item: {
        type: "ref",
        form: WS,
        role: "gallery",
        targets: ["image"],
        below: true,
      },
    },
    {
      key: "children",
      type: "list",
      max: 256,
      unique: true,
      item: {
        type: "ref",
        form: WS,
        role: "child",
        targets: ["product"],
        children: true,
      },
    },
    {
      key: "people",
      type: "map",
      keyPattern: "^[a-z][a-z0-9-]{0,31}$",
      maxKeys: 16,
      value: { type: "list", max: 64, uniqueBy: "subject", item: PERSON },
    },
    { key: "attributes", type: "attributes" },
  ],
};

/** The key table of every profile kind, by kind id. */
export const PROFILE_KINDS = deepFreeze({ project: PROJECT, product: PRODUCT });

/** The profile kind ids. */
export const PROFILE_KIND_IDS = Object.freeze(Object.keys(PROFILE_KINDS));

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
