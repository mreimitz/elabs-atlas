/**
 * DG-555: Insert › Chart in a hosted document makes a chart asset. The visual Insert menu (also
 * the slash menu, which lists the same choices) and the source Insert menu hand the choice to
 * the host's chart step when the host offers one, and write nothing into the text themselves;
 * the step then places `::chart-asset{ref="ws/<id>"}`. A host without the step keeps the inline
 * starter block (DG-162).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let tools;
let source;

before(async () => {
  window = installEditorDom();
  tools = await load("src/document-editor/document-tools.tsx");
  source = await load("src/document-editor/source-tools.ts");
});

after(() => window?.close());

/** An editor or state that fails the test the moment anything reads it. */
const untouchable = (name) =>
  new Proxy(
    {},
    {
      get(_target, key) {
        throw new Error(`${name}.${String(key)} was read`);
      },
    },
  );

const chartChoice = (groups) =>
  groups
    .flatMap((group) => group.tools)
    .find((tool) => tool.id === "insert")
    .choices.find((choice) => choice.id === "insert-chart");

test("the visual Insert › Chart hands off to the host's chart step", () => {
  const choice = chartChoice(tools.documentToolGroups());
  let asked = 0;
  choice.run({
    handle: untouchable("handle"),
    state: untouchable("state"),
    readOnly: false,
    openLink: () => {},
    insertPicture: () => {},
    insertReference: () => {},
    openMedia: () => {},
    insertChart: () => {
      asked += 1;
    },
  });
  assert.equal(asked, 1);
});

test("the source Insert › Chart hands off to the host's chart step", () => {
  const choice = chartChoice(source.sourceToolGroups());
  let asked = 0;
  choice.run({
    editor: untouchable("editor"),
    readOnly: false,
    insertPicture: () => {},
    insertReference: () => {},
    insertChart: () => {
      asked += 1;
    },
  });
  assert.equal(asked, 1);
  // Without the step the source writes the inline starter into the editor.
  assert.throws(
    () =>
      choice.run({
        editor: untouchable("editor"),
        readOnly: false,
        insertPicture: () => {},
        insertReference: () => {},
      }),
    /editor\./,
  );
});
