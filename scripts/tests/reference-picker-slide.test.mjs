/**
 * DG-224b milestone 4, the model half: on a slide the picker places a diagram by how it appears
 * (figure, story stepping, one slide per step, live canvas), never "as a scene", and each
 * appearance writes the directive the presentation compiler reads (contract section 6). A
 * document body keeps its forms. The dialog itself is recorded in the browser
 * (scripts/tests/story-embeds-browser.mjs). Run: node --test scripts/tests/reference-picker-slide.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const model = await server.ssrLoadModule(
  `${root}src/managed/reference-picker/model.ts`,
);

const DIAGRAM = {
  source: "ws",
  documentId: "til",
  title: "TIL layers",
  kind: "diagram",
};

test("on a slide a diagram offers its four appearances, figure first, no scene", () => {
  assert.deepEqual(
    [...model.SLIDE_APPEARANCES],
    ["figure", "stepping", "expand", "live"],
  );
  assert.deepEqual(model.formsFor(DIAGRAM, { slide: true }), ["slide"]);
  assert.deepEqual(model.defaultForm(DIAGRAM, { slide: true }), {
    form: "slide",
    mode: "figure",
    lens: "technical",
  });
  // A document body keeps its forms; a document on a slide is still included.
  assert.deepEqual(model.formsFor(DIAGRAM), ["figure", "story", "element"]);
  assert.deepEqual(
    model.formsFor({ ...DIAGRAM, kind: "doc" }, { slide: true }),
    ["include"],
  );
});

test("each appearance writes the directive the presentation reads", () => {
  const line = (mode, lens = "visual") =>
    model.directiveLine(
      model.directiveFor(DIAGRAM, { form: "slide", mode, lens }),
    );
  assert.equal(
    line("figure"),
    '::diagram{ref="ws/til" mode="figure" lens="visual"}',
  );
  assert.equal(
    line("live", "technical"),
    '::diagram{ref="ws/til" mode="live"}',
  );
  assert.equal(
    line("stepping"),
    '::story{ref="ws/til" step="all" mode="stepping" lens="visual"}',
  );
  assert.equal(
    line("expand"),
    '::story{ref="ws/til" step="all" mode="expand" lens="visual"}',
  );
});

test("every inserted appearance compiles on a slide without an error", () => {
  const resolver = {
    self: "ws/self",
    resolve: () => ({
      kind: "diagram",
      status: "published",
      stories: [{ name: "How it works", steps: 3 }],
      slides: [],
    }),
  };
  for (const mode of model.SLIDE_APPEARANCES) {
    const spec = model.directiveFor(
      { ...DIAGRAM, documentId: "fixture-til-layers" },
      { form: "slide", mode, lens: "visual" },
    );
    const text = `---\nkind: customer-pitch\ntemplate: corporate\ntitle: Probe\ncustomer: ""\n---\n\n--- {#s-one layout=title-content}\n\n# One\n\n${model.directiveLine(spec)}\n`;
    const result = compilePresentation(text, contract, resolver);
    const errors = result.diagnostics.filter((d) => d.severity === "error");
    assert.deepEqual(errors, [], `${mode}: ${JSON.stringify(errors)}`);
    const ids = result.slides.map((s) => s.id);
    assert.deepEqual(
      ids,
      mode === "expand"
        ? ["s-one", "s-one--1", "s-one--2", "s-one--3"]
        : ["s-one"],
      mode,
    );
  }
});

// DG-540: a whiteboard goes into a document body only; a slide's search hand-over offers none.
test("on a slide a found whiteboard is no choice; in a document it opens its scope page", async () => {
  const choice = await server.ssrLoadModule(
    `${root}src/managed/reference-picker/reference-choice.ts`,
  );
  const board = { id: "wb-1", title: "Platform map", kind: "whiteboard" };
  assert.equal(choice.referenceChoice(board, { slide: true }), null);
  const found = choice.referenceChoice(board);
  assert.deepEqual(found.form, { form: "whiteboard" });
  assert.equal(choice.choiceNeedsStep(found), true);
});
