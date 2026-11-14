/**
 * DG-111 step 5 (DG-192's palette): the ⌘K palette in a hosted (managed) session lists the
 * readable hosted documents by title — recents first, then every loaded listing — opens them by their tab
 * identity, and never shows the internal `atlas:managed:<uuid>` path. Local mode keeps its
 * workspace files. The list's loads stay bounded and start only when missing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  page,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The shell modules read these at import; nothing here navigates or stores anything.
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
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/hosted-palette-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** A hosted account: a Personal root, a team folder, documents in both, and recents. */
function fixture() {
  const personalRoot = folder({ name: "Personal", ownerIds: [] });
  const team = folder({ name: "Team Platform" });
  const payments = documentBody({
    folderId: team.id,
    title: "Payments platform",
  });
  const landscape = documentBody({
    folderId: personalRoot.id,
    title: "Landscape",
  });
  const checkout = documentBody({ folderId: team.id, title: "Checkout flow" });
  const shown = documentBody({ folderId: team.id, title: "Open already" });
  const remembered = { id: uuid(), title: "Old sketch" };
  const untitled = { id: uuid() };
  return {
    personalRoot,
    team,
    payments,
    landscape,
    checkout,
    shown,
    remembered,
    untitled,
    input: {
      // The recent store's order: newest first.
      recent: [
        { id: checkout.id, title: "Checkout (stale title)" },
        remembered,
        untitled,
      ],
      documents: {
        [team.id]: { items: [payments, checkout, shown] },
        [personalRoot.id]: { items: [landscape] },
      },
      folders: [personalRoot, team],
      exclude: new Set([ui.managedPath(shown.id)]),
    },
  };
}

/** The palette's rows as the palette draws them (DG-192: one row per document, by id). */
function renderRows(entries) {
  return renderToStaticMarkup(
    h(
      ui.Command,
      null,
      h(
        ui.CommandList,
        null,
        entries.map((entry) =>
          h(ui.PaletteItem, { key: entry.id, entry, ranges: [] }),
        ),
      ),
    ),
  );
}

test("hosted documents: recents first, then listings by title, once each, by tab identity", () => {
  const f = fixture();
  const docs = ui.paletteDocuments(f.input);
  assert.deepEqual(
    docs.map((doc) => [doc.title, doc.detail]),
    [
      // A listed recent takes the listing's (current) title and folder.
      ["Checkout flow", "Team Platform"],
      // A recent nobody listed keeps the title this tab saw; its folder is unknown.
      ["Old sketch", ""],
      // The untitled recent is left out; the open tab is listed elsewhere.
      ["Landscape", "Personal"],
      ["Payments platform", "Team Platform"],
    ],
  );
  for (const doc of docs) assert.equal(doc.path, ui.managedPath(doc.id));
  assert.ok(!docs.some((doc) => doc.id === f.untitled.id));
  assert.ok(!docs.some((doc) => doc.id === f.shown.id));
});

test("search hits join the list once each (the DG-111 step 6 seam)", () => {
  const f = fixture();
  const elsewhere = documentBody({ folderId: uuid(), title: "Archive map" });
  const docs = ui.paletteDocuments({
    ...f.input,
    hits: [elsewhere, f.payments],
  });
  assert.deepEqual(
    docs.map((doc) => doc.title),
    [
      "Checkout flow",
      "Old sketch",
      "Archive map",
      "Landscape",
      "Payments platform",
    ],
  );
  assert.equal(docs.filter((doc) => doc.id === f.payments.id).length, 1);
});

test("the hosted palette shows titles and folders, never the internal path", () => {
  const f = fixture();
  const hostedDocs = ui.paletteDocuments(f.input);
  const byId = new Map(hostedDocs.map((doc) => [doc.id, doc]));
  const runOpen = () => {};
  const entries = [
    // The open tab, then the hosted documents; a hosted session never lists the local tree.
    ui.documentEntry({
      path: ui.managedPath(f.shown.id),
      title: f.shown.title,
      doc: byId.get(f.shown.id),
      folders: f.input.folders,
      runOpen,
    }),
    ...hostedDocs.map((doc) =>
      ui.documentEntry({
        path: doc.path,
        title: doc.title,
        doc,
        folders: f.input.folders,
        runOpen,
      }),
    ),
  ];
  for (const entry of entries) {
    assert.ok(!entry.id.includes(ui.MANAGED_PATH_PREFIX), entry.id);
    assert.ok(
      !(entry.keywords ?? []).some((word) =>
        word.includes(ui.MANAGED_PATH_PREFIX),
      ),
    );
    assert.ok(!(entry.location ?? "").includes(ui.MANAGED_PATH_PREFIX));
  }
  const checkout = entries.find((entry) => entry.title === "Checkout flow");
  assert.equal(checkout.location, "Team Platform");
  assert.equal(checkout.group, "diagrams");
  const markup = renderRows(entries);
  for (const title of [
    "Open already",
    "Checkout flow",
    "Old sketch",
    "Landscape",
    "Payments platform",
    "Team Platform",
  ])
    assert.ok(markup.includes(title), `${title} is listed`);
  assert.ok(!markup.includes(ui.MANAGED_PATH_PREFIX), markup);
});

test("local mode still lists the closed workspace files with their paths", () => {
  const files = ui.paletteFiles({
    files: [
      { path: "examples/lakehouse-aws.yaml", title: "Lakehouse" },
      { path: "examples/untitled.yaml", title: null },
      { path: "examples/open.yaml", title: "Open" },
    ],
    open: new Set(["examples/open.yaml"]),
  });
  assert.deepEqual(files, [
    {
      path: "examples/lakehouse-aws.yaml",
      value: "file examples/lakehouse-aws.yaml",
      keywords: ["Lakehouse"],
      title: "Lakehouse",
      detail: "examples/lakehouse-aws.yaml",
    },
    {
      path: "examples/untitled.yaml",
      value: "file examples/untitled.yaml",
      keywords: ["untitled"],
      title: "untitled",
      detail: "examples/untitled.yaml",
    },
  ]);
  const runOpen = () => {};
  const entries = [{ path: "examples/open.yaml", title: "Open" }, ...files].map(
    (file) =>
      ui.documentEntry({
        path: file.path,
        title: file.title,
        doc: undefined,
        folders: [],
        runOpen,
      }),
  );
  assert.deepEqual(
    entries.map((entry) => [entry.id, entry.group, entry.location]),
    [
      ["doc:examples/open.yaml", "diagrams", "examples/open.yaml"],
      [
        "doc:examples/lakehouse-aws.yaml",
        "diagrams",
        "examples/lakehouse-aws.yaml",
      ],
      ["doc:examples/untitled.yaml", "diagrams", "examples/untitled.yaml"],
    ],
  );
  const markup = renderRows(entries);
  assert.ok(
    markup.includes("examples/open.yaml"),
    "a local tab shows its path",
  );
  assert.ok(markup.includes("examples/lakehouse-aws.yaml"));
});

/** A recording fake of the client and area source the hosted store uses. */
function fakeHosted(f, { missing = new Set() } = {}) {
  const calls = [];
  const client = {
    async listDocuments({ view, folderId }) {
      calls.push(`list ${view} ${folderId}`);
      return page([]);
    },
    async listLibrary({ folderId, cursor }) {
      calls.push(`library ${folderId} ${cursor ?? "first"}`);
      return page([]);
    },
    async getDocument(id) {
      calls.push(`get ${id}`);
      if (missing.has(id))
        throw new ui.ManagedApiError(404, "not-found", "Not found.");
      return {
        value: documentBody({
          id,
          folderId: f.team.id,
          title: "Fetched title",
        }),
        etag: '"1"',
      };
    },
    // A refused author read falls back to the published read; a missing document has neither.
    async getPublishedDocument(id) {
      calls.push(`published ${id}`);
      throw new ui.ManagedApiError(404, "not-found", "Not found.");
    },
  };
  const source = {
    async personal() {
      calls.push("personal");
      return {
        status: "ready",
        root: f.personalRoot,
        folders: [],
        cursor: null,
        createFolder: async () => f.personalRoot,
      };
    },
    async sharedFolders() {
      calls.push("shared");
      return page([f.team]);
    },
  };
  return { client, source, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("priming loads what is missing, asks each untitled recent once, and lists folders only for a query", async () => {
  const f = fixture();
  const gone = uuid();
  const fake = fakeHosted(f, { missing: new Set([gone]) });
  ui.configureManaged({ client: fake.client, source: fake.source });
  ui.resetPaletteTitleRequests();
  ui.recentManagedStore.set({
    items: [
      { id: f.untitled.id, kind: "diagram", openedAt: 3 },
      { id: gone, kind: "diagram", openedAt: 2 },
      { id: f.remembered.id, kind: "diagram", openedAt: 1, title: "Old" },
    ],
  });

  ui.primeHostedPalette("");
  await settle();
  assert.deepEqual(fake.calls.sort(), [
    `get ${f.untitled.id}`,
    `get ${gone}`,
    "personal",
    `published ${gone}`,
    "shared",
  ]);
  // The server's title reaches the recent store; a missing document leaves Recent.
  const items = ui.recentManagedStore.get().items;
  assert.equal(
    items.find((item) => item.id === f.untitled.id)?.title,
    "Fetched title",
  );
  assert.ok(!items.some((item) => item.id === gone));

  fake.calls.length = 0;
  ui.primeHostedPalette("");
  await settle();
  // Now the Personal root's documents (what the hosted Home loads), and no second title read.
  assert.deepEqual(fake.calls.sort(), [
    `library ${f.personalRoot.id} first`,
    `list mine ${f.personalRoot.id}`,
    `list shared-drafts ${f.personalRoot.id}`,
  ]);

  fake.calls.length = 0;
  ui.primeHostedPalette("  ");
  await settle();
  assert.deepEqual(fake.calls, [], "a blank query loads nothing more");

  ui.primeHostedPalette("pay");
  await settle();
  // Each folder asks the library for its own published documents.
  assert.deepEqual(fake.calls.sort(), [
    `library ${f.team.id} first`,
    `list mine ${f.team.id}`,
    `list shared-drafts ${f.team.id}`,
  ]);
  assert.equal(ui.PALETTE_FOLDER_LIMIT, 100);
});
