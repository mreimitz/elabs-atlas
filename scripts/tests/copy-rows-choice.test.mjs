/**
 * DG-584: copying a table asks "With rows" or "Empty" and sends the choice as `rows`; any other
 * kind never asks and never sends `rows`; cancelling the ask sends nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  respond,
  scriptedFetch,
  uuid,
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
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/copy-rows-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const PUBLICATION = uuid(7101);
const copyId = uuid(7102);

function scripted() {
  const calls = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/copies": () =>
      respond(201, {
        id: copyId,
        documentId: copyId,
        authorId: uuid(7103),
        lineage: {
          sourceDocumentId: uuid(7104),
          sourcePublicationId: PUBLICATION,
          sourceRevisionId: uuid(7105),
        },
      }),
  });
  ui.configureManaged({ client: ui.createManagedClient(calls.fetcher) });
  return calls;
}

const posted = (calls) =>
  calls.calls.filter((call) => call.key === "POST /api/v1/copies");

async function answered(copying, choice) {
  // The copy waits on the ask: answer it once it is open.
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(ui.copyRowsStore.get().pending, "the copy asks first");
  ui.answerCopyRows(choice);
  return copying;
}

for (const choice of ["with", "empty"]) {
  test(`a table copy sends rows "${choice}" as chosen`, async () => {
    const calls = scripted();
    const table = { publicationId: PUBLICATION, title: "Books", kind: "table" };
    assert.equal(await answered(ui.makeCopy(table), choice), true);
    assert.deepEqual(JSON.parse(posted(calls)[0].body), {
      sourcePublicationId: PUBLICATION,
      rows: choice,
    });
  });
}

test("cancelling the ask sends nothing", async () => {
  const calls = scripted();
  const table = { publicationId: PUBLICATION, title: "Books", kind: "table" };
  assert.equal(await answered(ui.makeCopy(table), null), false);
  assert.equal(posted(calls).length, 0);
  assert.equal(ui.copyRowsStore.get().pending, null);
});

test("a copy of any other kind never asks and never sends rows", async () => {
  for (const kind of ["diagram", "story", "markdown", undefined]) {
    const calls = scripted();
    const source = { publicationId: PUBLICATION, title: "Doc", kind };
    assert.equal(await ui.makeCopy(source), true, String(kind));
    assert.equal(ui.copyRowsStore.get().pending, null);
    assert.deepEqual(JSON.parse(posted(calls)[0].body), {
      sourcePublicationId: PUBLICATION,
    });
  }
});
