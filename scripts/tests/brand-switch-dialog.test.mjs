/**
 * DG-610: the brand switch inside the real Properties window: where it stands, what it says to
 * who may and may not change it, and what stays after the saves around it. A fake client; the
 * save's status is set by hand, or, for a save already running, by the editing session itself.
 */
import { fillColourProblems } from "../../server/managed/brand-mode.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  documentBody,
  managedSession,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
// Every DOM interface Radix and React reach for, without replacing what Node already has.
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
for (const name of ["Event", "CustomEvent"]) globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

// A server that stays open: the window loads its panels on demand.
const server = await ssrTestServer(root);
const ui = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/brand-switch-dialog-entry.ts`,
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

// The design lists answer, and a test may answer the saves; every other read stays open.
const saves = [];
const answers = {
  saveRevision: (id, input) =>
    new Promise((resolve, reject) => saves.push({ input, resolve, reject })),
  getDesignSystems: async () => ({
    systems: [{ id: "s1", name: "acme", label: "Acme", isDefault: true }],
  }),
  getDesignSystem: async () => ({ members: [] }),
  getFolderDesignSystem: async () => ({ nearest: null }),
};
ui.configureManaged({
  client: new Proxy(answers, {
    get: (known, name) => known[name] ?? (() => new Promise(() => {})),
  }),
});
ui.setManagedRoutes(true);

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  });

let mounted = null;
async function open(
  kind,
  text,
  { readOnly = false, editing = true, width = 1280 } = {},
) {
  Object.defineProperty(window, "innerWidth", {
    value: width,
    configurable: true,
  });
  const document_ = documentBody({ id: uuid(611), kind });
  const path = ui.managedPath(document_.id);
  const head = revision({
    id: document_.headRevisionId,
    documentId: document_.id,
  });
  ui.managedDocumentActions.show({
    path,
    document: document_,
    head,
    permissions: { ...managedSession().permissions, edit: true },
    settled: true,
  });
  ui.managedEditing().store.set({
    documentId: document_.id,
    loaded: { document: document_, etag: '"e"', head: { ...head, yaml: text } },
    savedText: text,
    status: { kind: "saved" },
  });
  ui.diagramStore.set({ path, text, loadedText: text });
  const host = document.createElement("div");
  document.body.append(host);
  mounted = { host, react: createRoot(host) };
  ui.managedDocumentActions.openDialog("properties");
  await act(async () =>
    mounted.react.render(h(ui.DiagramPropertiesDialog, { readOnly, editing })),
  );
  await settle();
}
const shut = () => {
  if (!mounted) return;
  act(() => mounted.react.unmount());
  mounted.host.remove();
  mounted = null;
  ui.managedDocumentActions.closeDialog();
};
afterEach(shut);
// The editing session's own save timers are left behind.
after(async () => {
  await server.close();
  setImmediate(() => process.exit());
});

const part = () => document.querySelector('[data-slot="brand-switch"]');
const words = () => part()?.textContent ?? "";
const toggle = () => part()?.querySelector('[role="switch"]') ?? null;
const text = () => ui.diagramStore.get().text;
const press = async () => {
  await act(async () => toggle().click());
  await settle();
};
const write = async (next) => {
  await act(async () => ui.diagramActions.setText(next));
  await settle();
};
// "saved" stores the text as it stands, as the session does.
const save = async (status) => {
  const stored = status.kind === "saved" ? { savedText: text() } : {};
  await act(async () => ui.managedEditing().store.set({ status, ...stored }));
  await settle();
};
const count = (needle) => words().split(needle).length - 1;

const DIAGRAM = 'diagram: "1"\nnodes:\n  - { id: a, title: A }\n';
const OFF = DIAGRAM.replace('"1"\n', '"1"\nbrand: off\n');
const coloured = (yaml) =>
  yaml.replace("title: A", 'title: A, fill: "#b4232a"');
const REFUSAL =
  'Colours outside the design system are still in the text: "#b4232a". Change or remove each of them in the source to save it on brand.';
const front = (line) => `---\ntitle: A\n${line}---\n\nBody\n`;

test("the switch stands in the diagram's Properties under the design cards", async () => {
  await open("diagram", DIAGRAM);
  const window_ = document.querySelector('[data-slot="document-properties"]');
  assert.ok(window_.contains(part()));
  assert.match(words(), /Allow colours outside Acme/);
  const cards = window_.querySelector('[data-slot="design-choice-panel"]');
  assert.ok(cards, "the design cards are drawn");
  assert.ok(
    cards.compareDocumentPosition(part()) &
      window.Node.DOCUMENT_POSITION_FOLLOWING,
  );
  await press();
  assert.equal(text(), OFF);
});

test("colours left stop the press, until they are gone, and do not come back", async () => {
  await open("diagram", coloured(OFF));
  await press();
  assert.equal(text(), coloured(OFF));
  assert.match(words(), /Nothing was changed\./);
  assert.match(words(), /#b4232a.*then switch again/);
  await write(OFF);
  assert.doesNotMatch(words(), /Nothing was changed|#b4232a/);
  await write(coloured(OFF));
  assert.doesNotMatch(words(), /Nothing was changed|#b4232a/);
});

test("after the server's refusal the advice never takes it off brand again unasked", async () => {
  await open("diagram", coloured(DIAGRAM));
  await save({ kind: "failed", message: REFUSAL });
  assert.match(words(), /Not saved\. The saved version is still off brand\./);
  assert.match(words(), /it then saves on brand by itself/);
  assert.match(words(), /To keep them, turn the switch on\./);
  assert.match(words(), /#b4232a/);
  assert.doesNotMatch(words(), /switch again/);
  // Without a colour in the text, the server's sentence stands alone.
  await write(DIAGRAM);
  await save({ kind: "failed", message: REFUSAL });
  assert.match(words(), /Not saved\. Colours outside/);
  assert.equal(part().querySelector('[data-slot="brand-colours"]'), null);
});

test("a switch turned on is not told to turn on by an earlier save's refusal", async () => {
  await open("diagram", coloured(DIAGRAM));
  await press();
  assert.equal(text(), coloured(OFF));
  // The save that was running when it was pressed is refused only now.
  await save({ kind: "failed", message: REFUSAL });
  assert.equal(toggle().getAttribute("aria-checked"), "true");
  assert.equal(said(), "");
  await save({ kind: "saving" });
  assert.equal(said(), "Saving…");
  await save({ kind: "saved" });
  assert.equal(said(), "Saved.");
});

test("a refusal over a saved text whose brand line is wrong does not call that text off brand", async () => {
  await open(
    "diagram",
    coloured(DIAGRAM.replace('"1"\n', '"1"\nbrand: nope\n')),
  );
  await write(coloured(DIAGRAM));
  await save({ kind: "failed", message: REFUSAL });
  assert.match(
    said(),
    /Not saved\. The saved version’s brand line is wrong\. Change or remove/,
  );
  assert.doesNotMatch(said(), /still off brand/);
});

test("a later unrelated failure does not speak under the switch", async () => {
  await open("diagram", DIAGRAM);
  await press();
  await save({ kind: "saving" });
  assert.match(words(), /Saving…/);
  await save({ kind: "saved" });
  assert.match(words(), /Saved\./);
  await write(`${OFF}title: B\n`);
  await save({ kind: "failed", message: "Offline." });
  assert.doesNotMatch(words(), /Offline|Not saved|Saving|Saved/);
  // A failure of the choice itself is said.
  await press();
  await save({ kind: "failed", message: "Offline." });
  assert.match(words(), /Not saved\. Offline\./);
});

test("a choice taken back in the source is no longer spoken of", async () => {
  await open("diagram", DIAGRAM);
  await press();
  await write(`${DIAGRAM}title: B\n`);
  await save({ kind: "failed", message: "Offline." });
  assert.doesNotMatch(words(), /Offline|Not saved|Saving|Saved/);
});

const wait = (ms) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const savesReach = async (n) => {
  for (let i = 0; i < 100 && saves.length < n; i++) await wait(100);
  assert.equal(saves.length, n);
};
const said = () =>
  part().querySelector('[data-slot="brand-switch-status"]').textContent;

// The session saves by itself here: the switch is pressed while the save of an edit is running.
async function pressDuringASave() {
  saves.length = 0;
  await open("diagram", DIAGRAM);
  await write(`${DIAGRAM}title: typed\n`);
  await savesReach(1);
  await press();
  // Not inside act: React draws the "saved" between the two saves, as in a browser.
  const [{ input, resolve }] = saves;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  resolve({
    value: revision({ id: uuid(900), documentId: uuid(611), yaml: input.yaml }),
    etag: '"e1"',
  });
  await new Promise((r) => setTimeout(r, 200));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await savesReach(2);
  assert.match(saves[1].input.yaml, /^brand: off$/m);
}

test("the choice's failure is said after an earlier save was answered", async () => {
  await pressDuringASave();
  saves[1].reject(new Error("offline"));
  await wait(300);
  assert.match(said(), /^Not saved\./);
});

test("the choice's conflict is said after an earlier save was answered", async () => {
  await pressDuringASave();
  const theirs = uuid(950);
  answers.getDocument = async () => ({
    value: documentBody({ id: uuid(611), headRevisionId: theirs }),
    etag: '"e2"',
  });
  answers.getRevision = async () =>
    revision({ id: theirs, documentId: uuid(611), yaml: DIAGRAM });
  const taken = new Error("someone else saved");
  Object.assign(taken, {
    name: "ManagedApiError",
    status: 412,
    code: "precondition-failed",
  });
  saves[1].reject(taken);
  await wait(300);
  delete answers.getDocument;
  delete answers.getRevision;
  assert.match(said(), /^Not saved: someone else saved this/);
});

test("doc: on brand there is nothing; off brand the switch leads back", async () => {
  await open("doc", front(""));
  assert.equal(part(), null);
  await write(front("brand: off\n"));
  assert.equal(toggle().getAttribute("aria-checked"), "true");
  assert.equal(count("Switch this off"), 1);
  await press();
  assert.equal(text(), front(""));
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  assert.equal(toggle().getAttribute("aria-disabled"), "true");
  assert.equal(count("is on brand"), 1);
});

test("story: the switch goes off brand and back, and only its line changes", async () => {
  await open("story", front(""));
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  assert.equal(toggle().getAttribute("aria-disabled"), null);
  assert.match(words(), /style="color: #b4232a"/);
  await press();
  assert.match(text(), /^brand: off$/m);
  assert.equal(text().replace("brand: off\n", ""), front(""));
  await press();
  assert.equal(text(), front(""));
});

test("story: colours left stop the press and are listed, until they are gone", async () => {
  const coloured = (line) =>
    front(line).replace("Body", '<span style="color: #b4232a">Body</span>');
  await open("story", coloured("brand: off\n"));
  await press();
  assert.equal(text(), coloured("brand: off\n"));
  assert.match(words(), /Nothing was changed\./);
  assert.match(words(), /#b4232a.*in the story's source, then switch again/);
  await write(front("brand: off\n"));
  assert.doesNotMatch(words(), /Nothing was changed|then switch again/);
  await press();
  assert.equal(text(), front(""));
});

test("story: after the server's refusal the colours are listed", async () => {
  await open(
    "story",
    front("").replace("Body", '<span style="color: #b4232a">Body</span>'),
  );
  assert.equal(part().querySelector('[data-slot="brand-colours"]'), null);
  await save({ kind: "failed", message: REFUSAL });
  assert.match(words(), /Not saved\. The saved version is still off brand\./);
  assert.match(words(), /To keep them, turn the switch on\./);
  assert.match(words(), /#b4232a/);
});

for (const kind of ["story", "doc"]) {
  test(`${kind}: a wrong line only leads back on brand`, async () => {
    for (const line of ["brand: nope\n", "Brand: on\n"]) {
      await open(kind, front(line));
      assert.equal(toggle().getAttribute("aria-checked"), "true", line);
      assert.match(words(), /brand line is wrong\. Switch this off/);
      assert.doesNotMatch(words(), /brand: off|is off brand/);
      await press();
      assert.equal(text(), front(""), line);
      shut();
    }
  });
}

// The answer as the server makes it: its problems, its refusal's words, the body on the wire.
test("a diagram refused for a fill colour: the save status names the fill colour", async () => {
  const yaml = coloured(DIAGRAM);
  const { message } = ui.refineFillIssue(
    { code: "not-in-enum", message: "", severity: "error" },
    "#b4232a",
    "on",
  );
  const problems = fillColourProblems({
    yamlText: yaml,
    issues: [
      {
        stage: "dialect",
        code: "not-in-enum",
        severity: "error",
        path: "nodes[0].fill",
        message,
        range: { start: { line: 3, col: 5 } },
      },
    ],
  });
  const refused = writeError({
    name: "StoreError",
    code: "invalid-content",
    storyProblems: problems,
  });
  const body = ui.parseErrorBody({
    error: refused.message,
    code: refused.code,
    requestId: uuid(3),
    problems: refused.problems,
  });
  saves.length = 0;
  await open("diagram", DIAGRAM);
  await write(yaml);
  await savesReach(1);
  saves[0].reject(
    new ui.ManagedApiError(
      refused.status,
      body.code,
      body.error,
      body.requestId,
      body.problems,
    ),
  );
  await wait(300);
  const { status } = ui.managedEditing().store.get();
  assert.equal(status.kind, "invalid");
  assert.match(status.message, /^Use a theme fill name .*, not a colour\./);
  assert.match(status.message, /It saves again once that is fixed\.$/);
  assert.deepEqual(status.problems, problems);
});

test("on a phone a person who may edit is sent to a wider screen at once, in Edit or not", async () => {
  for (const editing of [true, false]) {
    await open("diagram", OFF, { width: 390, editing });
    assert.equal(count("Change this on a wider screen."), 1, words());
    assert.doesNotMatch(words(), /Switch to Edit/);
    shut();
  }
  await open("diagram", OFF, { width: 390, readOnly: true, editing: false });
  assert.doesNotMatch(words(), /wider screen|Switch to Edit/);
  assert.match(words(), /Only the diagram’s editors can change this\./);
  shut();
  await open("diagram", OFF, { editing: false });
  assert.match(words(), /Switch to Edit to change this\./);
});

for (const [who, options] of [
  ["a reader", { readOnly: true }],
  ["a person outside Edit", { editing: false }],
  ["a phone", { width: 390 }],
]) {
  test(`${who} is told the state once and given no instruction`, async () => {
    for (const [kind, source, state] of [
      ["story", front("brand: off\n"), "is off brand"],
      ["story", front("brand: nope\n"), "brand line is wrong"],
      ["diagram", OFF, "is off brand"],
      ["diagram", DIAGRAM, "is on brand"],
    ]) {
      await open(kind, source, options);
      assert.equal(toggle(), null);
      assert.equal(count(state), 1, `${kind}: ${words()}`);
      assert.doesNotMatch(
        words(),
        /Switch this off|written in the source|Write "/,
      );
      shut();
    }
  });
}
