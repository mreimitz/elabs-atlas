/**
 * DG-136 step 7: the Document step of the hosted Create dialog, and a document revision's
 * history preview and compare. Pure over scripted data: no DOM beyond static markup, no server.
 * Diagram creates and previews are pinned unchanged.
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
  folder,
  managedValidator,
  respond,
  revision,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { newChartText } from "../../src/chart/chart-create-model.mjs";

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
  await runnerImport(
    `${root}/scripts/tests/helpers/managed-document-create-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

const personal = folder({
  name: "Dana's area",
  ownerIds: [SUBJECT],
  slot: undefined,
});
// A leftover slot on a Personal folder is ignored (DG-297): it is an ordinary folder.
const diagrams = folder({
  name: "Diagrams",
  parentId: personal.id,
  slot: "personal-diagrams",
});
const components = folder({
  name: "Components",
  parentId: personal.id,
  slot: "personal-components",
});
const catalog = folder({
  name: "Catalog",
  parentId: personal.id,
});
const deepComponents = folder({ name: "Deep", parentId: components.id });
const deepDiagrams = folder({ name: "Drafts", parentId: diagrams.id });
const team = folder({ name: "Team Platform" });
const publicRoot = folder({ name: "Public", slot: "public-root" });
// DG-298: the former Public Components and Diagrams are ordinary folders under Assets.
const publicAssets = folder({
  name: "Assets",
  parentId: publicRoot.id,
  slot: "public-assets",
});
const publicComponents = folder({
  name: "Components",
  parentId: publicAssets.id,
});
const publicCatalog = folder({
  name: "Catalog",
  slot: "catalog-root",
});
const publicTemplates = folder({
  name: "Templates",
  parentId: publicRoot.id,
  slot: "public-templates",
});
const publicExamples = folder({
  name: "Examples",
  parentId: publicRoot.id,
  slot: "public-examples",
});
const publicDiagrams = folder({
  name: "Diagrams",
  parentId: publicAssets.id,
});
const all = [
  personal,
  diagrams,
  components,
  catalog,
  deepComponents,
  deepDiagrams,
  team,
  publicRoot,
  publicAssets,
  publicComponents,
  publicCatalog,
  publicTemplates,
  publicExamples,
  publicDiagrams,
];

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
        folders: [diagrams, components, catalog, deepComponents, deepDiagrams],
        cursor: null,
        createFolder: async () => personal,
      },
    },
    shared: { ...state.shared, status: "ready", folders: [team] },
    // The loaded Public folders, so the refusal under Public Catalog is judged.
    index: {
      status: "ready",
      error: null,
      folders: [publicRoot, publicAssets, publicComponents, publicCatalog],
    },
  });
}

test("the Document step exists in the hosted target", () => {
  assert.equal(typeof ui.managedCreateTarget.documents?.create, "function");
});

test("a new document is a level-1 heading with its name", () => {
  assert.equal(ui.newDocumentSource("Solution design"), "# Solution design\n");
  assert.equal(
    ui.newDocumentSource("  Two   words \n"),
    "# Two words\n",
    "whitespace collapses so the heading stays one line",
  );
});

test("the create body for a document has exactly this shape", () => {
  assert.deepEqual(ui.documentCreateBody("Solution design", diagrams.id), {
    folderId: diagrams.id,
    title: "Solution design",
    kind: "doc",
    yaml: "# Solution design\n",
    schemaVersion: "1",
    dependencySelections: [],
  });
});

test("a document is allowed in every Personal folder, Public Assets (the former Components and Diagrams under it too), Templates, Examples and shared folders, never under Catalog", () => {
  const allowed = (folderId) => ui.documentFolderAllowed(folderId, all);
  for (const ok of [
    personal,
    diagrams,
    deepDiagrams,
    // DG-297: former-fixed-style Personal folders are ordinary.
    components,
    deepComponents,
    catalog,
    team,
    publicRoot,
    publicAssets,
    publicDiagrams,
    publicComponents,
    publicTemplates,
    publicExamples,
  ])
    assert.equal(allowed(ok.id), true, `${ok.name} accepts a document`);
  for (const refused of [publicCatalog])
    assert.equal(allowed(refused.id), false, `${refused.name} refuses it`);
  assert.deepEqual([...ui.DOCUMENT_REFUSED_SLOTS].sort(), ["catalog-root"]);
});

test("the destination picker offers only allowed folders and defaults sensibly", () => {
  prepare();
  const names = (nodes) =>
    nodes.map((node) =>
      node.children.length ? [node.name, names(node.children)] : node.name,
    );
  assert.deepEqual(names(ui.documentFolderTree([])), [
    [
      "Personal",
      ["Catalog", ["Components", ["Deep"]], ["Diagrams", ["Drafts"]]],
    ],
  ]);
  assert.deepEqual(names(ui.documentFolderTree([team.id])), [
    [
      "Personal",
      ["Catalog", ["Components", ["Deep"]], ["Diagrams", ["Drafts"]]],
    ],
    "Team Platform",
  ]);
  const documents = ui.managedCreateTarget.documents;
  assert.equal(documents.allowed(deepDiagrams.id), true);
  assert.equal(documents.allowed(deepComponents.id), true);
  // DG-298: the former Public Components under Assets is ordinary; Public Catalog refuses.
  assert.equal(documents.allowed(publicComponents.id), true);
  assert.equal(documents.allowed(publicCatalog.id), false);
  assert.equal(
    documents.initialFolder({ folder: deepDiagrams.id }),
    deepDiagrams.id,
  );
  assert.equal(documents.initialFolder({ folder: team.id }), team.id);
  assert.equal(
    documents.initialFolder({ folder: components.id }),
    components.id,
    "a former-fixed-style Personal folder is an ordinary choice",
  );
  assert.equal(
    documents.initialFolder({ folder: publicCatalog.id }),
    personal.id,
    "a refused Public folder falls back to the Personal top",
  );
  assert.equal(documents.initialFolder(undefined), personal.id);
});

// DG-297 (replaces DG-180's Personal/Documents default): a new document starts in the open
// folder when a document may go there, else at the Personal top.
test("a new document starts in the open folder, else at the Personal top", () => {
  const publicDocuments = folder({
    name: "Documents",
    parentId: publicAssets.id,
  });
  prepare();
  const documents = ui.managedCreateTarget.documents;
  assert.equal(documents.initialFolder(undefined), personal.id);
  assert.equal(documents.initialFolder({ folder: personal.id }), personal.id);
  assert.equal(documents.initialFolder({ folder: diagrams.id }), diagrams.id);
  assert.equal(
    documents.initialFolder({ folder: components.id }),
    components.id,
  );
  assert.equal(
    documents.initialFolder({ folder: publicCatalog.id }),
    personal.id,
    "a refused folder falls back to the Personal top",
  );
  assert.equal(
    documents.initialFolder({ folder: deepDiagrams.id }),
    deepDiagrams.id,
  );
  assert.equal(documents.initialFolder({ folder: team.id }), team.id);
  const known = [...all, publicDocuments];
  assert.equal(ui.documentFolderAllowed(publicDocuments.id, known), true);
  // A diagram starts at the Personal top as well.
  assert.equal(ui.managedCreateTarget.initialFolder(undefined), personal.id);
});

function scriptedCreate(created) {
  const sent = [];
  prepare(async (input, init = {}) => {
    const path = new URL(String(input), "http://x").pathname;
    if (path === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (path === "/api/v1/documents" && init.method === "POST") {
      sent.push(JSON.parse(init.body));
      return respond(201, created, { ETag: '"1"' });
    }
    return respond(200, { items: [], nextCursor: null });
  });
  return sent;
}

test("creating a document sends the doc body and opens it for editing", async () => {
  const created = documentBody({
    folderId: diagrams.id,
    title: "Solution design",
    kind: "doc",
  });
  const sent = scriptedCreate(created);
  ui.setManagedRoutes(true);
  const result = await ui.managedCreateTarget.documents.create({
    name: "Solution design",
    folder: diagrams.id,
  });
  assert.deepEqual(sent, [
    {
      folderId: diagrams.id,
      title: "Solution design",
      kind: "doc",
      yaml: "# Solution design\n",
      schemaVersion: "1",
      dependencySelections: [],
    },
  ]);
  assert.ok("open" in result);
  result.open();
  assert.equal(window.location.hash, `#m/doc/${created.id}`);
  assert.equal(ui.modeStore.get().modes[`atlas:managed:${created.id}`], "edit");
  ui.setManagedRoutes(false);
});

test("a document is refused client-side in Catalog without a request", async () => {
  const sent = scriptedCreate(documentBody());
  await assert.rejects(
    ui.managedCreateTarget.documents.create({
      name: "Notes",
      folder: publicCatalog.id,
    }),
    /under Catalog/,
  );
  assert.deepEqual(sent, []);
});

// DG-228 D2: the story step of the hosted Create dialog creates through `POST /api/v1/stories`
// (`createStory`), never the document create, and opens the new story as a document opens.
function scriptedStoryCreate(created) {
  const sent = [];
  prepare(async (input, init = {}) => {
    const path = new URL(String(input), "http://x").pathname;
    if (path === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (init.method === "POST") {
      sent.push({ path, body: JSON.parse(init.body) });
      return respond(201, created);
    }
    return respond(200, { items: [], nextCursor: null });
  });
  return sent;
}

test("creating a story sends exactly the story create body and opens it for editing", async () => {
  const yaml = "story: pilot\ntemplate: corporate\n";
  const created = documentBody({
    folderId: diagrams.id,
    title: "Pilot story",
    kind: "story",
  });
  const sent = scriptedStoryCreate(created);
  ui.setManagedRoutes(true);
  const result = await ui.managedCreateTarget.stories.create({
    name: "Pilot story",
    folder: diagrams.id,
    text: yaml,
  });
  assert.deepEqual(sent, [
    {
      path: "/api/v1/stories",
      body: { folderId: diagrams.id, title: "Pilot story", yaml },
    },
  ]);
  assert.ok("open" in result);
  result.open();
  assert.equal(window.location.hash, `#m/doc/${created.id}`);
  assert.equal(ui.modeStore.get().modes[`atlas:managed:${created.id}`], "edit");
  ui.setManagedRoutes(false);
});

test("a story is refused client-side in Catalog without a request", async () => {
  const sent = scriptedStoryCreate(documentBody({ kind: "story" }));
  await assert.rejects(
    ui.managedCreateTarget.stories.create({
      name: "Pilot story",
      folder: publicCatalog.id,
      text: "story: pilot\n",
    }),
    /^Error: A story cannot be saved under Catalog; choose another folder\.$/,
  );
  assert.deepEqual(sent, []);
});

// DG-533 K14: the Whiteboard step creates through the generic create, kind `whiteboard`, the
// preview's exact text, and opens the board in view (its editor is DG-534).
test("creating a whiteboard sends the whiteboard body and opens it in view", async () => {
  const text = 'title: "Ingest review"\nwhiteboard: 1\nobjects: []\n';
  assert.deepEqual(loadWhiteboard(text).diagnostics, []);
  const created = documentBody({
    folderId: diagrams.id,
    title: "Ingest review",
    kind: "whiteboard",
  });
  const sent = scriptedCreate(created);
  ui.setManagedRoutes(true);
  assert.equal(
    ui.managedCreateTarget.whiteboards.savesAs,
    "Saved as a whiteboard in this folder.",
  );
  const result = await ui.managedCreateTarget.whiteboards.create({
    name: "Ingest review",
    folder: diagrams.id,
    text,
  });
  const body = {
    folderId: diagrams.id,
    title: "Ingest review",
    kind: "whiteboard",
    yaml: text,
    schemaVersion: "1",
    dependencySelections: [],
  };
  assert.deepEqual(sent, [body]);
  const validate = managedValidator("CreateDocument");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.ok("open" in result);
  result.open();
  assert.equal(window.location.hash, `#m/doc/${created.id}`);
  assert.equal(ui.modeStore.get().modes[`atlas:managed:${created.id}`], "view");
  ui.setManagedRoutes(false);
});

test("a whiteboard is refused client-side in Catalog without a request", async () => {
  const sent = scriptedCreate(documentBody({ kind: "whiteboard" }));
  await assert.rejects(
    ui.managedCreateTarget.whiteboards.create({
      name: "Board",
      folder: publicCatalog.id,
      text: "title: Board\nwhiteboard: 1\nobjects: []\n",
    }),
    /^Error: A whiteboard cannot be saved under Catalog; choose another folder\.$/,
  );
  assert.deepEqual(sent, []);
});

// DG-554: the Chart step creates through the generic create, kind `chart`, the default
// starter under the author's title, and opens the chart in view (its editor arrives later).
// DG-555: the text is the Create step's (`newChartText`), here with nothing else chosen.
test("creating a chart sends the chart body made from the default starter and opens it in view", async () => {
  const { text } = newChartText({ name: "Delivery by region" });
  const loaded = loadChart(text);
  assert.deepEqual(loaded.diagnostics, []);
  assert.equal(loaded.chart.title, "Delivery by region");
  assert.deepEqual(
    loaded.chart.data,
    loadChart(CHART_STARTERS["chart-only"]).chart.data,
  );
  const created = documentBody({
    folderId: diagrams.id,
    title: "Delivery by region",
    kind: "chart",
  });
  const sent = scriptedCreate(created);
  ui.setManagedRoutes(true);
  assert.equal(
    ui.managedCreateTarget.charts.savesAs,
    "Saved as a chart in this folder.",
  );
  const result = await ui.managedCreateTarget.charts.create({
    name: "Delivery by region",
    folder: diagrams.id,
    text,
  });
  const body = {
    folderId: diagrams.id,
    title: "Delivery by region",
    kind: "chart",
    yaml: text,
    schemaVersion: "1",
    dependencySelections: [],
  };
  assert.deepEqual(sent, [body]);
  const validate = managedValidator("CreateDocument");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.ok("open" in result);
  result.open();
  assert.equal(window.location.hash, `#m/doc/${created.id}`);
  assert.equal(ui.modeStore.get().modes[`atlas:managed:${created.id}`], "view");
  ui.setManagedRoutes(false);
});

test("a chart is refused client-side in Catalog without a request", async () => {
  const sent = scriptedCreate(documentBody({ kind: "chart" }));
  await assert.rejects(
    ui.managedCreateTarget.charts.create({
      name: "Chart",
      folder: publicCatalog.id,
      text: CHART_STARTERS["chart-only"],
    }),
    /^Error: A chart cannot be saved under Catalog; choose another folder\.$/,
  );
  assert.deepEqual(sent, []);
});

test("diagram creates are unchanged: kind and text come from the folder and the preview", async () => {
  const created = documentBody({ folderId: diagrams.id, title: "Checkout" });
  const sent = scriptedCreate(created);
  const input = {
    kind: "architecture",
    role: "diagram",
    name: "Checkout",
    description: "",
    folder: diagrams.id,
    starter: null,
    link: null,
  };
  await ui.managedCreateTarget.create(input);
  const asComponent = { ...input, folder: components.id, role: "component" };
  await ui.managedCreateTarget.create(asComponent);
  assert.equal(sent.length, 2);
  assert.deepEqual(
    sent.map((body) => [body.kind, body.schemaVersion]),
    [
      ["diagram", "1"],
      ["component", "1"],
    ],
  );
  assert.equal(sent[0].yaml, ui.textFor(input));
  assert.deepEqual(sent[0].dependencySelections, []);
  // DG-298: no folder decides the role any more, the former Public Components included;
  // asking for a component makes one anywhere.
  assert.equal(ui.managedCreateTarget.roleOf(publicComponents.id), "diagram");
  assert.equal(
    ui.managedCreateTarget.roleOf(publicComponents.id, "component"),
    "component",
  );
  assert.equal(ui.managedCreateTarget.roleOf(components.id), "diagram");
  assert.equal(
    ui.managedCreateTarget.roleOf(components.id, "component"),
    "component",
  );
  assert.equal(ui.managedCreateTarget.roleOf(diagrams.id), "diagram");
});

const MD = "---\ntitle: Notes\n---\n# Heading\n\nSome **bold** text.\n";

test("a document revision previews as rendered Markdown, not a diagram canvas", () => {
  const html = renderToStaticMarkup(
    h(ui.RevisionPreview, {
      documentId: "doc-1",
      kind: "doc",
      name: "Before",
      revision: revision({ yaml: MD, schemaVersion: "1" }),
    }),
  );
  assert.match(html, /data-preview="markdown"/);
  assert.match(html, /Heading/);
  assert.match(html, /<strong[^>]*>bold<\/strong>/);
  assert.doesNotMatch(
    html,
    /title: Notes/,
    "front matter is not drawn as prose",
  );
  assert.doesNotMatch(html, /react-flow|data-resolution/);
  assert.match(html, /rendered Markdown/);
  assert.doesNotMatch(html, /dependency list/);
});

test("front matter closed with `...` is not drawn as prose", () => {
  const html = renderToStaticMarkup(
    h(ui.RevisionPreview, {
      documentId: "doc-1",
      kind: "doc",
      name: "Before",
      revision: revision({ yaml: "---\ntitle: Notes\n...\n# Heading\n" }),
    }),
  );
  assert.match(html, /Heading/);
  assert.doesNotMatch(html, /title: Notes/);
});

test("a diagram revision preview keeps its loading state and dependency wording", () => {
  const html = renderToStaticMarkup(
    h(ui.RevisionPreview, {
      documentId: "doc-1",
      name: "Before",
      revision: revision(),
    }),
  );
  assert.match(html, /data-resolution="loading"/);
  assert.doesNotMatch(html, /data-preview="markdown"/);
  assert.match(html, /Loading the saved dependencies/);
});

test("Markdown rendering is the safe renderer: raw HTML is not passed through", () => {
  const html = renderToStaticMarkup(
    h(ui.RevisionPreview, {
      documentId: "doc-1",
      kind: "doc",
      name: "After",
      revision: revision({
        yaml: '# T\n\n<script>alert(1)</script>\n\n<img src="x" onerror="y">\n',
      }),
    }),
  );
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<img/i);
});

test("front matter is split by the server's rule", () => {
  assert.equal(ui.markdownBody(MD), "# Heading\n\nSome **bold** text.\n");
  assert.equal(ui.markdownBody("---\r\na: 1\r\n...\r\nBody\r\n"), "Body\r\n");
  assert.equal(ui.markdownBody("﻿---\na: 1\n---\nB"), "B");
  assert.equal(ui.markdownBody("---\nnever closed\n"), "---\nnever closed\n");
  assert.equal(ui.markdownBody("# Plain\n"), "# Plain\n");
});

const MD_DIFF =
  "--- before.md\n+++ after.md\n@@ -1,1 +1,1 @@\n-# One\n+# Two\n";
const YAML_DIFF =
  "--- before.yaml\n+++ after.yaml\n@@ -1,1 +1,1 @@\n-title: One\n+title: Two\n";
const metadata = [{ kind: "metadata", path: "$", change: "changed" }];

test("comparing two document revisions is labelled Markdown and claims no structural comparison", () => {
  assert.equal(ui.isMarkdownDiff(MD_DIFF), true);
  assert.equal(ui.isMarkdownDiff(YAML_DIFF), false);
  const compare = {
    exactYamlDiff: MD_DIFF,
    changes: metadata,
    semanticStatus: "unavailable",
  };
  for (const props of [{ kind: "doc" }, {}]) {
    const html = renderToStaticMarkup(
      h(ui.CompareResult, { compare, ...props }),
    );
    assert.match(html, /Exact Markdown difference/);
    assert.match(html, /no structural comparison/);
    assert.doesNotMatch(html, /Exact YAML difference/);
    assert.doesNotMatch(html, /Structured changes are not available/);
  }
});

test("a diagram compare keeps its YAML wording", () => {
  const html = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: {
        exactYamlDiff: YAML_DIFF,
        changes: metadata,
        semanticStatus: "unavailable",
      },
      kind: "diagram",
    }),
  );
  assert.match(html, /Exact YAML difference/);
  assert.match(html, /Structured changes are not available/);
  assert.doesNotMatch(html, /Markdown/);
});

test("a review of a research bundle (no kind given) lists its parts with their marks", () => {
  // DG-146 step 7: a review and an update pass no kind; the `before.md` header names Markdown.
  const topic = "---\nkind: research\ntitle: Payments\n---\n# Scope\n\n";
  const note = (words) =>
    `::part{path="notes/calls"}\n---\ntitle: Calls\n---\n${words}\n`;
  const before = `${topic}${note("Old words.")}`.split("\n").slice(0, -1);
  const after =
    `${topic}${note("New words.")}::part{path="outputs/report"}\n---\ntitle: Report\n---\nReport.\n`
      .split("\n")
      .slice(0, -1);
  const html = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: {
        exactYamlDiff: [
          "--- before.md",
          "+++ after.md",
          `@@ -1,${before.length} +1,${after.length} @@`,
          ...before.map((line) => `-${line}`),
          ...after.map((line) => `+${line}`),
          "",
        ].join("\n"),
        changes: metadata,
        semanticStatus: "unavailable",
      },
    }),
  );
  assert.match(html, /Exact Markdown difference/);
  assert.match(html, /data-slot="bundle-parts"/);
  assert.match(html, /aria-label="Parts"/);
  assert.match(html, />Calls<\/span><[^>]*data-mark="changed"[^>]*>Changed</);
  assert.match(html, />Report<\/span><[^>]*data-mark="added"[^>]*>Added</);
  assert.equal((html.match(/data-mark=/g) ?? []).length, 2);
  assert.doesNotMatch(html, /aria-selected="true"/);
});

test("two identical document texts say so in Markdown terms", () => {
  const html = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: {
        exactYamlDiff: "",
        changes: [],
        semanticStatus: "unavailable",
      },
      kind: "doc",
    }),
  );
  assert.match(html, /Exact Markdown difference/);
  assert.match(html, /identical text/);
});
