/**
 * Folder listings are bounded (`src/managed/listing-limit.ts`, `FOLDER_LISTING_CONCURRENCY` in
 * the store): a page that wants many folders (Home's collections, the sidebar search, the
 * editor's component completions, a refresh after a move) asks for them a few at a time, the
 * folders the person opens go first, and a listing replaced while it waited never asks the
 * server. What each list shows is unchanged. Fake client with hand-released answers.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { documentBody, folder } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  FOLDER_LISTING_CONCURRENCY,
  configureManaged,
  createListingLimit,
  managedNavActions,
  managedNavStore,
  primeHostedComponents,
} = (
  await runnerImport(
    `${root}scripts/tests/helpers/managed-listing-limit-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const drain = async () => {
  for (let n = 0; n < 5; n += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** A client whose listing requests wait until the test answers them. */
function listingClient() {
  const pending = [];
  const asked = [];
  let inFlight = 0;
  let most = 0;
  const ask = (kind, options) => {
    asked.push({ kind, folderId: options.folderId, view: options.view });
    inFlight += 1;
    most = Math.max(most, inFlight);
    const answer = deferred();
    pending.push({ kind, options, answer });
    return answer.promise.finally(() => {
      inFlight -= 1;
    });
  };
  return {
    asked,
    inFlight: () => inFlight,
    most: () => most,
    folders: () => [...new Set(asked.map((call) => call.folderId))],
    /** Answers every waiting request: each folder lists one draft of its own. */
    async answerAll() {
      while (pending.length > 0) {
        for (const { kind, options, answer } of pending.splice(0))
          answer.resolve(
            kind === "documents" && options.view === "mine"
              ? {
                  items: [
                    documentBody({
                      id: `doc-${options.folderId}`,
                      folderId: options.folderId,
                      title: `In ${options.folderId}`,
                    }),
                  ],
                  nextCursor: null,
                }
              : { items: [], nextCursor: null },
          );
        await drain();
      }
    },
    listDocuments: (options) => ask("documents", options),
    listLibrary: (options) => ask("library", options),
  };
}

function setup({ folders = [] } = {}) {
  const client = listingClient();
  const rootFolder = folder({ id: "personal", name: "Personal" });
  configureManaged({
    client,
    source: {
      personal: async () => ({
        status: "ready",
        root: rootFolder,
        folders,
        cursor: null,
        createFolder: async () => rootFolder,
      }),
      sharedFolders: async () => ({ items: [], nextCursor: null }),
    },
  });
  return client;
}

const ids = (n, prefix = "f") =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}`);

test("the limit: at most N run, direct tasks before background ones, and a promoted one jumps ahead", async () => {
  const limit = createListingLimit(2);
  const started = [];
  const answers = new Map();
  const task = (key, background) =>
    limit.run(
      () => {
        started.push(key);
        const answer = deferred();
        answers.set(key, answer);
        return answer.promise;
      },
      { background, key },
    );
  const runs = [
    task("b1", true),
    task("b2", true),
    task("b3", true),
    task("b4", true),
    task("u1", false),
  ];
  // Handled from the start: one of them fails on purpose.
  const settled = Promise.allSettled(runs);
  assert.deepEqual(started, ["b1", "b2"]);
  assert.deepEqual(limit.waiting(), ["u1", "b3", "b4"]);
  limit.promote("b4");
  assert.deepEqual(limit.waiting(), ["u1", "b4", "b3"]);
  answers.get("b1").resolve(1);
  await drain();
  assert.deepEqual(started, ["b1", "b2", "u1"]);
  answers.get("b2").reject(new Error("down"));
  await drain();
  assert.deepEqual(
    started,
    ["b1", "b2", "u1", "b4"],
    "a failure frees its slot",
  );
  assert.equal(limit.running(), 2);
  answers.get("u1").resolve("u");
  answers.get("b4").resolve(4);
  await drain();
  answers.get("b3").resolve(3);
  const results = await settled;
  assert.deepEqual(
    results.map((r) => r.status),
    ["fulfilled", "rejected", "fulfilled", "fulfilled", "fulfilled"],
  );
  assert.equal(limit.running(), 0);
  // A task that throws before it returns a promise frees its slot too.
  await assert.rejects(
    limit.run(() => {
      throw new Error("sync");
    }),
  );
  assert.equal(limit.running(), 0);
});

test("a burst of folder loads runs at most four listings (three requests each) at once, and lists the same", async () => {
  const client = setup();
  assert.equal(FOLDER_LISTING_CONCURRENCY, 4);
  const folders = ids(12);
  for (const id of folders)
    void managedNavActions.loadDocuments(id, false, { background: true });
  await drain();
  assert.equal(client.inFlight(), 4 * 3);
  // Every folder already shows as loading, as before.
  assert.ok(
    folders.every(
      (id) => managedNavStore.get().documents[id].status === "loading",
    ),
  );
  await client.answerAll();
  assert.equal(client.most(), 12, "never more than four listings at once");
  assert.equal(client.asked.length, 12 * 3, "each folder asked once");
  for (const id of folders) {
    const docs = managedNavStore.get().documents[id];
    assert.equal(docs.status, "ready");
    assert.deepEqual(
      docs.items.map((d) => d.id),
      [`doc-${id}`],
    );
  }
});

test("a folder the person opens goes before waiting background loads", async () => {
  const client = setup();
  for (const id of ids(8, "bg"))
    void managedNavActions.loadDocuments(id, false, { background: true });
  await drain();
  // A new folder opened directly, and a waiting background one expanded.
  void managedNavActions.loadDocuments("opened");
  managedNavActions.toggle("bg7", true);
  await drain();
  assert.deepEqual(client.folders(), ["bg0", "bg1", "bg2", "bg3"]);
  await client.answerAll();
  const order = client.folders();
  assert.deepEqual(order.slice(4, 6), ["opened", "bg7"]);
  assert.equal(order.length, 9);
});

test("a background re-read replaced while it waited never asks the server", async () => {
  const client = setup();
  void managedNavActions.loadDocuments("kept");
  await client.answerAll();
  const before = client.asked.length;
  for (const id of ids(4, "busy"))
    void managedNavActions.loadDocuments(id, false, { background: true });
  await drain();
  // Waits behind the four running listings…
  void managedNavActions.revalidateDocuments("kept");
  await drain();
  // …and a direct load of the same folder replaces it.
  void managedNavActions.loadDocuments("kept");
  await client.answerAll();
  const kept = client.asked
    .slice(before)
    .filter((call) => call.folderId === "kept");
  assert.equal(kept.length, 3, "one listing for the folder, not two");
  assert.equal(managedNavStore.get().documents.kept.status, "ready");
});

test("completion priming loads its folders through the bound, once, shared by concurrent requests", async () => {
  const folders = ids(10, "p").map((id) =>
    folder({ id, parentId: "personal", name: id }),
  );
  const client = setup({ folders });
  const first = primeHostedComponents();
  const second = primeHostedComponents();
  assert.equal(first, second, "keystrokes while priming share one");
  await drain();
  assert.ok(client.inFlight() <= 4 * 3);
  await client.answerAll();
  await first;
  assert.equal(client.most() <= 12, true);
  const asked = client.asked.length;
  // 10 subfolders and the Personal root: one listing each.
  assert.equal(asked, 11 * 3);
  // A later completion finds everything loaded: no request.
  await primeHostedComponents();
  assert.equal(client.asked.length, asked);
});
