// DG-333: the guide facade, no ghost names, the instructions as a router.
// - Every kind's worked example replays against the registry: each call's
//   tool is offered and its arguments (placeholders filled with samples)
//   pass that tool's input schema.
// - Refusal, description and guidance texts name only tools that exist: the
//   hosted MCP sources, every guide answer and the instructions.
// - The instructions stay under the budget and name only core tools.
// - Unknown JSON-RPC methods are logged by name; resources/list is empty.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  FORMULA_FUNCTIONS,
  NOT_AVAILABLE,
} from "../../src/spec/formula/index.mjs";
import {
  createMcpProtocol,
  instructionsFor,
  unknownMethodName,
} from "../../server/managed/mcp/protocol.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { facadeProblems } from "../../server/managed/mcp/facades.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { MCP_BUDGETS } from "../../server/managed/mcp/budgets.mjs";
import { MANAGED_PROMPTS } from "../../server/managed/mcp/prompts.mjs";
import {
  GUIDE_PLACEHOLDERS,
  GUIDE_SKILL_VERBS,
  GUIDE_TOPICS,
  workedCalls,
} from "../../server/managed/mcp/guide.mjs";
import { createSkillService } from "../../server/managed/mcp/skill-service.mjs";
import { MCP_CONTRACT_VERSION } from "../../server/managed/mcp/authoring-capabilities.mjs";
import {
  SKILL_NAMES,
  skillFiles,
} from "../../server/managed/mcp/skill-package.mjs";
import { SKILL_SOURCES } from "../../server/managed/mcp/skill-sources.mjs";
import managedContract from "../../schema/managed-api.v1.json" with { type: "json" };

const root = fileURLToPath(new URL("../..", import.meta.url));
const stub = {};
/** Every optional adapter, as managed-mcp-surface.test.mjs builds it. */
const ADAPTERS = {
  reads: stub,
  writes: stub,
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
  layout: { guide: async () => ({ text: "Layout: lanes and rows." }) },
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
  // DG-335: the design facade.
  design: stub,
  projects: stub,
  products: stub,
  sharedArrangement: stub,
  images: stub,
  copies: stub,
  stories: { contract() {}, manifest() {}, createStory() {} },
  tags: stub,
  // DG-165: the document_block_* tools need the block adapter.
  blocks: stub,
  // DG-333 "Served skill": guide's skill verbs over the skill service.
  skills: createSkillService({ build: "guide-test" }),
  flow: {
    fromDirection() {},
    placeholders() {},
    fillPlaceholder() {},
    outline() {},
    blankDocument() {},
  },
};
const tools = createManagedTools(ADAPTERS);
const byName = new Map(tools.map((tool) => [tool.name, tool]));
const guide = byName.get("guide");
const kinds = guide.inputSchema.properties.kind.enum;
const actor = Object.freeze({ id: "guide-test-person" });
const run = (args) => guide.run({ state: {}, actor, args });

/** Prompt template slots; the source test checks each is used as `{{slot}}`. */
const TEMPLATE_SLOTS = ["authoring_rules"];
/** The names a text may use: tools, prompts and the planned facades. */
const KNOWN = new Set([
  ...byName.keys(),
  ...MANAGED_PROMPTS.map((prompt) => prompt.name),
  ...managedContract["x-managed-mcp"].facades.first,
  // A prompt template slot (`{{authoring_rules}}`), not a tool name.
  ...TEMPLATE_SLOTS,
]);
/** Tool-shaped names: a registry prefix (or a removed family) and `_`. */
const PREFIXES = [
  ...new Set([...byName.keys()].map((name) => name.split("_")[0])),
  "presentation",
];
const TOOL_SHAPED = new RegExp(
  `\\b(?:${PREFIXES.join("|")})_[a-z_]*[a-z]\\b`,
  "g",
);
const ghosts = (text) =>
  [...new Set(text.match(TOOL_SHAPED) ?? [])].filter(
    (name) => !KNOWN.has(name),
  );
/** Source text without comments (they may name history). */
const stripComments = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\s\/\/\s.*$/gm, "");
const strings = (value) =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(strings)
      : [];

test("guide is a core facade with the fifteen topics, offered and in the contract", () => {
  assert.deepEqual(facadeProblems(guide), []);
  assert.equal(guide.group, "core");
  // DG-333 "Served skill" (owner decision 2026-11-24, "Assistants too"): after the
  // topics, the verbs that hand out the skill package.
  assert.deepEqual(guide.inputSchema.properties.verb.enum, [
    ...GUIDE_TOPICS,
    ...GUIDE_SKILL_VERBS,
  ]);
  assert.deepEqual(GUIDE_SKILL_VERBS, ["skills", "skill-file"]);
  assert.deepEqual(GUIDE_TOPICS, [
    "start",
    "find",
    "read",
    "write",
    "validate",
    "render",
    "publish-or-propose",
    "references",
    // DG-584: the tables topic, with the table facade.
    "tables",
    // DG-335: the history topic, with the history facade.
    "history",
    // DG-335: the media-and-people topic, with the media and people facades.
    "media-and-people",
    // DG-335: the design topic, with the design facade.
    "design",
    // DG-335: the collaboration topic, with the comment, proposal and access
    // facades.
    "collaboration",
    // DG-596 (M7): the formula language and its function list.
    "formulas",
    "errors",
  ]);
  // DG-335 added the lock, thread, inbox, history, media, people, design,
  // comment, proposal, access, activity and trash facades, DG-227 the
  // story facade; DG-335 E3 (contract 4.2.0) the project and product facades.
  assert.deepEqual(managedContract["x-managed-mcp"].facades.offered, [
    "find",
    "guide",
    "lock",
    "thread",
    "inbox",
    "history",
    "media",
    "people",
    "design",
    "story",
    "comment",
    "proposal",
    "access",
    "activity",
    "trash",
    "project",
    "product",
    // DG-533: the whiteboard facade (group whiteboards).
    "whiteboard",
    // DG-554: the chart facade (group charts).
    "chart",
    // DG-584: the table facade (group tables).
    "table",
    // DG-587: several tables made together.
    "workbook",
    // DG-592: an Excel or CSV file as tables.
    "spreadsheet",
  ]);
  assert.equal(byName.has("spec_guide"), false);
  for (const kind of ["architecture", "illustration", "doc", "story"])
    assert.ok(kinds.includes(kind), kind);
});

test("DG-596 M7: guide formulas lists exactly the language's functions, the refused names and the codes", async () => {
  for (const kind of ["architecture", "doc", "story"]) {
    const value = await run({ verb: "formulas", kind });
    assert.equal(value.kind, kind);
    assert.deepEqual(
      value.functions.map(({ name }) => name),
      FORMULA_FUNCTIONS.map(({ name }) => name),
    );
    assert.equal(value.functions.length, 70);
    for (const [index, fn] of value.functions.entries()) {
      const own = FORMULA_FUNCTIONS[index];
      assert.deepEqual(fn, {
        name: own.name,
        group: own.group,
        signature: own.signature,
        meaning: own.meaning,
        availableIn: own.availableIn,
      });
    }
    assert.deepEqual(value.notAvailable, NOT_AVAILABLE);
    const rules = value.rules.join("\n");
    for (const words of [
      "{revenue}",
      ":calc[",
      ":value[",
      "old-formula-syntax",
      "suggestion",
      "1,000 characters",
      "unknown-reference",
      "order-function",
      "circle",
      "warnings",
    ])
      assert.ok(rules.includes(words), words);
  }
});

test("every kind's worked example replays against the registry", async () => {
  for (const kind of kinds) {
    const { value } = { value: await run({ verb: "start", kind }) };
    const { calls, placeholders } = value.workedExample;
    assert.ok(calls.length >= 3, `${kind}: ${calls.length} calls`);
    // With every adapter offered nothing may be dropped, and every call
    // names a registered tool (a misspelling must not vanish silently).
    const authored = workedCalls(kind);
    assert.equal(calls.length, authored.length, `${kind}: a call was dropped`);
    for (const step of authored)
      assert.ok(byName.has(step.tool), `${kind}: ${step.tool} is no tool`);
    for (const [i, call] of calls.entries()) {
      const where = `${kind} call ${i} (${call.tool})`;
      const tool = byName.get(call.tool);
      assert.ok(tool, `${where}: no such tool`);
      assert.equal(call.group, tool.group ?? groupOf(call.tool), where);
      assert.ok(call.why.length > 10, where);
      // Fill every placeholder with its sample, then validate.
      const filled = JSON.parse(
        JSON.stringify(call.arguments),
        (key, entry) => {
          if (typeof entry !== "string" || !/^<[A-Za-z]+>$/.test(entry))
            return entry;
          assert.ok(GUIDE_PLACEHOLDERS[entry], `${where}: ${entry}`);
          assert.ok(placeholders[entry], `${where}: ${entry} not listed`);
          return GUIDE_PLACEHOLDERS[entry].sample;
        },
      );
      const validate = compileInput(tool.inputSchema).validate;
      assert.equal(
        validate(filled),
        true,
        `${where}: ${JSON.stringify(validate.errors)}`,
      );
    }
  }
});

test("a worked example names only offered tools when adapters are missing", async () => {
  const plain = createManagedTools({ reads: stub, writes: stub });
  const names = new Set(plain.map((tool) => tool.name));
  const plainGuide = plain.find((tool) => tool.name === "guide");
  for (const kind of plainGuide.inputSchema.properties.kind.enum) {
    const value = await plainGuide.run({
      state: {},
      args: { verb: "start", kind },
    });
    for (const call of value.workedExample.calls)
      assert.ok(names.has(call.tool), `${kind}: ${call.tool}`);
  }
});

test("no ghost names: the hosted MCP sources name only tools that exist", async () => {
  const dir = join(root, "server/managed/mcp");
  const files = [
    ...(await readdir(dir))
      .filter((file) => file.endsWith(".mjs"))
      .map((file) => join(dir, file)),
    join(root, "server/authoring-guidance.mjs"),
    join(root, "server/managed/routes/mcp.mjs"),
  ];
  const found = {};
  for (const file of files) {
    const names = ghosts(stripComments(await readFile(file, "utf8")));
    if (names.length) found[file.slice(root.length)] = names;
  }
  assert.deepEqual(found, {});
  const prompts = await readFile(join(dir, "prompts.mjs"), "utf8");
  for (const slot of TEMPLATE_SLOTS)
    assert.ok(prompts.includes(`{{${slot}}}`), slot);
});

test("no ghost names: every guide answer, description and the instructions", async () => {
  const found = {};
  for (const verb of GUIDE_TOPICS)
    for (const kind of kinds) {
      const names = ghosts(strings(await run({ verb, kind })).join("\n"));
      if (names.length) found[`${verb}/${kind}`] = names;
    }
  for (const tool of tools) {
    const names = ghosts(
      [tool.description, ...strings(tool.inputSchema)].join("\n"),
    );
    if (names.length) found[`description ${tool.name}`] = names;
  }
  const instructions = ghosts(instructionsFor([...byName.keys()]));
  if (instructions.length) found.instructions = instructions;
  assert.deepEqual(found, {});
  // The removed names, literally.
  const all = [
    instructionsFor([...byName.keys()]),
    ...tools.map((tool) => tool.description),
  ].join("\n");
  for (const name of ["spec_guide", "presentation_read", "presentation_write"])
    assert.ok(!all.includes(name), name);
});

test("the ghost scan catches a name that is not a tool", () => {
  assert.deepEqual(ghosts("call presentation_write, then diagram_read"), [
    "presentation_write",
  ]);
  assert.deepEqual(ghosts("use spec_guide first"), ["spec_guide"]);
  // The planned facades and the core start tool are accepted.
  assert.deepEqual(ghosts("start with find, then guide"), []);
});

test("the instructions are a router under the budget naming only core tools", () => {
  // The registry offers find since DG-331; without it the router starts
  // with workspace_tree.
  const withoutFind = [...byName.keys()].filter((name) => name !== "find");
  for (const names of [
    withoutFind,
    [...byName.keys()],
    ["guide", "workspace_tree"],
  ]) {
    const text = instructionsFor(names);
    assert.ok(
      text.length <= MCP_BUDGETS.instructionsChars,
      `${text.length} characters`,
    );
    const named = [
      ...new Set([
        ...(text.match(TOOL_SHAPED) ?? []),
        ...(/start with ([a-z_]+)/.exec(text)?.slice(1) ?? []),
      ]),
    ];
    for (const name of named) {
      const tool = byName.get(name);
      const group = tool?.group ?? groupOf(name);
      assert.ok(
        group === "core" || (name === "find" && names.includes("find")),
        `${name} (${group})`,
      );
    }
    assert.match(text, /guide \{verb: "start"\}|start with/);
  }
  assert.match(instructionsFor([...byName.keys()]), /start with find/);
  assert.match(instructionsFor(withoutFind), /start with workspace_tree/);
});

test("an unknown method is logged by name when MCP-shaped, else as invalid", async () => {
  assert.equal(unknownMethodName("resources/read"), "resources/read");
  assert.equal(unknownMethodName("logging/setLevel"), "logging/setLevel");
  assert.equal(
    unknownMethodName("notifications/roots/list_changed"),
    "notifications/roots/list_changed",
  );
  for (const bad of [
    "made/up/METHOD-80",
    "a b",
    "x".repeat(65),
    "/leading",
    "a//b",
    "a/b/c/d/e",
    "",
    42,
    undefined,
    { method: "x" },
  ])
    assert.equal(unknownMethodName(bad), "invalid", JSON.stringify(bad));
  const logs = [];
  const protocol = createMcpProtocol({ tools });
  for (const method of ["completion/complete", "made/up/METHOD-80"])
    await protocol.request(
      { kind: "request", jsonrpc: "2.0", id: 1, method, params: {} },
      {
        actor: { userId: "u" },
        requestId: "r",
        bodyBytes: 64,
        logger: (entry) => logs.push(entry),
      },
    );
  const calls = logs.filter((entry) => entry.event === "mcp-call");
  assert.deepEqual(
    calls.map(({ method, unknownMethod, outcome }) => ({
      method,
      unknownMethod,
      outcome,
    })),
    [
      {
        method: "other",
        unknownMethod: "completion/complete",
        outcome: "rpc-error",
      },
      { method: "other", unknownMethod: "invalid", outcome: "rpc-error" },
    ],
  );
  assert.doesNotMatch(JSON.stringify(logs), /METHOD-80/);
});

test("resources/list answers an empty list in both eras; it is logged by name", async () => {
  const logs = [];
  const protocol = createMcpProtocol({ tools });
  const context = {
    actor: { userId: "u" },
    requestId: "r",
    bodyBytes: 64,
    logger: (entry) => logs.push(entry),
  };
  const legacy = await protocol.request(
    { kind: "request", jsonrpc: "2.0", id: 1, method: "resources/list" },
    context,
  );
  assert.deepEqual(legacy.result, { resources: [] });
  const modern = await protocol.request(
    { kind: "request", jsonrpc: "2.0", id: 2, method: "resources/list" },
    { ...context, era: "modern" },
  );
  assert.deepEqual(modern.result.resources, []);
  assert.equal(modern.result.resultType, "complete");
  const calls = logs.filter((entry) => entry.event === "mcp-call");
  assert.equal(calls.length, 2);
  for (const entry of calls) {
    assert.equal(entry.method, "resources/list");
    assert.equal(entry.outcome, "ok");
    assert.equal("unknownMethod" in entry, false);
  }
});

test("DG-384: guide write for documents serves the import recipe", async () => {
  const value = await run({ verb: "write", kind: "doc" });
  assert.ok(Array.isArray(value.import?.steps), "write doc carries import");
  assert.match(value.import.steps[0], /MarkItDown/);
  assert.match(value.import.steps[4], /image_create/);
});

test("DG-343: guide render for a diagram says browser sign-in is separate from the API key", async () => {
  const { rules } = await run({ verb: "render", kind: "architecture" });
  assert.match(rules.join("\n"), /browser sign-in is separate/);
  assert.match(rules.join("\n"), /never guess an address/i);
});

// DG-333 "Served skill", owner decision 2026-11-24 ("Assistants too"): a connected
// assistant fetches the skill package through guide, file by file, as the settings
// tab's download holds it.
test("guide verb skills lists the skill package and skill-file reads each file", async () => {
  const listed = await run({ verb: "skills" });
  assert.equal(listed.version, MCP_CONTRACT_VERSION);
  assert.equal(listed.build, "guide-test");
  assert.deepEqual(
    listed.skills.map((skill) => skill.name),
    SKILL_NAMES,
  );
  const sources = new Map(Object.entries(SKILL_SOURCES));
  const stamp = { version: MCP_CONTRACT_VERSION, build: "guide-test" };
  for (const skill of listed.skills) {
    assert.ok(skill.description.length > 40, skill.name);
    const files = skillFiles(sources, skill.name, stamp);
    assert.deepEqual(
      skill.files.map((file) => file.path),
      [...files.keys()].sort(),
      skill.name,
    );
    for (const file of skill.files) {
      assert.equal(
        file.bytes,
        Buffer.byteLength(files.get(file.path)),
        file.path,
      );
      const read = await run({
        verb: "skill-file",
        skill: skill.name,
        path: file.path,
      });
      assert.deepEqual(read, {
        verb: "skill-file",
        skill: skill.name,
        path: file.path,
        version: MCP_CONTRACT_VERSION,
        build: "guide-test",
        text: files.get(file.path),
      });
    }
  }
  const head = await run({
    verb: "skill-file",
    skill: "atlas",
    path: "SKILL.md",
  });
  assert.match(head.text, new RegExp(`version: "${MCP_CONTRACT_VERSION}"`));
});

test("guide skill-file refuses a file the skill does not hold, naming the files", async () => {
  await assert.rejects(
    run({
      verb: "skill-file",
      skill: "atlas",
      path: "../atlas-comments/SKILL.md",
    }),
    (error) => {
      assert.equal(error.name, "ToolArgumentError");
      assert.match(error.issues.join(" "), /SKILL\.md/);
      return true;
    },
  );
  const { validate } = compileInput(guide.inputSchema);
  assert.equal(validate({ verb: "skill-file", skill: "atlas" }), false);
  assert.equal(
    validate({ verb: "skill-file", skill: "atlas-unknown", path: "SKILL.md" }),
    false,
  );
  assert.equal(
    validate({ verb: "skill-file", skill: "atlas", path: "SKILL.md" }),
    true,
  );
});

test("guide offers the skill verbs only with the skill service and the session read", () => {
  const { skills, ...without } = ADAPTERS;
  assert.ok(skills);
  const bare = createManagedTools(without).find(
    (tool) => tool.name === "guide",
  );
  assert.deepEqual(bare.inputSchema.properties.verb.enum, [...GUIDE_TOPICS]);
  const noSession = createManagedTools({
    ...ADAPTERS,
    sessions: undefined,
  }).find((tool) => tool.name === "guide");
  assert.deepEqual(noSession.inputSchema.properties.verb.enum, [
    ...GUIDE_TOPICS,
  ]);
});
