import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);

const run = (file) =>
  runnerImport(`${root}${file}`, {
    root,
    configFile: false,
    logLevel: "error",
  });
const host = (await run("src/editor/formula/formula-widget-host.ts")).module;
const entry = await run("scripts/tests/helpers/formula-editor-entry.ts");
const {
  FormulaPlainField,
  useFormulaState,
  createFakeFormulaService,
  act,
  createElement: h,
  createRoot,
} = entry.module;

const BANNED = new RegExp("monaco|components-editor|formula-editor-impl");

test("the widget host is the last child of <body>, stays last, and sits outside the app's subtree", () => {
  const app = document.createElement("div");
  app.id = "root";
  app.className = "main app-shell";
  document.body.append(app);
  const el = host.getFormulaWidgetHost();
  assert.equal(el.parentElement, document.body);
  assert.equal(document.body.lastElementChild, el);
  // a dialog portal appended later does not push the host out of last place
  document.body.append(document.createElement("div"));
  assert.equal(host.getFormulaWidgetHost(), el, "one host");
  assert.equal(document.body.lastElementChild, el);
  assert.equal(
    document.querySelectorAll("[data-formula-widget-host]").length,
    1,
  );
  // no app element contains it, and it carries Monaco's class and nothing of the app's
  assert.ok(!app.contains(el));
  assert.equal(el.closest("#root"), null);
  assert.equal(el.className, "monaco-editor");
  // a modal card sets pointer-events: none outside itself: the host stays clickable
  assert.equal(el.style.pointerEvents, "auto");
  assert.equal(host.insideWidgetHost(el), true);
  assert.equal(host.insideWidgetHost(app), false);
});

test("an open list is only recognised inside the host", () => {
  const el = host.getFormulaWidgetHost();
  assert.equal(host.formulaListOpen(), false);
  const stray = document.createElement("div");
  stray.className = "suggest-widget visible";
  document.getElementById("root").append(stray);
  assert.equal(
    host.formulaListOpen(),
    false,
    "a look-alike in the app is not a list",
  );
  const widget = document.createElement("div");
  widget.className = "suggest-widget";
  el.append(widget);
  assert.equal(host.formulaListOpen(), false, "a hidden list is not open");
  widget.classList.add("visible");
  assert.equal(host.formulaListOpen(), true);
  widget.remove();
  const hints = document.createElement("div");
  hints.className = "parameter-hints-widget visible";
  el.append(hints);
  assert.equal(host.formulaListOpen(), true);
  hints.remove();
  assert.equal(host.formulaListOpen(), false);
});

test("focus landing in a closing list, such as the type menu that chose Formula, does not close a formula menu", () => {
  const closing = document.createElement("div");
  closing.setAttribute("role", "listbox");
  closing.dataset.state = "closed";
  const option = document.createElement("div");
  closing.append(option);
  document.body.append(closing);
  assert.equal(host.keepsFormulaMenuOpen(option), true, "a closing list");
  closing.dataset.state = "open";
  assert.equal(
    host.keepsFormulaMenuOpen(option),
    false,
    "an open list elsewhere is a real move away",
  );
  closing.remove();
  const cell = document.createElement("input");
  document.getElementById("root").append(cell);
  assert.equal(host.keepsFormulaMenuOpen(cell), false, "a cell of the table");
  cell.remove();
  const inList = document.createElement("div");
  host.getFormulaWidgetHost().append(inList);
  assert.equal(
    host.keepsFormulaMenuOpen(inList),
    true,
    "the editor's own list",
  );
  inList.remove();
  assert.equal(host.keepsFormulaMenuOpen(null), false);
});

const cssFiles = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory()
      ? cssFiles(p)
      : p.endsWith(".css")
        ? [p]
        : [];
  });

test("no app stylesheet styles a bare class that Monaco's widgets use inside", () => {
  // The prototype's app `.main` reached the completion list's rows. These are Monaco's inner classes.
  const inner = [
    "main",
    "contents",
    "details-label",
    "signature-label",
    "label-name",
    "label-description",
    "monaco-list-row",
    "suggest-icon",
  ];
  const hits = [];
  for (const file of cssFiles(`${root}src`)) {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}@]+)\{/g))
      for (const c of inner)
        if (new RegExp(`\\.${c}(?![\\w-])`).test(m[1]))
          hits.push(`${file}: ${m[1].trim()}`);
  }
  assert.deepEqual(hits, []);
});

test("the entry module loads no Monaco: neither at import nor in its static graph", async () => {
  const src = readFileSync(
    `${root}src/editor/formula/formula-editor.tsx`,
    "utf8",
  );
  const statics = [
    ...src.matchAll(/^import[^;]*?from\s+["']([^"']+)["']/gms),
  ].map((m) => m[1]);
  assert.ok(statics.length > 0);
  for (const s of statics) assert.ok(!BANNED.test(s), `static import of ${s}`);
  assert.match(
    src,
    /import\(\s*"\.\/formula-editor-impl"\s*\)/,
    "the editor code is a dynamic import",
  );
  const { module, dependencies } = await run(
    "src/editor/formula/formula-editor.tsx",
  );
  assert.equal(typeof module.FormulaEditor, "function");
  assert.deepEqual(
    [...dependencies].filter((d) => BANNED.test(d)),
    [],
  );
  // the phone field is reachable without the editor, too
  const plain = readFileSync(
    `${root}src/editor/formula/formula-plain-field.tsx`,
    "utf8",
  );
  assert.ok(!BANNED.test(plain.replace(/\/\*[\s\S]*?\*\//g, "")));
});

const NAMES = [
  { key: "c1", label: "Status", type: "text", sample: "Open" },
  { key: "c2", label: "Days", type: "number", sample: "12" },
];

test("the phone field shows labels, answers in words with a fix, and saves keys on Enter", async () => {
  const saved = [];
  const mountEl = document.createElement("div");
  document.body.append(mountEl);
  const view = createRoot(mountEl);
  const props = {
    value: "{c2} * 2",
    onSave: (s) => saved.push(s),
    context: { kind: "table", names: NAMES },
    service: createFakeFormulaService(),
    evaluateSample: (stored) => ({ value: 24, display: `got ${stored}` }),
    sampleLabel: "Row 1",
  };
  const enter = () =>
    new dom.window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
  try {
    await act(async () => view.render(h(FormulaPlainField, props)));
    const area = mountEl.querySelector("textarea");
    assert.equal(area.value, "{Days} * 2", "labels shown");
    const line = mountEl.querySelector("[data-slot=formula-result]");
    assert.match(
      line.textContent,
      /Row 1: got \{c2\} \* 2/,
      "result for the sample, from stored keys",
    );
    assert.equal(line.getAttribute("aria-live"), "polite");
    const labels = [
      ...mountEl.querySelectorAll("[data-slot=formula-suggestions] button"),
    ].map((b) => b.textContent);
    assert.ok(
      labels.includes("{Status}") && labels.includes("SUM"),
      "the same list as Monaco's",
    );
    const setValue = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value",
    ).set;
    await act(async () => {
      setValue.call(area, "IF({Statu} = 1, 2)");
      area.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    assert.doesNotMatch(
      mountEl.textContent,
      /Nothing here is called/,
      "held back at first",
    );
    await act(async () => new Promise((r) => setTimeout(r, 560)));
    assert.match(
      mountEl.textContent,
      /Nothing here is called \{Statu\}\. Did you mean \{Status\}\?/,
    );
    assert.equal(area.getAttribute("aria-invalid"), "true");
    await act(async () => area.dispatchEvent(enter()));
    assert.deepEqual(saved, [], "a problem blocks saving");
    await act(async () =>
      mountEl.querySelector("[data-slot=formula-fix]").click(),
    );
    assert.equal(area.value, "IF({Status} = 1, 2)");
    await act(async () => area.dispatchEvent(enter()));
    assert.deepEqual(saved, ["IF({c1} = 1, 2)"], "keys stored");
  } finally {
    await act(async () => view.unmount());
    mountEl.remove();
  }
});

test("Enter straight after typing saves the field's text, not the text last drawn", async () => {
  const saved = [];
  let state = null;
  function Probe(props) {
    state = useFormulaState(props);
    return null;
  }
  const mountEl = document.createElement("div");
  document.body.append(mountEl);
  const view = createRoot(mountEl);
  const props = {
    value: "{c2} * 2",
    onSave: (s) => saved.push(s),
    context: { kind: "table", names: NAMES },
    service: createFakeFormulaService(),
    evaluateSample: () => ({ value: 24, display: "24" }),
  };
  try {
    await act(async () => view.render(h(Probe, props)));
    assert.equal(state.text, "{Days} * 2");
    // The field holds new text that has not been drawn yet; Enter passes it along.
    const drawn = state;
    let ok;
    await act(async () => {
      ok = drawn.save("{Days} * 3");
    });
    assert.equal(ok, true);
    assert.deepEqual(saved, ["{c2} * 3"], "the typed text is saved");
    assert.equal(state.text, "{Days} * 3", "and the field's state catches up");
    // A problem in the not-yet-drawn text still blocks saving.
    await act(async () => {
      ok = state.save("{Statu} * 3");
    });
    assert.equal(ok, false);
    assert.deepEqual(saved, ["{c2} * 3"], "nothing more saved");
  } finally {
    await act(async () => view.unmount());
    mountEl.remove();
  }
});
