/**
 * DG-485 (RS-38 contract 4 section 7): the reference picker's rules, as the search modal's
 * insert mode keeps them. No self-reference and no cycle: the picker's own lists leave the
 * edited document out, and the modal's request names it as `target` (the server leaves out the
 * target and every document that includes it, DG-515). The kinds a target takes go as `kinds`;
 * a slide asks only for whole documents and scenes; a choose-only picker only for whole
 * documents. Nothing is filtered in the browser. A found item becomes the picker's own choice,
 * and Insert writes, through the picker's one insert path (`insert-directive.ts`), exactly the
 * line the server's `directive` says and the modal's "Writes this line" shows.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import {
  contract,
  managedValidator,
  respond,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { referenceItemDirective } from "../../server/managed/mcp/document-tools.mjs";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let engine;
let picker;
let choice;
let inserts;
let items;
let guards;
let client;
let answer;
let insertMode;
let modal;
let prose;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  picker = await load("src/managed/reference-picker/model.ts");
  choice = await load("src/managed/reference-picker/reference-choice.ts");
  inserts = await load("src/managed/reference-picker/insert-directive.ts");
  items = await load("src/managed/authoring/items.ts");
  guards = await load("src/managed/guards.ts");
  client = await load("src/managed/client.ts");
  answer = await load("src/shell/search-modal/use-reference-answer.ts");
  insertMode = await load("src/shell/search-modal/reference-insert.ts");
  modal = await load("src/shell/search-modal/model.ts");
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

const SELF = uuid(501);
const DIAGRAM = uuid(502);
const DOC = uuid(503);
const STORY = uuid(504);
const CHART = uuid(505);
const AT = "2026-12-01T10:00:00.000Z";

const part = (type, id, label = "Label") => ({
  type,
  id,
  label,
  labelRanges: [],
});
const found = (id, kind, title, extra = {}) => ({
  id,
  title,
  kind,
  folderId: null,
  state: "draft",
  updatedAt: AT,
  createdAt: AT,
  reference: `ws/${id}`,
  usedIn: 0,
  ...extra,
});
const server = (item) => referenceItemDirective(item);
const line = (item, context) => {
  const chosen = choice.referenceChoice(item, context);
  return chosen ? choice.choiceLine(chosen) : null;
};

test("a found item writes, byte for byte, the server's directive for it", () => {
  const cases = [
    // Whole documents: each pickable kind's first form.
    ...picker.PICKABLE.map((kind) => found(DIAGRAM, kind, "Payments")),
    found(DIAGRAM, "diagram", "Payments", { part: part("element", "api") }),
    found(DIAGRAM, "component", "Gateway", { part: part("element", "edge") }),
    found(DIAGRAM, "diagram", "Payments", { part: part("step", "st-ab12") }),
    found(DOC, "doc", "Runbook", { part: part("section", "setup") }),
    found(STORY, "story", "Launch", { part: part("section", "launch") }),
    found(STORY, "story", "Launch", { part: part("scene", "sc-1") }),
    // A part type with no form of its own inserts its document.
    found(DIAGRAM, "diagram", "Payments", { part: part("flow", "f1") }),
    found(STORY, "story", "Launch", { part: part("route", "main") }),
    found(STORY, "story", "Launch", { part: part("slide", "s1") }),
    found(DOC, "doc", "Runbook", { part: part("lead", null) }),
    found(DIAGRAM, "diagram", "Payments", { part: part("card", "c1") }),
  ];
  for (const item of cases) {
    const expected = server(item);
    assert.equal(typeof expected, "string", JSON.stringify(item));
    assert.equal(line(item), expected, JSON.stringify(item));
  }
  assert.equal(
    line(found(DOC, "doc", "Runbook", { part: part("section", "setup") })),
    `::include{ref="ws/${DOC}" section="setup"}`,
  );
});

test("what the grammar refuses has no line in either place", () => {
  for (const item of [
    // A dotted element id is a path into an embedded component.
    found(DIAGRAM, "diagram", "Payments", { part: part("element", "a.b") }),
    // A step id the grammar refuses.
    found(DIAGRAM, "diagram", "Payments", { part: part("step", "intro") }),
    // A section with no id.
    found(DOC, "doc", "Runbook", { part: part("section", null) }),
  ]) {
    assert.equal(server(item), undefined, JSON.stringify(item));
    assert.equal(line(item), null, JSON.stringify(item));
  }
});

test("on a slide only a whole document or a scene is offered, and a diagram asks how it appears", () => {
  const slide = { slide: true };
  for (const item of [
    found(DIAGRAM, "diagram", "Payments", { part: part("element", "api") }),
    found(DIAGRAM, "diagram", "Payments", { part: part("step", "st-ab12") }),
    found(DOC, "doc", "Runbook", { part: part("section", "setup") }),
  ])
    assert.equal(choice.referenceChoice(item, slide), null, item.part.type);
  const scene = choice.referenceChoice(
    found(STORY, "story", "Launch", { part: part("scene", "sc-1") }),
    slide,
  );
  assert.equal(choice.choiceNeedsStep(scene), false);
  assert.equal(
    choice.choiceLine(scene),
    `::scene{ref="ws/${STORY}" scene="sc-1"}`,
  );
  // A whole diagram goes on as the slide appearance step, a whole story as its scene step.
  const diagram = choice.referenceChoice(found(DIAGRAM, "diagram", "P"), slide);
  assert.equal(diagram.form.form, "slide");
  assert.equal(choice.choiceNeedsStep(diagram), true);
  const story = choice.referenceChoice(found(STORY, "story", "L"), slide);
  assert.equal(choice.choiceNeedsStep(story), true);
  // DG-554 (stories): a saved chart goes on a slide whole, at once, as in a body.
  for (const extra of [{}, { part: part("card", "chart") }]) {
    const item = found(CHART, "chart", "Revenue", extra);
    const chart = choice.referenceChoice(item, slide);
    assert.equal(chart.form.form, "chart-asset");
    assert.equal(choice.choiceNeedsStep(chart), false);
    assert.equal(choice.choiceLine(chart), `::chart-asset{ref="ws/${CHART}"}`);
    assert.equal(choice.choiceLine(chart), server(item));
  }
  // In a body, a whole diagram inserts at once.
  assert.equal(
    choice.choiceNeedsStep(
      choice.referenceChoice(found(DIAGRAM, "diagram", "P")),
    ),
    false,
  );
  // The request on a slide: whole documents and scenes only.
  assert.deepEqual(choice.rulePartTypes(undefined, slide), ["asset", "scene"]);
  assert.deepEqual(choice.rulePartTypes(["element"], slide), []);
  assert.deepEqual(choice.rulePartTypes(["slide", "scene"], slide), ["scene"]);
  assert.deepEqual(
    insertMode
      .insertTabs({ kinds: [], slide: true })
      .map((t) => [t.id, t.partTypes]),
    [
      ["all", ["asset", "scene"]],
      ["asset", ["asset"]],
      ["slide", ["scene"]],
    ],
  );
});

test("the kinds a target takes: the picker's kind view, a choose-only rule's own; never an image or entry", () => {
  assert.deepEqual(
    [...choice.referenceKinds("any")],
    ["diagram", "component", "doc", "story", "project", "product"],
  );
  assert.deepEqual(
    [...choice.referenceKinds("diagram")],
    ["diagram", "component"],
  );
  assert.deepEqual([...choice.referenceKinds("doc")], ["doc"]);
  assert.deepEqual([...choice.referenceKinds("story")], ["story"]);
  assert.deepEqual([...choice.referenceKinds("project")], ["project"]);
  assert.deepEqual([...choice.referenceKinds("product")], ["product"]);
  for (const filter of ["any", "diagram", "doc", "story", "project", "product"])
    assert.deepEqual(
      [...choice.referenceKinds(filter)],
      [...items.documentKindsFor(picker.wantOf(filter))],
      filter,
    );
  // A choose-only rule names its own kinds (an image for a logo field).
  assert.deepEqual(
    [...choice.referenceKinds("any", { kinds: ["image"] })],
    ["image"],
  );
  // A choose-only picker asks for whole documents only, with no part-type tabs.
  assert.deepEqual(
    insertMode.insertTabs({ kinds: ["image"], wholeOnly: true }),
    [{ id: "all", partTypes: ["asset"] }],
  );
  // The insert picker in a body offers every tab, All asking every type.
  assert.deepEqual(
    insertMode.insertTabs({ kinds: ["doc"] }).map((t) => [t.id, t.partTypes]),
    [
      ["all", undefined],
      ["asset", ["asset"]],
      ["element", ["element"]],
      ["section", ["section"]],
      ["slide", ["slide", "scene"]],
      ["step", ["step"]],
    ],
  );
});

test("no self-reference and no cycle: the edited document is left out here and named as the target", async () => {
  // The picker's own Recent leaves the edited document out.
  const recent = picker.recentSection(
    [
      { id: SELF, title: "This one", kind: "doc" },
      { id: DOC, title: "Runbook", kind: "doc" },
    ],
    SELF,
  );
  assert.deepEqual(
    recent.nodes.map((node) => node.pick?.documentId),
    [DOC],
  );
  // The modal's request names it as the target, with the kinds and the tab's part types.
  const options = answer.referenceOptions({
    text: "setup",
    partTypes: ["section"],
    target: SELF,
    kinds: ["doc", "story"],
  });
  // The last word matches as a prefix while typed, as the find answer asks (a title's first
  // letters find it, as the picker's own title search did).
  assert.deepEqual(options, {
    query: "setup",
    typing: true,
    limit: options.limit,
    partTypes: ["section"],
    target: SELF,
    kinds: ["doc", "story"],
  });
  // And the client sends them all, with objective `reference`.
  const asked = [];
  const fetcher = async (input) => {
    asked.push(new URL(String(input), "https://atlas.test"));
    return respond(200, {
      items: [
        found(DOC, "doc", "Runbook", {
          part: part("section", "setup", "Setup"),
          directive: `::include{ref="ws/${DOC}" section="setup"}`,
          usedIn: 2,
        }),
      ],
      nextCursor: null,
    });
  };
  const page = await client
    .createManagedClient(fetcher)
    .searchReferences({ ...options, withinFolderId: uuid(509) });
  assert.equal(asked.length, 1);
  const url = asked[0];
  assert.equal(url.pathname, "/api/v1/search");
  assert.equal(url.searchParams.get("objective"), "reference");
  assert.equal(url.searchParams.get("query"), "setup");
  assert.equal(url.searchParams.get("typing"), "true");
  assert.equal(url.searchParams.get("target"), SELF);
  assert.equal(url.searchParams.get("kinds"), "doc,story");
  assert.equal(url.searchParams.get("partTypes"), "section");
  assert.equal(url.searchParams.get("withinFolderId"), uuid(509));
  assert.equal(page.items[0].usedIn, 2);
  assert.equal(page.items[0].part.id, "setup");
});

test("a reference page is read as the contract writes it, and nothing more", () => {
  const validate = managedValidator("SearchReference");
  const good = found(DOC, "doc", "Runbook", {
    part: part("section", "setup", "Setup"),
    directive: `::include{ref="ws/${DOC}" section="setup"}`,
    usedIn: 3,
  });
  assert.equal(validate(good), true, JSON.stringify(validate.errors));
  assert.ok(contract.components.schemas.SearchReference);
  assert.deepEqual(guards.parseSearchReference(good), good);
  for (const bad of [
    { ...good, extra: 1 },
    { ...good, reference: "catalog/x" },
    { ...good, usedIn: -1 },
  ]) {
    assert.throws(
      () => guards.parseSearchReference(bad),
      guards.ManagedResponseError,
    );
  }
  const page = guards.parseSearchReferenceResponse({
    items: [good],
    nextCursor: null,
    stage: "all",
  });
  assert.equal(page.items.length, 1);
});

test("the modal's sections: whole assets first, then parts, each row with the line it writes", () => {
  const whole = found(DIAGRAM, "diagram", "Payments");
  const section = found(DOC, "doc", "Runbook", {
    part: part("section", "setup"),
  });
  const refused = found(DIAGRAM, "diagram", "Payments", {
    part: part("element", "a.b"),
  });
  const sections = modal.referenceSections([section, whole, refused], (item) =>
    line(item),
  );
  assert.deepEqual(
    sections.map((s) => [s.id, s.rows.map((row) => row.line)]),
    [
      ["wholeAssets", [server(whole)]],
      ["parts", [server(section), null]],
    ],
  );
  assert.equal(modal.enterHint({ row: sections[0].rows[0] }), "insert");
});

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

test("Insert writes the chosen part through the picker's insert path, as the preview's line says", async () => {
  for (const item of [
    found(DOC, "doc", "Runbook", { part: part("section", "setup") }),
    found(DIAGRAM, "diagram", "Payments", { part: part("element", "api") }),
    found(DIAGRAM, "diagram", "Payments", { part: part("step", "st-ab12") }),
    found(STORY, "story", "Launch", { part: part("section", "launch") }),
    found(DIAGRAM, "diagram", "Payments"),
  ]) {
    const handle = await open("Intro text\n");
    const view = handle.view();
    view.dispatch(
      view.state.tr.setSelection(prose.TextSelection.create(view.state.doc, 3)),
    );
    const chosen = choice.referenceChoice(item);
    inserts.insertDirective(
      handle,
      picker.directiveFor(chosen.pick, chosen.form),
    );
    const saved = handle.markdown();
    assert.equal(
      saved,
      `Intro text\n\n${server(item)}\n`,
      JSON.stringify(item),
    );
    const parsed = parseDocumentBody(saved).directives;
    assert.equal(parsed.length, 1, saved);
    handle.destroy?.();
  }
});
