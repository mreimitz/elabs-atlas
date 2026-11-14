/**
 * DG-257: the key-by-key edits of a product file (server/managed/product-text.mjs), which the
 * `PUT /api/v1/products/{id}/…` commands, the `product_*` edit tools and the Product page's
 * in-place editing share. Each keeps the author's comments and key order (RS-22 contract §6,
 * "the preserving YAML path"), and its result is a valid product descriptor.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import {
  PRODUCT_DEFAULT_KINDS,
  productAttributeText,
  productDefaultText,
  productHeaderText,
  productIconCatalogText,
  productListText,
  productPeopleText,
} from "../../server/managed/product-text.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";

/** A maintained product file: comments on every level, keys in the author's own order. */
const COMMENTED = `# Quark Cloud, kept by the platform team.
name: Quark Cloud # the brand name
slug: quark-cloud
summary: The analytics platform.
defaults:
  # The hero picture.
  illustration: ws/${A} # drawn for the overview
  icon: ws/${B}
gallery:
  - ws/${A} # first: the overview
  - ws/${C} # the data flow
people:
  # Who to ask first.
  product-manager:
    - subject: ann # the owner of the roadmap
  specialist:
    - subject: bob
attributes:
  # Facts the sales team quotes.
  lifecycle: ga # since 2019
  website: https://www.quark.com
  # Where it runs.
  regions:
    - eu
    - us
`;

const keysOf = (text) => Object.keys(parse(text));
const valid = (text) => {
  const result = inspectProfileDescriptor("product", text);
  assert.deepEqual(
    result.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
};
const comments = (text) =>
  text
    .split("\n")
    .map((line) => line.match(/#.*$/)?.[0])
    .filter(Boolean);

test("an attribute edit keeps every comment and the key order of a commented file", () => {
  const next = productAttributeText(COMMENTED, "lifecycle", "deprecated");
  assert.equal(
    next,
    COMMENTED.replace(
      "lifecycle: ga # since 2019",
      "lifecycle: deprecated # since 2019",
    ),
  );
  assert.deepEqual(comments(next), comments(COMMENTED));
  assert.deepEqual(keysOf(next), keysOf(COMMENTED));
  assert.deepEqual(Object.keys(parse(next).attributes), [
    "lifecycle",
    "website",
    "regions",
  ]);
  valid(next);
});

test("an attribute renamed in place keeps its position and its comment; a new one goes last", () => {
  const renamed = productAttributeText(COMMENTED, "stage", "ga", {
    from: "lifecycle",
  });
  assert.match(renamed, /\n {2}stage: ga # since 2019\n/);
  assert.deepEqual(Object.keys(parse(renamed).attributes), [
    "stage",
    "website",
    "regions",
  ]);
  const added = productAttributeText(renamed, "tier", 3);
  assert.deepEqual(Object.keys(parse(added).attributes), [
    "stage",
    "website",
    "regions",
    "tier",
  ]);
  assert.equal(parse(added).attributes.tier, 3);
  assert.deepEqual(comments(added), comments(COMMENTED));
  valid(added);
  // A list is written as a block sequence and stays a list.
  const listed = productAttributeText(added, "regions", ["eu", "us", "apac"]);
  assert.deepEqual(parse(listed).attributes.regions, ["eu", "us", "apac"]);
  assert.match(
    listed,
    /# Where it runs\.\n {2}regions:\n {4}- eu\n {4}- us\n {4}- apac\n/,
  );
  // A rename onto another attribute's key is refused, not merged.
  assert.equal(
    productAttributeText(COMMENTED, "website", "x", { from: "lifecycle" }),
    null,
  );
});

test("removing attributes keeps the others' comments; the key goes when it empties", () => {
  let text = productAttributeText(COMMENTED, "website", null);
  assert.deepEqual(Object.keys(parse(text).attributes), [
    "lifecycle",
    "regions",
  ]);
  assert.match(text, /lifecycle: ga # since 2019/);
  text = productAttributeText(text, "lifecycle", null);
  text = productAttributeText(text, "regions", null);
  assert.equal(parse(text).attributes, undefined);
  assert.deepEqual(keysOf(text), [
    "name",
    "slug",
    "summary",
    "defaults",
    "gallery",
    "people",
  ]);
  valid(text);
});

test("the header keeps the name's comment; an empty summary removes the key", () => {
  const next = productHeaderText(COMMENTED, {
    name: "Quark Cloud Analytics",
    summary: "",
  });
  assert.match(next, /^name: Quark Cloud Analytics # the brand name$/m);
  assert.equal(parse(next).summary, undefined);
  assert.deepEqual(
    keysOf(next),
    keysOf(COMMENTED).filter((k) => k !== "summary"),
  );
  const back = productHeaderText(next, { summary: "Analytics: in the cloud." });
  // A new summary goes back into the grammar's place, after the slug.
  assert.deepEqual(keysOf(back), keysOf(COMMENTED));
  assert.equal(parse(back).summary, "Analytics: in the cloud.");
  valid(back);
});

test("a default is set where it stands, a new slot goes in order, null removes it", () => {
  const replaced = productDefaultText(COMMENTED, "illustration", D);
  assert.match(
    replaced,
    new RegExp(`illustration: ws/${D} # drawn for the overview`),
  );
  assert.match(replaced, / {2}# The hero picture\.\n/);
  const added = productDefaultText(replaced, "documentation", C);
  assert.deepEqual(Object.keys(parse(added).defaults), [
    "illustration",
    "icon",
    "documentation",
  ]);
  let cleared = added;
  for (const kind of PRODUCT_DEFAULT_KINDS)
    cleared = productDefaultText(cleared, kind, null);
  assert.equal(parse(cleared).defaults, undefined);
  assert.deepEqual(comments(cleared), [
    "# Quark Cloud, kept by the platform team.",
    "# the brand name",
    "# first: the overview",
    "# the data flow",
    "# Who to ask first.",
    "# the owner of the roadmap",
    "# Facts the sales team quotes.",
    "# since 2019",
    "# Where it runs.",
  ]);
  valid(cleared);
  // A product without defaults gets the key in the grammar's place.
  const fresh = productDefaultText(
    "name: X\nslug: x\nattributes:\n  a: 1\n",
    "icon",
    B,
  );
  assert.deepEqual(keysOf(fresh), ["name", "slug", "defaults", "attributes"]);
  assert.equal(productDefaultText(COMMENTED, "logo", A), null);
});

test("DG-311: the icon may name a catalog entry, written and cleared like a document", () => {
  const withComment = COMMENTED.replace(
    `  icon: ws/${B}\n`,
    `  icon: ws/${B} # the logo\n`,
  );
  const set = productIconCatalogText(withComment, "catalog/quark/quark-cloud");
  // Where the slot stands, its comment and every other key kept.
  assert.match(set, /\n {2}icon: catalog\/quark\/quark-cloud # the logo\n/);
  assert.deepEqual(Object.keys(parse(set).defaults), ["illustration", "icon"]);
  assert.deepEqual(comments(set), comments(withComment));
  assert.deepEqual(keysOf(set), keysOf(withComment));
  const check = inspectProfileDescriptor("product", set);
  assert.equal(check.profile.defaults.icon, "catalog/quark/quark-cloud");
  // A reference that follows the entry: never a pin.
  assert.equal(
    check.references.some(({ path }) => path === "defaults.icon"),
    false,
  );
  valid(set);
  // Back to an asset, then cleared like any slot.
  const asset = productDefaultText(set, "icon", C);
  assert.equal(parse(asset).defaults.icon, `ws/${C}`);
  const cleared = productDefaultText(set, "icon", null);
  assert.deepEqual(parse(cleared).defaults, { illustration: `ws/${A}` });
  valid(cleared);
  // A product without defaults gets the key in the grammar's place.
  const fresh = productIconCatalogText(
    "name: X\nslug: x\nattributes:\n  a: 1\n",
    "catalog/aws/s3",
  );
  assert.deepEqual(keysOf(fresh), ["name", "slug", "defaults", "attributes"]);
  assert.deepEqual(parse(fresh).defaults, { icon: "catalog/aws/s3" });
  // Only catalog/<vendor>/<entry>, never a glyph pack.
  for (const bad of [
    "foo/bar",
    "catalog/quark",
    "catalog/quark/platform/mcp-server",
    "catalog/lucide/box",
    "catalog/Quark/cloud",
    `ws/${A}`,
    `catalog/quark/${"a".repeat(600)}`,
    null,
  ])
    assert.equal(productIconCatalogText(COMMENTED, bad), null, String(bad));
  // A `defaults` that is no mapping is not edited in place (400).
  assert.equal(
    productIconCatalogText(
      "name: X\nslug: x\ndefaults: plain\n",
      "catalog/aws/s3",
    ),
    null,
  );
});

test("the gallery and children keep each kept item's comment through a reorder", () => {
  const reordered = productListText(COMMENTED, "gallery", [C, A]);
  assert.match(
    reordered,
    new RegExp(
      `gallery:\\n {2}- ws/${C} # the data flow\\n {2}- ws/${A} # first: the overview\\n`,
    ),
  );
  const added = productListText(reordered, "gallery", [C, A, D]);
  assert.deepEqual(parse(added).gallery, [`ws/${C}`, `ws/${A}`, `ws/${D}`]);
  const emptied = productListText(added, "gallery", []);
  assert.equal(parse(emptied).gallery, undefined);
  const children = productListText(COMMENTED, "children", [D, C]);
  assert.deepEqual(keysOf(children), [
    "name",
    "slug",
    "summary",
    "defaults",
    "gallery",
    "children",
    "people",
    "attributes",
  ]);
  valid(children);
  assert.equal(productListText(COMMENTED, "people", [A]), null);
});

test("people keep their item comments; a category and then people go when they empty", () => {
  const next = productPeopleText(COMMENTED, "product-manager", ["cy", "ann"]);
  assert.deepEqual(parse(next).people["product-manager"], [
    { subject: "cy" },
    { subject: "ann" },
  ]);
  assert.match(next, /subject: ann # the owner of the roadmap/);
  const custom = productPeopleText(next, "partner-manager", ["dee"]);
  assert.deepEqual(Object.keys(parse(custom).people), [
    "product-manager",
    "specialist",
    "partner-manager",
  ]);
  valid(custom);
  let text = custom;
  for (const category of ["product-manager", "specialist", "partner-manager"])
    text = productPeopleText(text, category, []);
  assert.equal(parse(text).people, undefined);
  assert.deepEqual(
    keysOf(text),
    keysOf(COMMENTED).filter((k) => k !== "people"),
  );
});

test("a text that is not a mapping, or a key of the wrong shape, is left for Source", () => {
  assert.equal(productHeaderText("- a\n", { name: "X" }), null);
  assert.equal(productHeaderText("name: [\n", { name: "X" }), null);
  assert.equal(productDefaultText("name: X\ndefaults: [a]\n", "icon", A), null);
  assert.equal(
    productPeopleText("name: X\npeople: 3\n", "specialist", ["a"]),
    null,
  );
  assert.equal(
    productAttributeText("name: X\nattributes: [1]\n", "a", 1),
    null,
  );
  assert.equal(productListText("name: X\ngallery: 3\n", "gallery", [A]), null);
});
