/**
 * DG-285: the toolbar's Insert gallery (`PaletteControl` with `search.gallery`) under jsdom.
 *
 * Owner decision 2026-11-01: a click on a visual tile (a band, a piece of artwork) selects it and
 * shows it at the foot; Insert block commits it once and Cancel clears it, inserting nothing. A
 * click on a row (a text block, Picture…) and Enter on the highlighted entry still insert at
 * once. The filters above the search box narrow the list to one kind.
 *
 * Width, placement and the real pictures are the hosted proof's (`suggestionMenuWalk`).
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
let modules;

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
  // The list scrolls its highlighted item into view by `CSS.escape`, which jsdom lacks.
  globalThis.CSS ??= {
    escape: (value) => String(value).replace(/["\\]/g, "\\$&"),
  };
  window.HTMLElement.prototype.scrollIntoView ??= () => {};
  React = await import("react");
  client = await import("react-dom/client");
  modules = (
    await runnerImport("virtual:insert-gallery-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:insert-gallery-test"
              ? "\0insert-gallery-test"
              : null,
          load: (id) =>
            id === "\0insert-gallery-test"
              ? `export { ToolControl } from "${root}src/document-editor/toolbar/tool-controls.tsx";\n` +
                `export { Toolbar, TooltipProvider } from "@elabs-ai/components-ui";`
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

/** A tile's preview: a plain box the test can find. */
function previewOf(id) {
  return function Preview({ className }) {
    return React.createElement("span", {
      className,
      "data-test-preview": id,
    });
  };
}

/** The Insert tool: two text rows, two tiles in two groups, the gallery's words and filters. */
function insertTool(runs) {
  const run = (id) => () => runs.push(id);
  return {
    id: "insert",
    label: "Insert",
    icon: () => null,
    kind: "menu",
    search: {
      placeholder: "Find a block to insert",
      empty: "Nothing matches.",
      categories: [
        { id: "text", label: "Text", groups: ["Text blocks"] },
        { id: "layout", label: "Layout", groups: ["Bands and layout"] },
        { id: "artwork", label: "Artwork", groups: ["Document artwork"] },
      ],
      gallery: {
        all: "All",
        categories: "Show",
        insert: "Insert block",
        cancel: "Cancel",
        selected: "Selected block",
      },
    },
    choices: [
      {
        id: "callout",
        label: "Callout",
        group: "Text blocks",
        run: run("callout"),
      },
      { id: "quote", label: "Quote", group: "Text blocks", run: run("quote") },
      {
        id: "band",
        label: "Dark band",
        subtext: "Sets a section apart on a full-width navy band.",
        group: "Bands and layout",
        preview: previewOf("band"),
        run: run("band"),
      },
      {
        id: "swoosh",
        label: "Swoosh",
        subtext: "A curve for a page corner.",
        group: "Document artwork",
        preview: previewOf("swoosh"),
        run: run("swoosh"),
      },
    ],
  };
}

async function mount() {
  document.body.replaceChildren();
  const host = document.createElement("div");
  document.body.append(host);
  const runs = [];
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(
        modules.TooltipProvider,
        null,
        React.createElement(
          modules.Toolbar,
          null,
          React.createElement(modules.ToolControl, {
            tool: insertTool(runs),
            context: {},
          }),
        ),
      ),
    );
  });
  return {
    host,
    runs,
    unmount: () => React.act(async () => reactRoot.unmount()),
  };
}

const palette = () =>
  document.querySelector('[data-slot="atlas-tool-palette"]');

async function open(host) {
  const trigger = host.querySelector('[data-tool="insert"]');
  await React.act(async () => {
    trigger.click();
  });
  for (let i = 0; i < 50 && !palette(); i++) await wait(10);
  assert.ok(palette(), "the gallery opens");
}

async function click(element) {
  await React.act(async () => {
    element.click();
  });
  await wait(10);
}

const item = (id) => palette()?.querySelector(`[data-tool-choice="${id}"]`);
const preview = () =>
  palette()?.querySelector('[data-slot="atlas-insert-preview"]') ?? null;
const action = (name) =>
  palette()?.querySelector(`[data-gallery-action="${name}"]`);

test("DG-285: a visual choice is a tile with its preview; a text choice stays a row", async () => {
  const { host, unmount } = await mount();
  try {
    await open(host);
    assert.ok(item("band").hasAttribute("data-gallery-tile"));
    assert.ok(item("band").querySelector('[data-test-preview="band"]'));
    assert.ok(item("swoosh").hasAttribute("data-gallery-tile"));
    assert.equal(item("callout").hasAttribute("data-gallery-tile"), false);
    assert.equal(preview(), null, "nothing is selected on opening");
  } finally {
    await unmount();
  }
});

test("DG-285: a click on a tile selects it and inserts nothing; Insert block inserts it once", async () => {
  const { host, runs, unmount } = await mount();
  try {
    await open(host);
    await click(item("band"));
    assert.deepEqual(runs, [], "the first click never inserts");
    assert.ok(palette(), "the gallery stays open");
    assert.equal(preview()?.getAttribute("data-picked"), "band");
    assert.match(preview().textContent, /Dark band/);
    assert.match(preview().textContent, /full-width navy band/);
    assert.equal(item("band").getAttribute("data-picked"), "true");
    // A second tile replaces the selection.
    await click(item("swoosh"));
    assert.equal(preview()?.getAttribute("data-picked"), "swoosh");
    assert.equal(item("band").hasAttribute("data-picked"), false);
    const insert = action("insert");
    assert.equal(insert.textContent, "Insert block");
    await React.act(async () => {
      insert.click();
      insert.click();
    });
    await wait(20);
    assert.deepEqual(runs, ["swoosh"], "Insert block inserts once");
  } finally {
    await unmount();
  }
});

test("DG-285: Cancel clears the selection, inserts nothing and keeps the gallery open", async () => {
  const { host, runs, unmount } = await mount();
  try {
    await open(host);
    await click(item("band"));
    await click(action("cancel"));
    assert.equal(preview(), null);
    assert.ok(palette(), "the gallery stays open");
    assert.deepEqual(runs, []);
  } finally {
    await unmount();
  }
});

test("DG-285: a click on a row inserts at once", async () => {
  const { host, runs, unmount } = await mount();
  try {
    await open(host);
    await click(item("quote"));
    assert.deepEqual(runs, ["quote"]);
  } finally {
    await unmount();
  }
});

test("DG-285: Enter on a highlighted tile inserts it at once, with no selection step", async () => {
  const { host, runs, unmount } = await mount();
  try {
    await open(host);
    const input = palette().querySelector('[data-slot="command-input"]');
    assert.equal(document.activeElement, input, "the search box has the focus");
    await React.act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(input, "swoosh");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await wait(10);
    await React.act(async () => {
      input.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await wait(10);
    assert.deepEqual(runs, ["swoosh"]);
  } finally {
    await unmount();
  }
});

test("DG-285: a filter narrows the gallery to its kind; All shows every group", async () => {
  const { host, unmount } = await mount();
  try {
    await open(host);
    const filters = palette().querySelector(
      '[data-slot="atlas-insert-categories"]',
    );
    assert.equal(filters.getAttribute("aria-label"), "Show");
    assert.deepEqual(
      Array.from(filters.querySelectorAll("[data-category]")).map(
        (button) => button.textContent,
      ),
      ["All", "Text", "Layout", "Artwork"],
    );
    const ids = () =>
      Array.from(palette().querySelectorAll("[data-tool-choice]")).map(
        (entry) => entry.getAttribute("data-tool-choice"),
      );
    assert.deepEqual(ids(), ["callout", "quote", "band", "swoosh"]);
    await click(filters.querySelector('[data-category="layout"]'));
    assert.deepEqual(ids(), ["band"]);
    await click(filters.querySelector('[data-category="all"]'));
    assert.deepEqual(ids(), ["callout", "quote", "band", "swoosh"]);
  } finally {
    await unmount();
  }
});
