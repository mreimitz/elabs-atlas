/**
 * DG-286 M6b: what readers see of an element's `links` (concept §8), drawn in jsdom at
 * `https://atlas.test/` with a fake hosted client.
 *
 * - The compiled node and zone carry `links` as written, and only when there are any.
 * - The node card lists every link in authored order: a web address opens a new browser tab
 *   (`rel="noopener noreferrer"`); an Atlas item opens its hosted route; a story link opens the
 *   diagram presenting (`&present`); a section link names the section. Each has its own icon.
 * - A link the reader may not open is locked: its authored title (or "Atlas item"), a lock and
 *   "Not available to you", no link, and identical for a missing and a forbidden target.
 * - The badge draws up to two icons, then "+N", is labelled with the count, and is left out of
 *   static picture exports. An embedded preview draws no links.
 * - The published viewer's adapter says every Atlas link is unavailable.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { links, server, window } from "./helpers/links-dom.mjs";
import { documentBody, uuid } from "./helpers/managed-ui-fixtures.mjs";

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const root = fileURLToPath(new URL("../../", import.meta.url));
const items = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/element-link-entry.ts`,
);
const {
  ElementLinksSection,
  ElementLinkBadge,
  ELEMENT_LINK_LABELS: L,
  DetailsCardBody,
  CanvasPreviewContext,
  resolveNodeDetails,
  compileText,
  linkHref,
  toHash,
  managedPath,
  viewerLinkAccess,
} = items;
const { ManagedApiError, configureManaged, clearAtlasTargetCache } = links;

const diagramId = uuid(8601);
const docId = uuid(8602);
const refusedId = uuid(8603);
const missingId = uuid(8604);
const documents = new Map([
  [
    diagramId,
    documentBody({ id: diagramId, title: "Checkout flow", kind: "diagram" }),
  ],
  [docId, documentBody({ id: docId, title: "Runbook", kind: "doc" })],
]);
configureManaged({
  client: {
    async getDocument(id) {
      if (id === refusedId)
        throw new ManagedApiError(403, "forbidden", "You may not read this.");
      const document = documents.get(id);
      if (!document) throw new ManagedApiError(404, "not-found", "Not found.");
      return { value: document, etag: '"4"' };
    },
    async getPublishedDocument() {
      throw new ManagedApiError(404, "not-found", "Not found.");
    },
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
  clearAtlasTargetCache();
});
after(() => server.close());

async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    const value = check();
    if (value) return value;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  assert.fail(`timed out waiting for ${what}`);
}

const LINKS = [
  { to: "https://example.com/guide", title: "Vendor guide" },
  { to: `ws/${diagramId}#story`, title: "The checkout story" },
  { to: `ws/${docId}#section:setup`, title: "Setup" },
  { to: `ws/${docId}#part:notes/a/section:method` },
  { to: `ws/${diagramId}` },
  { to: `ws/${refusedId}`, title: "Secret plan" },
  { to: `ws/${missingId}`, title: "Secret plan" },
  { to: `ws/${missingId}` },
  { to: "not a link" },
];

const row = (container, to) =>
  [...container.querySelectorAll("li")].filter(
    (li) => li.getAttribute("data-to") === to,
  );

test("the compiled node and zone carry links as written, only when there are any", () => {
  const compiled = compileText(`diagram: "1"
title: Shop
zones:
  - id: cloud
    title: Cloud
    links: [https://example.com/zone]
    children:
      - id: api
        title: API
        links:
          - ws/${diagramId}
          - {to: "https://example.com/api", title: API guide}
nodes:
  - id: web
    title: Web
`);
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues ?? []));
  const byId = (id) => compiled.graph.nodes.find((node) => node.id === id);
  assert.deepEqual(byId("api").data.links, [
    { to: `ws/${diagramId}` },
    { to: "https://example.com/api", title: "API guide" },
  ]);
  assert.deepEqual(byId("cloud").data.links, [
    { to: "https://example.com/zone" },
  ]);
  assert.equal("links" in byId("web").data, false);
  // The card's read model carries them too, and nothing for a node without any.
  assert.deepEqual(
    resolveNodeDetails(byId("api")).links,
    byId("api").data.links,
  );
  assert.equal("links" in resolveNodeDetails(byId("web")), false);
});

test("where each link goes: the web address, the hosted route, presenting for a story, the section", () => {
  const path = (id) => managedPath(id);
  assert.equal(
    linkHref({ kind: "web", url: "https://example.com/" }),
    "https://example.com/",
  );
  assert.equal(
    linkHref({ kind: "asset", id: docId }),
    toHash({ kind: "doc", path: path(docId) }),
  );
  const story = linkHref({ kind: "story", id: diagramId, step: "pay" });
  assert.equal(
    story,
    toHash({ kind: "doc", path: path(diagramId), present: true }),
  );
  assert.match(story, /&present/);
  const section = linkHref({ kind: "section", id: docId, section: "setup" });
  assert.equal(
    section,
    toHash({ kind: "doc", path: path(docId), section: "setup" }),
  );
  assert.match(section, /setup/);
  const part = linkHref({
    kind: "section",
    id: docId,
    part: "notes/a",
    section: "method",
  });
  assert.equal(
    part,
    toHash({
      kind: "doc",
      path: path(docId),
      part: "notes/a",
      section: "method",
    }),
  );
  assert.match(part, /notes\/a/);
});

test("the card lists every link in order, each opening where it should, with its own icon", async () => {
  const container = await mount(h(ElementLinksSection, { links: LINKS }));
  // The untitled diagram link takes the diagram's title once it is read.
  await until(
    () =>
      row(container, `ws/${diagramId}`)[0]?.textContent.includes(
        "Checkout flow",
      ),
    "the diagram's title",
  );
  await until(
    () =>
      container.querySelectorAll('[data-slot="element-link-locked"]').length ===
      3,
    "the locked rows",
  );
  const section = container.querySelector('[data-slot="details-card-links"]');
  assert.ok(section);
  assert.match(section.textContent, /^Links/);
  // Authored order; a value that opens nothing is left out.
  assert.deepEqual(
    [...container.querySelectorAll("li")].map((li) =>
      li.getAttribute("data-to"),
    ),
    LINKS.slice(0, 8).map((link) => link.to),
  );

  const [web] = row(container, LINKS[0].to);
  const webLink = web.querySelector("a");
  assert.equal(webLink.getAttribute("href"), "https://example.com/guide");
  assert.equal(webLink.getAttribute("target"), "_blank");
  assert.equal(webLink.getAttribute("rel"), "noopener noreferrer");
  assert.match(web.innerHTML, /lucide-globe/);

  const [story] = row(container, LINKS[1].to);
  const storyLink = story.querySelector("a");
  assert.equal(
    storyLink.getAttribute("target"),
    null,
    "an Atlas tab, not a browser tab",
  );
  assert.match(storyLink.getAttribute("href"), /&present/);
  assert.match(storyLink.getAttribute("href"), new RegExp(diagramId));
  assert.equal(storyLink.textContent.includes("The checkout story"), true);
  await until(
    () => /lucide-clapperboard/.test(story.innerHTML),
    "the story icon",
  );

  const [setup] = row(container, LINKS[2].to);
  assert.match(setup.querySelector("a").getAttribute("href"), /setup/);
  await until(() => /lucide-hash/.test(setup.innerHTML), "the section icon");

  const [method] = row(container, LINKS[3].to);
  // An untitled section link takes the document's title.
  await until(
    () => method.textContent.includes("Runbook"),
    "the document's title",
  );
  assert.match(method.querySelector("a").getAttribute("href"), /notes\/a/);

  const [diagram] = row(container, LINKS[4].to);
  await until(
    () => /lucide-file-box/.test(diagram.innerHTML),
    "the diagram's icon",
  );
});

test("a link the reader may not open is locked, the same for a missing and a forbidden target", async () => {
  const container = await mount(h(ElementLinksSection, { links: LINKS }));
  await until(
    () =>
      container.querySelectorAll('[data-slot="element-link-locked"]').length ===
      3,
    "the locked rows",
  );
  const [refused] = row(container, `ws/${refusedId}`);
  const [missingTitled, missingUntitled] = row(container, `ws/${missingId}`);
  for (const locked of [refused, missingTitled, missingUntitled]) {
    assert.equal(locked.querySelector("a"), null, "nothing to click");
    assert.match(locked.innerHTML, /lucide-lock/);
    assert.match(locked.textContent, new RegExp(L.locked));
  }
  // Identical but for the authored target: nothing of the target is read into the row.
  assert.equal(
    refused.innerHTML,
    missingTitled.innerHTML,
    "missing and forbidden look the same",
  );
  assert.match(refused.textContent, /Secret plan/);
  assert.match(missingUntitled.textContent, new RegExp(L.untitled));
});

test("the badge draws two icons then +N, is labelled with the count and left out of exports", async () => {
  const container = await mount(
    h(
      "div",
      null,
      h(ElementLinkBadge, { links: LINKS }),
      h(ElementLinkBadge, { links: [LINKS[0]] }),
      h(ElementLinkBadge, { links: [{ to: "not a link" }] }),
      h(ElementLinkBadge, { links: undefined }),
    ),
  );
  const badges = [
    ...container.querySelectorAll('[data-slot="arch-link-badge"]'),
  ];
  assert.equal(badges.length, 2, "no badge when nothing opens");
  const [many, one] = badges;
  assert.equal(many.getAttribute("aria-label"), "8 links");
  assert.equal(many.getAttribute("data-diagram-export"), "exclude");
  assert.equal(many.querySelectorAll("svg").length, 2);
  assert.match(many.innerHTML, /lucide-globe/);
  assert.match(many.innerHTML, /lucide-clapperboard/);
  assert.match(many.textContent, /\+6/);
  assert.equal(one.getAttribute("aria-label"), "1 link");
  assert.equal(one.querySelectorAll("svg").length, 1);
  assert.doesNotMatch(one.textContent, /\+/);
});

test("the node card shows the links under its docs; an embedded preview shows none", () => {
  const details = {
    kind: "service",
    name: "API",
    eyebrow: "Service",
    icon: "lucide/box",
    badges: [],
    docsUnverified: false,
    links: [LINKS[0]],
  };
  const card = renderToStaticMarkup(
    h(DetailsCardBody, { details, titleId: "t" }),
  );
  assert.match(card, /data-slot="details-card-links"/);
  // The layer keeps the icon with the first word (`link-lead`).
  assert.match(card, /Vendor<\/span> guide/);
  assert.match(card, /href="https:\/\/example\.com\/guide"/);
  const preview = renderToStaticMarkup(
    h(
      CanvasPreviewContext.Provider,
      { value: true },
      h(DetailsCardBody, { details, titleId: "t" }),
    ),
  );
  assert.doesNotMatch(preview, /details-card-links/);
  const none = renderToStaticMarkup(
    h(DetailsCardBody, {
      details: { ...details, links: undefined },
      titleId: "t",
    }),
  );
  assert.doesNotMatch(none, /details-card-links/);
});

test("the published viewer's access adapter reads nothing: every Atlas link is unavailable", () => {
  assert.deepEqual(viewerLinkAccess(diagramId), { status: "unavailable" });
});
