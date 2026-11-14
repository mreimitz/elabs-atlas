/**
 * DG-147 step 3: a published stand-alone diagram shows nothing for a section link. The publisher
 * writes every `ws/` docs value as `docs: ""` in each published diagram file (the root and every
 * embedded component), so the file names no hosted document, no section and holds no section
 * text; the card a published node draws is the authoring card without the hosted section action
 * (and without the catalog's "Open docs"), line for line. The viewer build swaps the hosted
 * reader for an adapter that draws nothing; the built viewer is grepped in this item's report.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { createViewerSnapshot } = await load("viewer/create-snapshot.ts");
const { validateSnapshot } = await load("viewer/manifest.ts");
const { compileText } = await load("state/compile-text.ts");
const { catalogLookupOf } = await load("spec/dialect/catalog-refs.ts");
const { resolveNodeDetails } = await load("interaction/node-details.ts");
const { DetailsCardBody } = await load("interaction/details-card-body.tsx");
const { DocumentSectionLink, DOCUMENT_SECTION_LABELS } = await load(
  "managed/document-section-link.tsx",
);
const viewerAdapter = await load("viewer/adapters/document-section-link.ts");

const ROOT_DOC = "0b5e8f52-6f7a-4d3e-9c11-3a0f6c2d1471";
const CHILD_DOC = "6d2c1e90-8b4f-4a7e-b5d2-9e3f0a1c1472";
const OTHER_DOC = "a8f1d2c3-4b5e-4f60-8a71-b2c3d4e51473";
const entry = {
  name: "vendor/product",
  vendor: "vendor",
  slug: "product",
  label: "Product name",
  icon: "vendor/product",
  kind: "service",
  description: "Public product description",
  docs: "https://vendor.example/catalog-docs",
  tags: [],
  aliases: [],
  curated: true,
};
const rootText = `diagram: "1"
title: Orders
nodes:
  - {id: api, ref: catalog/vendor/product, title: Orders API, description: Takes orders, docs: "ws/${ROOT_DOC}#section:setup"}
  - {id: web, ref: catalog/vendor/product, title: Web docs, docs: "https://example.org/own"}
  - {id: other, ref: catalog/vendor/product, title: Other link, docs: "ws/${OTHER_DOC}"}
  - {id: team, ref: ws/team/child}
`;
const childText = `diagram: "1"
title: Shared child
component: {description: Shared component}
nodes:
  - {id: leaf, ref: catalog/vendor/product, title: Leaf store, docs: "ws/${CHILD_DOC}#part:notes/a/section:method"}
`;

const publish = () =>
  createViewerSnapshot({
    theme: "light",
    text: rootText,
    catalog: [entry],
    iconNames: new Set(["vendor/product", "lucide/box"]),
    loadDocument: async (path) => {
      assert.equal(path, "team/child.yaml");
      return childText;
    },
    loadIcon: async () => ({
      label: "Product",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });

const defined = (value) =>
  Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  );

/** A node's card read model from a document compiled the way its editor or viewer compiles it. */
function cardOf(text, files, catalog, id) {
  const compiled = compileText(text, {
    catalog: catalogLookupOf(catalog),
    files: new Map(
      Object.entries(files).map(([path, file]) => [
        path,
        { text: file, mtime: 1 },
      ]),
    ),
  });
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues ?? []));
  const node = compiled.graph.nodes.find((candidate) => candidate.id === id);
  assert.ok(node, `node ${id}`);
  const catalogEntry = catalog.find(
    (candidate) => candidate.name === entry.name,
  );
  return resolveNodeDetails(node, catalogEntry);
}

const render = (details, docsSection) =>
  renderToStaticMarkup(
    h(DetailsCardBody, { details, titleId: "t", docsSection }),
  );

test("every ws/ docs value is published empty, in the root and in an embedded component", async () => {
  const snapshot = await publish();
  validateSnapshot(snapshot);
  assert.deepEqual(Object.keys(snapshot.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
  ]);
  const serialized = JSON.stringify(snapshot);
  for (const leak of [
    ROOT_DOC,
    CHILD_DOC,
    OTHER_DOC,
    "#section:",
    "#part:",
    "section:setup",
    "section:method",
    "notes/a",
  ])
    assert.ok(!serialized.includes(leak), leak);
  const published = snapshot.documents["published.yaml"];
  const child = snapshot.documents["embedded/component-1.yaml"];
  assert.equal(published.match(/docs: ""/g)?.length, 2, published);
  assert.match(child, /docs: ""/);
  // A web link and the component reference are published as written.
  assert.match(published, /docs: https:\/\/example\.org\/own/);
  assert.match(published, /ref: ws\/embedded\/component-1\.yaml/);
});

test("a published section-linked node's card is the authoring card without the section action", async () => {
  const snapshot = await publish();
  const docs = snapshot.documents;
  const cases = [
    // [authoring text, its files, published path, node id]
    [rootText, { "team/child.yaml": childText }, "published.yaml", "api"],
    [childText, {}, "embedded/component-1.yaml", "leaf"],
  ];
  for (const [authoringText, authoringFiles, path, id] of cases) {
    const authoring = cardOf(authoringText, authoringFiles, [entry], id);
    const published = cardOf(docs[path], docs, snapshot.catalog, id);
    assert.ok(
      authoring.docsSection,
      `${id}: the hosted card links the section`,
    );
    assert.equal(authoring.docs, undefined);
    assert.equal(published.docsSection, undefined, id);
    assert.equal(published.docs, undefined, `${id}: no catalog Open docs`);
    const { docsSection, ...authoringRest } = authoring;
    assert.deepEqual(defined(published), defined(authoringRest), id);

    // Static rendering runs no effect: this checks that rendering reads nothing. No read before
    // opening is checked by document-section-link-browser.mjs and the hosted walk (step 21q).
    let reads = 0;
    const hosted = render(
      authoring,
      h(DocumentSectionLink, {
        link: docsSection,
        client: () => {
          reads += 1;
          throw new Error("read before the dialog opened");
        },
      }),
    );
    assert.equal(reads, 0, "rendering reads nothing");
    assert.match(hosted, new RegExp(DOCUMENT_SECTION_LABELS.action));
    // The published card has no section line (the card passes the slot only for a section link,
    // and the viewer build's module draws nothing), no "Open docs", and every other line is the
    // authoring card's.
    const viewer = render(
      published,
      published.docsSection
        ? h(viewerAdapter.DocumentSectionLink, { link: published.docsSection })
        : undefined,
    );
    for (const absent of [
      DOCUMENT_SECTION_LABELS.action,
      "document-section-action",
      "Open docs",
    ])
      assert.ok(!viewer.includes(absent), `${id}: ${absent}`);
    assert.equal(viewer, render(authoring), id);
    assert.equal(
      renderToStaticMarkup(
        h(viewerAdapter.DocumentSectionLink, { link: docsSection }),
      ),
      "",
    );
  }
});

test("a web link keeps Open docs; another ws/ value loses the catalog's docs once published", async () => {
  const snapshot = await publish();
  const docs = snapshot.documents;
  const files = { "team/child.yaml": childText };
  const web = cardOf(docs["published.yaml"], docs, snapshot.catalog, "web");
  assert.equal(web.docs, "https://example.org/own");
  assert.match(render(web), /Open docs/);
  // Authoring: today's card (the catalog's docs, unverified); published: nothing to open.
  const authoringOther = cardOf(rootText, files, [entry], "other");
  assert.equal(authoringOther.docs, entry.docs);
  const publishedOther = cardOf(
    docs["published.yaml"],
    docs,
    snapshot.catalog,
    "other",
  );
  assert.equal(publishedOther.docs, undefined);
  assert.ok(!render(publishedOther).includes("Open docs"));
});
