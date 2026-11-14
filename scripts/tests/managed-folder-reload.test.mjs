/**
 * DG-311: after a product or project file is saved, its folder's row shows the new name and icon.
 * `managedNavActions.reloadFolder` re-reads the one folder (`GET /api/v1/folders/{id}`, with its
 * profile) and puts it in place wherever the navigation holds it; a folder it does not hold is
 * not added, and a failed read changes nothing. The folder's loaded documents are re-read too, so
 * the renamed file's own row in the open folder shows its new title. Fake client.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { documentBody, folder, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { configureManaged, managedNavActions, managedNavStore } = (
  await runnerImport(
    `${root}scripts/tests/helpers/managed-listing-limit-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const profile = (documentId, logo) => ({
  kind: "product",
  documentId,
  name: "Payments",
  logo,
});

/** Holds `held` in the index and the Shared list; `getFolder` answers `answer` (or throws). */
function setup(held, answer) {
  const asked = [];
  configureManaged({
    client: {
      getFolder: async (id) => {
        asked.push(id);
        if (answer instanceof Error) throw answer;
        return { value: answer, etag: '"1"' };
      },
    },
  });
  managedNavStore.set((state) => ({
    index: { status: "ready", error: null, folders: held },
    shared: { ...state.shared, folders: held.slice(0, 1) },
  }));
  return asked;
}

test("reloadFolder puts the re-read folder in place in every list that holds it", async () => {
  const documentId = uuid();
  const product = folder({
    name: "Payments",
    profile: profile(documentId, null),
  });
  const other = folder({ name: "Other" });
  const logo = { documentId: uuid() };
  const fresh = { ...product, profile: profile(documentId, logo) };
  const asked = setup([product, other], fresh);

  await managedNavActions.reloadFolder(product.id);

  assert.deepEqual(asked, [product.id]);
  const state = managedNavStore.get();
  assert.deepEqual(state.index.folders, [fresh, other]);
  assert.deepEqual(state.shared.folders, [fresh]);
});

test("reloadFolder adds no folder the navigation does not hold, and a failed read changes nothing", async () => {
  const held = folder({ name: "Held" });
  const stranger = folder({ name: "Not held" });
  setup([held], stranger);
  await managedNavActions.reloadFolder(stranger.id);
  assert.deepEqual(managedNavStore.get().index.folders, [held]);

  setup([held], new Error("offline"));
  await managedNavActions.reloadFolder(held.id);
  assert.deepEqual(managedNavStore.get().index.folders, [held]);
  assert.deepEqual(managedNavStore.get().shared.folders, [held]);
});

test("reloadFolder re-reads the open folder's documents, so the renamed file's row shows its new title", async () => {
  const documentId = uuid();
  const product = folder({
    name: "Payments",
    profile: profile(documentId, null),
  });
  const file = (title) =>
    documentBody({
      id: documentId,
      folderId: product.id,
      kind: "product",
      title,
    });
  configureManaged({
    client: {
      getFolder: async () => ({ value: product, etag: '"1"' }),
      listDocuments: async ({ view }) => ({
        items: view === "shared-drafts" ? [file("Payments hub")] : [],
        nextCursor: null,
      }),
      listLibrary: async () => ({ items: [], nextCursor: null }),
    },
  });
  managedNavStore.set((state) => ({
    index: { status: "ready", error: null, folders: [product] },
    documents: {
      ...state.documents,
      [product.id]: {
        status: "ready",
        error: null,
        items: [file("Payments")],
        cursors: { mine: null, "shared-drafts": null, library: null },
      },
    },
  }));
  const titles = () =>
    managedNavStore.get().documents[product.id].items.map((d) => d.title);

  await managedNavActions.reloadFolder(product.id);
  for (let i = 0; i < 20 && titles()[0] !== "Payments hub"; i += 1)
    await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(titles(), ["Payments hub"]);
});
