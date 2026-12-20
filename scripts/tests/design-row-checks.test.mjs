// DG-609: the "Check this" marks on the theme editor's own rows (colours, fonts, logos, artwork),
// not only on the package page: which mark belongs to which row, and that a row with an open mark
// draws the gray badge and the bare Confirm button, and a row without one (or after the confirm
// removed it) draws neither.
import assert from "node:assert/strict";
import { after, test } from "node:test";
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

function roleRow(value) {
  const role = fixtures.ROLES.find((entry) => entry.id === "brand.accent");
  const published = fixtures.THEMES.find((layer) => layer.name === "corporate");
  return renderToStaticMarkup(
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
  );
}

test("a colour row with an open mark draws Check this and a Confirm button", () => {
  const html = roleRow({ marks, confirm: () => {}, busy: false });
  assert.match(html, /data-row-check="colours:brand\.accent"/);
  assert.match(html, />Check this</);
  assert.match(html, /data-slot="row-check-confirm"/);
  assert.match(html, /aria-label="Confirm Accent"/);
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

function editorElement(value) {
  return createElement(
    data.DesignDataProvider,
    { value: data.FIXTURE_DESIGN_DATA },
    createElement(
      shared.DesignViewProvider,
      {
        value: {
          state: "filled",
          navigate: () => {},
          phone: false,
          canEdit: true,
          retry: () => {},
          embedded: true,
        },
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
const editorPage = (value) => renderToStaticMarkup(editorElement(value));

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

// Clicking needs a DOM: the same page mounted in jsdom (the buttons' handlers are React's).
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
// Node's AbortSignal is not the DOM's: listeners given one would throw.
globalThis.AbortController = window.AbortController;
globalThis.AbortSignal = window.AbortSignal;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");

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

for (const [label, attribute, id, name] of ROWS) {
  test(`the ${label} row draws its mark and a Confirm that confirms that mark`, () => {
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
