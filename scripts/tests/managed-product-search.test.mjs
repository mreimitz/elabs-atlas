/**
 * DG-256 (RS-22 contract §7): what search reads of a product file.
 * `searchIndexText` with kind `product` (src/spec/search-fields.ts, which the
 * server's search-text.mjs stores as `body_text`) holds the slug, the
 * summary, every attribute key and value and every `people` category key;
 * never a person's subject and never an id. `matchDocumentText` with the
 * same kind finds those fields; read as a diagram, the text offers none.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const spec = (
  await runnerImport(`${root}/src/spec/search-fields.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const PERSON = "11111111-1111-4111-8111-111111111111";
const ICON = "33333333-3333-4333-8333-333333333333";
const CHILD = "44444444-4444-4444-8444-444444444444";

const TEXT = [
  "product: 1",
  "name: Acme Cloud",
  "slug: acme-cloud",
  "summary: One analytics platform",
  "attributes: {tier: Enterprise, seats: 250, regions: [emea, apac]}",
  "people:",
  `  specialist: [{subject: ${PERSON}}]`,
  `  advocate: [{subject: ${PERSON}}]`,
  `defaults: {icon: ws/${ICON}}`,
  `children: [ws/${CHILD}]`,
  "",
].join("\n");

test("a product file's search text: slug, summary, attributes and people categories, never subjects or ids", () => {
  assert.deepEqual(
    spec.productSearchFields({
      slug: "acme-cloud",
      summary: "One analytics platform",
      attributes: { tier: "Enterprise", seats: 250, regions: ["emea", "apac"] },
      people: { specialist: [{ subject: PERSON }] },
    }),
    [
      "acme-cloud",
      "One analytics platform",
      "tier",
      "Enterprise",
      "seats",
      "250",
      "regions",
      "emea",
      "apac",
      "specialist",
    ],
  );
  // Keys of the wrong shape add nothing.
  assert.deepEqual(
    spec.productSearchFields({
      slug: ["x"],
      summary: null,
      attributes: ["a"],
      people: "b",
    }),
    [],
  );
  const index = spec.searchIndexText(TEXT, "product");
  for (const word of [
    "acme-cloud",
    "one analytics platform",
    "tier",
    "enterprise",
    "250",
    "emea",
    "apac",
    "specialist",
    "advocate",
  ])
    assert.ok(index.split("\n").includes(word), word);
  for (const hidden of [PERSON, ICON, CHILD, "11111111", "33333333"])
    assert.ok(!index.includes(hidden), hidden);
  const match = (query, kind = "product") =>
    spec.matchDocumentText({ title: "Acme Cloud", text: TEXT, query, kind }) !==
    null;
  assert.equal(match("enterprise apac"), true);
  assert.equal(match("advocate"), true);
  assert.equal(match(PERSON.slice(0, 8)), false);
  // Read as a diagram, the same text offers none of the product's fields.
  assert.equal(match("apac", "architecture"), false);
});
