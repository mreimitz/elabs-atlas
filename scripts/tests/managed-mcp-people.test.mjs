// DG-335: the people facade (server/managed/mcp/people-tools.mjs): its
// convention, the routes' argument bounds, dispatch to the comment service's
// mention list and the sharing picker's search with the route's cursor
// purpose, filters and limits, error mapping, wiring and contract entry.
// The directory parity with the HTTP routes is the DB test
// scripts/integration/managed-mcp-media.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  facadeProblems,
  TOOL_ERROR_CODES,
} from "../../server/managed/mcp/facades.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { PRINCIPAL_SEARCH } from "../../server/managed/principal-search.mjs";
import { commentError } from "../../server/managed/routes/comments.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { PRINCIPAL_SEARCH_PURPOSE } from "../../server/managed/routes/folders.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

// The facade module loads inside each test body, so on a tree without it each
// test fails by itself instead of the whole file failing to load.
const facadeModule = () => import("../../server/managed/mcp/people-tools.mjs");

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const DOC = "11111111-1111-4111-8111-111111111111";
const FOLDER = "22222222-2222-4222-8222-222222222222";
const PERSON = "44444444-4444-4444-8444-444444444444";
const ACTOR = Object.freeze({
  id: PERSON,
  credential: "api-key",
  sessionId: "key-1",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 60_000,
});

function recorder({ search, begin } = {}) {
  const calls = [];
  const comments = {
    people: async (input) => {
      calls.push(["people", input]);
      return { people: [], groups: ["administrators"] };
    },
  };
  const writes = {
    searchPrincipals: async (input) => {
      calls.push(["searchPrincipals", input]);
      if (search) return search(input);
      return {
        items: [
          { type: "user", tenantId: "t", objectId: "o", displayName: "Ana" },
        ],
        nextPosition: null,
        exhausted: true,
        policyVersion: "7",
      };
    },
  };
  const reads = {
    tenantId: "tenant",
    pagination: {
      begin(input) {
        calls.push(["begin", input]);
        if (begin) return begin(input);
        return { position: null, limit: Number(input.limit ?? 99) };
      },
      page({ filters, context, result }) {
        calls.push(["page", { filters, policyVersion: context.policyVersion }]);
        return { items: result.items, nextCursor: null };
      },
    },
  };
  return { comments, writes, reads, calls };
}
const run = (tool, args) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state: {} });
const facadeOf = async (adapters) =>
  (await facadeModule()).peopleFacade({ ...adapters, maxBodyBytes: 1 });

test("people follows the facade convention in group documents, read only", async () => {
  const people = await facadeOf({});
  assert.deepEqual(facadeProblems(people), []);
  assert.equal(people.group, "documents");
  assert.equal(groupOf("people"), "documents");
  assert.deepEqual(Object.keys(people.facade.verbs), ["mentions", "search"]);
  for (const spec of Object.values(people.facade.verbs))
    for (const code of spec.errors)
      assert.ok(TOOL_ERROR_CODES.includes(code), code);
  assert.equal(people.annotations.readOnlyHint, true);
  assert.equal(people.writeFor({ verb: "search" }), false);
  assert.equal(people.costFor({ verb: "mentions" }), 1);
  assert.equal(people.costFor({ verb: "search" }), 2);
});

test("the arguments keep the routes' bounds and never allow a listing", async () => {
  const { validate } = compileInput((await facadeOf({})).inputSchema);
  assert.equal(validate({ verb: "mentions", documentId: DOC }), true);
  assert.equal(validate({ verb: "mentions" }), false, "a document is needed");
  assert.equal(
    validate({ verb: "search", folderId: FOLDER, query: "an" }),
    true,
  );
  assert.equal(
    validate({ verb: "search", folderId: FOLDER }),
    false,
    "search needs a query",
  );
  assert.equal(
    validate({ verb: "search", query: "ana" }),
    false,
    "search needs a folder",
  );
  assert.equal(
    validate({
      verb: "search",
      folderId: FOLDER,
      query: "ana",
      limit: PRINCIPAL_SEARCH.maxLimit + 1,
    }),
    false,
  );
  assert.equal(
    validate({
      verb: "search",
      folderId: FOLDER,
      query: "x".repeat(PRINCIPAL_SEARCH.rawQuery + 1),
    }),
    false,
  );
  assert.equal(
    validate({ verb: "search", folderId: FOLDER, query: "ana", type: "app" }),
    false,
  );
});

test("search refuses a short query before any directory call, as the route", async () => {
  const adapters = recorder();
  const tool = await facadeOf(adapters);
  for (const query of ["a", "  b  ", "", "a\u0007b"])
    await assert.rejects(
      run(tool, { verb: "search", folderId: FOLDER, query }),
      (error) => error.code === "invalid-input",
      JSON.stringify(query),
    );
  assert.deepEqual(adapters.calls, []);
  const mapped = tool.mapErrorFor({ verb: "search" })(
    new StoreError("invalid-input"),
  );
  assert.deepEqual(
    [mapped.status, mapped.code],
    [writeError(new StoreError("invalid-input")).status, "invalid-request"],
  );
});

test("search pages with the route's purpose, filters and default limit", async () => {
  const adapters = recorder();
  const tool = await facadeOf(adapters);
  const answer = await run(tool, {
    verb: "search",
    folderId: FOLDER,
    documentId: DOC,
    query: "  Ana ",
    type: "user",
  });
  assert.equal(answer.verb, "search");
  assert.equal(answer.items[0].displayName, "Ana");
  const [begin, search, page] = adapters.calls;
  assert.equal(begin[0], "begin");
  assert.equal(begin[1].purpose, PRINCIPAL_SEARCH_PURPOSE);
  assert.deepEqual(begin[1].filters, {
    folderId: FOLDER,
    documentId: DOC,
    query: "Ana",
    type: "user",
  });
  assert.equal(begin[1].limit, String(PRINCIPAL_SEARCH.defaultLimit));
  assert.equal(begin[1].context.tenantId, "tenant");
  assert.deepEqual(search, [
    "searchPrincipals",
    {
      actor: ACTOR,
      folderId: FOLDER,
      documentId: DOC,
      query: "Ana",
      type: "user",
      position: null,
      limit: PRINCIPAL_SEARCH.defaultLimit,
    },
  ]);
  assert.equal(page[1].policyVersion, "7");
  // A continuation without limit keeps the cursor's own limit.
  adapters.calls.length = 0;
  await run(tool, {
    verb: "search",
    folderId: FOLDER,
    query: "Ana",
    cursor: "c".repeat(20),
  });
  assert.equal(adapters.calls[0][1].limit, undefined);
  assert.deepEqual(adapters.calls[0][1].filters, {
    folderId: FOLDER,
    query: "Ana",
    type: null,
  });
  assert.equal(adapters.calls[1][1].type, undefined);
});

test("a stale page under a cursor is invalid-cursor; without one it stays a conflict", async () => {
  const stale = () => {
    throw new StoreError("stale-base");
  };
  const tool = await facadeOf(recorder({ search: stale }));
  await assert.rejects(
    run(tool, {
      verb: "search",
      folderId: FOLDER,
      query: "Ana",
      cursor: "c".repeat(20),
    }),
    { name: "CursorError", code: "invalid-cursor" },
  );
  await assert.rejects(
    run(tool, { verb: "search", folderId: FOLDER, query: "Ana" }),
    { name: "StoreError", code: "stale-base" },
  );
});

test("mentions calls the comment service's people with the route's arguments", async () => {
  const adapters = recorder();
  const tool = await facadeOf(adapters);
  assert.deepEqual(await run(tool, { verb: "mentions", documentId: DOC }), {
    verb: "mentions",
    people: [],
    groups: ["administrators"],
  });
  await run(tool, { verb: "mentions", documentId: DOC, q: "an" });
  assert.deepEqual(adapters.calls, [
    ["people", { actor: ACTOR, documentId: DOC }],
    ["people", { actor: ACTOR, documentId: DOC, q: "an" }],
  ]);
  assert.equal(tool.mapErrorFor({ verb: "mentions" }), commentError);
  assert.equal(tool.mapErrorFor({ verb: "search" }), writeError);
  for (const verb of ["mentions", "search"]) {
    const missing = tool.mapErrorFor({ verb })(new StoreError("not-found"));
    assert.deepEqual([missing.status, missing.code], [404, "not-found"], verb);
  }
  const limited = writeError(new StoreError("capacity-exceeded"));
  assert.ok([429, 503].includes(limited.status));
});

test("composition offers the facade only with all three adapters", async () => {
  const { peopleTools } = await facadeModule();
  const envelope = (bytes) => bytes;
  const { comments, writes, reads } = recorder();
  assert.deepEqual(peopleTools({ envelope, writes, reads }), []);
  assert.deepEqual(peopleTools({ envelope, comments, reads }), []);
  assert.deepEqual(
    peopleTools({ envelope, comments, writes, reads }).map((t) => t.name),
    ["people"],
  );
  const stub = new Proxy(
    {},
    { get: (target, key) => (key === "then" ? undefined : () => ({})) },
  );
  assert.equal(
    createManagedTools({ reads: stub, writes: stub }).some(
      (tool) => tool.name === "people",
    ),
    false,
  );
  assert.equal(
    createManagedTools({ reads: stub, writes: stub, comments: stub }).some(
      (tool) => tool.name === "people",
    ),
    true,
  );
});

test("the contract lists the facade with its operations, actions and version", () => {
  const mcp = contract["x-managed-mcp"];
  const byId = new Map();
  for (const methods of Object.values(contract.paths))
    for (const operation of Object.values(methods))
      if (operation?.operationId) byId.set(operation.operationId, operation);
  const entry = mcp.tools.find((tool) => tool.name === "people");
  assert.equal(entry.group, "documents");
  assert.deepEqual(entry.operations, ["listCommentPeople", "searchPrincipals"]);
  assert.deepEqual(entry.actions, [
    "mcp.connect",
    ...new Set(
      entry.operations.map((id) => byId.get(id)["x-authorization-action"]),
    ),
  ]);
  assert.ok(mcp.facades.offered.includes("people"));
  assert.ok(!mcp.exclusions.planned.some((e) => e.family === "people"));
  assert.equal(mcp.serverInfo.version, "4.40.0"); // DG-335 media to 3.20.0, DG-335 design to 3.21.0, DG-227 story facade to 4.0.0, DG-335 comment, proposal, access, activity and trash to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0, DG-463 to DG-466 to 4.12.0, DG-467 to 4.13.0, DG-469 (document_write repin) to 4.14.0, DG-471 (illustration line profile) to 4.15.0, DG-477 (folder listings by title) to 4.16.0, DG-472 (figure models in the illustration build tools) to 4.17.0, DG-487 (activity verb recent) to 4.18.0, DG-488 (inbox needs and since) to 4.19.0, DG-481 (find search ranked) to 4.20.0, DG-504 (service retry keys) to 4.21.0, DG-508 (listing sharing summary) to 4.22.0, DG-506 (inherited access and General access) to 4.24.0, DG-499 (admin_audit_list) to 4.25.0, DG-502 (Home row details) to 4.26.0, DG-493 (inbox pins and set-pins) to 4.27.0, DG-515 (find reference target) to 4.28.0, DG-514 (find's timeline counted before the range, per kind) to 4.29.0, DG-494 (admin_home_featured) to 4.30.0, DG-486 (find comments) to 4.31.0
});
