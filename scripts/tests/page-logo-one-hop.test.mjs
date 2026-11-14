/**
 * DG-338 (pages in one hop): a product's icon and a project's logo, on their pages, are one
 * request each. The page's resolve (`GET products/{id}`, `projects/{id}`) names the icon's version
 * (a draft's `headRevisionId`, a published one's `publicationId`), so the header's logo reads
 * that version's image objects at once and never asks the icon's document which revision is its
 * head. The real pages in jsdom, against a fake managed client that records every read.
 *
 * Also: a glyph that names no version (a sidebar or search row) keeps the older read, the
 * document first, and shares the header's read of the picture when it shows the same icon. And a
 * project's About section: its text is one read at the version the resolve names, and the
 * section's "Open the document" link draws its icon from the kind the resolve names, so nothing
 * on the page reads the About's document (the hosted walk's "loads in one hop").
 *
 * The chips follow-up: a project's related links draw their kind from the resolve too, and while
 * the resolve is on its way the About link shows the generic Atlas icon, never a guessed kind's.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver ??= ResizeObserverStub;
globalThis.ResizeObserver ??= ResizeObserverStub;
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia ??= window.matchMedia;
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  key: () => null,
  length: 0,
};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { documentBody, uuid } =
  await import("./helpers/managed-ui-fixtures.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/page-logo-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const PRODUCT = uuid(8501);
const PROJECT = uuid(8502);
const FOLDER = uuid(8503);
const ETAG = '"7"';
const PROJECT_PATH = `ws/${PROJECT}`;

let next = 8600;
/** A fresh icon each test: the picture memory lives for the whole file. */
function newIcon() {
  next += 10;
  return {
    id: uuid(next),
    head: uuid(next + 1),
    publication: uuid(next + 2),
    image: uuid(next + 3),
  };
}

const iconAsset = (icon, status) => ({
  documentId: icon.id,
  kind: "image",
  title: "The mark",
  status,
  publicationId: status === "published" ? icon.publication : null,
  headRevisionId: status === "draft" ? icon.head : null,
});

const productResolved = (icon) => ({
  document: documentBody({
    id: PRODUCT,
    folderId: FOLDER,
    title: "Payments Gateway",
    kind: "product",
  }),
  etag: ETAG,
  revisionId: uuid(8504),
  publicationId: null,
  product: {
    name: "Payments Gateway",
    slug: "payments-gateway",
    summary: "Takes card payments for every shop.",
    catalog: null,
    iconCatalog: null,
    defaults: {
      icon,
      illustration: null,
      documentation: null,
      presentation: null,
    },
    gallery: [],
    children: [],
    parent: null,
    people: [],
    attributes: [],
  },
  diagnostics: [],
});

const projectResolved = (image, about = null) => ({
  document: documentBody({
    id: PROJECT,
    folderId: FOLDER,
    title: "Ledger",
    kind: "project",
  }),
  etag: ETAG,
  revisionId: uuid(8505),
  publicationId: null,
  project: {
    name: "Ledger",
    slug: "ledger",
    type: "internal",
    stage: "active",
    summary: "Keeps the books.",
    archivedReason: null,
    image: { ...image, caption: null, alt: null, credit: null },
    about,
    releases: null,
    gallery: [],
    owner: null,
    contributors: [],
    products: [],
    related: [],
    links: [],
    tags: [],
    attributes: [],
  },
  applications: { open: [] },
  following: false,
  followerCount: 0,
  diagnostics: [],
});

/** Every read the pages make of the icon, in order. */
const calls = [];
const answers = {
  product: null,
  project: null,
  projectHeld: false,
  icon: null,
  about: null,
};
/** A version's one image object; a publication's names its own address, as the server does. */
const imageObjects = (icon, publicationId = null) => [
  {
    id: icon.image,
    contentUrl:
      publicationId === null
        ? `/api/v1/documents/${icon.id}/assets/${icon.image}/content`
        : `/api/v1/publications/${publicationId}/assets/${icon.image}/content`,
  },
];
const fake = {
  getProductTagged: async () => ({ value: answers.product, etag: ETAG }),
  getProductIfChanged: () => new Promise(() => undefined),
  // `projectHeld`: the project's resolve stays on its way (the page's pending state).
  getProjectTagged: async () =>
    answers.projectHeld
      ? new Promise(() => undefined)
      : { value: answers.project, etag: ETAG },
  getProjectIfChanged: () => new Promise(() => undefined),
  usedIn: async () => ({ items: [], nextCursor: null, counts: null }),
  productUses: async () => ({ items: [], nextCursor: null, counts: null }),
  async getDocument(id) {
    calls.push(["getDocument", id]);
    if (answers.about?.id === id)
      return {
        value: documentBody({
          id,
          folderId: FOLDER,
          title: "About Ledger",
          kind: "doc",
          headRevisionId: answers.about.head,
        }),
        etag: '"1"',
      };
    const icon = answers.icon;
    return {
      value: {
        id,
        kind: "image",
        headRevisionId: icon.head,
        publicationId: null,
      },
      etag: '"1"',
    };
  },
  async revisionImages(documentId, revisionId) {
    calls.push(["revisionImages", documentId, revisionId]);
    return imageObjects(answers.icon);
  },
  async getRevision(documentId, revisionId) {
    calls.push(["getRevision", documentId, revisionId]);
    return { id: revisionId, documentId, yaml: answers.about.text };
  },
  async documentReferences(documentId, revisionId, view) {
    calls.push(["documentReferences", documentId, revisionId, view]);
    return {
      view,
      documentId,
      revisionId,
      publicationId: null,
      changedSinceApproval: 0,
      embeds: [],
    };
  },
  async publicationImages(publicationId) {
    calls.push(["publicationImages", publicationId]);
    return imageObjects(answers.icon, publicationId);
  },
};

const mounted = [];
async function settle() {
  for (let i = 0; i < 8; i += 1)
    await act(() => new Promise((resolve) => setTimeout(resolve)));
}
async function render(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const reactRoot = createRoot(container);
  const entry = { reactRoot, container };
  mounted.push(entry);
  await act(async () => reactRoot.render(element));
  await settle();
  return container;
}

/** The icon's reads: what asked for its document, and what asked for its image objects. */
const iconCalls = (icon) =>
  calls.filter(
    ([name, id]) =>
      (name === "getDocument" && id === icon.id) ||
      (name === "revisionImages" && id === icon.id) ||
      (name === "publicationImages" && id === icon.publication),
  );

const logoSrc = (container) =>
  container.querySelector('[data-slot="profile-logo"]')?.getAttribute("src") ??
  null;

beforeEach(async () => {
  for (const { reactRoot, container } of mounted.splice(0)) {
    await act(async () => reactRoot.unmount());
    container.remove();
  }
  ui.setStorageAccount({ tenantId: uuid(8100), id: uuid(8101) });
  ui.configureManaged({ client: fake });
  calls.length = 0;
});

after(async () => {
  for (const { reactRoot, container } of mounted.splice(0)) {
    await act(async () => reactRoot.unmount());
    container.remove();
  }
  dom.window.close();
});

test("a product's draft icon is one request: its head revision's images, never its document", async () => {
  const icon = newIcon();
  answers.icon = icon;
  answers.product = productResolved(iconAsset(icon, "draft"));
  const page = await render(h(ui.ProductReadingPage, { documentId: PRODUCT }));
  assert.match(logoSrc(page) ?? "", new RegExp(icon.image), "the logo draws");
  assert.deepEqual(iconCalls(icon), [["revisionImages", icon.id, icon.head]]);
});

test("a product's published icon is one request: its publication's images, never its document", async () => {
  const icon = newIcon();
  answers.icon = icon;
  answers.product = productResolved(iconAsset(icon, "published"));
  const page = await render(h(ui.ProductReadingPage, { documentId: PRODUCT }));
  assert.match(logoSrc(page) ?? "", new RegExp(icon.image), "the logo draws");
  assert.deepEqual(iconCalls(icon), [["publicationImages", icon.publication]]);
  // The header read through the `p:` key of the picture memory the page's sections share, so a
  // section showing the same publication's picture asks for it no second time.
  await act(async () => {
    await ui.assetPicture({ publicationId: icon.publication });
  });
  assert.deepEqual(
    iconCalls(icon),
    [["publicationImages", icon.publication]],
    "a section reads the same memory",
  );
});

test("a project's draft logo is one request: the version its resolve names, never its document first", async () => {
  const icon = newIcon();
  answers.icon = icon;
  answers.project = projectResolved(iconAsset(icon, "draft"));
  const document = documentBody({
    id: PROJECT,
    folderId: FOLDER,
    title: "Ledger",
    kind: "project",
  });
  ui.managedDocumentActions.show({
    path: PROJECT_PATH,
    document,
    head: { id: document.headRevisionId },
    publication: null,
    permissions: {
      edit: false,
      readOnlyReason: null,
      history: false,
      submit: false,
      publish: false,
      move: false,
      delete: false,
      copy: false,
      create: false,
    },
    settled: true,
  });
  ui.markdownTextActions.show(
    `name: Ledger\nslug: ledger\ntype: internal\nstage: active\nimage: ws/${icon.id}\n`,
    PROJECT_PATH,
  );
  const page = await render(
    h(ui.ProjectPage, {
      path: PROJECT_PATH,
      form: false,
      toggle: false,
      readOnly: true,
    }),
  );
  assert.match(logoSrc(page) ?? "", new RegExp(icon.image), "the logo draws");
  assert.deepEqual(iconCalls(icon), [["revisionImages", icon.id, icon.head]]);
  ui.markdownTextStore.set({ text: "", path: null });
  ui.managedDocumentActions.clear(PROJECT_PATH);
});

test("beside the page's logo, a row naming no version asks the icon's document but not its picture again", async () => {
  const icon = newIcon();
  answers.icon = icon;
  answers.product = productResolved(iconAsset(icon, "draft"));
  const page = await render(h(ui.ProductReadingPage, { documentId: PRODUCT }));
  assert.match(logoSrc(page) ?? "", new RegExp(icon.image), "the logo draws");
  assert.deepEqual(iconCalls(icon), [["revisionImages", icon.id, icon.head]]);
  // A sidebar or search row: no resolve names the version, so the document says which it is.
  const row = await render(
    h(ui.ProfileGlyph, {
      profile: { iconDocumentId: icon.id, kind: "product" },
    }),
  );
  assert.match(logoSrc(row) ?? "", new RegExp(icon.image), "the row draws");
  assert.deepEqual(
    iconCalls(icon),
    [
      ["revisionImages", icon.id, icon.head],
      ["getDocument", icon.id],
    ],
    "the row reuses the header's read of that version",
  );
});

test("a project's About section reads its text once, and its link reads no document", async () => {
  const icon = newIcon();
  answers.icon = icon;
  const about = { id: uuid(next + 5), head: uuid(next + 6) };
  answers.about = { ...about, text: "# About\n\nLedger keeps the books.\n" };
  answers.project = projectResolved(iconAsset(icon, "draft"), {
    documentId: about.id,
    kind: "doc",
    title: "About Ledger",
    status: "draft",
    publicationId: null,
    headRevisionId: about.head,
  });
  const document = documentBody({
    id: PROJECT,
    folderId: FOLDER,
    title: "Ledger",
    kind: "project",
  });
  ui.managedDocumentActions.show({
    path: PROJECT_PATH,
    document,
    head: { id: document.headRevisionId },
    publication: null,
    permissions: {
      edit: false,
      readOnlyReason: null,
      history: false,
      submit: false,
      publish: false,
      move: false,
      delete: false,
      copy: false,
      create: false,
    },
    settled: true,
  });
  ui.markdownTextActions.show(
    `name: Ledger\nslug: ledger\ntype: internal\nstage: active\nimage: ws/${icon.id}\nabout: ws/${about.id}\n`,
    PROJECT_PATH,
  );
  // The hosted app hands its surfaces the link layer (`main.tsx`) and, for a managed session,
  // its `#m/…` routes: an Atlas link draws its target's kind icon in front.
  ui.setManagedRoutes(true);
  ui.provideLinkLayer(ui.AtlasAwareLink);
  try {
    const page = await render(
      h(ui.ProjectPage, {
        path: PROJECT_PATH,
        form: false,
        toggle: false,
        readOnly: true,
      }),
    );
    const section = page.querySelector('[data-field="about"]');
    assert.match(
      section?.textContent ?? "",
      /Ledger keeps the books\./,
      "the About text draws",
    );
    const link = section?.querySelector(`a[href="#m/doc/${about.id}"]`);
    assert.ok(link, "the section links to the About document");
    assert.equal(
      link
        .querySelector('[data-slot="link-icon"]')
        ?.getAttribute("data-link-icon"),
      "asset",
      "the link draws the About's kind icon",
    );
    assert.deepEqual(
      calls.filter(([, id]) => id === about.id).sort(),
      [
        ["getRevision", about.id, about.head],
        ["documentReferences", about.id, about.head, "live"],
      ].sort(),
      "the text at the named version and its references; never the document",
    );
  } finally {
    ui.provideLinkLayer(null);
    ui.setManagedRoutes(false);
    answers.about = null;
    ui.markdownTextStore.set({ text: "", path: null });
    ui.managedDocumentActions.clear(PROJECT_PATH);
  }
});

/** DG-338 chips: the project page as a reader sees it, its head's text `text`. */
async function renderProjectPage(text) {
  const document = documentBody({
    id: PROJECT,
    folderId: FOLDER,
    title: "Ledger",
    kind: "project",
  });
  ui.managedDocumentActions.show({
    path: PROJECT_PATH,
    document,
    head: { id: document.headRevisionId },
    publication: null,
    permissions: {
      edit: false,
      readOnlyReason: null,
      history: false,
      submit: false,
      publish: false,
      move: false,
      delete: false,
      copy: false,
      create: false,
    },
    settled: true,
  });
  ui.markdownTextActions.show(text, PROJECT_PATH);
  ui.setManagedRoutes(true);
  ui.provideLinkLayer(ui.AtlasAwareLink);
  return render(
    h(ui.ProjectPage, {
      path: PROJECT_PATH,
      form: false,
      toggle: false,
      readOnly: true,
    }),
  );
}

function leaveProjectPage() {
  ui.provideLinkLayer(null);
  ui.setManagedRoutes(false);
  answers.projectHeld = false;
  answers.about = null;
  ui.markdownTextStore.set({ text: "", path: null });
  ui.managedDocumentActions.clear(PROJECT_PATH);
  ui.clearPageCache();
}

const linkIconOf = (container, documentId) =>
  container
    .querySelector(`a[href="#m/doc/${documentId}"] [data-slot="link-icon"]`)
    ?.getAttribute("data-link-icon") ?? null;

test("a project's related links draw their kind from the resolve and read no document", async () => {
  ui.clearPageCache();
  const icon = newIcon();
  answers.icon = icon;
  const related = [uuid(next + 5), uuid(next + 6)];
  answers.project = projectResolved(iconAsset(icon, "draft"));
  answers.project.project.related = [
    {
      documentId: related[0],
      kind: "diagram",
      title: "Ledger flow",
      status: "published",
      publicationId: uuid(next + 7),
      headRevisionId: null,
    },
    {
      documentId: related[1],
      kind: "doc",
      title: "Ledger notes",
      status: "draft",
      publicationId: null,
      headRevisionId: uuid(next + 8),
    },
  ];
  try {
    const page = await renderProjectPage(
      `name: Ledger\nslug: ledger\ntype: internal\nstage: active\nimage: ws/${icon.id}\nrelated:\n  - ws/${related[0]}\n  - ws/${related[1]}\n`,
    );
    for (const id of related) {
      assert.ok(
        page.querySelector(`a[href="#m/doc/${id}"]`),
        "the related page is linked",
      );
      assert.equal(linkIconOf(page, id), "asset", "its kind icon draws");
    }
    assert.deepEqual(
      calls.filter(([, id]) => related.includes(id)),
      [],
      "no related document is read for its icon",
    );
  } finally {
    leaveProjectPage();
  }
});

test("while the project's resolve is on its way, the About link shows the generic icon and reads nothing", async () => {
  ui.clearPageCache();
  const icon = newIcon();
  answers.icon = icon;
  const about = { id: uuid(next + 5), head: uuid(next + 6) };
  answers.about = { ...about, text: "# About\n" };
  answers.projectHeld = true;
  try {
    const page = await renderProjectPage(
      `name: Ledger\nslug: ledger\ntype: internal\nstage: active\nabout: ws/${about.id}\n`,
    );
    const section = page.querySelector('[data-field="about"]');
    assert.ok(
      section?.querySelector(`a[href="#m/doc/${about.id}"]`),
      "the section links to the About document while the resolve is on its way",
    );
    // Not the document kind's icon, guessed before the resolve names the About's kind.
    assert.equal(linkIconOf(section, about.id), "atlas");
    assert.deepEqual(
      calls.filter(([, id]) => id === about.id),
      [],
      "nothing reads the About's document meanwhile",
    );
  } finally {
    leaveProjectPage();
  }
});

/** DG-338 chips: a product a page lists, its icon document `icon` as the resolve named it. */
const listedProduct = (documentId, icon, named) => ({
  documentId,
  name: "Card Vault",
  iconDocumentId: icon.id,
  catalog: null,
  icon: named,
});

test("a project's product chip draws its icon in one request at the version the resolve names", async () => {
  ui.clearPageCache();
  const logo = newIcon();
  const icon = newIcon();
  answers.icon = icon;
  const product = uuid(next + 5);
  answers.project = projectResolved(iconAsset(logo, "draft"));
  answers.project.project.products = [
    listedProduct(product, icon, iconAsset(icon, "published")),
  ];
  try {
    const page = await renderProjectPage(
      `name: Ledger\nslug: ledger\ntype: internal\nstage: active\nimage: ws/${logo.id}\nproducts:\n  - ws/${product}\n`,
    );
    assert.ok(
      page.querySelector('[data-slot="project-products"]'),
      "the products are listed",
    );
    assert.deepEqual(iconCalls(icon), [
      ["publicationImages", icon.publication],
    ]);
  } finally {
    leaveProjectPage();
  }
});

test("a project's product chip whose icon the reader may not read reads nothing for it", async () => {
  ui.clearPageCache();
  const logo = newIcon();
  const icon = newIcon();
  answers.icon = icon;
  const product = uuid(next + 5);
  answers.project = projectResolved(iconAsset(logo, "draft"));
  answers.project.project.products = [
    listedProduct(product, icon, {
      documentId: icon.id,
      kind: null,
      title: null,
      status: "restricted",
      publicationId: null,
      headRevisionId: null,
    }),
  ];
  try {
    const page = await renderProjectPage(
      `name: Ledger\nslug: ledger\ntype: internal\nstage: active\nimage: ws/${logo.id}\nproducts:\n  - ws/${product}\n`,
    );
    assert.ok(
      page.querySelector('[data-slot="project-products"]'),
      "the products are listed",
    );
    assert.deepEqual(iconCalls(icon), []);
  } finally {
    leaveProjectPage();
  }
});

test("a product's sub-product draws its icon in one request at the version the resolve names", async () => {
  const logo = newIcon();
  const icon = newIcon();
  answers.icon = icon;
  const child = uuid(next + 5);
  answers.product = productResolved(iconAsset(logo, "draft"));
  answers.product.product.children = [
    {
      folderId: FOLDER,
      documentId: child,
      name: "Card Vault",
      slug: "card-vault",
      summary: null,
      iconDocumentId: icon.id,
      iconCatalog: null,
      catalog: null,
      childCount: 0,
      children: [],
      icon: iconAsset(icon, "draft"),
    },
  ];
  const page = await render(h(ui.ProductReadingPage, { documentId: PRODUCT }));
  assert.ok(
    page.querySelector(`a[href="#m/doc/${child}"]`),
    "the sub-product is linked",
  );
  assert.deepEqual(iconCalls(icon), [["revisionImages", icon.id, icon.head]]);
});
