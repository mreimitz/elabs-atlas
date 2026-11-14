/**
 * DG-314: the whole-attributes and catalog edits of a product file
 * (`productAttributesText`, `productCatalogText` in server/managed/product-text.mjs) and the
 * check of attributes as a write sends them (`attributeProblems`,
 * server/managed/product-attributes.mjs), which `setProductAttributes`, `setProductCatalog`
 * and the `product_attributes_set` / `product_catalog_set` tools share. The edits keep the
 * author's comments and key order and append new keys; every refusal names its JSON Pointer.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import {
  productAttributesText,
  productCatalogText,
} from "../../server/managed/product-text.mjs";
import {
  ATTRIBUTE_LIMITS,
  attributeProblems,
} from "../../server/managed/product-attributes.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";

const FILE = `# Quark Cloud, kept by the platform team.
name: Quark Cloud # the brand name
slug: quark-cloud
attributes:
  # Facts the sales team quotes.
  lifecycle: ga # since 2019
  website: https://www.quark.com
  # Where it runs.
  regions:
    - eu
    - us
summary: The analytics platform.
`;

const valid = (text) =>
  assert.deepEqual(
    inspectProfileDescriptor("product", text).diagnostics.filter(
      (d) => d.severity === "error",
    ),
    [],
  );
const attributesOf = (text) => parse(text).attributes;

test("a merge keeps every comment and the key order; a new key is appended", () => {
  const next = productAttributesText(
    FILE,
    { website: "https://quark.com", tier: 3, ga: true },
    { merge: true },
  );
  valid(next);
  assert.deepEqual(Object.keys(attributesOf(next)), [
    "lifecycle",
    "website",
    "regions",
    "tier",
    "ga",
  ]);
  assert.equal(attributesOf(next).website, "https://quark.com");
  for (const comment of [
    "# Quark Cloud, kept by the platform team.",
    "# the brand name",
    "# Facts the sales team quotes.",
    "lifecycle: ga # since 2019",
    "# Where it runs.",
  ])
    assert.ok(next.includes(comment), comment);
  // The keys after attributes stay where they were.
  assert.deepEqual(Object.keys(parse(next)), [
    "name",
    "slug",
    "attributes",
    "summary",
  ]);
});

test("merge null removes a key; replace keeps only the keys sent; {} removes attributes", () => {
  const merged = productAttributesText(
    FILE,
    { regions: null, unknown: null },
    { merge: true },
  );
  valid(merged);
  assert.deepEqual(attributesOf(merged), {
    lifecycle: "ga",
    website: "https://www.quark.com",
  });
  assert.ok(merged.includes("lifecycle: ga # since 2019"));
  const replaced = productAttributesText(FILE, {
    regions: ["eu"],
    lifecycle: "ga",
  });
  valid(replaced);
  // Kept keys stay in the file's order, not the request's.
  assert.deepEqual(Object.keys(attributesOf(replaced)), [
    "lifecycle",
    "regions",
  ]);
  assert.ok(replaced.includes("lifecycle: ga # since 2019"));
  const cleared = productAttributesText(FILE, {});
  valid(cleared);
  assert.equal("attributes" in parse(cleared), false);
  assert.ok(cleared.includes("# the brand name"));
});

test("the same attributes write the same text, so a repeated call changes nothing", () => {
  const same = productAttributesText(FILE, {
    lifecycle: "ga",
    website: "https://www.quark.com",
    regions: ["eu", "us"],
  });
  assert.equal(same, FILE);
  assert.equal(
    productAttributesText(FILE, { lifecycle: "ga" }, { merge: true }),
    FILE,
  );
  // An unchanged list keeps its item comments: it is not rewritten.
  const listed = FILE.replace("    - eu\n", "    - eu # the first region\n");
  assert.equal(
    productAttributesText(listed, { regions: ["eu", "us"] }, { merge: true }),
    listed,
  );
  const added = productAttributesText(FILE, { tier: 3 }, { merge: true });
  assert.equal(
    productAttributesText(added, { tier: 3 }, { merge: true }),
    added,
  );
});

test("attributes are created when the file has none, and a text that is not a mapping is left", () => {
  const bare = "name: Bare\nslug: bare\n";
  const next = productAttributesText(bare, { lists: [1, false, "x"] });
  valid(next);
  assert.deepEqual(attributesOf(next), { lists: [1, false, "x"] });
  assert.equal(productAttributesText("- a\n", { a: 1 }), null);
  assert.equal(productAttributesText(bare, null), null);
  assert.equal(productAttributesText(bare, ["a"]), null);
  assert.equal(
    productAttributesText("name: X\nattributes: [1]\n", { a: 1 }),
    null,
  );
});

test("the catalog key is set where it stands, added once, and removed for null", () => {
  const set = productCatalogText(FILE, "catalog/quark/automate");
  valid(set);
  assert.equal(parse(set).catalog, "catalog/quark/automate");
  assert.ok(set.includes("lifecycle: ga # since 2019"));
  assert.equal(productCatalogText(set, "catalog/quark/automate"), set);
  const moved = productCatalogText(set, "catalog/quark/quark-sense");
  assert.deepEqual(Object.keys(parse(moved)), Object.keys(parse(set)));
  assert.equal(parse(moved).catalog, "catalog/quark/quark-sense");
  const removed = productCatalogText(set, null);
  assert.equal("catalog" in parse(removed), false);
  assert.equal(productCatalogText(FILE, null), FILE);
  assert.equal(productCatalogText(FILE, 7), null);
});

test("attributeProblems accepts every value shape and names each refusal by its pointer", () => {
  assert.deepEqual(
    attributeProblems({
      a: "text",
      b: 1.5,
      c: false,
      d: ["x", 2, true],
      e: [],
      "f-2": "x".repeat(ATTRIBUTE_LIMITS.text),
    }),
    [],
  );
  const paths = (attributes, options) =>
    attributeProblems(attributes, options).map(({ path, code }) => [
      path,
      code,
    ]);
  assert.deepEqual(
    paths({
      Bad: 1,
      "1a": 1,
      ok: Infinity,
      long: "x".repeat(ATTRIBUTE_LIMITS.text + 1),
      list: ["a", { b: 1 }, NaN],
      many: Array.from({ length: ATTRIBUTE_LIMITS.items + 1 }, () => 1),
      nested: { a: 1 },
      gone: null,
      "a/b": 1,
    }),
    [
      ["/attributes/Bad", "not-in-enum"],
      ["/attributes/1a", "not-in-enum"],
      ["/attributes/ok", "wrong-field-type"],
      ["/attributes/long", "out-of-range"],
      ["/attributes/list/1", "wrong-field-type"],
      ["/attributes/list/2", "wrong-field-type"],
      ["/attributes/many", "out-of-range"],
      ["/attributes/nested", "wrong-field-type"],
      ["/attributes/gone", "wrong-field-type"],
      ["/attributes/a~1b", "not-in-enum"],
    ],
  );
  // 2,000 characters are code points: an emoji counts once.
  assert.deepEqual(
    attributeProblems({ e: "\u{1F600}".repeat(ATTRIBUTE_LIMITS.text) }),
    [],
  );
  assert.deepEqual(paths({ s: "\uD800" }), [
    ["/attributes/s", "wrong-field-type"],
  ]);
  assert.deepEqual(paths("x"), [["/attributes", "wrong-field-type"]]);
  assert.deepEqual(paths([]), [["/attributes", "wrong-field-type"]]);
});

test("attributeProblems counts the 64 keys after a merge, net of removals", () => {
  const keys = (n, from = 0) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [`k${from + i}`, i]),
    );
  assert.deepEqual(attributeProblems(keys(64)), []);
  assert.deepEqual(
    attributeProblems(keys(65)).map(({ path }) => path),
    ["/attributes"],
  );
  const current = keys(63);
  assert.deepEqual(attributeProblems({ x: 1 }, { merge: true, current }), []);
  assert.deepEqual(
    attributeProblems({ x: 1, y: 2 }, { merge: true, current }).map(
      ({ path }) => path,
    ),
    ["/attributes"],
  );
  assert.deepEqual(
    attributeProblems({ x: 1, y: 2, k0: null }, { merge: true, current }),
    [],
  );
  // Replace ignores what the file holds now; null is refused there.
  assert.deepEqual(attributeProblems({ x: 1 }, { current: keys(64) }), []);
  assert.deepEqual(
    attributeProblems({ k0: null }, { merge: true, current }),
    [],
  );
});
