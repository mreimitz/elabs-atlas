// DG-328 (B2), rendered on the server: the theme editor on a theme draft's page draws the draft's
// artwork from its text, the editing controls only for a person who changes the draft on a
// desktop, and nothing to change on a phone; hosted Atlas's Artwork route never draws fixtures
// nor a local draft.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const data = await load("design-data.tsx");
const shared = await load("design-shared.tsx");
const editor = await load("theme-editor.tsx");
const artwork = await load("artwork-editor.tsx");
const artClient = await load("theme-artwork-client.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);

const HASH = `sha256:${"a".repeat(64)}`;
const FILLED = `theme: event
label: Event
artwork:
  harbour:
    image: ${HASH}
    format: svg
    label: Harbour
    family: background
  streak: null
`;
const EMPTY = "theme: event\nlabel: Event\n";

const draft = (text, extra = {}) => ({
  text,
  apply: () => {},
  status: "saved",
  documentId: "11111111-1111-4111-8111-111111111111",
  editable: true,
  mayEdit: true,
  reveal: () => {},
  ...extra,
});

function draw(element, view = {}, value = data.FIXTURE_DESIGN_DATA) {
  return renderToStaticMarkup(
    createElement(
      data.DesignDataProvider,
      { value },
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
            ...view,
          },
        },
        createElement(TooltipProvider, null, element),
      ),
    ),
  );
}
const page = (text, extra, view) =>
  draw(
    createElement(editor.ThemeEditor, {
      name: "Event",
      draft: draft(text, extra),
    }),
    view,
  );

test("a draft's artwork is drawn from its text, with pieces and a retired one marked", () => {
  const html = page(FILLED);
  assert.match(html, /data-artwork-section/);
  assert.match(html, /data-artwork="harbour"/);
  assert.match(
    html,
    new RegExp(`theme-artwork\\?image=sha256%3A${"a".repeat(64)}`),
  );
  assert.match(html, /data-artwork="streak"[^>]*data-retired/);
  assert.match(html, />Retired</);
  // A piece the text already holds as null has no mapping to bring back: no Undo to offer.
  assert.doesNotMatch(html, /Undo retire/);
  assert.match(html, /Replace picture/);
  assert.match(html, /Add artwork/);
});

test("a draft with no artwork shows the empty state with its Add control", () => {
  const html = page(EMPTY);
  assert.match(html, /No artwork in this theme yet/);
  assert.match(html, /data-action="add-artwork"/);
});

/** One tab panel of the draft's page, up to the next panel. */
const panelOf = (html, name) => {
  const at = html.indexOf(`data-system-panel="${name}"`);
  assert.ok(at > 0, `the ${name} panel is drawn`);
  const next = html.indexOf('data-system-panel="', at + 1);
  return html.slice(at, next < 0 ? undefined : next);
};

test("DG-619: a draft that sets nothing says so on Colours alone, so no tab shows two empty states", () => {
  const html = page(EMPTY);
  assert.equal(html.match(/data-theme-follows=""/g)?.length, 1);
  assert.match(panelOf(html, "colours"), /data-theme-follows=""/);
  assert.match(panelOf(html, "colours"), /Override the accent/);
  // The note leaves with its tab: Artwork has its own empty state and nothing of the colours'.
  const artworkPanel = panelOf(html, "artwork");
  assert.equal(artworkPanel.match(/data-design-empty=""/g)?.length, 1);
  assert.match(artworkPanel, /No artwork in this theme yet/);
  assert.equal(html.match(/data-design-empty=""/g)?.length, 2);
  // Nothing stands above the tabs, where every tab would show it.
  assert.doesNotMatch(
    html.slice(0, html.indexOf("data-system-panel=")),
    /data-design-empty/,
  );
});

test("a phone draws no editing control and says where to change artwork", () => {
  const html = page(FILLED, { editable: true }, { phone: true });
  assert.match(html, /data-artwork-section/);
  assert.doesNotMatch(html, /data-action="add-artwork"/);
  assert.doesNotMatch(html, /Replace picture/);
  assert.doesNotMatch(html, />Retire</);
  assert.match(html, /Change artwork on a larger screen/);
  // The draft note is for people who can change the draft here.
  assert.doesNotMatch(html, /Changes here are a draft/);
});

test("a reader of the draft sees the artwork with no control and a reason", () => {
  const html = page(
    FILLED,
    { editable: false, mayEdit: false },
    {
      canEdit: false,
    },
  );
  assert.match(html, /data-artwork="harbour"/);
  assert.doesNotMatch(html, /data-action="add-artwork"/);
  assert.doesNotMatch(html, /Replace picture/);
  assert.match(html, /Only this draft’s editors change artwork\./);
});

test("a text that does not parse says so instead of drawing pieces", () => {
  const html = page("theme: [unclosed\n  x: 1\n");
  assert.doesNotMatch(html, /data-artwork="/);
  // The artwork section itself, handed text it cannot read, claims nothing and offers no Add.
  const section = draw(
    createElement(artwork.ThemeDraftArtwork, {
      text: "theme: [unclosed\n  x: 1\n",
      target: { text: () => "", apply: () => {}, documentId: "d" },
      editable: true,
      label: "Event",
    }),
  );
  assert.match(section, /data-artwork-unreadable/);
  assert.doesNotMatch(section, /data-action="add-artwork"/);
  assert.doesNotMatch(section, /No artwork in this theme yet/);
});

test("unreadable text: Source for an editor, one neutral sentence for a reader, nothing on a phone", () => {
  const text = "theme: [unclosed\n  x: 1\n";
  const section = (extra) =>
    draw(
      createElement(artwork.ThemeDraftArtwork, {
        text,
        target: { text: () => "", apply: () => {}, documentId: "d" },
        label: "Event",
        onOpenSource: () => {},
        ...extra,
      }),
      { phone: Boolean(extra.phone) },
    );
  const editorHtml = section({ editable: true });
  assert.match(editorHtml, /Fix it in Source/);
  assert.match(editorHtml, /Open in Source/);
  assert.doesNotMatch(editorHtml, /Nothing was changed/);
  const reader = section({ editable: false });
  assert.match(reader, /data-artwork-unreadable/);
  assert.match(reader, /cannot be read from its text/);
  assert.doesNotMatch(reader, /Open in Source|Fix it in Source/);
  const phone = section({ editable: false, phone: true });
  assert.doesNotMatch(phone, /data-artwork-unreadable/);
  assert.doesNotMatch(phone, /Open in Source/);
  assert.match(phone, /Change artwork on a larger screen/);
});

test("the document design editor's colour row shows a long stored value in full", async () => {
  const model = await load("document-design-editor.tsx");
  const value = "oklch(0.623 0.188 259.81)";
  const base = data.FIXTURE_DESIGN_DATA;
  const first = base.documentDesigns[0];
  const html = draw(
    createElement(model.DocumentDesignEditor, { name: first.name }),
    { state: "filled", canEdit: true, phone: false },
    {
      ...base,
      documentDesigns: [
        {
          ...first,
          overrides: { colours: { "brand.accent": value } },
        },
      ],
    },
  );
  assert.ok(
    html.includes(`value="${value}"`),
    "the stored value is the field's value",
  );
  const width = html.match(
    /style="width:min\(calc\((\d+)ch \+ 2\.25rem\), 100%\)"/g,
  );
  assert.ok(width && width.length > 0, "the field sizes itself to its value");
  assert.ok(
    width.some((w) => Number(w.match(/\((\d+)ch/)[1]) >= value.length),
    width.join(" "),
  );
});

test("an artwork written as a list is a Source-only state, with no Add and no empty state", () => {
  const html = page("theme: event\nlabel: Event\nartwork: [wave]\n");
  assert.match(html, /data-artwork-source-only/);
  assert.match(html, /Open in Source/);
  assert.doesNotMatch(html, /data-action="add-artwork"/);
  assert.doesNotMatch(html, /No artwork in this theme yet/);
});

test("a card names its picture's format, not a default family; a retired one reads as words", () => {
  const html = page(FILLED);
  assert.match(html, /SVG picture/);
  assert.doesNotMatch(html, />background</);
  // `streak: null` names no label: it reads as "Streak", never the slug, and says where to restore.
  assert.match(html, />Streak</);
  assert.doesNotMatch(html, />streak</);
  assert.match(html, /Restore it in Source/);
  assert.match(html, /data-open-source/);
});

test("a piece retired earlier in the page's life still offers Undo after the section remounts", () => {
  const doc = "22222222-2222-4222-8222-222222222222";
  artClient.retiredMemoryOf(doc).set("streak", {
    image: HASH,
    format: "svg",
    label: "Streak",
  });
  const html = page(FILLED, { documentId: doc });
  assert.match(html, /Undo retire/);
  // Another draft has no such memory.
  assert.doesNotMatch(page(FILLED), /Undo retire/);
});

test("the Source-only state offers Source to an editor, and a neutral sentence to a reader", () => {
  const text = "theme: event\nlabel: Event\nartwork: [wave]\n";
  const editorHtml = page(text);
  assert.match(editorHtml, /Change it in Source/);
  assert.match(editorHtml, /Open in Source/);
  assert.doesNotMatch(editorHtml, /Nothing was changed/);
  const reader = page(
    text,
    { editable: false, mayEdit: false },
    { canEdit: false },
  );
  assert.match(reader, /data-artwork-source-only/);
  assert.match(reader, /cannot list/);
  assert.doesNotMatch(reader, /Open in Source|Change it in Source/);
  const phone = page(text, { editable: true }, { phone: true });
  assert.doesNotMatch(phone, /data-artwork-source-only/);
  assert.doesNotMatch(phone, /Open in Source/);
  assert.match(phone, /Change artwork on a larger screen/);
});

test("a colour field fits a stored oklch value, capped at its column", async () => {
  const model = await load("design-fixtures.ts");
  const value = "oklch(0.3 0.05 250)";
  const html = draw(
    createElement(editor.SchemeField, {
      role: model.ROLES[0],
      scheme: "light",
      value,
      provenance: null,
      overridden: false,
      surfaces: {},
      swatches: [],
      editable: true,
      onEdit: () => true,
      onFieldDone: () => {},
    }),
  );
  assert.match(html, new RegExp(`value="${value.replace(/[()]/g, "\\$&")}"`));
  const width = html.match(
    /style="width:min\(calc\((\d+)ch \+ 2\.25rem\), 100%\)"/,
  );
  assert.ok(width, "the field sizes itself to its value");
  assert.ok(Number(width[1]) >= value.length);
});

test("the retire confirmation says only what is true about undo", () => {
  const source = readFileSync(
    new URL("../../src/design/artwork-editor.tsx", import.meta.url),
    "utf8",
  );
  const dialog = source.slice(source.lastIndexOf("<AlertDialogDescription>"));
  assert.match(dialog, /until you reload the page/);
  assert.match(dialog, /restore it in\s+Source/);
  assert.doesNotMatch(dialog, /flagged/);
});

test("hosted Atlas's Artwork route draws the real theme read only, never a local draft", () => {
  const hostedData = {
    ...data.FIXTURE_DESIGN_DATA,
    artworkDraftTheme: undefined,
  };
  const html = draw(
    createElement(artwork.ArtworkDraftEditor, { name: "corporate" }),
    { embedded: false },
    hostedData,
  );
  assert.match(html, /data-surface="artwork-editor"/);
  assert.doesNotMatch(html, /Add artwork/);
  assert.doesNotMatch(html, /Replace picture/);
  assert.match(html, /read-only/);
  // The prototype keeps its approved editing screen.
  const proto = draw(
    createElement(artwork.ArtworkDraftEditor, { name: "corporate" }),
    { embedded: false },
  );
  assert.match(proto, /Add artwork/);
});

test("the phone artwork page does not show the draft note", () => {
  const html = draw(
    createElement(artwork.ArtworkDraftEditor, { name: "corporate" }),
    { phone: true, embedded: false },
  );
  assert.doesNotMatch(html, /Changes here are a draft/);
  assert.match(html, /Change artwork on a larger screen/);
});
