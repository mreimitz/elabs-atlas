/**
 * The shared "Link copied" toast names the copied item's kind: a product's link says "this
 * product", a document's "this document", not "this diagram" for every kind.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const copied = [];
// The shell modules read these at import.
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    origin: "https://atlas.test",
    hash: "#home",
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
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { writeText: async (text) => copied.push(text) } },
});
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/copy-document-link-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

async function toastFor(kind) {
  const shown = [];
  const original = ui.toast.success;
  ui.toast.success = (message, options) => {
    shown.push([message, options?.description]);
  };
  try {
    await ui.copyDocumentLink({ id: "doc-1", title: "Item", kind });
  } finally {
    ui.toast.success = original;
  }
  return shown;
}

test("the Link copied toast names the item's kind", async () => {
  const cases = [
    ["diagram", "diagram"],
    ["doc", "document"],
    ["product", "product"],
    ["project", "project"],
    ["catalog-entry", "catalog entry"],
    ["story-template", "story template"],
  ];
  for (const [kind, noun] of cases)
    assert.deepEqual(await toastFor(kind), [
      ["Link copied", `Only people with access to this ${noun} can open it.`],
    ]);
  assert.equal(copied.at(-1), "https://atlas.test/#m/doc/doc-1");
});
