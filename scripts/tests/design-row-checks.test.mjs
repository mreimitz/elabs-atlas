// DG-609: the "Check this" marks on the theme editor's own rows (colours, fonts, logos, artwork),
// not only on the package page: which mark belongs to which row, and that a row with an open mark
// draws the gray badge and the bare Confirm button, and a row without one (or after the confirm
// removed it) draws neither.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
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
