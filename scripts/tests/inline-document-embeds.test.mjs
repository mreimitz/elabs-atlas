/**
 * Issue #32: a document read inline on a project or product page draws what it embeds, as its own
 * page does. Before, the page asked for no references and every `::diagram` vanished without a
 * word. The real InlineDocument in jsdom, with a fake managed client and a figure renderer that has
 * every figure in memory.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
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
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { uuid } = await import("./helpers/managed-ui-fixtures.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/inline-document-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOCUMENT = uuid(1);
const REVISION = uuid(2);
const PUBLICATION = uuid(3);
const DIAGRAM = uuid(4);
const DIAGRAM_REVISION = uuid(5);
const ATTACHED = uuid(6);
const TEXT = `# About\n\nIntro.\n\n::diagram{ref=ws/${DIAGRAM}}\n\n![Shot](asset:${ATTACHED})\n`;

const answer = (extra) => ({
  view: "live",
  documentId: DOCUMENT,
  revisionId: REVISION,
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [
    {
      directive: 0,
      name: "diagram",
      reference: `ws/${DIAGRAM}`,
      status: "published",
      target: {
        documentId: DIAGRAM,
        kind: "diagram",
        title: "Landscape",
        revisionId: DIAGRAM_REVISION,
        publicationId: null,
      },
    },
  ],
  ...extra,
});

function fakeClient({ failReferences = false, holdText = false } = {}) {
  const calls = [];
  // DG-338: `holdText` keeps the text read waiting, so a test sees what is asked beside it.
  const text = (value) =>
    holdText ? new Promise(() => undefined) : Promise.resolve(value);
  const references = (name, args, value) => {
    calls.push([name, ...args]);
    return failReferences
      ? Promise.reject(new Error("refused"))
      : Promise.resolve(value);
  };
  return {
    calls,
    getPublishedDocument: async () => {
      calls.push(["getPublishedDocument"]);
      return {
        publication: { id: PUBLICATION },
        snapshot: { root: { yaml: TEXT } },
      };
    },
    getDocument: async () => {
      calls.push(["getDocument"]);
      return { value: { id: DOCUMENT, headRevisionId: REVISION } };
    },
    getRevision: async (documentId, revisionId) => {
      calls.push(["getRevision", documentId, revisionId]);
      return text({ id: revisionId, yaml: TEXT });
    },
    getPublicationSnapshot: async (id) => {
      calls.push(["getPublicationSnapshot", id]);
      return text({ publication: { id }, snapshot: { root: { yaml: TEXT } } });
    },
    publicationReferences: (id, view) =>
      references(
        "publicationReferences",
        [id, view],
        answer({ publicationId: id }),
      ),
    documentReferences: (id, revision, view) =>
      references("documentReferences", [id, revision, view], answer()),
  };
}

const renderer = {
  render: () => new Promise(() => undefined),
  peek: (request) => ({
    url: `blob:figure-${request.part.documentId}`,
    width: 320,
    height: 180,
  }),
  story: () => new Promise(() => undefined),
  peekStory: () => null,
  hold: () => () => undefined,
  themeOf: () => "light",
  clear: () => undefined,
  size: () => 0,
};
ui.replaceFigureRenderer(renderer);

const asset = (overrides) => ({
  documentId: DOCUMENT,
  status: "published",
  publicationId: PUBLICATION,
  ...overrides,
});

const mounted = [];
async function mount(client, view, { pending = false } = {}) {
  ui.configureManaged({ client });
  const container = document.createElement("div");
  document.body.append(container);
  const reactRoot = createRoot(container);
  mounted.push({ reactRoot, container });
  await act(async () => {
    reactRoot.render(
      h(
        ui.ResolvePending.Provider,
        { value: pending },
        h(ui.InlineDocument, { asset: view }),
      ),
    );
  });
  for (let i = 0; i < 5; i += 1)
    await act(() => new Promise((resolve) => setTimeout(resolve)));
  return container;
}

after(async () => {
  for (const { reactRoot, container } of mounted) {
    await act(async () => reactRoot.unmount());
    container.remove();
  }
  ui.replaceFigureRenderer(null);
  dom.window.close();
});

const called = (client, name) =>
  client.calls.filter((call) => call[0] === name);

test("a published document asks for its publication's references and draws its diagram", async () => {
  const client = fakeClient();
  const container = await mount(client, asset());
  assert.deepEqual(called(client, "publicationReferences"), [
    ["publicationReferences", PUBLICATION, "live"],
  ]);
  const figure = container.querySelector('[data-slot="document-figure"]');
  assert.ok(figure, "the embedded diagram is drawn");
  assert.equal(
    figure.querySelector("img")?.getAttribute("src"),
    `blob:figure-${DIAGRAM}`,
  );
  assert.match(container.textContent, /Intro\./);
});

test("an author's draft asks for its head revision's references and draws its diagram", async () => {
  const client = fakeClient();
  const container = await mount(
    client,
    asset({ status: "draft", publicationId: null, headRevisionId: REVISION }),
  );
  assert.deepEqual(called(client, "documentReferences"), [
    ["documentReferences", DOCUMENT, REVISION, "live"],
  ]);
  assert.ok(container.querySelector('[data-slot="document-figure"]'));
});

test("when the references fail, the embed keeps its place and attached pictures still draw", async () => {
  const client = fakeClient({ failReferences: true });
  const container = await mount(client, asset());
  assert.ok(
    container.querySelector('[data-slot="document-embed"]'),
    "the reader sees that something stands here",
  );
  assert.match(container.textContent, /Intro\./);
  const picture = container.querySelector(`img[src*="${ATTACHED}"]`);
  assert.ok(picture, "the attached picture keeps the document's own route");
  assert.match(picture.getAttribute("src"), new RegExp(PUBLICATION));
});

test("a restricted document fetches nothing", async () => {
  const client = fakeClient();
  const container = await mount(
    client,
    asset({ status: "restricted", publicationId: null }),
  );
  assert.deepEqual(client.calls, []);
  assert.match(container.textContent, /You cannot read this document\./);
});

// DG-338 (pages in one hop): the page's resolve names the version, so the text is one request
// and the references are asked beside it, not after it.
test("a published document is one text request, its references asked beside it (DG-338)", async () => {
  const client = fakeClient({ holdText: true });
  await mount(client, asset());
  // Both while the text is still on its way, in either order.
  assert.deepEqual(client.calls.map(String).sort(), [
    `getPublicationSnapshot,${PUBLICATION}`,
    `publicationReferences,${PUBLICATION},live`,
  ]);
});

test("a draft is one head-revision request, its references asked beside it (DG-338)", async () => {
  const client = fakeClient({ holdText: true });
  await mount(
    client,
    asset({ status: "draft", publicationId: null, headRevisionId: REVISION }),
  );
  assert.deepEqual(client.calls.map(String).sort(), [
    `documentReferences,${DOCUMENT},${REVISION},live`,
    `getRevision,${DOCUMENT},${REVISION}`,
  ]);
});

test("an asset the pending resolve has not named waits for it; outside a page it is read the older way (DG-338)", async () => {
  const unnamed = asset({ status: null, publicationId: null });
  const waiting = fakeClient();
  await mount(waiting, unnamed, { pending: true });
  assert.deepEqual(waiting.calls, []);
  const older = fakeClient();
  await mount(older, unnamed);
  assert.deepEqual(
    older.calls.map((call) => call[0]),
    ["getDocument", "getRevision", "documentReferences"],
  );
});
