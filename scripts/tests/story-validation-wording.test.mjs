// DG-365 (RS-32 D8): the Slides view words a problem as a sentence with no code, no line and
// none of the compiler's words (problemSentence, validationSentence in
// src/story-editor/validation-model.ts), and every problem it shows offers an action: its fix
// (L-003 moves the text with moveRegion) or Show in Source at its line. Source keeps codes and
// lines. The Validation tab and the Slide tab's sections are mounted in a DOM; no browser.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
for (const name of ["Event", "CustomEvent", "KeyboardEvent", "FocusEvent"])
  globalThis[name] = window[name];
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

const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
      load: (id) => (id === "\0no-css" ? "export default {}" : null),
    },
  ],
});
after(() => server.close());
const model = await server.ssrLoadModule(
  `${root}src/story-editor/validation-model.ts`,
);
const { validationSentence } = model;
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const { default: contract } =
  await import("../../tests/fixtures/presentation-contract/corporate.mjs");
const { setLayout } = await server.ssrLoadModule(
  `${root}src/story/slide-source-edit.ts`,
);
const base = read("tests/fixtures/stories-rework/base.md");
/** s-security on a two-column layout: its text has no place (L-003). */
const orphaned = setLayout(base, "s-security", "title-2-content", contract);
assert.equal(orphaned.ok, true);
/** And s-value on a layout the design does not have (L-002), s-next hidden (L-413). */
const troubled = orphaned.text
  .replace("--- {#s-value layout=title-content}", "--- {#s-value layout=nope}")
  .replace("--- {#s-next layout=end}", "--- {#s-next layout=end hidden=true}");
const diagnostics = model.editorDiagnostics({ source: troubled, contract });

const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const { ValidationTab } = await server.ssrLoadModule(
  `${root}src/story-editor/validation-tab.tsx`,
);
const { SlideTabSections } = await server.ssrLoadModule(
  `${root}src/story-editor/slide-tab-sections.tsx`,
);

test("a leading code and a line reference go; the sentence starts with a capital and ends with a stop", () => {
  assert.equal(
    validationSentence("L-003: region left is not on this layout (line 12)"),
    "Region left is not on this layout.",
  );
  assert.equal(
    validationSentence("[L-201] title is too long at line 4"),
    "Title is too long.",
  );
  assert.equal(
    validationSentence("This slide has no title."),
    "This slide has no title.",
  );
  assert.equal(
    validationSentence("Uses the default design."),
    "Uses the default design.",
  );
});

test("a message that is only a code is kept as it is, rather than emptied", () => {
  assert.equal(validationSentence("L-003"), "L-003");
});

// --- Every code the Slides view can show has a sentence of its own ---

/** Every L-code the compiler, the story stage, the resolver and the measured lint report. */
const CODES = [
  ...new Set(
    [
      "server/managed/story-compile.mjs",
      "server/managed/story-diagnostics.mjs",
      "server/managed/story-envelope.mjs",
      "server/managed/story-resolution.mjs",
      "server/managed/story-html.mjs",
      "src/story-player/slide/slide-measure.ts",
    ].flatMap((path) => read(path).match(/["']L-\d{3}["']/g) ?? []),
  ),
]
  .map((quoted) => quoted.slice(1, -1))
  .sort();

test("every code the compiler, story stage, resolver and measurement report has a sentence without its code or a line", () => {
  assert.ok(CODES.length > 40, `${CODES.length} codes found`);
  for (const code of CODES)
    for (const severity of ["error", "warn"]) {
      const message = `${code}: Region left of layout x is required. (line 47)`;
      const sentence = model.problemSentence({
        code,
        severity,
        message,
        region: "left",
        line: 47,
      });
      assert.ok(model.hasProblemSentence(code), `${code} has its own sentence`);
      assert.doesNotMatch(sentence, /L-\d{3}/, code);
      assert.doesNotMatch(sentence, /\bline\b|\d/i, `${code}: ${sentence}`);
      assert.match(sentence, /^[A-Z].*[.]$/, `${code}: ${sentence}`);
    }
});

test("off brand, a refused colour does not send the author to the design's colours", () => {
  const story = (brand) =>
    [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      "title: Colours",
      "customer: Sample",
      ...brand,
      "---",
      "",
      "--- {#s-a layout=title-content}",
      "# Title",
      "",
      '<span style="color: red">word</span>',
      "",
    ].join("\n");
  const sentences = (brand) =>
    model
      .editorDiagnostics({ source: story(brand), contract })
      .filter((d) => d.code === "L-103")
      .map((d) => model.problemSentence(d));
  const off = sentences(["brand: off"]);
  assert.ok(off.length, "a colour name is refused off brand too");
  assert.deepEqual(
    [...new Set(off)],
    [
      "This colour is not accepted here. A slide takes a text or background colour written in a style, as a hex or RGB value; titles and the story’s details take none.",
    ],
  );
  assert.deepEqual(
    [...new Set(sentences([]))],
    ["A colour is written directly here; use one of the design's colours."],
  );
});

test("a sentence never repeats the compiler's message, and a rare code gets the generic one", () => {
  const raw = "Zork :::box{#b-9} at line 12 is unparseable";
  for (const code of [...CODES, "yaml-syntax", "template-schema"]) {
    const sentence = model.problemSentence({
      code,
      severity: "error",
      message: raw,
    });
    assert.ok(!sentence.includes("Zork"), `${code}: ${sentence}`);
    assert.ok(!sentence.includes(":::"), `${code}: ${sentence}`);
  }
  assert.equal(
    model.problemSentence({
      code: "yaml-syntax",
      severity: "warn",
      message: raw,
    }),
    model.GENERIC_PROBLEM.warn,
  );
});

// --- Every problem row has an action; L-003 offers moveRegion ---

test("an L-003 for text the layout has no place for offers moveRegion into the layout's main area", async () => {
  // The default text has no place on a two-column layout (no region named); left and right are
  // the layout's empty required regions, which have no move (Show in Source).
  const row = diagnostics.find(
    (d) =>
      d.code === "L-003" &&
      d.slideId === "s-security" &&
      d.region === undefined,
  );
  assert.ok(row, "the orphan is listed");
  assert.ok(row.fix, "it has a fix");
  assert.equal(row.fix.label, "Move the text into “left”");
  const fixed = row.fix.apply(troubled);
  const { applyEditorOperations } = await server.ssrLoadModule(
    `${root}src/story-editor/slide-actions.ts`,
  );
  const expected = applyEditorOperations(troubled, [
    { op: "moveRegion", slideId: "s-security", from: null, to: "left" },
  ]);
  assert.equal(expected.ok, true);
  assert.equal(fixed.text, expected.text);
  // The slide keeps the layout its author chose.
  assert.match(fixed.text, /--- \{#s-security layout=title-2-content\}/);
  assert.equal(
    model
      .editorDiagnostics({ source: fixed.text, contract })
      .filter(
        (d) =>
          d.code === "L-003" &&
          d.slideId === "s-security" &&
          (d.region === undefined || d.region === "left"),
      ).length,
    0,
    "the text has a place, and the left region is filled",
  );
});

test("L-413 offers to take the slide off the routes", () => {
  const row = diagnostics.find((d) => d.code === "L-413");
  assert.ok(row?.fix, "L-413 has a fix");
  const fixed = row.fix.apply(troubled);
  assert.doesNotMatch(fixed.text, /hidden=true/);
});

test("every problem the model lists has an action: its fix or Show in Source at its line", () => {
  const problems = diagnostics.filter((d) => d.severity !== "info");
  assert.ok(problems.some((d) => d.code === "L-002"));
  for (const d of problems) {
    const action = model.problemAction(d);
    assert.ok(action, `${d.code} has an action`);
    if (d.fix) assert.equal(action.kind, "fix");
    else
      assert.deepEqual(action, {
        kind: "source",
        label: "Show in Source",
        line: d.line ?? 1,
      });
  }
  const l002 = diagnostics.find((d) => d.code === "L-002");
  assert.equal(model.problemAction(l002).kind, "source");
});

function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(h(TooltipProvider, null, element)));
  return {
    host,
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}

const editing = {
  source: troubled,
  manifest: null,
  canvas: null,
  scale: 1,
  selection: null,
  editable: true,
  onSourceEdit() {},
  onSelectionChange() {},
};
const NO_CODE = /L-\d{3}|\bline \d|:::|#s-|layout=/i;

test("the Validation tab: every row is a sentence with no code or line, with its fix or Show in Source", () => {
  const shown = [];
  const { host, unmount } = mount(
    h(ValidationTab, {
      ...editing,
      slideId: "s-security",
      diagnostics,
      onShowInSource: (line) => shown.push(line),
    }),
  );
  try {
    const rows = [...host.querySelectorAll('[data-slot="validation-entry"]')];
    assert.equal(rows.length, diagnostics.length);
    for (const row of rows) {
      const fix = row.querySelector('[data-slot="validation-fix"]');
      const source = row.querySelector('[data-slot="validation-show-source"]');
      assert.ok(fix || source, `${row.dataset.code} has an action`);
      assert.doesNotMatch(row.textContent, NO_CODE, row.textContent);
    }
    const l002 = host.querySelector(
      '[data-slot="validation-entry"][data-code="L-002"]',
    );
    act(() =>
      l002.querySelector('[data-slot="validation-show-source"]').click(),
    );
    assert.deepEqual(shown, [Number(l002.dataset.line)]);
    const fixes = [
      ...host.querySelectorAll(
        '[data-slot="validation-entry"][data-code="L-003"][data-slide="s-security"] [data-slot="validation-fix"]',
      ),
    ].map((button) => button.textContent);
    assert.deepEqual(fixes, ["Move the text into “left”"]);
  } finally {
    unmount();
  }
});

test("the Slide tab's sections say a problem in a sentence, with its action", () => {
  const shown = [];
  const onSlot = [
    {
      code: "L-004",
      severity: "error",
      message: "Region title has 120 characters; the budget is 80.",
      slideId: "s-security",
      region: "title",
      line: 82,
    },
  ];
  const { host, unmount } = mount(
    h(SlideTabSections, {
      ...editing,
      slideId: "s-security",
      selection: { slideId: "s-security", kind: "slot", nodeId: "title" },
      diagnostics: onSlot,
      onShowInSource: (line) => shown.push(line),
    }),
  );
  try {
    const list = host.querySelector(
      '[data-slot="story-slide-tab-diagnostics"]',
    );
    assert.ok(list, "the problem is listed");
    assert.doesNotMatch(list.textContent, /120|80|budget|L-004/);
    assert.match(
      list.textContent,
      /The text in the “title” area is longer than the design allows\./,
    );
    const button = list.querySelector(
      '[data-slot="story-slide-tab-show-source"]',
    );
    assert.ok(button, "Show in Source is offered");
    act(() => button.click());
    assert.deepEqual(shown, [82]);
  } finally {
    unmount();
  }
});
