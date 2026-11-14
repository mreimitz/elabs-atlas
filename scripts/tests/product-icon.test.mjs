import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { folderProduct } from "../../server/managed/profile-checks.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { listedProductIcon, productEntryName, productIcon } = await load(
  "src/managed/profile/product-icon.ts",
);
const { ProfileGlyph, catalogService, setCatalogLive } = await load(
  "scripts/tests/helpers/profile-picture-entry.ts",
);
// Hosted: the bundled catalog, read without asking (`catalog-source.ts`).
setCatalogLive(false);
await catalogService.ready();

const ICON = "11111111-1111-4111-8111-111111111111";
const PUBLICATION = "22222222-2222-4222-8222-222222222222";
const entries = new Map([
  ["aws/amplify", "aws/amplify"],
  ["aws/glue", "aws/glue"],
]);

test("DG-259: a product shows its own icon, else its entry's, else none", () => {
  const asked = [];
  const lookup = (name) => {
    asked.push(name);
    return entries.get(name);
  };
  // Its own icon first; the entry's is kept for when the picture cannot be read.
  assert.deepEqual(
    productIcon(
      {
        iconDocumentId: ICON,
        iconPublicationId: PUBLICATION,
        catalog: "catalog/aws/glue",
      },
      lookup,
    ),
    {
      kind: "own",
      documentId: ICON,
      publicationId: PUBLICATION,
      entryIcon: "aws/glue",
    },
  );
  assert.deepEqual(productIcon({ iconDocumentId: ICON }, lookup), {
    kind: "own",
    documentId: ICON,
    publicationId: null,
    entryIcon: null,
  });
  // No icon of its own (the upload check refused the entry's bytes): the entry's icon.
  assert.deepEqual(
    productIcon({ iconDocumentId: null, catalog: "catalog/aws/glue" }, lookup),
    { kind: "catalog", entryIcon: "aws/glue" },
  );
  // An entry the catalog does not know, or no entry at all: none.
  assert.deepEqual(
    productIcon({ iconDocumentId: null, catalog: "catalog/aws/gone" }, lookup),
    { kind: "none" },
  );
  assert.deepEqual(asked, ["aws/glue", "aws/glue", "aws/gone"]);
  for (const catalog of [undefined, null, ""])
    assert.deepEqual(productIcon({ iconDocumentId: null, catalog }, lookup), {
      kind: "none",
    });
  assert.equal(asked.length, 3, "no entry, no catalog lookup");
});

test("DG-311: an icon chosen from the catalog wins over the entry the product names; its own picture over both", () => {
  const lookup = (name) => entries.get(name);
  assert.deepEqual(
    productIcon(
      {
        iconDocumentId: null,
        iconCatalog: "catalog/aws/glue",
        catalog: "catalog/aws/amplify",
      },
      lookup,
    ),
    { kind: "catalog", entryIcon: "aws/glue" },
  );
  assert.deepEqual(
    productIcon(
      { iconDocumentId: null, iconCatalog: "catalog/aws/glue" },
      lookup,
    ),
    { kind: "catalog", entryIcon: "aws/glue" },
  );
  // Its own picture first, the chosen entry's icon kept for when the picture cannot be read.
  assert.deepEqual(
    productIcon(
      {
        iconDocumentId: ICON,
        iconCatalog: "catalog/aws/glue",
        catalog: "catalog/aws/amplify",
      },
      lookup,
    ),
    {
      kind: "own",
      documentId: ICON,
      publicationId: null,
      entryIcon: "aws/glue",
    },
  );
  // A malformed one is no reference: the product's entry stands.
  assert.deepEqual(
    productIcon(
      {
        iconDocumentId: null,
        iconCatalog: "lucide/box",
        catalog: "catalog/aws/amplify",
      },
      lookup,
    ),
    { kind: "catalog", entryIcon: "aws/amplify" },
  );
});

test("DG-311: the shared glyph draws the icon chosen from the catalog", () => {
  const markup = renderToStaticMarkup(
    h(ProfileGlyph, {
      profile: {
        kind: "product",
        iconDocumentId: null,
        iconCatalog: "catalog/aws/glue",
      },
      className: "size-24",
    }),
  );
  assert.match(markup, /data-slot="profile-entry-icon"/);
  assert.doesNotMatch(markup, /data-slot="profile-glyph"/);
});

test("DG-259: only a vendor entry's reference names a catalog icon", () => {
  assert.equal(productEntryName("catalog/aws/amplify"), "aws/amplify");
  for (const reference of [
    "aws/amplify",
    "catalog/aws",
    "catalog/aws/amplify/part",
    "catalog/AWS/glue",
    "catalog/../x",
    "ws/abc",
    " catalog/aws/amplify",
    null,
    undefined,
  ])
    assert.equal(productEntryName(reference), null, String(reference));
  assert.deepEqual(
    productIcon(
      { iconDocumentId: null, catalog: "catalog/aws/amplify/part" },
      () => assert.fail("a malformed reference is never looked up"),
    ),
    { kind: "none" },
  );
});

test("DG-259: Folder.product names the catalog entry its product file names", () => {
  const text = [
    "name: AWS Glue",
    "slug: glue",
    "catalog: catalog/aws/glue",
    "",
  ].join("\n");
  assert.equal(folderProduct(ICON, text).catalog, "catalog/aws/glue");
  assert.equal(
    folderProduct(ICON, "name: AWS Glue\nslug: glue\n").catalog,
    null,
  );
  assert.equal(folderProduct(ICON, null).catalog, null);
});

test("DG-259: the shared glyph draws a product's entry icon when it has none of its own", () => {
  const glyph = (profile) =>
    renderToStaticMarkup(
      h(ProfileGlyph, {
        profile: { kind: "product", iconDocumentId: null, ...profile },
        className: "size-24",
      }),
    );
  const automate = glyph({ catalog: "catalog/aws/glue" });
  assert.match(automate, /data-slot="profile-entry-icon"/);
  assert.match(automate, /size-24/);
  assert.doesNotMatch(automate, /data-slot="profile-glyph"/);
  // No entry, an unknown one, or a project: the kind's glyph.
  for (const profile of [
    {},
    { catalog: null },
    { catalog: "catalog/aws/no-such-entry" },
    { kind: "project" },
  ]) {
    const markup = glyph(profile);
    assert.match(markup, /data-slot="profile-glyph"/, JSON.stringify(profile));
    assert.doesNotMatch(markup, /profile-entry-icon/);
  }
  // Its own icon wins: before its picture loads the entry's icon stands in, never the glyph.
  assert.match(
    glyph({ iconDocumentId: ICON, catalog: "catalog/aws/glue" }),
    /data-slot="profile-entry-icon"/,
  );
});

test("DG-338: a listed product reads its icon at the version its page's resolve names, else as before", () => {
  const OTHER = "33333333-3333-4333-8333-333333333333";
  const HEAD = "44444444-4444-4444-8444-444444444444";
  const named = (more) => ({
    documentId: ICON,
    kind: "image",
    status: "published",
    publicationId: PUBLICATION,
    headRevisionId: null,
    ...more,
  });
  // Published: its publication; a draft: its head revision.
  assert.deepEqual(listedProductIcon({ iconDocumentId: ICON, icon: named() }), {
    iconDocumentId: ICON,
    iconVersion: { publicationId: PUBLICATION },
  });
  assert.deepEqual(
    listedProductIcon({
      iconDocumentId: ICON,
      icon: named({
        status: "draft",
        publicationId: null,
        headRevisionId: HEAD,
      }),
    }),
    {
      iconDocumentId: ICON,
      iconVersion: { documentId: ICON, revisionId: HEAD },
    },
  );
  // Named but with no version (both ids null): read as before, the document first.
  for (const status of ["published", "draft"])
    assert.deepEqual(
      listedProductIcon({
        iconDocumentId: ICON,
        icon: named({ status, publicationId: null, headRevisionId: null }),
      }),
      { iconDocumentId: ICON, iconVersion: null },
      status,
    );
  // No icon named (absent or null, an older server): read as before.
  assert.deepEqual(listedProductIcon({ iconDocumentId: ICON }), {
    iconDocumentId: ICON,
    iconVersion: null,
  });
  assert.deepEqual(listedProductIcon({ iconDocumentId: ICON, icon: null }), {
    iconDocumentId: ICON,
    iconVersion: null,
  });
  // A named icon of another document is not this product's: its version is never used.
  assert.deepEqual(
    listedProductIcon({
      iconDocumentId: ICON,
      icon: named({ documentId: OTHER }),
    }),
    { iconDocumentId: ICON, iconVersion: null },
  );
  // No icon document: nothing to read, whatever is named.
  assert.deepEqual(listedProductIcon({ iconDocumentId: null, icon: named() }), {
    iconDocumentId: null,
    iconVersion: null,
  });
  // Restricted, or not an Image asset: no picture of its own, nothing read.
  for (const icon of [
    named({
      kind: null,
      status: "restricted",
      publicationId: null,
    }),
    named({ kind: "doc" }),
  ])
    assert.deepEqual(listedProductIcon({ iconDocumentId: ICON, icon }), {
      iconDocumentId: null,
      iconVersion: null,
    });
});
