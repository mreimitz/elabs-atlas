// DG-343 (D3a): the guide's size and the groups its text names.
// - Every guide section (verb and kind, and write kind doc with each design)
//   is under MCP_BUDGETS.guideSectionBytes, measured as the structured result
//   the guide tool returns. A named exception carries its reason and its own
//   byte ceiling; each is asserted to still exceed the budget, so a fix
//   forces its removal from the list.
// - Every tool the guide's start and write sections, the server instructions
//   and the prompts name is a core tool, or the text that names it also
//   names its group, and the section carries the one tools_enable and
//   reconnect note.
// - The tools/list size of every group is measured and printed.
import test from "node:test";
import assert from "node:assert/strict";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { instructionsFor } from "../../server/managed/mcp/protocol.mjs";
import {
  TOOL_GROUPS,
  groupOf,
  listedDefinition,
} from "../../server/managed/mcp/groups.mjs";
import { MCP_BUDGETS } from "../../server/managed/mcp/budgets.mjs";
import {
  MANAGED_PROMPTS,
  getPrompt,
} from "../../server/managed/mcp/prompts.mjs";
import {
  GUIDE_DOCUMENT_DESIGNS,
  GUIDE_TOPICS,
} from "../../server/managed/mcp/guide.mjs";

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
const run = (args) => guide.run({ state: {}, args });
const groupFor = (name) => byName.get(name)?.group ?? groupOf(name);
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));

/**
 * Sections known to be over the budget, each with why and its own ceiling
 * (UTF-8 bytes; it may not grow past it). Nothing else may be over.
 * - write/story (32,059 bytes when measured, as docs/managed-mcp.md says): story-guide.mjs is edited by
 *   DG-313 at the same time; the section is split after DG-313 lands.
 * write/doc is no exception since DG-343 (contract 4.10.0): its design
 * sections are served one at a time with the design argument.
 */
const OVER_BUDGET = new Map([
  ["write/story", { reason: "after DG-313", ceiling: 32 * 1024 }],
]);

test("every guide section is under the section budget (structured result, UTF-8 bytes)", async () => {
  assert.equal(MCP_BUDGETS.guideSectionBytes, 20 * 1024);
  const sizes = {};
  for (const verb of GUIDE_TOPICS)
    for (const kind of kinds)
      sizes[`${verb}/${kind}`] = bytes(await run({ verb, kind }));
  // DG-343: write kind doc serves each design section on its own.
  assert.deepEqual(GUIDE_DOCUMENT_DESIGNS, ["web", "whitepaper"]);
  for (const design of GUIDE_DOCUMENT_DESIGNS)
    sizes[`write/doc/${design}`] = bytes(
      await run({ verb: "write", kind: "doc", design }),
    );
  const over = Object.entries(sizes)
    .filter(
      ([key, size]) =>
        size > (OVER_BUDGET.get(key)?.ceiling ?? MCP_BUDGETS.guideSectionBytes),
    )
    .map(([key, size]) => `${key}: ${size}`);
  assert.deepEqual(over, []);
  // An exception must still be needed.
  for (const key of OVER_BUDGET.keys())
    assert.ok(
      sizes[key] > MCP_BUDGETS.guideSectionBytes,
      `${key} fits the budget now: remove it from OVER_BUDGET`,
    );
});

test("the shared authoring rules are served once: by start, not again by write", async () => {
  const start = await run({ verb: "start" });
  assert.ok(start.sessionRules.length > 10_000);
  // DG-343: the whole rule text, compared rule by rule (every line of at
  // least 80 characters), not only its first 200 characters.
  const rules = start.sessionRules
    .split("\n")
    .filter((line) => line.trim().length >= 80);
  assert.ok(rules.length >= 20, String(rules.length));
  const writes = [
    ...kinds.map((kind) => ({ kind })),
    ...GUIDE_DOCUMENT_DESIGNS.map((design) => ({ kind: "doc", design })),
  ];
  for (const args of writes) {
    const write = await run({ verb: "write", ...args });
    const served = JSON.stringify(write);
    const repeated = rules.filter((rule) =>
      served.includes(JSON.stringify(rule).slice(1, -1)),
    );
    assert.deepEqual(
      repeated,
      [],
      `${JSON.stringify(args)}: write repeats the session rules`,
    );
    if (write.authoringRules !== undefined)
      assert.match(write.authoringRules, /start/);
  }
});

/**
 * Tool names in a text: words with an underscore, and DG-343 a facade's
 * bare name where the text calls it (the word before "verb": "story (verb
 * write)", "design, verb draft", "find with verb catalog", 'guide {verb:').
 */
const namedTools = (text) =>
  [
    ...new Set([
      ...(text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []),
      ...[
        ...text.matchAll(
          /\b([a-z]+)\s*(?:\(|,|\swith)?\s*\{?\s*(?:\\?")?verbs?\b/g,
        ),
      ].map((match) => match[1]),
    ]),
  ].filter((name) => byName.has(name));

/** A text names a group when it says "<group> group" or "<group> groups". */
const namesGroup = (text, group) =>
  new RegExp(`\\b${group}\\b[^.;]{0,40}\\bgroups?\\b`).test(text);

/**
 * Problems of a served text: every tool outside core it names must appear
 * in `note` with its group, and the note must say tools_enable and reconnect.
 */
const groupProblems = (label, text, note = "") => {
  const problems = [];
  const outside = namedTools(text).filter((name) => groupFor(name) !== "core");
  for (const name of outside) {
    const group = groupFor(name);
    if (!namesGroup(note, group) || !note.includes(name))
      problems.push(`${label}: ${name} (${group}) without its group`);
  }
  if (outside.length && !(/tools_enable/.test(note) && /reconnect/.test(note)))
    problems.push(`${label}: no tools_enable and reconnect note`);
  return problems;
};

test("start and write name the group of every tool outside core, with the one tools_enable note", async () => {
  const problems = [];
  for (const verb of ["start", "write"])
    for (const kind of kinds) {
      const { groups, ...value } = await run({ verb, kind });
      // The worked example's calls name their group in `group`.
      for (const [i, call] of (value.workedExample?.calls ?? []).entries())
        assert.equal(
          call.group,
          groupFor(call.tool),
          `${verb}/${kind} call ${i}`,
        );
      problems.push(
        ...groupProblems(`${verb}/${kind}`, JSON.stringify(value), groups),
      );
    }
  assert.deepEqual(problems, []);
});

test("the instructions and the prompts name the group of every tool outside core", () => {
  const instructions = instructionsFor([...byName.keys()]);
  const problems = groupProblems("instructions", instructions, instructions);
  for (const prompt of MANAGED_PROMPTS) {
    const args = Object.fromEntries(
      prompt.arguments.map((argument) => [argument.name, "sample"]),
    );
    const text = getPrompt(prompt.name, args).messages[0].content.text;
    problems.push(...groupProblems(`prompt ${prompt.name}`, text, text));
  }
  assert.deepEqual(problems, []);
});

test("the detector finds a tool outside core named without its group", () => {
  // DG-343: a bare facade name where the text calls it is a tool too.
  assert.deepEqual(groupProblems("x", "story (verb write), then guide"), [
    "x: story (stories) without its group",
    "x: no tools_enable and reconnect note",
  ]);
  assert.deepEqual(
    groupProblems("x", 'design, verb draft; history {\\"verb\\": \\"list\\"}'),
    [
      "x: design (documents) without its group",
      "x: history (documents) without its group",
      "x: no tools_enable and reconnect note",
    ],
  );
  // The same word in prose (no verb after it) names no tool.
  assert.deepEqual(groupProblems("x", "the story of a design history"), []);
  assert.deepEqual(
    groupProblems("x", "call component_list, then diagram_read"),
    [
      "x: component_list (catalog) without its group",
      "x: no tools_enable and reconnect note",
    ],
  );
  assert.deepEqual(
    groupProblems(
      "x",
      "call component_list, then diagram_read",
      "catalog group: component_list; one tools_enable save, then one reconnect",
    ),
    [],
  );
});

test("tools/list size per group is measured (printed; the default group is budgeted)", (t) => {
  const rows = {};
  for (const group of TOOL_GROUPS) {
    const listed = tools
      .filter((tool) => groupFor(tool.name) === group)
      .map(listedDefinition);
    rows[group] = { tools: listed.length, bytes: bytes({ tools: listed }) };
  }
  t.diagnostic(`tools/list per group: ${JSON.stringify(rows)}`);
  assert.ok(
    rows.core.bytes <= MCP_BUDGETS.defaultToolsListBytes,
    String(rows.core.bytes),
  );
});

/**
 * DG-533 K13: the whiteboard kind costs the default list at most 300 bytes
 * (the kind in find and guide, the group in tools_enable), and the opt-in
 * whiteboards group stays within its 34 KiB ceiling. The default list without
 * the whiteboard kind is derived from the same definitions: every "whiteboard"
 * or "whiteboards" enum value and description mention removed.
 */
const WHITEBOARD_DEFAULT_GROWTH_BYTES = 300;
/** K13: what the default list keeps free, by this file's measure (58,573 on 2026-12-05). */
const DEFAULT_HEADROOM_BYTES = 2000;
// DG-542 (lead 2026-12-19): 32 to 34 KiB for whiteboard copy with ids (34,195 bytes at 5.8.0,
// 32,693 before). The group is opt-in and the default list is unchanged; growth past 34 KiB needs a
// split or a trim of the group, not another raise.
const WHITEBOARDS_GROUP_BYTES = 34 * 1024;
/** DG-554: the charts group keeps the 32 KiB ceiling; DG-542 raised only the whiteboards group's. */
const CHARTS_GROUP_BYTES = 32 * 1024;
/**
 * DG-540: document_read's sentence on the `boards` of its answer (each
 * `::whiteboard` of the document) is the board embeds' own cost, bounded by
 * the DG-540 test below; the DG-533 measure leaves it out.
 */
const BOARD_EMBEDS_SENTENCE = / ?boards: per ::whiteboard [^]*?whole board\)\./;
const BOARD_EMBEDS_GROWTH_BYTES = 200;
const withoutBoardEmbeds = (text) => text.replace(BOARD_EMBEDS_SENTENCE, "");
const withoutWhiteboard = (value) => {
  if (Array.isArray(value))
    return value
      .filter((item) => item !== "whiteboard" && item !== "whiteboards")
      .map(withoutWhiteboard);
  if (typeof value === "string")
    return withoutBoardEmbeds(value)
      .replace(/; whiteboard: [^.;]*/g, "")
      .replace(/, whiteboards?\b/g, "");
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        withoutWhiteboard(item),
      ]),
    );
  return value;
};

test("DG-533: the whiteboard kind grows the default list by at most 300 bytes, 2,000 stay free; the whiteboards group is at most 34 KiB", (t) => {
  const listed = (group) =>
    tools.filter((tool) => groupFor(tool.name) === group).map(listedDefinition);
  const core = listed("core");
  const before = withoutWhiteboard(core);
  // The derivation removes something from each of find, guide and tools_enable.
  for (const name of ["find", "guide", "tools_enable"]) {
    const index = core.findIndex((tool) => tool.name === name);
    assert.notDeepEqual(before[index], core[index], name);
  }
  assert.doesNotMatch(JSON.stringify(before), /whiteboard/);
  const size = bytes({ tools: core });
  const growth = size - bytes({ tools: before });
  const group = bytes({ tools: listed("whiteboards") });
  t.diagnostic(
    `default list: ${size} bytes; whiteboard growth: ${growth} bytes; whiteboards group: ${group} bytes`,
  );
  assert.ok(
    size <= MCP_BUDGETS.defaultToolsListBytes - DEFAULT_HEADROOM_BYTES,
    `default list is ${size} bytes, under ${DEFAULT_HEADROOM_BYTES} left`,
  );
  assert.ok(
    growth > 0 && growth <= WHITEBOARD_DEFAULT_GROWTH_BYTES,
    String(growth),
  );
  assert.deepEqual(
    listed("whiteboards").map((tool) => tool.name),
    ["whiteboard"],
  );
  assert.ok(group <= WHITEBOARDS_GROUP_BYTES, String(group));
});

test("DG-540: document_read's board embeds sentence grows the default list by at most 200 bytes", (t) => {
  const core = tools
    .filter((tool) => groupFor(tool.name) === "core")
    .map(listedDefinition);
  const read = core.find((tool) => tool.name === "document_read");
  assert.match(read.description, BOARD_EMBEDS_SENTENCE);
  const without = core.map((tool) =>
    tool === read
      ? { ...tool, description: withoutBoardEmbeds(tool.description) }
      : tool,
  );
  const growth = bytes({ tools: core }) - bytes({ tools: without });
  t.diagnostic(`board embeds growth: ${growth} bytes`);
  assert.ok(growth > 0 && growth <= BOARD_EMBEDS_GROWTH_BYTES, String(growth));
});

/**
 * DG-554: the chart kind costs the default list at most 150 bytes (the kind
 * in find, the group in tools_enable; it has no guide kind, the chart tool's
 * contract verb carries the format), the headroom above still holds, and the
 * opt-in charts group stays within 32 KiB, the whiteboards group's ceiling before DG-542 raised
 * that one alone.
 */
const CHART_DEFAULT_GROWTH_BYTES = 150;
const withoutChart = (value) => {
  if (Array.isArray(value))
    return value
      .filter((item) => item !== "chart" && item !== "charts")
      .map(withoutChart);
  if (typeof value === "string")
    return value.replace(/; chart: [^.;]*/g, "").replace(/, charts?\b/g, "");
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withoutChart(item)]),
    );
  return value;
};

test("DG-554: the chart kind grows the default list by at most 150 bytes, 2,000 stay free; the charts group is at most 32 KiB", (t) => {
  const listed = (group) =>
    tools.filter((tool) => groupFor(tool.name) === group).map(listedDefinition);
  const core = listed("core");
  const before = withoutChart(core);
  // The derivation removes something from each of find and tools_enable.
  for (const name of ["find", "tools_enable"]) {
    const index = core.findIndex((tool) => tool.name === name);
    assert.notDeepEqual(before[index], core[index], name);
  }
  assert.doesNotMatch(JSON.stringify(before), /\bcharts?\b/);
  const size = bytes({ tools: core });
  const growth = size - bytes({ tools: before });
  const group = bytes({ tools: listed("charts") });
  t.diagnostic(
    `default list: ${size} bytes; chart growth: ${growth} bytes; charts group: ${group} bytes`,
  );
  assert.ok(
    size <= MCP_BUDGETS.defaultToolsListBytes - DEFAULT_HEADROOM_BYTES,
    `default list is ${size} bytes, under ${DEFAULT_HEADROOM_BYTES} left`,
  );
  assert.ok(growth > 0 && growth <= CHART_DEFAULT_GROWTH_BYTES, String(growth));
  assert.deepEqual(
    listed("charts").map((tool) => tool.name),
    ["chart"],
  );
  assert.ok(group <= CHARTS_GROUP_BYTES, String(group));
});

test("DG-533: guide kind whiteboard answers start with the worked example and write with a valid board", async (t) => {
  assert.ok(kinds.includes("whiteboard"));
  const start = await run({ verb: "start", kind: "whiteboard" });
  const calls = start.workedExample.calls;
  assert.deepEqual(
    calls.map((call) => [call.tool, call.arguments.verb ?? null]),
    [
      ["whiteboard", "contract"],
      ["whiteboard", "validate"],
      ["whiteboard", "create"],
      ["whiteboard", "read"],
      ["whiteboard", "read"],
      ["whiteboard", "write"],
      ["proposal_submit", null],
    ],
  );
  assert.ok(
    calls.every(
      (call) => call.tool !== "whiteboard" || call.group === "whiteboards",
    ),
  );
  assert.match(start.summary, /\(whiteboards group\)/);
  assert.equal(
    start.workedExample.placeholders["<cursor>"] !== undefined,
    true,
  );
  assert.ok(start.otherKinds.some((entry) => entry.kind === "whiteboard"));
  const write = await run({ verb: "write", kind: "whiteboard" });
  assert.equal(write.kind, "whiteboard");
  assert.match(write.groups, /whiteboards group: whiteboard\b/);
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { applyWhiteboardOperations } =
    await import("../../server/managed/whiteboard-operations.mjs");
  assert.deepEqual(loadWhiteboard(write.example).diagnostics, []);
  // The worked write applies to the example and leaves a valid board.
  const changed = applyWhiteboardOperations(
    write.example,
    write.operationsExample,
  );
  assert.equal(changed.ok, true, JSON.stringify(changed));
  assert.deepEqual(loadWhiteboard(changed.text).diagnostics, []);
  t.diagnostic(
    `guide kind whiteboard: start ${bytes(start)} bytes, write ${bytes(write)} bytes`,
  );
  assert.ok(
    bytes(start) <= MCP_BUDGETS.guideSectionBytes,
    String(bytes(start)),
  );
  assert.ok(
    bytes(write) <= MCP_BUDGETS.guideSectionBytes,
    String(bytes(write)),
  );
});
