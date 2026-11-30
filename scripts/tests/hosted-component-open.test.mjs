/**
 * DG-110 step 5: "Open diagram" on a reused component opens the component's own hosted document
 * (`#m/doc/<document id>`) wherever the card offers it, but only when the render snapshot named
 * that document (`source`, filled by the server only for a reader who may read it). Without a
 * source nothing is offered. A workspace path keeps opening the component's workspace file.
 * The source reaches the card through the shared component-file store; nothing is fetched.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderSnapshot } from "./helpers/managed-ui-collab-fixtures.mjs";

// External-store hooks read the current snapshot in a Node render (as card-large-preview does).
const internals = createRequire(import.meta.url)(
  "react",
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
let dispatcher = null;
Object.defineProperty(internals, "H", {
  configurable: true,
  get: () =>
    dispatcher && {
      ...dispatcher,
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    },
  set: (value) => {
    dispatcher = value;
  },
});

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
// Nothing here may fetch: the source comes from the snapshot already read.
const fetched = [];
globalThis.fetch = async (input) => {
  fetched.push(String(input));
  return new Response(null, { status: 404 });
};

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/hosted-component-open-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const HASH = `sha256:${"c".repeat(64)}`;
const HOST = "6f1c2b3a-4d5e-4f60-8a71-92b3c4d5e6f7";
const COMPONENT_DOC = "0b9f6c1e-4d2a-4c3b-9a8e-1f2d3c4b5a69";
const REVISION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const PUBLICATION = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const OPEN_REF = "ws/components/billing";
const HIDDEN_REF = "ws/components/ledger";
const COMPONENT_YAML =
  'diagram: "1"\ntitle: Billing\nnodes:\n  - id: invoices\n    type: service\n';

function component(reference, source) {
  return {
    reference,
    snapshotId: `snapshot:${"0".repeat(32)}`,
    yaml: COMPONENT_YAML,
    schemaVersion: "1",
    contentHash: HASH,
    ...(source ? { source } : {}),
  };
}

/** A hosted host document whose snapshot names one component's document and not the other's. */
function showHosted() {
  const snapshot = ui.parseRenderSnapshot(
    renderSnapshot(undefined, {
      components: [
        component(OPEN_REF, {
          documentId: COMPONENT_DOC,
          revisionId: REVISION,
          publicationId: PUBLICATION,
        }),
        component(HIDDEN_REF),
      ],
    }),
  );
  const files = ui.snapshotComponentFiles(snapshot);
  ui.diagramStore.set({ path: ui.managedPath(HOST) });
  ui.putComponentFiles(files);
  return files;
}

function showLocal() {
  ui.diagramStore.set({ path: "examples/checkout.yaml" });
  ui.clearComponentFiles();
}

const files = showHosted();
const OPEN_PATH = [...files.keys()].find((path) => path.includes("billing"));
const HIDDEN_PATH = [...files.keys()].find((path) => path.includes("ledger"));

const card = (componentPath) =>
  renderToStaticMarkup(
    createElement(ui.CardBody, {
      titleId: "t",
      details: {
        kind: "composite",
        name: "Billing",
        eyebrow: "Diagram",
        componentPath,
        docsUnverified: false,
        badges: [],
      },
    }),
  );

function breadcrumb(componentPath) {
  const path = ui.diagramStore.get().path;
  ui.drillView.set({
    root: path,
    crumbs: [{ id: "billing", title: "Billing", path: componentPath }],
  });
  return renderToStaticMarkup(
    createElement(ui.DrillBreadcrumb, {
      route: { kind: "doc", path, into: ["billing"] },
    }),
  );
}

test("DG-110 step 5: the snapshot source stays on the component file entry, and only there", () => {
  assert.ok(OPEN_PATH && HIDDEN_PATH);
  assert.deepEqual(files.get(OPEN_PATH).source, {
    documentId: COMPONENT_DOC,
    revisionId: REVISION,
    publicationId: PUBLICATION,
  });
  assert.equal("source" in files.get(HIDDEN_PATH), false);
  assert.deepEqual(files.get(HIDDEN_PATH), { text: COMPONENT_YAML, mtime: 0 });
});

test("DG-110 step 5: hosted opens the component's document only where the snapshot named one", () => {
  showHosted();
  assert.equal(
    ui.componentDocumentPath(OPEN_PATH, ui.managedPath(HOST)),
    ui.managedPath(COMPONENT_DOC),
  );
  assert.equal(
    ui.componentDocumentPath(HIDDEN_PATH, ui.managedPath(HOST)),
    null,
  );
  assert.equal(
    ui.componentDocumentPath("components/absent.yaml", ui.managedPath(HOST)),
    null,
  );
  // A workspace path: the workspace file, whatever the store holds.
  assert.equal(
    ui.componentDocumentPath(OPEN_PATH, "examples/checkout.yaml"),
    OPEN_PATH,
  );
});

test("DG-110 step 5: the hosted card offers Open diagram as #m/doc/<id> with a source", () => {
  showHosted();
  const html = card(OPEN_PATH);
  assert.match(html, />Open diagram</);
  assert.ok(
    html.includes(`href="#m/doc/${COMPONENT_DOC}"`),
    "the link names the component's hosted document",
  );
  assert.equal(
    ui.toHash({ kind: "doc", path: ui.managedPath(COMPONENT_DOC) }),
    `#m/doc/${COMPONENT_DOC}`,
  );
});

test("DG-110 step 5: the hosted card offers nothing without a source", () => {
  showHosted();
  const html = card(HIDDEN_PATH);
  assert.doesNotMatch(html, /Open diagram/);
  assert.doesNotMatch(html, /#m\/doc\//);
});

test("DG-110 step 5: the hosted drill breadcrumb follows the same rule", () => {
  showHosted();
  assert.match(breadcrumb(OPEN_PATH), />Open diagram</);
  assert.doesNotMatch(breadcrumb(HIDDEN_PATH), /Open diagram/);
});

test("DG-110 step 5: a workspace path is unchanged (card and breadcrumb open the workspace file)", () => {
  showLocal();
  const html = card("billing.diagram.yaml");
  assert.match(html, />Open diagram</);
  assert.ok(
    html.includes(
      `href="${ui.toHash({ kind: "doc", path: "billing.diagram.yaml" })}"`,
    ),
  );
  assert.doesNotMatch(html, /#m\/doc\//);
  assert.match(breadcrumb("billing.diagram.yaml"), />Open diagram</);
});

test("DG-110 step 5: offering Open diagram asks the hosted API nothing", () => {
  assert.deepEqual(
    fetched.filter((url) => url.startsWith("/api/v1/")),
    [],
  );
});
