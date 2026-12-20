/**
 * DG-616 (finding 2026-12-19 "Phone hit areas of the shared chrome"): on a touch screen the shared
 * reader chrome takes a finger on 44 x 44 CSS px, from one stylesheet, `src/shell/touch-targets.css`.
 *
 * - The app stylesheet imports it, and every rule in it sits under `(pointer: coarse)`, so a
 *   mouse keeps today's sizes.
 * - Its rules, applied as a touch screen applies them, reach the real components: the pad's
 *   Back, Up, Down, Next and link are 44 px at least and Up and Down stand side by side; the
 *   current stop's dot is the anchor of a ring 12 px wider on each side (20 + 24 = 44), below
 *   720 px only.
 * - The bar, story opening and document markers it names are drawn by their components, and
 *   markup carrying them gets 44 px while the bar's other controls keep their size. That part is
 *   a selector check, not a render of those components: the walk's G10 is their real proof.
 *
 * jsdom applies no media query other than `screen`, so the test lifts the coarse-pointer rules
 * out of their `@media` blocks to apply them. Rendered pixels on a phone are measured by the
 * hosted walk (`whiteboardAccessWalk`, G10).
 *
 * Run: node --test --import ./scripts/register-css-test-loader.mjs scripts/tests/touch-targets.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { createNavigator } = await load("src/story-player/navigation.ts");
const { padModel } = await load("src/story-player/chrome/pad-model.ts");
const { StoryPad } = await load("src/story-player/chrome/story-pad.tsx");
const { ProgressRail } = await load(
  "src/story-player/explore/progress-rail.tsx",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const css = readFileSync(`${root}src/shell/touch-targets.css`, "utf8");

/** The stylesheet as the browser parses it. */
function parsed() {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const rules = [...style.sheet.cssRules];
  style.remove();
  return rules;
}

/** The coarse-pointer rules as plain rules, as a touch screen narrower than 720 px applies them. */
function applyTouch() {
  const style = document.createElement("style");
  style.textContent = parsed()
    .flatMap((rule) => [...rule.cssRules].map((inner) => inner.cssText))
    .join("\n");
  document.head.append(style);
  return () => style.remove();
}

async function render(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const rootNode = createRoot(container);
  await act(async () => rootNode.render(element));
  return {
    container,
    unmount: async () => {
      await act(async () => rootNode.unmount());
      container.remove();
    },
  };
}

const manifest = (name) =>
  JSON.parse(
    readFileSync(
      `${root}tests/fixtures/stories/nav/${name}.manifest.json`,
      "utf8",
    ),
  );

test("the app stylesheet imports the touch targets", () => {
  const app = readFileSync(`${root}src/index.css`, "utf8");
  assert.match(app, /@import "\.\/shell\/touch-targets\.css";/);
});

test("every touch-target rule applies under a coarse pointer only, so a mouse keeps its sizes", () => {
  const rules = parsed();
  assert.ok(rules.length > 0, "the stylesheet has rules");
  for (const rule of rules) {
    assert.ok(rule.media, `${rule.cssText.slice(0, 60)} is a media rule`);
    assert.match(rule.media.mediaText, /\(pointer: coarse\)/);
  }
});

test("on a touch screen the pad's controls are 44 px each and Up and Down stand side by side", async () => {
  const nav = createNavigator(manifest("branch"));
  const remove = applyTouch();
  const view = await render(
    h(StoryPad, { model: padModel(nav, nav.start()), onAction() {} }),
  );
  try {
    const pads = [...view.container.querySelectorAll("[data-pad]")];
    assert.deepEqual(
      pads.map((pad) => pad.dataset.pad),
      ["link", "back", "up", "down", "next"],
    );
    for (const pad of pads) {
      const box = getComputedStyle(pad);
      assert.equal(box.minWidth, "44px", `${pad.dataset.pad} width`);
      assert.equal(box.minHeight, "44px", `${pad.dataset.pad} height`);
    }
    const stack = view.container.querySelector("[data-pad-stack]");
    assert.ok(stack?.contains(view.container.querySelector('[data-pad="up"]')));
    assert.ok(
      stack.contains(view.container.querySelector('[data-pad="down"]')),
    );
    assert.equal(getComputedStyle(stack).display, "flex");
    assert.equal(getComputedStyle(stack).width, "auto");
  } finally {
    await view.unmount();
    remove();
  }
});

test("on a narrow touch screen the current stop's dot carries a ring to 44 px", async () => {
  const stop = (n, mark) => ({
    key: `s${n}`,
    position: n,
    title: `Scene ${n}`,
    mark,
    detours: 0,
    openDetour: -1,
    label: `Stop ${n}`,
  });
  const remove = applyTouch();
  const view = await render(
    h(ProgressRail, {
      model: {
        route: "main",
        stops: [stop(1, "visited"), stop(2, "current"), stop(3, "not-visited")],
        at: 1,
        detourFrom: null,
      },
      onStop() {},
    }),
  );
  try {
    const dot = view.container.querySelector(
      '[data-explore="rail-stop"][aria-current="step"]',
    );
    assert.ok(dot, "the current stop renders");
    assert.equal(getComputedStyle(dot).position, "relative");
    const ring = parsed()
      .filter((rule) => /\(width < 720px\)/.test(rule.media.mediaText))
      .flatMap((rule) => [...rule.cssRules])
      .find((rule) => rule.selectorText.endsWith("::after"));
    assert.ok(
      ring,
      "a ring rule below 720 px only, where the rail hides every other dot",
    );
    assert.ok(
      dot.matches(ring.selectorText.replace(/::after$/, "")),
      "the ring's selector reaches the dot",
    );
    assert.equal(ring.style.position, "absolute");
    assert.equal(ring.style.inset, "-12px");
    assert.equal(ring.style.content, '""');
  } finally {
    await view.unmount();
    remove();
  }
});

/**
 * The listed controls' markers, each with the file that draws it. The next test checks the
 * stylesheet against these markers only: it does not render the bar, the story opening or the
 * document. The real proof that each listed control is 44 px on a phone is the hosted walk
 * (`whiteboardAccessWalk`, G10), which measures every one of them in a phone browser.
 */
const MARKERS = [
  ['data-slot="phone-menu"', "src/shell/doc-tabs.tsx"],
  ['data-slot="view-only"', "src/shell/top-bar.tsx"],
  ['data-slot="diagram-toolbar-actions"', "src/shell/asset-bar.tsx"],
  ['"back-to-story"', "src/story-player/explore/reader-bar.tsx"],
  ['"storyline"', "src/story-player/explore/reader-bar.tsx"],
  [
    'data-story-action="presenter-view"',
    "src/story-player/explore/reader-bar.tsx",
  ],
  ['className="sb-tabs"', "src/story-player/explore/story-board.tsx"],
  ['data-board-action="play"', "src/story-player/explore/story-board.tsx"],
  ['data-slot="reader-line"', "src/story-player/explore/scene-view.tsx"],
  ['data-explore="flow"', "src/story-player/explore/scene-view.tsx"],
  [
    'data-web-heading-anchor=""',
    "src/managed/document-web/web-end-matter-view.tsx",
  ],
  ['data-slot="table-restore"', "src/managed/tables/table-row-panel.tsx"],
  ['<TabsTrigger value="deleted"', "src/managed/tables/table-row-panel.tsx"],
  [
    'data-slot="table-restore-deleted"',
    "src/managed/tables/table-row-panel.tsx",
  ],
  ['data-slot="table-restore-row"', "src/managed/tables/table-row-panel.tsx"],
  ['data-slot="table-restore-cell"', "src/managed/tables/table-row-panel.tsx"],
];

test("each marker the stylesheet names is drawn by its component", () => {
  for (const [marker, file] of MARKERS)
    assert.ok(
      readFileSync(`${root}${file}`, "utf8").includes(marker),
      `${file} draws ${marker}`,
    );
});

test("on a touch screen the listed controls are 44 px and the bar's other controls keep their size", () => {
  const remove = applyTouch();
  const host = document.createElement("div");
  // Markup carrying the markers above, as asset-bar.tsx lays them out.
  host.innerHTML = [
    '<header data-slot="diagram-toolbar">',
    '<button data-slot="phone-menu">m</button>',
    '<div data-slot="diagram-view-controls" role="radiogroup">',
    '<button role="radio" aria-checked="true" data-other="">Read</button>',
    "</div>",
    '<div data-slot="diagram-toolbar-actions">',
    '<button data-slot="view-only" aria-disabled="true">View only</button>',
    '<button data-explore="back-to-story">b</button>',
    '<button data-explore="storyline">s</button>',
    '<button data-story-action="presenter-view">p</button>',
    '<button data-other="">comments</button>',
    '<a href="#x" data-other="">link</a>',
    '<button aria-haspopup="menu">more</button>',
    "</div>",
    "</header>",
    '<div class="sb-tabs" role="tablist"><button role="tab">Routes</button></div>',
    '<button data-board-action="play">play</button>',
    '<div data-slot="reader-line"><button data-explore="flow">f</button></div>',
    '<a href="#s" data-web-heading-anchor="">copy</a>',
    // DG-585: the Restore table window (its tabs, a deleted row's restore) and the opened
    // row's changes (the row's and a cell's restore). Its confirm keeps its size, and so
    // does a tab elsewhere.
    '<div data-slot="table-restore">',
    '<div data-slot="tabs-list" role="tablist">',
    '<button data-slot="tabs-trigger" role="tab">A moment</button>',
    '<button data-slot="tabs-trigger" role="tab">Deleted rows</button>',
    "</div>",
    '<button data-slot="table-restore-deleted">r</button>',
    '<button data-slot="table-restore-confirm" data-other="">Restore</button>',
    "</div>",
    '<div data-slot="table-row-change">',
    '<button data-slot="table-restore-row">r</button>',
    '<button data-slot="table-restore-cell">c</button>',
    "</div>",
    '<button data-slot="tabs-trigger" role="tab" data-other="">Elsewhere</button>',
  ].join("");
  document.body.append(host);
  try {
    const listed = [...host.querySelectorAll("button, a")].filter(
      (control) => !control.hasAttribute("data-other"),
    );
    assert.equal(listed.length, 15);
    for (const control of listed) {
      const box = getComputedStyle(control);
      assert.equal(box.minWidth, "44px", control.outerHTML);
      assert.equal(box.minHeight, "44px", control.outerHTML);
    }
    // Lead decision 2026-12-19: only the listed controls grow, so a tablet's bar keeps the
    // view switches and the other actions at their size.
    const others = [...host.querySelectorAll("[data-other]")];
    assert.equal(others.length, 5);
    for (const control of others) {
      const box = getComputedStyle(control);
      assert.notEqual(box.minWidth, "44px", control.outerHTML);
      assert.notEqual(box.minHeight, "44px", control.outerHTML);
    }
  } finally {
    host.remove();
    remove();
  }
});

// DG-585: the window's tabs are the package's TabsTrigger, which marks itself
// `data-slot="tabs-trigger"` (the table panel leaves that mark alone: the package's own tab
// strip reads it). Rendered inside the window's slot on a touch screen, a tab is 44 px.
test("on a touch screen the Restore table window's tabs, as the package draws them, are 44 px", async () => {
  const { Tabs, TabsList, TabsTrigger } = await server.ssrLoadModule(
    "@elabs-ai/components-ui",
  );
  const remove = applyTouch();
  const view = await render(
    h(
      "div",
      { "data-slot": "table-restore" },
      h(
        Tabs,
        { value: "moment" },
        h(
          TabsList,
          { "aria-label": "Restore" },
          h(TabsTrigger, { value: "moment" }, "A moment"),
          h(TabsTrigger, { value: "deleted" }, "Deleted rows"),
        ),
      ),
    ),
  );
  try {
    const tabs = [...view.container.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 2);
    for (const tab of tabs) {
      assert.equal(tab.dataset.slot, "tabs-trigger", tab.outerHTML);
      assert.equal(getComputedStyle(tab).minWidth, "44px", tab.outerHTML);
      assert.equal(getComputedStyle(tab).minHeight, "44px", tab.outerHTML);
    }
  } finally {
    await view.unmount();
    remove();
  }
});
