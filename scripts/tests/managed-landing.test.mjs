/**
 * The managed Home in the landing parts' design (owner decision of 2026-10-06): what it lists
 * (`managed-landing.ts`), the cover shape of any YAML (`diagram-shape.ts`), the recent list kept
 * per signed-in account (`recent.ts` over `account-storage.ts`) and the card
 * loaders (`use-managed-compiled.ts`) against a fake managed client: snapshot first, revision
 * fallback, cached by revision, never the editor's component files, at most two card loads at
 * once, aborts ignored. No browser, no request.
 */
import assert from "node:assert/strict";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { runnerImport } from "vite";
import {
  OTHER,
  SUBJECT,
  TENANT,
  documentBody,
  folder,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The theme preference: a key of the active pack that belongs to no account.
const { theme } = loadOrganizationPack({ log: null }).manifest;
const THEME_PREFERENCE = `${theme.storagePrefix}-theme-preference`;

// A browser's localStorage (with `key`/`length`, which sign-out's cleanup walks) and the
// `storage` event another tab of the same account sends.
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};
const storageListeners = [];
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener(type, listener) {
    if (type === "storage") storageListeners.push(listener);
  },
  removeEventListener() {},
  localStorage: globalThis.localStorage,
};
const otherTabWrote = (key) =>
  storageListeners.forEach((listener) => listener({ key }));

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/managed-landing-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { landing, recent, accountStorage, pictures } = ui;

const ACCOUNT_A = { tenantId: TENANT, id: SUBJECT };
const ACCOUNT_B = { tenantId: TENANT, id: OTHER };
const keyOf = (account) =>
  `atlas.managed.recent.v1:${account.tenantId}:${account.id}`;

function reset() {
  accountStorage.setStorageAccount(null);
  storage.clear();
  recent.recentManagedStore.set({ items: [] });
  pictures.clearManagedCompiledCache();
}

const entry = (id, kind, openedAt, more = {}) => ({
  id,
  kind,
  openedAt,
  ...more,
});

// ── What the landing lists ───────────────────────────────────────────────────

test("DG-256: the Products chip lists the opened product files only", () => {
  const [product, diagram] = [uuid(), uuid()];
  const recents = [
    entry(product, "product", 20),
    entry(diagram, "diagram", 10),
  ];
  assert.deepEqual(
    landing.managedLanding(recents, "product", 6).matching.map((i) => i.id),
    [product],
  );
  assert.deepEqual(
    landing.managedLanding(recents, "all", 6).matching.map((i) => i.id),
    [product, diagram],
  );
  assert.equal(
    landing.MANAGED_RECENT_FILTERS.find(([value]) => value === "product")[1],
    "Products",
  );
});

test("Recently opened: All, Diagrams, Components and (DG-256) Products; never a catalog entry, and the one opened last too", () => {
  assert.deepEqual(
    landing.MANAGED_RECENT_FILTERS.map(([value]) => value),
    [
      "all",
      "diagram",
      "component",
      "doc",
      "story",
      "image",
      "project",
      "product",
    ],
  );
  const ids = Array.from({ length: 9 }, () => uuid());
  const recents = [
    entry(ids[0], "diagram", 90),
    entry(ids[1], "catalog-entry", 80),
    entry(ids[2], "component", 70),
    ...ids.slice(3).map((id, n) => entry(id, "diagram", 60 - n)),
  ];
  const all = landing.managedLanding(recents, "all", 6);
  assert.equal(all.opened.length, 8, "the catalog entry is not listed");
  // Owner request 2026-10-17: the hero no longer features a document, so the band lists the
  // one opened last as well.
  assert.deepEqual(
    all.matching.map((item) => item.id),
    [ids[0], ids[2], ...ids.slice(3)],
  );
  assert.equal(all.shown.length, 6);
  const components = landing.managedLanding(recents, "component", 6);
  assert.deepEqual(
    components.shown.map((item) => item.id),
    [ids[2]],
  );
  const diagrams = landing.managedLanding(recents, "diagram", 2);
  assert.deepEqual(
    diagrams.shown.map((item) => item.id),
    [ids[0], ids[3]],
  );
  assert.equal(diagrams.matching.length, 7);
  assert.deepEqual(landing.managedLanding([], "all", 6).matching, []);
});

test("before anything was opened, the band lists the newest Public diagrams; never a template, component, catalog entry or a folder outside Public", () => {
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  // DG-298: Public's Assets section; the former Components is an ordinary folder below it,
  // and a component is left out by its kind.
  const diagrams = folder({
    name: "Assets",
    parentId: publicRoot.id,
    slot: "public-assets",
  });
  const team = folder({ name: "Team", parentId: diagrams.id });
  const examples = folder({
    name: "Examples",
    parentId: publicRoot.id,
    slot: "public-examples",
  });
  const templates = folder({
    name: "Templates",
    parentId: publicRoot.id,
    slot: "public-templates",
  });
  const components = folder({
    name: "Components",
    parentId: diagrams.id,
  });
  const shared = folder({ name: "Bea's designs" });
  const folders = [
    publicRoot,
    diagrams,
    team,
    examples,
    templates,
    components,
    shared,
  ];
  const published = (title, folderId, publishedAt, kind = "diagram") => ({
    id: uuid(),
    folderId,
    title,
    kind,
    owner: { id: OTHER, displayName: "Bea Author" },
    publicationId: uuid(),
    publicationNumber: 1,
    publishedAt,
    displayMetadataStatus: "recorded",
  });
  const items = [
    published("Old", diagrams.id, "2026-10-01T08:00:00.000Z"),
    published("Template", templates.id, "2026-10-11T08:00:00.000Z"),
    published("Part", components.id, "2026-10-11T09:00:00.000Z", "component"),
    published(
      "Entry",
      diagrams.id,
      "2026-10-11T10:00:00.000Z",
      "catalog-entry",
    ),
    published("Elsewhere", shared.id, "2026-10-11T11:00:00.000Z"),
    published("Unknown folder", uuid(), "2026-10-11T12:00:00.000Z"),
    published("Nested", team.id, "2026-10-10T08:00:00.000Z"),
    published("Example", examples.id, "2026-10-09T08:00:00.000Z"),
    published("Newest", diagrams.id, "2026-10-12T08:00:00.000Z"),
  ];
  assert.deepEqual(
    landing.publicChanges(items, folders).map((item) => item.title),
    ["Newest", "Nested", "Example", "Old"],
  );
  assert.deepEqual(
    landing.publicChanges(items, folders, 2).map((item) => item.title),
    ["Newest", "Nested"],
  );
  // Without the Public folders loaded, nothing proves a document is in Public.
  assert.deepEqual(landing.publicChanges(items, [shared]), []);
  assert.equal(landing.PUBLIC_CHANGES_LIMIT, recent.RECENT_LIMIT);
});

test("with nothing opened, the band lists every newest Public diagram; once something was opened, none", () => {
  const published = (title) => ({
    id: uuid(),
    folderId: uuid(),
    title,
    kind: "diagram",
    owner: { id: OTHER, displayName: "Bea Author" },
    publicationId: uuid(),
    publicationNumber: 1,
    publishedAt: "2026-10-12T08:00:00.000Z",
    displayMetadataStatus: "recorded",
  });
  // As `publicChanges` gives them: newest first.
  const changes = [published("Newest"), published("Older"), published("Old")];

  // Owner request 2026-10-17: the hero no longer features one, so the band lists all of them.
  const fresh = landing.managedLanding([], "all", 6, changes);
  assert.deepEqual(
    fresh.changes.map((item) => item.title),
    ["Newest", "Older", "Old"],
  );
  const opened = [entry(uuid(), "diagram", 10)];
  assert.deepEqual(
    landing.managedLanding(opened, "all", 6, changes).changes,
    [],
  );
  assert.deepEqual(landing.managedLanding([], "all", 6).changes, []);
});

test("folderLabel names Personal, a colleague's shared folder with its owner, else the folder; never guesses", () => {
  const personalRoot = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const sketches = folder({ name: "Sketches", parentId: personalRoot.id });
  const colleague = folder({
    name: "Personal",
    accessMode: "restricted",
    ownerDisplay: "Alice Example",
  });
  const lone = folder({
    name: "Deployment designs",
    ownerDisplay: "Bea Author",
  });
  const team = folder({ name: "Team Platform" });
  const known = [personalRoot, sketches, colleague, lone, team];
  const label = (id) => landing.folderLabel(id, personalRoot.id, known);
  assert.equal(label(personalRoot.id), "Personal");
  assert.equal(label(sketches.id), "Sketches");
  assert.equal(label(colleague.id), "Alice Example’s Personal");
  assert.equal(label(lone.id), "Deployment designs (in Bea Author’s Personal)");
  assert.equal(label(team.id), "Team Platform");
  assert.equal(label(uuid()), null);

  const doc = documentBody({ folderId: team.id });
  assert.equal(
    landing.listedDocument(
      { [team.id]: { items: [documentBody(), doc] } },
      doc.id,
    ),
    doc,
  );
  assert.equal(landing.listedDocument({}, doc.id), undefined);
});

// ── Cover shapes from managed YAML ──────────────────────────────────────────────────────

test("shapeOfYaml reads v0 and v1 documents and never throws", () => {
  const v0 = `title: Old\nnodes:\n  - id: api\n    icon: lucide/server\n  - id: db\nflows:\n  - api -> db\n  - from: db\n    to: api\n`;
  assert.deepEqual(ui.shapeOfYaml(v0), {
    zones: [],
    nodes: [{ id: "api", icon: "lucide/server" }, { id: "db" }],
    flows: 2,
    truncated: false,
  });
  const v1 = [
    'diagram: "1"',
    "title: New",
    "zones:",
    "  - id: aws",
    "    kind: cloud-account",
    "    title: AWS account",
    "    children:",
    "      - id: vpc",
    "        kind: vnet",
    "        children:",
    "          - id: rds",
    "            ref: catalog/aws/databases/rds",
    "      - id: gw",
    "        component: ws/components/gateway",
    "flows:",
    "  - { from: gw, to: rds }",
    "",
  ].join("\n");
  const shape = ui.shapeOfYaml(v1);
  assert.deepEqual(
    shape.zones.map((zone) => [
      zone.id,
      zone.depth,
      zone.marks.map((m) => m.id),
    ]),
    [
      ["aws", 0, ["gw"]],
      ["vpc", 1, ["rds"]],
    ],
  );
  assert.equal(shape.zones[0].title, "AWS account");
  assert.equal(shape.zones[1].marks[0].ref, "catalog/aws/databases/rds");
  assert.equal(shape.zones[0].marks[0].ref, "ws/components/gateway");
  assert.equal(shape.flows, 1);

  const many = `nodes:\n${Array.from({ length: 30 }, (_, n) => `  - id: n${n}\n`).join("")}`;
  const capped = ui.shapeOfYaml(many);
  assert.equal(capped.nodes.length, ui.SHAPE_MAX_MARKS);
  assert.equal(capped.truncated, true);

  for (const broken of [
    "zones: [",
    "",
    "- a\n- b\n",
    "just text",
    ": : :",
    "a: *missing",
  ]) {
    let result;
    assert.doesNotThrow(() => {
      result = ui.shapeOfYaml(broken);
    }, broken);
    assert.ok(
      result === undefined ||
        (result.zones.length === 0 &&
          result.nodes.length === 0 &&
          result.flows === 0),
      `a broken or empty document has no shape: ${JSON.stringify(broken)}`,
    );
  }
});

// ── Recent documents per signed-in account ──────────────────────────────────────────────

test("recents survive a reload per account, store only IDs, kinds and times, and leave at sign-out", () => {
  reset();
  const [d1, d2, d3] = [uuid(), uuid(), uuid()];
  // Before a managed session: memory only, nothing stored.
  recent.recordManagedOpen(
    { id: d1, title: "Before", visibility: "shared" },
    1,
  );
  assert.equal(storage.size, 0);

  accountStorage.setStorageAccount(ACCOUNT_A);
  assert.deepEqual(
    recent.recentManagedStore.get().items,
    [],
    "account A has none yet",
  );
  recent.recordManagedOpen(
    { id: d1, title: "Secret plan", visibility: "private", kind: "diagram" },
    10,
  );
  recent.recordManagedOpen(
    { id: d2, title: "Gateway", visibility: "shared", kind: "component" },
    20,
  );
  assert.deepEqual(JSON.parse(storage.get(keyOf(ACCOUNT_A))), [
    { id: d2, kind: "component", openedAt: 20 },
    { id: d1, kind: "diagram", openedAt: 10 },
  ]);
  assert.doesNotMatch(
    storage.get(keyOf(ACCOUNT_A)),
    /Secret plan|Gateway|private|shared/,
  );
  // This tab still knows the titles.
  assert.equal(recent.recentManagedStore.get().items[1].title, "Secret plan");

  // Another account on this browser: its own (empty) list, never A's.
  accountStorage.setStorageAccount(ACCOUNT_B);
  assert.deepEqual(recent.recentManagedStore.get().items, []);
  recent.recordManagedOpen({ id: d3, title: "B's", visibility: "shared" }, 30);
  assert.deepEqual(JSON.parse(storage.get(keyOf(ACCOUNT_B))), [
    { id: d3, kind: "diagram", openedAt: 30 },
  ]);

  // Back to A (a reload): IDs and times from storage, no title until the server answers.
  accountStorage.setStorageAccount(ACCOUNT_A);
  assert.deepEqual(recent.recentManagedStore.get().items, [
    { id: d2, kind: "component", openedAt: 20 },
    { id: d1, kind: "diagram", openedAt: 10 },
  ]);
  recent.noteManagedTitle({
    id: d1,
    title: "Secret plan",
    visibility: "private",
    kind: "diagram",
  });
  assert.equal(recent.recentManagedStore.get().items[1].title, "Secret plan");
  assert.doesNotMatch(storage.get(keyOf(ACCOUNT_A)), /Secret plan/);

  // Forgetting a document that is gone updates storage too.
  recent.forgetManagedOpen(d2);
  assert.deepEqual(JSON.parse(storage.get(keyOf(ACCOUNT_A))), [
    { id: d1, kind: "diagram", openedAt: 10 },
  ]);

  // Sign-out: every managed account's list leaves this browser; other keys stay.
  storage.set(THEME_PREFERENCE, theme.schemes.dark);
  // DG-261: the Projects board's filters leave at sign-out too.
  storage.set("atlas.projects.filters", '{"account":"a","filters":{}}');
  accountStorage.clearAccountStorage();
  assert.deepEqual([...storage.keys()], [THEME_PREFERENCE]);
  accountStorage.setStorageAccount(null);
  accountStorage.setStorageAccount(ACCOUNT_A);
  assert.deepEqual(recent.recentManagedStore.get().items, []);
  reset();
});

test("a stored list is read defensively: valid entries only, once each, newest first, at most 12", () => {
  reset();
  const ids = Array.from({ length: 15 }, () => uuid());
  storage.set(
    keyOf(ACCOUNT_A),
    JSON.stringify([
      { id: "not-a-uuid", kind: "diagram", openedAt: 99 },
      { id: ids[0], kind: "spreadsheet", openedAt: 98 },
      { id: ids[1], kind: "diagram", openedAt: "yesterday" },
      { id: ids[2], kind: "diagram", openedAt: 5, title: "Smuggled" },
      { id: ids[2], kind: "diagram", openedAt: 4 },
      null,
      "text",
      ...ids
        .slice(3)
        .map((id, n) => ({ id, kind: "component", openedAt: 50 + n })),
    ]),
  );
  accountStorage.setStorageAccount(ACCOUNT_A);
  const items = recent.recentManagedStore.get().items;
  assert.equal(items.length, 12);
  assert.deepEqual(items[0], { id: ids[14], kind: "component", openedAt: 61 });
  assert.equal(items.at(-1).id, ids[3], "the oldest kept entry");
  assert.equal(
    items.some((item) => item.id === ids[2]),
    false,
    "the 13th valid entry, the oldest, is dropped",
  );
  assert.equal(new Set(items.map((item) => item.id)).size, 12);

  // Only the first copy of an ID counts, and a stored title is never read.
  storage.set(
    keyOf(ACCOUNT_A),
    JSON.stringify([
      { id: ids[2], kind: "diagram", openedAt: 5, title: "Smuggled" },
      { id: ids[2], kind: "component", openedAt: 9 },
    ]),
  );
  accountStorage.setStorageAccount(null);
  accountStorage.setStorageAccount(ACCOUNT_A);
  assert.deepEqual(recent.recentManagedStore.get().items, [
    { id: ids[2], kind: "diagram", openedAt: 5 },
  ]);

  // Garbage, or no list at all: an empty list.
  storage.set(keyOf(ACCOUNT_B), "{not json");
  accountStorage.setStorageAccount(ACCOUNT_B);
  assert.deepEqual(recent.recentManagedStore.get().items, []);
  storage.set(keyOf(ACCOUNT_B), JSON.stringify({ items: [] }));
  accountStorage.setStorageAccount(null);
  accountStorage.setStorageAccount(ACCOUNT_B);
  assert.deepEqual(recent.recentManagedStore.get().items, []);
  reset();
});

test("another tab of the same account updates the list and keeps this tab's titles", () => {
  reset();
  const [d1, d2] = [uuid(), uuid()];
  accountStorage.setStorageAccount(ACCOUNT_A);
  recent.recordManagedOpen({ id: d1, title: "Mine", visibility: "shared" }, 10);
  // The other tab opened d2 and wrote the account's list.
  storage.set(
    keyOf(ACCOUNT_A),
    JSON.stringify([
      { id: d2, kind: "diagram", openedAt: 20 },
      { id: d1, kind: "diagram", openedAt: 10 },
    ]),
  );
  otherTabWrote(keyOf(ACCOUNT_A));
  const items = recent.recentManagedStore.get().items;
  assert.deepEqual(
    items.map((item) => [item.id, item.title]),
    [
      [d2, undefined],
      [d1, "Mine"],
    ],
  );
  // An unrelated key changes nothing.
  storage.set(keyOf(ACCOUNT_A), "[]");
  otherTabWrote(THEME_PREFERENCE);
  assert.equal(recent.recentManagedStore.get().items.length, 2);
  reset();
});

// ── The card loaders ────────────────────────────────────────────────────────────────────

const YAML = [
  'diagram: "1"',
  "title: Payments",
  "nodes:",
  "  - id: api",
  "    title: Payments API",
  "  - id: db",
  "    title: Ledger",
  "flows:",
  "  - from: api",
  "    to: db",
  "",
].join("\n");

function abortError() {
  return new DOMException("Aborted", "AbortError");
}

/** A managed client with only the reads the Home makes; every call is counted. */
function fakeClient(
  documents,
  { snapshots = {}, revisions = {}, published = {}, publications = {} } = {},
) {
  const calls = [];
  const client = {
    calls,
    async getDocument(id, signal) {
      calls.push(["getDocument", id]);
      if (signal?.aborted) throw abortError();
      const found = documents[id];
      if (found instanceof Error) throw found;
      if (!found) throw new ui.ManagedApiError(404, "not-found", "Gone.");
      return { value: found, etag: `"d-${found.version}"` };
    },
    // A reader's read: the current publication, or the same 404 as an unknown document.
    async getPublishedDocument(id, signal) {
      calls.push(["getPublishedDocument", id]);
      if (signal?.aborted) throw abortError();
      const found = published[id];
      if (found instanceof Error) throw found;
      if (!found) throw new ui.ManagedApiError(404, "not-found", "Gone.");
      return found;
    },
    async getPublicationSnapshot(publicationId, signal) {
      calls.push(["getPublicationSnapshot", publicationId]);
      if (signal?.aborted) throw abortError();
      const found = publications[publicationId];
      if (!found) throw new ui.ManagedApiError(404, "not-found", "Gone.");
      return found;
    },
    async getRevisionSnapshot(id, revisionId, signal) {
      calls.push(["getRevisionSnapshot", id, revisionId]);
      if (signal?.aborted) throw abortError();
      const found = snapshots[revisionId];
      if (!found)
        throw new ui.ManagedApiError(404, "not-found", "No snapshot.");
      return found;
    },
    async getRevision(id, revisionId, signal) {
      calls.push(["getRevision", id, revisionId]);
      if (signal?.aborted) throw abortError();
      const found = revisions[revisionId];
      if (!found)
        throw new ui.ManagedApiError(404, "not-found", "No revision.");
      return found;
    },
  };
  return client;
}

const snapshotOf = (revisionId, yaml, components = []) => ({
  root: {
    snapshotId: uuid(),
    revisionId,
    yaml,
    schemaVersion: "1",
    contentHash: "x",
    valid: true,
    diagnostics: [],
  },
  components,
  rendererVersion: "1",
  manifestVersion: 1,
  manifestHash: "x",
});

test("a cover reads the head's snapshot, caches it by revision and never touches the editor's component files", async () => {
  reset();
  const doc = documentBody({ title: "Payments landscape" });
  const component = {
    reference: "ws/components/gateway",
    yaml: "component:\n  id: gateway\nnodes:\n  - id: gw\n",
  };
  const client = fakeClient(
    { [doc.id]: doc },
    {
      snapshots: {
        [doc.headRevisionId]: snapshotOf(doc.headRevisionId, YAML, [component]),
      },
    },
  );
  ui.configureManaged({ client });
  const editorFiles = ui.currentComponentFiles();

  const first = await pictures.loadManagedCover(
    doc.id,
    new AbortController().signal,
  );
  assert.equal(first.document, doc);
  assert.equal(
    first.compiled.graph?.nodes.length,
    2,
    "drawn from the snapshot's root text",
  );
  assert.deepEqual(
    first.shape.nodes.map((node) => node.id),
    ["api", "db"],
  );
  assert.deepEqual(
    client.calls.map(([name]) => name),
    ["getDocument", "getRevisionSnapshot"],
  );
  const source = await pictures.readManagedSource(
    doc,
    new AbortController().signal,
    client,
  );
  assert.deepEqual([...source.files.keys()], ["components/gateway.yaml"]);
  assert.equal(
    ui.currentComponentFiles(),
    editorFiles,
    "putComponentFiles is never called",
  );

  // A revisit asks only whether the head moved, and reuses the compiled picture.
  const again = await pictures.loadManagedCover(
    doc.id,
    new AbortController().signal,
  );
  assert.equal(again.compiled, first.compiled);
  assert.deepEqual(
    client.calls.map(([name]) => name),
    ["getDocument", "getRevisionSnapshot", "getDocument"],
  );

  // A new head is read again.
  const moved = { ...doc, headRevisionId: uuid(), version: "2" };
  const later = fakeClient(
    { [doc.id]: moved },
    {
      snapshots: {
        [moved.headRevisionId]: snapshotOf(moved.headRevisionId, YAML),
      },
    },
  );
  ui.configureManaged({ client: later });
  const next = await pictures.loadManagedCover(
    doc.id,
    new AbortController().signal,
  );
  assert.notEqual(next.compiled, first.compiled);
  assert.deepEqual(
    later.calls.map(([name, , revision]) => [name, revision ?? null]),
    [
      ["getDocument", null],
      ["getRevisionSnapshot", moved.headRevisionId],
    ],
  );
  reset();
});

test("without a snapshot a cover falls back to the head revision, with no component files", async () => {
  reset();
  const doc = documentBody({ title: "Reader's view" });
  const client = fakeClient(
    { [doc.id]: doc },
    {
      revisions: {
        [doc.headRevisionId]: { id: doc.headRevisionId, yaml: YAML },
      },
    },
  );
  ui.configureManaged({ client });
  const picture = await pictures.loadManagedCover(
    doc.id,
    new AbortController().signal,
  );
  assert.equal(picture.compiled.graph?.nodes.length, 2);
  assert.deepEqual(
    client.calls.map(([name]) => name),
    ["getDocument", "getRevisionSnapshot", "getRevision"],
  );
  const source = await pictures.readManagedSource(
    doc,
    new AbortController().signal,
    client,
  );
  assert.equal(source.files.size, 0);
  reset();
});

test("a document that is gone or refused leaves Recent; a passing outage does not", async () => {
  reset();
  const [gone, refused, busy] = [uuid(), uuid(), uuid()];
  for (const [n, id] of [gone, refused, busy].entries())
    recent.recordManagedOpen({ id, title: `T${n}`, visibility: "shared" }, n);
  const client = fakeClient({
    [refused]: new ui.ManagedApiError(403, "forbidden", "No."),
    [busy]: new ui.ManagedApiError(503, "service-unavailable", "Later."),
  });
  ui.configureManaged({ client });
  for (const id of [gone, refused, busy])
    await assert.rejects(
      pictures.loadManagedCover(id, new AbortController().signal),
    );
  assert.deepEqual(
    recent.recentManagedStore.get().items.map((item) => item.id),
    [busy],
  );
  reset();
});

/** A reader's read of a document: its library entry, publication and pinned snapshot. */
function publishedBody(title) {
  const id = uuid();
  const publicationId = uuid();
  const revisionId = uuid();
  const owner = { id: uuid(), displayName: "Bea" };
  return {
    document: {
      id,
      folderId: uuid(),
      title,
      kind: "diagram",
      owner,
      publicationId,
      publicationNumber: 1,
      publishedAt: "2026-10-10T10:00:00.000Z",
      displayMetadataStatus: "recorded",
    },
    publication: {
      id: publicationId,
      documentId: id,
      number: 1,
      revisionId,
      author: owner,
      approver: owner,
      createdAt: "2026-10-10T10:00:00.000Z",
      rendererVersion: "1",
      title,
      kind: "diagram",
      displayMetadataStatus: "recorded",
    },
    snapshot: snapshotOf(revisionId, YAML),
    access: { role: "reader", capabilities: {}, boundaryId: null },
  };
}

test("a reader's cover is the current publication: the author read is refused, the published read draws it and Recent keeps it", async () => {
  reset();
  const read = publishedBody("Bea's landscape");
  const { id } = read.document;
  recent.recordManagedOpen({ id, title: "Old", visibility: "shared" }, 1);
  const client = fakeClient({}, { published: { [id]: read } });
  ui.configureManaged({ client });
  const picture = await pictures.loadManagedCover(
    id,
    new AbortController().signal,
  );
  assert.equal(picture.document.publicationId, read.publication.id);
  assert.equal(picture.compiled.ok, true);
  assert.equal(picture.compiled.graph.nodes.length, 2);
  assert.equal(
    pictures.pictureKey(picture.document),
    `${id}:publication:${read.publication.id}`,
  );
  // The published read carried the text: no second request for it.
  assert.deepEqual(
    client.calls.map(([name]) => name),
    ["getDocument", "getPublishedDocument"],
  );
  // The reader's title reaches Recent, which keeps the document.
  assert.deepEqual(
    recent.recentManagedStore.get().items.map((item) => [item.id, item.title]),
    [[id, "Bea's landscape"]],
  );

  // A library entry not read yet draws from its publication's pinned snapshot.
  const other = publishedBody("Library entry");
  const reader = fakeClient(
    {},
    {
      publications: {
        [other.publication.id]: {
          publication: other.publication,
          snapshot: other.snapshot,
          access: other.access,
        },
      },
    },
  );
  const source = await pictures.readManagedSource(
    other.document,
    new AbortController().signal,
    reader,
  );
  assert.equal(source.yaml, YAML);
  assert.deepEqual(reader.calls, [
    ["getPublicationSnapshot", other.publication.id],
  ]);
  reset();
});

test("an author's cover stays the draft head: the published read is never asked", async () => {
  reset();
  const doc = documentBody({ title: "Own draft" });
  const client = fakeClient(
    { [doc.id]: doc },
    {
      snapshots: { [doc.headRevisionId]: snapshotOf(doc.headRevisionId, YAML) },
    },
  );
  ui.configureManaged({ client });
  const picture = await pictures.loadManagedCover(
    doc.id,
    new AbortController().signal,
  );
  assert.equal(picture.document.headRevisionId, doc.headRevisionId);
  assert.ok(!client.calls.some(([name]) => name === "getPublishedDocument"));
  reset();
});

test("cards load at most two at a time; a card that leaves while waiting never asks", async () => {
  reset();
  const docs = Array.from({ length: 4 }, (_, n) =>
    documentBody({ title: `Card ${n}` }),
  );
  const pending = new Map();
  const client = {
    calls: [],
    getDocument(id, signal) {
      client.calls.push(id);
      return new Promise((resolve, reject) => {
        pending.set(id, () =>
          resolve({ value: docs.find((d) => d.id === id), etag: '"x"' }),
        );
        signal?.addEventListener("abort", () => reject(abortError()));
      });
    },
    async getRevisionSnapshot(id, revisionId) {
      return snapshotOf(revisionId, YAML);
    },
    async getRevision() {
      throw new Error("not used");
    },
  };
  ui.configureManaged({ client });
  const controllers = docs.map(() => new AbortController());
  const loads = docs.map((doc, n) =>
    pictures.loadManagedCover(doc.id, controllers[n].signal),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(client.calls, [docs[0].id, docs[1].id]);
  assert.equal(pictures.cardLimiter.active(), 2);
  assert.equal(pictures.cardLimiter.waiting(), 2);

  // The fourth card leaves the screen while waiting: it is dropped without a request.
  controllers[3].abort();
  await assert.rejects(loads[3], (error) => error.name === "AbortError");
  assert.equal(pictures.cardLimiter.waiting(), 1);

  // The first answers: the third starts.
  pending.get(docs[0].id)();
  const cover = await loads[0];
  assert.equal(cover.document.title, "Card 0");
  assert.deepEqual(
    cover.shape.nodes.map((node) => node.id),
    ["api", "db"],
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(client.calls, [docs[0].id, docs[1].id, docs[2].id]);

  // A running card that leaves is cancelled through its signal.
  controllers[1].abort();
  await assert.rejects(loads[1], (error) => error.name === "AbortError");
  pending.get(docs[2].id)();
  await loads[2];
  // The limiter releases a slot once the task's promise has settled.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(pictures.cardLimiter.active(), 0);
  assert.equal(pictures.cardLimiter.waiting(), 0);
  assert.equal(client.calls.includes(docs[3].id), false);
  reset();
});

test("card previews compile every diagram kind instead of reducing them to architecture marks", async () => {
  const cases = [
    ["architecture", null],
    ["marketecture", "marketecture/stack"],
    ["sequence", "sequence/request-response"],
    ["process", "process/approval"],
    ["erd", "erd/data-model"],
    ["tree", "tree/decomposition"],
  ];
  for (const [kind, starter] of cases) {
    reset();
    const yaml = starter
      ? (
          await readFile(`${root}/workspace/starters/${starter}.yaml`, "utf8")
        ).replace(", ref: catalog/generic/people/executive", "")
      : YAML;
    const doc = documentBody({ title: `${kind} preview` });
    const client = fakeClient(
      { [doc.id]: doc },
      {
        snapshots: {
          [doc.headRevisionId]: snapshotOf(doc.headRevisionId, yaml),
        },
      },
    );
    ui.configureManaged({ client });
    const cover = await pictures.loadManagedCover(
      doc.id,
      new AbortController().signal,
    );
    assert.equal(
      cover.compiled.ok,
      true,
      `${kind}: ${JSON.stringify(cover.compiled.issues)}`,
    );
    assert.ok(
      cover.compiled.graph.nodes.length > 0,
      `${kind} has actual scene nodes`,
    );
    if (kind !== "architecture")
      assert.ok(cover.compiled[kind], `${kind} retains its kind-specific view`);
    const again = await pictures.loadManagedCover(
      doc.id,
      new AbortController().signal,
    );
    assert.equal(
      again.compiled,
      cover.compiled,
      "unchanged revision reuses its compile",
    );
    assert.deepEqual(
      client.calls.map(([name]) => name),
      ["getDocument", "getRevisionSnapshot", "getDocument"],
    );
  }
  reset();
});

test("card previews resolve pinned component metadata without reading or changing editor files", async () => {
  reset();
  const doc = documentBody({ title: "Composed card" });
  const yaml =
    'diagram: "1"\nnodes:\n  - { id: service, ref: ws/components/service }\n';
  const component = {
    reference: "ws/components/service",
    yaml: 'diagram: "1"\ntitle: Pinned service\ncomponent:\n  icon: lucide/server\nnodes:\n  - { id: worker, title: Worker }\n',
  };
  const client = fakeClient(
    { [doc.id]: doc },
    {
      snapshots: {
        [doc.headRevisionId]: snapshotOf(doc.headRevisionId, yaml, [component]),
      },
    },
  );
  ui.configureManaged({ client });
  const editorFiles = ui.currentComponentFiles();
  const before = JSON.stringify([...editorFiles]);
  const cover = await pictures.loadManagedCover(
    doc.id,
    new AbortController().signal,
  );
  assert.equal(cover.compiled.ok, true, JSON.stringify(cover.compiled.issues));
  const node = cover.compiled.graph.nodes.find((item) => item.id === "service");
  assert.equal(node.data.title, "Pinned service");
  assert.equal(node.data.icon, "lucide/server");
  assert.equal(node.data.count, 1);
  assert.equal(ui.currentComponentFiles(), editorFiles);
  assert.equal(JSON.stringify([...editorFiles]), before);
  assert.deepEqual(
    client.calls.map(([name]) => name),
    ["getDocument", "getRevisionSnapshot"],
  );
  reset();
});

test("Recently opened: documents, stories, images and projects have discoverable kind filters", () => {
  const kinds = ["doc", "story", "image", "project"];
  const recents = kinds.map((kind, index) => entry(uuid(), kind, 40 - index));
  for (const kind of kinds) {
    assert.ok(
      landing.MANAGED_RECENT_FILTERS.some(([id]) => id === kind),
      `${kind} filter exists`,
    );
    assert.deepEqual(
      landing
        .managedLanding(recents, kind, 6)
        .matching.map((item) => item.kind),
      [kind],
    );
  }
});
