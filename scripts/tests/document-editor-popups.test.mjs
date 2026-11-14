/**
 * DG-285: the document editor's popups on the visual editor's React surface under jsdom.
 *
 * RS-24 A11, the link form: it names itself and its Destination field, checks the address
 * inline (a scheme readers cannot follow, a bare web address), offers Cancel and Apply link with
 * Remove link apart, and closing it by Escape or Cancel hands the text its focus and its
 * selection back, writing nothing.
 *
 * RS-24 A12, Find and replace: row one holds Find, the count, Previous, Next and Close; the
 * replacement row opens from its Replace toggle; with no match nothing can be replaced; Close
 * clears the marks and gives the text the focus back.
 *
 * Placement against the selection and the bar's width are the hosted proof's (`toolbarsWalk`).
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let editor;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.PointerEvent ??= class PointerEvent extends window.MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? "";
      this.isPrimary = init.isPrimary ?? false;
    }
  };
  globalThis.DOMRect ??=
    window.DOMRect ??
    class DOMRect {
      constructor(x = 0, y = 0, width = 0, height = 0) {
        Object.assign(this, { x, y, width, height, left: x, top: y });
        this.right = x + width;
        this.bottom = y + height;
      }
    };
  React = await import("react");
  client = await import("react-dom/client");
  editor = (
    await runnerImport("virtual:link-form-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:link-form-test" ? "\0link-form-test" : null,
          load: (id) =>
            id === "\0link-form-test"
              ? `export * from "${root}src/document-editor/visual-editor.tsx";\n` +
                `export { linkAddressProblem } from "${root}src/document-editor/engine/link.ts";`
              : null,
        },
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
          load: (id) => (id === "\0no-css" ? "export default {}" : null),
        },
      ],
    })
  ).module;
});

after(() => window?.close());

const wait = (ms) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));

async function mount(value) {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const changes = [];
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(editor.VisualEditor, {
        value,
        onChange: (next) => changes.push(next),
        readOnly: false,
      }),
    );
  });
  for (let i = 0; i < 50 && !host.querySelector(".ProseMirror p"); i++)
    await wait(20);
  return {
    host,
    changes,
    unmount: () => React.act(async () => reactRoot.unmount()),
  };
}

/** Selects `word` in the first paragraph and focuses the text. */
async function select(host, word) {
  const pm = host.querySelector(".ProseMirror");
  const walker = document.createTreeWalker(
    pm.querySelector("p"),
    window.NodeFilter.SHOW_TEXT,
  );
  let text = walker.nextNode();
  while (text && !text.data.includes(word)) text = walker.nextNode();
  assert.ok(text, `no ${word} in the text`);
  const at = text.data.indexOf(word);
  pm.focus();
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, at + word.length);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new window.Event("selectionchange"));
  await wait(30);
  return pm;
}

/** A key pressed on `target`. */
async function press(target, key, init = {}) {
  await React.act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
  await wait(30);
}

const popover = () =>
  document.querySelector('[data-slot="atlas-link-popover"]');
const field = () => popover()?.querySelector('[data-link-field="destination"]');

/** Opens the link form over `word` with the Link tool's key. */
async function openForm(host, word) {
  const pm = await select(host, word);
  await press(pm, "k", { ctrlKey: true });
  assert.ok(popover(), "the link form is open");
  return pm;
}

/** Types `value` into the Destination field as a person would (React sees an input event). */
async function typeAddress(value) {
  const input = field();
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await React.act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(20);
}

/** The selected text of the editor, as ProseMirror's DOM selection shows it. */
const selectedText = () => document.getSelection().toString();

test("DG-285: the address check names readers' schemes, bare web addresses and leaves the rest", () => {
  const check = editor.linkAddressProblem;
  for (const ok of [
    "",
    "https://example.test/a",
    "HTTP://example.test",
    "mailto:someone@example.test",
    "#section-id",
    "#m/doc/1234",
    "notes.md",
    "/api/v1/assets",
  ])
    assert.equal(check(ok), null, ok);
  for (const bad of ["javascript:alert(1)", "ftp://x.test", "file:///etc"])
    assert.equal(check(bad), "scheme", bad);
  for (const bare of [
    "www.example.test",
    "example.com",
    "example.org/products",
  ])
    assert.equal(check(bare), "no-scheme", bare);
});

test("DG-285: the link form names itself and its Destination, with Cancel and Apply link", async () => {
  const { host, unmount } = await mount("Some linked words.\n");
  await openForm(host, "linked");
  const form = popover().querySelector("form");
  const title = document.getElementById(form.getAttribute("aria-labelledby"));
  assert.equal(title.textContent, "Add link");
  const label = popover().querySelector(`label[for="${field().id}"]`);
  assert.equal(label?.textContent, "Destination");
  assert.equal(document.activeElement, field(), "the field has the focus");
  const action = (name) =>
    popover().querySelector(`[data-link-action="${name}"]`);
  assert.equal(action("cancel").textContent, "Cancel");
  assert.equal(action("apply").textContent, "Apply link");
  assert.equal(action("apply").disabled, true, "nothing to apply yet");
  assert.equal(action("remove"), null, "no Remove for a new link");
  await unmount();
});

test("DG-285: an address readers cannot follow is explained and cannot be applied", async () => {
  const { host, unmount } = await mount("Some linked words.\n");
  const pm = await openForm(host, "linked");
  await typeAddress("javascript:alert(1)");
  const problem = popover().querySelector("[data-link-problem]");
  assert.equal(problem?.dataset.linkProblem, "scheme");
  assert.equal(field().getAttribute("aria-invalid"), "true");
  assert.equal(field().getAttribute("aria-describedby"), problem.id);
  const apply = popover().querySelector('[data-link-action="apply"]');
  assert.equal(apply.disabled, true);
  await press(field(), "Enter");
  await React.act(async () =>
    popover()
      .querySelector("form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
  );
  await wait(30);
  assert.ok(popover(), "the form stays open");
  assert.equal(pm.querySelector("a"), null, "no link was written");
  await typeAddress("www.example.test");
  assert.equal(
    popover().querySelector("[data-link-problem]")?.dataset.linkProblem,
    "no-scheme",
  );
  await typeAddress("https://www.example.test");
  assert.equal(popover().querySelector("[data-link-problem]"), null);
  assert.equal(apply.disabled, false);
  await unmount();
});

test("DG-285 (A11): Escape closes the link form only and hands the text its focus and selection back", async () => {
  const { host, changes, unmount } = await mount("Some linked words.\n");
  const pm = await openForm(host, "linked");
  await typeAddress("https://example.test/never");
  await press(field(), "Escape");
  assert.equal(popover(), null, "the form is closed");
  assert.ok(
    pm.contains(document.activeElement) || document.activeElement === pm,
    `the text has the focus, not ${document.activeElement?.tagName}`,
  );
  assert.equal(selectedText(), "linked", "the selection survives");
  assert.equal(pm.querySelector("a"), null, "nothing was written");
  assert.deepEqual(changes, []);
  await unmount();
});

test("DG-285: Cancel writes nothing and hands the text its focus and selection back", async () => {
  const { host, changes, unmount } = await mount("Some linked words.\n");
  const pm = await openForm(host, "linked");
  await typeAddress("https://example.test/never");
  await React.act(async () =>
    popover().querySelector('[data-link-action="cancel"]').click(),
  );
  await wait(30);
  assert.equal(popover(), null);
  assert.ok(
    pm.contains(document.activeElement) || document.activeElement === pm,
  );
  assert.equal(selectedText(), "linked");
  assert.equal(pm.querySelector("a"), null);
  assert.deepEqual(changes, []);
  await unmount();
});

test("DG-285: on a link the form is Edit link, with Remove link as a named secondary action", async () => {
  const { host, unmount } = await mount(
    "Some [linked](https://example.test/a) words.\n",
  );
  const pm = await openForm(host, "linked");
  const form = popover().querySelector("form");
  assert.equal(
    document.getElementById(form.getAttribute("aria-labelledby")).textContent,
    "Edit link",
  );
  assert.equal(field().value, "https://example.test/a");
  const remove = popover().querySelector('[data-link-action="remove"]');
  assert.equal(remove.textContent, "Remove link");
  for (const action of ["open", "copy"])
    assert.ok(popover().querySelector(`[data-link-action="${action}"]`));
  await React.act(async () => remove.click());
  await wait(30);
  assert.equal(popover(), null);
  assert.equal(pm.querySelector("a"), null, "the link is gone");
  assert.match(pm.textContent, /Some linked words\./, "the text stays");
  await unmount();
});

const searchPanel = () =>
  document.querySelector('[data-slot="atlas-search-panel"]');
const inPanel = (selector) => searchPanel()?.querySelector(selector) ?? null;

/** Opens Search and replace from the editor's bar. */
async function openSearch(host) {
  const button = host.querySelector(
    '[data-slot="atlas-toolbar"] [data-tool="search"]',
  );
  assert.ok(button, "the bar has its Search button");
  await React.act(async () => button.click());
  await wait(30);
  assert.ok(searchPanel(), "Search and replace is open");
}

/** Types `value` into a search field (React sees an input event). */
async function typeInto(input, value) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await React.act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(20);
}

test("DG-285 (A12): row one is Find, count, Previous, Next and Close; Replace opens the second row", async () => {
  const { host, unmount } = await mount("One cell, another cell.\n");
  await openSearch(host);
  const find = inPanel('[data-search-field="find"]');
  assert.equal(document.activeElement, find, "Find has the focus");
  const row = find.closest("div.flex");
  for (const action of ["previous", "next", "show-replace", "close"])
    assert.ok(
      row.parentElement.querySelector(`[data-search-action="${action}"]`),
      `row one has ${action}`,
    );
  assert.equal(inPanel('[data-search-field="replace"]'), null, "folded");
  const toggle = inPanel('[data-search-action="show-replace"]');
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  await typeInto(find, "cell");
  assert.ok(inPanel('[data-search-count="1/2"]'), "counts 1 of 2");
  await React.act(async () => toggle.click());
  await wait(20);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  const replace = inPanel('[data-search-field="replace"]');
  assert.ok(replace, "the replacement row is open");
  assert.equal(
    replace.closest("[id]").id,
    toggle.getAttribute("aria-controls"),
  );
  assert.equal(inPanel('[data-search-action="replace"]').disabled, false);
  await unmount();
});

test("DG-285 (A12): with no match nothing can be replaced or stepped through", async () => {
  const { host, unmount } = await mount("One cell, another cell.\n");
  await openSearch(host);
  await React.act(async () =>
    inPanel('[data-search-action="show-replace"]').click(),
  );
  await typeInto(inPanel('[data-search-field="find"]'), "nowhere");
  assert.ok(inPanel('[data-search-count="none"]'), "reads No results");
  for (const action of ["previous", "next", "replace", "replace-all"])
    assert.equal(
      inPanel(`[data-search-action="${action}"]`).disabled,
      true,
      `${action} is unavailable`,
    );
  await unmount();
});

test("DG-285 (A12): Close clears the marks and gives the text the focus back", async () => {
  const { host, unmount } = await mount("One cell, another cell.\n");
  const pm = host.querySelector(".ProseMirror");
  await openSearch(host);
  await typeInto(inPanel('[data-search-field="find"]'), "cell");
  assert.equal(pm.querySelectorAll("[data-search-match]").length, 2);
  await React.act(async () => inPanel('[data-search-action="close"]').click());
  await wait(30);
  assert.equal(searchPanel(), null, "closed");
  assert.equal(pm.querySelectorAll("[data-search-match]").length, 0);
  assert.ok(
    pm.contains(document.activeElement) || document.activeElement === pm,
  );
  await unmount();
});
