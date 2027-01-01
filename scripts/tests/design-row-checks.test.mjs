// DG-609: the "Check this" marks on the theme editor's own rows (colours, fonts, logos, artwork),
// not only on the package page: which mark belongs to which row, and that a row with an open mark
// draws the gray badge and the bare Confirm button, and a row without one (or after the confirm
// removed it) draws neither. On a phone (DG-619) the badge stays and the Confirm button goes.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(path);
const model = await load("/src/design/row-checks-model.ts");
const rowChecks = await load("/src/design/row-checks.tsx");
const packageChecks = await load(
  "/src/managed/profile/package-checks-model.ts",
);
const theme = await load("/src/design/theme-editor.tsx");
const fixtures = await load("/src/design/design-fixtures.ts");
const data = await load("/src/design/design-data.tsx");
const shared = await load("/src/design/design-shared.tsx");
const { TooltipProvider } = await load("@elabs-ai/components-ui");

const TEXT = `package: acme
checks:
  - { part: colours, key: brand.accent, from: theme colour accent1 }
  - { part: type, key: Headings, from: the heading font }
  - { part: logos, key: dark, from: slide master }
  - { part: artwork, key: hero, from: slide 2 }
`;
const marks = packageChecks.readPackageChecks(TEXT);

test("a mark finds the row that shows its value", () => {
  assert.equal(
    model.colourMark(marks, "brand.accent")?.from,
    "theme colour accent1",
  );
  assert.equal(model.colourMark(marks, "brand.surface"), null);
  // The import files "Headings" under the display slot, "Text" under body.
  assert.equal(model.fontMark(marks, "display")?.key, "Headings");
  assert.equal(model.fontMark(marks, "body"), null);
  // A dark logo is the theme's inverse logo; the light one its primary.
  assert.equal(model.logoMark(marks, "inverse")?.key, "dark");
  assert.equal(model.logoMark(marks, "primary"), null);
  assert.equal(model.artworkMark(marks, "hero")?.part, "artwork");
  // Once the confirm removed the marks from the text, no row has one.
  const after = packageChecks.readPackageChecks("package: acme\n");
  assert.equal(model.colourMark(after, "brand.accent"), null);
});

/** The design page around the rows, as the draft's own page hands it over. */
const VIEW = {
  state: "filled",
  navigate: () => {},
  canEdit: true,
  retry: () => {},
  embedded: true,
};
const PHONE = { phone: true };

function roleRow(value, { phone = false } = {}) {
  const role = fixtures.ROLES.find((entry) => entry.id === "brand.accent");
  const published = fixtures.THEMES.find((layer) => layer.name === "corporate");
  return renderToStaticMarkup(
    createElement(
      shared.DesignViewProvider,
      { value: { ...VIEW, phone } },
      createElement(
        TooltipProvider,
        null,
        createElement(
          rowChecks.RowChecksProvider,
          { value },
          createElement(theme.RoleRow, {
            role,
            themes: fixtures.THEMES,
            themeName: "corporate",
            draft: {},
            baseline: published,
            open: false,
            editable: false,
            viewNote: null,
            refusal: null,
            onToggle: () => {},
            onShow: () => {},
            onEdit: () => true,
            onFieldDone: () => {},
          }),
        ),
      ),
    ),
  );
}

test("a colour row with an open mark draws Check this and a Confirm button", () => {
  const html = roleRow({ marks, confirm: () => {}, busy: false });
  assert.match(html, /data-row-check="colours:brand\.accent"/);
  assert.match(html, />Check this</);
  assert.match(html, /data-slot="row-check-confirm"/);
  assert.match(html, /aria-label="Confirm Accent"/);
});

test("a colour row on a phone draws Check this without the Confirm button", () => {
  const html = roleRow({ marks, confirm: () => {}, busy: false }, PHONE);
  assert.match(html, /data-row-check="colours:brand\.accent"/);
  assert.match(html, />Check this</);
  assert.doesNotMatch(html, /row-check-confirm|Confirm Accent/);
});

test("a person who may not confirm sees the mark without the button", () => {
  const html = roleRow({ marks, busy: false });
  assert.match(html, />Check this</);
  assert.doesNotMatch(html, /row-check-confirm/);
});

test("a row draws no mark for another value, after the confirm, or outside the editor", () => {
  const other = packageChecks.readPackageChecks(
    "checks:\n  - { part: colours, key: brand.surface, from: x }\n",
  );
  assert.doesNotMatch(
    roleRow({ marks: other, confirm: () => {}, busy: false }),
    /data-row-check|Check this/,
  );
  assert.doesNotMatch(roleRow(null), /data-row-check|Check this/);
});

// The font, logo and artwork rows: the whole theme editor on a draft's page, then the row cut out
// of its markup by the attribute that names it.
const HASH = `sha256:${"a".repeat(64)}`;
const DRAFT_TEXT = `theme: event
label: Event
artwork:
  hero:
    image: ${HASH}
    format: svg
    label: Hero
    family: background
`;
const PAGE_MARKS = packageChecks.readPackageChecks(`package: acme
checks:
  - { part: type, key: Headings, from: the heading font }
  - { part: type, key: Text, from: the body font }
  - { part: logos, key: light, from: slide master }
  - { part: logos, key: dark, from: slide master }
  - { part: artwork, key: hero, from: slide 2 }
`);

function editorElement(value, { phone = false } = {}) {
  return createElement(
    data.DesignDataProvider,
    { value: data.FIXTURE_DESIGN_DATA },
    createElement(
      shared.DesignViewProvider,
      {
        value: { ...VIEW, phone },
      },
      createElement(
        TooltipProvider,
        null,
        createElement(
          rowChecks.RowChecksProvider,
          { value },
          createElement(theme.ThemeEditor, {
            name: "Event",
            draft: {
              text: DRAFT_TEXT,
              apply: () => {},
              status: "saved",
              documentId: "11111111-1111-4111-8111-111111111111",
              editable: true,
              mayEdit: true,
              reveal: () => {},
            },
          }),
        ),
      ),
    ),
  );
}
const editorPage = (value, view) =>
  renderToStaticMarkup(editorElement(value, view));

/** The markup of one row: from its opening attribute to the next row of the same kind. */
function rowOf(html, attribute) {
  const start = html.indexOf(attribute);
  assert.ok(start >= 0, `the page draws ${attribute}`);
  const next = html.indexOf(attribute.split("=")[0] + "=", start + 1);
  return html.slice(start, next < 0 ? undefined : next);
}

const ROWS = [
  ["heading font", 'data-type-slot="display"', "type:Headings", "Headings"],
  ["text font", 'data-type-slot="body"', "type:Text", "Running text"],
  ["primary logo", 'data-type-slot="primary"', "logos:light", "Logo"],
  ["inverse logo", 'data-type-slot="inverse"', "logos:dark", "Logo on dark"],
  ["artwork card", 'data-artwork="hero"', "artwork:hero", "Hero"],
];

for (const [label, attribute, id, name] of ROWS) {
  test(`the ${label} row draws its mark and a Confirm button`, () => {
    const confirmed = [];
    const html = editorPage({
      marks: PAGE_MARKS,
      confirm: (mark) => confirmed.push(mark),
      busy: false,
    });
    const row = rowOf(html, attribute);
    assert.match(row, new RegExp(`data-row-check="${id}"`));
    assert.match(row, />Check this</);
    assert.match(row, /data-slot="row-check-confirm"/);
    assert.match(row, new RegExp(`aria-label="Confirm ${name}"`));
  });

  test(`the ${label} row on a phone draws its mark without a Confirm button`, () => {
    const row = rowOf(
      editorPage({ marks: PAGE_MARKS, confirm: () => {}, busy: false }, PHONE),
      attribute,
    );
    assert.match(row, new RegExp(`data-row-check="${id}"`));
    assert.match(row, />Check this</);
    assert.doesNotMatch(row, /row-check-confirm|aria-label="Confirm /);
  });

  test(`the ${label} row shows the mark without a button when the person may not confirm`, () => {
    const row = rowOf(
      editorPage({ marks: PAGE_MARKS, busy: false }),
      attribute,
    );
    assert.match(row, new RegExp(`data-row-check="${id}"`));
    assert.match(row, />Check this</);
    assert.doesNotMatch(row, /row-check-confirm/);
  });

  test(`the ${label} row draws nothing without its mark`, () => {
    const none = packageChecks.readPackageChecks("package: acme\n");
    for (const value of [{ marks: none, confirm: () => {}, busy: false }, null])
      assert.doesNotMatch(
        rowOf(editorPage(value), attribute),
        /data-row-check|Check this/,
      );
  });
}

// DG-652: an imported slide layout's mark, on its layout in the story design editor.
const story = await load("/src/design/story-design-editor.tsx");
const STORY = data.FIXTURE_DESIGN_DATA.storyDesigns[0];
const [OPEN_LAYOUT, OTHER_LAYOUT] = STORY.model.layouts;
const opening = STORY.opensOn ?? OPEN_LAYOUT.name;
const layoutMarks = (id) =>
  packageChecks.readPackageChecks(
    `checks:\n  - { part: layouts, key: ${id}, from: "slide master, layout 1" }\n`,
  );

function storyPage(value, { phone = false } = {}) {
  return renderToStaticMarkup(
    createElement(
      data.DesignDataProvider,
      { value: data.FIXTURE_DESIGN_DATA },
      createElement(
        shared.DesignViewProvider,
        { value: { ...VIEW, phone } },
        createElement(
          TooltipProvider,
          null,
          createElement(
            rowChecks.RowChecksProvider,
            { value },
            createElement(story.StoryDesignEditor, { name: STORY.name }),
          ),
        ),
      ),
    ),
  );
}

test("the open slide layout draws its own mark in its heading, with Confirm", () => {
  const value = {
    marks: layoutMarks(opening),
    confirm: () => {},
    busy: false,
  };
  const html = storyPage(value);
  assert.equal(
    html.split(`data-row-check="layouts:${opening}"`).length - 1,
    1,
    "once",
  );
  assert.match(html, />Check this</);
  assert.match(html, /data-slot="row-check-confirm"/);
  // Another layout's mark, or no marks at all, draws nothing on the open one.
  const other =
    OTHER_LAYOUT.name === opening ? OPEN_LAYOUT.name : OTHER_LAYOUT.name;
  for (const value of [
    { marks: layoutMarks(other), confirm: () => {}, busy: false },
    null,
  ])
    assert.doesNotMatch(storyPage(value), /data-row-check|Check this/);
});

test("on a phone the layout's entry in the list draws the mark without Confirm", () => {
  const html = storyPage(
    { marks: layoutMarks(opening), confirm: () => {}, busy: false },
    PHONE,
  );
  const entry = html.slice(html.indexOf(`data-layout="${opening}"`));
  assert.match(
    entry.slice(0, entry.indexOf("</button>")),
    new RegExp(`data-row-check="layouts:${opening}"`),
  );
  assert.equal(
    html.split(`data-row-check="layouts:${opening}"`).length - 1,
    1,
    "once on the whole page",
  );
  assert.doesNotMatch(html, /row-check-confirm/);
});

test("a story design draft's page hands its editor the marks", async () => {
  const { readFile } = await import("node:fs/promises");
  const page = await readFile(
    `${root}src/managed/profile/design-draft-page.tsx`,
    "utf8",
  );
  assert.match(
    page,
    /\(kind === "theme" \|\| kind === "story-template"\) && mayEdit/,
  );
  assert.match(
    page,
    /<RowChecksProvider value=\{rowChecks\}>\s*<StoryDesignEditor /,
  );
});

// Clicking needs a DOM: the same page mounted in jsdom (the buttons' handlers are React's).
// The DOM globals live only inside this suite, so the server-rendered cases above run as on
// the server, without window or document.
describe("a mounted row's Confirm", () => {
  const installed = new Map();
  let createRoot;
  const install = (name, value) => {
    if (!installed.has(name))
      installed.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    globalThis[name] = value;
  };

  before(async () => {
    const dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/",
    });
    const { window } = dom;
    install("window", window);
    install("document", window.document);
    for (const name of Object.getOwnPropertyNames(window))
      if (/^[A-Z]/.test(name) && !(name in globalThis))
        install(name, window[name]);
    // Node's AbortSignal is not the DOM's: listeners given one would throw.
    install("AbortController", window.AbortController);
    install("AbortSignal", window.AbortSignal);
    install("requestAnimationFrame", window.requestAnimationFrame.bind(window));
    install("cancelAnimationFrame", window.cancelAnimationFrame.bind(window));
    install("getComputedStyle", window.getComputedStyle.bind(window));
    install(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    window.matchMedia = () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    });
    install("matchMedia", window.matchMedia);
    install("IS_REACT_ACT_ENVIRONMENT", true);
    ({ createRoot } = await import("react-dom/client"));
  });

  after(() => {
    for (const [name, descriptor] of installed)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
  });

  function mountedPage(value) {
    const host = document.createElement("div");
    document.body.append(host);
    const reactRoot = createRoot(host);
    act(() => reactRoot.render(editorElement(value)));
    return {
      host,
      done() {
        act(() => reactRoot.unmount());
        host.remove();
      },
    };
  }

  test("DG-652: one draft's marks never show on another", async () => {
    const { configureManaged, managedClient } = await load(
      "/src/managed/store.ts",
    );
    const { useThemeChecks } = await load(
      "/src/managed/profile/use-theme-checks.ts",
    );
    const before = managedClient();
    configureManaged({
      client: {
        // The second draft's read never answers.
        getDesignDraftPackage: (id) =>
          id === "first"
            ? Promise.resolve({
                bump: {
                  packageDraftId: "package",
                  packageDraftRevisionId: "revision",
                },
              })
            : new Promise(() => {}),
        getRevision: async () => ({ yaml: TEXT }),
      },
    });
    const shown = [];
    const Probe = ({ id }) => {
      shown.push([id, useThemeChecks(id, "head")?.marks.length ?? 0]);
      return null;
    };
    const reactRoot = createRoot(document.createElement("div"));
    try {
      await act(async () =>
        reactRoot.render(createElement(Probe, { id: "first" })),
      );
      assert.deepEqual(shown.at(-1), ["first", marks.length]);
      shown.length = 0;
      await act(async () =>
        reactRoot.render(createElement(Probe, { id: "second" })),
      );
      assert.ok(shown.length, "the second draft was drawn");
      assert.deepEqual(
        shown.filter(([, count]) => count > 0),
        [],
      );
    } finally {
      act(() => reactRoot.unmount());
      configureManaged({ client: before });
    }
  });

  test("DG-652: the slide layout's Confirm confirms that mark", () => {
    const confirmed = [];
    const host = document.createElement("div");
    document.body.append(host);
    const reactRoot = createRoot(host);
    try {
      act(() =>
        reactRoot.render(
          createElement(
            data.DesignDataProvider,
            { value: data.FIXTURE_DESIGN_DATA },
            createElement(
              shared.DesignViewProvider,
              { value: VIEW },
              createElement(
                TooltipProvider,
                null,
                createElement(
                  rowChecks.RowChecksProvider,
                  {
                    value: {
                      marks: layoutMarks(opening),
                      confirm: (mark) => confirmed.push(mark),
                      busy: false,
                    },
                  },
                  createElement(story.StoryDesignEditor, { name: STORY.name }),
                ),
              ),
            ),
          ),
        ),
      );
      const button = host.querySelector(
        `[data-row-check="layouts:${opening}"] [data-slot="row-check-confirm"]`,
      );
      assert.ok(button, "the heading draws Confirm");
      act(() => button.click());
      assert.deepEqual(
        confirmed.map((mark) => `${mark.part}:${mark.key}`),
        [`layouts:${opening}`],
      );
    } finally {
      act(() => reactRoot.unmount());
      host.remove();
    }
  });

  for (const [label, , id, name] of ROWS)
    test(`the ${label} row's Confirm confirms that mark`, () => {
      const confirmed = [];
      const page = mountedPage({
        marks: PAGE_MARKS,
        confirm: (mark) => confirmed.push(mark),
        busy: false,
      });
      try {
        const mounted = page.host.querySelector(`[data-row-check="${id}"]`);
        assert.ok(mounted, "the mounted row draws its mark");
        const button = mounted.querySelector(
          `[data-slot="row-check-confirm"][aria-label="Confirm ${name}"]`,
        );
        assert.ok(button, "the mounted row draws its Confirm button");
        act(() => button.click());
        assert.equal(confirmed.length, 1);
        assert.equal(`${confirmed[0].part}:${confirmed[0].key}`, id);
      } finally {
        page.done();
      }
    });
});
