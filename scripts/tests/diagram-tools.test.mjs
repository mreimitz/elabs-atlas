// DG-164 S4: one tool table names the diagram's actions everywhere they appear. Its keys are the
// keyboard list's, the right-click menu's diagram entries take their names, keys and icons from
// it, and no two tools share a name.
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
const head = { appendChild() {}, insertBefore() {}, firstChild: null };
globalThis.document = {
  head,
  documentElement: {
    getAttribute: () => null,
    setAttribute() {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, contains: () => false },
  },
  hidden: false,
  getElementsByTagName: () => [head],
  createElement: () => ({ appendChild() {} }),
  createTextNode: () => ({}),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
};
const server = await ssrTestServer(root);
after(() => server.close());

const tools = await server.ssrLoadModule("/src/shell/diagram-tools.ts");
const { SHORTCUTS } = await server.ssrLoadModule("/src/shell/keymap.ts");
const actions = await server.ssrLoadModule(
  "/src/interaction/context-actions.ts",
);
const { CONTEXT_ACTION_ICONS } = await server.ssrLoadModule(
  "/src/interaction/context-menu-entries.tsx",
);
await server.ssrLoadModule("/src/interaction/context-menu.tsx");
await server.ssrLoadModule("/src/interaction/element-edit-modal.tsx");
const { registerCommentActions } = await server.ssrLoadModule(
  "/src/comments/diagram-comments.tsx",
);
const removeComments = registerCommentActions();
after(() => removeComments());

const { DIAGRAM_TOOLS, DIAGRAM_CONTEXT_TOOLS } = tools;

test("every tool's key is the one the keyboard list gives its action", () => {
  const listed = {
    edit: "edit",
    undo: "undo",
    redo: "redo",
    present: "present",
    "add-comment": "comment-selection",
  };
  for (const [tool, shortcut] of Object.entries(listed)) {
    const entry = SHORTCUTS.find((s) => s.id === shortcut);
    assert.ok(entry, `the keyboard list has ${shortcut}`);
    assert.equal(DIAGRAM_TOOLS[tool].shortcut, entry.keys.join("-"), tool);
  }
  for (const [id, tool] of Object.entries(DIAGRAM_TOOLS)) {
    if (tool.shortcut)
      assert.ok(id in listed, `${id} has a key the keyboard list must name`);
  }
});

test("no two tools share a name, every tool has an icon, and no name carries its key", () => {
  const names = Object.values(DIAGRAM_TOOLS).map((tool) => tool.label);
  assert.equal(new Set(names).size, names.length, names.join(", "));
  for (const [id, tool] of Object.entries(DIAGRAM_TOOLS)) {
    assert.ok(tool.icon, `${id} has an icon`);
    assert.doesNotMatch(tool.label, /\(.+\)$/, `${id} names no key`);
  }
});

test("the keys read the way the tooltip and the screen reader expect", () => {
  assert.equal(tools.toolAriaKeys("undo"), "Control+Z Meta+Z");
  assert.equal(
    tools.toolAriaKeys("redo"),
    "Control+Shift+Z Meta+Shift+Z Control+Y",
  );
  assert.equal(tools.toolAriaKeys("present"), "P");
  assert.equal(tools.toolAriaKeys("add-comment"), "Shift+C");
  assert.equal(tools.toolKeys("present"), "P");
});

test("the right-click menu's diagram entries take name, key and icon from the tool table", () => {
  assert.equal(DIAGRAM_CONTEXT_TOOLS.length, 9);
  for (const id of DIAGRAM_CONTEXT_TOOLS) {
    const action = actions.registeredContextAction(id);
    assert.ok(action, `${id} is registered`);
    assert.equal(action.label, DIAGRAM_TOOLS[id].label, id);
    assert.equal(
      action.shortcut,
      DIAGRAM_TOOLS[id].shortcut ? tools.toolKeys(id) : undefined,
      id,
    );
    assert.equal(CONTEXT_ACTION_ICONS[id], DIAGRAM_TOOLS[id].icon, id);
  }
  assert.equal(
    actions.registeredContextAction("add-comment").shortcut,
    tools.toolKeys("add-comment"),
  );
});
