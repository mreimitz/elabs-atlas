// DG-310: a tab shown again starts from memory — its document, its selection and its camera.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.window = {
  location: { hash: "#home" },
  addEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const { createDocumentMemory, withOwnSaves } = await load(
  "src/managed/remembered-documents.ts",
);
const { managedPath } = await load("src/state/managed-path.ts");
const { createTabCameras } = await load("src/interaction/tab-camera.ts");

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const opened = (id, extra = {}) => ({
  document: { id, title: id },
  etag: `"${id}"`,
  head: { id: `head-${id}`, yaml: "" },
  components: new Map(),
  catalog: null,
  ...extra,
});

function memory(paths, limit) {
  const open = { paths: paths.map(managedPath) };
  return {
    open,
    kept: createDocumentMemory({ openPaths: () => open.paths, limit }),
  };
}

test("an open tab's document comes back as its page last showed it", () => {
  const { kept } = memory([A, B]);
  const a = opened(A);
  kept.remember("alice", a);
  assert.equal(kept.recall("alice", A), a);
  assert.equal(kept.recall("alice", B), null);
  const newer = opened(A, { etag: '"newer"' });
  kept.remember("alice", newer);
  assert.equal(kept.recall("alice", A), newer);
});

test("another person, a closed tab, a trashed document and the limit find nothing", () => {
  const { open, kept } = memory([A, B, C], 2);
  kept.remember("alice", opened(A));
  assert.equal(kept.recall("bob", A), null);
  assert.equal(kept.recall(null, A), null);
  kept.remember("bob", opened(B));
  assert.equal(kept.recall("bob", A), null, "a new subject starts empty");
  kept.remember("bob", opened(A));
  kept.remember("bob", opened(C));
  assert.equal(kept.recall("bob", B), null, "the oldest goes past the limit");
  open.paths = [managedPath(C)];
  assert.equal(kept.recall("bob", A), null, "a closed tab's document goes");
  kept.forget(C);
  assert.equal(kept.recall("bob", C), null);
});

test("a publication is only handed over to the very next page of the same document", () => {
  const { kept } = memory([A, B]);
  const publication = opened(A, { published: { id: "pub" } });
  kept.remember("alice", publication);
  assert.equal(kept.recall("alice", A), publication, "entering Present");
  assert.equal(kept.recall("alice", A), publication, "StrictMode reads twice");
  assert.equal(kept.recall("alice", B), null);
  assert.equal(kept.recall("alice", A), null, "another tab came between");
});

test("the selected element is kept with its document", () => {
  const { open, kept } = memory([A, B]);
  kept.rememberSelection(A, "orders");
  assert.equal(kept.recallSelection(A), null, "nothing kept, nothing selected");
  kept.remember("alice", opened(A));
  kept.rememberSelection(A, "orders");
  assert.equal(kept.recallSelection(A), "orders");
  kept.rememberSelection(A, null);
  assert.equal(kept.recallSelection(A), null);
  kept.rememberSelection(A, "orders");
  open.paths = [];
  kept.recall("alice", A);
  kept.remember("alice", opened(A));
  assert.equal(kept.recallSelection(A), null, "a closed tab's selection goes");
});

test("a tab selected again takes back the camera the person left it with", () => {
  const cameras = createTabCameras(2);
  const moved = { x: 10, y: 20, zoom: 1.5 };
  const place = { path: "a.yaml" };
  cameras.leave("technical", place, moved);
  assert.equal(
    cameras.arrive("technical", place),
    null,
    "a reload of the same canvas fits as before",
  );
  cameras.arm("a.yaml");
  assert.deepEqual(cameras.arrive("technical", place), moved);
  assert.equal(cameras.arrive("technical", place), null, "armed once");
  cameras.arm("a.yaml");
  assert.equal(cameras.arrive("visual", place), null, "per lens");
  assert.equal(
    cameras.arrive("technical", { path: "a.yaml", into: ["store"] }),
    null,
    "per drill-down",
  );
  cameras.leave("technical", place, null);
  cameras.arm("a.yaml");
  assert.equal(
    cameras.arrive("technical", place),
    null,
    "a camera at its own fit fits again",
  );
});

test("selecting another tab disarms the previous one, and the oldest camera goes past the limit", () => {
  const cameras = createTabCameras(2);
  const at = (x) => ({ x, y: 0, zoom: 1 });
  cameras.leave("technical", { path: "a.yaml" }, at(1));
  cameras.leave("technical", { path: "b.yaml" }, at(2));
  cameras.arm("a.yaml");
  cameras.arm("b.yaml");
  assert.equal(cameras.arrive("technical", { path: "a.yaml" }), null);
  assert.deepEqual(cameras.arrive("technical", { path: "b.yaml" }), at(2));
  cameras.leave("technical", { path: "c.yaml" }, at(3));
  cameras.arm("a.yaml");
  assert.equal(cameras.arrive("technical", { path: "a.yaml" }), null);
});

// DG-361: Done after editing a story re-read the page from memory, which still held the head it
// opened with; the reader then refused the newer head as "This story changed since you opened it".
test("a remembered document carries the editor's own saves, never onto a publication", () => {
  const kept = opened(A);
  const saved = {
    document: { id: A, title: "Renamed" },
    etag: '"saved"',
    head: { id: "head-saved", yaml: "title: Renamed" },
  };
  const shown = withOwnSaves(kept, { documentId: A, loaded: saved });
  assert.equal(shown.head.id, "head-saved");
  assert.equal(shown.etag, '"saved"');
  assert.equal(shown.document.title, "Renamed");
  assert.equal(shown.components, kept.components);
  // Another document's editor, no editor, and a publication keep what was remembered.
  assert.equal(withOwnSaves(kept, { documentId: B, loaded: saved }), kept);
  assert.equal(withOwnSaves(kept, { documentId: A, loaded: null }), kept);
  const publication = opened(A, { published: { id: "pub" } });
  assert.equal(
    withOwnSaves(publication, { documentId: A, loaded: saved }),
    publication,
  );
});
