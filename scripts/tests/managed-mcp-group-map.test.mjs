// Every tool the hosted MCP contract names sits in one of the tool groups
// (DG-334 groups; DG-335 E3 added the `project` and `product` facades and
// the DB suite managed-mcp-tool-groups found them outside the name map).
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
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
  // DG-584: the opt-in table facade.
  assert.equal(groupOf("table"), "tables");
});

// DG-533: TOOL_GROUPS gained whiteboards while the api_keys.tool_groups check
// of migration 086 still admitted the nine older groups, so PostgreSQL
// refused a key holding it (found only by the DB suite). The newest migration
// that (re)defines the check must admit exactly the server's groups, each at
// most once and core exactly once, so the next group cannot drift again.
test("the newest api_keys tool groups check admits exactly TOOL_GROUPS", async () => {
  const directory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const files = (await readdir(directory))
    .filter((file) => /^\d{3}-[a-z0-9-]+\.sql$/.test(file))
    .sort();
  let newest;
  for (const file of files) {
    const sql = await readFile(new URL(file, directory), "utf8");
    if (/ADD CONSTRAINT api_keys_tool_groups_shape CHECK/.test(sql))
      newest = { file, sql };
  }
  assert.ok(newest, "a migration defines api_keys_tool_groups_shape");
  const { file, sql } = newest;
  const check = sql.slice(
    sql.indexOf("ADD CONSTRAINT api_keys_tool_groups_shape CHECK"),
  );
  const admitted = /tool_groups <@ ARRAY\[([^\]]*)\]::text\[\]/.exec(check);
  assert.ok(admitted, file);
  assert.deepEqual(
    admitted[1].split(",").map((v) => v.trim().replace(/^'|'$/g, "")),
    [...TOOL_GROUPS],
    file,
  );
  const bound = /cardinality\(tool_groups\) BETWEEN 1 AND (\d+)/.exec(check);
  assert.equal(Number(bound?.[1]), TOOL_GROUPS.length, file);
  const once = Object.fromEntries(
    [
      ...check.matchAll(
        /cardinality\(array_positions\(tool_groups, '([a-z]+)'\)\) (=|<=) 1/g,
      ),
    ].map((m) => [m[1], m[2]]),
  );
  assert.deepEqual(
    once,
    Object.fromEntries(
      TOOL_GROUPS.map((group) => [group, group === "core" ? "=" : "<="]),
    ),
    file,
  );
});
