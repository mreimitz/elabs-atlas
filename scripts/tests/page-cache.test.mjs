/**
 * DG-338 (client cache): the hosted pages' query cache (`src/managed/page-cache.ts`), with the
 * real product page in jsdom and a fake managed client.
 *
 * - The client's conditional reads send `If-None-Match`, answer `null` on 304, the whole value
 *   on 200, and still refuse a 403.
 * - A product page shown again paints from the cache with no loading panel, and revalidates in
 *   the background with the answer's ETag; a 304 keeps what it shows.
 * - A refusal (403) during that revalidation empties the entry: the page shows its failure, and
 *   the next visit starts from an empty entry, never from the older answer.
 * - A change of account, and a session that ended, empty the whole cache.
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
  await runnerImport(`${root}/scripts/tests/helpers/page-cache-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const PRODUCT = uuid(8001);
const FOLDER = uuid(8002);
const OWNER = uuid(8003);
const ETAG = '"7"';
const LOADING = /Opening the product…/;

const resolved = (summary = "Takes card payments for every shop.") => ({
  document: {
    ...documentBody({
      id: PRODUCT,
      folderId: FOLDER,
      title: "Payments Gateway",
      kind: "product",
    }),
    owner: { id: OWNER, displayName: "Ada Lovelace" },
    updatedAt: "2026-11-01T09:00:00.000Z",
  },
  etag: ETAG,
  revisionId: uuid(8004),
  publicationId: null,
  product: {
    name: "Payments Gateway",
    slug: "payments-gateway",
    summary,
    catalog: null,
    iconCatalog: null,
    defaults: {
      icon: null,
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

/** The same product as the server sends it (people and attributes as maps). */
const wire = (summary) => {
  const body = resolved(summary);
  return {
    ...body,
    document: documentBody({
      id: PRODUCT,
      folderId: FOLDER,
      title: "Payments Gateway",
      kind: "product",
    }),
    product: { ...body.product, people: {}, attributes: {} },
  };
};

/**
 * The one fake client of the file: `answers.whole` answers `getProductTagged`, `answers.ifChanged`
 * answers `getProductIfChanged` (null is a 304); each answer comes with the ETag `ETAG`. A test
 * changes the answers between visits; the client itself (and with it the cache) stays.
 */
const answers = { whole: null, ifChanged: null };
const calls = [];
const tagged = (value) => (value === null ? null : { value, etag: ETAG });
const fake = {
  getProductTagged: (id) => {
    calls.push(["getProduct", id]);
    return answers.whole().then(tagged);
  },
  getProductIfChanged: (id, etag) => {
    calls.push(["getProductIfChanged", id, etag]);
    return answers.ifChanged().then(tagged);
  },
  getProjectTagged: (id) => {
    calls.push(["getProject", id]);
    return answers.whole().then(tagged);
  },
  getProjectIfChanged: (id, etag) => {
    calls.push(["getProjectIfChanged", id, etag]);
    return answers.ifChanged().then(tagged);
  },
  usedIn: async () => ({ items: [], nextCursor: null, counts: null }),
  productUses: async () => ({ items: [], nextCursor: null, counts: null }),
};
function answer(next) {
  Object.assign(answers, next);
  calls.length = 0;
}

const never = () => new Promise(() => undefined);
const refused = () =>
  Promise.reject(new ui.ManagedApiError(403, "forbidden", "Not yours."));

const mounted = [];
async function settle() {
  for (let i = 0; i < 5; i += 1)
    await act(() => new Promise((resolve) => setTimeout(resolve)));
}
async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const reactRoot = createRoot(container);
  const entry = { reactRoot, container };
  mounted.push(entry);
  await act(async () => {
    reactRoot.render(h(ui.ProductReadingPage, { documentId: PRODUCT }));
  });
  return {
    container,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      container.remove();
      mounted.splice(mounted.indexOf(entry), 1);
    },
  };
}

/** The first visit, read whole and left: the cache holds the product with its ETag. */
async function visitOnce() {
  // The answer waits until the loading panel has been seen.
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  answer({ whole: () => held.then(() => resolved()), ifChanged: never });
  const first = await mount();
  assert.match(first.container.textContent, LOADING, "a first visit loads");
  release();
  await settle();
  assert.match(first.container.textContent, /Payments Gateway/);
  await first.unmount();
}

const held = () => ui.pageCache().getQueryData(["product", PRODUCT]);

beforeEach(() => {
  ui.setStorageAccount({ tenantId: uuid(8100), id: uuid(8101) });
  ui.configureManaged({ client: fake });
});

after(async () => {
  for (const { reactRoot, container } of [...mounted]) {
    await act(async () => reactRoot.unmount());
    container.remove();
  }
  dom.window.close();
});

test("the client's conditional read sends If-None-Match and answers null on 304", async () => {
  const seen = [];
  const answers = [
    new Response(null, { status: 304 }),
    new Response(JSON.stringify(wire("Newer.")), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: '"8"' },
    }),
    new Response(
      JSON.stringify({
        code: "forbidden",
        error: "Not yours.",
        requestId: null,
      }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    ),
  ];
  const client = ui.createManagedClient(async (path, init) => {
    seen.push([path, new Headers(init.headers).get("If-None-Match")]);
    return answers.shift();
  });
  assert.equal(await client.getProductIfChanged(PRODUCT, ETAG), null);
  const fresh = await client.getProductIfChanged(PRODUCT, ETAG);
  assert.equal(fresh.value.product.summary, "Newer.");
  assert.equal(fresh.etag, '"8"', "the answer comes with its read tag");
  await assert.rejects(
    client.getProductIfChanged(PRODUCT, ETAG),
    (error) => error instanceof ui.ManagedApiError && error.status === 403,
  );
  assert.deepEqual(seen, [
    [`/api/v1/products/${PRODUCT}`, ETAG],
    [`/api/v1/products/${PRODUCT}`, ETAG],
    [`/api/v1/products/${PRODUCT}`, ETAG],
  ]);
});

test("the plain read stays unconditional and still refuses a 304", async () => {
  const seen = [];
  const client = ui.createManagedClient(async (_path, init) => {
    seen.push(new Headers(init.headers).get("If-None-Match"));
    return new Response(null, { status: 304 });
  });
  await assert.rejects(
    client.getProduct(PRODUCT),
    (error) => error instanceof ui.ManagedApiError && error.status === 304,
  );
  assert.deepEqual(seen, [null]);
});

test("a product page shown again paints from the cache, with no loading panel", async () => {
  await visitOnce();
  assert.equal(held()?.etag, ETAG, "the answer is kept with its ETag");
  // The revalidation is held back: what shows can only come from the cache.
  answer({ whole: never, ifChanged: never });
  const again = await mount();
  assert.doesNotMatch(again.container.textContent, LOADING);
  assert.match(again.container.textContent, /Payments Gateway/);
  assert.match(
    again.container.textContent,
    /Takes card payments for every shop\./,
  );
  const page = again.container.querySelector('[data-slot="product-page"]');
  assert.ok(page, "the page frame is drawn");
  assert.notEqual(page.getAttribute("aria-busy"), "true");
  // The background read waits the resolve pause, then asks with the answer's ETag.
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  assert.deepEqual(calls, [["getProductIfChanged", PRODUCT, ETAG]]);
  await again.unmount();
});

test("a 304 keeps what the cache holds, and the page keeps showing it", async () => {
  await visitOnce();
  const before = held();
  answer({ whole: never, ifChanged: async () => null });
  const again = await mount();
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  await settle();
  assert.deepEqual(calls, [["getProductIfChanged", PRODUCT, ETAG]]);
  assert.equal(held(), before, "the very answer held before");
  assert.match(again.container.textContent, /Payments Gateway/);
  assert.doesNotMatch(again.container.textContent, LOADING);
  await again.unmount();
});

test("revalidate: a 304 answers the held entry; a 200 replaces it with its own ETag", async () => {
  const cache = ui.pageCache();
  const key = ["product", PRODUCT];
  const entry = { value: resolved(), etag: ETAG };
  cache.setQueryData(key, entry);
  const signal = new AbortController().signal;
  const read = {
    read: async () => assert.fail("a held ETag asks conditionally"),
    readIfChanged: async () => null,
    etagOf: (value) => value.etag,
  };
  assert.equal(await ui.revalidate(cache, key, read, signal), entry);
  const newer = { ...resolved("Newer."), etag: '"8"' };
  const replaced = await ui.revalidate(
    cache,
    key,
    { ...read, readIfChanged: async () => newer },
    signal,
  );
  assert.deepEqual(replaced, { value: newer, etag: '"8"' });
});

test("a refusal while revalidating empties the entry: failure now, a fresh load next time", async () => {
  await visitOnce();
  answer({ whole: never, ifChanged: refused });
  const again = await mount();
  assert.match(again.container.textContent, /Payments Gateway/);
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  await settle();
  assert.equal(held(), undefined, "nothing of the older answer is kept");
  assert.doesNotMatch(
    again.container.textContent,
    /Payments Gateway/,
    "the refused page no longer shows the product",
  );
  assert.ok(ui.isRefusal(new ui.ManagedApiError(404, "not-found", "Gone.")));
  assert.ok(!ui.isRefusal(new ui.ManagedApiError(503, "unavailable", "Busy.")));
  await again.unmount();
  // The next visit starts from an empty entry, with a whole read, not the refused answer.
  answer({ whole: never, ifChanged: never });
  const next = await mount();
  assert.match(next.container.textContent, LOADING);
  assert.deepEqual(calls, [["getProduct", PRODUCT]]);
  await next.unmount();
});

test("another account finds nothing: the page loads afresh", async () => {
  await visitOnce();
  assert.ok(held());
  ui.setStorageAccount({ tenantId: uuid(8100), id: uuid(8102) });
  assert.equal(held(), undefined);
  answer({ whole: never, ifChanged: never });
  const again = await mount();
  assert.match(again.container.textContent, LOADING);
  assert.deepEqual(calls, [["getProduct", PRODUCT]]);
  await again.unmount();
});

test("a sign-out empties the cache", async () => {
  await visitOnce();
  assert.ok(held());
  ui.setStorageAccount(null);
  assert.equal(held(), undefined);
});

test("a session that ended empties the cache", async () => {
  await visitOnce();
  assert.ok(held());
  ui.armSessionEnd();
  ui.noteAuthRefusal(401, "authentication-required");
  assert.equal(held(), undefined);
});

const unavailable = () =>
  Promise.reject(new ui.ManagedApiError(503, "unavailable", "Busy."));

test("a 503 while revalidating keeps the painted product page on screen", async () => {
  await visitOnce();
  answer({ whole: never, ifChanged: unavailable });
  const again = await mount();
  assert.match(again.container.textContent, /Payments Gateway/);
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  await settle();
  assert.deepEqual(calls, [["getProductIfChanged", PRODUCT, ETAG]]);
  assert.match(again.container.textContent, /Payments Gateway/);
  assert.doesNotMatch(again.container.textContent, /could not be opened/);
  assert.doesNotMatch(again.container.textContent, LOADING);
  assert.ok(held(), "the answer held before is kept");
  await again.unmount();
});

test("a 503 on a first visit shows the failure panel, and Retry shows the loading panel", async () => {
  assert.equal(held(), undefined);
  answer({ whole: unavailable, ifChanged: never });
  const first = await mount();
  await settle();
  assert.match(
    first.container.textContent,
    /This product could not be opened\./,
  );
  const retry = [...first.container.querySelectorAll("button")].find(
    (button) => button.textContent === "Retry",
  );
  assert.ok(retry, "the failure panel offers Retry");
  answer({ whole: never, ifChanged: never });
  await act(async () => {
    retry.click();
  });
  await settle();
  assert.match(first.container.textContent, LOADING);
  assert.doesNotMatch(first.container.textContent, /could not be opened/);
  assert.deepEqual(calls, [["getProduct", PRODUCT]]);
  await first.unmount();
});

const PROJECT = uuid(8201);
const PROJECT_PATH = "managed/project-8201";
const projectResolved = (name) => ({
  document: documentBody({
    id: PROJECT,
    folderId: FOLDER,
    title: name,
    kind: "project",
  }),
  etag: ETAG,
  revisionId: uuid(8202),
  publicationId: null,
  project: {
    name,
    slug: "ledger",
    type: "internal",
    stage: "active",
    summary: "Keeps the books.",
    archivedReason: null,
    image: null,
    about: null,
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
  followerCount: 7,
  diagnostics: [],
});

async function mountProject() {
  const container = document.createElement("div");
  document.body.append(container);
  const reactRoot = createRoot(container);
  const entry = { reactRoot, container };
  mounted.push(entry);
  await act(async () => {
    reactRoot.render(
      h(ui.ProjectPage, {
        path: PROJECT_PATH,
        form: false,
        toggle: false,
        readOnly: true,
      }),
    );
  });
  return {
    container,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      container.remove();
      mounted.splice(mounted.indexOf(entry), 1);
    },
  };
}

test("a project page shown again paints from the cache, with no busy state and no first-load pause", async () => {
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
  // The answer waits until the busy state has been seen.
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  answer({
    whole: () => held.then(() => projectResolved("Ledger")),
    ifChanged: never,
  });
  const first = await mountProject();
  const frame = () =>
    first.container.querySelector('[data-slot="project-page"]');
  assert.equal(
    frame()?.getAttribute("aria-busy"),
    "true",
    "a first visit is busy",
  );
  // DG-338: the first load asks at once; the 400 ms pause is for later resolves only.
  assert.deepEqual(calls, [["getProject", PROJECT]], "asked at mount");
  release();
  await settle();
  assert.deepEqual(calls, [["getProject", PROJECT]], "no first-load pause");
  assert.notEqual(frame()?.getAttribute("aria-busy"), "true");
  await first.unmount();
  assert.ok(
    ui.pageCache().getQueryData(["project", PROJECT]),
    "the project answer is kept",
  );

  answer({ whole: never, ifChanged: never });
  const again = await mountProject();
  const page = again.container.querySelector('[data-slot="project-page"]');
  assert.ok(page, "the page frame is drawn");
  assert.notEqual(page.getAttribute("aria-busy"), "true", "no busy state");
  assert.match(again.container.textContent, /7 followers/);
  assert.deepEqual(calls, [], "nothing is asked before the pause");
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  assert.deepEqual(calls, [["getProjectIfChanged", PROJECT, ETAG]]);
  await again.unmount();
  ui.managedDocumentActions.clear(PROJECT_PATH);
});

test("a project's text arriving after the first read asks nothing more; an edited reference does", async () => {
  // DG-338 (pages in one hop): the page mounts before its text is shown. The text's references
  // are the head's own, so they must not ask the project a second time 400 ms later.
  const document = documentBody({
    id: PROJECT,
    folderId: FOLDER,
    title: "Ledger",
    kind: "project",
  });
  ui.markdownTextStore.set({ text: "", path: null });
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
  answer({ whole: async () => projectResolved("Ledger"), ifChanged: never });
  const page = await mountProject();
  await settle();
  assert.deepEqual(calls, [["getProject", PROJECT]], "the mount reads once");

  const text = (gallery) =>
    `name: Ledger\nslug: ledger\ntype: internal\nstage: active\nabout: ws/${uuid(8203)}\ngallery: [${gallery}]\n`;
  await act(async () => {
    ui.markdownTextActions.show(text(`ws/${uuid(8204)}`), PROJECT_PATH);
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  assert.deepEqual(
    calls,
    [["getProject", PROJECT]],
    "the head's own references ask nothing more",
  );

  await act(async () => {
    ui.markdownTextActions.setText(text(`ws/${uuid(8204)}, ws/${uuid(8205)}`));
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  assert.deepEqual(
    calls,
    [
      ["getProject", PROJECT],
      ["getProjectIfChanged", PROJECT, ETAG],
    ],
    "an edited reference resolves again after the pause",
  );
  await page.unmount();
  ui.markdownTextStore.set({ text: "", path: null });
  ui.managedDocumentActions.clear(PROJECT_PATH);
});

test("configureManaged empties the cache: the page loads afresh", async () => {
  await visitOnce();
  assert.ok(held());
  ui.configureManaged({ client: fake });
  assert.equal(
    held(),
    undefined,
    "nothing of the other client's answers stays",
  );
  answer({ whole: never, ifChanged: never });
  const again = await mount();
  assert.match(again.container.textContent, LOADING);
  assert.deepEqual(calls, [["getProduct", PRODUCT]]);
  await again.unmount();
});
