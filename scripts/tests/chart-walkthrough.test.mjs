/**
 * DG-558: the walkthrough of a chart as a reader plays it (`src/chart/chart-walkthrough.tsx`), and
 * Play in the chart editor, mounted.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-walkthrough.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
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
const { ChartWalkthrough, walkthroughKey } = await load(
  "src/chart/chart-walkthrough.tsx",
);
const { ChartEditor } = await load("src/chart/chart-editor.tsx");
const { default: ChartFigureSheet } = await load(
  "src/managed/figures/chart-figure-sheet.tsx",
);
const { popTopLayer } = await load("src/shell/layer-stack.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const SOURCE = CHART_STARTERS["figures-above"];
const CHART = loadChart(SOURCE).chart;
const TITLES = CHART.steps.map((step) => step.title);

/** `node` has the focus. Compared here: the diff of two DOM nodes takes gigabytes. */
const focused = (node, why) =>
  assert.ok(
    document.activeElement === node,
    `${why}; the focus is on ${document.activeElement?.outerHTML.slice(0, 120)}`,
  );

/** Mounts `element`, hands `check` the ways to act on it, and takes it down. */
async function mounted(element, check) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const render = (next) =>
    act(async () =>
      view.render(h(ThemeProvider, null, h(TooltipProvider, null, next))),
    );
  const find = (selector) => {
    const node = host.querySelector(selector);
    assert.ok(node, `${selector} is drawn`);
    return node;
  };
  const press = async (key, init = {}) => {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => document.activeElement.dispatchEvent(event));
    return event;
  };
  try {
    await render(element);
    await check({
      host,
      find,
      press,
      render,
      click: (selector) => act(async () => find(selector).click()),
      caption: () =>
        host.querySelector('[data-part="chart-walkthrough-caption"]')
          ?.textContent ?? null,
    });
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
}

test("a reader starts, steps, jumps and ends; the focus is never lost", async () => {
  await mounted(
    h(ChartWalkthrough, { chart: CHART }),
    async ({ host, find, click, caption }) => {
      assert.equal(caption(), null, "the whole chart stands there first");
      await click('[data-walkthrough="start"]');
      assert.equal(caption(), `${TITLES[0]}Most lines rise.`);
      const next = find('[data-walkthrough="next"]');
      focused(next, "starting focuses Next");

      const previous = find('[data-walkthrough="previous"]');
      assert.equal(previous.getAttribute("aria-disabled"), "true");
      await click('[data-walkthrough="previous"]');
      assert.ok(caption().startsWith(TITLES[0]), "nothing is before step 1");

      await click('[data-walkthrough="next"]');
      assert.ok(caption().startsWith(TITLES[1]));
      await click('[data-walkthrough-step="step-lowest"]');
      assert.ok(caption().startsWith(TITLES[2]), "a number jumps to its step");
      assert.equal(
        find('[aria-current="step"]').getAttribute("aria-label"),
        `Step 3: ${TITLES[2]}`,
      );
      assert.equal(next.getAttribute("aria-disabled"), "true");
      assert.equal(next.disabled, false, "the last Next keeps the focus");
      await click('[data-walkthrough="next"]');
      assert.ok(caption().startsWith(TITLES[2]));

      await click('[data-walkthrough="end"]');
      assert.equal(caption(), null);
      assert.equal(
        host.querySelector('[data-part="chart-walkthrough"]').dataset.state,
        "idle",
      );
      focused(
        find('[data-walkthrough="start"]'),
        "ending gives the focus back",
      );
    },
  );
});

test("the keys of the bar move the steps and go no further", async () => {
  assert.equal(walkthroughKey("PageDown", 0, 3), 1);
  assert.equal(walkthroughKey("PageUp", 0, 3), 0);
  assert.equal(walkthroughKey("a", 0, 3), undefined);
  await mounted(
    h(ChartWalkthrough, { chart: CHART }),
    async ({ click, press, caption }) => {
      const heard = [];
      const listen = (event) => heard.push(event.key);
      window.addEventListener("keydown", listen);
      try {
        await click('[data-walkthrough="start"]');
        for (const [key, at] of [
          ["ArrowRight", 1],
          ["End", 2],
          ["ArrowRight", 2],
          ["ArrowLeft", 1],
          ["Home", 0],
        ]) {
          const event = await press(key);
          assert.ok(caption().startsWith(TITLES[at]), `${key}: step ${at + 1}`);
          assert.equal(event.defaultPrevented, true);
        }
        await press("ArrowRight", { metaKey: true });
        assert.ok(caption().startsWith(TITLES[0]), "a shortcut is not a step");
        await press("Escape");
        assert.equal(caption(), null);
        assert.deepEqual(heard, ["ArrowRight"], "only the shortcut passed");
      } finally {
        window.removeEventListener("keydown", listen);
      }
    },
  );
});

test("paper, a slide and a chart without steps have no walkthrough", async () => {
  const none = ({ host, find }) => {
    find('[data-part="chart-sheet"]');
    assert.equal(host.querySelector("[data-walkthrough]"), null);
  };
  await mounted(h(ChartWalkthrough, { chart: CHART, paper: true }), none);
  await mounted(h(ChartWalkthrough, { chart: { ...CHART, steps: [] } }), none);
  const figure = { text: SOURCE, paper: false, invalid: null };
  await mounted(h(ChartFigureSheet, figure), none);
  await mounted(
    h(ChartFigureSheet, { ...figure, walkthrough: true }),
    ({ find }) => find('[data-walkthrough="start"]'),
  );
});

test("a new revision without the step shown ends the walkthrough", async () => {
  await mounted(
    h(ChartWalkthrough, { chart: CHART }),
    async ({ click, render, find, caption }) => {
      await click('[data-walkthrough="start"]');
      await render(
        h(ChartWalkthrough, {
          chart: { ...CHART, steps: CHART.steps.slice(1) },
        }),
      );
      assert.equal(caption(), null);
      find('[data-walkthrough="start"]');
    },
  );
});

test("Play in the editor shows the reader's view and Escape returns to editing", async () => {
  const written = [];
  await mounted(
    h(ChartEditor, {
      host: "m/chart",
      source: SOURCE,
      onChange: (text) => written.push(text),
    }),
    async ({ host, find, click, caption }) => {
      const editing = () =>
        host.querySelector('[data-part="chart-inspector"]') !== null &&
        host.querySelector('[data-part="chart-step-line"]') !== null;
      assert.equal(editing(), true);
      await click('button[data-step="step-target"]');
      await click('[data-walkthrough="start"]');
      assert.ok(
        caption().startsWith(TITLES[1]),
        "it starts at the chosen step",
      );
      assert.equal(editing(), false);
      assert.equal(
        host.querySelector("[data-thing]"),
        null,
        "nothing on the chart is a button",
      );
      await click('[data-walkthrough="next"]');
      assert.ok(caption().startsWith(TITLES[2]));

      let taken = false;
      await act(async () => {
        taken = popTopLayer({
          key: "Escape",
          defaultPrevented: false,
          preventDefault() {},
        });
      });
      // The focus moves in the frame after the editor is drawn again.
      await act(() => new Promise((done) => setTimeout(done, 50)));
      assert.equal(taken, true, "the walkthrough takes Escape first");
      assert.equal(editing(), true);
      assert.equal(
        find('button[data-step="step-lowest"]').getAttribute("aria-pressed"),
        "true",
        "editing goes on at the step shown last",
      );
      focused(find('[data-walkthrough="start"]'), "the focus is on Play again");
      assert.deepEqual(written, [], "playing writes nothing");
    },
  );
});
