/**
 * DG-240: the diagram editor offers a node's deployment keys, `artifacts` and `replicas`, as key
 * completions on an architecture node, with their own descriptions, and stops offering a key the
 * node already writes. Driven through the real completion provider with a Monaco double.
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

const DOC = (keys = "") =>
  `diagram: "1"\ntitle: Deploy\nnodes:\n  - id: api\n    title: API\n${keys}    `;

const keysAt = async (text) => {
  ui.diagramStore.set({ path: "examples/deploy.yaml" });
  const editor = fakeEditor(text);
  const items = await editor.complete(text.length);
  editor.release();
  return new Map(items.map((item) => [item.label, item]));
};

test("a node key position offers artifacts and replicas with their descriptions", async () => {
  const keys = await keysAt(DOC());
  for (const key of ["artifacts", "replicas"]) assert.ok(keys.has(key), key);
  const describe = (item) => JSON.stringify([item.detail, item.documentation]);
  assert.match(describe(keys.get("artifacts")), /name, version/);
  assert.match(describe(keys.get("replicas")), /xN badge/);
});

test("a key the node already writes is not offered again", async () => {
  const keys = await keysAt(DOC("    replicas: 2\n"));
  assert.ok(keys.has("artifacts"));
  assert.ok(!keys.has("replicas"));
  const both = await keysAt(
    DOC('    replicas: 2\n    artifacts: [{ name: a, version: "1" }]\n'),
  );
  assert.ok(!both.has("artifacts"));
  assert.ok(!both.has("replicas"));
});
