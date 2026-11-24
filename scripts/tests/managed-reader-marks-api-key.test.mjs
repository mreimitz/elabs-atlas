// DG-335 E2a review carry-over: the visit's API-key admission, which only the
// MCP reader mark adapter opens; the HTTP /api/v1/documents/{id}/visit adapter
// never passes it. Kept apart from the facade tests so it imports only the
// services and the reader mark routes.
import assert from "node:assert/strict";
import test from "node:test";
import {
  mcpReaderMarksAdapter,
  readerMarksAdapter,
} from "../../server/managed/routes/reader-marks.mjs";
import { createReaderMarks } from "../../server/managed/reader-marks-services.mjs";

const PERSON = "33333333-3333-4333-8333-333333333333";
const ACTOR = Object.freeze({ id: PERSON, credential: "api-key" });
const DOCUMENT = "55555555-5555-4555-8555-555555555555";
const PUBLICATION = "66666666-6666-4666-8666-666666666666";
const INPUT = Object.freeze({ publicationId: PUBLICATION });

test("only the MCP reader mark adapter opens the API-key admission", async () => {
  const calls = [];
  const marks = {
    visit: async (input) => {
      calls.push(input);
      return { ok: true };
    },
  };
  const http = readerMarksAdapter({ marks });
  const mcp = mcpReaderMarksAdapter({ marks });
  await http.visit({ actor: ACTOR, documentId: DOCUMENT, input: INPUT });
  // Even a caller that hands the HTTP adapter an apiKey never gets it through.
  await http.visit({
    actor: ACTOR,
    documentId: DOCUMENT,
    input: INPUT,
    apiKey: true,
  });
  await mcp.visit({ actor: ACTOR, documentId: DOCUMENT, input: INPUT });
  await mcp.visit({
    actor: ACTOR,
    documentId: DOCUMENT,
    input: INPUT,
    apiKey: false,
  });
  assert.deepEqual(calls, [
    { actor: ACTOR, documentId: DOCUMENT, input: INPUT },
    { actor: ACTOR, documentId: DOCUMENT, input: INPUT },
    { actor: ACTOR, documentId: DOCUMENT, input: INPUT, apiKey: true },
    { actor: ACTOR, documentId: DOCUMENT, input: INPUT, apiKey: true },
  ]);
  assert.deepEqual(Object.keys(http), ["visit"]);
  assert.deepEqual(Object.keys(mcp), ["visit"]);
  assert.throws(() => mcpReaderMarksAdapter({}), /MCP reader marks require/);
});

test("the visit service admits an API key only with the explicit option", async () => {
  const reached = [];
  // The services past the actor check: the first one a visit reaches is the
  // live resolution, which records the call and refuses, so an admitted call
  // is told apart from one refused at the door.
  const sentinel = Object.assign(new Error("reached"), { name: "Sentinel" });
  const refuse = async (input) => {
    reached.push(input.actor);
    throw sentinel;
  };
  const context = {
    store: {
      transaction: async () => assert.fail("no transaction before admission"),
      read: async () => assert.fail("no read before admission"),
    },
    authenticate: async () => ({ now: 0 }),
  };
  const marks = createReaderMarks({
    context,
    sources: {},
    resolution: {
      publicationReferences: refuse,
      revisionReferences: refuse,
    },
    views: { record: async () => assert.fail("no view before admission") },
  });
  const notFound = { name: "StoreError", code: "not-found" };
  const invalid = { name: "StoreError", code: "invalid-input" };
  const visit = (actor, extra = {}) =>
    marks.visit({ actor, documentId: DOCUMENT, input: INPUT, ...extra });
  // A key without the option: refused like the browser-only route refuses it.
  await assert.rejects(async () => visit(ACTOR), notFound);
  await assert.rejects(async () => visit(ACTOR, { apiKey: false }), notFound);
  // Any other credential with the option: the same not-found.
  for (const actor of [
    { ...ACTOR, credential: "other" },
    { id: PERSON, credential: null },
  ])
    await assert.rejects(async () => visit(actor, { apiKey: true }), notFound);
  // The option is a boolean, never a truthy stand-in.
  for (const apiKey of ["yes", 1, null])
    await assert.rejects(async () => visit(ACTOR, { apiKey }), invalid);
  // A key names no browser view source, not even the default one.
  for (const source of ["viewer", "presentation", undefined])
    await assert.rejects(
      async () =>
        marks.visit({
          actor: ACTOR,
          documentId: DOCUMENT,
          input: { ...INPUT, source },
          apiKey: true,
        }),
      invalid,
    );
  assert.deepEqual(reached, []);
  // Admitted: the key's own person, and a session without the option.
  const session = Object.freeze({ id: PERSON });
  await assert.rejects(async () => visit(ACTOR, { apiKey: true }), sentinel);
  await assert.rejects(async () => visit(session), sentinel);
  assert.deepEqual(reached, [ACTOR, session]);
});
