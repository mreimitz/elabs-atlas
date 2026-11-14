/**
 * DG-111 step 5: the editor's `ref: ws/…` completion and hover over a hosted (managed) document.
 * Hosted editing compiles with the components the document's saved revision pins (its render
 * snapshot), and a browser save keeps those pins, so exactly those are offered, by their own
 * title, and the completed reference resolves. A local document keeps its workspace files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    origin: "http://localhost",
    pathname: "/",
    search: "",
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
// No catalog server here: the catalog service settles on its fallback without a request.
globalThis.fetch = async () => new Response(null, { status: 404 });
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/hosted-completions-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const TENANT_REF = "ws/components/qbit-cloud-tenant";
const TENANT_YAML =
  'diagram: "1"\ntitle: Qbit Cloud tenant\nnodes: [{ id: hub }]\n';
const GATEWAY_REF = "ws/components/data-gateway";
const GATEWAY_YAML = 'diagram: "1"\nnodes: [{ id: gw }]\n';
const HOSTED_PATH = ui.managedPath("00000000-0000-4000-8000-0000000000aa");

/** A render snapshot's pinned components, as hosted editing installs them. */
function pinComponents() {
  ui.putComponentFiles(
    ui.snapshotComponentFiles({
      components: [
        { reference: TENANT_REF, yaml: TENANT_YAML },
        { reference: GATEWAY_REF, yaml: GATEWAY_YAML },
      ],
    }),
  );
}

const DOC = (ref) =>
  `diagram: "1"\ntitle: Checkout\nnodes:\n  - id: api\n  - id: tenant\n    ref: ${ref}`;

/** A Monaco double: one editor, one model, the two providers the service registers. */
function fakeEditor(text) {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1)
    if (text[i] === "\n") lineStarts.push(i + 1);
  const model = {
    getValue: () => text,
    getVersionId: () => 1,
    isDisposed: () => false,
    onWillDispose: () => ({ dispose() {} }),
    getOffsetAt: ({ lineNumber, column }) =>
      lineStarts[lineNumber - 1] + column - 1,
    getPositionAt(offset) {
      let line = lineStarts.length - 1;
      while (lineStarts[line] > offset) line -= 1;
      return { lineNumber: line + 1, column: offset - lineStarts[line] + 1 };
    },
  };
  const providers = {};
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
      registerCompletionItemProvider(_language, provider) {
        providers.completion = provider;
        return { dispose() {} };
      },
      registerHoverProvider(_language, provider) {
        providers.hover = provider;
        return { dispose() {} };
      },
    },
  };
  const editor = {
    getModel: () => model,
    getOption: () => false,
    onDidDispose: () => ({ dispose() {} }),
  };
  const release = ui.registerDiagramLanguage(editor, monaco);
  const token = { isCancellationRequested: false };
  return {
    release,
    position: (offset) => model.getPositionAt(offset),
    complete: async (offset) =>
      (
        await providers.completion.provideCompletionItems(
          model,
          model.getPositionAt(offset),
          {},
          token,
        )
      ).suggestions,
    hover: (offset) =>
      providers.hover.provideHover(model, model.getPositionAt(offset), token),
  };
}

function showHosted() {
  ui.diagramStore.set({ path: HOSTED_PATH });
  ui.workspaceStore.set({
    tree: {
      files: [{ path: "examples/local-only.yaml", title: "Local only" }],
    },
  });
  pinComponents();
}

test("a hosted document is offered exactly its pinned components, by title", async () => {
  showHosted();
  const text = DOC("ws/");
  const editor = fakeEditor(text);
  const items = (await editor.complete(text.length)).filter((item) =>
    item.label.startsWith("ws/"),
  );
  editor.release();
  assert.deepEqual(
    items.map((item) => [item.label, item.detail]),
    [
      // A pinned component without its own title goes by its path.
      [GATEWAY_REF, "components/data-gateway.yaml"],
      [TENANT_REF, "Qbit Cloud tenant"],
    ],
  );
  assert.ok(
    !items.some((item) => item.label.includes("local-only")),
    "the local tree is not a hosted document's reference source",
  );
  for (const item of items)
    assert.ok(!item.label.includes("atlas:managed:"), item.label);
});

test("the completed reference resolves with the pinned files; an unpinned one does not", async () => {
  showHosted();
  const typed = DOC("ws/qbit");
  const editor = fakeEditor(typed);
  const [item] = (await editor.complete(typed.length)).filter((entry) =>
    entry.label.startsWith("ws/"),
  );
  editor.release();
  assert.equal(item.label, TENANT_REF, "the title matches the typed words");
  const { startColumn, endColumn } = item.range;
  const line = typed.split("\n").at(-1);
  const completed = typed.replace(
    /[^\n]*$/,
    line.slice(0, startColumn - 1) +
      item.insertText +
      line.slice(endColumn - 1),
  );
  assert.equal(completed, DOC(TENANT_REF));
  const files = ui.snapshotComponentFiles({
    components: [{ reference: TENANT_REF, yaml: TENANT_YAML }],
  });
  const tenantOf = (text) => {
    const checked = ui.checkText(text, new Set(), { files });
    assert.equal(checked.ok, true, JSON.stringify(checked.issues));
    return checked.spec.nodes.find((node) => node.id === "tenant").data;
  };
  const resolved = tenantOf(completed);
  assert.equal(resolved.title, "Qbit Cloud tenant", "drawn from the pin");
  assert.equal(resolved.pending, undefined);
  // Without a pin hosted editing has no text for it: the reference never resolves.
  assert.equal(tenantOf(DOC("ws/components/not-pinned")).pending, true);
});

test("hover over a pinned reference names the component, not an internal path", async () => {
  showHosted();
  const text = DOC(TENANT_REF);
  const editor = fakeEditor(text);
  const shown = await editor.hover(text.length - 2);
  editor.release();
  // Markdown-escaped prose: the title, then the pinned component's workspace path.
  assert.equal(
    shown.contents[0].value,
    "Qbit Cloud tenant\n\ncomponents/qbit-cloud-tenant\\.yaml",
  );
});

test("a local document keeps its workspace files, without itself", async () => {
  ui.diagramStore.set({ path: "examples/checkout.yaml" });
  ui.workspaceStore.set({
    tree: {
      files: [
        { path: "examples/checkout.yaml", title: "Checkout" },
        { path: "components/edge.yaml", title: "Edge" },
        { path: "examples/untitled.yaml", title: null },
      ],
    },
  });
  pinComponents();
  const text = DOC("ws/");
  const editor = fakeEditor(text);
  const items = (await editor.complete(text.length)).filter((item) =>
    item.label.startsWith("ws/"),
  );
  editor.release();
  const linked = DOC("ws/components/edge");
  const hovering = fakeEditor(linked);
  const hover = await hovering.hover(linked.length - 2);
  hovering.release();
  assert.deepEqual(
    items.map((item) => [item.label, item.detail, item.documentation]),
    [
      ["ws/components/edge", "Edge", "Workspace diagram: Edge"],
      [
        "ws/examples/untitled",
        "examples/untitled.yaml",
        "Workspace diagram: examples/untitled.yaml",
      ],
    ],
  );
  assert.equal(hover.contents[0].value, "Edge\n\ncomponents/edge\\.yaml");
  assert.deepEqual(
    ui.referenceTargets().map((target) => target.path),
    [
      "examples/checkout.yaml",
      "components/edge.yaml",
      "examples/untitled.yaml",
    ],
  );
});

const FLOW_DOC = (ref) =>
  `diagram: "1"\ntitle: Checkout\nnodes: [{ id: api }, { id: db }]\nflows:\n  - api -> db:\n      protocolRef: ${ref}`;

test("DG-114: protocolRef offers workspace diagrams and every catalog item, protocol-tagged first", async () => {
  ui.diagramStore.set({ path: "examples/checkout.yaml" });
  ui.workspaceStore.set({
    tree: {
      files: [
        { path: "examples/checkout.yaml", title: "Checkout" },
        { path: "components/edge.yaml", title: "Edge" },
      ],
    },
  });
  await ui.catalogService.ready();
  const text = FLOW_DOC("");
  const editor = fakeEditor(text);
  const items = await editor.complete(text.length);
  editor.release();
  const labels = items.map((item) => item.label);
  assert.ok(
    labels.includes("ws/components/edge"),
    labels.slice(0, 20).join(","),
  );
  assert.ok(
    !labels.includes("ws/examples/checkout"),
    "never the document itself",
  );
  const tags = new Map(
    ui.catalogService.all().map((e) => [`catalog/${e.name}`, e.tags]),
  );
  const offered = items.filter((item) => tags.has(item.label));
  const tagged = offered.filter((item) =>
    tags.get(item.label).includes("protocol"),
  );
  const untagged = offered.filter(
    (item) => !tags.get(item.label).includes("protocol"),
  );
  assert.ok(
    tagged.length > 0 && untagged.length > 0,
    "both groups are offered",
  );
  const sorted = (list) => list.map((item) => item.sortText).sort();
  assert.ok(
    sorted(tagged).at(-1) < sorted(untagged)[0],
    "protocol-tagged first",
  );
  const workspace = items.filter((item) => item.label.startsWith("ws/"));
  assert.ok(workspace.length > 0, "workspace diagrams are offered");
  const after = (a, b) =>
    a.every((x) => b.every((y) => x.sortText > y.sortText));
  assert.ok(
    after(workspace, tagged),
    "workspace after protocol-tagged catalog",
  );
  assert.ok(after(untagged, workspace), "workspace before untagged catalog");

  const offeredFor = async (prefix) => {
    const typed = FLOW_DOC(prefix);
    const prefixed = fakeEditor(typed);
    const found = await prefixed.complete(typed.length);
    prefixed.release();
    return found.map((item) => item.label);
  };
  const wsOnly = await offeredFor("ws/");
  assert.ok(
    wsOnly.length > 0 && wsOnly.every((l) => l.startsWith("ws/")),
    wsOnly.slice(0, 5).join(","),
  );
  const catalogOnly = await offeredFor("catalog/");
  assert.ok(
    catalogOnly.length > 0 && catalogOnly.every((l) => !l.startsWith("ws/")),
    catalogOnly.slice(0, 5).join(","),
  );

  const linked = FLOW_DOC("ws/components/edge");
  const hovering = fakeEditor(linked);
  const hover = await hovering.hover(linked.length - 2);
  hovering.release();
  assert.equal(hover.contents[0].value, "Edge\n\ncomponents/edge\\.yaml");
});
