import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  REFERENCE_PURPOSES,
  compilePresentation,
} from "../../server/managed/story-compile.mjs";
import {
  STORY_EMBED_LOOKUPS,
  embedDocumentId,
  loadStoryEmbeds,
  slideEmbedsOf,
  storyEmbedResolver,
  storyInlineReferenceText,
} from "../../server/managed/story-embeds.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  fixtures,
  resolverFor,
} from "../../test-kit/presentation-fixtures.mjs";

// DG-224 criterion 5 (RS-18 template contract section 8): the references stage takes an explicit
// purpose. L-301 warns on a save (and the preview) and refuses an approval (D11); L-302 is always
// an error and L-303 always a warning. The server resolver (story-embeds.mjs) feeds it real
// targets; here its lookup is a map, the database tests drive it through the real store.

const lint = (name) => readFile(`${fixtures}lint/${name}.md`, "utf8");
const references = (diagnostics) =>
  diagnostics
    .filter((d) => d.stage === "references")
    .map((d) => `${d.code} ${d.severity}`);
const check = async (name, options) =>
  references(
    compilePresentation(
      await lint(name),
      contract,
      resolverFor(`lint/${name}.md`),
      options,
    ).diagnostics,
  );

test("the purposes are save and approve", () => {
  assert.deepEqual([...REFERENCE_PURPOSES], ["save", "approve"]);
});

test("L-301 is a warning on a save and an error on an approval; approval is the default", async () => {
  assert.deepEqual(await check("L-301-draft-reference", { purpose: "save" }), [
    "L-301 warn",
  ]);
  assert.deepEqual(
    await check("L-301-draft-reference", { purpose: "approve" }),
    ["L-301 error"],
  );
  assert.deepEqual(await check("L-301-draft-reference"), ["L-301 error"]);
});

test("L-302 is an error and L-303 a warning for both purposes", async () => {
  for (const purpose of REFERENCE_PURPOSES) {
    assert.deepEqual(await check("L-302-circular", { purpose }), [
      "L-302 error",
    ]);
    assert.deepEqual(await check("L-303-withdrawn", { purpose }), [
      "L-303 warn",
    ]);
  }
});

test("an unknown purpose is refused rather than guessed", async () => {
  const text = await lint("L-301-draft-reference");
  assert.throws(
    () => compilePresentation(text, contract, null, { purpose: "publish" }),
    TypeError,
  );
});

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const story = (slides) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    "title: Fixture",
    'customer: "Contoso"',
    "---",
    "",
    ...slides.flatMap(([id, body]) => [
      `--- {#${id} layout=title-content}`,
      "# T",
      ...body,
      "",
    ]),
  ].join("\n");

test("embedDocumentId: ws/<uuid> (fragment aside), null for a malformed ws/ reference, undefined otherwise", () => {
  assert.equal(embedDocumentId(`ws/${A}`), A);
  assert.equal(embedDocumentId(`ws/${A}#s-x`), A);
  assert.equal(embedDocumentId("ws/fixture-draft-only"), null);
  assert.equal(embedDocumentId("catalog/aws/lambda"), undefined);
});

test("slideEmbedsOf lists each slide in order with its ::slide embeds", () => {
  const text = story([
    ["s-one", [`::slide{ref=ws/${A} n=2}`, `::diagram{ref=ws/${B}}`]],
    ["s-two", []],
  ]);
  assert.deepEqual(slideEmbedsOf(text), [
    { id: "s-one", embeds: [{ documentId: A, n: "2" }] },
    { id: "s-two", embeds: [] },
  ]);
});

test("loadStoryEmbeds looks each target up once, follows story slide embeds, keeps no text", async () => {
  const asked = [];
  const stored = {
    [A]: {
      kind: "story",
      status: "published",
      text: story([["s-a1", [`::slide{ref=ws/${C} n=1}`]]]),
      title: "Secret title",
    },
    [B]: { kind: "diagram", status: "draft", text: "diagram: 1" },
    [C]: { kind: "story", status: "withdrawn", text: story([["s-c1", []]]) },
  };
  const text = story([
    ["s-x", [`::slide{ref=ws/${A} n=1}`, `::diagram{ref=ws/${B}}`]],
    ["s-y", [`::diagram{ref=ws/${B}}`, `::diagram{ref=ws/${D}}`]],
  ]);
  const loaded = await loadStoryEmbeds({
    text,
    self: null,
    lookup: async (id) => {
      asked.push(id);
      return stored[id] ?? null;
    },
  });
  assert.deepEqual(asked, [A, B, D, C]);
  assert.deepEqual(loaded, {
    self: null,
    targets: {
      [A]: {
        kind: "story",
        status: "published",
        slides: [{ id: "s-a1", embeds: [{ documentId: C, n: "1" }] }],
      },
      [B]: { kind: "diagram", status: "draft" },
      [D]: null,
      [C]: {
        kind: "story",
        status: "withdrawn",
        slides: [{ id: "s-c1", embeds: [] }],
      },
    },
  });
  assert.equal(JSON.stringify(loaded).includes("Secret title"), false);
});

test("loadStoryEmbeds stops at its lookup budget", async () => {
  let asked = 0;
  const text = story([
    ["s-x", [`::diagram{ref=ws/${A}}`, `::diagram{ref=ws/${B}}`]],
  ]);
  const loaded = await loadStoryEmbeds({
    text,
    lookup: async () => {
      asked++;
      return { kind: "diagram", status: "published" };
    },
    limit: 1,
  });
  assert.equal(asked, 1);
  assert.deepEqual(Object.keys(loaded.targets), [A]);
  assert.ok(STORY_EMBED_LOOKUPS >= 99);
});

/** Compiles `text` as story `self` over `stored` (a lookup map) for `purpose`. */
async function compileOver(text, self, stored, purpose) {
  const loaded = await loadStoryEmbeds({
    text,
    self,
    lookup: async (id) => stored[id] ?? null,
  });
  return compilePresentation(text, contract, storyEmbedResolver(loaded, text), {
    purpose,
  }).diagnostics.filter((d) => d.stage === "references");
}

test("a circular slide embed through another story is L-302, using the text being saved", async () => {
  // B's slide 1 embeds A's slide 1; A (being saved) now embeds B's slide 1.
  const b = story([["s-b1", [`::slide{ref=ws/${A} n=1}`]]]);
  const a = story([["s-a1", [`::slide{ref=ws/${B} n=1}`]]]);
  const found = await compileOver(
    a,
    A,
    {
      [A]: { kind: "story", status: "published", text: story([["s-old", []]]) },
      [B]: { kind: "story", status: "published", text: b },
    },
    "save",
  );
  assert.deepEqual(
    found.map((d) => [d.code, d.severity, d.slide]),
    [["L-302", "error", "s-a1"]],
  );
});

test("a chain without a way back is no cycle", async () => {
  const b = story([["s-b1", [`::slide{ref=ws/${C} n=1}`]]]);
  const a = story([["s-a1", [`::slide{ref=ws/${B} n=1}`]]]);
  const found = await compileOver(
    a,
    A,
    {
      [B]: { kind: "story", status: "published", text: b },
      [C]: { kind: "story", status: "published", text: story([["s-c1", []]]) },
    },
    "save",
  );
  assert.deepEqual(found, []);
});

test("draft, unreadable, withdrawn and missing-slide targets by purpose; catalog references are not checked", async () => {
  const text = story([
    [
      "s-x",
      [
        `::diagram{ref=ws/${A}}`,
        `::diagram{ref=ws/${B}}`,
        `::diagram{ref=ws/${C}}`,
        `::slide{ref=ws/${D} n=3}`,
        "::catalog{ref=catalog/aws/lambda}",
      ],
    ],
  ]);
  const stored = {
    [A]: { kind: "diagram", status: "draft" },
    [C]: { kind: "diagram", status: "withdrawn" },
    [D]: { kind: "story", status: "published", text: story([["s-d1", []]]) },
  };
  const save = await compileOver(text, null, stored, "save");
  assert.deepEqual(
    save.map((d) => [d.code, d.severity, d.message]),
    [
      ["L-301", "warn", `ws/${A} has no publication, only a draft.`],
      ["L-301", "warn", `ws/${B} does not exist or cannot be read.`],
      ["L-303", "warn", `The publication of ws/${C} was withdrawn.`],
      ["L-301", "warn", `ws/${D} has no slide 3.`],
    ],
  );
  const approve = await compileOver(text, null, stored, "approve");
  assert.deepEqual(
    approve.map((d) => `${d.code} ${d.severity}`),
    ["L-301 error", "L-301 error", "L-303 warn", "L-301 error"],
  );
});

test("inline identity projection accepts actual story ID and appearance syntax without changing reference spans", () => {
  const a = "903a0b3d-0625-4c75-b1cf-8656bb24a5c3";
  const b = "c926c29a-8840-4088-bf14-9a61b20d6501";
  const text = `---
title: Pilot
---
--- {#s-missing layout=title-2-content}
# Missing layer
::slot{name=left}
::story{#e-til ref=ws/${a} step=all mode=stepping lens=visual caption="Without a layer"}
::notes
::diagram{ref=ws/notes-are-not-an-embed}
::
--- {#s-paths layout=title-content}
# Paths
::diagram{#e-paths ref="ws/${b}" lens=visual mode=figure}
::element{ref='ws/${a}' #e-single node='one'}
`;
  const projection = storyInlineReferenceText(text);
  assert.equal(projection.length, text.length);
  const parsed = parseDocumentBody(projection, 0);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [d.name, d.attributes.ref]),
    [
      ["story", `ws/${a}`],
      ["diagram", `ws/${b}`],
      ["element", `ws/${a}`],
    ],
  );
  for (const directive of parsed.directives) {
    const [from, to] = directive.attributeRanges.ref.value;
    assert.equal(text.slice(from, to), directive.attributes.ref);
  }
  assert.equal(parsed.directives[2].fragment.node, "one");
  assert.ok(!projection.includes("#e-til"));
  assert.ok(!projection.includes("step=all"));
  assert.ok(!projection.includes("mode="));
});
