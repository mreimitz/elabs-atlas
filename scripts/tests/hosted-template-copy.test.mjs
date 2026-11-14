/**
 * DG-109 step 3: "Create from template" in hosted mode. Local mode's drawer offers the button
 * "Create from template" for a template; hosted mode shows the same button for a published
 * template and answers it with a private copy (`POST /api/v1/copies`), then opens the copy.
 * The client sends the publication ID only: the server keeps the template text byte for byte.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  folder,
  managedSession,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore` (as hosted-home-collections).
const SHIM = "/@hosted-template-react-shim";
const plugins = [
  {
    name: "hosted-template-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/hosted-template-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;

// Public/Templates, found by its slot (DG-127).
const publicRoot = folder({ name: "Public", slot: "public-root" });
const templates = folder({
  name: "Templates",
  parentId: publicRoot.id,
  slot: "public-templates",
});
const PUBLICATION = uuid(7001);
const published = documentBody({
  folderId: templates.id,
  title: "Three-tier web app",
  publicationId: PUBLICATION,
});
const draft = documentBody({ folderId: templates.id, title: "Draft template" });
const session = managedSession({ "copy.create": { allowed: true } });
const noCopy = managedSession({
  "copy.create": { allowed: false, reason: "forbidden" },
});
const localSession = {
  version: 1,
  mode: "local",
  user: null,
  role: "admin",
  capabilities: {},
};

function prepare() {
  ui.configureManaged({});
  ui.workspaceStore.set({ tree: null, treeError: null });
  ui.managedNavStore.set({
    personal: { status: "idle", area: null, error: null },
    shared: { status: "ready", error: null, folders: [], cursor: null },
    public: {
      status: "ready",
      area: {
        status: "ready",
        root: publicRoot,
        folders: [templates],
        cursor: null,
      },
      error: null,
    },
    index: { status: "ready", error: null, folders: [] },
    expanded: new Set(),
    documents: {
      [templates.id]: {
        status: "ready",
        error: null,
        items: [published, draft],
        cursors: { mine: null, "shared-drafts": null },
      },
    },
  });
}

function renderItem(item, value) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.TooltipProvider, null, h(ui.BrowserPreview, { item })),
      ),
    ),
  );
}

function drawer(title, value) {
  prepare();
  const item = ui
    .hostedBrowseItems({
      documents: ui.managedNavStore.get().documents,
      folders: [publicRoot, templates],
      personalRootId: null,
    })
    .find((entry) => entry.title === title);
  assert.ok(item, `${title} is listed`);
  return renderItem(item, value);
}

const BUTTON = />Create from template</;

test("the action is offered for a published hosted template", () => {
  assert.match(drawer("Three-tier web app", session), BUTTON);
});

test("it is not offered without a publication, a copy capability or a session", () => {
  assert.doesNotMatch(drawer("Draft template", session), BUTTON);
  assert.doesNotMatch(drawer("Three-tier web app", noCopy), BUTTON);
  assert.doesNotMatch(drawer("Three-tier web app", null), BUTTON);
});

test("copy source: the loaded published document, never a draft or an unknown ID", () => {
  prepare();
  const docs = ui.managedNavStore.get().documents;
  assert.equal(
    ui.templateCopySource(session, docs, published.id)?.publicationId,
    PUBLICATION,
  );
  assert.equal(ui.templateCopySource(session, docs, draft.id), null);
  assert.equal(ui.templateCopySource(session, docs, uuid(1)), null);
  assert.equal(ui.templateCopySource(localSession, docs, published.id), null);
});

test("using a template sends the publication ID only, then opens the copy", async () => {
  const copyId = uuid(7002);
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/copies": () =>
      respond(201, {
        id: copyId,
        documentId: copyId,
        authorId: uuid(7003),
        lineage: {
          sourceDocumentId: published.id,
          sourcePublicationId: PUBLICATION,
          sourceRevisionId: uuid(7004),
        },
      }),
  });
  ui.configureManaged({ client: ui.createManagedClient(scripted.fetcher) });
  prepare();
  const source = ui.templateCopySource(
    session,
    ui.managedNavStore.get().documents,
    published.id,
  );
  assert.equal(await ui.makeCopy(source), true);
  const post = scripted.calls.find(
    (call) => call.key === "POST /api/v1/copies",
  );
  assert.ok(post, "the copy route was called");
  // No YAML, no folder: the server copies the published text byte for byte into Personal.
  assert.deepEqual(JSON.parse(post.body), { sourcePublicationId: PUBLICATION });
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(window.location.hash, `#m/doc/${copyId}`);
});

test("a copy answered 404 or 401 does not open anything", async () => {
  for (const status of [404, 401]) {
    const scripted = scriptedFetch({
      "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
      "POST /api/v1/copies": () =>
        respond(status, errorBody("not-found", "Gone.")),
    });
    ui.configureManaged({ client: ui.createManagedClient(scripted.fetcher) });
    window.location.hash = "#home";
    assert.equal(await ui.makeCopy(published), false);
    assert.equal(window.location.hash, "#home");
  }
});

test("local mode keeps its own template action", () => {
  prepare();
  const file = {
    path: "templates/t.yaml",
    title: "Local template",
    kind: "diagram",
    mtime: 0,
    size: 1,
    hasThumb: false,
  };
  const item = {
    id: "workspace:templates/t.yaml",
    source: "workspace",
    kind: "template",
    title: "Local template",
    description: "",
    path: file.path,
    folder: "templates",
    mtime: 0,
    file,
  };
  assert.match(renderItem(item, localSession), BUTTON);
});
