/**
 * DG-375 (RS-33 contract 3 §3, decision D3): the Web view's outline rail and its narrow Contents
 * bar. The fixtures are the definition of done: `tests/fixtures/document-reader/outline/`
 * (`outline.md`, `outline.expected.json`, `reading-time.cases.json`). The model is read from
 * the section menu (`deriveWebMenu`), the elements from the Web renderer itself, the states by
 * the same measuring the rail does in the browser (`targetOf`, `readingStop`), and the rail and
 * bar are mounted in a DOM for the keyboard path (Up, Down, `[` and `]`), the figures tab and
 * the pane-high rail.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = `${root}tests/fixtures/document-reader/outline/`;
const TEXT = readFileSync(`${fixtures}outline.md`, "utf8");
const EXPECTED = JSON.parse(
  readFileSync(`${fixtures}outline.expected.json`, "utf8"),
);
const READING = JSON.parse(
  readFileSync(`${fixtures}reading-time.cases.json`, "utf8"),
);

// A DOM for the mounted tests (the server-rendered ones need none).
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of [
  "HTMLElement",
  "Element",
  "Node",
  "MutationObserver",
  "KeyboardEvent",
  "MouseEvent",
  "Event",
  "getComputedStyle",
])
  globalThis[name] = window[name];
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const { createElement: h, act } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { createRoot } = await import("react-dom/client");
const { deriveWebMenu } = await load("src/managed/document-web/web-menu.ts");
const outlineModule = await load("src/managed/document-web/web-outline.ts");
const {
  outlineOf,
  outlineState,
  readingStop,
  railFoot,
  stopsOf,
  stepStop,
  entryKey,
  figuresIn,
  OUTLINE_READING_LINE,
} = outlineModule;
const { OutlineRail } = await load(
  "src/managed/document-web/web-outline-rail.tsx",
);
const { WebSectionMenu, targetOf } = await load(
  "src/managed/document-web/web-section-menu.tsx",
);
const { DocumentationMarkdown } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { bodyExtensionsOf } = await load(
  "src/managed/use-document-references.ts",
);
const { readerWebLayoutExtension } = await load(
  "src/managed/document-web/masthead-extension.tsx",
);
const { readingMinutes } = await load(
  "src/managed/document-web/reading-time.ts",
);

const { headingLinesExtension } = await load(
  "src/managed/bundle-parts-extension.tsx",
);
const menuOf = (text) => deriveWebMenu(text, () => null, "");

test("a lone authored title wins over a shorter workspace name without being repeated", () => {
  const text =
    "# Delivery plan for the analytics programme {#plan}\n\n## Scope\n\nA readable paragraph.";
  const render = (source) =>
    new JSDOM(
      renderToStaticMarkup(
        h(DocumentationMarkdown, {
          text: source,
          variant: "document",
          extensions: [
            ...bodyExtensionsOf(source, null, { images: null }),
            headingLinesExtension,
            readerWebLayoutExtension(source, { name: "Plan" }, null),
          ],
        }),
      ),
    ).window.document;
  const page = render(text);
  assert.equal(page.querySelectorAll("h1").length, 1);
  assert.equal(
    page.querySelector("h1").textContent.trim(),
    "Delivery plan for the analytics programme",
  );
  assert.equal(
    [...page.querySelectorAll("h2, h3")].filter((node) =>
      node.textContent.includes("Delivery plan"),
    ).length,
    0,
  );
  assert.ok(
    page.querySelector("h1").hasAttribute("data-heading-line"),
    "the authored anchor is preserved",
  );
  const explicit = render(`---\ntitle: Explicit title\n---\n\n${text}`);
  assert.equal(
    explicit.querySelector("h1").textContent.trim(),
    "Explicit title",
  );
  assert.ok(
    [...explicit.querySelectorAll("h2, h3")].some((node) =>
      node.textContent.includes("Delivery plan"),
    ),
    "a distinct heading under an explicit title stays authored content",
  );
});

/**
 * The Web view draws a heading's `{#id}` as no element id (DG-137): the menu's ids name the
 * headings, and a heading is found by the words `outline.md` gives it.
 */
const WORDS = new Map(
  [...TEXT.matchAll(/^#+ (.+?) \{#([^}]+)\}$/gm)].map(([, words, id]) => [
    id,
    words,
  ]),
);
const PROSE_HEADINGS =
  '[data-slot="documentation-prose"] :is(h2, h3, h4, h5, h6)';
const idOf = (heading) =>
  [...WORDS].find(([, words]) => words === heading.textContent.trim())?.[0] ??
  null;
const headingOf = (pane, id) =>
  [...pane.querySelectorAll(PROSE_HEADINGS)].find(
    (heading) => idOf(heading) === id,
  ) ?? null;

/** The document drawn as the Web view draws it (body extensions, then the reader layout). */
const prose = (text) =>
  h(DocumentationMarkdown, {
    text,
    variant: "document",
    extensions: [
      ...bodyExtensionsOf(text, null, { images: null }),
      readerWebLayoutExtension(text, { name: "" }, null),
    ],
  });

/** `text` drawn into a reading pane of a fresh document (no layout: tops are set by hand). */
function drawnPane(text) {
  const page = new JSDOM(
    `<!doctype html><body><section data-slot="markdown-preview" data-presentation="web">${renderToStaticMarkup(prose(text))}</section></body>`,
  ).window.document;
  return page.querySelector('[data-slot="markdown-preview"]');
}

/** The rail drawn on the server for `menu` with stop `current` read. */
function railMarkup(menu, current, extra = {}) {
  const stops = stopsOf(menu);
  return new JSDOM(
    `<!doctype html><body>${renderToStaticMarkup(
      h(OutlineRail, {
        outline: outlineOf(menu),
        state: outlineState(stops, current),
        progress: 0.4,
        foot: railFoot(1000, 0.4).text,
        figures: [],
        onGo: () => {},
        onFigure: () => {},
        onEdit: null,
        picking: () => false,
        ...extra,
      }),
    )}</body>`,
  ).window.document;
}

test("the rail's model is outline.expected.json: numbered chapters, their sections, the title no entry", () => {
  const menu = menuOf(TEXT);
  const outline = outlineOf(menu);
  assert.deepEqual(
    outline.map((chapter) => ({
      number: chapter.number,
      id: chapter.id,
      title: chapter.title,
      sections: chapter.sections.map(({ id, title }) => ({ id, title })),
    })),
    EXPECTED.chapters.map(({ number, id, title, sections }) => ({
      number,
      id,
      title,
      sections: sections.map(({ id: sid, title: stitle }) => ({
        id: sid,
        title: stitle,
      })),
    })),
  );
  assert.equal(EXPECTED.title.entry, false);
  assert.equal(
    menu.root.title,
    EXPECTED.title.text,
    "the narrow control's title",
  );
  const entries = stopsOf(menu).map((stop) => stop.entry.title);
  assert.ok(!entries.includes(EXPECTED.title.text), "the title is no entry");
  assert.deepEqual(
    menu.hiddenIds,
    EXPECTED.notListed.map((item) => item.id),
    "not listed: deeper than a section, and menu hide=true",
  );
});

test("each entry is the element the Web view draws: chapters h2, sections h3, the title the one h1", () => {
  const menu = menuOf(TEXT);
  const pane = drawnPane(TEXT);
  const elements = stopsOf(menu).map((stop) => {
    const target = targetOf(pane, menu, stop);
    return [target?.tagName.toLowerCase(), target && idOf(target)];
  });
  assert.deepEqual(
    elements,
    EXPECTED.chapters.flatMap((chapter) => [
      [chapter.element, chapter.id],
      ...chapter.sections.map((section) => [section.element, section.id]),
    ]),
  );
  for (const item of EXPECTED.notListed)
    assert.equal(
      headingOf(pane, item.id)?.tagName.toLowerCase(),
      item.element,
      item.id,
    );
  const titles = pane.querySelectorAll("h1");
  assert.equal(titles.length, 1, "one h1");
  assert.equal(titles[0].tagName.toLowerCase(), EXPECTED.title.element);
  assert.equal(titles[0].textContent.trim(), EXPECTED.title.text);
  const rail = railMarkup(menu, -1);
  assert.ok(
    ![...rail.querySelectorAll('[data-slot="web-outline-entry"]')].some(
      (entry) => entry.textContent.includes(EXPECTED.title.text),
    ),
    "the rail draws no entry for the title",
  );
});

/**
 * The tops a reading position gives: every heading up to `at` (an id; null: none) above the
 * reading line, every one after it below.
 */
function placeHeadings(pane, at) {
  const headings = [...pane.querySelectorAll(PROSE_HEADINGS)];
  assert.equal(headings.length, WORDS.size, "every heading of outline.md");
  const index = at === null ? -1 : headings.findIndex((el) => idOf(el) === at);
  assert.ok(at === null || index >= 0, `heading ${at} is drawn`);
  headings.forEach((heading, i) => {
    const top =
      i <= index
        ? OUTLINE_READING_LINE - (index - i) * 60 - 1
        : OUTLINE_READING_LINE + (i - index) * 60;
    heading.getBoundingClientRect = () => ({ top, bottom: top + 30 });
  });
}

test("the four states of outline.expected.json, measured as the rail measures them", () => {
  const menu = menuOf(TEXT);
  const stops = stopsOf(menu);
  const pane = drawnPane(TEXT);
  for (const state of EXPECTED.states) {
    placeHeadings(pane, state.current);
    const tops = stops.map(
      (stop) =>
        targetOf(pane, menu, stop)?.getBoundingClientRect().top ?? Infinity,
    );
    const shown = outlineState(
      stops,
      readingStop(tops, OUTLINE_READING_LINE, false),
    );
    assert.deepEqual(
      {
        open: shown.open >= 0 ? menu.groups[shown.open].id : null,
        marked: shown.marked.map((stop) => stops[stop].entry.id),
      },
      { open: state.open, marked: state.marked },
      state.name,
    );
    // The rail draws it: the open chapter's sections only, the marked entries, one current.
    const rail = railMarkup(menu, shown.current);
    const open = [
      ...rail.querySelectorAll('[data-slot="web-outline-chapter"][data-open]'),
    ];
    assert.equal(open.length, state.open === null ? 0 : 1, state.name);
    assert.equal(
      rail.querySelectorAll('[data-slot="web-outline-sections"]').length,
      state.open !== null &&
        EXPECTED.chapters.find((c) => c.id === state.open).sections.length > 0
        ? 1
        : 0,
      `${state.name}: sections of the open chapter only`,
    );
    const stopIds = [
      ...rail.querySelectorAll('[data-slot="web-outline-entry"][data-marked]'),
    ].map((entry) => stops[Number(entry.dataset.stop)].entry.id);
    assert.deepEqual(stopIds, state.marked, `${state.name}: marked`);
    assert.equal(
      rail.querySelectorAll('[aria-current="location"]').length,
      state.marked.length > 0 ? 1 : 0,
    );
  }
});

test("changed since the last visit: one state per chapter, and the rail draws one dot on each changed chapter (DG-379)", () => {
  const menu = menuOf(TEXT);
  const outline = outlineOf(menu, EXPECTED.changed.input);
  assert.deepEqual(
    outline.filter((chapter) => chapter.changed).map((chapter) => chapter.id),
    EXPECTED.changed.dots,
  );
  const rail = railMarkup(menu, -1, { outline });
  const stops = stopsOf(menu);
  assert.deepEqual(
    [...rail.querySelectorAll("[data-changed]")].map((dot) => {
      const entry = dot.closest('[data-slot="web-outline-entry"]');
      assert.equal(entry.dataset.kind, "chapter");
      return stops[Number(entry.dataset.stop)].entry.id;
    }),
    EXPECTED.changed.dots,
  );
  assert.equal(
    railMarkup(menu, -1).querySelectorAll("[data-changed]").length,
    0,
    "no change, no dot",
  );
});

test("the foot: percent read and minutes left by reading-time.cases.json, or done", () => {
  for (const { words, progress, minutes, left } of READING) {
    assert.equal(readingMinutes(words), minutes);
    const foot = railFoot(words, progress);
    assert.equal(foot.left, left, `${words} words at ${progress}`);
    assert.equal(foot.percent, Math.round(progress * 100));
  }
  assert.equal(railFoot(4700, 0.5).text, "50% read · 10 min left");
  assert.equal(railFoot(4700, 0.98).text, "98% read · done");
  assert.equal(railFoot(0, 0).text, "0% read · 1 min left");
  assert.equal(railFoot(997, 1).text, "100% read · done");
});

/** A document of `chapters` chapters with `sections` sections each. */
function long(chapters, sections) {
  const lines = ["---", 'title: "Long"', "---", ""];
  for (let c = 1; c <= chapters; c += 1) {
    lines.push(`# Chapter ${c} {#c${c}}`, "", "Words.", "");
    for (let s = 1; s <= sections; s += 1)
      lines.push(`## Section ${c}.${s} {#c${c}-s${s}}`, "", "Words.", "");
  }
  return lines.join("\n");
}

test("20 chapters of 8 sections: one open chapter, 28 entries, the rail scrolls on its own", () => {
  const menu = menuOf(long(20, 8));
  const stops = stopsOf(menu);
  assert.equal(stops.length, 180);
  const reading = stops.findIndex((stop) => stop.entry.id === "c12-s3");
  const rail = railMarkup(menu, reading);
  assert.equal(
    rail.querySelectorAll('[data-slot="web-outline-entry"]').length,
    28,
  );
  assert.equal(
    rail.querySelectorAll('[data-slot="web-outline-chapter"][data-open]')
      .length,
    1,
  );
  assert.equal(
    rail
      .querySelector('[data-slot="web-outline-chapter"][data-open]')
      .querySelector('[data-kind="chapter"] [data-part="number"]').textContent,
    "12",
  );
  const css = readFileSync(
    `${root}src/managed/document-web/web-outline.css`,
    "utf8",
  );
  const railRule = css.match(
    /\[data-slot="web-outline-rail"\]\s*\{([^}]*)\}/,
  )?.[1];
  assert.match(railRule, /overflow-y:\s*auto/, "its own scroll");
  assert.match(railRule, /width:\s*248px/, "the rail column's width");
  assert.match(railRule, /font-size:\s*14px;\s*line-height:\s*20px/);
});

test("the stylesheet: outline docks in the inspector without a width-dependent left rail", () => {
  const css = readFileSync(
    `${root}src/managed/document-web/web-outline.css`,
    "utf8",
  );
  assert.doesNotMatch(css, /@container atlas-web/);
  assert.match(
    css,
    /\[data-slot="web-outline"\]\[data-docked\]\s*\{\s*display: block;\s*position: static;/,
  );
  assert.match(
    css,
    /\[data-slot="web-outline-rail"\]\[data-docked\]\s*\{\s*position: static;\s*width: 100%;/,
  );
  assert.match(
    css,
    /^\[data-presentation="web"\] \[data-slot="web-outline"\] \{\s*display: none;/m,
  );
  assert.doesNotMatch(css, /!important/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i);
  assert.doesNotMatch(
    css,
    /@media[^{]*width/,
    "the pane's width, never the window's",
  );
  // Every rule is the Web presentation's.
  for (const selector of css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .match(/^[^@\s}][^{]*\{/gm) ?? [])
    assert.match(selector, /\[data-presentation="web"\]/, selector);
});

test("[ and ] step to the previous and next listed heading; Up and Down move between entries", () => {
  assert.equal(stepStop(-1, 5, 1), 0);
  assert.equal(stepStop(0, 5, 1), 1);
  assert.equal(stepStop(4, 5, 1), null, "past the last: nowhere");
  assert.equal(stepStop(2, 5, -1), 1);
  assert.equal(stepStop(0, 5, -1), -1, "before the first: the top");
  assert.equal(stepStop(-1, 5, -1), null);
  assert.equal(stepStop(-1, 0, 1), null);
  assert.equal(entryKey("ArrowDown", 0, 3), 1);
  assert.equal(entryKey("ArrowDown", 2, 3), null);
  assert.equal(entryKey("ArrowUp", 2, 3), 1);
  assert.equal(entryKey("ArrowUp", 0, 3), null);
  assert.equal(entryKey("Home", 2, 3), 0);
  assert.equal(entryKey("End", 0, 3), 2);
  assert.equal(entryKey("a", 0, 3), null);
});

test("figures: the numbered figure blocks in order, their captions; none gives none", () => {
  const page = new JSDOM(`<!doctype html><body><section>
    <div data-figure-number="1"><figure><figcaption>Figure 1 · The order flow</figcaption></figure></div>
    <div data-web-block><img alt=""></div>
    <div data-figure-number="2" data-figure-caption="Data products"><figcaption>Figure 2 · ignored</figcaption></div>
    <div data-figure-number="3"><div data-figure-number="3a"></div><figcaption>Figures 3 · A gallery</figcaption></div>
    <div data-figure-number=""></div>
  </section></body>`).window.document;
  assert.deepEqual(
    figuresIn(page.querySelector("section")).map(({ number, caption }) => [
      number,
      caption,
    ]),
    [
      ["1", "The order flow"],
      ["2", "Data products"],
      ["3", "A gallery"],
    ],
  );
  assert.deepEqual(figuresIn(page.createElement("div")), []);
  assert.deepEqual(figuresIn(null), []);
  // Without figures the rail has no tabs, only its contents.
  const rail = railMarkup(menuOf(TEXT), -1);
  assert.equal(rail.querySelectorAll('[role="tablist"]').length, 0);
  assert.ok(rail.querySelector('[data-slot="web-outline-contents"]'));
});

test("the narrow bar: the Contents control, the title above the first chapter, the percent; no chapter row", () => {
  const markup = renderToStaticMarkup(
    h(WebSectionMenu, { text: TEXT, references: null, name: "" }),
  );
  const page = new JSDOM(`<!doctype html><body>${markup}</body>`).window
    .document;
  const bar = page.querySelector('[data-slot="web-section-menu"]');
  assert.ok(bar, "the bar");
  assert.equal(
    bar.querySelector('[data-slot="web-section-menu-open"]').textContent,
    "Contents",
  );
  assert.equal(
    bar.querySelector('[data-slot="web-section-menu-current"]').textContent,
    EXPECTED.title.text,
  );
  assert.equal(
    bar.querySelector('[data-slot="web-section-menu-percent"]').textContent,
    "0%",
  );
  assert.match(bar.className, /\bh-10\b/, "40 px");
  assert.equal(
    bar.querySelectorAll(
      '[data-slot="web-section-menu-chapter"], [data-slot="web-section-menu-more"]',
    ).length,
    0,
  );
  assert.ok(
    page.querySelector('[data-slot="web-outline-rail"]'),
    "and the rail",
  );
  assert.equal(
    renderToStaticMarkup(
      h(WebSectionMenu, {
        text: "Only words.\n",
        references: null,
        name: "",
      }),
    ),
    "",
    "nothing without chapters",
  );
});

/** Waits for the pane's frames (scroll marks, figure reads) to run. */
const frames = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

/**
 * The navigation mounted over the drawn fixture in a 900 px pane: the headings' tops follow the
 * pane's scroll, `scrollTo` moves it.
 */
async function mounted(text) {
  const pane = document.createElement("section");
  pane.setAttribute("data-slot", "markdown-preview");
  pane.setAttribute("data-presentation", "web");
  document.body.replaceChildren(pane);
  const outside = document.createElement("input");
  document.body.append(outside);
  let y = 0;
  Object.defineProperties(pane, {
    scrollTop: {
      get: () => y,
      set: (value) => {
        y = value;
      },
      configurable: true,
    },
    scrollHeight: { get: () => 4000, configurable: true },
    clientHeight: { get: () => 900, configurable: true },
  });
  pane.getBoundingClientRect = () => ({ top: 0, bottom: 900, height: 900 });
  const moves = [];
  pane.scrollTo = ({ top }) => {
    moves.push(top);
    y = top;
    pane.dispatchEvent(new window.Event("scroll"));
  };
  const app = createRoot(pane);
  await act(async () => {
    app.render([
      h(WebSectionMenu, { key: "nav", text, references: null, name: "" }),
      h("div", { key: "prose" }, prose(text)),
    ]);
  });
  // Each heading at 400 px intervals down the document, from 600 px.
  const at = new Map();
  [...pane.querySelectorAll(PROSE_HEADINGS)].forEach((heading, index) => {
    at.set(idOf(heading), 600 + index * 400);
    heading.getBoundingClientRect = () => {
      const top = at.get(idOf(heading)) - y;
      return { top, bottom: top + 30 };
    };
  });
  pane.dispatchEvent(new window.Event("scroll"));
  await frames();
  return {
    pane,
    app,
    moves,
    at,
    outside,
    scroll: (top) => pane.scrollTo({ top }),
  };
}

const press = (target, key) =>
  act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    );
  });

const currentOf = (pane) =>
  pane.querySelector('[data-slot="web-outline-rail"] [aria-current="location"]')
    ?.dataset.stop ?? null;

test("in the pane: the reading line, [ and ], Up and Down, the pane-high rail", async () => {
  const { pane, app, moves, at, outside, scroll } = await mounted(TEXT);
  const menu = menuOf(TEXT);
  const stops = stopsOf(menu);
  const stopOf = (id) => String(stops.findIndex((s) => s.entry.id === id));
  const rail = pane.querySelector('[data-slot="web-outline-rail"]');
  assert.equal(rail.style.height, "900px", "as tall as the pane");
  assert.equal(currentOf(pane), null, "above the first chapter");
  const bar = pane.querySelector('[data-slot="web-section-menu"]');
  assert.equal(
    bar.querySelector('[data-slot="web-section-menu-current"]').textContent,
    EXPECTED.title.text,
  );

  // Reading "detail" (not listed): its listed heading before it is current.
  scroll(at.get("detail") - OUTLINE_READING_LINE + 10);
  await frames();
  assert.equal(currentOf(pane), stopOf("fragmented"));
  assert.equal(
    bar.querySelector('[data-slot="web-section-menu-current"]').textContent,
    "The fragmented approach",
  );
  assert.match(
    bar.querySelector('[data-slot="web-section-menu-percent"]').textContent,
    /^\d+%$/,
  );
  assert.match(
    rail.querySelector('[data-slot="web-outline-foot"]').textContent,
    /^\d+% read · (\d+ min left|done)$/,
  );

  // `]` from the page goes to the next listed heading, `[` back; the heading takes focus.
  await press(document.body, "]");
  assert.equal(currentOf(pane), stopOf("federated"));
  assert.equal(moves.at(-1), at.get("federated") - 16, "just under the top");
  assert.equal(idOf(document.activeElement), "federated");
  await press(document.activeElement, "[");
  assert.equal(currentOf(pane), stopOf("fragmented"));
  assert.equal(idOf(document.activeElement), "fragmented");
  // Typing elsewhere on the page is not reading.
  const before = moves.length;
  await press(outside, "]");
  assert.equal(moves.length, before, "a field's ] is typing");

  // Up and Down in the rail move focus between the shown entries; one is in the Tab order.
  const entries = () => [
    ...rail.querySelectorAll('[data-slot="web-outline-entry"]'),
  ];
  assert.deepEqual(
    entries().map((entry) => entry.textContent),
    [
      "01Shifting approaches",
      "The fragmented approach",
      "The federated approach",
      "02Introducing data products",
      "03Catalog",
    ],
  );
  assert.deepEqual(
    entries()
      .filter((entry) => entry.tabIndex === 0)
      .map((e) => e.dataset.stop),
    [stopOf("fragmented")],
  );
  entries()[0].focus();
  await press(entries()[0], "ArrowDown");
  assert.equal(document.activeElement, entries()[1]);
  await press(entries()[1], "End");
  assert.equal(document.activeElement, entries()[4]);
  await press(entries()[4], "ArrowUp");
  assert.equal(document.activeElement, entries()[3]);
  // Enter is the button's own: it goes.
  await act(async () => entries()[3].click());
  assert.equal(currentOf(pane), stopOf("introducing"));
  assert.equal(idOf(document.activeElement), "introducing");
  assert.ok(
    pane.querySelector(
      '[data-slot="web-outline-chapter"][data-open] [data-stop="' +
        stopOf("anatomy") +
        '"]',
    ),
    "the chapter gone to is open",
  );
  await act(async () => app.unmount());
});

test("in the pane: numbered figures add a figures tab; choosing one brings it into view", async () => {
  const { pane, app, moves } = await mounted(TEXT);
  assert.equal(pane.querySelectorAll('[role="tablist"]').length, 0);
  const figure = document.createElement("div");
  figure.setAttribute("data-figure-number", "1");
  figure.innerHTML =
    "<figure><figcaption>Figure 1 · The order flow</figcaption></figure>";
  figure.getBoundingClientRect = () => ({
    top: 2400 - pane.scrollTop,
    bottom: 0,
  });
  await act(async () => {
    pane.querySelector('[data-slot="documentation-prose"]').append(figure);
  });
  await frames();
  const tabs = [...pane.querySelectorAll('[data-slot="web-outline-tab"]')];
  assert.deepEqual(
    tabs.map((tab) => tab.textContent),
    ["Contents", "Figures1"],
  );
  await act(async () => {
    tabs[1].dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
  });
  const item = pane.querySelector('[data-slot="web-outline-figure"]');
  assert.ok(item, "the figures tab lists it");
  assert.equal(item.textContent, "1The order flow");
  await act(async () => item.click());
  assert.equal(moves.at(-1), 2400 - 16, "brought just under the top");
  assert.equal(document.activeElement, figure);
  await act(async () => app.unmount());
});
