/**
 * DG-283: the surfaces wired to the shared link layer, drawn in jsdom at `https://atlas.test/`.
 *
 * - Acceptance 1: in the document reading view (`DocumentationMarkdown`), story captions, a
 *   diagram detail card's docs link and a whitepaper call to action, a full-address and a
 *   hash-route Atlas link carry no `target`, so a plain click stays in this window (jsdom follows
 *   no link; the walk's `atlasLinksWalk` proves the tab), and Ctrl/Cmd-click is left to the
 *   browser.
 * - Acceptance 2: an outside link opens a new browser tab with `rel="noopener noreferrer"`.
 * - Acceptance 3: the authored address is the link's `href`, unchanged.
 * - Acceptance 4: the globe on outside links and the Atlas icon on Atlas links, decorative.
 * - An in-page anchor (`#steps`) stays the plain link that scrolls to its heading.
 * - A plain http(s) link the layer leaves alone (a same-origin file) keeps its new browser tab.
 * - A project page's links and a document hero's links (a figure surface) follow the same rule.
 * - DG-311: a product's link facts too, showing the site's name; a fact that is no link is text.
 *   Project links take https only and the walk runs on http, so the project page's Atlas case is
 *   proved here, at `https://atlas.test/`.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ORIGIN, links, server, window } from "./helpers/links-dom.mjs";

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const surfaces = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/link-surfaces-entry.ts`,
);
const {
  DocumentationMarkdown,
  StoryMarkdown,
  DetailsCardBody,
  WhitepaperBlock,
  ProjectLinkList,
  ProjectAssetLink,
  ProjectPictureTile,
  ProductFacts,
  DocumentHero,
  IncludeProvenance,
  provideLinkLayer,
  LayerLink,
} = surfaces;

const DOC = "00000000-0000-4000-8000-00000000a283";
const FULL = `${ORIGIN}/#m/doc/${DOC}`;
const HASH = `#m/doc/${DOC}`;
const OUTSIDE = "https://example.com/guide";

// No document read answers: the Atlas icon stays the generic one, which is enough here.
links.configureManaged({
  client: {
    getDocument: () => new Promise(() => {}),
    getPublishedDocument: () => new Promise(() => {}),
  },
});

let mounted = [];
async function mount(element) {
  const container = window.document.createElement("div");
  window.document.body.append(container);
  const reactRoot = createRoot(container);
  await act(async () => reactRoot.render(element));
  mounted.push({ container, reactRoot });
  return container;
}
afterEach(async () => {
  for (const { container, reactRoot } of mounted) {
    await act(async () => reactRoot.unmount());
    container.remove();
  }
  mounted = [];
  window.location.hash = "";
});
after(() => server.close());

/** Clicks `anchor`; answers whether the browser would have followed it itself. */
function click(anchor, init = {}) {
  const event = new window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });
  // jsdom follows no link; a click the page leaves alone is the browser's to follow.
  const followedByBrowser = anchor.dispatchEvent(event);
  return followedByBrowser;
}
const linkNamed = (container, name) =>
  [...container.querySelectorAll("a")].find(
    (anchor) => anchor.textContent.trim() === name,
  );

/** The shared assertions for one surface's three links. */
function assertLinks(container, label) {
  const full = linkNamed(container, "Full");
  const hash = linkNamed(container, "Hash");
  const outside = linkNamed(container, "Outside");
  assert.ok(full && hash && outside, `${label}: three links drawn`);

  for (const anchor of [full, hash]) {
    assert.equal(anchor.getAttribute("target"), null, `${label}: no new tab`);
    assert.equal(anchor.dataset.linkKind, "atlas", `${label}: an Atlas link`);
    assert.equal(
      anchor
        .querySelector('[data-slot="link-icon"]')
        ?.getAttribute("aria-hidden"),
      "true",
      `${label}: the Atlas icon, decorative`,
    );
  }
  assert.equal(full.getAttribute("href"), FULL, `${label}: address as written`);
  assert.equal(hash.getAttribute("href"), HASH, `${label}: hash as written`);

  // A plain click on either is followed in this window: the page is this one, so the browser's
  // own hash change does it (nothing prevented, no new tab); the app's router opens the tab.
  window.location.hash = "#home";
  assert.equal(click(full), true, `${label}: full address left to the window`);
  assert.equal(click(hash), true, `${label}: hash route left to the window`);
  // Ctrl/Cmd-click stays the browser's (a new tab): nothing prevented, hash unchanged.
  window.location.hash = "#home";
  assert.equal(click(full, { metaKey: true }), true);
  assert.equal(click(full, { ctrlKey: true }), true);

  assert.equal(outside.getAttribute("target"), "_blank", `${label}: new tab`);
  assert.equal(outside.getAttribute("rel"), "noopener noreferrer");
  assert.equal(outside.getAttribute("href"), OUTSIDE);
  assert.equal(
    outside.querySelector('[data-slot="link-icon"]')?.dataset.linkIcon,
    "outside",
    `${label}: the globe`,
  );
}

test("document reading view: Atlas links stay in the window, outside links open a tab", async () => {
  const container = await mount(
    h(DocumentationMarkdown, {
      text: `[Full](${FULL}) [Hash](${HASH}) [Outside](${OUTSIDE})\n\n### Steps\n\n[Anchor](#steps) [File](${ORIGIN}/api/v1/files/a.pdf) [Index](${ORIGIN}/index.html${HASH})`,
      variant: "document",
    }),
  );
  assertLinks(container, "reading view");
  const anchor = linkNamed(container, "Anchor");
  assert.equal(anchor.querySelector('[data-slot="link-icon"]'), null);
  assert.equal(click(anchor), false, "an in-page anchor scrolls, as before");
  const file = linkNamed(container, "File");
  assert.equal(file.getAttribute("target"), "_blank");
  assert.equal(file.getAttribute("rel"), "noopener noreferrer");
  assert.equal(file.querySelector('[data-slot="link-icon"]'), null);
  // Another app address of this Atlas: the layer opens the route itself, in this window.
  const index = linkNamed(container, "Index");
  window.location.hash = "#home";
  assert.equal(click(index), false, "the layer follows it, not the browser");
  assert.equal(
    window.location.hash,
    HASH,
    "the route's hash set in this window",
  );
});

test("story captions: Atlas links stay in the window, outside links open a tab", async () => {
  const container = await mount(
    h(StoryMarkdown, {
      text: `[Full](${FULL}) [Hash](${HASH}) [Outside](${OUTSIDE})`,
    }),
  );
  assertLinks(container, "story caption");
});

const details = (docs) => ({
  kind: "custom",
  name: "Gateway",
  eyebrow: "Service",
  icon: "",
  badges: [],
  docs,
  docsUnverified: false,
});

test("diagram detail card: an Atlas docs link stays in the window without the new-tab note", async () => {
  const container = await mount(
    h(DetailsCardBody, { details: details(FULL), titleId: "t" }),
  );
  const link = container.querySelector('a[data-link-kind="atlas"]');
  assert.ok(link, "the docs link is the layer's Atlas link");
  assert.equal(link.getAttribute("target"), null);
  assert.equal(link.getAttribute("href"), FULL);
  assert.equal(link.textContent.includes("opens in a new tab"), false);
  assert.equal(click(link), true, "followed in this window");
});

test("diagram detail card: an outside docs link opens a tab and keeps its new-tab note", async () => {
  const container = await mount(
    h(DetailsCardBody, { details: details(OUTSIDE), titleId: "t" }),
  );
  const link = container.querySelector('a[data-link-kind="outside"]');
  assert.ok(link);
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noopener noreferrer");
  assert.ok(link.textContent.includes("(opens in a new tab)"));
});

test("whitepaper call to action: an Atlas address stays in the window, an outside one opens a tab", async () => {
  const cta = (href) =>
    h(WhitepaperBlock, {
      name: "cta",
      attributes: { title: "More", label: "Go", href },
      decode: false,
    });
  const atlas = (await mount(cta(FULL))).querySelector("a.atlas-cta__button");
  assert.equal(atlas.getAttribute("target"), null);
  assert.equal(atlas.getAttribute("href"), FULL);
  assert.equal(click(atlas), true, "followed in this window");
  const outside = (await mount(cta(OUTSIDE))).querySelector(
    "a.atlas-cta__button",
  );
  assert.equal(outside.getAttribute("target"), "_blank");
  assert.equal(outside.getAttribute("rel"), "noopener noreferrer");
});

test("published view (no link layer): the call to action keeps a new tab for an Atlas address", async () => {
  provideLinkLayer(null);
  try {
    const button = (
      await mount(
        h(WhitepaperBlock, {
          name: "cta",
          attributes: { title: "More", label: "Go", href: FULL },
          decode: false,
        }),
      )
    ).querySelector("a.atlas-cta__button");
    assert.equal(button.getAttribute("href"), FULL);
    assert.equal(button.getAttribute("target"), "_blank");
    assert.equal(button.getAttribute("rel"), "noopener noreferrer");
    assert.equal(click(button), true, "the browser follows it, as before");
  } finally {
    provideLinkLayer(LayerLink);
  }
});

test("published view (no link layer): captions and documents keep ordinary links", async () => {
  provideLinkLayer(null);
  try {
    const caption = await mount(
      h(StoryMarkdown, { text: `[Home](#home) and [Outside](${OUTSIDE})` }),
    );
    assert.equal(
      caption.querySelector('a[href="#home"]'),
      null,
      "a hash route in a caption stays text",
    );
    assert.ok(caption.textContent.includes("Home"));
    const documentation = await mount(
      h(DocumentationMarkdown, {
        text: `[Outside](${OUTSIDE})`,
        variant: "document",
      }),
    );
    for (const container of [caption, documentation]) {
      const outside = container.querySelector(`a[href="${OUTSIDE}"]`);
      assert.ok(outside, "the http(s) link is drawn");
      assert.match(outside.getAttribute("class"), /\btext-link\b/, "ProseLink");
      assert.equal(outside.getAttribute("target"), "_blank");
      assert.equal(outside.hasAttribute("data-link-kind"), false);
      assert.equal(outside.querySelector('[data-slot="link-icon"]'), null);
    }
  } finally {
    provideLinkLayer(LayerLink);
  }
});

test("project page links: a same-origin full address and a hash route stay in the window, an outside link opens a tab", async () => {
  const container = await mount(
    h(ProjectLinkList, {
      links: [
        { label: "Full", url: FULL, kind: "docs" },
        { label: "Hash", url: HASH, kind: "docs" },
        { label: "Outside", url: OUTSIDE, kind: "docs" },
      ],
    }),
  );
  assertLinks(container, "project page");
});

test("DG-311: a project page's asset links are the layer's links; a gallery tile is none (owner report 2026-11-03: it opens the lightbox, `picture-lightbox.test.mjs`)", async () => {
  const asset = {
    documentId: DOC,
    kind: "doc",
    title: "Asset",
    status: "ready",
    publicationId: null,
  };
  const container = await mount(
    h(
      "div",
      null,
      h(ProjectAssetLink, { asset }),
      h(ProjectPictureTile, {
        picture: { ...asset, title: "Tile", caption: "Tile", alt: null },
      }),
    ),
  );
  const link = container.querySelector("[data-project-asset]");
  assert.equal(link.getAttribute("href"), HASH);
  assert.equal(link.dataset.linkKind, "atlas", "asset: the layer's link");
  assert.equal(link.getAttribute("target"), null, "asset: no new tab");
  assert.equal(
    link.querySelector('[data-slot="link-icon"]')?.getAttribute("aria-hidden"),
    "true",
    "asset: the type icon in front, decorative",
  );
  const tile = container.querySelector("[data-project-picture]");
  // Outside a lightbox the tile is a plain tile: no link, so no new tab and no layer icon.
  assert.equal(tile.tagName, "DIV");
  assert.equal(tile.closest("a"), null);
  assert.equal(tile.querySelector("a"), null);
  assert.equal(tile.querySelector('[data-slot="link-icon"]'), null);
});

test("DG-311: a product's link facts go through the layer: an Atlas address stays in the window, an outside one opens a tab; a fact that is no link is text", async () => {
  const container = await mount(
    h(ProductFacts, {
      product: {
        name: "Product",
        catalog: null,
        attributes: [
          ["overview", FULL],
          ["website", OUTSIDE],
          ["lifecycle", "Beta"],
        ],
      },
    }),
  );
  const [atlas, outside, ...rest] = container.querySelectorAll("dd a");
  assert.equal(rest.length, 0, "the text fact is no link");
  assert.equal(atlas.getAttribute("href"), FULL, "the address as written");
  assert.equal(atlas.dataset.linkKind, "atlas");
  assert.equal(atlas.getAttribute("target"), null, "no new tab");
  assert.equal(
    atlas.querySelector('[data-slot="link-icon"]')?.getAttribute("aria-hidden"),
    "true",
    "the Atlas icon, decorative",
  );
  window.location.hash = "#home";
  assert.equal(click(atlas), true, "a plain click is left to the window");
  assert.equal(outside.getAttribute("href"), OUTSIDE);
  assert.equal(outside.getAttribute("target"), "_blank");
  assert.equal(outside.getAttribute("rel"), "noopener noreferrer");
  assert.equal(
    outside.querySelector('[data-slot="link-icon"]')?.dataset.linkIcon,
    "outside",
    "the globe",
  );
  assert.match(outside.textContent, /example\.com/, "the site's name");
  assert.match(container.textContent, /Beta/);
});

test("document hero links (a figure surface): Atlas links stay in the window, outside links open a tab", async () => {
  const container = await mount(
    h(DocumentHero, {
      position: "main",
      variant: "editorial",
      align: "left",
      tone: null,
      title: "Hero",
      links: [
        { label: "Full", url: FULL, safe: true },
        { label: "Hash", url: HASH, safe: true },
        { label: "Outside", url: OUTSIDE, safe: true },
      ],
    }),
  );
  assertLinks(container, "document hero");
});

test("an included passage's provenance card keeps a plain Open: no second link card on top of it", async () => {
  // The passage card is already the source's card (title, owner, status and Open), and its own
  // Escape hides it; the layer's hover card would stack a second card on keyboard focus and
  // take that Escape. Its hash route already opens the Atlas tab in this window.
  const container = await mount(
    h(IncludeProvenance, {
      entry: {
        offset: 0,
        directive: "include",
        state: "published",
        target: { documentId: DOC, kind: "doc", title: "Source" },
        part: { documentId: DOC },
      },
    }),
  );
  const open = container.querySelector('[data-slot="include-provenance"] a');
  assert.ok(open, "the card's Open is drawn");
  assert.match(open.getAttribute("href"), /^#/, "a hash route to the source");
  assert.equal(open.getAttribute("target"), null, "no new tab");
  assert.equal(open.hasAttribute("data-link-kind"), false, "not a layer link");
  assert.equal(open.querySelector('[data-slot="link-icon"]'), null);
  assert.equal(container.querySelector('[data-slot="link-lead"]'), null);
  await act(async () => open.focus());
  assert.equal(
    window.document.querySelector('[data-slot="link-hover-card"]'),
    null,
    "focus opens no link card",
  );
});
