/**
 * DG-562: the selection of the hosted chart editor, mounted. A frame text switches only in its
 * settings entry; selecting it on the chart, or its name in the "Hidden:" line, opens that entry.
 * Escape clears the selection before the shell may end editing.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-editor-selection.test.mjs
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
const { ChartEditor } = await load("src/chart/chart-editor.tsx");
// The shell offers every Escape to its layers first, and only then ends editing (keymap.ts).
const { popTopLayer } = await load("src/shell/layer-stack.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

test("a frame text switches in its entry, the Hidden line opens it, and Escape clears the selection", async () => {
  const source = CHART_STARTERS["chart-only"];
  let saved = source;
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  const find = (selector) => {
    const node = host.querySelector(selector);
    assert.ok(node, `${selector} is drawn`);
    return node;
  };
  const click = (selector) => act(async () => find(selector).click());
  const selection = () =>
    find('[data-part="chart-inspector"]').getAttribute("data-selection");
  const entrySwitch = '[data-part="chart-inspector"] [role="switch"]';
  try {
    await act(async () =>
      mounted.render(
        h(
          ThemeProvider,
          null,
          h(
            TooltipProvider,
            null,
            h(ChartEditor, {
              host: "m/chart",
              source,
              onChange: (text) => {
                saved = text;
              },
            }),
          ),
        ),
      ),
    );
    assert.equal(selection(), "chart");
    await click('[data-thing="source"]');
    assert.equal(selection(), "source");
    await click(entrySwitch);
    assert.equal(host.querySelector('[data-part="chart-source"]'), null);
    assert.equal(selection(), "source", "a hidden text stays selected");

    const escape = () => ({
      key: "Escape",
      defaultPrevented: false,
      preventDefault() {},
    });
    let taken = false;
    await act(async () => {
      taken = popTopLayer(escape());
    });
    assert.equal(taken, true, "the selection takes Escape before the shell");
    assert.equal(selection(), "chart");
    assert.equal(
      popTopLayer(escape()),
      false,
      "nothing selected: no layer left",
    );

    await click('[data-hidden-text="source"]');
    assert.equal(selection(), "source");
    assert.equal(
      host.querySelector('[data-part="chart-source"]'),
      null,
      "the Hidden line selects; it does not switch the text on",
    );
    await click(entrySwitch);
    find('[data-part="chart-source"]');
    assert.equal(loadChart(saved).diagnostics.length, 0);
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
});
