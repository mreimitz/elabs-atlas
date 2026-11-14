/**
 * DG-258: `::product{ref show=card|icon|name}` in a document (RS-22 contract §10), rendered
 * without a browser. The card is built from the product page's own read (`product-embed-model.ts`):
 * name, summary and a readable default icon, else the Package glyph. The model keeps `show`; the
 * embed writes the name as a link to the product's page for `show=name`, and until the card is
 * read it is exactly the placeholder, labelled "Product". A product documentation include
 * (`::include{part=documentation}`) reads the server's `via` and carries no part.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const M = await load("scripts/tests/helpers/document-cards-entry.ts");
const embedModel = await load("src/managed/product/product-embed-model.ts");
const embeds = await load("src/managed/document-embeds.ts");
const pictures = await load("scripts/tests/helpers/profile-picture-entry.ts");

const P = uuid(870);
const DOCS = uuid(873);
const REV = uuid(871);
const icon = (overrides = {}) => ({
  documentId: uuid(880),
  kind: "image",
  title: "Gateway icon",
  status: "published",
  publicationId: uuid(881),
  ...overrides,
});
const product = (defaults = {}) => ({
  name: "Data Gateway",
  slug: "data-gateway",
  summary: "Moves data from private networks.",
  catalog: null,
  iconCatalog: null,
  defaults: {
    icon: icon(),
    illustration: null,
    documentation: null,
    presentation: null,
    ...defaults,
  },
  gallery: [],
  children: [],
  parent: null,
  people: [],
  attributes: [],
});

test("the card is the product's name, summary and readable default icon; otherwise the Package glyph", () => {
  assert.deepEqual(embedModel.productEmbedCard(product()), {
    name: "Data Gateway",
    summary: "Moves data from private networks.",
    iconDocumentId: uuid(880),
    iconPublicationId: uuid(881),
    iconCatalog: null,
  });
  // DG-311: an icon naming a catalog entry travels with the card, so the embed draws it.
  assert.equal(
    embedModel.productEmbedCard({
      ...product({ icon: null }),
      iconCatalog: "catalog/aws/s3",
    }).iconCatalog,
    "catalog/aws/s3",
  );
  // A draft icon its author reads has no publication: the head is read.
  assert.equal(
    embedModel.productEmbedCard(
      product({ icon: icon({ status: "draft", publicationId: null }) }),
    ).iconPublicationId,
    null,
  );
  for (const hidden of [
    null,
    icon({
      kind: null,
      title: null,
      status: "restricted",
      publicationId: null,
    }),
    icon({ kind: "doc" }),
  ])
    assert.equal(
      embedModel.productEmbedCard(product({ icon: hidden })).iconDocumentId,
      null,
      JSON.stringify(hidden),
    );
  assert.equal(embedModel.productEmbedHref(P), `#m/doc/${P}`);
});

test("a published icon loads from its publication, not from the authoring read a reader is refused", async () => {
  const ICON = uuid(890),
    PUB = uuid(891),
    IMAGE = uuid(892);
  const content = `/api/v1/publications/${PUB}/assets/${IMAGE}/content`;
  const asked = [];
  pictures.configureManaged({
    client: {
      async getDocument(id) {
        asked.push(`document ${id}`);
        throw Object.assign(new Error("not-found"), { status: 404 });
      },
      async publicationImages(id) {
        asked.push(`publication ${id}`);
        return [{ id: IMAGE, contentUrl: content }];
      },
      async revisionImages() {
        return [];
      },
    },
  });
  assert.equal(await pictures.documentPicture(ICON, PUB), content);
  assert.deepEqual(asked, [`publication ${PUB}`]);
  // Without its publication, the refused authoring read leaves the Package glyph.
  assert.equal(await pictures.documentPicture(uuid(893)), null);
});

const references = (body) => {
  const parsed = M.parseDocumentBody(body, M.documentBodyStart(body));
  const list = [];
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "ws") return;
    const docs = directive.name === "include";
    list.push({
      directive: index,
      name: directive.name,
      reference: directive.attributes.ref,
      status: "published",
      target: {
        documentId: docs ? DOCS : P,
        kind: docs ? "doc" : "product",
        title: docs ? "Gateway documentation" : "Data Gateway <b>",
        revisionId: REV,
        publicationId: uuid(872),
      },
      ...(docs ? { via: { documentId: P, kind: "product" } } : {}),
    });
  });
  return {
    view: "live",
    documentId: uuid(1),
    revisionId: uuid(2),
    publicationId: null,
    changedSinceApproval: 0,
    embeds: list,
  };
};

test("the model keeps show and the product kind; another show is dropped", () => {
  const body = [
    `::product{ref="ws/${P}"}`,
    "",
    `::product{ref="ws/${P}" show=icon}`,
    "",
    `::product{ref="ws/${P}" show=name}`,
    "",
    `::product{ref="ws/${P}" show=banner}`,
  ].join("\n");
  const list = M.documentEmbeds(body, references(body));
  assert.deepEqual(
    list.map((e) => [e.directive, e.state, e.target.kind, e.attributes.show]),
    [
      ["product", "published", "product", undefined],
      ["product", "published", "product", "icon"],
      ["product", "published", "product", "name"],
      ["product", "published", "product", undefined],
    ],
  );
  assert.equal(list[0].part.documentId, P);
});

test("show=name is the product's name linking to its page; card and icon wait as the Product placeholder", () => {
  assert.equal(M.DOCUMENT_EMBED_LABELS.names.product, "Product");
  assert.equal(M.DOCUMENT_EMBED_LABELS.kinds.product, "Product");
  const body = [
    `::product{ref="ws/${P}" show=name}`,
    "",
    `::product{ref="ws/${P}"}`,
    "",
    `::product{ref="ws/${P}" show=icon}`,
  ].join("\n");
  const [name, card, iconOnly] = M.documentEmbeds(body, references(body));
  const link = renderToStaticMarkup(h(M.DocumentEmbed, { entry: name }));
  assert.match(link, /data-card="product-name"/);
  assert.ok(link.includes(`href="#m/doc/${P}"`), link);
  assert.ok(link.includes("Data Gateway &lt;b&gt;"), link);
  assert.ok(!link.includes("<b>"));
  for (const entry of [card, iconOnly]) {
    const waiting = renderToStaticMarkup(h(M.DocumentEmbed, { entry }));
    assert.equal(
      waiting,
      renderToStaticMarkup(h(M.EmbedPlaceholder, { entry })),
    );
    assert.match(waiting, /Product/);
    assert.ok(!waiting.includes('data-card="product'), waiting);
  }
});

test("a product documentation include is its document, whole: via is read and part is not kept", () => {
  const body = `::include{ref="ws/${P}" part="documentation"}`;
  const refs = references(body);
  const parsed = embeds.parseDocumentReferences(refs);
  assert.deepEqual(parsed.embeds[0].via, { documentId: P, kind: "product" });
  const [entry] = M.documentEmbeds(body, parsed);
  assert.equal(entry.directive, "include");
  assert.equal(entry.target.kind, "doc");
  assert.equal(entry.part.documentId, DOCS);
  assert.equal(entry.attributes.part, undefined);
  assert.equal(entry.written, undefined);
  // A via of another kind, or with an unknown key, is refused.
  for (const via of [
    { documentId: P, kind: "project" },
    { documentId: P, kind: "product", extra: 1 },
    { documentId: "nope", kind: "product" },
  ]) {
    const bad = structuredClone(refs);
    bad.embeds[0].via = via;
    assert.throws(
      () => embeds.parseDocumentReferences(bad),
      JSON.stringify(via),
    );
  }
});
