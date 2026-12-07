/**
 * DG-562: arranging the parts on the chart, in the mounted hosted chart editor. Every action has
 * a key and a spoken name; a drag is one undo step and Escape ends it without an edit; the
 * inspector has no second entry to the same actions; the controls are there only while the chart
 * is edited at its full width.
 *
 * jsdom lays nothing out, so the pointer is proved here only for what needs no boxes (the edge of
 * a row); scripts/tests/helpers/chart-edit-walk.mjs drags in a browser.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-editor-arrange.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { partRows } from "../../src/spec/chart-schema.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);
const { ChartEditor } = await load("src/chart/chart-editor.tsx");
const { ChartSheet } = await load("src/chart/chart-sheet.tsx");
const { chartEditorBarActions } = await load("src/chart/chart-editor-bar.ts");
const { popTopLayer } = await load("src/shell/layer-stack.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const CONTROLS =
  "[data-arrange-add], [data-arrange-move], [data-arrange-split], [data-arrange-height]";

/** Counts, so that a failure does not print a whole page. */
const none = (selector) =>
  assert.equal(document.querySelectorAll(selector).length, 0, selector);

/** The editor on `source`, mounted; `run` gets what a person can do with it. */
async function edited(source, run) {
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  const texts = [source];
  const find = (selector) => {
    const node = document.querySelector(selector);
    assert.ok(node, `${selector} is drawn`);
    return node;
  };
  const parts = () => loadChart(texts.at(-1)).chart.parts;
  const page = {
    host,
    texts,
    find,
    parts,
    laid: () =>
      partRows(parts())
        .map((row) => row.map((part) => `${part.id}:${part.width}`).join(" "))
        .join(" / "),
    focus: (selector) => act(async () => find(selector).focus()),
    click: (selector) => act(async () => find(selector).click()),
    key: (key) =>
      act(async () =>
        document.activeElement.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        ),
      ),
    pointer: (selector, type, x, y) =>
      act(async () =>
        find(selector).dispatchEvent(
          new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX: x,
            clientY: y,
          }),
        ),
      ),
    undo: () => act(async () => chartEditorBarActions.undo()),
    said: () => find("[data-arrange-said]").textContent,
    selection: () =>
      find('[data-part="chart-inspector"]').getAttribute("data-selection"),
  };
  const wrap = (child) =>
    h(ThemeProvider, null, h(TooltipProvider, null, child));
  try {
    await act(async () =>
      mounted.render(
        wrap(
          h(ChartEditor, {
            host: "m/chart",
            source,
            onChange: (text) => texts.push(text),
          }),
        ),
      ),
    );
    await run(page);
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
}

test("a part moves by keyboard: arrows choose the place, Enter drops it, Escape leaves it", () =>
  edited(CHART_STARTERS["figures-and-note"], async (page) => {
    const handle = '[data-arrange-move="note"]';
    assert.match(
      page.find(handle).getAttribute("aria-label"),
      /^Move Short text/,
    );
    await page.focus(handle);
    await page.key("ArrowLeft");
    page.find('[data-arrange-line="beside-1-0"]');
    assert.match(page.said(), /^in row 2, before Chart\. Enter moves it there/);
    assert.equal(page.texts.length, 1, "nothing is written before the drop");

    // Leaving the handle leaves the part. With something selected, the running move is the
    // layer above the selection: the shell offers Escape to its layers first.
    await page.focus('[data-part-id="figure-below"] [data-thing="part"]');
    none("[data-arrange-line]");
    await page.click('[data-part-id="figure-below"] [data-thing="part"]');
    assert.equal(page.selection(), "part");
    await page.focus(handle);
    await page.key("ArrowLeft");
    await act(async () =>
      popTopLayer({
        key: "Escape",
        defaultPrevented: false,
        preventDefault() {},
      }),
    );
    none("[data-arrange-line]");
    assert.equal(page.selection(), "part", "the selection stays");
    await page.key("ArrowLeft");
    await page.key("Escape");
    none("[data-arrange-line]");
    assert.equal(page.selection(), "part", "the key went no further");
    assert.equal(page.texts.length, 1);

    await page.key("ArrowLeft");
    await page.key("Enter");
    assert.equal(page.laid().split(" / ")[1], "note:third chart:two-thirds");
    assert.equal(page.texts.length, 2);
    assert.equal(
      document.activeElement.getAttribute("data-arrange-move"),
      "note",
      "the focus stays on the part that moved",
    );
    await page.undo();
    assert.equal(page.texts.at(-1), page.texts[0], "one undo step");
  }));

test("the divider and the edge of a row are separators with a value; their keys step it", () =>
  edited(CHART_STARTERS["two-charts"], async (page) => {
    const divider = '[data-arrange-split="chart"]';
    const edge = "[data-arrange-height]";
    for (const [selector, orientation] of [
      [divider, "vertical"],
      [edge, "horizontal"],
    ]) {
      const node = page.find(selector);
      assert.equal(node.getAttribute("role"), "separator");
      assert.equal(node.getAttribute("aria-orientation"), orientation);
      assert.equal(node.tabIndex, 0);
      assert.ok(node.getAttribute("aria-label"));
    }
    assert.equal(
      page.find(divider).getAttribute("aria-valuetext"),
      "Half and half",
    );
    await page.focus(divider);
    await page.key("ArrowRight");
    await page.key("ArrowRight");
    const second = () => page.laid().split(" / ")[1];
    assert.equal(second(), "chart:three-quarters chart-south:quarter");
    await page.key("ArrowRight");
    assert.equal(second(), "chart:three-quarters chart-south:quarter");
    assert.equal(
      page.find(divider).getAttribute("aria-valuetext"),
      "Three quarters and quarter",
    );

    await page.focus(edge);
    await page.key("ArrowDown");
    const heights = () =>
      page
        .parts()
        .filter((part) => part.kind === "chart")
        .map((part) => part.height);
    assert.deepEqual(heights(), ["tall", "tall"]);
    assert.equal(page.find(edge).getAttribute("aria-valuetext"), "Tall");
    await page.key("Home");
    assert.deepEqual(heights(), ["short", "short"]);
    await page.undo();
    assert.deepEqual(heights(), [undefined, undefined], "one visit, one step");
    await page.undo();
    assert.equal(page.texts.at(-1), page.texts[0]);
  }));

test("dragging the edge of a row draws a draft and writes once on release; Escape writes nothing", () =>
  edited(CHART_STARTERS["chart-only"], async (page) => {
    const edge = "[data-arrange-height]";
    await page.pointer(edge, "pointerdown", 0, 100);
    await page.pointer(edge, "pointermove", 0, 120);
    await page.pointer(edge, "pointermove", 0, 150);
    assert.equal(page.find(edge).getAttribute("aria-valuetext"), "Tall");
    assert.equal(page.texts.length, 1, "a draft only");
    await page.key("Escape");
    assert.equal(page.find(edge).getAttribute("aria-valuetext"), "Medium");
    await page.pointer(edge, "pointerup", 0, 150);
    assert.equal(page.texts.length, 1);

    await page.pointer(edge, "pointerdown", 0, 100);
    await page.pointer(edge, "pointermove", 0, 60);
    await page.pointer(edge, "pointermove", 0, 50);
    await page.pointer(edge, "pointerup", 0, 50);
    assert.equal(page.texts.length, 2);
    assert.equal(page.parts()[0].height, "short");
    await page.undo();
    assert.equal(page.texts.at(-1), page.texts[0]);
  }));

test("a plus adds a part where it stands, selects it and gives its handle the focus; Delete removes it", () =>
  edited(CHART_STARTERS["chart-only"], async (page) => {
    const plus = '[data-arrange-add="beside-0-1"]';
    assert.equal(
      page.find(plus).getAttribute("aria-label"),
      "Add a part at the end of row 1",
    );
    await page.focus(plus);
    await page.key("Enter");
    await page.click('[data-arrange-kind="figure"]');
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    assert.equal(page.laid(), "chart:three-quarters figure:quarter");
    assert.equal(page.selection(), "part");
    assert.equal(
      document.activeElement.getAttribute("data-arrange-move"),
      "figure",
    );
    await page.key("Delete");
    assert.equal(page.parts().length, 1);
    assert.equal(page.parts()[0].id, "chart");
  }));

test("the inspector has no second entry, and says why there is no plus at six parts", () =>
  edited(CHART_STARTERS["figures-and-note"], async (page) => {
    none("[data-arrange-add]");
    none('[data-add="part"]');
    assert.match(
      page.find("[data-parts-hint]").textContent,
      /at most six parts/,
    );
    await page.click('[data-part-id="note"] [data-thing="part"]');
    none("[data-move]");

    // A narrow preview has no controls on the chart, so the inspector has them.
    await page.click('[data-preview-width="phone"]');
    none(CONTROLS);
    page.find('[data-move="earlier"]');
    await act(async () =>
      popTopLayer({
        key: "Escape",
        defaultPrevented: false,
        preventDefault() {},
      }),
    );
    page.find('[data-add="part"]');
    none("[data-parts-hint]");
  }));

test("a reader's chart and a printed one have no controls", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  const { chart } = loadChart(CHART_STARTERS["two-charts"]);
  try {
    for (const paper of [false, true]) {
      await act(async () =>
        mounted.render(
          h(
            ThemeProvider,
            null,
            h(ChartSheet, { chart, width: "full", paper }),
          ),
        ),
      );
      assert.ok(host.querySelector('[data-part="chart-parts"]'));
      none(CONTROLS);
    }
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
});

test("a row is drawn at its height: short lower, tall higher than without one", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  const { chart } = loadChart(CHART_STARTERS["chart-only"]);
  await load("src/chart/chart-sheet-plot.tsx");
  /** The heights, in pixels, the drawing of the chart asks for. */
  const drawn = async (height) => {
    const parts = chart.parts.map((part) => ({ ...part, height }));
    await act(async () =>
      mounted.render(
        h(
          ThemeProvider,
          null,
          h(ChartSheet, { chart: { ...chart, parts }, width: "full" }),
        ),
      ),
    );
    // The drawing is loaded on its own.
    for (
      let tries = 0;
      tries < 100 && host.querySelector('[data-part="chart-plot-loading"]');
      tries += 1
    )
      await act(() => new Promise((done) => setTimeout(done, 50)));
    return [
      ...host.querySelectorAll('[data-part-id="chart"] [role="figure"]'),
    ].map((node) => Number.parseFloat(node.style.height));
  };
  try {
    const usual = await drawn(undefined);
    assert.ok(usual.length > 0);
    assert.deepEqual(await drawn("medium"), usual);
    const short = await drawn("short");
    const tall = await drawn("tall");
    assert.ok(short.every((value, at) => value < usual[at]));
    assert.ok(tall.every((value, at) => value > usual[at]));
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
});
