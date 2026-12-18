/**
 * DG-596 (M5): the document's value and calculation card on the visual editor under jsdom.
 * Insert has "Calculation" and "Value" and each inserts a directive; a click on a drawn result
 * opens the card; saving writes the directive text exactly as its source syntax; a taken name is
 * refused in words; Escape closes the card (a calculation's formula list closing first is the
 * Monaco field's own, proved in the hosted walk, not under jsdom).
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";
import { findDirectives } from "../../src/spec/document-formulas.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let editor;

before(async () => {
  window = installEditorDom();
  globalThis.HTMLFormElement ??= window.HTMLFormElement;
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
    await runnerImport("virtual:formula-card-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:formula-card-test" ? "\0formula-card-test" : null,
          load: (id) =>
            id === "\0formula-card-test"
              ? `export * from "${root}src/document-editor/visual-editor.tsx";\n` +
                `export { documentToolGroups } from "${root}src/document-editor/document-tools.tsx";\n` +
                `export * as model from "${root}src/document-editor/formula-card-model.ts";\n` +
                `export { createAtlasEditor } from "${root}src/document-editor/engine/create-editor.ts";`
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

// The phone field is plain text, so the card's formula field needs no Monaco here.
globalThis.matchMedia = (query) => ({
  matches: true,
  media: query,
  addEventListener() {},
  removeEventListener() {},
});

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

const card = () => document.querySelector('[data-slot="atlas-formula-card"]');
const atoms = (host) => host.querySelectorAll("[data-atlas-formula]");

async function click(el) {
  await React.act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await wait(30);
}

async function type(input, value) {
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

async function press(target, key) {
  await React.act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await wait(30);
}

const TEXT = 'Net :value[1000]{name="Net"} and :value[5]{name="Rate"}.\n';

test("Insert lists Calculation and Value, and each asks the page for its directive", () => {
  const groups = editor.documentToolGroups();
  const choices = groups.find((g) => g.id === "insert").tools[0].choices;
  const asked = [];
  const context = {
    readOnly: false,
    state: { selection: { $from: { parent: { inlineContent: true } } } },
    insertFormula: (kind) => asked.push(kind),
  };
  for (const [id, label, kind] of [
    ["formula-calc", "Calculation", "calc"],
    ["formula-value", "Value", "value"],
  ]) {
    const choice = choices.find((c) => c.id === id);
    assert.ok(choice, `${label} is in the insert menu`);
    assert.equal(choice.label, label);
    assert.equal(choice.isShown(context), true);
    choice.run(context);
    assert.equal(asked.at(-1), kind);
  }
  assert.equal(
    choices.find((c) => c.id === "formula-calc").isShown({ readOnly: false }),
    false,
    "a page without the card does not list them",
  );
});

test("inserting writes a starter directive in the Markdown, with a name no value has", async () => {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const handle = await editor.createAtlasEditor({
    root: host,
    defaultValue: 'Total :value[1]{name="Value"} here.\n',
  });
  const view = handle.view();
  const end = view.state.doc.content.size - 1;
  view.dispatch(
    view.state.tr.setSelection(
      view.state.selection.constructor.near(view.state.doc.resolve(end)),
    ),
  );
  const value = editor.model.insertFormulaAtom(view.state, "value");
  view.dispatch(value.tr);
  const calc = editor.model.insertFormulaAtom(view.state, "calc");
  view.dispatch(calc.tr);
  const markdown = handle.markdown();
  assert.match(markdown, /:value\[0\]\{name="Value 2"\}/);
  assert.match(markdown, /:calc\[1 \+ 1\]/);
});

test("a click on a drawn result opens the card; Escape closes it and nothing changes", async () => {
  const { host, changes, unmount } = await mount(TEXT);
  assert.equal(card(), null);
  await click(atoms(host)[1]);
  assert.ok(card(), "the card is open");
  assert.equal(card().dataset.kind, "value");
  assert.equal(card().querySelector("input").value, "5");
  await press(card().querySelector("input"), "Escape");
  assert.equal(card(), null, "Escape closed it");
  assert.equal(changes.length, 0, "nothing was written");
  await unmount();
});

test("saving a value writes the directive text as source syntax", async () => {
  const { host, changes, unmount } = await mount(TEXT);
  await click(atoms(host)[1]);
  const [text, name] = card().querySelectorAll("input");
  await type(text, "7 %");
  await type(name, "Margin");
  await React.act(async () => {
    card()
      .querySelector("form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
  });
  await wait(600);
  assert.equal(card(), null, "Done closes the card");
  const last = changes.at(-1);
  assert.ok(last.includes(':value[7 %]{name="Margin"}'), last);
  assert.ok(last.includes(':value[1000]{name="Net"}'), "untouched stays");
  await unmount();
});

test("a name another value has is refused in words and nothing is written", async () => {
  const { host, changes, unmount } = await mount(TEXT);
  await click(atoms(host)[1]);
  const name = card().querySelectorAll("input")[1];
  await type(name, "net");
  await React.act(async () => {
    card()
      .querySelector("form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
  });
  await wait(30);
  const alert = card().querySelector('[role="alert"]');
  assert.match(alert.textContent, /already called \{Net\}/);
  assert.equal(changes.length, 0);
  assert.ok(card(), "the card stays open");
  await unmount();
});

test("a calculation's card offers the document's value names and saves on Enter", async () => {
  const { host, changes, unmount } = await mount(
    'Net :value[1000]{name="Net"} so :calc[{Net} * 2]{format=number}.\n',
  );
  await click(atoms(host)[1]);
  assert.equal(card().dataset.kind, "calc");
  const field = card().querySelector("textarea");
  assert.ok(field, "the formula field is there");
  assert.match(card().textContent, /2,000/, "the live result");
  await React.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set;
    setter.call(field, "{Net} * 3");
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(40);
  assert.match(card().textContent, /3,000/);
  await press(field, "Enter");
  await wait(600);
  assert.ok(changes.at(-1).includes(":calc[{Net} * 3]{format=number}"));
  await unmount();
});

test("a calculation that divides by zero shows #DIV/0! and its reason, not a general failure", async () => {
  const { host, unmount } = await mount(
    'Net :value[1000]{name="Net"} so :calc[{Net} / ({Net} - 1000)]{format=number}.\n',
  );
  await click(atoms(host)[1]);
  const line = card().querySelector('[data-slot="formula-result"]');
  assert.ok(line, "the result line is there");
  assert.match(line.textContent, /#DIV\/0!/);
  assert.match(line.textContent, /Divided by zero/);
  assert.doesNotMatch(line.textContent, /#CALC!/);
  await unmount();
});

test("a card's edit is reported and drawn at once, not after the editor's delayed report", async () => {
  // DG-596: the engine reports a change 200 ms after it, on a timer. A card's edit is finished
  // when it is made, so it is reported in the same turn and the atom shows its result at once:
  // a timer that runs late (a busy page) never holds the save back.
  const { host, changes, unmount } = await mount(
    'Net :value[1000]{name="Net"} so :calc[{Net} * 2]{format=number}.\n',
  );
  await click(atoms(host)[1]);
  const field = card().querySelector("textarea");
  await React.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set;
    setter.call(field, "{Net} * 3");
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(40);
  const before = changes.length;
  // The next frame never comes while the edit is made (a page busy elsewhere).
  const frame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  try {
    await React.act(async () => {
      field.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  } finally {
    globalThis.requestAnimationFrame = frame;
  }
  // No wait: neither the engine's timer nor the next frame has run.
  assert.equal(card(), null, "Enter closes the card");
  assert.equal(changes.length, before + 1, "the edit is reported at once");
  assert.ok(
    changes.at(-1).includes(":calc[{Net} * 3]{format=number}"),
    changes.at(-1),
  );
  assert.equal(
    atoms(host)[1].textContent,
    "3,000",
    "the atom shows its result",
  );
  await wait(600);
  assert.equal(changes.length, before + 1, "and is not reported twice");
  await unmount();
});

test("the names a formula may use are the document's other values, with their sample", async () => {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const handle = await editor.createAtlasEditor({
    root: host,
    defaultValue: TEXT + ":calc[{Net} + {Rate}]\n",
  });
  const found = editor.model.formulaAtoms(handle.view().state.doc);
  assert.equal(found.length, 3);
  const names = editor.model.namesBesides(found, 2);
  assert.deepEqual(
    names.map((n) => [n.key, n.sample]),
    [
      ["Net", "1,000"],
      ["Rate", "5"],
    ],
  );
});

const draftOf = (kind, label, extra = {}) => ({
  kind,
  label,
  name: "",
  format: "",
  decimals: "",
  rest: {},
  ...extra,
});

for (const [name, draft] of [
  [
    "a formula with a closing bracket in a string",
    draftOf("calc", 'IF(1>0,"a]b","c")', { format: "number" }),
    { format: "number" },
  ],
  [
    "a value with a closing bracket",
    draftOf("value", "a]b", { name: "X" }),
    { name: "X" },
  ],
  [
    "a value with an opening bracket",
    draftOf("value", "a[b", { name: "X" }),
    { name: "X" },
  ],
  [
    "a label with a backslash",
    draftOf("value", "a\\b]", { name: "X" }),
    { name: "X" },
  ],
]) {
  test(`the card writes a label that reads back the same: ${name}`, async () => {
    const source = editor.model.directiveSource(draft);
    const found = findDirectives(`Before ${source} after.\n`);
    assert.equal(found.length, 1, source);
    assert.equal(found[0].label, draft.label, source);
    assert.deepEqual(found[0].attrs, {
      ...(draft.name ? { name: draft.name } : {}),
      ...(draft.format ? { format: draft.format } : {}),
    });
    // The editor (remark) reads the same label and writes the text back byte for byte.
    const host = document.getElementById("root");
    host.innerHTML = "";
    const text = `Before ${source} after.\n`;
    const handle = await editor.createAtlasEditor({
      root: host,
      defaultValue: text,
    });
    const atom = editor.model.formulaAtoms(handle.view().state.doc)[0];
    assert.equal(atom.node.attrs.label, draft.label);
    assert.equal(handle.markdown(), text);
  });
}

test("a label with a line break cannot be written", () => {
  assert.equal(editor.model.labelHasLineBreak("1 +\n2"), true);
  assert.equal(editor.model.labelHasLineBreak("1 + 2"), false);
});

test("a formula with a line break never reaches the document as a line break", async () => {
  const { host, changes, unmount } = await mount(
    'Net :value[1000]{name="Net"} so :calc[{Net} * 2]{format=number}.\n',
  );
  await click(atoms(host)[1]);
  const field = card().querySelector("textarea");
  await React.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set;
    setter.call(field, "{Net} *\n3");
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(40);
  await press(field, "Enter");
  await wait(600);
  // The field turns a typed break into a space; either way the directive stays on one line.
  const written = changes.at(-1) ?? "";
  assert.match(written, /:calc\[[^\]\n]*\]\{format=number\}/);
  await unmount();
});

/** Opens a Radix select by its trigger and picks the option named `label`. */
async function choose(trigger, label) {
  window.Element.prototype.hasPointerCapture ??= () => false;
  window.Element.prototype.releasePointerCapture ??= () => {};
  window.Element.prototype.scrollIntoView ??= () => {};
  await React.act(async () => {
    trigger.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await wait(30);
  const option = [...document.querySelectorAll('[role="option"]')].find(
    (o) => o.textContent === label,
  );
  assert.ok(option, `option ${label}`);
  await React.act(async () => {
    option.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await wait(40);
}

test("choosing currency CHF and 2 decimals writes {format=currency:CHF decimals=2}", async () => {
  const { host, changes, unmount } = await mount(
    'Net :value[1000]{name="Net"} so :calc[{Net} * 2]\n',
  );
  await click(atoms(host)[1]);
  await choose(card().querySelector('[aria-label="Format"]'), "Currency");
  await choose(card().querySelector('[aria-label="Decimals"]'), "2");
  await wait(600);
  const last = changes.at(-1) ?? "";
  assert.ok(
    last.includes(":calc[{Net} * 2]{format=currency:CHF decimals=2}"),
    last,
  );
  await unmount();
});
