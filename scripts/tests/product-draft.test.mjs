/**
 * DG-257: what the product page's edit mode reads from the edited text and the rules it keeps
 * (`src/managed/product/product-draft.ts`): the tolerant draft, the people categories, the
 * sub-products' order, a new fact's key, a fact's value type and the pickers' locks. A Form edit
 * written through `product-text.mjs` reads back as the draft. Pure modules only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  productAttributeText,
  productListText,
  productPeopleText,
} from "../../server/managed/product-text.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const draft = (
  await runnerImport(`${root}src/managed/product/product-draft.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const FOLDER = "99999999-9999-4999-8999-999999999999";

const TEXT = `# kept by the platform team
name: Acme Cloud # the brand name
slug: acme-cloud
summary: The analytics platform.
defaults:
  illustration: ws/${A.toUpperCase()}
  icon: not-a-reference
gallery:
  - ws/${A}
  - ws/${C}
  - ws/${A}
children:
  - ws/${B}
people:
  partner-manager:
    - subject: cara
  specialist:
    - subject: ann # first
    - subject: ann
    - { other: 1 }
attributes:
  lifecycle: GA # current
  since: 2019
  hosted: true
  regions: [eu, us]
  nested: { a: 1 }
`;

test("DG-311: an icon naming a catalog entry reads as iconCatalog, never as a picture", () => {
  const icon = (value) =>
    draft.readProductDraft(`name: X\nslug: x\ndefaults:\n  icon: ${value}\n`);
  const chosen = icon("catalog/aws/simple-storage-service");
  assert.equal(chosen.iconCatalog, "catalog/aws/simple-storage-service");
  assert.equal(chosen.defaults.icon, null);
  const picture = icon(`ws/${A}`);
  assert.equal(picture.iconCatalog, null);
  assert.equal(picture.defaults.icon, A);
  // The general icons name no product, and a malformed reference is none.
  for (const value of [
    "catalog/lucide/box",
    "catalog/aws",
    "catalog/aws/s3/part",
    "catalog/AWS/s3",
  ])
    assert.equal(icon(value).iconCatalog, null, value);
  assert.equal(draft.readProductDraft(TEXT).iconCatalog, null);
  assert.equal(draft.EMPTY_PRODUCT_DRAFT.iconCatalog, null);
});

test("DG-311: a fact's name field writes its words as the key", () => {
  assert.equal(draft.attributeKeyFromLabel("Release date"), "release-date");
  assert.equal(draft.attributeKeyFromLabel("  Two   words "), "two-words");
  assert.equal(draft.attributeKeyFromLabel("lifecycle"), "lifecycle");
  // What the field shows reads back as the key it wrote (`keyLabel`'s reverse).
  assert.equal(draft.attributeKeyFromLabel("New fact 2"), "new-fact-2");
  assert.equal(
    draft.attributeKeyProblem(draft.attributeKeyFromLabel("Release date"), []),
    null,
  );
});

test("the draft reads every well-formed key and leaves the rest empty", () => {
  const d = draft.readProductDraft(TEXT);
  assert.equal(d.problem, null);
  assert.equal(d.name, "Acme Cloud");
  assert.equal(d.summary, "The analytics platform.");
  assert.deepEqual(d.defaults, {
    icon: null,
    illustration: A,
    documentation: null,
    presentation: null,
  });
  assert.deepEqual(d.gallery, [A, C], "a repeated id once");
  assert.deepEqual(d.children, [B]);
  assert.deepEqual(d.people, [
    ["partner-manager", ["cara"]],
    ["specialist", ["ann"]],
  ]);
  assert.deepEqual(d.attributes, [
    ["lifecycle", "GA"],
    ["since", 2019],
    ["hosted", true],
    ["regions", ["eu", "us"]],
  ]);
});

test("an unreadable text says why; an empty one is an empty product", () => {
  assert.notEqual(draft.readProductDraft("name: [unclosed").problem, null);
  assert.notEqual(draft.readProductDraft("- a list").problem, null);
  const empty = draft.readProductDraft("");
  assert.equal(empty.problem, null);
  assert.deepEqual(empty.gallery, []);
});

test("a Form edit written into the commented file reads back, comments kept", () => {
  let text = productListText(TEXT, "gallery", [C, A]);
  text = productPeopleText(text, "product-manager", ["bea"]);
  text = productAttributeText(text, "stage", "GA", { from: "lifecycle" });
  const d = draft.readProductDraft(text);
  assert.deepEqual(d.gallery, [C, A]);
  assert.deepEqual(draft.categorySubjects(d.people, "product-manager"), [
    "bea",
  ]);
  assert.deepEqual(d.attributes[0], ["stage", "GA"]);
  assert.match(text, /^# kept by the platform team/);
  assert.match(text, /name: Acme Cloud # the brand name/);
  assert.match(text, /stage: GA # current/);
});

test("people offer the two shipped categories first, then the custom ones in order", () => {
  const d = draft.readProductDraft(TEXT);
  assert.deepEqual(draft.peopleCategories(d.people), [
    "product-manager",
    "specialist",
    "partner-manager",
  ]);
  assert.deepEqual(draft.categorySubjects(d.people, "product-manager"), []);
});

test("sub-products: the file's order first, then the unlisted ones; unseen ids stay out", () => {
  assert.deepEqual(draft.childOrder([C, "gone", A], [A, B, C]), [C, A, B]);
  assert.deepEqual(draft.childOrder([], [A, B]), [A, B]);
});

test("a new fact takes a free key; a renamed one keeps to the contract", () => {
  assert.equal(draft.newAttributeKey([]), "new-fact");
  assert.equal(draft.newAttributeKey(["new-fact", "new-fact-2"]), "new-fact-3");
  assert.equal(draft.attributeKeyProblem("lifecycle", []), null);
  assert.notEqual(draft.attributeKeyProblem("Lifecycle", []), null);
  assert.notEqual(draft.attributeKeyProblem("", []), null);
  assert.notEqual(draft.attributeKeyProblem("x".repeat(65), []), null);
  assert.notEqual(draft.attributeKeyProblem("since", ["since"]), null);
});

test("a fact's value keeps its type while the text still reads as it", () => {
  assert.equal(draft.attributeFromInput(2019, "2020"), 2020);
  assert.equal(draft.attributeFromInput(2019, "soon"), "soon");
  assert.equal(draft.attributeFromInput(2019, ""), "");
  assert.equal(draft.attributeFromInput(true, "false"), false);
  assert.equal(draft.attributeFromInput(true, "no"), "no");
  assert.equal(draft.attributeFromInput("GA", "12"), "12");
});

test("every default and the gallery pick from the product folder; a sub-product from anywhere", () => {
  for (const field of [
    "icon",
    "illustration",
    "documentation",
    "presentation",
    "gallery",
  ]) {
    const request = draft.productPickRequest(field, FOLDER);
    assert.deepEqual(request.scope, {
      folderId: FOLDER,
      label: "Product folder",
    });
    assert.ok(request.kinds.length > 0);
  }
  assert.deepEqual(draft.productPickRequest("icon", FOLDER).kinds, ["image"]);
  assert.deepEqual(draft.productPickRequest("illustration", FOLDER).kinds, [
    "diagram",
    "image",
  ]);
  assert.deepEqual(draft.productPickRequest("documentation", FOLDER).kinds, [
    "doc",
  ]);
  assert.deepEqual(draft.productPickRequest("presentation", FOLDER).kinds, [
    "story",
  ]);
  const child = draft.productPickRequest("child", FOLDER);
  assert.equal(child.scope, undefined);
  assert.deepEqual(child.kinds, ["product"]);
});
