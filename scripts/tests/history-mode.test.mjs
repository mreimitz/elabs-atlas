/**
 * DG-219 — undo history reads the document's mode through `state/current-mode` instead of
 * importing the shell's mode store. Until the mode store loads (and registers itself) every
 * document reads as view mode, which is read-only: undo and redo refuse, as they did before the
 * cut, when the mode store loaded with history and had no edit mode recorded. Once it loads, an
 * edit-mode document undoes as before.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
globalThis.Element = class Element {};
// The mode store reaches the toast library, which adds its stylesheet when it loads.
const head = { appendChild() {}, insertBefore() {}, firstChild: null };
globalThis.document = {
  head,
  hidden: false,
  getElementsByTagName: () => [head],
  createElement: () => ({ appendChild() {} }),
  createTextNode: () => ({}),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
};
// One module graph for the whole file: history loads first, the mode store only when asked.
const server = await ssrTestServer(root);
after(() => server.close());
const api = {
  ...(await server.ssrLoadModule("/src/state/history.ts")),
  ...(await server.ssrLoadModule("/src/state/diagram-store.ts")),
  ...(await server.ssrLoadModule("/src/routes/use-hash.ts")),
};

/** Whether the shell's mode store has run in this module graph. */
const modeStoreLoaded = async () =>
  Boolean(
    (await server.moduleGraph.getModuleByUrl("/src/shell/mode-store.ts", true))
      ?.ssrModule,
  );

const path = "architecture/undo.yaml";
const FIRST = "title: First\n";
const SECOND = "title: Second\n";

test("before the mode store loads, undo refuses; once it loads, edit mode undoes", async () => {
  window.location.hash = api.toHash({ kind: "doc", path });
  api.diagramActions.load(FIRST, path);
  api.installHistory();
  assert.equal(
    api.editActions.applyEdit(() => SECOND),
    true,
  );
  assert.equal(api.historyCounts().undo, 1, "the edit is a step");

  assert.equal(
    await modeStoreLoaded(),
    false,
    "history alone does not load the mode store",
  );
  assert.equal(
    api.canUseHistory(),
    false,
    "view mode until the mode store says otherwise",
  );
  assert.equal(api.historyActions.undo(), false);
  assert.equal(api.diagramStore.get().text, SECOND, "nothing undone");

  const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
  assert.equal(
    api.canUseHistory(),
    false,
    "a document with no recorded mode is in view mode",
  );
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  assert.equal(api.canUseHistory(), true);
  assert.equal(api.historyActions.undo(), true);
  assert.equal(api.diagramStore.get().text, FIRST);
});
