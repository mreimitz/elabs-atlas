/**
 * Opening a document page starts each read as soon as it can (`src/managed/document-open.ts`):
 * once the document read names the head, the revision and (for a diagram) the snapshot start
 * together; for a Markdown document the head's references start with the revision read and the
 * page's references loader takes that answer instead of asking again. Fake client with
 * hand-released answers; no browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { documentBody, revision } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  openManagedDocument,
  loadReferences,
  prefetchDocumentReferences,
  REFERENCES_PREFETCH_LIMIT,
  ManagedApiError,
} = (
  await runnerImport(
    `${root}scripts/tests/helpers/managed-document-open-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const drain = () => new Promise((resolve) => setImmediate(resolve));
const markdown = (document) => document.kind !== "diagram";

/** Every call waits until the test answers it; an abort rejects it as `fetch` would. */
function fakeClient() {
  const started = [];
  const waiting = new Map();
  const call =
    (name) =>
    (...args) => {
      const signal = args.at(-1);
      started.push(name);
      return new Promise((resolve, reject) => {
        waiting.set(name, { resolve, reject, signal, args });
        signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    };
  return {
    started,
    waiting,
    answer(name, value) {
      waiting.get(name).resolve(value);
    },
    fail(name, error) {
      waiting.get(name).reject(error);
    },
    getDocument: call("document"),
    getPublishedDocument: call("published"),
    getRevision: call("revision"),
    getRevisionSnapshot: call("snapshot"),
    documentReferences: call("references"),
    publicationReferences: call("publicationReferences"),
  };
}

function opened(kind) {
  const head = revision();
  const document = documentBody({ kind, headRevisionId: head.id });
  head.documentId = document.id;
  return { head, document };
}

test("a diagram reads its revision and its snapshot together once the head is known", async () => {
  const client = fakeClient();
  const { head, document } = opened("diagram");
  const controller = new AbortController();
  const open = openManagedDocument(client, document.id, controller.signal, {
    markdown,
  });
  await drain();
  assert.deepEqual(client.started, ["document"]);
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  // Both are in flight before either answers: one round trip instead of two.
  assert.deepEqual(client.started, ["document", "revision", "snapshot"]);
  assert.deepEqual(client.waiting.get("revision").args.slice(0, 2), [
    document.id,
    head.id,
  ]);
  assert.deepEqual(client.waiting.get("snapshot").args.slice(0, 2), [
    document.id,
    head.id,
  ]);
  client.answer("snapshot", {
    components: [],
    catalog: [
      {
        reference: "catalog/generic/https",
        requestedReferences: [],
        catalogEntry: {
          name: "generic/https",
          vendor: "generic",
          label: "Pinned HTTPS",
          icon: "lucide/lock",
        },
      },
    ],
  });
  client.answer("revision", head);
  const loaded = await open;
  assert.equal(loaded.head, head);
  assert.equal(loaded.etag, '"one"');
  assert.equal(loaded.snapshotRevisionId, head.id);
  assert.equal(loaded.catalog.get("generic/https").label, "Pinned HTTPS");
  assert.ok(!client.started.includes("references"), "a diagram asks none");
});

test("a snapshot that cannot be read still opens the diagram, links unresolved", async () => {
  const client = fakeClient();
  const { head, document } = opened("diagram");
  const open = openManagedDocument(
    client,
    document.id,
    new AbortController().signal,
    { markdown },
  );
  await drain();
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  client.fail("snapshot", new ManagedApiError(500, "internal", "Down"));
  client.answer("revision", head);
  const loaded = await open;
  assert.equal(loaded.head, head);
  assert.equal(loaded.components.size, 0);
});

test("a failed revision read fails the open as before", async () => {
  const client = fakeClient();
  const { document } = opened("diagram");
  const open = openManagedDocument(
    client,
    document.id,
    new AbortController().signal,
    { markdown },
  );
  await drain();
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  client.fail("revision", new ManagedApiError(404, "not-found", "Gone"));
  await assert.rejects(open, (error) => error.status === 404);
});

test("a Markdown document starts its references with the revision, and the page takes that answer", async () => {
  const client = fakeClient();
  const { head, document } = opened("doc");
  const controller = new AbortController();
  const open = openManagedDocument(client, document.id, controller.signal, {
    markdown,
  });
  await drain();
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  assert.deepEqual(client.started, ["document", "references", "revision"]);
  assert.deepEqual(client.waiting.get("references").args.slice(0, 3), [
    document.id,
    head.id,
    "live",
  ]);
  client.answer("revision", head);
  const loaded = await open;
  assert.equal(loaded.head, head);
  // The page renders and its loader asks for the same head: no second request.
  let got = "unset";
  loadReferences(
    { client, documentId: document.id, revisionId: head.id },
    "live",
    (value) => (got = value),
  );
  assert.equal(client.started.filter((n) => n === "references").length, 1);
  const references = { embeds: [], changedSinceApproval: 0 };
  client.answer("references", references);
  await drain();
  assert.equal(got, references);
  // Taken once: a later reload of the same head asks the server again.
  loadReferences(
    { client, documentId: document.id, revisionId: head.id },
    "live",
    () => {},
  );
  assert.equal(client.started.filter((n) => n === "references").length, 2);
});

test("a prefetched references failure reaches the page as null, never thrown", async () => {
  const client = fakeClient();
  const { head, document } = opened("doc");
  const open = openManagedDocument(
    client,
    document.id,
    new AbortController().signal,
    { markdown },
  );
  await drain();
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  client.fail("references", new ManagedApiError(500, "internal", "Down"));
  client.answer("revision", head);
  await open;
  await drain();
  let got = "unset";
  loadReferences(
    { client, documentId: document.id, revisionId: head.id },
    "live",
    (value) => (got = value),
  );
  await drain();
  assert.equal(got, null);
  assert.equal(client.started.filter((n) => n === "references").length, 1);
});

test("leaving before the page took them aborts the references, and the next page asks again", async () => {
  const client = fakeClient();
  const { head, document } = opened("doc");
  const controller = new AbortController();
  const open = openManagedDocument(client, document.id, controller.signal, {
    markdown,
  });
  await drain();
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  const prefetchSignal = client.waiting.get("references").signal;
  controller.abort();
  assert.equal(prefetchSignal.aborted, true);
  await assert.rejects(open);
  loadReferences(
    { client, documentId: document.id, revisionId: head.id },
    "live",
    () => {},
  );
  assert.equal(client.started.filter((n) => n === "references").length, 2);
});

test("the page's abort reaches a references request it took", async () => {
  const client = fakeClient();
  const { head, document } = opened("doc");
  const controller = new AbortController();
  const open = openManagedDocument(client, document.id, controller.signal, {
    markdown,
  });
  await drain();
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  const prefetchSignal = client.waiting.get("references").signal;
  client.answer("revision", head);
  await open;
  let got = "unset";
  const stop = loadReferences(
    { client, documentId: document.id, revisionId: head.id },
    "live",
    (value) => (got = value),
  );
  // The open's own abort (navigation) no longer owns it once the page took it.
  controller.abort();
  assert.equal(prefetchSignal.aborted, false);
  stop();
  assert.equal(prefetchSignal.aborted, true);
  await drain();
  assert.equal(got, "unset", "an aborted read reports nothing");
});

test("an Image asset and a reader of the publication prefetch nothing", async () => {
  const image = fakeClient();
  const asset = opened("image");
  const open = openManagedDocument(
    image,
    asset.document.id,
    new AbortController().signal,
    { markdown },
  );
  await drain();
  image.answer("document", { value: asset.document, etag: '"one"' });
  await drain();
  assert.deepEqual(image.started, ["document", "revision"]);
  image.answer("revision", asset.head);
  await open;

  const reader = fakeClient();
  const refused = openManagedDocument(
    reader,
    asset.document.id,
    new AbortController().signal,
    { markdown },
  );
  await drain();
  reader.fail("document", new ManagedApiError(404, "not-found", "Gone"));
  await drain();
  assert.deepEqual(reader.started, ["document", "published"]);
  reader.fail("published", new ManagedApiError(404, "not-found", "Gone"));
  await assert.rejects(refused);
});

test("prefetched answers are bounded and only handed to the same client", async () => {
  const client = fakeClient();
  const signals = [];
  for (let n = 0; n <= REFERENCES_PREFETCH_LIMIT; n += 1) {
    prefetchDocumentReferences(client, "doc", `rev-${n}`);
    signals.push(client.waiting.get("references").signal);
  }
  assert.equal(signals[0].aborted, true, "the oldest is dropped");
  assert.ok(signals.slice(1).every((signal) => !signal.aborted));
  const other = fakeClient();
  loadReferences(
    { client: other, documentId: "doc", revisionId: "rev-1" },
    "live",
    () => {},
  );
  assert.deepEqual(other.started, ["references"], "another client asks itself");
  const drops = [];
  for (let n = 1; n <= REFERENCES_PREFETCH_LIMIT; n += 1)
    drops.push(
      loadReferences(
        { client, documentId: "doc", revisionId: `rev-${n}` },
        "live",
        () => {},
      ),
    );
  assert.equal(
    client.started.length,
    REFERENCES_PREFETCH_LIMIT + 1,
    "every waiting answer was taken",
  );
  for (const stop of drops) stop();
});

test("a board retired by a merge answers its target: the revision and snapshot are read under the target's id (DG-543)", async () => {
  const client = fakeClient();
  const { head, document } = opened("whiteboard");
  const retired = crypto.randomUUID();
  // A whiteboard is drawn, not a Markdown page: it reads its snapshot too.
  const open = openManagedDocument(
    client,
    retired,
    new AbortController().signal,
    {
      markdown: () => false,
    },
  );
  await drain();
  client.answer("document", { value: document, etag: '"one"' });
  await drain();
  assert.deepEqual(client.waiting.get("revision").args.slice(0, 2), [
    document.id,
    head.id,
  ]);
  assert.deepEqual(client.waiting.get("snapshot").args.slice(0, 2), [
    document.id,
    head.id,
  ]);
  client.answer("snapshot", { components: [], catalog: [] });
  client.answer("revision", head);
  const loaded = await open;
  // The page compares this id with the one it asked for, and moves its address.
  assert.equal(loaded.document.id, document.id);
  assert.notEqual(loaded.document.id, retired);
});
