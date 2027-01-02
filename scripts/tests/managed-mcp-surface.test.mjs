// DG-334: the shape of the hosted MCP surface. The facade convention and its
// check (a conforming fixture passes, each kind of breach is caught, and the
// protocol refuses to start with a breaching facade or an ungrouped tool), a
// facade served through the protocol, the local schema definitions and the
// instructions budget. The tool groups and the cold start are tested over
// HTTP in managed-mcp.test.mjs; the contract side in managed-contract.test.mjs.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  MAX_VERB_COST,
  TOOL_ERROR_CODES,
  facade,
  facadeProblems,
} from "../../server/managed/mcp/facades.mjs";
import { MCP_BUDGETS } from "../../server/managed/mcp/budgets.mjs";
import {
  MAX_TOOL_COST,
  createMcpProtocol,
  instructionsFor,
} from "../../server/managed/mcp/protocol.mjs";
import {
  compileInput,
  withDefinitions,
} from "../../server/managed/mcp/schemas.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { groupOf, listedDefinition } from "../../server/managed/mcp/groups.mjs";
import { TransportError } from "../../server/managed/routes/transport.mjs";
import { fullRegistry } from "../generate-mcp-reference.mjs";

const CONTRACT = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);

const ID = { type: "string", format: "uuid", description: "A document ID." };

// A mapper answers what a route's own mapper would: a TransportError.
const mapped = (status, code) => () => new TransportError(status, code, code);
const conflict = mapped(409, "conflict");
const notFound = mapped(404, "not-found");

/** The verbs of a conforming fixture facade; each test breaks one part. */
function verbs() {
  return {
    look: {
      summary: "Reads one sample by its ID.",
      hint: "read",
      properties: { id: ID },
      required: ["id"],
      example: { id: "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f" },
      errors: ["not-found", "invalid-request"],
      output: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
      mapError: notFound,
      run: ({ args }) => ({ id: args.id }),
    },
    save: {
      summary: "Saves a sample's text.",
      hint: "write",
      properties: { text: { type: "string", maxLength: 100 } },
      required: ["text"],
      example: { text: "hello" },
      errors: ["conflict", "invalid-request"],
      output: {
        type: "object",
        properties: { saved: { type: "boolean" } },
        required: ["saved"],
      },
      run: () => ({ saved: true }),
    },
    purge: {
      summary: "Removes every sample for good.",
      hint: "destructive",
      cost: 3,
      example: {},
      errors: ["forbidden"],
      output: {
        type: "object",
        properties: { removed: { type: "integer" } },
        required: ["removed"],
      },
      run: () => ({ removed: 2 }),
    },
  };
}

const sample = (change = (v) => v, extra = {}) =>
  facade({
    name: "sample",
    title: "Sample",
    summary: "A sample facade for the convention tests.",
    group: "core",
    verbs: change(verbs()),
    mapError: conflict,
    maxBodyBytes: 4096,
    ...extra,
  });

test("DG-334: a conforming facade has no problems and its schemas hold per verb", () => {
  const tool = sample();
  assert.deepEqual(facadeProblems(tool), []);
  assert.equal(MAX_VERB_COST, MAX_TOOL_COST);
  const { validate } = compileInput(tool.inputSchema);
  assert.ok(
    validate({ verb: "look", id: "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f" }),
  );
  assert.ok(validate({ verb: "purge" }));
  // The verb's own required argument is required; another verb's is refused.
  assert.ok(!validate({ verb: "look" }));
  assert.ok(
    !validate({
      verb: "save",
      text: "x",
      id: "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f",
    }),
  );
  assert.ok(!validate({ verb: "purge", text: "x" }));
  assert.ok(!validate({ verb: "unknown" }));
  assert.ok(!validate({ text: "x" }));
  // One description line per verb: hint, summary, example and errors.
  assert.match(
    tool.description,
    /^- purge \(destructive\): Removes every sample for good\. Example: \{"verb":"purge"\}\. Errors: forbidden\.$/m,
  );
  assert.match(tool.description, /^- look \(read-only\): /m);
  assert.match(tool.description, /^- save \(write\): /m);
  // Annotations hold for every verb.
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.destructiveHint, true);
  // The output schema is one branch per verb.
  const output = compileInput(tool.outputSchema).validate;
  assert.ok(output({ verb: "look", id: "x" }));
  assert.ok(output({ verb: "purge", removed: 1 }));
  assert.ok(!output({ verb: "look", removed: 1 }));
  assert.ok(!output({ verb: "other" }));
  // Read verbs are reads; the weight and the mapper follow the verb.
  assert.equal(tool.writeFor({ verb: "look" }), false);
  assert.equal(tool.writeFor({ verb: "save" }), true);
  assert.equal(tool.costFor({ verb: "purge" }), 3);
  assert.equal(tool.costFor({ verb: "look" }), 1);
  assert.equal(tool.mapErrorFor({ verb: "look" }), notFound);
  assert.equal(tool.mapErrorFor({ verb: "save" }), conflict);
  // An all-read facade is read-only and idempotent.
  const reader = sample((v) => ({ look: v.look }));
  assert.deepEqual(facadeProblems(reader), []);
  assert.equal(reader.annotations.readOnlyHint, true);
  assert.equal(reader.annotations.destructiveHint, false);
  assert.equal(reader.write, false);
});

test("DG-334: facadeProblems catches every breach of the convention", () => {
  const breaches = {
    "no example": (tool) => {
      delete tool.facade.verbs.look.example;
    },
    "an example that fails the schema": (tool) => {
      tool.facade.verbs.save.example = { text: 42 };
    },
    "an unknown error code": (tool) => {
      tool.facade.verbs.save.errors = ["exploded"];
    },
    "no error list": (tool) => {
      tool.facade.verbs.save.errors = [];
    },
    "no facade output schema": (tool) => {
      delete tool.outputSchema;
    },
    "no verb output schema": (tool) => {
      delete tool.facade.verbs.purge.output;
    },
    "no hint": (tool) => {
      tool.facade.verbs.look.hint = "maybe";
    },
    "no summary": (tool) => {
      tool.facade.verbs.look.summary = "";
    },
    "a description without the verb line": (tool) => {
      tool.description = tool.description.replace(/^- save .*$/m, "");
    },
    "readOnlyHint on a facade that writes": (tool) => {
      tool.annotations.readOnlyHint = true;
    },
    "no destructiveHint on a destructive verb": (tool) => {
      tool.annotations.destructiveHint = false;
    },
    "a verb argument that is optional": (tool) => {
      tool.inputSchema.required = [];
    },
    "a verb enum that misses a verb": (tool) => {
      tool.inputSchema.properties.verb.enum = ["look", "save"];
    },
    "a name of two words": (tool) => {
      tool.name = "sample_tool";
    },
    "no group": (tool) => {
      tool.group = "elsewhere";
    },
    // DG-465: a verb asks for the longer call budget with longCall true only.
    "a longCall that is not true": (tool) => {
      tool.facade.verbs.look.longCall = "yes";
    },
    "a weight over the limit": (tool) => {
      tool.facade.verbs.purge.cost = MAX_VERB_COST + 1;
    },
    "an output schema that takes any verb": (tool) => {
      tool.outputSchema = { type: "object" };
    },
  };
  for (const [breach, change] of Object.entries(breaches)) {
    const tool = structuredClone({
      ...sample(),
      run: undefined,
      writeFor: undefined,
      costFor: undefined,
      longCallFor: undefined,
      mapError: undefined,
      mapErrorFor: undefined,
    });
    change(tool);
    assert.ok(facadeProblems(tool).length > 0, breach);
  }
  // A tool without verbs is no facade to check.
  assert.deepEqual(facadeProblems({ name: "plain" }), [
    "plain: declares no verbs",
  ]);
  for (const code of ["not-found", "conflict", "forbidden", "invalid-request"])
    assert.ok(TOOL_ERROR_CODES.includes(code));
});

test("DG-334: the protocol refuses a breaching facade and an ungrouped tool", () => {
  assert.ok(createMcpProtocol({ tools: [sample()] }));
  const breaching = sample();
  breaching.annotations = { ...breaching.annotations, readOnlyHint: true };
  assert.throws(
    () => createMcpProtocol({ tools: [breaching] }),
    /Invalid MCP tool: sample/,
  );
  const ungrouped = {
    ...sample(),
    name: "loose",
    facade: undefined,
    group: undefined,
  };
  assert.throws(
    () => createMcpProtocol({ tools: [ungrouped] }),
    /Invalid MCP tool: loose/,
  );
});

test("DG-334: a facade is listed with its output schema and answers {verb, ...} as structuredContent", async () => {
  const protocol = createMcpProtocol({ tools: [sample()] });
  const logs = [];
  const logger = (entry) => logs.push(entry);
  const context = (body) => ({
    actor: { userId: "u" },
    requestId: "r",
    logger,
    bodyBytes: Buffer.byteLength(JSON.stringify(body)),
  });
  const call = (args) => {
    const message = {
      kind: "request",
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "sample", arguments: args },
    };
    return protocol.request(message, context(message));
  };
  const listed = await protocol.request(
    { kind: "request", jsonrpc: "2.0", id: 1, method: "tools/list" },
    context({}),
  );
  const [entry] = listed.result.tools;
  assert.equal(entry.name, "sample");
  assert.deepEqual(entry.outputSchema.required, ["verb"]);
  assert.equal(entry.annotations.destructiveHint, true);

  const read = await call({
    verb: "look",
    id: "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f",
  });
  assert.equal(read.result.isError, undefined);
  assert.deepEqual(read.result.structuredContent, {
    verb: "look",
    id: "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f",
  });
  assert.deepEqual(
    JSON.parse(read.result.content[0].text),
    read.result.structuredContent,
  );
  assert.ok(
    compileInput(entry.outputSchema).validate(read.result.structuredContent),
  );
  assert.equal(logs.filter((e) => e.event === "command-audited").length, 0);

  const saved = await call({ verb: "save", text: "hi" });
  assert.deepEqual(saved.result.structuredContent, {
    verb: "save",
    saved: true,
  });
  assert.equal(logs.filter((e) => e.event === "command-audited").length, 1);

  // Another verb's argument is an argument error the model can correct.
  const refused = await call({ verb: "purge", text: "hi" });
  assert.equal(refused.result.isError, true);
  assert.equal(
    JSON.parse(refused.result.content[0].text).code,
    "invalid-request",
  );

  // The weight follows the verb.
  const message = (args) => ({
    kind: "request",
    method: "tools/call",
    params: { name: "sample", arguments: args },
  });
  assert.equal(protocol.cost(message({ verb: "purge" }), 10), 3);
  assert.equal(protocol.cost(message({ verb: "look" }), 10), 1);
});

test("DG-334: a failing verb maps its error with its own mapper", async () => {
  const tool = sample((v) => ({
    ...v,
    look: { ...v.look, run: () => Promise.reject(new Error("gone")) },
    save: { ...v.save, run: () => Promise.reject(new Error("raced")) },
  }));
  const protocol = createMcpProtocol({ tools: [tool] });
  const answer = async (args) => {
    const message = {
      kind: "request",
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "sample", arguments: args },
    };
    const response = await protocol.request(message, {
      actor: { userId: "u" },
      requestId: "r",
      logger: () => {},
      bodyBytes: 200,
    });
    return JSON.parse(response.result.content[0].text).code;
  };
  assert.equal(
    await answer({ verb: "look", id: "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f" }),
    "not-found",
  );
  assert.equal(await answer({ verb: "save", text: "x" }), "conflict");
});

test("DG-334: local definitions shrink a schema without changing what it accepts", () => {
  const point = {
    type: "object",
    properties: {
      x: { type: "number", description: "Horizontal position in pixels." },
      y: { type: "number", description: "Vertical position in pixels." },
    },
    required: ["x", "y"],
    additionalProperties: false,
  };
  const schema = {
    type: "object",
    properties: {
      from: point,
      to: point,
      via: { type: "array", items: point },
    },
    required: ["from", "to"],
    additionalProperties: false,
  };
  const factored = withDefinitions(schema);
  assert.ok(JSON.stringify(factored).length < JSON.stringify(schema).length);
  assert.ok(Object.keys(factored.$defs).length >= 1);
  for (const ref of JSON.stringify(factored).match(/"\$ref":"[^"]+"/g))
    assert.match(ref, /"\$ref":"#\/\$defs\/[A-Za-z0-9_]+"/);
  const plain = compileInput(schema).validate;
  const local = compileInput(factored).validate;
  for (const value of [
    { from: { x: 1, y: 2 }, to: { x: 3, y: 4 } },
    { from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, via: [{ x: 0, y: 0 }] },
    { from: { x: 1 }, to: { x: 3, y: 4 } },
    { from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, via: [{ x: 0, y: 0, z: 1 }] },
    { from: { x: 1, y: 2 } },
  ])
    assert.equal(local(value), plain(value), JSON.stringify(value));
  // A schema with nothing repeated is served unchanged.
  assert.deepEqual(withDefinitions(point), point);
});

test("DG-334: every registered tool keeps its validation under local definitions", () => {
  const stub = {};
  const tools = createManagedTools({
    reads: stub,
    writes: stub,
    sessions: { read() {} },
    validation: stub,
    catalog: stub,
    layout: stub,
  });
  assert.ok(tools.length > 20);
  for (const tool of tools) {
    const listed = listedDefinition(tool);
    // Valid JSON Schema 2020-12 the strict compiler accepts, refs all local.
    compileInput(listed.inputSchema);
    for (const ref of JSON.stringify(listed.inputSchema).match(
      /"\$ref":"[^"]+"/g,
    ) ?? [])
      assert.match(ref, /"\$ref":"#\/\$defs\/[A-Za-z0-9_]+"/, tool.name);
    assert.ok(
      JSON.stringify(listed.inputSchema).length <=
        JSON.stringify(tool.inputSchema).length,
      tool.name,
    );
  }
});

test("a second registry build compiles no schema again", () => {
  const build = () => fullRegistry().map(listedDefinition);
  const first = build();
  const second = build();
  assert.ok(first.length > 20);
  assert.equal(second.length, first.length);
  first.forEach((tool, index) => {
    const again = second[index];
    assert.equal(again.name, tool.name);
    assert.ok(again.inputSchema !== tool.inputSchema, "written anew");
    const one = compileInput(tool.inputSchema);
    const two = compileInput(again.inputSchema);
    assert.ok(one.validate === two.validate, tool.name);
    assert.ok(one.detailed === two.detailed, tool.name);
  });
  // Another schema, even one limit apart, has its own validators.
  const text = (maxLength) => compileInput({ type: "string", maxLength });
  assert.equal(text(3).validate("four"), false);
  assert.equal(text(4).validate("four"), true);
  assert.equal(text(3).detailed("four"), false);
  assert.equal(text(4).detailed("four"), true);
});

test("DG-334, DG-333: the server instructions stay within the 8,000-character budget", async () => {
  assert.equal(MCP_BUDGETS.instructionsChars, 8000);
  // DG-333 met the budget: the interim 20,000-character ceiling is gone.
  assert.equal(MCP_BUDGETS.instructionsCharsCeiling, undefined);
  // The served text: the protocol builds it from every registered tool, so
  // the registry here has every optional adapter (the stub list of
  // managed-contract.test.mjs), checked against the contract's tool list.
  const stub = {};
  const tools = createManagedTools({
    reads: stub,
    writes: {
      // DG-587: the workbook tool needs these seven.
      createWorkbook() {},
      addTables() {},
      workbookAroundTable() {},
      tableStandAlone() {},
      describeTables() {},
      saveTableTemplate() {},
      ownTableTemplates() {},
    },
    history: stub,
    deletions: stub,
    personal: { catalogArea() {} },
    proposals: stub,
    moves: stub,
    folderPublications: stub,
    admin: stub,
    // DG-494: admin_home_featured needs the featured service.
    homeFeatured: stub,
    sessions: { read() {} },
    validation: stub,
    catalog: stub,
    layout: stub,
    components: stub,
    references: stub,
    views: stub,
    comments: stub,
    // DG-335: the lock facade.
    locks: stub,
    // DG-335: the inbox facade.
    inbox: stub,
    // DG-335: the history facade.
    historyTimeline: stub,
    // DG-335: the media facade (the people facade needs comments, writes and reads).
    media: stub,
    // DG-335: the design facade.
    design: stub,
    // DG-335 E2a: the activity facade (the trash facade needs deletions).
    activity: stub,
    viewStats: stub,
    usedIn: stub,
    readerMarks: stub,
    projects: stub,
    products: stub,
    sharedArrangement: stub,
    images: stub,
    copies: stub,
    stories: { contract() {}, manifest() {}, createStory() {} },
    tags: stub,
    // DG-165: the document_block_* tools need the block adapter.
    blocks: stub,
    // DG-388 milestone 5: file_import and file_import_status need the import jobs.
    fileImports: { start() {}, status() {} },
    // DG-592: the spreadsheet tool needs the import services and its check.
    tableImports: { start() {} },
    importCheck: async (actor) => actor,
    // DG-584: the table tool needs the row services' five methods; DG-583
    // adds hiddenColumns (describe's hidden columns).
    tableRows: {
      list() {},
      query() {},
      add() {},
      change() {},
      remove() {},
      hiddenColumns() {},
    },
    flow: {
      fromDirection() {},
      placeholders() {},
      fillPlaceholder() {},
      outline() {},
      blankDocument() {},
    },
  });
  const names = tools.map((tool) => tool.name);
  assert.deepEqual(
    names,
    CONTRACT["x-managed-mcp"].tools.map((tool) => tool.name),
  );
  const text = instructionsFor(names);
  // What initialize serves over this registry is that same text.
  const served = await createMcpProtocol({ tools }).request(
    {
      kind: "request",
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    },
    { actor: { userId: "u" }, requestId: "r", logger() {}, bodyBytes: 64 },
  );
  assert.equal(served.result.instructions, text);
  assert.ok(
    text.length <= MCP_BUDGETS.instructionsChars,
    `instructions are ${text.length} characters`,
  );
  // DG-334 (owner decision 2026-11-11): a core-only client learns how to
  // list more tools.
  assert.match(text, /tools_enable/);
  assert.match(text, /Atlas-Tool-Groups header/);
  // The start sentence names a tool of the default group, so a cold start
  // needs no tools_enable round trip.
  const start = /start with ([a-z_]+)/.exec(text)?.[1];
  assert.ok(start && names.includes(start));
  assert.equal(groupOf(start), "core");
});
