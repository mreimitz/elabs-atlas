// Every tool the hosted MCP contract names sits in one of the tool groups
// (DG-334 groups; DG-335 E3 added the `project` and `product` facades and
// the DB suite managed-mcp-tool-groups found them outside the name map).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { groupOf, TOOL_GROUPS } from "../../server/managed/mcp/groups.mjs";

const contract = JSON.parse(
  await readFile(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);

test("every contract tool has a group in the name map", () => {
  const tools = contract["x-managed-mcp"].tools.map(
    (tool) => tool.name ?? tool,
  );
  assert.ok(tools.length > 100, "the contract lists the hosted tools");
  const ungrouped = tools.filter(
    (name) => !TOOL_GROUPS.includes(groupOf(name)),
  );
  assert.deepEqual(ungrouped, []);
});

test("the E3 facades sit in their own groups", () => {
  assert.equal(groupOf("project"), "projects");
  assert.equal(groupOf("product"), "products");
});
