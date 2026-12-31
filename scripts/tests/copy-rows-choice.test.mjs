/**
 * DG-584: copying a table asks "With rows" or "Empty" and sends the choice as `rows`; any other
 * kind never asks and never sends `rows`; cancelling the ask sends nothing. DG-591: a server that
 * refuses the rows keeps the ask open with the reason, and "Empty" goes on from there.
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

const REFUSED = {
  status: 403,
  code: "rows-copy-not-allowed",
  message: "The server's own words.",
};
/** `refuse` answers for a copy the server refuses, or null for one it makes. */
function scripted(refuse = () => null) {
  const calls = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/copies": ({ body }) => {
      const no = refuse(JSON.parse(body).rows);
      if (no)
        return respond(no.status, {
          code: no.code,
          error: no.message,
          requestId: uuid(7106),
        });
      return respond(201, {
        id: copyId,
        documentId: copyId,
        authorId: uuid(7103),
        lineage: {
          sourceDocumentId: uuid(7104),
          sourcePublicationId: PUBLICATION,
          sourceRevisionId: uuid(7105),
        },
      });
    },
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

const table = { publicationId: PUBLICATION, title: "Books", kind: "table" };
const sentRows = (calls) =>
  posted(calls).map((call) => JSON.parse(call.body).rows);
/** Waits until the ask takes an answer again. */
async function reopened() {
  for (let turn = 0; turn < 200; turn += 1) {
    const { pending } = ui.copyRowsStore.get();
    if (pending && !pending.sending) return pending;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("the ask did not open again");
}

test("refused rows keep the ask open with the reason, and Empty goes on", async () => {
  const calls = scripted((rows) => (rows === "with" ? REFUSED : null));
  const copying = ui.makeCopy(table);
  await new Promise((resolve) => setImmediate(resolve));
  const { serial } = ui.copyRowsStore.get().pending;
  ui.answerCopyRows("with");
  assert.equal(ui.copyRowsStore.get().pending.sending, true);
  // A second answer while the first is on its way sends nothing.
  ui.answerCopyRows("with");
  const again = await reopened();
  assert.equal(again.serial, serial);
  assert.match(again.refused, /Choose Empty/);
  ui.answerCopyRows("empty");
  assert.equal(await copying, true);
  assert.deepEqual(sentRows(calls), ["with", "empty"]);
  assert.equal(ui.copyRowsStore.get().pending, null);
});

test("cancelling after a refusal makes no copy", async () => {
  const calls = scripted(() => REFUSED);
  const copying = ui.makeCopy(table);
  await new Promise((resolve) => setImmediate(resolve));
  ui.answerCopyRows("with");
  await reopened();
  ui.answerCopyRows(null);
  assert.equal(await copying, false);
  assert.deepEqual(sentRows(calls), ["with"]);
});

test("any other refusal closes the ask", async () => {
  scripted(() => ({ status: 409, code: "conflict", message: "No." }));
  const copying = ui.makeCopy(table);
  await new Promise((resolve) => setImmediate(resolve));
  ui.answerCopyRows("with");
  assert.equal(await copying, false);
  assert.equal(ui.copyRowsStore.get().pending, null);
});
