/**
 * DG-494: the administrator MCP tool admin_home_featured over a fake featured service, through
 * the real protocol (gate, argument validation, error mapping). Without publicationIds it reads
 * the featured publications; with them it replaces the list. Administrators only: anyone else
 * gets the refusal an unknown id gets, before any argument is examined. A publication that is
 * not the current one of a document in Public answers featured-not-public, not a conflict. The
 * real service (policy, audit, the two-item limit) runs in the managed-home-featured DB suite.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  createManagedTools,
  ENVELOPE_BYTES,
} from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { HOME_FEATURED_BODY_BYTES } from "../../server/managed/routes/home-featured.mjs";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = { id: ID(1), objectId: ID(101) };
const MEMBER = { id: ID(2), objectId: ID(102) };
const FIRST = ID(20),
  SECOND = ID(21),
  PRIVATE = ID(22);
const NAME = "admin_home_featured";

function world() {
  const calls = [];
  const homeFeatured = {
    async featured(input) {
      calls.push(["featured", input]);
      return { items: [] };
    },
    async setFeatured(input) {
      calls.push(["setFeatured", input]);
      if (input.input.publicationIds.includes(PRIVATE))
        throw new StoreError("featured-not-public");
      return { items: [] };
    },
  };
  const adapters = {
    admin: {
      gate: async ({ actor }) => {
        if (actor.id !== ADMIN.id) throw new StoreError("not-found");
      },
    },
    homeFeatured,
  };
  const tools = createManagedTools(adapters);
  const protocol = createMcpProtocol({ tools });
  const call = async (args, actor = ADMIN) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: NAME, arguments: args },
      },
      {
        actor,
        bodyBytes: 1024,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    return {
      isError: response.result?.isError === true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  return { calls, tools, call };
}

test("admin_home_featured is an idempotent admin-group write with the HTTP body limit", () => {
  const { tools } = world();
  const tool = tools.find((entry) => entry.name === NAME);
  assert.ok(tool, "the tool is listed");
  assert.equal(groupOf(NAME), "admin");
  assert.equal(tool.annotations.idempotentHint, true);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.maxBodyBytes, HOME_FEATURED_BODY_BYTES + ENVELOPE_BYTES);
  assert.equal(
    tool.inputSchema.properties.idempotencyKey,
    undefined,
    "no generic retry key",
  );
  assert.deepEqual(tool.inputSchema.required ?? [], [], "omit to read");
  const { validate } = compileInput(tool.inputSchema);
  assert.equal(validate({}), true);
  assert.equal(validate({ publicationIds: [] }), true, "clears the list");
  assert.equal(validate({ publicationIds: [FIRST, SECOND] }), true);
  assert.equal(validate({ publicationIds: [FIRST, SECOND, PRIVATE] }), false);
  assert.equal(validate({ publicationIds: [FIRST, FIRST] }), false);
  assert.equal(validate({ publicationIds: ["first"] }), false);
});

test("the tool is offered with the featured service and absent without it", () => {
  const admin = { gate: async () => {} };
  const homeFeatured = { featured() {}, setFeatured() {} };
  const named = (tools) => tools.some((entry) => entry.name === NAME);
  assert.equal(named(createManagedTools({ admin, homeFeatured })), true);
  assert.equal(named(createManagedTools({ admin })), false);
  assert.equal(named(createManagedTools({ homeFeatured })), false, "no admin");
});

test("a non-administrator gets not-found before the arguments are examined", async () => {
  const { calls, call } = world();
  for (const args of [
    {},
    { publicationIds: [FIRST] },
    { publicationIds: ["not-a-uuid", FIRST, SECOND] },
  ]) {
    const answer = await call(args, MEMBER);
    assert.equal(answer.isError, true);
    assert.equal(answer.value.code, "not-found", JSON.stringify(args));
  }
  assert.deepEqual(calls, [], "the service is never reached");
});

test("an administrator reads without publicationIds and sets with them", async () => {
  const { calls, call } = world();
  const read = await call({});
  assert.equal(read.isError, false);
  assert.deepEqual(read.value, { items: [] });
  assert.deepEqual(calls, [["featured", { actor: ADMIN, apiKey: true }]]);
  calls.length = 0;
  const set = await call({ publicationIds: [FIRST, SECOND] });
  assert.equal(set.isError, false);
  assert.equal(calls.length, 1);
  const [name, input] = calls[0];
  assert.equal(name, "setFeatured");
  assert.equal(input.actor, ADMIN);
  assert.deepEqual(input.input, { publicationIds: [FIRST, SECOND] });
  assert.equal(typeof input.requestId, "string");
  const invalid = await call({ publicationIds: [FIRST, SECOND, PRIVATE] });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.value.code, "invalid-request");
  assert.equal(calls.length, 1, "an invalid list never reaches the service");
});

test("a publication that is not public answers featured-not-public", async () => {
  const { call } = world();
  const answer = await call({ publicationIds: [PRIVATE] });
  assert.equal(answer.isError, true);
  assert.equal(answer.value.code, "featured-not-public");
});
