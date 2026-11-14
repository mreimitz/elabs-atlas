// DG-311: a product's or project's logo in a row (the explorer tree, search hits, Explorer list
// rows) is a 16 px icon beside the name. The tree and search rows pass no size, so the shared
// `ProfileGlyph` sizes itself: an uploaded picture has no size of its own (it drew at its natural
// size, a giant brand logo that pushed the name out of the row), and the catalog entry's
// `ServiceLogo` fixes a 64 px width inline, which spilled over the 16 px box onto the name.
// Rendered with the real component in a DOM, so the loaded picture branch is reached too.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { runnerImport } from "vite";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const root = fileURLToPath(new URL("../../", import.meta.url));
const { ProfileGlyph, catalogService, setCatalogLive, configureManaged } = (
  await runnerImport(`${root}scripts/tests/helpers/profile-picture-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
// Hosted: the bundled catalog, read without asking (`catalog-source.ts`).
setCatalogLive(false);
await catalogService.ready();

const ICON = "31111111-1111-4111-8111-111111111111";
const PUBLICATION = "32222222-2222-4222-8222-222222222222";
const IMAGE = "33333333-3333-4333-8333-333333333333";
const CONTENT = `/api/v1/publications/${PUBLICATION}/assets/${IMAGE}/content`;
configureManaged({
  client: {
    async getDocument() {
      throw Object.assign(new Error("not-found"), { status: 404 });
    },
    async publicationImages() {
      return [{ id: IMAGE, contentUrl: CONTENT }];
    },
    async revisionImages() {
      return [];
    },
  },
});

async function rendered(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(h(ProfileGlyph, props)));
  // The picture read resolves on a later tick; let it land.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const element = host.firstElementChild;
  return {
    element,
    classes: new Set((element?.getAttribute("class") ?? "").split(/\s+/)),
    done: () => act(async () => view.unmount()),
  };
}

const ROW_ICON = ["size-4", "shrink-0"];

test("DG-311: a product's catalog icon in a tree or search row stays inside a 16 px box", async () => {
  // Public › Products › Analytics: the product names the AWS Glue entry, no icon of its own.
  const { element, classes, done } = await rendered({
    profile: {
      kind: "product",
      iconDocumentId: null,
      catalog: "catalog/aws/glue",
    },
  });
  assert.equal(element.getAttribute("data-slot"), "profile-entry-icon");
  for (const name of ROW_ICON) assert.ok(classes.has(name), name);
  // `ServiceLogo` writes its own 64 px width inline; only an important full-size rule on its
  // box's children and a clipped box keep it at the row's 16 px.
  const logo = element.firstElementChild;
  assert.equal(logo.style.width, "64px", "the logo still asks for 64 px");
  assert.ok(classes.has("[&>*]:size-full!"), [...classes].join(" "));
  assert.ok(classes.has("overflow-hidden"), [...classes].join(" "));
  await done();
});

test("DG-311: an uploaded logo (the Atlas project, a product's own icon) is a 16 px row icon", async () => {
  for (const kind of ["project", "product"]) {
    const { element, classes, done } = await rendered({
      profile: { kind, iconDocumentId: ICON, iconPublicationId: PUBLICATION },
    });
    assert.equal(element.tagName, "IMG", kind);
    assert.equal(element.getAttribute("src"), CONTENT, kind);
    assert.equal(element.getAttribute("data-slot"), "profile-logo", kind);
    for (const name of [...ROW_ICON, "object-contain"])
      assert.ok(classes.has(name), `${kind}: ${name} in ${[...classes]}`);
    await done();
  }
});

test("DG-311: the kind's glyph is a 16 px row icon too, and a caller's size still wins", async () => {
  const glyph = await rendered({
    profile: { kind: "product", iconDocumentId: null },
  });
  assert.equal(glyph.element.getAttribute("data-slot"), "profile-glyph");
  for (const name of ROW_ICON) assert.ok(glyph.classes.has(name), name);
  await glyph.done();
  // An Explorer tile or a page header sizes the logo itself.
  for (const profile of [
    { kind: "product", iconDocumentId: null },
    {
      kind: "product",
      iconDocumentId: null,
      catalog: "catalog/aws/glue",
    },
    { kind: "project", iconDocumentId: ICON, iconPublicationId: PUBLICATION },
  ]) {
    const tile = await rendered({ profile, className: "size-24" });
    assert.ok(tile.classes.has("size-24"), JSON.stringify(profile));
    assert.ok(!tile.classes.has("size-4"), JSON.stringify(profile));
    await tile.done();
  }
});
