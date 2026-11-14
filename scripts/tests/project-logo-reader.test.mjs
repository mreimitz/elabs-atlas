// GitHub #23 ("Projects do not show the set Project icon"): a board card, the Explorer grid, a
// product mark on a card and a tree or search row name only the logo's document, not the
// publication the page is given. The picture read asked for the logo's authoring view, which is
// 404 for everyone but its author, so they drew the kind's glyph where the project page showed
// the logo. Now a refused authoring view falls back to the document's current publication.
// Rendered with the real components in a DOM, against a client that answers as the server does
// for a reader of the Public project.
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
  url: "http://localhost/#m/projects",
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
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  ProfileGlyph,
  ProjectCardView,
  catalogService,
  setCatalogLive,
  configureManaged,
} = (
  await runnerImport(`${root}scripts/tests/helpers/project-logo-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
setCatalogLive(false);
await catalogService.ready();

const PROJECT_LOGO = "41111111-1111-4111-8111-111111111111";
const PRODUCT_LOGO = "42222222-2222-4222-8222-222222222222";
const TREE_LOGO = "43333333-3333-4333-8333-333333333333";
const publicationOf = (id) => `5${id.slice(1)}`;
const imageOf = (id) => `6${id.slice(1)}`;
const contentOf = (id) =>
  `/api/v1/publications/${publicationOf(id)}/assets/${imageOf(id)}/content`;
const asked = [];
configureManaged({
  client: {
    // A reader of the publication alone: the authoring view is 404, as the server answers.
    async getDocument(id) {
      asked.push(`document ${id}`);
      throw Object.assign(new Error("not-found"), {
        status: 404,
        code: "not-found",
      });
    },
    async getPublishedDocument(id) {
      asked.push(`published ${id}`);
      return {
        document: { id, kind: "image" },
        publication: { id: publicationOf(id), documentId: id },
      };
    },
    async publicationImages(publicationId) {
      const id = `4${publicationId.slice(1)}`;
      return [{ id: imageOf(id), contentUrl: contentOf(id) }];
    },
    async revisionImages() {
      return [];
    },
  },
});

async function rendered(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(element));
  // The picture reads resolve on later ticks; let them land.
  for (let tick = 0; tick < 5; tick++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return {
    host,
    done: async () => {
      await act(async () => view.unmount());
      host.remove();
    },
  };
}

const card = {
  folderId: "71111111-1111-4111-8111-111111111111",
  documentId: "72222222-2222-4222-8222-222222222222",
  name: "Atlas",
  slug: "atlas",
  type: "software",
  stage: "testing",
  summary: "Architecture diagrams from YAML.",
  iconDocumentId: PROJECT_LOGO,
  coverDocumentId: null,
  owner: null,
  contributorCount: 0,
  followerCount: 1,
  tags: [],
  products: [
    {
      documentId: "73333333-3333-4333-8333-333333333333",
      name: "Acme Cloud",
      iconDocumentId: PRODUCT_LOGO,
      catalog: null,
    },
  ],
  lastRelease: null,
  lastActivityAt: "2026-11-05T10:00:00Z",
  draft: false,
  publicationId: "74444444-4444-4444-8444-444444444444",
  etag: null,
  permissions: { setStage: false },
  following: null,
};

test("GitHub #23: a reader's project card draws the project's set logo, not the type's icon", async () => {
  const { host, done } = await rendered(
    h(ProjectCardView, { card, embed: true }),
  );
  const logo = host.querySelector('[data-slot="project-logo"]');
  const img = logo?.querySelector("img");
  assert.ok(img, `the logo is a picture: ${logo?.outerHTML}`);
  assert.equal(img.getAttribute("src"), contentOf(PROJECT_LOGO));
  assert.equal(logo.querySelector("svg"), null, "no type icon in its place");
  // The product mark on the card reads the same way.
  const product = host.querySelector('[data-slot="project-products"] img');
  assert.equal(product?.getAttribute("src"), contentOf(PRODUCT_LOGO));
  assert.ok(asked.includes(`published ${PROJECT_LOGO}`), asked.join(", "));
  await done();
});

test("GitHub #23: a project or product row in the tree shows its set logo to a reader", async () => {
  for (const kind of ["project", "product"]) {
    const { host, done } = await rendered(
      h(ProfileGlyph, { profile: { kind, iconDocumentId: TREE_LOGO } }),
    );
    const element = host.firstElementChild;
    assert.equal(element?.tagName, "IMG", `${kind}: ${host.innerHTML}`);
    assert.equal(element.getAttribute("src"), contentOf(TREE_LOGO), kind);
    assert.equal(element.getAttribute("data-slot"), "profile-logo", kind);
    await done();
  }
});
