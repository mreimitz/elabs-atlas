/**
 * DG-111 step 2: hosted Home offers local Home's collection pages (Diagrams, Components,
 * Templates, Catalog), and hosted mode renders each with local mode's own page (`HomeView`:
 * grid, table, sort, preview drawer) over the managed folder listings ("One UI").
 *
 * The comparison renders the same page twice, once from a local workspace tree and once from
 * hosted listings holding the same titles, and compares the markup's structure: every tag, its
 * attribute names, and its `class`, `data-slot`, `role` and `type` values. Text, links and IDs
 * differ by source and are checked separately. Static markup only: effects do not run, so
 * nothing is fetched and covers show their loading state.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  managedValidator,
  SUBJECT,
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

// The app's stores call `useSyncExternalStore` without a server snapshot (they render in a
// browser only); for static rendering the app's modules read the client snapshot, as a first
// client render does.
const SHIM = "/@hosted-home-react-shim";
const plugins = [
  {
    name: "hosted-home-react-shim",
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
  await runnerImport(`${root}scripts/tests/helpers/hosted-home-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;

const localSession = {
  version: 1,
  mode: "local",
  user: null,
  role: "admin",
  capabilities: {},
};

// ── Fixtures: the same titles in both sources ─────────────────────────────────────────────

const personalRoot = folder({ name: "Personal", ownerIds: [SUBJECT] });
const project = folder({
  name: "Project",
  parentId: personalRoot.id,
  ownerIds: [SUBJECT],
});
// The library folders are Public's fixed children, found by slot (DG-126, DG-127). DG-298:
// the former Public Components is an ordinary folder under Assets; components are found by
// kind.
const publicRoot = folder({ name: "Public", slot: "public-root" });
const assets = folder({
  name: "Assets",
  parentId: publicRoot.id,
  slot: "public-assets",
});
const components = folder({
  name: "Components",
  parentId: assets.id,
});
const templates = folder({
  name: "Templates",
  parentId: publicRoot.id,
  slot: "public-templates",
});
const examples = folder({
  name: "Examples",
  parentId: publicRoot.id,
  slot: "public-examples",
});
const team = folder({ name: "Team Platform" });
const publicFolders = [assets, components, templates, examples];
const hostedFolders = [personalRoot, project, publicRoot, ...publicFolders];

const doc = (folderId, title, more = {}) =>
  documentBody({ folderId, title, ...more });
const hostedDocs = {
  [personalRoot.id]: [doc(personalRoot.id, "Payments platform")],
  [project.id]: [doc(project.id, "Lakehouse")],
  [components.id]: [
    doc(components.id, "Event bus", {
      kind: "component",
      publicationId: "00000000-0000-4000-8000-0000000000aa",
    }),
  ],
  [templates.id]: [doc(templates.id, "Three-tier web app")],
  [examples.id]: [
    doc(examples.id, "Checkout flow"),
    // A component outside the Components folder is still a component.
    doc(examples.id, "Cache tier", { kind: "component" }),
    // A catalog entry document is in no collection.
    doc(examples.id, "Custom product", { kind: "catalog-entry" }),
  ],
};
for (const body of [...hostedFolders, team])
  assert.equal(managedValidator("Folder")(body), true);
for (const body of Object.values(hostedDocs).flat())
  assert.equal(managedValidator("Document")(body), true);

const localFiles = [
  ["payments-platform.yaml", "Payments platform", "diagram"],
  ["project/lakehouse.yaml", "Lakehouse", "diagram"],
  ["components/event-bus.yaml", "Event bus", "component", "published"],
  ["templates/three-tier.yaml", "Three-tier web app", "diagram"],
  ["examples/checkout-flow.yaml", "Checkout flow", "diagram"],
  ["components/cache-tier.yaml", "Cache tier", "component", "draft"],
].map(([path, title, kind, state]) => ({
  path,
  title,
  kind,
  // Hosted listings carry no edit time; a local file with none shows none either.
  mtime: 0,
  size: 100,
  hasThumb: false,
  ...(state ? { componentState: state } : {}),
}));

function prepareHosted() {
  ui.configureManaged({});
  ui.workspaceStore.set({ tree: null, treeError: null });
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      area: {
        status: "ready",
        root: personalRoot,
        folders: [project],
        cursor: null,
      },
      error: null,
    },
    shared: {
      status: "ready",
      error: null,
      folders: [team],
      cursor: null,
    },
    public: {
      status: "ready",
      area: {
        status: "ready",
        root: publicRoot,
        folders: publicFolders,
        cursor: null,
      },
      error: null,
    },
    index: { status: "ready", error: null, folders: [] },
    expanded: new Set(),
    documents: Object.fromEntries(
      Object.entries(hostedDocs).map(([id, items]) => [
        id,
        {
          status: "ready",
          error: null,
          items,
          cursors: { mine: null, "shared-drafts": null },
        },
      ]),
    ),
  });
}

function prepareLocal() {
  ui.managedNavStore.set({
    personal: { status: "idle", area: null, error: null },
    shared: { status: "idle", error: null, folders: [], cursor: undefined },
    public: { status: "idle", area: null, error: null },
    index: { status: "idle", error: null, folders: [] },
    expanded: new Set(),
    documents: {},
  });
  ui.workspaceStore.set({
    tree: {
      folders: ["components", "examples", "project", "templates"],
      files: localFiles,
    },
    treeError: null,
  });
}

function browse(collection, layout = "grid") {
  ui.browserStateStore.set({
    ...ui.DEFAULT_BROWSER_STATE,
    collection,
    layout,
    sort: collection === "recent" ? "recent" : "name",
  });
}

function render(element, session) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.TooltipProvider, null, element),
      ),
    ),
  );
}

const KEPT = new Set(["class", "data-slot", "role", "type"]);
/** Tags, attribute names, and the values that make up a layout; no text, links or IDs. */
function structure(html) {
  return (html.match(/<[^>]+>/g) ?? []).map((tag) =>
    tag.replace(/\s([a-zA-Z:-]+)(?:="([^"]*)")?/g, (_all, name, value) =>
      KEPT.has(name) && value !== undefined
        ? ` ${name}="${value}"`
        : ` ${name}`,
    ),
  );
}

/** What a person sees or follows: text, links, tooltips and accessible names. */
function visible(html) {
  const attributes = [
    ...html.matchAll(/\s(?:href|title|aria-label|alt|placeholder)="([^"]*)"/g),
  ].map((m) => m[1]);
  return [...attributes, html.replace(/<[^>]+>/g, " ")].join("\n");
}

const titles = (html) =>
  [...html.matchAll(/data-slot="card-title"[^>]*>(?:<[^>]+>)*([^<]+)/g)].map(
    (m) => m[1],
  );

// ── Hosted Home: the four collection entries ──────────────────────────────────────────────

test("hosted Home shows local Home's four collection entries, then its own places", () => {
  prepareHosted();
  browse("recent");
  const hosted = render(h(ui.ManagedHome), managedSession());
  const links = [
    ...hosted.matchAll(
      /data-slot="home-collection-link"[^>]*>([\s\S]*?)<\/(?:a|button)>/g,
    ),
  ].map((m) =>
    m[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  // Local Home's four first, with its words; then Personal, Shared, Reviews and Trash as before.
  assert.deepEqual(links, [
    ...ui.COLLECTION_LINKS.map((link) => `${link.label} ${link.hint}`),
    // Counts as before: Project and one root diagram; one shared top folder (never Public).
    "Personal Your own folders and diagrams. 2 items",
    "Shared with me Folders colleagues share with you. 1 item",
    "Reviews Proposals to review, and your own.",
    "Trash Restore what was moved to Trash.",
  ]);
  // Local Home's second action leads to the Templates page here too.
  assert.match(hosted, />Explore templates</);
  assert.match(hosted, />New asset</);
  // The folders band stays.
  assert.match(hosted, /data-slot="managed-home-personal"/);
  assert.match(hosted, /data-slot="managed-home-shared"/);
});

test("hosted Home shows Products beside the collections once Public › Products is known", () => {
  // DG-256 (RS-22 decision 15, owner decision 2026-10-31).
  prepareHosted();
  browse("recent");
  const products = folder({
    name: "Products",
    parentId: publicRoot.id,
    slot: "public-products",
  });
  assert.equal(managedValidator("Folder")(products), true);
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    ...state,
    public: {
      ...state.public,
      area: { ...state.public.area, folders: [...publicFolders, products] },
    },
  });
  const hosted = render(h(ui.ManagedHome), managedSession());
  const links = [
    ...hosted.matchAll(
      /data-slot="home-collection-link"[^>]*>([\s\S]*?)<\/(?:a|button)>/g,
    ),
  ].map((m) =>
    m[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  const four = ui.COLLECTION_LINKS.length;
  assert.deepEqual(
    links.slice(0, four),
    ui.COLLECTION_LINKS.map((link) => `${link.label} ${link.hint}`),
  );
  assert.equal(links[four], "Products Every product with its default assets.");
  assert.match(links[four + 1], /^Personal /);
});

test("Home, Settings and a managed address show the hosted Home for any session (source-level)", () => {
  // DG-113 slice 6: local mode's landing is gone. A gate that could not read the session (503,
  // network) opens the app without one; Home must still be the hosted Home, never a branch on
  // the session version that falls back to local mode's page.
  const app = readFileSync(`${root}src/app.tsx`, "utf8");
  const routeView = app.slice(
    app.indexOf("function RouteView("),
    app.indexOf("export function App("),
  );
  assert.ok(routeView.length > 0);
  assert.doesNotMatch(routeView, /version === 2|useGateSession/);
  const settings = routeView.slice(
    routeView.indexOf('case "settings":'),
    routeView.indexOf('case "home":'),
  );
  assert.match(settings, /<ManagedHome \/>/);
  assert.doesNotMatch(settings, /HomeView/);
  assert.match(routeView, /fallback=\{<ManagedHome \/>\}/);
  assert.doesNotMatch(
    readFileSync(`${root}src/home/home-view.tsx`, "utf8"),
    /HomeLanding|home-landing/,
  );
});

// ── Each collection page: local mode's page over hosted data ──────────────────────────────

const EXPECTED = {
  diagrams: ["Checkout flow", "Lakehouse", "Payments platform"],
  components: ["Cache tier", "Event bus"],
  templates: ["Three-tier web app"],
};

for (const collection of ["diagrams", "components", "templates", "catalog"])
  for (const layout of ["grid", "table"])
    test(`hosted ${collection} (${layout}) renders local mode's page with the same structure`, () => {
      prepareLocal();
      browse(collection, layout);
      const local = render(
        h(ui.HomeView, { route: { kind: "home" } }),
        localSession,
      );
      prepareHosted();
      browse(collection, layout);
      const hosted = render(
        h(ui.HomeView, { route: { kind: "home" } }),
        managedSession(),
      );
      assert.match(hosted, /data-slot="home-browser"/);
      assert.deepEqual(structure(hosted), structure(local));
      // The internal document path is an identity, never text or a link.
      assert.doesNotMatch(visible(hosted), /atlas:managed:/);
      if (collection === "catalog") return;
      assert.doesNotMatch(hosted, /Finding your library/);
      for (const title of EXPECTED[collection]) {
        assert.match(hosted, new RegExp(`>${title}<`));
        assert.match(local, new RegExp(`>${title}<`));
      }
      // Documents open at their hosted route; templates open the preview drawer (a button).
      for (const docs of Object.values(hostedDocs))
        for (const body of docs) {
          const listed = EXPECTED[collection].includes(body.title);
          if (listed && collection !== "templates")
            assert.match(hosted, new RegExp(`href="#m/doc/${body.id}"`));
        }
      if (layout === "grid" && collection !== "templates")
        assert.deepEqual(titles(hosted), titles(local));
    });

test("hosted cards say where a document lives as hosted Home does", () => {
  prepareHosted();
  browse("components");
  const hosted = render(
    h(ui.HomeView, { route: { kind: "home" } }),
    managedSession(),
  );
  assert.match(hosted, />Components</);
  assert.match(hosted, />Examples</);
  assert.match(hosted, /Component · Published/);
  assert.match(hosted, /Component · Draft/);
  assert.doesNotMatch(hosted, />Workspace</);
});

test("hosted collection pages carry local mode's toolbar and trail; the landing carries none", () => {
  prepareHosted();
  browse("components");
  const toolbar = render(h(ui.BrowserToolbarControls), managedSession());
  assert.match(toolbar, /data-slot="browser-toolbar-controls"/);
  assert.match(toolbar, /aria-label="Search library"/);
  assert.match(toolbar, /aria-label="View layout"/);
  const trail = render(
    h(ui.BrowserBreadcrumb, { state: ui.browserStateStore.get() }),
    managedSession(),
  );
  assert.match(trail, />Home</);
  assert.match(trail, />Components</);
  prepareLocal();
  const local = render(h(ui.BrowserToolbarControls), localSession);
  assert.deepEqual(structure(toolbar), structure(local));
  // Without `document.create` hosted mode offers no New.
  prepareHosted();
  const refused = render(
    h(ui.BrowserToolbarControls),
    managedSession({
      "document.create": { allowed: false, reason: "not_permitted" },
    }),
  );
  assert.equal(
    (refused.match(/<button/g) ?? []).length,
    (toolbar.match(/<button/g) ?? []).length - 1,
  );
  browse("recent");
  assert.doesNotMatch(
    render(h(ui.BrowserToolbarControls), managedSession()),
    /browser-toolbar-controls/,
  );
});

test("the hosted Catalog page's + is the Catalog folder's New menu: never Create…, hidden for non-administrators (DG-187 [93])", () => {
  // DG-299: the Catalog root is its own area's root, outside the Public tree.
  const catalog = folder({ name: "Catalog", slot: "catalog-root" });
  assert.equal(managedValidator("Folder")(catalog), true);
  prepareHosted();
  ui.managedNavStore.set({
    catalog: {
      status: "ready",
      error: null,
      area: { status: "ready", root: catalog, folders: [], cursor: null },
    },
  });
  const plus = (html) =>
    [...html.matchAll(/<button[^>]*data-menu-items="([^"]*)"/g)].map(
      (match) => match[1],
    );
  const admin = {
    ...managedSession({
      "folder.create": { allowed: true, reason: "allowed" },
    }),
    deploymentRole: "platform-administrator",
  };
  for (const vendor of ["", "acme"]) {
    ui.browserStateStore.set({
      ...ui.DEFAULT_BROWSER_STATE,
      collection: "catalog",
      vendor,
      sort: "name",
    });
    const asAdmin = plus(render(h(ui.BrowserToolbarControls), admin));
    assert.equal(asAdmin.length, 1, `one + (vendor "${vendor}")`);
    const offered = asAdmin[0].split(" ");
    for (const id of [
      "create",
      "new-component",
      "from-template",
      "new-diagram",
    ])
      assert.ok(!offered.includes(id), `${id} (vendor "${vendor}")`);
    assert.ok(offered.includes("new-folder"), asAdmin[0]);
    // Anyone else may create nothing in the Catalog folder: no + at all.
    assert.deepEqual(
      plus(render(h(ui.BrowserToolbarControls), managedSession())),
      [],
      `vendor "${vendor}"`,
    );
  }
  // Every other collection keeps its Create menu, unchanged.
  for (const collection of ["components", "diagrams", "templates"]) {
    browse(collection);
    const others = plus(render(h(ui.BrowserToolbarControls), admin));
    assert.equal(others.length, 1, collection);
    assert.equal(others[0].split(" ")[0], "create", collection);
    assert.ok(!others[0].includes("new-folder"), collection);
  }
});

// ── The hosted data source ────────────────────────────────────────────────────────────────

test("hosted documents are filed into collections as local mode files its workspace", () => {
  const folders = hostedFolders;
  const kinds = Object.values(hostedDocs)
    .flat()
    .map((body) => [body.title, ui.hostedCollectionKind(body, folders)]);
  assert.deepEqual(Object.fromEntries(kinds), {
    "Payments platform": "diagram",
    Lakehouse: "diagram",
    "Event bus": "component",
    "Three-tier web app": "template",
    "Checkout flow": "diagram",
    "Cache tier": "component",
    "Custom product": null,
  });
  // A subfolder of Templates holds templates too; DG-298: a component there stays a
  // component (before: a template), so the components library finds it by kind.
  const nested = folder({ name: "Starters", parentId: templates.id });
  assert.equal(
    ui.hostedCollectionKind({ kind: "diagram", folderId: nested.id }, [
      ...folders,
      nested,
    ]),
    "template",
  );
  assert.equal(
    ui.hostedCollectionKind({ kind: "component", folderId: nested.id }, [
      ...folders,
      nested,
    ]),
    "component",
  );
});

test("hosted items never expose the internal path as searchable text", () => {
  const items = ui.hostedBrowseItems({
    documents: Object.fromEntries(
      Object.entries(hostedDocs).map(([id, items]) => [id, { items }]),
    ),
    folders: hostedFolders,
    personalRootId: personalRoot.id,
  });
  assert.equal(items.length, 6);
  const event = items.find((item) => item.title === "Event bus");
  assert.equal(event.path, ui.managedPath(hostedDocs[components.id][0].id));
  assert.equal(event.folder, "Components");
  assert.equal(event.file.componentState, "published");
  assert.equal(
    items.find((item) => item.title === "Payments platform").folder,
    "Personal",
  );
  for (const word of ["atlas", "managed", hostedDocs[components.id][0].id])
    assert.deepEqual(ui.searchBrowseItems(items, word), []);
  assert.deepEqual(
    ui.searchBrowseItems(items, "event").map((hit) => hit.item.title),
    ["Event bus"],
  );
});

test("a collection page loads the library folders first, bounded", () => {
  const many = Array.from({ length: 150 }, (_, n) => folder({ name: `F${n}` }));
  // DG-298: the fixed sections first, then the folders below them in Public.
  const ids = ui.collectionFolderIds([
    ...many,
    templates,
    components,
    publicRoot,
    assets,
  ]);
  assert.equal(ids.length, ui.COLLECTION_FOLDER_LIMIT);
  assert.deepEqual(
    new Set(ids.slice(0, 3)),
    new Set([publicRoot.id, assets.id, templates.id]),
  );
  assert.equal(ids[3], components.id);
});

test("hosted New starts at the Personal top; Public/Templates for an administrator only", () => {
  // DG-297: Personal has no Diagrams or Components folder, so a folder named so changes
  // nothing; only administrators create inside Public.
  const mine = (name, slot) =>
    folder({ name, parentId: personalRoot.id, ownerIds: [SUBJECT], slot });
  // Leftover slots on Personal folders are ignored too.
  const diagrams = mine("Diagrams", "personal-diagrams");
  const own = mine("Components", "personal-components");
  const folders = [personalRoot, diagrams, own, components, templates];
  const root = personalRoot.id;
  for (const [requested, collection] of [
    ["diagram", "diagrams"],
    ["component", "diagrams"],
    ["diagram", "components"],
    ["diagram", "templates"],
    ["diagram", "catalog"],
  ])
    assert.equal(
      ui.hostedCreateFolder(requested, collection, folders, root),
      root,
      `${requested} on ${collection}`,
    );
  assert.equal(
    ui.hostedCreateFolder("diagram", "templates", folders, root, true),
    templates.id,
  );
  assert.equal(
    ui.hostedCreateFolder("component", "components", [personalRoot], root),
    root,
  );
  assert.equal(
    ui.hostedCreateFolder("diagram", "diagrams", [personalRoot], null),
    null,
  );
});

// ── The preview drawer ────────────────────────────────────────────────────────────────────

function drawerItems() {
  const hosted = ui.hostedBrowseItems({
    documents: Object.fromEntries(
      Object.entries(hostedDocs).map(([id, items]) => [id, { items }]),
    ),
    folders: hostedFolders,
    personalRootId: personalRoot.id,
  });
  const local = ui.buildBrowseItems({ folders: [], files: localFiles }, []);
  const pick = (items, title) => items.find((item) => item.title === title);
  return { hosted, local, pick };
}

test("the preview drawer shows a hosted document; an item that is not a hosted document has no picture", () => {
  const { hosted, local, pick } = drawerItems();
  prepareHosted();
  const hostedDiagram = render(
    h(ui.BrowserPreview, { item: pick(hosted, "Payments platform") }),
    managedSession(),
  );
  // DG-113 slice 7: the local file reader is gone, so a workspace path has no picture source.
  prepareLocal();
  const localDiagram = render(
    h(ui.BrowserPreview, { item: pick(local, "Payments platform") }),
    localSession,
  );
  assert.match(localDiagram, /role="alert"/);
  assert.match(localDiagram, /This document is not stored in Atlas\./);
  assert.doesNotMatch(hostedDiagram, /not stored in Atlas/);
  assert.match(hostedDiagram, /data-slot="entry-view"/);
  assert.match(hostedDiagram, />Open diagram</);
  // Location: the folder hosted Home names, never the internal path.
  assert.match(hostedDiagram, /data-slot="preview-reference"/);
  assert.match(hostedDiagram, />Personal</);
  assert.doesNotMatch(visible(hostedDiagram), /atlas:managed:/);
});

test('the catalog drawer and the Explorer\'s entry panel draw the same actions: Create component, then the "..." menu (DG-190)', () => {
  prepareHosted();
  const entry = {
    name: "aws/dynamodb",
    vendor: "aws",
    slug: "dynamodb",
    label: "DynamoDB",
    icon: "aws:dynamodb",
    docs: "https://example.com/docs",
    aliases: [],
    tags: [],
  };
  // React's generated ids differ between two renders; the markup is otherwise the same.
  const group = (html) =>
    html
      .match(/<div role="group"[^>]*data-slot="entry-actions".*?<\/div>/s)?.[0]
      ?.replace(/ (id|aria-controls)="[^"]*"/g, "");
  for (const session of [managedSession(), localSession]) {
    const drawer = render(
      h(ui.BrowserPreview, { item: ui.catalogBrowseItem(entry) }),
      session,
    );
    // The drawer passes the session's catalog editing (Edit and Delete in the menu, or not).
    const shared = [true, false].map((readOnly) =>
      group(render(h(ui.CatalogEntryActions, { entry, readOnly }), session)),
    );
    assert.ok(shared[0], "the shared actions render");
    assert.ok(
      shared.includes(group(drawer)),
      "the drawer draws the same actions",
    );
    assert.match(drawer, /aria-label="More actions for DynamoDB"/);
    // The old inline row is gone: Copy reference and Open docs wait in the menu.
    assert.doesNotMatch(drawer, />Copy reference</);
    assert.doesNotMatch(drawer, />Open docs</);
  }
  // Create component is the primary button where the session offers it (local mode here).
  prepareLocal();
  assert.match(
    render(
      h(ui.BrowserPreview, { item: ui.catalogBrowseItem(entry) }),
      localSession,
    ),
    /Create component/,
  );
});

test("a hosted template opens read-only: no copy until DG-109's Use template", () => {
  const { hosted, local, pick } = drawerItems();
  prepareHosted();
  const hostedTemplate = render(
    h(ui.BrowserPreview, { item: pick(hosted, "Three-tier web app") }),
    managedSession(),
  );
  prepareLocal();
  const localTemplate = render(
    h(ui.BrowserPreview, { item: pick(local, "Three-tier web app") }),
    localSession,
  );
  assert.match(localTemplate, />Create from template</);
  assert.doesNotMatch(hostedTemplate, /Create from template/);
  assert.match(hostedTemplate, />Template</);
  assert.match(hostedTemplate, /data-slot="entry-view"/);
});

test("a hosted component's drawer shows its state but no local usage index", () => {
  const { hosted, pick } = drawerItems();
  prepareHosted();
  const html = render(
    h(ui.BrowserPreview, { item: pick(hosted, "Event bus") }),
    managedSession(),
  );
  assert.match(html, />Published</);
  assert.doesNotMatch(html, /Used in/);
  assert.match(html, />Open diagram</);
});

// ── DG-154 milestone 2: created and last-edited times ─────────────────────────────────────

test("Home's table shows a hosted document's Created and Last edited time; an older listing shows a dash", () => {
  const created = "2026-03-02T09:15:00.000Z";
  const edited = "2026-04-11T16:40:00.000Z";
  const lakehouse = hostedDocs[project.id][0];
  const before = { ...lakehouse };
  Object.assign(lakehouse, { createdAt: created, updatedAt: edited });
  try {
    assert.equal(managedValidator("Document")(lakehouse), true);
    prepareHosted();
    browse("diagrams", "table");
    const html = render(
      h(ui.HomeView, { route: { kind: "home" } }),
      managedSession(),
    );
    const head = html.slice(html.indexOf("<thead"), html.indexOf("</thead>"));
    assert.deepEqual(
      [...head.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]),
      ["Name", "Type", "Location / vendor", "Created", "Last edited"],
    );
    const when = (iso) =>
      new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(iso));
    const rowOf = (title) =>
      html
        .split('data-slot="browser-result"')
        .find((row) => row.includes(`>${title}<`));
    const cells = (row) =>
      [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, inner]) =>
        inner.replace(/<[^>]+>/g, "").trim(),
      );
    // The date with its time of day: an edit made today says when.
    assert.deepEqual(cells(rowOf("Lakehouse")).slice(-2), [
      when(created),
      when(edited),
    ]);
    // A listing without the times (an older server) shows a dash for each.
    assert.deepEqual(cells(rowOf("Checkout flow")).slice(-2), ["—", "—"]);
  } finally {
    for (const key of Object.keys(lakehouse)) delete lakehouse[key];
    Object.assign(lakehouse, before);
  }
});
