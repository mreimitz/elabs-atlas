/**
 * Hosted New diagram uses the shared Create dialog (owner decision of 2026-10-06). Its hosted
 * target: the folder tree is the caller's Personal tree plus the folder an entry point asked
 * for, folders read by name, and creating sends exactly the preview's text to the server and
 * opens the new document in edit mode. No DOM, no server: a scripted fetch.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  folder,
  respond,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";
import { HASH, publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/managed-create-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

const personal = folder({ name: "Dana's area", ownerIds: [SUBJECT] });
const designs = folder({ name: "Designs", parentId: personal.id });
const drafts = folder({ name: "Drafts", parentId: designs.id });
const team = folder({ name: "Team Platform" });

function prepare(fetcher = async () => respond(500, {})) {
  ui.configureManaged({ client: ui.createManagedClient(fetcher) });
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personal,
        folders: [designs, drafts],
        cursor: null,
        createFolder: async () => personal,
      },
    },
    shared: { ...state.shared, status: "ready", folders: [team] },
  });
}

test("the folder tree is the Personal tree, named Personal, plus an entry point's folder", () => {
  prepare();
  const names = (nodes) =>
    nodes.map((node) =>
      node.children.length ? [node.name, names(node.children)] : node.name,
    );
  assert.deepEqual(names(ui.managedFolderTree([])), [
    ["Personal", [["Designs", ["Drafts"]]]],
  ]);
  assert.deepEqual(names(ui.managedFolderTree([team.id])), [
    ["Personal", [["Designs", ["Drafts"]]]],
    "Team Platform",
  ]);
  const target = ui.managedCreateTarget;
  assert.equal(target.initialFolder(undefined), personal.id);
  assert.equal(target.initialFolder({ folder: team.id }), team.id);
  assert.deepEqual(target.trail(drafts.id), ["Personal", "Designs", "Drafts"]);
  assert.deepEqual(target.ancestors(drafts.id), [personal.id, designs.id]);
  assert.equal(target.roleOf(team.id), "diagram");
});

test("a component is saved as one in the chosen folder, the Personal top included (DG-297)", () => {
  prepare();
  const target = ui.managedCreateTarget;
  assert.equal(target.roleOf(personal.id, "component"), "component");
});

/** The entries one group of Start from lists. */
const inGroup = (entries, group) =>
  entries.filter((entry) => ui.starterGroup(entry) === group);

test("the starters are the release's, for every kind", async () => {
  prepare();
  const { sources, files } = await ui.managedCreateTarget.load();
  assert.deepEqual(files, []);
  assert.ok(sources.length > 1);
  assert.ok(sources.every((source) => source.path.startsWith("starters/")));
  const sequence = ui.listStarters("sequence", sources);
  assert.ok(sequence.some((entry) => entry.origin === "starter"));
});

test("creating sends exactly the preview's text and opens the new document for editing", async () => {
  const sent = [];
  const created = documentBody({ folderId: designs.id, title: "Checkout" });
  prepare(async (input, init = {}) => {
    const path = new URL(String(input), "http://x").pathname;
    if (path === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (path === "/api/v1/documents" && init.method === "POST") {
      sent.push(JSON.parse(init.body));
      return respond(201, created, { ETag: '"1"' });
    }
    return respond(200, { items: [], nextCursor: null });
  });
  ui.setManagedRoutes(true);
  const { sources } = await ui.managedCreateTarget.load();
  const starter = ui
    .listStarters("process", sources)
    .find((entry) => entry.origin === "starter");
  const input = {
    kind: "process",
    role: "diagram",
    name: "Checkout",
    description: "How an order is paid.",
    folder: designs.id,
    starter,
    link: null,
  };
  const result = await ui.managedCreateTarget.create(input);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].folderId, designs.id);
  assert.equal(sent[0].title, "Checkout");
  assert.equal(sent[0].kind, "diagram");
  assert.equal(sent[0].yaml, ui.textFor(input));
  assert.equal(sent[0].schemaVersion, "2");
  assert.ok("open" in result);
  result.open();
  const path = `atlas:managed:${created.id}`;
  assert.equal(window.location.hash, `#m/doc/${created.id}`);
  assert.equal(ui.modeStore.get().modes[path], "edit");
  assert.ok(ui.modeStore.get().openPaths.includes(path));
  ui.setManagedRoutes(false);
});

// ── DG-200 (owner decision 2026-10-26): Template lists Public/Templates' diagrams ──────────

const publicRoot = folder({ name: "Public", slot: "public-root" });
const templatesFolder = folder({
  name: "Templates",
  parentId: publicRoot.id,
  slot: "public-templates",
});
const LANDSCAPE = [
  "# A comment the copy keeps.",
  'diagram: "1"',
  "title: Customer landscape",
  "description: Where the customer's data lives.",
  "zones:",
  "  - id: cloud",
  "    title: Cloud",
  "",
].join("\n");
const PIPELINE = [
  'diagram: "2"',
  "kind: process",
  "title: Order pipeline",
  "steps:",
  "  - { id: start, type: start, title: Start }",
  "  - { id: done, type: end, title: Done }",
  "next:",
  "  - start -> done",
  "",
].join("\n");

/**
 * A Public area whose Templates folder holds `templates` (`template()` results); `texts` are the
 * published YAML by document ID (a template without one is unreadable).
 */
function withTemplates(templates, texts, extra = {}) {
  const items = templates.map((entry) => entry.document);
  const sent = [];
  const reads = [];
  prepare(async (input, init = {}) => {
    const url = new URL(String(input), "http://x");
    if (url.pathname === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (url.pathname === "/api/v1/library") {
      reads.push(url.searchParams.get("folderId"));
      if (extra.libraryStatus)
        return respond(extra.libraryStatus, {
          code: "not-found",
          error: "Refused.",
        });
      return respond(200, { items, nextCursor: null });
    }
    const published = /^\/api\/v1\/documents\/([^/]+)\/published$/.exec(
      url.pathname,
    );
    if (published) {
      const body = templates.find(
        (entry) => entry.document.id === published[1],
      );
      if (!body || !(published[1] in texts))
        return respond(404, { code: "not-found", error: "Gone." });
      return respond(200, {
        ...body,
        snapshot: {
          ...body.snapshot,
          root: { ...body.snapshot.root, yaml: texts[published[1]] },
        },
      });
    }
    if (url.pathname === "/api/v1/documents" && init.method === "POST") {
      sent.push(JSON.parse(init.body));
      return respond(
        201,
        documentBody({ folderId: designs.id, title: "Checkout" }),
        { ETag: '"1"' },
      );
    }
    return respond(500, {});
  });
  ui.managedNavStore.set({
    public: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: publicRoot,
        folders: [templatesFolder],
        cursor: null,
      },
    },
  });
  return { sent, reads };
}

/**
 * A published document of Public/Templates: its listing item is `.document`; `components` are
 * the pinned component texts its snapshot carries.
 */
function item(title, kind = "diagram", components = []) {
  const body = publishedBody({ title, kind });
  return {
    ...body,
    snapshot: { ...body.snapshot, components },
    document: { ...body.document, folderId: templatesFolder.id },
  };
}

/** A component of a snapshot, as `RenderSnapshot.components` lists it. */
function component(reference, source) {
  return {
    reference,
    snapshotId: `snapshot:${crypto.randomUUID().replaceAll("-", "")}`,
    yaml: 'diagram: "1"\ntitle: Part\n',
    schemaVersion: "1",
    contentHash: HASH,
    ...(source ? { source } : {}),
  };
}

/** A template linking two published components, one of them pinned by revision. */
const LINKED = [
  'diagram: "1"',
  "title: Linked landscape",
  "nodes:",
  "  - id: tenant",
  "    ref: ws/components/tenant",
  "  - id: gateway",
  "    ref: ws/components/gateway",
  "",
].join("\n");
const TENANT = {
  documentId: crypto.randomUUID(),
  revisionId: crypto.randomUUID(),
  publicationId: crypto.randomUUID(),
};
const GATEWAY = {
  documentId: crypto.randomUUID(),
  revisionId: crypto.randomUUID(),
  publicationId: null,
};
const LINKED_COMPONENTS = [
  component("ws/components/tenant", TENANT),
  component("ws/components/gateway", GATEWAY),
  // What a linked component links in turn: the snapshot carries it, the new diagram names it
  // nowhere, so it is not pinned (as the starter seed pins only the references a file names).
  component("ws/components/nested", {
    documentId: crypto.randomUUID(),
    revisionId: crypto.randomUUID(),
    publicationId: crypto.randomUUID(),
  }),
];
const LINKED_PINS = [
  {
    kind: "diagram",
    reference: "ws/components/tenant",
    source: { type: "publication", publicationId: TENANT.publicationId },
  },
  {
    kind: "diagram",
    reference: "ws/components/gateway",
    source: {
      type: "revision",
      documentId: GATEWAY.documentId,
      revisionId: GATEWAY.revisionId,
    },
  },
];

test("Template lists the readable diagrams of Public/Templates for the chosen kind, by title, searchable", async () => {
  const landscape = item("Customer landscape");
  const pipeline = item("Order pipeline");
  const notes = item("Meeting notes", "doc");
  const gone = item("Withdrawn");
  const { reads } = withTemplates([landscape, pipeline, notes, gone], {
    [landscape.document.id]: LANDSCAPE,
    [pipeline.document.id]: PIPELINE,
    [notes.document.id]: "# {{title}}\n",
  });
  const { sources } = await ui.managedCreateTarget.load();
  assert.deepEqual(reads, [templatesFolder.id], "one listing of the folder");
  // Architecture: the landscape only; the process template, the document and the unreadable
  // diagram are not under it.
  const architecture = ui.listStarters("architecture", sources);
  const templates = inGroup(architecture, "template");
  assert.deepEqual(
    templates.map((entry) => [entry.id, entry.label, entry.description]),
    [
      [
        landscape.document.id,
        "Customer landscape",
        "Where the customer's data lives.",
      ],
    ],
  );
  assert.equal(templates[0].path, "Public / Templates / Customer landscape");
  assert.equal(templates[0].origin, "template");
  assert.equal(templates[0].unreadable, false);
  // The bundled starters stay Blank and Example.
  assert.equal(inGroup(architecture, "blank").length, 1);
  assert.ok(inGroup(architecture, "example").length > 0);
  assert.ok(
    inGroup(architecture, "example").every(
      (entry) => entry.origin === "starter",
    ),
  );
  // Process lists its own template.
  const process = ui.listStarters("process", sources);
  assert.deepEqual(
    inGroup(process, "template").map((entry) => entry.label),
    ["Order pipeline"],
  );
  // A kind with no template lists none.
  assert.deepEqual(
    inGroup(ui.listStarters("sequence", sources), "template"),
    [],
  );
});

test("creating from a hosted template writes the template's YAML with the new name and description", async () => {
  const landscape = item("Customer landscape");
  const { sent } = withTemplates([landscape], {
    [landscape.document.id]: LANDSCAPE,
  });
  ui.setManagedRoutes(true);
  const { sources } = await ui.managedCreateTarget.load();
  const starter = ui
    .listStarters("architecture", sources)
    .find((entry) => entry.id === landscape.document.id);
  const input = {
    kind: "architecture",
    role: "diagram",
    name: "Checkout",
    description: "How an order is paid.",
    folder: designs.id,
    starter,
    link: null,
  };
  await ui.managedCreateTarget.create(input);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].yaml, ui.textFor(input));
  assert.equal(
    sent[0].yaml,
    LANDSCAPE.replace("title: Customer landscape", 'title: "Checkout"').replace(
      "description: Where the customer's data lives.",
      'description: "How an order is paid."',
    ),
    "the template's own lines and comment are kept; only title and description change",
  );
  assert.equal(sent[0].folderId, designs.id);
  assert.equal(sent[0].kind, "diagram");
  assert.equal(sent[0].schemaVersion, "1");
  assert.deepEqual(sent[0].dependencySelections, [], "it links nothing");
  ui.setManagedRoutes(false);
});

test("creating from a hosted template that links components pins them as the template does", async () => {
  const linked = item("Linked landscape", "diagram", LINKED_COMPONENTS);
  const { sent } = withTemplates([linked], {
    [linked.document.id]: LINKED,
  });
  ui.setManagedRoutes(true);
  const { sources } = await ui.managedCreateTarget.load();
  const entries = ui.listStarters("architecture", sources);
  const base = {
    kind: "architecture",
    role: "diagram",
    name: "Checkout",
    description: "",
    folder: designs.id,
    link: null,
  };
  await ui.managedCreateTarget.create({
    ...base,
    starter: entries.find((entry) => entry.id === linked.document.id),
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].dependencySelections, LINKED_PINS);
  // An Example (a bundled starter) still sends no pins.
  await ui.managedCreateTarget.create({
    ...base,
    starter: inGroup(entries, "example")[0],
  });
  assert.deepEqual(sent[1].dependencySelections, []);
  ui.setManagedRoutes(false);
});

test("templatePins: the snapshot's source for each reference the text names, nothing else", () => {
  assert.deepEqual(ui.templatePins(LINKED, LINKED_COMPONENTS), LINKED_PINS);
  // A component the caller may not read has no source: it is left unpinned.
  assert.deepEqual(
    ui.templatePins(LINKED, [
      component("ws/components/tenant"),
      component("ws/components/gateway", GATEWAY),
    ]),
    [LINKED_PINS[1]],
  );
  assert.deepEqual(ui.templatePins("{ not: [yaml", LINKED_COMPONENTS), []);
  assert.deepEqual(ui.templatePins(LANDSCAPE, LINKED_COMPONENTS), []);
  // Only a hosted template starter carries pins.
  const listed = [{ id: "t-1", pins: LINKED_PINS }];
  assert.deepEqual(
    ui.createPins({ id: "t-1", origin: "template" }, listed),
    LINKED_PINS,
  );
  assert.deepEqual(ui.createPins({ id: "t-1", origin: "starter" }, listed), []);
  assert.deepEqual(
    ui.createPins({ id: "t-2", origin: "template" }, listed),
    [],
  );
  assert.deepEqual(ui.createPins(null, listed), []);
});

test("a person who cannot read Public/Templates gets no templates and no error", async () => {
  withTemplates([], {}, { libraryStatus: 404 });
  const loaded = await ui.managedCreateTarget.load();
  assert.ok(loaded.sources.every((source) => !source.template));
  assert.ok(loaded.sources.length > 1, "the bundled starters are still there");
  assert.deepEqual(
    inGroup(ui.listStarters("architecture", loaded.sources), "template"),
    [],
  );
  // The folders still load: the failed read changes nothing else.
  assert.equal(typeof loaded.folders, "function");
  assert.ok(loaded.folders("").length > 0);
});

test("templateStarterSources: each template is a source named by its ID, found under Template only", () => {
  const sources = ui.templateStarterSources([
    { id: "t-1", title: "Customer landscape", text: LANDSCAPE },
    { id: "t-2", title: "Same title", text: LANDSCAPE },
    { id: "t-3", title: "Same title", text: LANDSCAPE },
  ]);
  assert.deepEqual(
    sources.map((source) => [source.template?.id, source.path, source.title]),
    [
      ["t-1", "Public / Templates / Customer landscape", "Customer landscape"],
      ["t-2", "Public / Templates / Same title", "Same title"],
      ["t-3", "Public / Templates / Same title", "Same title"],
    ],
  );
  const entries = ui.listStarters("architecture", sources);
  // Two templates with one title stay two entries.
  assert.deepEqual(
    inGroup(entries, "template").map((entry) => entry.id),
    ["t-1", "t-2", "t-3"],
  );
  assert.deepEqual(inGroup(entries, "example"), []);
});

// ── DG-587: tables ───────────────────────────────────────────────────────────────────────

const madeTable = (yaml, more = {}) =>
  JSON.stringify({
    workbook: null,
    tables: [{ key: "table", yaml }],
    withRows: false,
    rows: null,
    ...more,
  });
const TASKS = [
  "table: 1",
  "title: Tasks",
  "one: task",
  "columns:",
  "  - { key: name, label: Task, type: text }",
  "  - { key: who, label: Who, type: person }",
  "views:",
  "  - { id: all, name: All, kind: grid }",
  "examples:",
  '  - { name: Plan, who: "@me" }',
  "",
].join("\n");

/** Every write with its body; `answer(path, body)` may refuse one. */
async function writes(text, answer = () => null) {
  const sent = [];
  const created = documentBody({ folderId: designs.id, title: "Tasks" });
  const fetcher = async (input, init = {}) => {
    const path = new URL(String(input), "http://x").pathname;
    if (path === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (path === "/api/session")
      return respond(200, {
        version: 2,
        mode: "managed",
        userAuthorizationEnforced: true,
        deploymentRole: "employee",
        subject: { id: SUBJECT, tenantId: SUBJECT, displayName: "Dana" },
        capabilities: {},
      });
    if (init.method !== "POST")
      return respond(200, { items: [], nextCursor: null });
    const body = JSON.parse(init.body);
    sent.push([path, body]);
    const refused = answer(path, body);
    if (refused) return refused;
    if (path.endsWith("/rows"))
      return respond(201, {
        rows: body.rows.map((_, i) => ({ id: `r${i}`, version: 1 })),
      });
    return path === "/api/v1/workbooks"
      ? respond(201, { document: created, tables: [] })
      : respond(201, created, { ETag: '"1"' });
  };
  prepare(fetcher);
  globalThis.fetch = fetcher;
  const result = await ui.managedCreateTarget.tables.create({
    name: "Tasks",
    folder: designs.id,
    text,
  });
  assert.ok("open" in result);
  return sent;
}

test("an empty table is stored without its example rows", async () => {
  const sent = await writes(madeTable(TASKS));
  assert.deepEqual(
    sent.map(([path]) => path),
    ["/api/v1/documents"],
  );
  assert.equal(sent[0][1].kind, "table");
  assert.doesNotMatch(sent[0][1].yaml, /examples/);
});

test("a person's own rows follow the new table, at most 500 a request, in order", async () => {
  const rows = Array.from({ length: 501 }, (_, i) => ({ name: `Task ${i}` }));
  const sent = await writes(madeTable(TASKS, { withRows: true, rows }));
  assert.deepEqual(
    sent.slice(1).map(([, body]) => body.rows.length),
    [500, 1],
  );
  assert.deepEqual(sent[2][1].rows, [{ cells: { name: "Task 500" } }]);
});

test("an example's person is whoever creates the table", async () => {
  const sent = await writes(madeTable(TASKS, { withRows: true }));
  assert.deepEqual(sent[1][1].rows, [
    { cells: { name: "Plan", who: SUBJECT } },
  ]);
});

test("a table whose rows are refused is still opened", async () => {
  const rows = [{ name: "A" }];
  const sent = await writes(
    madeTable(TASKS, { withRows: true, rows }),
    (path) =>
      path.endsWith("/rows")
        ? respond(400, { error: "invalid-request" })
        : null,
  );
  assert.equal(sent.length, 2);
});

test("several tables are made in one request", async () => {
  const tables = [
    { key: "a", yaml: TASKS },
    { key: "b", yaml: TASKS },
  ];
  const sent = await writes(
    madeTable(TASKS, {
      workbook: "workbook: 1\ntitle: Plan\n",
      tables,
      withRows: true,
    }),
  );
  assert.deepEqual(sent, [
    [
      "/api/v1/workbooks",
      {
        folderId: designs.id,
        yaml: "workbook: 1\ntitle: Plan\n",
        tables,
        rows: "examples",
      },
    ],
  ]);
});

// ── From a template (DG-557) ────────────────────────────────────────────────

/** Creates `kind` from a template; `answer` replies to each request by method and path. */
async function fromTemplate(kind, template, answer) {
  const sent = [];
  const made = documentBody({ folderId: designs.id, title: "Q1" });
  prepare(async (path, init = {}) => {
    const url = new URL(path, "http://atlas.test");
    if (url.pathname === "/api/auth/csrf") return respond(200, { token: CSRF });
    sent.push([
      init.method ?? "GET",
      url.pathname,
      init.body ? JSON.parse(init.body) : undefined,
    ]);
    return (
      answer?.(init.method ?? "GET", url.pathname, made) ??
      respond(201, made, { ETag: '"1"' })
    );
  });
  const result = ui.managedCreateTarget[kind].create({
    name: "Q1",
    folder: designs.id,
    text: "the preview's text",
    template,
  });
  return { sent, result, made };
}
const TEMPLATE_ID = "00000000-0000-4000-8000-00000000aa01";
const PUBLICATION_ID = "00000000-0000-4000-8000-00000000aa02";
const FROM = { id: TEMPLATE_ID, publicationId: PUBLICATION_ID };
const NEW_DOCUMENT = `/api/v1/documents/${TEMPLATE_ID}/new-document`;

for (const [kind, more] of [
  ["documents", {}],
  ["documents", { design: "narrow" }],
  ["documents", { design: null }],
  ["stories", { design: "corporate" }],
  ["stories", { design: null }],
  ["whiteboards", {}],
])
  test(`${kind} from a template send its ID, never its text ${JSON.stringify(more)}`, async () => {
    const { sent, result } = await fromTemplate(kind, { ...FROM, ...more });
    assert.ok("open" in (await result));
    // What it reads again afterwards, to show the new document, is not a create.
    assert.deepEqual(
      sent.filter(([method]) => method !== "GET"),
      [
        [
          "POST",
          NEW_DOCUMENT,
          {
            folderId: designs.id,
            title: "Q1",
            publicationId: PUBLICATION_ID,
            ...more,
          },
        ],
      ],
    );
  });

test("a template published again since the window opened says what to do", async () => {
  const { result } = await fromTemplate("documents", FROM, () =>
    respond(412, errorBody("precondition-failed")),
  );
  await assert.rejects(result, {
    message: ui.TEMPLATE_CREATE_LABELS.moved,
  });
});

// ── DG-592: a workbook from an Excel file ────────────────────────────────────────────────

test("an Excel file makes no workbook under Catalog, and the server decides about Public", async () => {
  const requests = [];
  prepare(async (...args) => {
    requests.push(args);
    return respond(500, {});
  });
  const catalog = folder({ name: "Catalog", slot: "catalog-root" });
  const below = folder({ name: "Patterns", parentId: catalog.id });
  const open = folder({ name: "Public", slot: "public-root" });
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    shared: { ...state.shared, folders: [catalog, below, open] },
  });
  const file = new File(["x"], "budget.xlsx");
  for (const id of [catalog.id, below.id])
    await assert.rejects(
      ui.managedCreateTarget.workbooks.create({ folder: id, file }),
      {
        message:
          "A workbook cannot be saved under Catalog; choose another folder.",
      },
    );
  for (const id of [personal.id, open.id]) {
    const result = await ui.managedCreateTarget.workbooks.create({
      folder: id,
      file,
    });
    assert.equal(typeof result.open, "function");
  }
  // Nothing is asked or written before the import window has the file.
  assert.equal(requests.length, 0);
});
