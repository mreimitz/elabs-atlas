/**
 * DG-110 step 4: linking new components from the editor in a hosted document. A published
 * diagram or component the person can see, and a draft they may edit (owner decision
 * 2026-10-28), is offered as `ws/<document id>`; a save of a newly typed one sends exactly one
 * pin (`addedDependencySelections`, inherited pins stay with the server): the publication, else
 * the draft's current revision. A shared document is never offered a private draft. A reference
 * that resolves to nothing is never pinned and shows local mode's `ref-missing`. Local documents
 * keep their workspace behaviour. Real managed client over a
 * scripted fetch; every save body is checked against schema/managed-api.v1.json.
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
  managedValidator,
  respond,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { renderSnapshot } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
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
/** Requests the stores make on their own (listings, catalog). */
const ambient = [];
/** The hosted API reads among them (the catalog service's own fallback load is not one). */
const hostedReads = () => ambient.filter((url) => url.startsWith("/api/v1/"));
globalThis.fetch = async (input) => {
  ambient.push(String(input));
  return new Response(null, { status: 404 });
};
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/hosted-component-links-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const HASH = `sha256:${"b".repeat(64)}`;
const TENANT_REF = "ws/components/qbit-cloud-tenant";
const TENANT_YAML =
  'diagram: "1"\ntitle: Qbit Cloud tenant\nnodes: [{ id: hub }]\n';
const GATEWAY_YAML =
  'diagram: "1"\ntitle: Data gateway\nnodes: [{ id: gw }, { id: agent }]\n';

// The library: a seeded Components folder holding a published component, a draft one and
// the open document's own (published) entry; a published diagram in a team folder.
const personalRoot = folder({ name: "Personal", ownerIds: [uuid(9001)] });
const components = folder({ name: "Components" });
const team = folder({ name: "Team" });
const OWN = uuid();
const own = documentBody({
  id: OWN,
  folderId: components.id,
  title: "Checkout",
  kind: "component",
  publicationId: uuid(),
});
const gateway = documentBody({
  folderId: components.id,
  title: "Data gateway",
  kind: "component",
  publicationId: uuid(),
});
const draft = documentBody({
  folderId: components.id,
  title: "Draft broker",
  kind: "component",
  publicationId: null,
});
const report = documentBody({
  folderId: team.id,
  title: "Quarterly report",
  kind: "diagram",
  publicationId: uuid(),
});
const UNKNOWN = uuid();
// Never offered to the shared open document: a private draft (the server refuses the pin), a
// draft this person may only read, and a Markdown document (never a part).
const privateDraft = documentBody({
  folderId: team.id,
  title: "Private sketch",
  kind: "diagram",
  visibility: "private",
  publicationId: null,
});
const readOnlyDraft = documentBody({
  folderId: team.id,
  title: "Read only plan",
  kind: "diagram",
  publicationId: null,
  canEdit: false,
});
const note = documentBody({
  folderId: team.id,
  title: "Release note",
  kind: "doc",
  publicationId: uuid(),
});
// A component this person may read only as published: the library lists it (no draft head),
// the author read is 404 and the published read answers.
const SENSOR_YAML =
  'diagram: "1"\ntitle: Edge sensor\nnodes: [{ id: probe }]\n';
const sensorOwner = { id: uuid(), displayName: "Bea Author" };
const sensorSnapshot = renderSnapshot(SENSOR_YAML);
const sensor = {
  id: uuid(),
  folderId: components.id,
  title: "Edge sensor",
  kind: "component",
  owner: sensorOwner,
  publicationId: uuid(),
  publicationNumber: 1,
  publishedAt: "2026-10-10T10:00:00.000Z",
  displayMetadataStatus: "recorded",
};
const sensorRead = {
  document: sensor,
  publication: {
    id: sensor.publicationId,
    documentId: sensor.id,
    number: 1,
    revisionId: sensorSnapshot.root.revisionId,
    author: sensorOwner,
    approver: sensorOwner,
    createdAt: sensor.publishedAt,
    rendererVersion: "atlas-1",
    title: sensor.title,
    kind: "component",
    displayMetadataStatus: "recorded",
  },
  snapshot: sensorSnapshot,
  access: { role: "reader", capabilities: {}, boundaryId: null },
};
const readOnly = new Map([[sensor.id, sensorRead]]);

const listing = (items) => ({
  status: "ready",
  error: null,
  items,
  cursors: { mine: null, "shared-drafts": null },
});
/** The hosted listings as the sidebar and collection pages hold them once loaded. */
function showLibrary() {
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personalRoot,
        folders: [],
        cursor: null,
        canCreateFolder: true,
      },
    },
    shared: {
      status: "ready",
      error: null,
      folders: [components, team],
      cursor: null,
    },
    index: { status: "ready", error: null, folders: [] },
    documents: {
      [personalRoot.id]: listing([]),
      [components.id]: listing([own, gateway, draft]),
      [team.id]: listing([report, privateDraft, readOnlyDraft, note]),
    },
  });
}

/** The open hosted document pins the tenant component (its render snapshot). */
function showHosted(text = "") {
  ui.diagramStore.set({ path: ui.managedPath(OWN), text });
  ui.putComponentFiles(
    ui.snapshotComponentFiles({
      components: [{ reference: TENANT_REF, yaml: TENANT_YAML }],
    }),
  );
}

/** A diagram whose last line is the last reference (completion asks at the text's end). */
const DOC = (...refs) =>
  `diagram: "1"\ntitle: Checkout\nnodes:\n  - id: api${refs
    .map((ref, i) => `\n  - id: n${i}\n    ref: ${ref}`)
    .join("")}`;

/**
 * A Monaco double: one model, the completion provider the language service registers. `view`
 * overrides the editor's own parts; with one, the provider stays registered until
 * `view.release()`.
 */
function complete(text, at = text.length, view = null) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1)
    if (text[i] === "\n") starts.push(i + 1);
  const model = {
    getValue: () => text,
    getVersionId: () => 1,
    isDisposed: () => false,
    onWillDispose: () => ({ dispose() {} }),
    getOffsetAt: ({ lineNumber, column }) =>
      starts[lineNumber - 1] + column - 1,
    getPositionAt(offset) {
      let line = starts.length - 1;
      while (starts[line] > offset) line -= 1;
      return { lineNumber: line + 1, column: offset - starts[line] + 1 };
    },
  };
  const providers = {};
  const register = (name) => (_language, provider) => {
    providers[name] = provider;
    return { dispose() {} };
  };
  const monaco = {
    Range: class {
      constructor(a, b, c, d) {
        Object.assign(this, {
          startLineNumber: a,
          startColumn: b,
          endLineNumber: c,
          endColumn: d,
        });
      }
    },
    editor: { EditorOption: { readOnly: 91 } },
    languages: {
      CompletionItemKind: {
        Value: 1,
        Reference: 2,
        File: 3,
        Color: 4,
        EnumMember: 5,
        Snippet: 6,
      },
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
      registerCompletionItemProvider: register("completion"),
      registerHoverProvider: register("hover"),
    },
  };
  const release = ui.registerDiagramLanguage(
    {
      getModel: () => model,
      getOption: () => false,
      onDidDispose: () => ({ dispose() {} }),
      getPosition: () => model.getPositionAt(at),
      getDomNode: () => null,
      trigger() {},
      ...view,
    },
    monaco,
  );
  if (view) view.release = release;
  return providers.completion
    .provideCompletionItems(
      model,
      model.getPositionAt(at),
      {},
      {
        isCancellationRequested: false,
      },
    )
    .then(({ suggestions }) => {
      if (!view) release();
      return suggestions.filter((item) => item.label.startsWith("ws/"));
    });
}

test("completions offer unpinned published diagrams and components and editable drafts as ws/<document id>", async () => {
  showLibrary();
  showHosted();
  ambient.length = 0;
  const items = await complete(DOC("ws/"));
  assert.deepEqual(
    items
      .map((item) => [item.label, item.detail, item.documentation])
      .sort((a, b) => a[0].localeCompare(b[0])),
    [
      // Each by its document ID, beside the pinned one (its seeded name).
      [
        `ws/${gateway.id}`,
        "Data gateway",
        "Published component: Data gateway (Components)",
      ],
      [
        `ws/${draft.id}`,
        "Draft broker",
        "Draft component: Draft broker (Components). Saving links this version; publish it before you publish this diagram.",
      ],
      [
        `ws/${report.id}`,
        "Quarterly report",
        "Published diagram: Quarterly report (Team)",
      ],
      [TENANT_REF, "Qbit Cloud tenant", "Workspace diagram: Qbit Cloud tenant"],
    ],
    "not the open document itself, a private or read-only draft, or a Markdown document",
  );
  assert.deepEqual(
    hostedReads(),
    [],
    "loaded listings are not asked for again",
  );
  // The same offer inside a flow mapping, as the browser proof types it.
  const flow =
    'diagram: "1"\nnodes:\n  - { id: api }\n  - { id: linked, ref: ws/ }';
  assert.ok(
    (await complete(flow, flow.length - 2)).some(
      (item) => item.label === `ws/${gateway.id}`,
    ),
    "offered in a flow mapping too",
  );
  // Typed words match the title, as for a pinned component.
  const typed = await complete(DOC("ws/gate"));
  assert.deepEqual(
    typed.map((item) => item.label),
    [`ws/${gateway.id}`],
  );
  assert.equal(ui.hostedReferenceOf(gateway.id), `ws/${gateway.id}`);
  assert.equal(ui.aliasedDocumentId(`${gateway.id}.yaml`), gateway.id);
  assert.equal(ui.aliasedDocumentId("components/data-gateway.yaml"), null);
});

test("a completion waits for a listing another request is still loading", async () => {
  showLibrary();
  showHosted();
  const loaded = ui.managedNavStore.get().documents;
  // A first request (a trigger character) started the Components listing; it is in flight.
  ui.managedNavStore.set({
    documents: {
      ...loaded,
      [components.id]: { ...listing([]), status: "loading" },
    },
  });
  const pending = complete(DOC("ws/"));
  await new Promise((r) => setTimeout(r, 20));
  ui.managedNavStore.set({ documents: loaded });
  assert.ok(
    (await pending).some((item) => item.label === `ws/${gateway.id}`),
    "the list is read once the listing has arrived, not half loaded",
  );
});

test("a completion loads a known folder's listing it does not hold yet and waits for it", async () => {
  showLibrary();
  showHosted();
  // A top-level folder of the person's own, known through Shared with me; its listing has not
  // been read. The library lists its published component, the authoring views nothing.
  const linkedFolder = folder({ name: "E2E linked components" });
  const linked = { ...sensor, id: uuid(), folderId: linkedFolder.id };
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    shared: {
      ...state.shared,
      folders: [linkedFolder, ...state.shared.folders],
    },
  });
  const before = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost");
    if (url.searchParams.get("folderId") !== linkedFolder.id)
      return before(input);
    await new Promise((r) => setTimeout(r, 200));
    return respond(200, {
      items: url.pathname === "/api/v1/library" ? [linked] : [],
      nextCursor: null,
    });
  };
  try {
    const items = await complete(DOC("ws/"));
    assert.ok(
      items.some((item) => item.label === `ws/${linked.id}`),
      `offered: ${items.map((item) => item.label).join(", ")}`,
    );
  } finally {
    globalThis.fetch = before;
  }
});

test("a component that a listing adds later reopens the open list once; one it already had does not", async () => {
  showLibrary();
  showHosted();
  const asked = [];
  // The list's results are still rendering when the listing grows (as on the CI runner).
  let onScreen = false;
  const view = {
    getDomNode: () => ({ querySelector: () => (onScreen ? {} : null) }),
    trigger: (_source, action) => asked.push(action),
  };
  const first = await complete(DOC("ws/"), undefined, view);
  assert.ok(first.some((item) => item.label === `ws/${gateway.id}`));
  const loaded = ui.managedNavStore.get().documents;
  // The same listing read again: nothing new, nothing asked.
  ui.managedNavStore.set({ documents: { ...loaded } });
  assert.deepEqual(asked, []);
  // A published component arrives in the team folder's listing.
  const late = documentBody({
    folderId: team.id,
    title: "Late broker",
    kind: "component",
    publicationId: uuid(),
  });
  ui.managedNavStore.set({
    documents: { ...loaded, [team.id]: listing([report, late]) },
  });
  assert.deepEqual(asked, [], "not on screen yet: nothing asked");
  onScreen = true;
  await new Promise((r) => setTimeout(r, 300));
  ui.managedNavStore.set({ documents: loaded });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(asked, ["editor.action.triggerSuggest"], "asked once");
  view.release();
});

test("a listing slower than the wait reopens a list still open where it was asked for", async () => {
  showLibrary();
  showHosted();
  const loaded = ui.managedNavStore.get().documents;
  ui.managedNavStore.set({
    documents: {
      ...loaded,
      [components.id]: { ...listing([]), status: "loading" },
    },
  });
  /** An editor whose suggestion list is open or closed, recording what it is asked to run. */
  const view = (open) => {
    const asked = [];
    return {
      asked,
      getDomNode: () => ({
        querySelector: (selector) =>
          open && selector === ".suggest-widget.visible" ? {} : null,
      }),
      trigger: (_source, action) => asked.push(action),
    };
  };
  const open = view(true);
  const closed = view(false);
  const lists = await Promise.all([
    complete(DOC("ws/"), undefined, open),
    complete(DOC("ws/"), undefined, closed),
  ]);
  for (const list of lists)
    assert.ok(
      !list.some((item) => item.label === `ws/${gateway.id}`),
      "the list answers after the wait, without the listing still loading",
    );
  assert.deepEqual(open.asked, [], "nothing is asked before the listing");
  ui.managedNavStore.set({ documents: loaded });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(open.asked, ["editor.action.triggerSuggest"]);
  assert.deepEqual(closed.asked, [], "a closed list is not opened again");
  open.release();
  closed.release();
});

/**
 * A scripted server for the open document: its head pins the tenant; documents answer as the
 * server would for this session (published, draft, unknown); the save route records bodies.
 */
function server(extra = []) {
  const head = revision({ documentId: OWN, yaml: DOC(TENANT_REF) });
  const state = {
    head,
    etag: '"own-1"',
    pins: [{ reference: TENANT_REF, yaml: TENANT_YAML }],
  };
  const saves = [];
  const reads = [];
  const docs = new Map(
    [own, gateway, draft, report, ...extra].map((doc) => [doc.id, doc]),
  );
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (method === "GET") reads.push(url);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    const snapshot =
      /^\/api\/v1\/documents\/([^/]+)\/revisions\/([^/]+)\/snapshot$/.exec(url);
    if (method === "GET" && snapshot) {
      if (snapshot[1] !== OWN || snapshot[2] !== state.head.id)
        return respond(404, errorBody("not-found"));
      return respond(
        200,
        renderSnapshot(state.head.yaml, {
          components: state.pins.map((pin, i) => ({
            reference: pin.reference,
            snapshotId: `snapshot:${String(i).padStart(32, "0")}`,
            yaml: pin.yaml,
            schemaVersion: "1",
            contentHash: HASH,
          })),
        }),
      );
    }
    // A reader's read: the current publication of a document they may not author.
    const publishedRead = /^\/api\/v1\/documents\/([^/]+)\/published$/.exec(
      url,
    );
    if (method === "GET" && publishedRead) {
      const found = readOnly.get(publishedRead[1]);
      return found ? respond(200, found) : respond(404, errorBody("not-found"));
    }
    const document = /^\/api\/v1\/documents\/([^/]+)$/.exec(url);
    if (method === "GET" && document) {
      const found = docs.get(document[1]);
      return found
        ? respond(200, found, { ETag: '"d"' })
        : respond(404, errorBody("not-found"));
    }
    if (method === "POST" && url === `/api/v1/documents/${OWN}/revisions`) {
      const body = JSON.parse(init.body);
      saves.push(body);
      for (const pin of body.addedDependencySelections ?? [])
        state.pins.push({
          reference: pin.reference,
          yaml: docs.get(pin.reference.slice(3)) ? GATEWAY_YAML : "",
        });
      state.head = revision({
        documentId: OWN,
        parentRevisionId: state.head.id,
        yaml: body.yaml,
      });
      state.etag = `"own-${saves.length + 1}"`;
      return respond(201, state.head, { ETag: state.etag });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  const client = ui.createManagedClient(fetcher);
  return { client, state, saves, reads };
}

/** An editing session over a stand-in text store, bound as `use-managed-editing.ts` binds it. */
function editingSession({ client, state }) {
  let shown = { text: "", path: null };
  const listeners = new Set();
  const text = {
    get: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(next, path) {
      shown = { text: next, path };
      listeners.forEach((l) => l());
    },
    markPersisted() {},
    replace(next) {
      shown = { ...shown, text: next };
      listeners.forEach((l) => l());
    },
    rewrite(next) {
      shown = { ...shown, text: next };
      listeners.forEach((l) => l());
    },
    flush: () => true,
    type(next) {
      shown = { ...shown, text: next };
      listeners.forEach((l) => l());
    },
  };
  const editing = ui.createManagedEditing({
    client: () => client,
    text,
    delayMs: 800,
    timers: { set: () => 0, clear() {} },
    addedPins: (yaml, loaded) =>
      ui.addedReferencePins({
        client,
        yaml,
        documentId: loaded.document.id,
        parentRevisionId: loaded.head.id,
        files: ui.currentComponentFiles(),
      }),
  });
  editing.open({ document: own, etag: state.etag, head: state.head });
  return { editing, text };
}

test("typing a published component and saving sends exactly one added publication pin", async () => {
  showHosted();
  const scripted = server();
  const { editing, text } = editingSession(scripted);
  text.type(DOC(TENANT_REF, `ws/${gateway.id}`));
  await editing.saveNow();
  assert.equal(scripted.saves.length, 1);
  const [body] = scripted.saves;
  assert.equal(managedValidator("SaveRevision")(body), true);
  assert.deepEqual(body.addedDependencySelections, [
    {
      kind: "diagram",
      reference: `ws/${gateway.id}`,
      source: { type: "publication", publicationId: gateway.publicationId },
    },
  ]);
  assert.equal(
    "dependencySelections" in body,
    false,
    "the inherited tenant pin is left to the server, never re-sent or replaced",
  );
  assert.deepEqual(editing.store.get().status, { kind: "saved" });

  // The next save, before the snapshot refresh brings the new pin into the shown map: the
  // parent revision's snapshot already pins it, so nothing is sent twice.
  text.type(DOC(TENANT_REF, `ws/${gateway.id}`, TENANT_REF));
  await editing.saveNow();
  assert.equal(scripted.saves.length, 2);
  assert.equal("addedDependencySelections" in scripted.saves[1], false);
  editing.dispose();
});

test("a save of only pinned references reads nothing more", async () => {
  showHosted();
  const scripted = server();
  const { editing, text } = editingSession(scripted);
  text.type(DOC(TENANT_REF, TENANT_REF));
  await editing.saveNow();
  assert.equal("addedDependencySelections" in scripted.saves[0], false);
  assert.deepEqual(
    scripted.reads.filter((url) => url !== "/api/auth/csrf"),
    [],
    "no snapshot or document read when every reference is pinned",
  );
  editing.dispose();
});

test("an unresolvable reference sends no pin and shows local mode's ref-missing", async () => {
  showLibrary();
  const scripted = server([privateDraft, readOnlyDraft, note]);
  const { editing, text } = editingSession(scripted);
  showHosted();
  const typed = DOC(
    `ws/${UNKNOWN}`,
    `ws/${draft.id}`,
    "ws/components/not-pinned",
    `ws/${OWN}`,
    `ws/${gateway.id}`,
    `ws/${privateDraft.id}`,
    `ws/${readOnlyDraft.id}`,
    `ws/${note.id}`,
  );
  text.type(typed);
  await editing.saveNow();
  assert.equal(managedValidator("SaveRevision")(scripted.saves[0]), true);
  assert.deepEqual(
    scripted.saves[0].addedDependencySelections,
    [
      {
        kind: "diagram",
        reference: `ws/${draft.id}`,
        source: {
          type: "revision",
          documentId: draft.id,
          revisionId: draft.headRevisionId,
        },
      },
      {
        kind: "diagram",
        reference: `ws/${gateway.id}`,
        source: { type: "publication", publicationId: gateway.publicationId },
      },
    ],
    "the editable draft at its current revision and the published one: never an unknown, a path name, the document itself, a private or read-only draft, or a Markdown document",
  );
  editing.dispose();

  // Feedback: the editor's compile, bound as the browser binds it.
  showHosted(typed);
  ui.diagramActions.recompile();
  const pinnedBefore = ui.currentComponentFiles();
  const stop = ui.startHostedReferenceCheck({
    client: () => scripted.client,
    documentId: () => OWN,
    ast: () => ui.diagramStore.get().compiled.ast,
    files: ui.currentComponentFiles,
    putFiles: ui.putComponentFiles,
    recompile: () => ui.diagramActions.recompile(),
    subscribe: ui.diagramStore.subscribe,
    listed: () => [
      own,
      gateway,
      draft,
      report,
      privateDraft,
      readOnlyDraft,
      note,
    ],
  });
  // The unknown ID is asked once (the listings do not hold it); give the answer time to land.
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
  stop();
  const issues = ui.diagramStore
    .get()
    .compiled.issues.filter((issue) => issue.code === "ref-missing")
    .map((issue) => issue.message);
  // What local mode shows for a workspace file that does not exist.
  const local = (ref) => {
    const file = `${ref.slice(3)}.yaml`;
    return ui
      .checkText(DOC(ref), new Set(), { files: new Map([[file, null]]) })
      .issues.find((issue) => issue.code === "ref-missing")?.message;
  };
  assert.deepEqual(
    issues.sort(),
    [
      local(`ws/${UNKNOWN}`),
      local("ws/components/not-pinned"),
      local(`ws/${OWN}`),
      local(`ws/${privateDraft.id}`),
      local(`ws/${readOnlyDraft.id}`),
      local(`ws/${note.id}`),
    ].sort(),
    "the published component and the editable draft are not reported: their save pins them",
  );
  assert.ok(issues.every(Boolean));
  for (const id of [gateway.id, draft.id])
    assert.equal(
      ui.currentComponentFiles().get(`${id}.yaml`),
      undefined,
      "a resolvable reference is left for the save's pin",
    );
  assert.equal(
    ui.currentComponentFiles().get("components/qbit-cloud-tenant.yaml")?.text,
    pinnedBefore.get("components/qbit-cloud-tenant.yaml").text,
    "the pinned component stays",
  );
});

test("a private document is offered and pins its own private draft", async () => {
  showLibrary();
  const privateOwn = { ...own, visibility: "private" };
  ui.managedNavStore.set((state) => ({
    documents: {
      ...state.documents,
      [components.id]: listing([privateOwn, gateway, draft]),
    },
  }));
  showHosted();
  const items = await complete(DOC("ws/sketch"));
  assert.deepEqual(
    items.map((item) => item.label),
    [`ws/${privateDraft.id}`],
  );
  const scripted = server([privateDraft]);
  const pins = await ui.addedReferencePins({
    client: scripted.client,
    yaml: DOC(TENANT_REF, `ws/${privateDraft.id}`),
    documentId: OWN,
    parentRevisionId: scripted.state.head.id,
    files: ui.currentComponentFiles(),
    shared: false,
  });
  assert.deepEqual(pins, [
    {
      kind: "diagram",
      reference: `ws/${privateDraft.id}`,
      source: {
        type: "revision",
        documentId: privateDraft.id,
        revisionId: privateDraft.headRevisionId,
      },
    },
  ]);
  // The same reference from a shared document is not pinned.
  assert.deepEqual(
    await ui.addedReferencePins({
      client: scripted.client,
      yaml: DOC(TENANT_REF, `ws/${privateDraft.id}`),
      documentId: OWN,
      parentRevisionId: scripted.state.head.id,
      files: ui.currentComponentFiles(),
    }),
    [],
  );
});

test("a reader is offered a component they may read only as published, and its save pins it through the published read", async () => {
  // The Components folder as a reader's listing holds it: the library entry beside the drafts.
  showLibrary();
  ui.managedNavStore.set((state) => ({
    documents: {
      ...state.documents,
      [components.id]: listing([own, gateway, draft, sensor]),
    },
  }));
  showHosted();
  ambient.length = 0;
  const items = await complete(DOC("ws/edge"));
  assert.deepEqual(
    items.map((item) => [item.label, item.detail]),
    [[`ws/${sensor.id}`, "Edge sensor"]],
  );
  assert.deepEqual(hostedReads(), [], "the loaded listing answers it");

  const scripted = server();
  const { editing, text } = editingSession(scripted);
  text.type(DOC(TENANT_REF, `ws/${sensor.id}`));
  await editing.saveNow();
  const [body] = scripted.saves;
  assert.equal(managedValidator("SaveRevision")(body), true);
  assert.deepEqual(body.addedDependencySelections, [
    {
      kind: "diagram",
      reference: `ws/${sensor.id}`,
      source: { type: "publication", publicationId: sensor.publicationId },
    },
  ]);
  assert.deepEqual(
    scripted.reads.filter((url) => url.includes(sensor.id)),
    [
      `/api/v1/documents/${sensor.id}`,
      `/api/v1/documents/${sensor.id}/published`,
    ],
    "the author read first (404), then the published read",
  );
  editing.dispose();

  // The reference check counts it pinnable (never ref-missing) without a listing entry too.
  const typed = DOC(`ws/${sensor.id}`);
  showHosted(typed);
  ui.diagramActions.recompile();
  const stop = ui.startHostedReferenceCheck({
    client: () => scripted.client,
    documentId: () => OWN,
    ast: () => ui.diagramStore.get().compiled.ast,
    files: ui.currentComponentFiles,
    putFiles: ui.putComponentFiles,
    recompile: () => ui.diagramActions.recompile(),
    subscribe: ui.diagramStore.subscribe,
    listed: () => [],
  });
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
  stop();
  assert.equal(ui.currentComponentFiles().get(`${sensor.id}.yaml`), undefined);
  assert.ok(
    !ui.diagramStore
      .get()
      .compiled.issues.some((issue) => issue.code === "ref-missing"),
  );
});

test("a local document keeps its workspace targets, makes no hosted reads and is never marked", async () => {
  showLibrary();
  ui.clearComponentFiles();
  ui.workspaceStore.set({
    tree: { files: [{ path: "components/edge.yaml", title: "Edge" }] },
  });
  const text = DOC("ws/components/absent", "ws/");
  ui.diagramStore.set({ path: "examples/checkout.yaml", text });
  ui.diagramActions.recompile();
  ambient.length = 0;
  const items = await complete(DOC("ws/"));
  assert.deepEqual(
    items.map((item) => item.label),
    ["ws/components/edge"],
    "published hosted components are not a local document's targets",
  );
  assert.deepEqual(
    ui.referenceTargets().map((target) => target.path),
    ["components/edge.yaml"],
  );
  // The browser's one editing session, bound to the real stores: with no hosted document
  // open, its reference check leaves local mode's component files alone.
  const before = ui.currentComponentFiles();
  ui.managedEditing();
  ui.diagramActions.recompile();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(ui.currentComponentFiles(), before);
  assert.deepEqual(
    hostedReads(),
    [],
    "no hosted listing, document or snapshot read",
  );
});
