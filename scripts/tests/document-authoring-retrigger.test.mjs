/**
 * DG-139/DG-160: typing a query in a reference searches that query while the suggest widget is
 * open. Monaco ignores `editor.action.triggerSuggest` while the widget is visible, so the aids
 * re-request through the suggest controller (src/managed/authoring/open-completion.ts). Before
 * the fix a typed query only filtered the first list (at most 50 items), and a person with 50 or
 * more private documents got "No suggestions." for a title the search finds (hosted proof, run 3).
 * The stand-in editor follows Monaco's rule; the Monaco facts it relies on are read from the
 * installed package so an upgrade that changes them fails here.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { openCompletion, SUGGEST_CONTROLLER } = (
  await runnerImport(`${root}src/managed/authoring/open-completion.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** An editor whose suggest widget behaves like Monaco's: one request at a time, and the
 *  trigger action does nothing while the widget is visible. */
function stubEditor({ controller = true } = {}) {
  const state = { visible: false, requests: 0, closed: 0 };
  const request = () => {
    state.requests++;
    state.visible = true;
  };
  const model = {
    trigger(options) {
      // SuggestModel.trigger cancels the open request; the widget closes unless retrigger.
      if (state.visible && !options.retrigger) state.closed++;
      request();
    },
  };
  return {
    state,
    trigger(_source, id) {
      if (id === "editor.action.triggerSuggest" && !state.visible) request();
    },
    getContribution(id) {
      return controller && id === SUGGEST_CONTROLLER ? { model } : null;
    },
  };
}

test("each typed character asks for a new list while the widget is open", () => {
  const editor = stubEditor();
  openCompletion(editor, "test");
  assert.equal(editor.state.requests, 1);
  for (let typed = 0; typed < 4; typed++) openCompletion(editor, "test");
  assert.equal(editor.state.requests, 5);
  assert.equal(editor.state.closed, 0, "the widget stays open");
});

test("without the controller it falls back to the trigger action", () => {
  const editor = stubEditor({ controller: false });
  openCompletion(editor, "test");
  assert.equal(editor.state.requests, 1);
});

test("the installed Monaco still works the way the helper assumes", () => {
  const dir = `${root}node_modules/monaco-editor/esm/vs/editor/contrib/suggest/browser/`;
  const controller = readFileSync(`${dir}suggestController.js`, "utf8");
  assert.match(
    controller,
    new RegExp(`this\\.ID = '${SUGGEST_CONTROLLER.replace(/\./g, "\\.")}'`),
  );
  // The trigger action is ignored while the widget is visible: the reason for the helper.
  assert.match(controller, /Context\.Visible\.toNegated\(\)\)/);
  // A retrigger cancel leaves the widget open.
  assert.match(
    controller,
    /onDidCancel\(e => \{\s*if \(!e\.retrigger\) \{\s*this\.widget\.value\.hideWidget\(\);/,
  );
  const model = readFileSync(`${dir}suggestModel.js`, "utf8");
  assert.match(
    model,
    /trigger\(options\) \{[\s\S]*?this\.cancel\(options\.retrigger\);/,
  );
});
