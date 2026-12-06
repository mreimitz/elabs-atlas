// DG-335: the history facade (server/managed/mcp/history-tools.mjs): its
// convention, schemas, dispatch to the history timeline adapter, error
// mapping, wiring and contract entry, and the guide's history topic.
// The permission and refusal parity with the HTTP routes is the DB test
// scripts/integration/managed-mcp-history.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  facadeProblems,
  TOOL_ERROR_CODES,
} from "../../server/managed/mcp/facades.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { GUIDE_TOPICS } from "../../server/managed/mcp/guide.mjs";
import { SUMMARY_EDIT_BODY_BYTES } from "../../server/managed/routes/history.mjs";
import { domainError } from "../../server/managed/routes/domain.mjs";
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const DOC = "11111111-1111-4111-8111-111111111111";
const FROM = "22222222-2222-4222-8222-222222222222";
const TO = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const ACTOR = Object.freeze({
  id: PERSON,
  credential: "api-key",
  sessionId: "key-1",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 60_000,
});
const METHODS = ["listHistory", "editSummary", "compareHistory"];

/** A timeline adapter that records its calls, with a recording pagination. */
function recorder(answers = {}) {
  const calls = [];
  const adapter = {
    tenantId: "tenant",
    pagination: {
      begin(input) {
        calls.push(["begin", input]);
        return { position: null, limit: input.limit ?? 50 };
      },
      page({ filters, result }) {
        calls.push(["page", filters]);
        return { items: result.items, nextCursor: null };
      },
    },
    ...Object.fromEntries(
      METHODS.map((name) => [
        name,
        async (input) => {
          calls.push([name, input]);
          return name in answers ? answers[name] : { name };
        },
      ]),
    ),
  };
  return { adapter, calls };
}
const STUB = new Proxy(
  {},
  { get: (target, key) => (key === "then" ? undefined : () => ({})) },
);
/**
 * The history facade as composition builds it: through createManagedTools
 * with the timeline adapter (the module and its exports are DG-335's, so a
 * tree without them fails here on an assertion, not on a load error).
 */
function facadeWith(historyTimeline = recorder().adapter) {
  const history = createManagedTools({
    reads: STUB,
    writes: STUB,
    historyTimeline,
  }).find((tool) => tool.name === "history");
  assert.ok(history, "createManagedTools offers the history facade");
  return history;
}
const run = (tool, args) =>
  tool.run({ actor: ACTOR, args, requestId: "req-1", state: {} });

test("history follows the facade convention in group documents", () => {
  const history = facadeWith();
  assert.deepEqual(facadeProblems(history), []);
  assert.equal(history.name, "history");
  assert.equal(history.group, "documents");
  assert.equal(groupOf("history"), "documents");
  assert.deepEqual(Object.keys(history.facade.verbs), [
    "list",
    "compare",
    "edit-summary",
  ]);
  for (const spec of Object.values(history.facade.verbs))
    for (const code of spec.errors)
      assert.ok(TOOL_ERROR_CODES.includes(code), code);
  // Two reads and one write: not read-only, nothing destructive.
  assert.equal(history.annotations.readOnlyHint, false);
  assert.equal(history.annotations.destructiveHint, false);
  assert.equal(history.writeFor({ verb: "list", documentId: DOC }), false);
  assert.equal(history.writeFor({ verb: "compare", documentId: DOC }), false);
  assert.equal(
    history.writeFor({ verb: "edit-summary", documentId: DOC }),
    true,
  );
  assert.equal(history.costFor({ verb: "list", documentId: DOC }), 2);
  assert.equal(history.costFor({ verb: "compare", documentId: DOC }), 3);
  assert.equal(history.costFor({ verb: "edit-summary", documentId: DOC }), 2);
  assert.equal(history.cost, 3);
  assert.match(history.description, /- edit-summary \(write\): .*forbidden/);
  assert.match(history.description, /- list \(read-only\): .*invalid-cursor/);
});

test("each verb's arguments are its own and validated before any call", () => {
  const validate = compileInput(facadeWith().inputSchema).validate;
  assert.equal(validate({ verb: "list", documentId: DOC }), true);
  assert.equal(
    validate({
      verb: "list",
      documentId: DOC,
      filter: "mine",
      q: "checkout",
      limit: 10,
    }),
    true,
  );
  assert.equal(validate({ verb: "list" }), false);
  assert.equal(validate({ verb: "list", documentId: "nope" }), false);
  assert.equal(
    validate({ verb: "list", documentId: DOC, filter: "everything" }),
    false,
  );
  assert.equal(
    validate({ verb: "list", documentId: DOC, q: "x".repeat(201) }),
    false,
  );
  assert.equal(validate({ verb: "list", documentId: DOC, limit: 101 }), false);
  // compare needs both revisions; list does not take them.
  assert.equal(
    validate({
      verb: "compare",
      documentId: DOC,
      fromRevisionId: FROM,
      toRevisionId: TO,
    }),
    true,
  );
  assert.equal(
    validate({ verb: "compare", documentId: DOC, fromRevisionId: FROM }),
    false,
  );
  assert.equal(
    validate({ verb: "list", documentId: DOC, fromRevisionId: FROM }),
    false,
  );
  // edit-summary needs revisionId and summary; the summary is the
  // contract's SummaryEditRequest field (at most 4,000 characters, no NUL).
  assert.equal(
    validate({
      verb: "edit-summary",
      documentId: DOC,
      revisionId: TO,
      summary: "",
    }),
    true,
  );
  assert.equal(
    validate({ verb: "edit-summary", documentId: DOC, revisionId: TO }),
    false,
  );
  assert.equal(
    validate({
      verb: "edit-summary",
      documentId: DOC,
      revisionId: TO,
      summary: "x".repeat(4001),
    }),
    false,
  );
  assert.equal(
    validate({
      verb: "edit-summary",
      documentId: DOC,
      revisionId: TO,
      summary: "a\u0000b",
    }),
    false,
  );
  assert.equal(
    validate({
      verb: "compare",
      documentId: DOC,
      fromRevisionId: FROM,
      toRevisionId: TO,
      summary: "x",
    }),
    false,
  );
});

test("list pages through the route's cursor purpose and filters", async () => {
  const { adapter, calls } = recorder({
    listHistory: {
      items: [{ id: TO }],
      exhausted: true,
      nextPosition: null,
      policyVersion: "d1:x",
    },
  });
  const history = facadeWith(adapter);
  const value = await run(history, {
    verb: "list",
    documentId: DOC,
    filter: "published",
    q: "checkout",
    limit: 5,
  });
  assert.deepEqual(value, {
    verb: "list",
    items: [{ id: TO }],
    nextCursor: null,
  });
  const [begin, list, page] = calls;
  assert.equal(begin[0], "begin");
  assert.equal(begin[1].purpose, "history.list");
  assert.deepEqual(begin[1].filters, {
    documentId: DOC,
    filter: "published",
    q: "checkout",
  });
  assert.equal(begin[1].limit, 5);
  assert.deepEqual(list, [
    "listHistory",
    {
      actor: ACTOR,
      documentId: DOC,
      position: null,
      limit: 5,
      filter: "published",
      q: "checkout",
    },
  ]);
  assert.equal(page[0], "page");
  // Defaults as the route's: filter all, an empty q bound as "" and sent as null.
  calls.length = 0;
  await run(history, { verb: "list", documentId: DOC });
  assert.deepEqual(calls[0][1].filters, {
    documentId: DOC,
    filter: "all",
    q: "",
  });
  assert.equal(calls[1][1].filter, "all");
  assert.equal(calls[1][1].q, null);
  // A control character in q is the route's invalid-request, refused before
  // the cursor is opened (with a cursor too) and before any read.
  calls.length = 0;
  await assert.rejects(
    run(history, {
      verb: "list",
      documentId: DOC,
      q: "a\u0001b",
      cursor: "not-a-cursor",
    }),
    (error) =>
      error.status === 400 &&
      error.code === "invalid-request" &&
      error.message === "Invalid request.",
  );
  assert.deepEqual(calls, []);
  // The route counts q's length in UTF-16 units: 150 emoji are 300 units, over
  // its 200, though under the schema's 200 code points. Same refusal.
  await assert.rejects(
    run(history, {
      verb: "list",
      documentId: DOC,
      q: "\u{1F600}".repeat(150),
      cursor: "not-a-cursor",
    }),
    (error) =>
      error.status === 400 &&
      error.code === "invalid-request" &&
      error.message === "Invalid request.",
  );
  assert.deepEqual(calls, []);
});

test("compare and edit-summary call the timeline adapter as the key's person", async () => {
  const { adapter, calls } = recorder({
    compareHistory: { fromRevisionId: FROM, toRevisionId: TO, summary: {} },
    editSummary: {
      id: TO,
      documentId: DOC,
      summary: "New",
      summaryEdited: true,
    },
  });
  const history = facadeWith(adapter);
  assert.deepEqual(
    await run(history, {
      verb: "compare",
      documentId: DOC,
      fromRevisionId: FROM,
      toRevisionId: TO,
    }),
    { verb: "compare", fromRevisionId: FROM, toRevisionId: TO, summary: {} },
  );
  assert.deepEqual(
    await run(history, {
      verb: "edit-summary",
      documentId: DOC,
      revisionId: TO,
      summary: "New",
    }),
    {
      verb: "edit-summary",
      id: TO,
      documentId: DOC,
      summary: "New",
      summaryEdited: true,
    },
  );
  assert.deepEqual(calls, [
    [
      "compareHistory",
      { actor: ACTOR, documentId: DOC, fromRevisionId: FROM, toRevisionId: TO },
    ],
    [
      "editSummary",
      {
        actor: ACTOR,
        documentId: DOC,
        revisionId: TO,
        input: { summary: "New" },
        requestId: "req-1",
      },
    ],
  ]);
});

test("failures map through the routes' own mappers", async () => {
  const history = facadeWith();
  const { summaryEditError } =
    await import("../../server/managed/routes/history.mjs");
  assert.equal(typeof summaryEditError, "function");
  assert.equal(history.mapErrorFor({ verb: "list" }), domainError);
  assert.equal(history.mapErrorFor({ verb: "compare" }), domainError);
  assert.equal(history.mapErrorFor({ verb: "edit-summary" }), summaryEditError);
  // A contributor's refused summary edit is the route's 403 and sentence,
  // not domainError's 503 for an unrecognized store code.
  const forbidden = history.mapErrorFor({ verb: "edit-summary" })(
    new StoreError("forbidden"),
  );
  assert.deepEqual(
    [forbidden.status, forbidden.code, forbidden.message],
    [403, "forbidden", "You may not change this summary."],
  );
  // An unreadable document is not-found on every verb, never forbidden.
  for (const verb of ["list", "compare", "edit-summary"]) {
    const missing = history.mapErrorFor({ verb })(new StoreError("not-found"));
    assert.deepEqual([missing.status, missing.code], [404, "not-found"]);
  }
});

test("composition offers the facade only with its adapter; mcpAdapter fails closed", async () => {
  assert.equal(
    createManagedTools({ reads: STUB, writes: STUB }).some(
      (tool) => tool.name === "history",
    ),
    false,
  );
  assert.equal(
    createManagedTools({
      reads: STUB,
      writes: STUB,
      historyTimeline: recorder().adapter,
    }).some((tool) => tool.name === "history"),
    true,
  );
  const { historyTools } =
    await import("../../server/managed/mcp/history-tools.mjs");
  const envelope = (bytes) => bytes + 16 * 1024;
  assert.deepEqual(historyTools({ envelope }), []);
  assert.deepEqual(
    historyTools({ envelope, historyTimeline: recorder().adapter }).map(
      (tool) => [tool.name, tool.maxBodyBytes],
    ),
    [["history", SUMMARY_EDIT_BODY_BYTES + 16 * 1024]],
  );
  const base = mcpBase();
  assert.doesNotThrow(() => mcpAdapter(base));
  assert.doesNotThrow(() =>
    mcpAdapter({ ...base, historyTimeline: recorder().adapter }),
  );
  for (const name of [...METHODS, "pagination", "tenantId"]) {
    const partial = recorder().adapter;
    delete partial[name];
    assert.throws(
      () => mcpAdapter({ ...base, historyTimeline: partial }),
      /Invalid managed MCP/,
      name,
    );
  }
});

test("the contract lists the facade with its operations, actions and version", () => {
  const mcp = contract["x-managed-mcp"];
  const byId = new Map();
  for (const methods of Object.values(contract.paths))
    for (const operation of Object.values(methods))
      if (operation?.operationId) byId.set(operation.operationId, operation);
  const entry = mcp.tools.find((tool) => tool.name === "history");
  assert.equal(entry.group, "documents");
  assert.deepEqual(entry.operations, [
    "listHistory",
    "compareHistory",
    "editRevisionSummary",
  ]);
  assert.deepEqual(entry.actions, [
    "mcp.connect",
    ...new Set(
      entry.operations.map((id) => byId.get(id)["x-authorization-action"]),
    ),
  ]);
  assert.deepEqual(entry.actions, [
    "mcp.connect",
    "history.read",
    "history.restore",
  ]);
  assert.ok(mcp.facades.offered.includes("history"));
  for (const family of ["history", "compare"])
    assert.ok(!mcp.exclusions.planned.some((e) => e.family === family));
  // History export stays an owner exclusion (2026-11-12, contract 3.1.0).
  const exports = mcp.exclusions.excluded.find((e) => e.family === "exports");
  assert.ok(exports.operations.includes("createExportRecord"));
  assert.equal(mcp.serverInfo.version, "4.38.0"); // DG-335 history to 3.19.0, DG-335 media to 3.20.0, DG-335 design to 3.21.0, DG-227 story facade to 4.0.0, DG-335 comment, proposal, access, activity and trash to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0, DG-463 to DG-466 to 4.12.0, DG-467 to 4.13.0, DG-469 (document_write repin) to 4.14.0, DG-471 (illustration line profile) to 4.15.0, DG-477 (folder listings by title) to 4.16.0, DG-472 (figure models in the illustration build tools) to 4.17.0, DG-487 (activity verb recent) to 4.18.0, DG-488 (inbox needs and since) to 4.19.0, DG-481 (find search ranked) to 4.20.0, DG-504 (service retry keys) to 4.21.0, DG-508 (listing sharing summary) to 4.22.0, DG-506 (inherited access and General access) to 4.24.0, DG-499 (admin_audit_list) to 4.25.0, DG-502 (Home row details) to 4.26.0, DG-493 (inbox pins and set-pins) to 4.27.0, DG-515 (find reference target) to 4.28.0, DG-514 (find's timeline counted before the range, per kind) to 4.29.0, DG-494 (admin_home_featured) to 4.30.0, DG-486 (find comments) to 4.31.0
  assert.equal(contract.info.version, contract.info.version.trim());
});

test("the guide's history topic names the facade and offered tools only", async () => {
  assert.ok(GUIDE_TOPICS.includes("history"));
  const stub = new Proxy(
    {},
    { get: (target, key) => (key === "then" ? undefined : () => ({})) },
  );
  const tools = createManagedTools({
    reads: stub,
    writes: stub,
    history: stub,
    historyTimeline: recorder().adapter,
  });
  const names = new Set(tools.map((tool) => tool.name));
  const guide = tools.find((tool) => tool.name === "guide");
  assert.ok(guide.inputSchema.properties.verb.enum.includes("history"));
  for (const kind of ["architecture", "doc"]) {
    const value = await guide.run({
      state: {},
      args: { verb: "history", kind },
    });
    assert.equal(value.verb, "history");
    assert.ok(value.rules.length >= 5, kind);
    const text = value.rules.join("\n");
    for (const verb of ["list", "compare", "edit-summary"])
      assert.ok(text.includes(`verb ${verb}`), `${kind}: ${verb}`);
    for (const name of ["history", "diagram_read", "history_restore"])
      assert.ok(names.has(name), name);
  }
});

/** A minimal valid mcpAdapter configuration. */
function mcpBase() {
  const any = new Proxy(
    {},
    {
      get: (target, key) =>
        key === "then" ? undefined : key in target ? target[key] : () => {},
    },
  );
  const pagedAny = new Proxy(
    { pagination: { begin() {}, page() {} }, tenantId: "tenant" },
    {
      get: (target, key) =>
        key === "then" ? undefined : key in target ? target[key] : () => {},
    },
  );
  return {
    authenticateBearer: async () => ({}),
    reads: pagedAny,
    writes: any,
    history: pagedAny,
    deletions: pagedAny,
    personal: pagedAny,
    proposals: pagedAny,
    moves: any,
  };
}
