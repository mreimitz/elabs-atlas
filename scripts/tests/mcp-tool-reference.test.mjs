import test from "node:test";
import assert from "node:assert/strict";
import {
  fullRegistry,
  staleReferenceFilesUnderNeutral,
} from "../generate-mcp-reference.mjs";
import {
  addToDescription,
  argumentsOf,
  descriptionProblems,
  ghostNames,
  purposeOf,
  replaceTable,
  TABLE_MARKERS,
  withReference,
} from "../../server/managed/mcp/tool-reference.mjs";

// DG-333 "One source": every hosted tool carries its purpose, when not to
// use it, an input example and its errors next to its code, and the docs
// table and the skill's tool reference are generated from that.

const tools = fullRegistry();
const names = tools.map((tool) => tool.name);
const byName = new Map(tools.map((tool) => [tool.name, tool]));

// The reference is an upstream artifact (DG-462): generated and compared under the neutral
// organization, so a fork's pack, which words some tool descriptions differently, still passes.
test("DG-333: the docs table and the skill's tool reference match the registry", () => {
  assert.deepEqual(
    staleReferenceFilesUnderNeutral(),
    [],
    "run pnpm mcp:reference and commit the result",
  );
});

test("DG-333: every hosted tool meets the description contract", () => {
  assert.equal(new Set(names).size, names.length);
  assert.ok(tools.length >= 150, `${tools.length} tools`);
  assert.deepEqual(
    tools.flatMap((tool) => descriptionProblems(tool, names)),
    [],
  );
});

test("DG-333: a plain tool's served description ends with its reference", () => {
  const tool = byName.get("diagram_read");
  const { whenNot, example, errors } = tool.reference;
  assert.ok(
    tool.description.endsWith(withReference("", { whenNot, example, errors })),
  );
  assert.match(tool.description, /^Read a diagram\. /);
  assert.equal(purposeOf(tool.description), "Read a diagram.");
  // A facade says when not to use it on its first line.
  const find = byName.get("find");
  assert.ok(
    find.description
      .split("\n")[0]
      .endsWith(`Not for: ${find.reference.whenNot}`),
  );
});

test("DG-333: a wrapper's sentence goes before the reference, never after it", () => {
  // public-edit.mjs adds the editLive sentence to the save tools.
  const tool = byName.get("diagram_write");
  assert.match(
    tool.description,
    /unless editLive: true \(see editLive\)\. Not for: /,
  );
  const plain = { description: "Text.", reference: {} };
  assert.equal(addToDescription(plain, " More."), "Text. More.");
});

// Fail without the fix: each part of the contract, broken on one real
// tool, is reported for that tool.
function broken(name, change) {
  const tool = byName.get(name);
  const copy = {
    ...tool,
    reference: { ...tool.reference },
  };
  change(copy);
  return descriptionProblems(copy, names);
}

test("DG-333: a tool that breaks the contract is named with what it lacks", () => {
  assert.deepEqual(descriptionProblems(byName.get("diagram_read"), names), []);
  assert.deepEqual(
    broken("diagram_read", (tool) => {
      tool.reference.whenNot = undefined;
    }),
    [
      "diagram_read: names no case when not to use it",
      "diagram_read: description lacks its example or errors",
    ],
  );
  assert.deepEqual(
    broken("diagram_read", (tool) => {
      tool.reference.example = { nope: 1 };
    }),
    [
      "diagram_read: example does not match the input schema",
      "diagram_read: description lacks its example or errors",
    ],
  );
  assert.deepEqual(
    broken("diagram_read", (tool) => {
      tool.reference.errors = ["no-such-code"];
    }),
    ["diagram_read: error list is empty or names an unknown code"],
  );
  assert.deepEqual(
    broken("diagram_read", (tool) => {
      tool.description = `Reads.`;
    }),
    [
      "diagram_read: does not start with a purpose sentence",
      "diagram_read: description lacks its when-not sentence",
      "diagram_read: description lacks its example or errors",
    ],
  );
  assert.deepEqual(
    broken("diagram_read", (tool) => {
      tool.description = tool.description.replace(
        "Read a diagram.",
        "Read a diagram; then call diagram_open.",
      );
    }),
    ["diagram_read: names diagram_open, which is not a tool"],
  );
  assert.deepEqual(
    broken("diagram_read", (tool) => {
      tool.reference.result = "";
      tool.reference.operation = undefined;
    }),
    [
      "diagram_read: documents no result",
      "diagram_read: documents no operation",
    ],
  );
  assert.deepEqual(
    broken("file_import", (tool) => {
      tool.reference.arguments = "**`folderId`** and `data`";
    }).sort(),
    [
      "file_import: its arguments text omits fileName",
      "file_import: its arguments text omits idempotencyKey",
      "file_import: its arguments text omits url",
    ],
  );
  // A facade needs its when-not too.
  assert.deepEqual(
    broken("find", (tool) => {
      tool.reference.whenNot = "x";
    }),
    ["find: names no case when not to use it"],
  );
});

test("DG-333: tools_enable without groups names every hosted tool, by group", async () => {
  // guide start no longer repeats the names (DG-343's guide-section budget);
  // its groups text points here instead.
  const start = await byName
    .get("guide")
    .run({ state: {}, args: { verb: "start" } });
  assert.equal("toolsByGroup" in start, false);
  assert.match(start.groups, /tools_enable without groups names every tool/);
  const registry = fullRegistry({
    toolGroups: { read: async () => ["core"], write: async () => ["core"] },
  });
  const answer = await registry
    .find((tool) => tool.name === "tools_enable")
    .run({ state: {}, actor: { id: "person" }, args: {} });
  const listed = answer.groups.flatMap((entry) => entry.tools);
  assert.deepEqual([...listed].sort(), [...names].sort());
  for (const { group, tools: groupNames } of answer.groups)
    for (const name of groupNames)
      assert.equal(byName.get(name).group, group, name);
});

test("DG-333: ghost names are tool-shaped words that name no tool", () => {
  assert.deepEqual(
    ghostNames(
      "Call diagram_read, then diagram_open; MCP_BODY_BYTES, file.name_x and docs/managed_mcp.md are no tools.",
      names,
    ),
    ["diagram_open"],
  );
});

test("DG-333: the generated table lists arguments from the schema, required ones bold", () => {
  assert.equal(argumentsOf(byName.get("session_get")), "none");
  assert.equal(argumentsOf(byName.get("file_import_status")), "**`jobId`**");
  // A tool whose arguments combine says how, naming each one.
  assert.match(argumentsOf(byName.get("file_import")), /`data` or `url`/);
  assert.throws(
    () => replaceTable("no markers", "| x |"),
    /no generated tool table markers/,
  );
  assert.equal(
    replaceTable(
      `a\n${TABLE_MARKERS.begin}\nold\n${TABLE_MARKERS.end}\nb`,
      "new",
    ),
    `a\n${TABLE_MARKERS.begin}\n\nnew\n\n${TABLE_MARKERS.end}\nb`,
  );
});
