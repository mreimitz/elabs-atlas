// DG-605: the Artwork and Logos pages and the overview Logos block, rendered on the server.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  artworkPart,
  logosPart,
} from "../../server/managed/design-system-artwork-logos.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const artworkPage = await load("system-artwork-page.tsx");
const logosPage = await load("system-logos-page.tsx");
const overviewLogos = await load("system-overview-logos.tsx");
const model = await load("system-artwork-logos-model.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);

const hash = (c) => `sha256:${c.repeat(64)}`;
const effective = {
  logos: { primary: "mark", inverse: "mark-dark" },
  artwork: {
    mark: { image: hash("a"), format: "svg", kind: "logo", tone: "light" },
    "mark-dark": {
      image: hash("b"),
      format: "png",
      kind: "logo",
      tone: "dark",
    },
    arcs: {
      image: hash("c"),
      format: "svg",
      kind: "element",
      anchor: "top-right",
      bleed: true,
      tone: "any",
    },
    lines: { image: hash("d"), format: "svg", kind: "element", tone: "light" },
  },
};
const doc = (n, kind = "document") => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  kind,
  title: `Asset ${n}`,
});
const art = artworkPart(effective, {
  usage: { arcs: [doc(1), doc(2), doc(3, "document-design")] },
  authors: { ["c".repeat(64)]: { id: "u1", name: "Luca Brunner" } },
  colours: { ["c".repeat(64)]: { followsTheme: false, swatches: ["#1a6baa"] } },
});
// Usage not measured (a partial read): no piece says "Not used yet".
const unmeasured = artworkPart(effective);

const render = (element) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, element));

test("Artwork: groups by kind, usage on every card, a ground switch and a search", () => {
  const markup = render(
    createElement(artworkPage.SystemArtworkPage, { part: art }),
  );
  assert.match(markup, /data-artwork-kind="logo"/);
  assert.match(markup, /data-artwork-kind="element"/);
  assert.equal((markup.match(/data-artwork-card=/g) ?? []).length, 4);
  assert.match(markup, /Used by 3 assets/);
  assert.match(markup, /Not used yet/);
  assert.match(markup, /aria-label="Find artwork"/);
  assert.match(markup, /data-ground-switch="light"/);
  // Phase A review: a toggle keeps one name and says its state through aria-pressed only.
  assert.match(
    markup,
    /aria-label="Dark ground"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*aria-label="Dark ground"/,
  );
});

test("Artwork: the dark ground draws every card on the dark plate", () => {
  const markup = render(
    createElement(artworkPage.SystemArtworkPage, {
      part: art,
      initialGround: "dark",
    }),
  );
  assert.match(markup, /data-ground-switch="dark"/);
  assert.match(
    markup,
    /aria-label="Dark ground"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Dark ground"/,
  );
  assert.doesNotMatch(markup, /Show on light ground/);
  assert.equal((markup.match(/data-artwork-ground="dark"/g) ?? []).length, 4);
});

test("Artwork: the detail drawer shows both grounds, anchoring, colours, usage and the author", () => {
  const markup = render(
    createElement(artworkPage.SystemArtworkPage, {
      part: art,
      initialSelected: "arcs",
    }),
  );
  assert.match(markup, /data-artwork-detail="arcs"/);
  assert.match(markup, /data-artwork-ground="dark"/);
  assert.match(markup, /data-artwork-ground="light"/);
  assert.match(markup, /Top right · bleeds off/);
  assert.match(markup, /aria-label="#1a6baa"/);
  // Phase A review: the swatch colour travels as a CSS variable, never an inline background.
  assert.match(markup, /--swatch:#1a6baa/);
  // Checked on the swatches themselves: the library's transition classes and the author's
  // avatar name background-color too.
  const swatches = markup.match(/<[^>]*--swatch:[^>]*>/g) ?? [];
  assert.ok(swatches.length > 0);
  for (const swatch of swatches) assert.doesNotMatch(swatch, /background/);
  assert.match(markup, /2 documents and 1 document design/);
  assert.match(
    markup,
    /href="#m\/doc\/00000000-0000-4000-8000-000000000001"[^>]*>Asset 1</,
  );
  assert.match(markup, /Luca Brunner/);
  assert.match(markup, /download="arcs\.svg"/);
  // The drawer's copy is a bare icon button whose name is its tooltip; no new accent.
  assert.match(markup, /aria-label="Copy reference"/);
});

test("Artwork: values the server could not measure hide their rows, never a made-up zero", () => {
  const cards = render(
    createElement(artworkPage.SystemArtworkPage, { part: unmeasured }),
  );
  assert.doesNotMatch(cards, /Not used yet/);
  assert.doesNotMatch(cards, /Used by/);
  const drawer = render(
    createElement(artworkPage.SystemArtworkPage, {
      part: unmeasured,
      initialSelected: "arcs",
    }),
  );
  assert.match(drawer, /data-artwork-detail="arcs"/);
  assert.doesNotMatch(drawer, />Colours</);
  assert.doesNotMatch(drawer, />Used by</);
  assert.doesNotMatch(drawer, />Added by</);
});

test("Artwork: the add control shows only with a handler, as a bare icon button", () => {
  const reader = render(
    createElement(artworkPage.SystemArtworkPage, { part: art }),
  );
  assert.doesNotMatch(reader, /aria-label="Add artwork"/);
  assert.doesNotMatch(reader, /data-artwork-upload/);
  const owner = render(
    createElement(artworkPage.SystemArtworkPage, {
      part: art,
      onAdd: async () => {},
    }),
  );
  assert.match(owner, /aria-label="Add artwork"/);
  assert.match(owner, /data-artwork-upload=""/);
});

test("Artwork: the catalog's design pieces are one more kind group, with no usage, colours or copy", () => {
  const catalog = model.catalogArtworkGroup([
    {
      id: "cover-a",
      label: "Cover, harbour",
      src: "/art/cover-a.svg",
      kind: "Cover",
    },
    {
      id: "band",
      label: "Band",
      src: "/art/band.png",
      kind: "Band",
      ground: "light",
    },
    { id: "hidden", label: "No picture", src: "", kind: "Wash" },
  ]);
  assert.equal(catalog.kind, "catalog");
  assert.equal(catalog.count, 2, "a piece without a picture is not listed");
  assert.deepEqual(catalog.pieces[1].download, {
    url: "/art/band.png",
    filename: "band.png",
  });
  assert.equal(catalog.pieces[1].grounds.dark.shown, false);
  assert.equal(model.decorationSnippet(catalog.pieces[0]), null);
  assert.equal(
    model.decorationSnippet({ id: "arcs" }),
    '::decoration{ref="design/arcs"}',
  );
  assert.equal(model.catalogArtworkGroup([]), null);
  const page = render(
    createElement(artworkPage.SystemArtworkPage, { part: art, catalog }),
  );
  assert.match(page, /data-artwork-kind="catalog"/);
  assert.equal((page.match(/data-artwork-card=/g) ?? []).length, 6);
  // A system with no artwork of its own still lists the catalog's pieces.
  const onlyCatalog = render(
    createElement(artworkPage.SystemArtworkPage, {
      part: artworkPart({}),
      catalog,
      initialSelected: "catalog:cover-a",
    }),
  );
  assert.doesNotMatch(onlyCatalog, /No artwork yet/);
  assert.match(onlyCatalog, /data-artwork-detail="catalog:cover-a"/);
  assert.doesNotMatch(onlyCatalog, /aria-label="Copy reference"/);
});

test("Artwork: a catalog piece whose slug the system's theme already shows is left out of the Catalog group", () => {
  const pieces = [
    { id: "arcs", label: "Arcs", src: "/art/arcs.svg", kind: "Line art" },
    {
      id: "cover-a",
      label: "Cover, harbour",
      src: "/art/cover-a.svg",
      kind: "Cover",
    },
    { id: "lines", label: "Lines", src: "/art/lines.svg", kind: "Line art" },
  ];
  // The theme's part lists `arcs` and `lines` (and two logos); the catalog keeps only `cover-a`.
  const catalog = model.catalogArtworkGroup(pieces, art.kinds);
  assert.deepEqual(
    catalog.pieces.map((piece) => piece.id),
    ["catalog:cover-a"],
  );
  assert.equal(catalog.count, 1);
  // Every catalog piece the theme shows: no group at all, never an empty one.
  assert.equal(
    model.catalogArtworkGroup(
      pieces.filter((p) => p.id !== "cover-a"),
      art.kinds,
    ),
    null,
  );
  // Without a theme part (the built-in system) every catalog piece stays.
  assert.equal(model.catalogArtworkGroup(pieces).count, 3);
  // On the page each picture appears once: the theme's four cards and the one catalog card.
  const page = render(
    createElement(artworkPage.SystemArtworkPage, { part: art, catalog }),
  );
  assert.equal((page.match(/data-artwork-card=/g) ?? []).length, 5);
  assert.doesNotMatch(page, /data-artwork-card="catalog:arcs"/);
  assert.doesNotMatch(page, /data-artwork-card="catalog:lines"/);
});

test("usageLabel and usageDetail: null for unmeasured usage, kinds only for named assets", () => {
  assert.equal(model.usageLabel(null), null);
  assert.equal(model.usageDetail(null), null);
  assert.equal(model.usageLabel({ count: 0, assets: [] }), "Not used yet");
  assert.equal(
    model.usageLabel({ count: 1, assets: [doc(1)] }),
    "Used by 1 asset",
  );
  assert.equal(
    model.usageDetail({ count: 9, assets: [doc(1), doc(2)] }),
    "9 assets",
  );
  assert.equal(
    model.usageDetail({
      count: 2,
      assets: [doc(1), doc(2, "document-design")],
    }),
    "1 document and 1 document design",
  );
});

test("Artwork: no pieces is an empty state, not an empty grid", () => {
  const markup = render(
    createElement(artworkPage.SystemArtworkPage, {
      part: artworkPart({}),
    }),
  );
  assert.match(markup, /No artwork yet/);
  assert.doesNotMatch(markup, /data-artwork-card/);
});

test("filterArtwork: search matches label and id, kind narrows, empty groups drop", () => {
  const all = art.kinds;
  assert.deepEqual(
    model
      .filterArtwork(all, { query: "ARC", kind: null })
      .flatMap((g) => g.pieces.map((p) => p.id)),
    ["arcs"],
  );
  assert.deepEqual(
    model.filterArtwork(all, { query: "", kind: "logo" }).map((g) => g.kind),
    ["logo"],
  );
  assert.deepEqual(model.filterArtwork(all, { query: "zzz", kind: null }), []);
});

test("groundNote: a light-only piece warns about dark grounds", () => {
  const lines = art.kinds[1].pieces.find((p) => p.id === "lines");
  assert.match(model.groundNote(lines), /dark ground it can disappear/);
});

test("Logos: a variant per ground, clear space, sizes and downloads", () => {
  const markup = render(
    createElement(logosPage.SystemLogosPage, { part: logosPart(effective) }),
  );
  assert.match(markup, /data-logo-variant="light"/);
  assert.match(markup, /data-logo-variant="dark"/);
  assert.match(markup, /data-logo-clear-space/);
  assert.match(markup, /data-logo-sizes/);
  assert.match(markup, /download="mark\.svg"/);
  assert.match(markup, /download="mark-dark\.png"/);
  assert.match(markup, /Never smaller than 64 px wide/);
});

test("Logos: upload controls exist only with an upload handler", () => {
  const part = logosPart(effective);
  const reader = render(createElement(logosPage.SystemLogosPage, { part }));
  assert.doesNotMatch(reader, /data-logo-upload/);
  const owner = render(
    createElement(logosPage.SystemLogosPage, {
      part,
      onUpload: async () => {},
    }),
  );
  assert.match(owner, /data-logo-upload="light"/);
  assert.match(owner, /data-logo-upload="dark"/);
});

test("Logos: a missing variant says so and offers its upload; nothing at all is an empty state for a reader", () => {
  const onlyLight = logosPart({
    logos: { primary: "mark" },
    artwork: { mark: effective.artwork.mark },
  });
  const markup = render(
    createElement(logosPage.SystemLogosPage, {
      part: onlyLight,
      onUpload: async () => {},
    }),
  );
  assert.match(markup, /No logo for dark backgrounds yet/);
  assert.match(markup, /Upload a dark logo/);
  const none = render(
    createElement(logosPage.SystemLogosPage, { part: logosPart({}) }),
  );
  assert.match(none, /No logos yet/);
});

test("Overview Logos block: light and dark logo on their grounds with a link to the page", () => {
  const part = logosPart(effective);
  const markup = render(
    createElement(overviewLogos.SystemOverviewLogos, {
      light: part.light,
      dark: part.dark,
      href: "#m/design/corporate/logos",
    }),
  );
  assert.match(markup, /data-ground="light"/);
  assert.match(markup, /data-ground="dark"/);
  assert.match(markup, /href="#m\/design\/corporate\/logos"/);
  // The URL carries a "?", so compare it as text, not as a pattern.
  assert.ok(markup.includes(`src="${part.dark.url}"`));
  const empty = render(
    createElement(overviewLogos.SystemOverviewLogos, {
      light: null,
      dark: null,
      href: "#x",
    }),
  );
  assert.match(empty, /No logos yet/);
});

// Phase A review: a lone logo serving any ground left the dark slot empty on the Logos page and
// the overview while Health said a dark logo was set.
test("a lone logo serving any ground shows on both grounds of the Logos page and the overview", () => {
  const part = logosPart({
    logos: { primary: "stamp" },
    artwork: {
      stamp: { image: hash("e"), format: "svg", kind: "logo", tone: "any" },
    },
  });
  const page = render(createElement(logosPage.SystemLogosPage, { part }));
  assert.doesNotMatch(page, /No logo for dark backgrounds yet/);
  assert.doesNotMatch(page, /No logo for light backgrounds yet/);
  // One logo, one state: "serves both grounds" shows once, under the light slot.
  assert.equal((page.match(/serves both grounds/g) ?? []).length, 1);
  const [light, dark] = page.split('data-logo-variant="dark"');
  assert.match(light, /serves both grounds/);
  assert.doesNotMatch(dark, /serves both grounds/);
  const block = render(
    createElement(overviewLogos.SystemOverviewLogos, {
      light: part.light,
      dark: part.dark,
      href: "#x",
    }),
  );
  assert.equal((block.match(/<img/g) ?? []).length, 2);
  assert.doesNotMatch(block, /No dark logo/);
});

test("Logos: a logo serving any ground that fills only the dark slot says so under the dark slot", () => {
  const part = logosPart({
    logos: { primary: "mark" },
    artwork: {
      mark: { image: hash("a"), format: "svg", kind: "logo", tone: "light" },
      stamp: { image: hash("e"), format: "svg", kind: "logo", tone: "any" },
    },
  });
  assert.equal(part.light.id, "mark");
  assert.equal(part.dark.id, "stamp");
  const page = render(createElement(logosPage.SystemLogosPage, { part }));
  assert.equal((page.match(/serves both grounds/g) ?? []).length, 1);
  const [light, dark] = page.split('data-logo-variant="dark"');
  assert.doesNotMatch(light, /serves both grounds/);
  assert.match(dark, /serves both grounds/);
});

test("Artwork: a panel draws at its share flush to its side, a mirrored piece is mirrored, as the Design tiles do", () => {
  const catalog = model.catalogArtworkGroup([
    {
      id: "slide-contrail-top",
      label: "Contrail",
      src: "/art/contrail.svg",
      kind: "Line art",
      anchor: "top-right",
      panelShare: 0.4,
      mirrored: true,
    },
    {
      id: "slide-wash-left",
      label: "Wash",
      src: "/art/wash.svg",
      kind: "Wash",
      anchor: "top-left",
      panelShare: 0.3,
    },
    { id: "plain", label: "Plain", src: "/art/plain.svg", kind: "Divider" },
  ]);
  const page = render(
    createElement(artworkPage.SystemArtworkPage, {
      part: artworkPart({}),
      catalog,
    }),
  );
  const card = (id) =>
    page.split(`data-artwork-card="catalog:${id}"`)[1].split("</button>")[0];
  const contrail = card("slide-contrail-top");
  assert.match(contrail, /width:40%/);
  assert.match(contrail, /right-0/);
  assert.match(contrail, /-scale-x-100/);
  const wash = card("slide-wash-left");
  assert.match(wash, /width:30%/);
  assert.match(wash, /left-0/);
  assert.match(wash, /object-left-top/);
  assert.doesNotMatch(wash, /-scale-x-100/);
  assert.doesNotMatch(card("plain"), /width:\d+%|-scale-x-100/);
});

test("Artwork: a non-corporate system draws its grounds from its own theme's surface roles", () => {
  const catalog = model.catalogArtworkGroup([
    { id: "plain", label: "Plain", src: "/art/plain.svg", kind: "Divider" },
  ]);
  const page = (theme) =>
    render(
      createElement(artworkPage.SystemArtworkPage, {
        part: artworkPart({}),
        catalog,
        theme,
        initialGround: "dark",
      }),
    );
  // The fixture's base theme: surface-dark #262626; corporate overrides it with #19416C.
  const own = page("base");
  assert.match(own, /data-artwork-ground="dark"/);
  assert.match(own, /background:#262626/);
  assert.doesNotMatch(own, /#19416C/i);
  // No theme named: the corporate default, as the Design overview's tiles draw.
  assert.match(page(undefined), /background:#19416C/);
  // A theme the data does not hold draws corporate, never every role's black fallback.
  const unknown = page("no-such-theme");
  assert.match(unknown, /background:#19416C/);
  assert.doesNotMatch(unknown, /background:#000000/);
});
