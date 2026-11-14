/**
 * DG-196: Apply writes the block the chart editor wrote before its move onto the block-editor
 * shell, for the same settings. Each fixture opens the editor on a chart block, makes the same
 * changes through the editor's own controls (opening the tab and the section a control now
 * lives in, when there is one), applies, and compares the saved attributes and body with what
 * the old editor wrote (`GOLDEN`, captured from the editor as it stood at fd4d0ef7).
 *
 * Capture again with `CHART_EDITOR_CAPTURE=<file>` (the JSON is written there); never update `GOLDEN` to make a change pass.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const window = installEditorDom();
// React and Radix ask for these besides what the editor needs.
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = NoResize;
globalThis.ResizeObserver = NoResize;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const root = fileURLToPath(new URL("../../", import.meta.url));
/**
 * The saved block is what this test compares, not the drawing: the brand-ui renderer (loaded
 * lazily, and whose chart packages Node cannot load as they are published) is left out.
 */
const NO_RENDERER = {
  name: "no-chart-renderer",
  enforce: "pre",
  resolveId: (id) =>
    /chart-spec-view(\.tsx)?$/.test(id) ? "\0no-renderer" : null,
  load: (id) =>
    id === "\0no-renderer"
      ? "export default function ChartSpecView() { return null; }"
      : null,
};
let server;
let dialog;
let React;
let act;
let createRoot;

before(async () => {
  server = await ssrTestServer(root, { plugins: [NO_RENDERER] });
  dialog = await server.ssrLoadModule(
    "/src/document-editor/views/chart-editor-dialog.tsx",
  );
  React = await import("react");
  ({ act } = React);
  ({ createRoot } = await import("react-dom/client"));
});

after(async () => {
  await server?.close();
  window.close();
});

/** The starter chart (what Insert › Chart writes). */
const START = {
  attributes: { type: "bar", title: "Revenue by region" },
  body: "Region,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85",
};
/** A chart of a person's own: their data, a head, a size. */
const OWN = {
  attributes: {
    type: "bar",
    title: "Costs",
    caption: "In k€",
    width: "60%",
    align: "center",
  },
  body: "dek: Per team\nsource: Finance\n---\nTeam,Cost\nA,10\nB,20",
};

/**
 * The fixtures: the block as written and the changes made in the editor (none: Apply at once).
 * A step names the section its control lives in (`text`, `series`, `axes`, `legend`,
 * `reference`, `notes`, `size`, `direction`, and a scale's `markers`, `bracket`, `stop`,
 * `ticks`); the runner opens it the way the editor in front of it offers.
 */
const FIXTURES = [
  { id: "starter-as-written", value: START, steps: [] },
  { id: "own-as-written", value: OWN, steps: [] },
  {
    id: "text-fields",
    value: START,
    steps: [
      ["fill", "text", "Title", 'The "big" year'],
      ["fill", "text", "Subtitle (one line under the title)", "Per region"],
      ["fill", "text", "Caption", "In k€ & rising"],
      ["fill", "text", "Source", "Finance"],
      ["fill", "text", "Method note (how the figures were made)", "Booked"],
      ["fill", "text", "Alt text for screen readers", "Bars, North first"],
    ],
  },
  {
    id: "text-cleared",
    value: OWN,
    steps: [
      ["fill", "text", "Subtitle (one line under the title)", ""],
      ["fill", "text", "Caption", ""],
      ["fill", "text", "Source", "Ops"],
    ],
  },
  {
    id: "direction-legend-axes",
    value: START,
    steps: [
      ["choice", "direction", "orientation", "horizontal"],
      ["choice", "direction", "stacking", "stacked"],
      ["switch", "legend", "Show legend"],
      ["choice", "legend", "legend-position", "bottom"],
      ["choice", "legend", "legend-layout", "list"],
      ["fill", "axes", "Category axis title", "Region"],
      ["fill", "axes", "Value axis title", "k€"],
      ["fill", "axes", "Value axis ticks", "5"],
    ],
  },
  {
    id: "series-style",
    value: START,
    steps: [
      ["choice", "series", "series", "2025"],
      ["fill", "series", "Label", "This year"],
      ["choice", "series", "labels", "inside"],
      ["switch", "series", "Pattern fills (print-safe)"],
    ],
  },
  {
    id: "reference-line",
    value: START,
    steps: [
      ["action", "reference", "add-reference"],
      ["fill", "reference", "Value", "100"],
      ["fill", "reference", "Label", "Target"],
      ["choice", "reference", "reference-style-0", "solid"],
    ],
  },
  {
    id: "size-narrow-right-tall",
    value: OWN,
    steps: [
      ["fill", "size", "Width (% of the text width)", "40"],
      ["choice", "size", "chart-align", "right"],
      ["fill", "size", "Height (pixels)", "360"],
    ],
  },
  {
    id: "size-full-clamped",
    value: OWN,
    steps: [
      ["fill", "size", "Width (% of the text width)", ""],
      ["fill", "size", "Height (pixels)", "5000"],
    ],
  },
  {
    id: "grid-edits",
    value: START,
    steps: [
      ["cell", "Row 1, 2024", "125"],
      ["cell", "Column 3", "FY25"],
      ["action", "data", "add-row"],
      ["cell", "Row 4, Region", "East"],
      ["cell", "Row 4, 2024", "70"],
      ["cell", "Row 4, FY25", "75"],
      ["action", "data", "add-column"],
      ["cell", "Row 1, Series 3", "1"],
    ],
  },
  {
    id: "rename-styled-series",
    value: START,
    steps: [
      ["choice", "series", "series", "2025"],
      ["fill", "series", "Label", "Next"],
      ["cell", "Column 3", "FY25"],
    ],
  },
  {
    id: "csv-typed",
    value: START,
    steps: [["csv", "Team,Score\nA,1\nB,2\nC,3"]],
  },
  { id: "pick-line-sample", value: START, steps: [["chart", "line"]] },
  { id: "pick-pie-own-data", value: OWN, steps: [["chart", "pie"]] },
  {
    id: "recipe-highlighted",
    value: START,
    steps: [["recipe", "highlighted-columns"]],
  },
  {
    id: "recipe-events-note",
    value: START,
    steps: [
      ["recipe", "line-with-events"],
      ["fill", "notes", "Text", "Launch day"],
      ["choice", "notes", "anchor", "ne"],
      ["switch", "notes", "Arrow to the point"],
    ],
  },
  {
    id: "recipe-threshold",
    value: START,
    steps: [
      ["recipe", "area-threshold"],
      ["fill", "reference", "Label", "Target"],
    ],
  },
  {
    id: "recipe-scale",
    value: START,
    steps: [
      ["recipe", "overage-scale"],
      ["fill", "ticks", "Unit", " pct"],
      ["action", "ticks", "add-tick"],
      ["fill", "bracket", "Bracket text", "Notify"],
      ["fill", "stop", "Stop text", "Stops"],
      ["fill", "markers", "Callout (above the label)", "Alert"],
    ],
  },
  {
    id: "recipe-donut-then-bar",
    value: START,
    steps: [
      ["recipe", "donut-total"],
      ["chart", "bar"],
    ],
  },
  {
    id: "recipe-stacked-percent-multiples",
    value: START,
    steps: [
      ["recipe", "stacked-mix"],
      ["choice", "direction", "stacking", "percent"],
      ["choice", "direction", "layout", "multiples"],
    ],
  },
  {
    id: "recipe-kpi-titled",
    value: START,
    steps: [
      ["recipe", "kpi-cards"],
      ["fill", "text", "Title", "Key figures"],
    ],
  },
];

/** What the old editor (fd4d0ef7) wrote for each fixture. */
const GOLDEN = {
  "starter-as-written": {
    attributes: { type: "bar", title: "Revenue by region" },
    body: "Region,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85",
  },
  "own-as-written": {
    attributes: {
      type: "bar",
      title: "Costs",
      caption: "In k€",
      width: "60%",
      align: "center",
    },
    body: "dek: Per team\nsource: Finance\n---\nTeam,Cost\nA,10\nB,20",
  },
  "text-fields": {
    attributes: {
      type: "bar",
      title: 'The "big" year',
      caption: "In k€ & rising",
    },
    body: "dek: Per region\nsource: Finance\nmethod: Booked\ndescription: Bars, North first\n---\nRegion,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85",
  },
  "text-cleared": {
    attributes: { type: "bar", title: "Costs", width: "60%", align: "center" },
    body: "source: Ops\n---\nTeam,Cost\nA,10\nB,20",
  },
  "direction-legend-axes": {
    attributes: { type: "bar", title: "Revenue by region" },
    body: "direction:\n  orientation: horizontal\n  stacking: stacked\nlegend:\n  show: false\n  position: bottom\n  layout: list\naxes:\n  x:\n    title: Region\n  y:\n    title: k€\n    ticks: 5\n---\nRegion,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85",
  },
  "series-style": {
    attributes: { type: "bar", title: "Revenue by region" },
    body: 'series:\n  - key: "2025"\n    label: This year\n    labels: inside\npatterns: true\n---\nRegion,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85',
  },
  "reference-line": {
    attributes: { type: "bar", title: "Revenue by region" },
    body: "reference:\n  - value: 100\n    style: solid\n    label: Target\n---\nRegion,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85",
  },
  "size-narrow-right-tall": {
    attributes: {
      type: "bar",
      title: "Costs",
      caption: "In k€",
      width: "40%",
      align: "right",
      height: "360",
    },
    body: "dek: Per team\nsource: Finance\n---\nTeam,Cost\nA,10\nB,20",
  },
  "size-full-clamped": {
    attributes: {
      type: "bar",
      title: "Costs",
      caption: "In k€",
      height: "2000",
    },
    body: "dek: Per team\nsource: Finance\n---\nTeam,Cost\nA,10\nB,20",
  },
  "grid-edits": {
    attributes: { type: "bar", title: "Revenue by region" },
    body: "Region,2024,FY25,Series 3\nNorth,125,140,1\nSouth,90,110,\nWest,60,85,\nEast,70,75,",
  },
  "rename-styled-series": {
    attributes: { type: "bar", title: "Revenue by region" },
    body: "series:\n  - key: FY25\n    label: Next\n---\nRegion,2024,FY25\nNorth,120,140\nSouth,90,110\nWest,60,85",
  },
  "csv-typed": {
    attributes: { type: "bar", title: "Revenue by region" },
    body: "Team,Score\nA,1\nB,2\nC,3",
  },
  "pick-line-sample": {
    attributes: { type: "line", title: "Revenue by region" },
    body: "Month,Value\nJan,12\nFeb,15\nMar,14\nApr,19\nMay,23\nJun,22",
  },
  "pick-pie-own-data": {
    attributes: {
      type: "pie",
      title: "Costs",
      caption: "In k€",
      width: "60%",
      align: "center",
    },
    body: "dek: Per team\nsource: Finance\n---\nTeam,Cost\nA,10\nB,20",
  },
  "recipe-highlighted": {
    attributes: { type: "bar", title: "Quarterly revenue" },
    body: "recipe: highlighted-columns\nseries:\n  - key: Revenue\n    labels: outside\nlegend:\n  show: false\nhero: Q4\n---\nQuarter,Revenue\nQ1,42\nQ2,48\nQ3,51\nQ4,67",
  },
  "recipe-events-note": {
    attributes: { type: "line", title: "Monthly active users" },
    body: "recipe: line-with-events\nlegend:\n  show: false\nnotes:\n  - at:\n      category: Jul\n    text: Launch day\n    arrow: false\n    anchor: ne\n---\nMonth,Users\nJan,12\nFeb,13\nMar,13\nApr,14\nMay,15\nJun,15\nJul,21\nAug,24\nSep,26",
  },
  "recipe-threshold": {
    attributes: { type: "area", title: "Response time" },
    body: "recipe: area-threshold\nlegend:\n  show: false\nreference:\n  - value: 200\n    label: Target\n    style: dashed\n---\nWeek,ms\nW1,140\nW2,160\nW3,210\nW4,190\nW5,170\nW6,230\nW7,180",
  },
  "recipe-scale": {
    attributes: { type: "scale", title: "The overage scale" },
    body: 'recipe: overage-scale\nmethod: "Starter has no overage: it stops at 100%. Axis broken between 100% and 10x."\nmarkers:\n  - at: 80\n    callout: Alert\n  - at: 90\n  - at: 100\nbracket:\n  from: 80\n  to: 100\n  label: Notify\nstop:\n  at: 1000\n  label: Stops\nbreak:\n  after: 100\nticks:\n  - at: 0\n    label: "0"\n  - at: 100\n    label: 100%\n  - at: 1000\n    label: 10x purchased\n  - at: 0\nunit: " pct"\n---\nSegment,From,To,Tone\nPurchased capacity,0,100,positive\n"Overage: usage continues, billed monthly in arrears",100,1000,warning',
  },
  "recipe-donut-then-bar": {
    attributes: { type: "bar", title: "Spend by channel" },
    body: "Category,Value\nA,42\nB,48\nC,51\nD,67",
  },
  "recipe-stacked-percent-multiples": {
    attributes: { type: "bar", title: "Revenue mix" },
    body: "recipe: stacked-mix\ndirection:\n  stacking: percent\n  layout: multiples\n---\nYear,Cloud,Services,Licences\n2023,20,15,30\n2024,32,16,24\n2025,45,18,16",
  },
  "recipe-kpi-titled": {
    attributes: { type: "kpi", title: "Key figures" },
    body: "recipe: kpi-cards\n---\nFigure,Value\nCustomers,1240\nNet retention,118\nUptime,99.98",
  },
};

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function setValue(element, value) {
  const proto =
    element.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(element, value);
  element.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function click(element) {
  await act(async () => {
    element.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
    element.dispatchEvent(
      new window.MouseEvent("mouseup", { bubbles: true, button: 0 }),
    );
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

const SLOT = "atlas-chart-editor";
/** The old editor's inspector part that holds each section (none: always shown). */
const OLD_PART = {
  direction: null,
  data: null,
  markers: "scale",
  bracket: "scale",
  stop: "scale",
  ticks: "scale",
};
const tabbed = (win) =>
  Boolean(win.querySelector(`[data-slot="${SLOT}-tab-type"]`));
const tabTriggers = (win) => [
  ...win.querySelectorAll(`[data-slot^="${SLOT}-tab-"]`),
];

/** Opens the tab that shows `find()`, trying each in turn; the element, or null. */
async function onSomeTab(win, find) {
  if (find()) return find();
  for (const trigger of tabTriggers(win)) {
    await click(trigger);
    if (find()) return find();
  }
  return null;
}

/** Opens the section `name` and returns the element its fields live in. */
async function openSection(win, name) {
  if (tabbed(win)) {
    if (name === "data") {
      const grid = await onSomeTab(win, () =>
        win.querySelector(
          `[data-slot="${SLOT}-panel-data"][data-state="active"]`,
        ),
      );
      assert.ok(grid, "the Data tab");
      return grid;
    }
    const item = await onSomeTab(win, () =>
      win.querySelector(`[data-section="${name}"]`),
    );
    assert.ok(item, `section ${name}`);
    const trigger = item.querySelector("[data-section-trigger]");
    if (trigger && trigger.getAttribute("aria-expanded") !== "true")
      await click(trigger);
    return item;
  }
  const part = name in OLD_PART ? OLD_PART[name] : name;
  if (part === null) return win;
  const inspector = () => win.querySelector('aside[aria-label="Inspector"]');
  // The part already open keeps what was picked in it (the series shown).
  if (inspector().getAttribute("data-inspector") === part) return inspector();
  const back = [...inspector().querySelectorAll("button")].find(
    (b) => b.textContent.trim() === "Chart",
  );
  if (back) await click(back);
  const button = win.querySelector(`[data-part-button="${part}"]`);
  assert.ok(button, `part ${part}`);
  await click(button);
  return inspector();
}

/** The control a visible label names, inside `scope`. */
function labelled(scope, text, index = 0) {
  const labels = [...scope.querySelectorAll("label")].filter(
    (label) => label.textContent.trim() === text,
  );
  const label = labels[index];
  assert.ok(label, `label ${text}`);
  const control = label.htmlFor
    ? scope.ownerDocument.getElementById(label.htmlFor)
    : label.querySelector("input, textarea, button");
  assert.ok(control, `control for ${text}`);
  return control;
}

/** The data grid, shown as a table (the Data tab in its table mode). */
async function grid(win) {
  const scope = await openSection(win, "data");
  if (!scope.querySelector("[data-grid]")) {
    const table = scope.querySelector(
      '[data-choices="data-mode"] [data-value="table"]',
    );
    if (table) await click(table);
  }
  assert.ok(win.querySelector("[data-grid]"), "the data grid");
  return win.querySelector("[data-grid]");
}

async function run(win, [action, ...args]) {
  if (action === "fill") {
    const [section, label, value, index] = args;
    const scope = await openSection(win, section);
    await act(async () => setValue(labelled(scope, label, index), value));
  } else if (action === "switch") {
    const [section, label] = args;
    const scope = await openSection(win, section);
    await click(labelled(scope, label));
  } else if (action === "choice") {
    const [section, name, value] = args;
    const scope = await openSection(win, section);
    const item = scope.querySelector(
      `[data-choices="${name}"] [data-value="${value}"]`,
    );
    assert.ok(item, `${name}: ${value}`);
    await click(item);
  } else if (action === "action") {
    const [section, name] = args;
    const scope =
      section === "data"
        ? (await grid(win)).parentElement
        : await openSection(win, section);
    const button = scope.querySelector(`[data-action="${name}"]`);
    assert.ok(button, `action ${name}`);
    await click(button);
  } else if (action === "cell") {
    const table = await grid(win);
    const cell = table.querySelector(`[aria-label="${args[0]}"]`);
    assert.ok(cell, `cell ${args[0]}`);
    await act(async () => setValue(cell, args[1]));
  } else if (action === "csv") {
    const find = () => win.querySelector('textarea[aria-label="Data (CSV)"]');
    if (!find()) {
      const drawer = win.querySelector('[data-drawer="source"]');
      if (drawer) await click(drawer);
      else {
        const scope = await openSection(win, "data");
        const mode = scope.querySelector(
          '[data-choices="data-mode"] [data-value="csv"]',
        );
        if (mode) await click(mode);
      }
    }
    const field = find();
    assert.ok(field, "the CSV text");
    await act(async () => setValue(field, args[0]));
    await act(async () => {
      field.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
    });
  } else if (action === "chart") {
    const find = () => win.querySelector(`[data-chart="${args[0]}"]`);
    let item = await onSomeTab(win, find);
    if (!item)
      for (const category of win.querySelectorAll("[data-category]")) {
        await click(category);
        item = find();
        if (item) break;
      }
    assert.ok(item, `chart ${args[0]}`);
    await click(item);
  } else if (action === "recipe") {
    const item = await onSomeTab(win, () =>
      win.querySelector(`[data-recipe="${args[0]}"]`),
    );
    assert.ok(item, `recipe ${args[0]}`);
    await click(item);
  } else {
    throw new Error(`unknown step ${action}`);
  }
}

/** The editor's button that saves and closes ("Save chart"). */
const saveButton = () =>
  document.querySelector(`[data-slot="${SLOT}-apply"]`) ??
  document.querySelector(`[data-slot="${SLOT}"] [data-action="apply"]`);

/** Opens the editor on the fixture's block, runs its steps, saves; what it handed back. */
async function applyThrough(fixture) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  let applied = null;
  await act(async () => {
    reactRoot.render(
      React.createElement(dialog.ChartEditorDialog, {
        open: true,
        mode: "edit",
        value: fixture.value,
        onApply: (value) => {
          applied = value;
        },
        onClose: () => {},
      }),
    );
  });
  await settle();
  const win = document.querySelector(`[data-slot="${SLOT}"]`);
  assert.ok(win, `${fixture.id}: the editor`);
  for (const step of fixture.steps) await run(win, step);
  const save = saveButton();
  assert.ok(save, `${fixture.id}: Save chart`);
  await click(save);
  await act(async () => reactRoot.unmount());
  host.remove();
  assert.ok(applied, `${fixture.id}: applied`);
  return applied;
}

test("Save writes the block the old editor wrote, for every fixture", async () => {
  const captured = {};
  for (const fixture of FIXTURES)
    captured[fixture.id] = await applyThrough(fixture);
  if (process.env.CHART_EDITOR_CAPTURE) {
    writeFileSync(
      process.env.CHART_EDITOR_CAPTURE,
      JSON.stringify(captured, null, 2),
    );
    return;
  }
  for (const fixture of FIXTURES)
    assert.deepEqual(captured[fixture.id], GOLDEN[fixture.id], fixture.id);
});
