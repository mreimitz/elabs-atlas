/**
 * DG-515 (RS-38 contract 3, section 3): a reference item's `directive` is
 * the line the reference picker writes for the same choice, byte for byte
 * (`directiveLine(directiveFor(pick, form))` in
 * src/managed/reference-picker/model.ts). The search route and the MCP find
 * both write it through `referenceItemDirective`; the MCP find's evidence
 * parts through `partOwnDirective`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  evidenceParts,
  referenceItemDirective,
} from "../../server/managed/mcp/document-tools.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}src/managed/reference-picker/model.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const ID = "33333333-3333-4333-8333-333333333333";
const TITLE = "Payments platform";
const pick = (kind) => ({ source: "ws", documentId: ID, title: TITLE, kind });
const browser = (kind, form) =>
  model.directiveLine(model.directiveFor(pick(kind), form));
const server = (kind, part) =>
  referenceItemDirective({ id: ID, kind, title: TITLE, part });
const part = (type, id) => ({ type, id, label: "Label", labelRanges: [] });

test("every pickable kind's whole document writes the picker's first form", () => {
  for (const kind of model.PICKABLE) {
    const expected = browser(kind, model.defaultForm(pick(kind)));
    assert.equal(server(kind, undefined), expected, kind);
  }
  // The story's default route, not a diagram story.
  assert.equal(server("story", undefined), `::section{ref="ws/${ID}"}`);
  // An image asset inserts its Markdown image.
  assert.match(server("image", undefined), /^!\[Payments platform\]\(/);
  // A kind no reference may point at has no line.
  assert.equal(server("folder", undefined), undefined);
});

test("an element writes ::element with its node", () => {
  for (const kind of ["diagram", "component"])
    assert.equal(
      server(kind, part("element", "api")),
      browser(kind, { form: "element", node: "api" }),
    );
  assert.equal(
    server("diagram", part("element", "api")),
    `::element{ref="ws/${ID}" node="api"}`,
  );
  // A dotted id reads as a path into an embedded component: no line.
  assert.equal(server("diagram", part("element", "edge.api")), undefined);
});

test("a diagram story step writes ::story with its step", () => {
  assert.equal(
    server("diagram", part("step", "st-ab12")),
    browser("diagram", { form: "story", step: "st-ab12" }),
  );
  // A step id the grammar refuses has no line.
  assert.equal(server("diagram", part("step", "intro")), undefined);
});

test("a section writes the doc's ::include or the story's ::section with its id", () => {
  assert.equal(
    server("doc", part("section", "setup")),
    browser("doc", { form: "include", section: "setup" }),
  );
  assert.equal(
    server("doc", part("section", "setup")),
    `::include{ref="ws/${ID}" section="setup"}`,
  );
  assert.equal(
    server("story", part("section", "launch")),
    browser("story", { form: "section", section: "launch" }),
  );
  assert.equal(
    server("story", part("section", "launch")),
    `::section{ref="ws/${ID}" section="launch"}`,
  );
  // A heading without an id has no line of its own.
  assert.equal(server("doc", part("section", undefined)), undefined);
});

test("a scene writes ::scene with its id", () => {
  assert.equal(
    server("story", part("scene", "opening")),
    browser("story", { form: "scene", scene: "opening" }),
  );
  assert.equal(server("story", part("scene", undefined)), undefined);
});

test("a flow, card, route and slide write their document's line", () => {
  for (const type of ["flow", "card", "route", "slide"])
    for (const kind of model.PICKABLE)
      assert.equal(
        server(kind, part(type, "p1")),
        browser(kind, model.defaultForm(pick(kind))),
        `${type} in ${kind}`,
      );
});

test("the MCP find's evidence parts write the same part lines", () => {
  const parts = (kind, type, id) =>
    evidenceParts(ID, [{ type, id, label: "Label" }], kind)[0].directive;
  assert.equal(
    parts("diagram", "element", "api"),
    browser("diagram", { form: "element", node: "api" }),
  );
  assert.equal(
    parts("diagram", "step", "st-ab12"),
    browser("diagram", { form: "story", step: "st-ab12" }),
  );
  assert.equal(
    parts("doc", "section", "setup"),
    browser("doc", { form: "include", section: "setup" }),
  );
  assert.equal(
    parts("story", "section", "launch"),
    browser("story", { form: "section", section: "launch" }),
  );
  assert.equal(
    parts("story", "scene", "opening"),
    browser("story", { form: "scene", scene: "opening" }),
  );
  // Evidence of a part with no form of its own carries no directive.
  assert.equal(parts("diagram", "flow", "f1"), undefined);
});

// DG-540 (DG-533 wrote none): a whiteboard is shown by ::whiteboard, the
// picker's bytes for the same choice. A step is shown by its own steps scope;
// any other part (an element: a frame, an object or a layout, which the index
// does not tell apart) inserts the whole board.
test("a whiteboard writes the picker's ::whiteboard line, a step its steps scope", () => {
  const whole = browser("whiteboard", { form: "whiteboard" });
  assert.equal(whole, `::whiteboard{ref="ws/${ID}"}`);
  for (const part of [
    undefined,
    { type: "element", id: "frame-1" },
    { type: "section", id: "intro" },
  ])
    assert.equal(
      referenceItemDirective({
        id: ID,
        kind: "whiteboard",
        title: TITLE,
        part,
      }),
      whole,
      JSON.stringify(part),
    );
  const step = browser("whiteboard", {
    form: "whiteboard",
    scope: { type: "steps", ids: ["st-abc1"] },
  });
  assert.equal(step, `::whiteboard{ref="ws/${ID}" scope="steps:st-abc1"}`);
  assert.equal(
    referenceItemDirective({
      id: ID,
      kind: "whiteboard",
      title: TITLE,
      part: { type: "step", id: "st-abc1" },
    }),
    step,
  );
  // The picker offers the board in a document only.
  assert.deepEqual(model.formsFor(pick("whiteboard")), ["whiteboard"]);
  assert.deepEqual(
    evidenceParts(
      ID,
      [
        { type: "element", id: "frame-1", label: "Now" },
        { type: "step", id: "st-abc1", label: "Start" },
      ],
      "whiteboard",
    ),
    [
      { type: "element", id: "frame-1", title: "Now" },
      { type: "step", id: "st-abc1", title: "Start", directive: step },
    ],
  );
});

// DG-554: a chart asset is placed whole by ::chart-asset, whatever part was found.
test("a chart writes its ::chart-asset line", () => {
  for (const part of [undefined, { type: "card", id: "chart" }])
    assert.equal(
      referenceItemDirective({ id: ID, kind: "chart", title: TITLE, part }),
      `::chart-asset{ref="ws/${ID}"}`,
      JSON.stringify(part),
    );
  // The picker's Charts view writes the same bytes, in a document and on a slide.
  assert.deepEqual(model.formsFor(pick("chart")), ["chart-asset"]);
  assert.deepEqual(model.formsFor(pick("chart"), { slide: true }), [
    "chart-asset",
  ]);
  assert.equal(
    server("chart", undefined),
    browser("chart", model.defaultForm(pick("chart"))),
  );
});
