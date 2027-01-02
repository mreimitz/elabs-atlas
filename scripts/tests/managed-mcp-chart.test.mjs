/**
 * DG-554 (unit): the hosted MCP chart facade (server/managed/mcp/chart-tools.mjs) over an
 * in-memory chart store: the format answer, read, create from a starter or a text, validate
 * that stores nothing, a refused invalid save with field-level diagnostics, the stale-write
 * conflict, retry replay, and the not-found answer for another person's chart. No network, no
 * DB; the PostgreSQL parity runs in scripts/integration/managed-chart.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CHART_OPERATIONS_MAX,
  CHART_OPERATION_ARGUMENTS,
  applyChartOperations,
} from "../../server/managed/chart-operations.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { TableRowsError } from "../../server/managed/table-rows.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { readFileSync } from "node:fs";
import { chartFormulaWarnings } from "../../server/managed/formula-diagnostics.mjs";
import { MCP_BUDGETS } from "../../server/managed/mcp/budgets.mjs";
import CHART_JSON_SCHEMA from "../../src/spec/chart-json-schema.mjs";
import { CHART_CARD_DIAGNOSTIC_CODES } from "../../src/spec/chart-card-schema.mjs";
import {
  CHART_DIAGNOSTIC_CODES,
  CHART_FORMS,
  CHART_LANGUAGES,
  CHART_LIMITS,
  DATE_FORMATS,
  FORMAT_DECIMALS,
  NUMBER_FORMATS,
} from "../../src/spec/chart-schema.mjs";
import { CHART_FORMULA_FUNCTIONS } from "../../src/spec/chart-formula.mjs";
import { FORMULA_FUNCTIONS } from "../../src/spec/formula/index.mjs";
import { convertChartFormula } from "../../src/spec/formula/convert-chart.mjs";
import { chartDataCsv } from "../../src/chart/chart-frame.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { headlineSuggestions } from "../../src/spec/chart-values.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_FORM_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actorFor = (id, now = Date.now()) => ({
  id,
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
});

const PUBLIC_FOLDER = ID(2);

const STARTER = CHART_STARTERS["chart-only"];
/** The starter with a mark's value turned into text: refused at `marks[0].value`. */
const INVALID = STARTER.replace("value: 90,", "value: ninety,");

/**
 * The chart facade over an in-memory store that keeps revisions, checks the etag and head as
 * the content service does, refuses an invalid chart with the format's problems, and reads a
 * chart only for its author.
 */
async function chartWorld({ tableRows } = {}) {
  const { createManagedTools } =
    await import("../../server/managed/mcp/tools.mjs");
  const { answerPins } =
    await import("../../server/managed/mcp-retry-binding.mjs");
  const author = actorFor(ID(100));
  const stranger = actorFor(ID(101));
  const chart = ID(600);
  let next = 0;
  const docs = new Map();
  const revisions = new Map();
  const saves = [];
  const bases = new Map();
  const creates = [];
  const localCopies = [];
  const tag = (revisionId) => `"ch-${revisionId.slice(-4)}"`;
  const append = (documentId, yaml, title = "On-time delivery", own = {}) => {
    next += 1;
    const revisionId = ID(7000 + next);
    revisions.set(revisionId, yaml);
    docs.set(documentId, {
      id: documentId,
      kind: "chart",
      title,
      folderId: ID(1),
      visibility: "shared",
      headRevisionId: revisionId,
      ...own,
    });
    return revisionId;
  };
  const notFound = () => new StoreError("not-found");
  // As on the server: getDocument refuses with the read services' own class,
  // getRevision (the history service) with a plain StoreError.
  const unread = () => new ManagedReadError("not-found");
  // The charts a person reads only as their publication, by ID.
  const published = new Map();
  const readable = (actor, documentId) =>
    actor?.id === author.id && docs.has(documentId);
  const refuse = (yaml) => {
    const { diagnostics } = loadChart(yaml);
    if (!diagnostics.length) return;
    const error = new StoreError("invalid-content");
    error.storyProblems = diagnostics.map(({ code, message, path }) => ({
      code,
      message: path ? `${path}: ${message}` : message,
    }));
    throw error;
  };
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      if (!readable(actor, documentId)) throw unread();
      const value = structuredClone(docs.get(documentId));
      return { value, etag: tag(value.headRevisionId) };
    },
    getRevision: async ({ actor, documentId, revisionId }) => {
      if (!readable(actor, documentId) || !revisions.has(revisionId))
        throw notFound();
      return {
        id: revisionId,
        documentId,
        yaml: revisions.get(revisionId),
        reviewBasePublicationId: bases.get(revisionId) ?? null,
      };
    },
    // The Public guard asks where a create goes: only PUBLIC_FOLDER is Public.
    getFolder: async ({ folderId }) => ({
      value: {
        id: folderId,
        slot: folderId === PUBLIC_FOLDER ? "public-assets" : "personal",
        parentId: null,
      },
    }),
  };
  const writes = {
    createDocument: async ({ actor, input }) => {
      assert.equal(actor.id, author.id);
      refuse(input.yaml);
      creates.push(input);
      const documentId = ID(610 + creates.length);
      const revisionId = append(
        documentId,
        input.yaml,
        input.title,
        input.parentDocumentId
          ? { parentDocumentId: input.parentDocumentId }
          : {},
      );
      return {
        value: structuredClone(docs.get(documentId)),
        etag: tag(revisionId),
        revisionId,
      };
    },
    saveRevision: async ({ actor, documentId, input, ifMatch, dryRun }) => {
      if (!readable(actor, documentId)) throw notFound();
      const head = docs.get(documentId).headRevisionId;
      if (ifMatch !== tag(head)) throw new StoreError("precondition-failed");
      if (input.expectedRevisionId !== head) throw new StoreError("conflict");
      refuse(input.yaml);
      if (dryRun) return { dryRun: true, valid: true };
      saves.push(input.yaml);
      const revisionId = append(documentId, input.yaml);
      // As the content service: an omitted base is the replaced revision's.
      bases.set(
        revisionId,
        input.reviewBasePublicationId === undefined
          ? (bases.get(head) ?? null)
          : input.reviewBasePublicationId,
      );
      return {
        value: { id: revisionId, documentId, yaml: input.yaml },
        etag: tag(revisionId),
      };
    },
    // DG-574, as the content service answers them.
    makeLocalCopy: async ({ actor, documentId, input }) => {
      assert.equal(actor.id, author.id);
      assert.deepEqual(Object.keys(input).sort(), [
        "parentDocumentId",
        "revisionId",
      ]);
      if (!revisions.has(input.revisionId)) throw notFound();
      localCopies.push({ documentId, ...input });
      const id = ID(650 + localCopies.length);
      const revisionId = append(
        id,
        revisions.get(input.revisionId),
        docs.get(documentId)?.title,
        { parentDocumentId: input.parentDocumentId },
      );
      return { value: structuredClone(docs.get(id)), etag: tag(revisionId) };
    },
    moveToLibrary: async ({ actor, documentId, input, ifMatch }) => {
      if (!readable(actor, documentId)) throw notFound();
      assert.deepEqual(input, {});
      const { parentDocumentId, ...own } = docs.get(documentId);
      if (parentDocumentId === undefined)
        throw Object.assign(new StoreError("owned-chart-refused"), {
          refusal: "not-owned",
        });
      if (ifMatch !== tag(own.headRevisionId))
        throw new StoreError("precondition-failed");
      docs.set(documentId, own);
      return { value: structuredClone(own), etag: '"moved"' };
    },
  };
  const rows = new Map();
  const retries = {
    async find({ actor, key, request }) {
      const row = rows.get(`${actor.id} ${key}`);
      if (!row) return null;
      if (row.request !== JSON.stringify(request))
        throw new StoreError("conflict");
      return row.binding;
    },
    async record({ actor, key, request, tool, verb, value }) {
      const binding = { version: 1, tool, verb, answer: answerPins(value) };
      rows.set(`${actor.id} ${key}`, {
        request: JSON.stringify(request),
        binding,
      });
      return binding;
    },
    async readDocument() {},
    async readFolder() {},
  };
  const stub = {};
  const tools = createManagedTools({
    reads,
    writes,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: {
      async getPublishedDocument({ documentId }) {
        if (!published.has(documentId)) throw notFound();
        return published.get(documentId);
      },
    },
    moves: stub,
    whiteboards: { resolve: async () => Promise.reject(notFound()) },
    ...(tableRows ? { tableRows } : {}),
  });
  const protocol = createMcpProtocol({ tools, retries });
  const call = async (args, actor = author, name = "chart") => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: "req-chart",
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  const first = append(chart, STARTER);
  return {
    call,
    chart,
    first,
    saves,
    bases,
    creates,
    localCopies,
    docs,
    append,
    tag,
    stranger,
    tools,
    published,
  };
}

test("DG-554: the chart tool sits in the opt-in charts group with its nine verbs", async () => {
  const { tools } = await chartWorld();
  const entry = tools.find((tool) => tool.name === "chart");
  assert.ok(entry);
  assert.equal(entry.group, "charts");
  assert.deepEqual(entry.inputSchema.properties.verb.enum, [
    "contract",
    "read",
    "render",
    "create",
    "validate",
    "write",
    "list",
    "local-copy",
    "move-to-library",
  ]);
});

test("DG-554: contract answers the format, its limits and one valid chart", async () => {
  const { call } = await chartWorld();
  const answer = await call({ verb: "contract" });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.version, 1);
  assert.equal(answer.value.limits.bytes, CHART_LIMITS.bytes);
  assert.equal(answer.value.part, "format");
  assert.deepEqual(answer.value.starters, [
    ...Object.keys(CHART_STARTERS),
    ...Object.keys(CHART_FORM_STARTERS),
    ...Object.keys(CHART_CARD_STARTERS),
  ]);
  assert.ok(answer.value.forms.some((form) => form.buildable === true));
  // DG-566: the border layers ship, so a filled map is buildable from its own starter.
  const map = answer.value.forms.find((form) => form.id === "filled-map");
  assert.equal(map.buildable, true);
  assert.equal("later" in map, false);
  assert.ok(answer.value.starters.includes("filled-map"));
  const made = await call({
    verb: "create",
    folderId: ID(1),
    title: "Late orders",
    starter: "filled-map",
  });
  assert.equal(made.ok, true, JSON.stringify(made.value));
  assert.equal(made.value.valid, true);
  assert.ok(answer.value.diagnosticCodes.includes("missing-prop"));
  assert.deepEqual(loadChart(answer.value.example).diagnostics, []);
});

/** Bytes of a tool answer as the client receives its structured result. */
const answerBytes = (value) => Buffer.byteLength(JSON.stringify(value));

test("DG-554: contract guides every starter (drawn and card) with a one-line description and the reader's question it answers", async () => {
  const { call } = await chartWorld();
  const answer = await call({ verb: "contract" });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  // DG-563: the guide is part starter without a starter; the format names the starters only.
  assert.equal("starterGuide" in answer.value, false);
  const guided = await call({ verb: "contract", part: "starter" });
  assert.equal(guided.ok, true, JSON.stringify(guided.value));
  assert.equal(guided.value.part, "starter");
  const guide = guided.value.starterGuide;
  assert.deepEqual(
    guide.map((entry) => entry.id),
    answer.value.starters,
  );
  for (const entry of guide) {
    assert.equal(typeof entry.description, "string", entry.id);
    assert.ok(entry.description.length > 0, entry.id);
    assert.doesNotMatch(entry.description, /\n/, entry.id);
    assert.equal(typeof entry.question, "string", entry.id);
    assert.ok(entry.question.endsWith("?"), entry.id);
    const form = CHART_FORMS.find((candidate) => candidate.id === entry.form);
    assert.ok(form?.buildable, `${entry.id}: ${entry.form}`);
    assert.equal(entry.card, form.card === true, entry.id);
    if (entry.card) assert.equal(entry.question, form.asks, entry.id);
  }
  // Every card form has its two starters.
  for (const form of CHART_FORMS.filter((candidate) => candidate.card)) {
    assert.ok(answer.value.starters.includes(form.id), form.id);
    assert.ok(answer.value.starters.includes(`${form.id}-stressed`), form.id);
  }
  for (const value of [answer.value, guided.value])
    assert.ok(
      answerBytes(value) <= MCP_BUDGETS.guideSectionBytes,
      `${value.part} answer: ${answerBytes(value)} bytes`,
    );
});

test("DG-554: contract part schema answers the chart format's JSON Schema; part starter one starter's valid text", async () => {
  const { call } = await chartWorld();
  const schema = await call({ verb: "contract", part: "schema" });
  assert.equal(schema.ok, true, JSON.stringify(schema.value));
  assert.equal(schema.value.part, "schema");
  assert.equal(schema.value.version, 1);
  assert.deepEqual(schema.value.schema, CHART_JSON_SCHEMA);
  assert.ok(
    answerBytes(schema.value) <= MCP_BUDGETS.guideSectionBytes,
    `schema answer: ${answerBytes(schema.value)} bytes`,
  );
  for (const [id, text] of Object.entries({
    ...CHART_STARTERS,
    ...CHART_FORM_STARTERS,
    ...CHART_CARD_STARTERS,
  })) {
    const one = await call({ verb: "contract", part: "starter", starter: id });
    assert.equal(one.ok, true, JSON.stringify(one.value));
    assert.equal(one.value.part, "starter");
    assert.equal(one.value.starter, id);
    assert.equal(one.value.text, text);
    assert.equal(typeof one.value.question, "string", id);
    assert.deepEqual(loadChart(one.value.text).diagnostics, [], id);
    assert.ok(
      answerBytes(one.value) <= MCP_BUDGETS.guideSectionBytes,
      `${id}: ${answerBytes(one.value)} bytes`,
    );
  }
  // DG-563: without a starter, part starter answers the guide to every starter (see above).
  const withoutStarter = await call({ verb: "contract", part: "starter" });
  assert.equal(withoutStarter.ok, true);
  assert.equal("text" in withoutStarter.value, false);
  const strayStarter = await call({ verb: "contract", starter: "pace" });
  assert.equal(strayStarter.ok, false);
  assert.equal(strayStarter.value.code, "invalid-request");
  const unknownPart = await call({ verb: "contract", part: "dashboard" });
  assert.equal(unknownPart.ok, false);
  assert.equal(unknownPart.value.code, "invalid-request");
});

test("DG-554: create makes a valid chart from every key-figure card starter under the given title", async () => {
  const { call, creates } = await chartWorld();
  const ids = Object.keys(CHART_CARD_STARTERS);
  assert.equal(ids.length, 24);
  for (const id of ids) {
    const made = await call({
      verb: "create",
      folderId: ID(1),
      title: `Card ${id}`,
      starter: id,
    });
    assert.equal(made.ok, true, `${id}: ${JSON.stringify(made.value)}`);
    assert.equal(made.value.valid, true, id);
    const stored = loadChart(creates.at(-1).yaml);
    assert.deepEqual(stored.diagnostics, [], id);
    assert.equal(stored.chart.title, `Card ${id}`, id);
    assert.equal(
      stored.chart.form,
      loadChart(CHART_CARD_STARTERS[id]).chart.form,
      id,
    );
  }
  assert.equal(creates.length, ids.length);
});

test("DG-554: the tool summary names card charts and no longer promises one drawn chart only", async () => {
  const { tools } = await chartWorld();
  const entry = tools.find((tool) => tool.name === "chart");
  assert.doesNotMatch(entry.description, /one drawn chart/);
  assert.match(entry.description, /key-figure cards/);
  assert.match(entry.description, /part schema/);
});

const CHARTS_REFERENCE = readFileSync(
  new URL("../../mcp/skills/atlas/references/charts.md", import.meta.url),
  "utf8",
);

test("DG-554: every YAML example in the charts skill reference is a valid chart; every diagnostic code it names exists", () => {
  const examples = [
    ...CHARTS_REFERENCE.matchAll(/```yaml\n([\s\S]*?)```/g),
  ].map((match) => match[1]);
  assert.ok(examples.length >= 4, `${examples.length} examples`);
  const forms = new Set();
  for (const example of examples) {
    const loaded = loadChart(example);
    assert.deepEqual(loaded.diagnostics, [], example);
    forms.add(loaded.chart.form);
  }
  // A drawn and a card example at least.
  assert.ok(forms.has("line"));
  assert.ok(forms.has("target-bullet"));
  const codes = new Set([
    ...CHART_DIAGNOSTIC_CODES,
    ...CHART_CARD_DIAGNOSTIC_CODES,
  ]);
  const named = [
    ...CHARTS_REFERENCE.matchAll(/^\| `([a-z-]+)`(?:, `([a-z-]+)`)?/gm),
  ]
    .flatMap((match) => [match[1], match[2]])
    .filter(Boolean);
  assert.ok(named.length >= 10, `${named.length} codes`);
  for (const code of named) assert.ok(codes.has(code), code);
});

test("DG-562: the operations example in the charts skill reference applies to the reference's own charts", () => {
  const [example, data, ...others] = [
    ...CHARTS_REFERENCE.matchAll(/```json\n([\s\S]*?)```/g),
  ]
    .map((match) => JSON.parse(match[1]))
    .filter((value) => value.operations);
  assert.deepEqual(others, []);
  assert.equal(example.verb, "write");
  assert.equal(data.verb, "write");
  const drawn = [...CHARTS_REFERENCE.matchAll(/```yaml\n([\s\S]*?)```/g)]
    .map((match) => match[1])
    .filter((text) => loadChart(text).chart.parts[0].kind !== "card");
  assert.ok(drawn.length >= 2, `${drawn.length} drawn examples`);
  for (const text of drawn) {
    const answer = applyChartOperations(text, example.operations);
    assert.equal(answer.ok, true, JSON.stringify(answer));
    const { chart, diagnostics } = loadChart(answer.text);
    assert.deepEqual(diagnostics, []);
    assert.equal(chart.steps.at(-1).state.focus, "why");
    assert.ok(chart.parts.some((part) => part.id === "why"));
  }
  // DG-559: the data example is written for the first of them, regions by month.
  const next = applyChartOperations(drawn[0], data.operations);
  assert.equal(next.ok, true, JSON.stringify(next));
  const { chart, diagnostics } = loadChart(next.text);
  assert.deepEqual(diagnostics, []);
  assert.equal(
    chart.data.rows.length,
    loadChart(drawn[0]).chart.data.rows.length + data.operations[0].rows.length,
  );
  assert.ok(chart.data.columns.at(-1).formula);
  assert.deepEqual(chart.encoding.y, [data.operations.at(-1).column]);
});

test("DG-554: read answers the chart's exact text with its etag and head; another person's chart is not-found", async () => {
  const { call, chart, first, tag, stranger } = await chartWorld();
  const answer = await call({ verb: "read", documentId: chart });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.text, STARTER);
  assert.equal(answer.value.etag, tag(first));
  assert.equal(answer.value.headRevisionId, first);
  assert.equal(answer.value.source, "head");
  assert.deepEqual(answer.value.document, {
    id: chart,
    kind: "chart",
    title: "On-time delivery",
  });
  const hidden = await call({ verb: "read", documentId: chart }, stranger);
  assert.equal(hidden.ok, false);
  assert.equal(hidden.value.code, "not-found");
  const unknown = await call({ verb: "read", documentId: ID(699) });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.value.code, "not-found");
});

test("DG-554: a person who reads only a chart's publication reads that revision, and no other", async () => {
  const { call, chart, first, stranger, published } = await chartWorld();
  published.set(chart, {
    document: { id: chart, kind: "chart", title: "On-time delivery" },
    publication: { id: ID(960), revisionId: first },
    snapshot: { root: { yaml: STARTER } },
  });
  const answer = await call({ verb: "read", documentId: chart }, stranger);
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.text, STARTER);
  assert.deepEqual(
    [answer.value.source, answer.value.etag, answer.value.revisionId],
    ["publication", null, first],
  );
  const named = await call(
    { verb: "read", documentId: chart, revisionId: first },
    stranger,
  );
  assert.deepEqual([named.ok, named.value.code], [false, "not-found"]);
});

/** A table whose texts need quoting, with a formula-like text, an empty cell and a computed column. */
const TABLE = `chart: 1
title: Orders
form: bars
data:
  columns:
    - { key: team, label: Team, type: text }
    - { key: orders, label: "Orders, all", type: number, unit: pcs }
    - { key: twice, label: Twice, type: number, formula: 'IF(ISBLANK({orders}), "", {orders} * 2)' }
  rows:
    - ["North, east", 4]
    - ["=1+1", 2.5]
    - ["South", null]
encoding: { x: team, y: orders }
parts:
  - { id: chart, kind: chart, width: full }
`;
const TABLE_CSV = [
  'Team,"Orders, all (pcs)",Twice',
  '"North, east",4,8',
  "'=1+1,2.5,5",
  "South,,",
].join("\r\n");

test("DG-560: read as csv answers the data of exactly the revision asked for, with no text a spreadsheet would run", async () => {
  const { call, chart, first, tag, docs } = await chartWorld();
  const saved = await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    text: TABLE,
    idempotencyKey: ID(801),
  });
  assert.equal(saved.ok, true, JSON.stringify(saved.value));
  const head = docs.get(chart).headRevisionId;
  const answer = await call({ verb: "read", documentId: chart, as: "csv" });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.csv, TABLE_CSV);
  assert.equal("text" in answer.value, false);
  assert.equal(answer.value.revisionId, head);
  const earlier = await call({
    verb: "read",
    documentId: chart,
    revisionId: first,
    as: "csv",
  });
  assert.equal(earlier.value.revisionId, first);
  assert.equal(earlier.value.csv, chartDataCsv(loadChart(STARTER).chart));
  assert.notEqual(earlier.value.csv, TABLE_CSV);
});

test("DG-560: the csv follows the rules of reading the chart: no access, no data; a publication's reader never gets the newer draft", async () => {
  const { call, chart, first, tag, docs, stranger, published } =
    await chartWorld();
  const hidden = await call(
    { verb: "read", documentId: chart, as: "csv" },
    stranger,
  );
  assert.deepEqual([hidden.ok, hidden.value.code], [false, "not-found"]);
  published.set(chart, {
    document: { id: chart, kind: "chart", title: "On-time delivery" },
    publication: { id: ID(960), revisionId: first },
    snapshot: { root: { yaml: STARTER } },
  });
  await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    text: TABLE,
    idempotencyKey: ID(802),
  });
  const draft = docs.get(chart).headRevisionId;
  assert.notEqual(draft, first);
  const answer = await call(
    { verb: "read", documentId: chart, as: "csv" },
    stranger,
  );
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(
    [answer.value.source, answer.value.revisionId, answer.value.csv],
    ["publication", first, chartDataCsv(loadChart(STARTER).chart)],
  );
  for (const revisionId of [draft, first]) {
    const named = await call(
      { verb: "read", documentId: chart, revisionId, as: "csv" },
      stranger,
    );
    assert.deepEqual([named.ok, named.value.code], [false, "not-found"]);
  }
});

test("DG-563: read answers the headlines that fit the data, as the editor offers them; setting one by operation keeps it true", async () => {
  const { call, chart, first, saves, tag } = await chartWorld();
  const answer = await call({ verb: "read", documentId: chart });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.deepEqual(
    answer.value.headlineSuggestions,
    headlineSuggestions(loadChart(STARTER).chart),
  );
  const [suggested] = answer.value.headlineSuggestions;
  assert.equal(suggested.reads, "South fell by 6 pp since Jan 2026");
  const csv = await call({ verb: "read", documentId: chart, as: "csv" });
  assert.equal("headlineSuggestions" in csv.value, false);
  const written = await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [
      { op: "setText", slot: "headline", text: suggested.text },
      { op: "setPanels", panels: { columns: 3 } },
    ],
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  const { chart: next } = loadChart(saves[0]);
  assert.equal(next.text.headline.text, suggested.text);
  assert.equal(next.panels.columns, 3);
});

test("DG-560: a stored text that is no chart has no csv: validation-failed with its problems; as text it is still read", async () => {
  const { call, chart, stranger, published } = await chartWorld();
  published.set(chart, {
    document: { id: chart, kind: "chart", title: "On-time delivery" },
    publication: { id: ID(960), revisionId: ID(7001) },
    snapshot: { root: { yaml: INVALID } },
  });
  const refused = await call(
    { verb: "read", documentId: chart, as: "csv" },
    stranger,
  );
  assert.deepEqual(
    [refused.ok, refused.value.code],
    [false, "validation-failed"],
  );
  assert.equal(refused.value.diagnostics[0].path, "marks[0].value");
  const text = await call({ verb: "read", documentId: chart }, stranger);
  assert.equal(text.value.text, INVALID);
  assert.deepEqual(text.value.headlineSuggestions, []);
});

test("DG-560: a csv past the chart's byte limit is refused with the way out", async () => {
  const { call, chart, stranger, published } = await chartWorld();
  // Ten computed columns over the most rows a chart holds: a small text, a large table.
  const computed = Array.from(
    { length: 10 },
    (_, at) =>
      `    - { key: c${at}, label: C${at}, type: number, formula: 'IF(ISBLANK({orders}), "", {orders} / 7)' }`,
  ).join("\n");
  const yaml = `chart: 1
title: Orders
form: bars
data:
  columns:
    - { key: team, label: Team, type: text }
    - { key: orders, label: Orders, type: number }
${computed}
  rows:
${Array.from({ length: CHART_LIMITS.rows }, (_, at) => `    - ["A team whose name is as long as a whole line of a small table ${at}", ${at + 1}]`).join("\n")}
encoding: { x: team, y: orders }
parts:
  - { id: chart, kind: chart, width: full }
`;
  assert.ok(Buffer.byteLength(yaml) < CHART_LIMITS.bytes);
  published.set(chart, {
    document: { id: chart, kind: "chart", title: "Orders" },
    publication: { id: ID(960), revisionId: ID(7001) },
    snapshot: { root: { yaml } },
  });
  const refused = await call(
    { verb: "read", documentId: chart, as: "csv" },
    stranger,
  );
  assert.deepEqual(
    [refused.ok, refused.value.code],
    [false, "invalid-request"],
    JSON.stringify(refused.value).slice(0, 400),
  );
  assert.match(JSON.stringify(refused.value), /read the chart as text/);
});

test("DG-554: create makes a chart from the default starter under the given title, or from a text; never both", async () => {
  const { call, creates } = await chartWorld();
  const made = await call({
    verb: "create",
    folderId: ID(1),
    title: "Churn by region",
  });
  assert.equal(made.ok, true, JSON.stringify(made.value));
  assert.equal(made.value.valid, true);
  assert.equal(creates.length, 1);
  assert.equal(creates[0].kind, "chart");
  assert.equal(creates[0].schemaVersion, "1");
  assert.deepEqual(creates[0].dependencySelections, []);
  assert.equal(creates[0].folderId, ID(1));
  const stored = loadChart(creates[0].yaml);
  assert.deepEqual(stored.diagnostics, []);
  assert.equal(stored.chart.title, "Churn by region");
  // The starter's data is kept as written.
  assert.deepEqual(stored.chart.data, loadChart(STARTER).chart.data);
  const given = await call({
    verb: "create",
    folderId: ID(1),
    title: "Given",
    text: STARTER,
  });
  assert.equal(given.ok, true, JSON.stringify(given.value));
  assert.equal(creates[1].yaml, STARTER);
  const both = await call({
    verb: "create",
    folderId: ID(1),
    title: "Both",
    text: STARTER,
    starter: "chart-only",
  });
  assert.equal(both.ok, false);
  assert.equal(creates.length, 2);
});

test("DG-554: an invalid chart is refused on create and write with validation-failed and field-level diagnostics; nothing is stored", async () => {
  const { call, chart, first, saves, creates, docs, tag } = await chartWorld();
  const local = loadChart(INVALID).diagnostics;
  assert.ok(local.length > 0);
  assert.ok(local.some((item) => item.path === "marks[0].value"));
  const checked = await call({ verb: "validate", text: INVALID });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.equal(checked.value.valid, false);
  assert.equal(checked.value.diagnosticCount, local.length);
  assert.ok(
    checked.value.diagnostics.some((item) => item.path === "marks[0].value"),
  );
  const created = await call({
    verb: "create",
    folderId: ID(1),
    title: "Bad",
    text: INVALID,
  });
  assert.equal(created.ok, false);
  assert.equal(created.value.code, "validation-failed");
  assert.equal(created.value.valid, false);
  assert.ok(
    created.value.diagnostics.some((item) => item.path === "marks[0].value"),
    JSON.stringify(created.value),
  );
  assert.equal(creates.length, 0);
  const written = await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    text: INVALID,
  });
  assert.equal(written.ok, false);
  assert.equal(written.value.code, "validation-failed");
  assert.ok(
    written.value.diagnostics.some((item) => item.path === "marks[0].value"),
    JSON.stringify(written.value),
  );
  assert.equal(saves.length, 0);
  assert.equal(docs.get(chart).headRevisionId, first);
});

test("DG-561: validate, create and write answer the chart checks; a blocking one still saves as a draft", async () => {
  const { call, chart, first, saves, creates, tag } = await chartWorld();
  // A pie with a negative value: the pie-negative check blocks it.
  const pie = JSON.stringify({
    chart: 1,
    title: "Signed pie",
    form: "pie",
    data: {
      columns: [
        { key: "k", label: "Name", type: "text" },
        { key: "v", label: "Value", type: "number" },
      ],
      rows: [
        ["Alpha", 3],
        ["Beta", -5],
      ],
    },
    encoding: { x: "k", y: "v" },
    text: {
      headline: { text: "Beta leads" },
      source: { text: "Source: sample data." },
    },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });
  const checked = await call({ verb: "validate", text: pie });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.equal(checked.value.valid, true);
  const blocking = checked.value.checks.results.filter(
    (result) => result.severity === "blocking",
  );
  assert.deepEqual(
    blocking.map(({ id }) => id),
    ["pie-negative"],
  );
  assert.equal(blocking[0].route.view, "chart");
  assert.equal(typeof blocking[0].message, "string");
  // The colour checks ran against the theme's palette: they are not listed as not run.
  const notRun = checked.value.checks.notRun.map((entry) => entry.id);
  assert.ok(!notRun.includes("colours-distinct"), JSON.stringify(notRun));
  assert.ok(!notRun.includes("colours-colour-blind"), JSON.stringify(notRun));
  // An invalid text has diagnostics, never checks.
  const invalid = await call({ verb: "validate", text: INVALID });
  assert.equal(invalid.value.checks, undefined);
  // The draft is created and saved all the same: only publishing refuses it.
  const created = await call({
    verb: "create",
    folderId: ID(1),
    title: "Signed pie",
    text: pie,
  });
  assert.equal(created.ok, true, JSON.stringify(created.value));
  assert.deepEqual(
    created.value.checks.results
      .filter((result) => result.severity === "blocking")
      .map(({ id }) => id),
    ["pie-negative"],
  );
  assert.equal(creates.length, 1);
  const written = await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    text: pie,
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.ok(
    written.value.checks.results.some((result) => result.id === "pie-negative"),
  );
  assert.equal(saves.length, 1);
});

test("DG-554: a text past the byte limit is refused before any service is called", async () => {
  const { call, creates } = await chartWorld();
  const big = `${STARTER}# ${"x".repeat(CHART_LIMITS.bytes)}\n`;
  const answer = await call({
    verb: "create",
    folderId: ID(1),
    title: "Big",
    text: big,
  });
  assert.equal(answer.ok, false, JSON.stringify(answer.value).slice(0, 300));
  assert.equal(creates.length, 0);
});

test("DG-554: write saves a valid text; a dry run and an unchanged text save nothing; an old etag names the live revision; a repeat replays one revision", async () => {
  const { call, chart, first, saves, docs, tag } = await chartWorld();
  const changed = STARTER.replace("label: Target", "label: Goal");
  assert.deepEqual(loadChart(changed).diagnostics, []);
  const base = {
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
  };
  const dry = await call({ ...base, text: changed, dryRun: true });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.equal(dry.value.dryRun, true);
  assert.equal(dry.value.valid, true);
  const same = await call({ ...base, text: STARTER });
  assert.equal(same.ok, true, JSON.stringify(same.value));
  assert.equal(same.value.unchanged, true);
  assert.equal(same.value.revisionId, first);
  assert.equal(saves.length, 0);
  const written = await call({ ...base, text: changed });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.match(written.value.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.deepEqual(saves, [changed]);
  const live = docs.get(chart).headRevisionId;
  assert.notEqual(live, first);
  assert.equal(written.value.etag, tag(live));
  assert.equal(written.value.revision.yaml, undefined);
  const stale = await call({ ...base, text: `${changed}# later\n` });
  assert.equal(stale.ok, false);
  assert.equal(stale.value.code, "precondition-failed");
  assert.equal(stale.value.currentRevisionId, live);
  assert.equal(saves.length, 1);
  const invented = await call({
    ...base,
    etag: tag(live),
    expectedRevisionId: ID(9999),
    text: `${changed}# later\n`,
  });
  assert.equal(invented.ok, false);
  assert.equal(invented.value.code, "conflict");
  assert.equal(invented.value.currentRevisionId, live);
  const once = {
    verb: "write",
    documentId: chart,
    etag: tag(live),
    expectedRevisionId: live,
    text: `${changed}# once\n`,
    idempotencyKey: "0f8fad5b-d9cb-469f-a165-70867728950f",
  };
  const firstTry = await call(once);
  assert.equal(firstTry.ok, true, JSON.stringify(firstTry.value));
  const again = await call(once);
  assert.equal(again.ok, true, JSON.stringify(again.value));
  assert.equal(again.value.replayed, true);
  assert.equal(saves.length, 2);
});

test("write passes the review base on: the same text on another base is a new revision, on the same base nothing", async () => {
  const { call, chart, first, saves, bases, docs, tag } = await chartWorld();
  const publication = ID(8001);
  const write = (args) => {
    const head = docs.get(chart).headRevisionId;
    return call({
      verb: "write",
      documentId: chart,
      etag: tag(head),
      expectedRevisionId: head,
      text: STARTER,
      ...args,
    });
  };
  // What a refused proposal_submit asks for: the chart as it is, on the
  // current publication.
  const rebased = await write({ reviewBasePublicationId: publication });
  assert.equal(rebased.ok, true, JSON.stringify(rebased.value));
  assert.equal(rebased.value.unchanged, undefined);
  const second = docs.get(chart).headRevisionId;
  assert.notEqual(second, first);
  assert.deepEqual(saves, [STARTER]);
  assert.equal(bases.get(second), publication);
  for (const args of [{ reviewBasePublicationId: publication }, {}]) {
    const same = await write(args);
    assert.equal(same.ok, true, JSON.stringify(same.value));
    assert.equal(same.value.unchanged, true);
    assert.equal(same.value.revisionId, second);
  }
  assert.equal(saves.length, 1);
  // Omitted with a changed text, the base is the replaced revision's.
  const changed = await write({
    text: STARTER.replace("label: Target", "label: Goal"),
  });
  assert.equal(changed.ok, true, JSON.stringify(changed.value));
  assert.equal(bases.get(docs.get(chart).headRevisionId), publication);
});

test("DG-554: the diagram and Markdown tools refuse a chart, naming the chart tool", async () => {
  const { refuseChartKind } =
    await import("../../server/managed/mcp/documents.mjs");
  const { CHART_FILE, CHART_HINT } =
    await import("../../server/managed/mcp/errors.mjs");
  assert.throws(
    () => refuseChartKind("chart"),
    (error) => error?.instead === CHART_FILE && error?.hint === CHART_HINT,
  );
  for (const kind of ["diagram", "doc", "whiteboard", undefined])
    assert.doesNotThrow(() => refuseChartKind(kind), String(kind));
  assert.match(CHART_HINT, /The chart tool/);
  assert.match(CHART_HINT, /charts/);
});

test("DG-562: write takes operations on the replaced revision; a dry run stores nothing, comments stay", async () => {
  const { call, chart, first, saves, docs, tag } = await chartWorld();
  const base = {
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [
      { op: "addPart", part: { kind: "text", id: "why", text: "So" }, row: 1 },
      { op: "addStep", step: { id: "look", title: "Look", focus: "why" } },
      { op: "setText", slot: "subheader", show: false },
      { op: "setPart", id: "why", set: { phone: "hide" } },
    ],
  };
  const dry = await call({ ...base, dryRun: true });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.equal(dry.value.dryRun, true);
  assert.equal(dry.value.valid, true);
  assert.equal(docs.get(chart).headRevisionId, first);
  const written = await call(base);
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.equal(saves.length, 1);
  const yaml = saves[0];
  const { chart: next } = loadChart(yaml);
  assert.deepEqual(
    next.parts.map((part) => part.id),
    ["chart", "why"],
  );
  assert.equal(next.parts[1].phone, "hide");
  assert.equal(next.steps.at(-1).state.focus, "why");
  assert.equal(next.text.subheader.show, false);
  assert.ok(yaml.includes("    - [2026-01, North, 91]\n"));
});

test("DG-562: an operation that cannot be applied is invalid-request naming it, and nothing is stored", async () => {
  const { call, chart, first, saves, tag } = await chartWorld();
  const base = {
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
  };
  const refused = await call({
    ...base,
    operations: [
      { op: "setText", slot: "note", text: "x" },
      { op: "removePart", id: "chart" },
    ],
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.value.code, "invalid-request");
  assert.equal(refused.value.operation.index, 1);
  assert.equal(refused.value.operation.op, "removePart");
  assert.equal(refused.value.operation.reason, "invalid");
  assert.equal(refused.value.operation.diagnostics[0].code, "bad-parts");
  for (const extra of [
    {},
    { text: STARTER, operations: [{ op: "removeStep", id: "step-target" }] },
  ]) {
    const answer = await call({ ...base, ...extra });
    assert.equal(answer.ok, false);
    assert.equal(answer.value.code, "invalid-request");
    assert.match(
      JSON.stringify(answer.value),
      /exactly one of text or operations/,
    );
  }
  assert.equal(saves.length, 0);
});

test("DG-562: contract lists the operations with their arguments and the maximum, within the answer budget", async () => {
  const { call, tools } = await chartWorld();
  const { value } = await call({ verb: "contract" });
  assert.deepEqual(value.operations, CHART_OPERATION_ARGUMENTS);
  assert.equal(value.limits.operations, CHART_OPERATIONS_MAX);
  assert.ok(
    answerBytes(value) <= MCP_BUDGETS.guideSectionBytes,
    `${answerBytes(value)} bytes`,
  );
  // Every argument an operation takes is in the tool's input schema.
  const { items } = tools.find((tool) => tool.name === "chart").inputSchema
    .properties.operations;
  const named = new Set(Object.values(CHART_OPERATION_ARGUMENTS).flat());
  assert.deepEqual(
    Object.keys(items.properties)
      .filter((key) => key !== "op")
      .sort(),
    [...named].sort(),
  );
});

test("DG-559: write sets data, a computed column, roles and the language; the rows it left alone stay", async () => {
  const { call, chart, first, saves, tag } = await chartWorld();
  const { columns, rows } = loadChart(STARTER).chart.data;
  const number = columns.find((item) => item.type === "number").key;
  const answer = await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [
      { op: "setCell", row: 0, column: number, value: null },
      { op: "setCell", row: 1, column: number, value: 12.5 },
      { op: "setCell", row: 1, column: columns[1].key, value: "North" },
      { op: "addRows", rows: [["2027-01", "North", 99]] },
      {
        op: "addColumn",
        column: "gap",
        set: { formula: `IF(ISBLANK({${number}}), "", {${number}} - 90)` },
      },
      { op: "setRole", column: "gap", role: "y", on: true },
      { op: "setRole", column: number, role: "y", on: false },
      { op: "setLanguage", language: "de" },
      { op: "setLanguage", language: null },
      { op: "setLanguage", language: "fr" },
    ],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const next = loadChart(saves[0]).chart;
  assert.equal(next.data.rows.length, rows.length + 1);
  assert.equal(next.data.rows[0][2], null);
  assert.equal(next.data.rows.at(-1).at(-1), 9);
  assert.deepEqual(next.encoding.y, ["gap"]);
  assert.equal(next.language, "fr");
});

test("DG-559: data past a limit is refused with the limit in plain words, and nothing is stored", async () => {
  const { call, chart, first, saves, tag } = await chartWorld();
  const answer = await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [
      {
        op: "setData",
        rows: Array.from({ length: CHART_LIMITS.rows + 1 }, () => [
          "2026-01",
          "North",
          1,
        ]),
      },
    ],
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.value.code, "invalid-request");
  assert.equal(answer.value.operation.reason, "too-large");
  assert.match(answer.value.operation.message, /5,001 rows.*at most 5,000/);
  assert.equal(saves.length, 0);
});

test("DG-559: contract answers the languages, the formats and the functions of a formula", async () => {
  const { call } = await chartWorld();
  const { value } = await call({ verb: "contract" });
  assert.deepEqual(value.languages, [...CHART_LANGUAGES]);
  assert.deepEqual(value.formats, {
    number: [...NUMBER_FORMATS],
    date: [...DATE_FORMATS],
    decimals: FORMAT_DECIMALS,
  });
  // DG-596 (M7): the names of the formula language's functions a chart may use, in its order;
  // guide verb formulas gives their signatures and meanings.
  assert.deepEqual(
    value.formulaFunctions,
    CHART_FORMULA_FUNCTIONS.map(({ name }) => name),
  );
  assert.deepEqual(
    value.formulaFunctions,
    FORMULA_FUNCTIONS.filter((fn) => fn.availableIn.includes("chart")).map(
      (fn) => fn.name,
    ),
  );
  for (const name of ["SUM", "ALLROWS", "RUNNING", "PREVIOUS", "FIRSTVALUE"])
    assert.ok(value.formulaFunctions.includes(name), name);
});

test("DG-596 M7: addColumn and setColumn take a formula of the language; an old one is refused with old-formula-syntax and its conversion", async () => {
  const { call, chart, first, saves, tag } = await chartWorld();
  const { columns } = loadChart(STARTER).chart.data;
  const number = columns.find((item) => item.type === "number").key;
  const base = {
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
  };
  for (const op of [
    {
      op: "addColumn",
      column: "share",
      set: { formula: `${number} / total(${number}) * 100` },
    },
    { op: "addColumn", column: "gap", set: { formula: `${number} - 90` } },
  ]) {
    const old = op.set.formula;
    const refused = await call({
      ...base,
      operations: [{ op: "setText", slot: "note", text: "x" }, op],
    });
    assert.equal(refused.ok, false, old);
    assert.equal(refused.value.code, "invalid-request", old);
    assert.equal(refused.value.operation.index, 1, old);
    assert.equal(refused.value.operation.op, "addColumn", old);
    assert.equal(refused.value.operation.reason, "old-formula-syntax", old);
    assert.equal(
      refused.value.operation.suggestion,
      convertChartFormula(old).formula,
      old,
    );
    assert.ok(refused.value.operation.suggestion.includes(`{${number}}`), old);
    assert.doesNotMatch(refused.value.operation.message, /Read as an old/);
  }
  assert.equal(saves.length, 0);
  // setColumn on a computed column: the same refusal.
  const made = await call({
    ...base,
    operations: [
      {
        op: "addColumn",
        column: "gap",
        set: { formula: `{${number}} - 90` },
      },
    ],
  });
  assert.equal(made.ok, true, JSON.stringify(made.value));
  assert.equal(saves.length, 1);
  assert.equal(
    loadChart(saves[0]).chart.data.columns.at(-1).formula,
    `{${number}} - 90`,
  );
  const next = made.value.revision.id;
  const again = await call({
    ...base,
    etag: tag(next),
    expectedRevisionId: next,
    operations: [
      {
        op: "setColumn",
        column: "gap",
        set: { formula: `round(${number}, 1)` },
      },
    ],
  });
  assert.equal(again.ok, false);
  assert.equal(again.value.operation.reason, "old-formula-syntax");
  assert.equal(
    again.value.operation.suggestion,
    convertChartFormula(`round(${number}, 1)`).formula,
  );
  assert.equal(saves.length, 1);
  // The suggestion is taken as it is.
  const taken = await call({
    ...base,
    etag: tag(next),
    expectedRevisionId: next,
    operations: [
      {
        op: "setColumn",
        column: "gap",
        set: { formula: again.value.operation.suggestion },
      },
    ],
  });
  assert.equal(taken.ok, true, JSON.stringify(taken.value));
  assert.equal(
    loadChart(saves[1]).chart.data.columns.at(-1).formula,
    `ROUND({${number}}, 1)`,
  );
  // A formula neither language reads is the format's refusal, without a suggestion.
  const broken = await call({
    ...base,
    etag: tag(next),
    expectedRevisionId: next,
    operations: [
      { op: "setColumn", column: "gap", set: { formula: `{${number}} +` } },
    ],
  });
  assert.equal(broken.ok, false);
  assert.notEqual(broken.value.operation?.reason, "old-formula-syntax");
  assert.equal(broken.value.operation?.suggestion, undefined);
});

test("DG-596 M7: a whole text holding an old-language formula is saved, with an old-formula-syntax warning carrying its conversion", async () => {
  const { call, chart, first, saves, tag, docs } = await chartWorld();
  const read = loadChart(STARTER).chart;
  const number = read.data.columns.find((item) => item.type === "number").key;
  const text = serializeChart({
    ...read,
    data: {
      ...read.data,
      columns: [
        ...read.data.columns,
        {
          key: "gap",
          label: "Gap",
          type: "number",
          formula: `${number} - 90`,
        },
      ],
      rows: read.data.rows.map((row) => [...row, null]),
    },
  });
  const warned = (value) => {
    assert.equal(value.valid, true, JSON.stringify(value));
    const [warning, ...rest] = value.diagnostics.filter(
      (item) => item.code === "old-formula-syntax",
    );
    assert.equal(rest.length, 0);
    assert.equal(warning.severity, "warning");
    assert.match(warning.path, /^data\.columns\[\d+\]\.formula$/);
    assert.equal(warning.suggestion, `{${number}} - 90`);
    assert.equal(value.diagnosticCount, value.diagnostics.length);
  };
  const checked = await call({ verb: "validate", text });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  warned(checked.value);
  const made = await call({
    verb: "create",
    folderId: ID(1),
    title: "Old",
    text,
  });
  assert.equal(made.ok, true, JSON.stringify(made.value));
  warned(made.value);
  const written = await call({
    verb: "write",
    documentId: chart,
    etag: tag(first),
    expectedRevisionId: first,
    text,
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  warned(written.value);
  assert.equal(saves.length, 1);
  // The stored text is the text sent: the warning is never stored.
  assert.equal(saves[0], text);
  // An operations write on a chart still holding the old formula carries the warning too, and
  // the old formula is kept as it was.
  const head = docs.get(chart).headRevisionId;
  const operated = await call({
    verb: "write",
    documentId: chart,
    etag: tag(head),
    expectedRevisionId: head,
    operations: [{ op: "setText", slot: "subheader", show: false }],
  });
  assert.equal(operated.ok, true, JSON.stringify(operated.value));
  warned(operated.value);
  assert.equal(saves.length, 2);
  assert.match(saves[1], new RegExp(`formula: ${number} - 90`));
  // An old formula whose conversion the column's own rules refuse (its own result) gets the
  // warning with no suggestion. No chart that loads holds one (the old checker refuses it as
  // well), so the warning is asked of the chart object itself.
  const [unsuggested, ...others] = chartFormulaWarnings({
    data: {
      columns: [
        ...read.data.columns,
        { key: "gap", label: "Gap", type: "number", formula: "gap - 90" },
      ],
    },
  });
  assert.equal(others.length, 0);
  assert.equal(unsuggested.code, "old-formula-syntax");
  assert.equal(unsuggested.severity, "warning");
  assert.equal("suggestion" in unsuggested, false);
  assert.doesNotMatch(unsuggested.message, /\(suggestion\)/);
  // A formula of the language draws no such warning.
  const clean = await call({
    verb: "validate",
    text: text.replace(`${number} - 90`, `{${number}} - 90`),
  });
  assert.equal(clean.ok, true, JSON.stringify(clean.value));
  assert.deepEqual(
    clean.value.diagnostics.filter(
      (item) => item.code === "old-formula-syntax",
    ),
    [],
  );
});

/** A document others can own charts in: in Public or outside it. */
const parentIn = (docs, id, folderId) =>
  docs.set(id, {
    id,
    kind: "markdown",
    title: "Report",
    folderId,
    visibility: "shared",
    headRevisionId: ID(699),
  });

test("DG-574: create with parentDocumentId makes the chart in that document; a folder beside it is refused; read names the document", async () => {
  const { call, creates, docs } = await chartWorld();
  const parent = ID(690);
  parentIn(docs, parent, ID(1));
  const made = await call({
    verb: "create",
    parentDocumentId: parent,
    title: "In the report",
  });
  assert.equal(made.ok, true, JSON.stringify(made.value));
  assert.equal(creates[0].parentDocumentId, parent);
  assert.equal("folderId" in creates[0], false);
  assert.equal(made.value.document.parentDocumentId, parent);
  const read = await call({
    verb: "read",
    documentId: made.value.document.id,
  });
  assert.equal(read.value.document.parentDocumentId, parent);
  const both = await call({
    verb: "create",
    parentDocumentId: parent,
    folderId: ID(1),
    title: "Twice",
  });
  assert.equal(both.ok, false);
  assert.equal(both.value.code, "invalid-request");
  assert.match(JSON.stringify(both.value), /at most one of folderId or/);
  assert.equal(creates.length, 1);
});

test("DG-574: local-copy copies the head, a named revision or the publication a person reads; a repeat makes no second chart", async () => {
  const { call, chart, first, docs, append, localCopies, published } =
    await chartWorld();
  const parent = ID(690);
  parentIn(docs, parent, ID(1));
  const head = append(chart, STARTER.replace("title:", "title: "));
  const args = {
    verb: "local-copy",
    documentId: chart,
    parentDocumentId: parent,
    idempotencyKey: ID(900),
  };
  const copied = await call(args);
  assert.equal(copied.ok, true, JSON.stringify(copied.value));
  assert.equal(copied.value.document.parentDocumentId, parent);
  assert.equal(copied.value.revisionId, copied.value.document.headRevisionId);
  assert.equal(typeof copied.value.etag, "string");
  assert.equal(localCopies[0].revisionId, head);
  const again = await call(args);
  assert.equal(again.value.document.id, copied.value.document.id);
  assert.equal(localCopies.length, 1);

  const older = await call({
    verb: "local-copy",
    documentId: chart,
    parentDocumentId: parent,
    revisionId: first,
  });
  assert.equal(older.ok, true, JSON.stringify(older.value));
  assert.equal(localCopies[1].revisionId, first);

  // A chart read only as its publication: that revision, and no other.
  const shared = ID(680);
  published.set(shared, {
    document: { id: shared, kind: "chart", title: "Shared" },
    publication: { id: ID(681), revisionId: first },
    snapshot: { root: { yaml: STARTER } },
  });
  const fromPublication = await call({
    verb: "local-copy",
    documentId: shared,
    parentDocumentId: parent,
  });
  assert.equal(fromPublication.ok, true, JSON.stringify(fromPublication.value));
  assert.equal(localCopies[2].revisionId, first);
});

test("DG-574: move-to-library needs the etag, answers the new one, and a refusal says what to do", async () => {
  const { call, chart, first, docs, append, tag } = await chartWorld();
  const owned = ID(691);
  const head = append(owned, STARTER, "Owned", { parentDocumentId: ID(690) });
  const bare = await call({ verb: "move-to-library", documentId: owned });
  assert.equal(bare.ok, false);
  assert.equal(bare.value.code, "invalid-request");
  const stale = await call({
    verb: "move-to-library",
    documentId: owned,
    etag: '"old"',
  });
  assert.equal(stale.value.code, "precondition-failed");
  assert.equal(docs.get(owned).parentDocumentId, ID(690));
  const moved = await call({
    verb: "move-to-library",
    documentId: owned,
    etag: tag(head),
  });
  assert.equal(moved.ok, true, JSON.stringify(moved.value));
  assert.equal(moved.value.etag, '"moved"');
  assert.equal("parentDocumentId" in moved.value.document, false);
  const refused = await call({
    verb: "move-to-library",
    documentId: chart,
    etag: tag(first),
  });
  assert.equal(refused.value.code, "conflict");
  assert.equal(refused.value.error, "This chart is in the library already.");
});

test("DG-574: in Public a document's chart is made, copied in, changed and moved only with editLive", async () => {
  const { call, chart, docs, append, tag, creates, localCopies, saves } =
    await chartWorld();
  const parent = ID(690);
  const owned = ID(691);
  parentIn(docs, parent, PUBLIC_FOLDER);
  const head = append(owned, STARTER, "Owned", {
    folderId: PUBLIC_FOLDER,
    parentDocumentId: parent,
  });
  const write = {
    verb: "write",
    documentId: owned,
    etag: tag(head),
    expectedRevisionId: head,
    text: CHART_STARTERS["figures-above"],
  };
  const changes = [
    { verb: "create", parentDocumentId: parent, title: "New" },
    { verb: "local-copy", documentId: chart, parentDocumentId: parent },
    write,
    { verb: "move-to-library", documentId: owned, etag: tag(head) },
  ];
  for (const args of changes) {
    const refused = await call(args);
    assert.equal(refused.ok, false, args.verb);
    assert.equal(refused.value.code, "conflict", args.verb);
    assert.equal(refused.value.reason, "public-live-edit-required", args.verb);
  }
  assert.deepEqual([creates, localCopies, saves], [[], [], []]);
  assert.equal(docs.get(owned).parentDocumentId, parent);
  // The advice for a change of the chart is the document's copy, not the chart's.
  const advice = await call(write);
  assert.match(advice.value.hint, /verb local-copy/);
  const check = await call({ ...write, dryRun: true });
  assert.equal(check.ok, true, JSON.stringify(check.value));
  assert.deepEqual(saves, []);

  for (const args of changes.filter((change) => change !== write)) {
    const live = await call({ ...args, editLive: true });
    assert.equal(live.ok, true, JSON.stringify(live.value));
    assert.equal(live.value.live, true, args.verb);
  }
});

// ── DG-593: a chart that reads a table ──────────────────────────────────────

const TABLE_CHART = `chart: 1
title: Orders
form: line
data:
  table:
    ref: ws/3f0c2a52-6f0e-4b52-9b0d-2f3a7c1e9d10
    columns:
      - { key: month, type: date, label: Month }
      - { key: region, type: text, label: Region }
      - { key: orders, type: number, label: Orders }
      - { key: twice, type: number, label: Twice, formula: "{orders} * 2" }
encoding: { x: month, y: orders, series: region }
parts: [{ id: chart, kind: chart }]
`;

/** What `chartRows` answers with rows, as the table row services shape it. */
const rowsAnswer = (rows, more = {}) => ({
  status: "rows",
  table: {
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "region", label: "Region", type: "text" },
      { key: "orders", label: "Orders", type: "number" },
    ],
    views: [],
  },
  rows: rows.map(([month, region, orders]) => ({
    cells: { month, region, orders },
  })),
  people: {},
  linkedColumns: {},
  personOrigins: { month: "none", region: "none", orders: "none" },
  hiddenColumns: [],
  closedLinks: [],
  leftOut: [],
  leavesForReaders: [],
  rowsVersion: 0,
  ...more,
});
const TABLE_ROWS = [
  ["2026-01-01", "North", 11],
  ["2026-02-01", "North", 12],
];

/** A world whose one chart reads a table, with `chartRows` answering `answer()`. */
async function tableWorld(answer) {
  const asked = [];
  const world = await chartWorld({
    tableRows: {
      chartRows: async (input) => {
        asked.push(input);
        return answer();
      },
    },
  });
  const revisionId = world.append(world.chart, TABLE_CHART);
  const read = (more = {}) =>
    world.call({ verb: "read", documentId: world.chart, ...more });
  return { ...world, asked, read, revisionId };
}

test("DG-593: a chart with its own rows is read as before and asks for no table", async () => {
  const asked = [];
  const { call, chart } = await chartWorld({
    tableRows: { chartRows: async (input) => asked.push(input) },
  });
  const text = await call({ verb: "read", documentId: chart });
  const csv = await call({ verb: "read", documentId: chart, as: "csv" });
  assert.deepEqual(Object.keys(text.value), [
    "verb",
    "document",
    "source",
    "etag",
    "revisionId",
    "headRevisionId",
    "text",
    "headlineSuggestions",
  ]);
  assert.equal(csv.value.csv, chartDataCsv(loadChart(STARTER).chart));
  assert.equal("tableData" in csv.value, false);
  assert.deepEqual(asked, []);
});

test("DG-593: read answers the definition and the rows of the caller's table", async () => {
  const { read, asked, chart, revisionId } = await tableWorld(() =>
    rowsAnswer(TABLE_ROWS),
  );
  const answer = await read();
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  assert.equal(answer.value.text, TABLE_CHART);
  assert.deepEqual(answer.value.csv.split("\r\n"), [
    "Month,Region,Orders,Twice",
    "2026-01-01,North,11,22",
    "2026-02-01,North,12,24",
  ]);
  assert.deepEqual(answer.value.tableData, {
    status: "rows",
    state: "ready",
    diagnosticCount: 0,
    diagnostics: [],
    rowCount: 2,
  });
  // The one read of a chart's table, of the version that was read.
  assert.deepEqual(Object.keys(asked[0]).sort(), [
    "actor",
    "documentId",
    "revisionId",
  ]);
  assert.equal(asked[0].documentId, chart);
  assert.equal(asked[0].revisionId, revisionId);
  const csv = await read({ as: "csv" });
  assert.equal(csv.value.csv, answer.value.csv);
  assert.equal("text" in csv.value, false);
});

test("DG-593: a warning about the rows arrives as words", async () => {
  const { read } = await tableWorld(() =>
    rowsAnswer(TABLE_ROWS, { leavesForReaders: ["orders"] }),
  );
  const { value } = await read();
  assert.equal(value.tableData.diagnosticCount, 1);
  assert.equal(
    value.tableData.diagnostics[0].message,
    "Readers of the published version will not get Orders.",
  );
  assert.match(value.csv, /2026-01-01,North,11/);
});

test("DG-593: a column hidden from the caller is not in the answer", async () => {
  const { read } = await tableWorld(() =>
    rowsAnswer(TABLE_ROWS, { hiddenColumns: ["orders"] }),
  );
  const { value } = await read();
  assert.equal("csv" in value, false, JSON.stringify(value));
  assert.equal(value.tableData.state, "closed");
  assert.match(value.tableData.message, /cannot be drawn as this chart/);
  assert.match(value.tableData.diagnostics[0].message, /closed to you/);
});

test("DG-593: without the table the answer is the same for a closed and a missing one", async () => {
  const answers = [];
  for (const reason of ["closed", "missing"]) {
    const { read } = await tableWorld(() => ({
      status: "unavailable",
      // Nothing beside the status may reach the caller.
      tableName: `Payroll ${reason}`,
      rowCount: reason === "closed" ? 41 : 0,
    }));
    const text = await read();
    const csv = await read({ as: "csv" });
    assert.equal(text.ok, true, JSON.stringify(text.value));
    assert.deepEqual(text.value.tableData, {
      status: "unavailable",
      message: "The rows of this chart cannot be shown to you.",
    });
    assert.deepEqual(csv.value.tableData, text.value.tableData);
    assert.equal("csv" in text.value || "csv" in csv.value, false);
    assert.doesNotMatch(JSON.stringify([text, csv]), /Payroll|rowCount/);
    answers.push(JSON.stringify([text, csv]));
  }
  assert.equal(answers[0], answers[1]);
});

test("DG-593: without the table read answers the published version and says so", async () => {
  const publishedId = ID(660);
  const { read, published } = await tableWorld(() => ({
    status: "published",
    documentId: publishedId,
    publicationId: ID(661),
  }));
  published.set(publishedId, {
    document: { id: publishedId, kind: "chart", title: "Orders" },
    publication: { id: ID(661), revisionId: ID(662) },
    snapshot: { root: { yaml: STARTER } },
  });
  const { value } = await read();
  assert.equal(value.text, TABLE_CHART);
  assert.equal(value.csv, chartDataCsv(loadChart(STARTER).chart));
  assert.equal(value.tableData.status, "published");
  assert.match(value.tableData.message, /^Published version: /);
  assert.equal(value.tableData.publicationId, ID(661));
  assert.equal(value.tableData.text, STARTER);
});

// A quote is doubled in CSV: rows within the chart's own text limit, past it as CSV.
const LARGE_AS_CSV = `chart: 1
title: Orders
form: line
data:
  columns:
    - { key: month, type: date, label: Month }
    - { key: region, type: text, label: Region }
    - { key: orders, type: number, label: Orders }
  rows:
${Array.from({ length: 3000 }, (_, day) => `    - [${new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10)}, '${'"'.repeat(200)}', ${day}]`).join("\n")}
encoding: { x: month, y: orders, series: region }
parts: [{ id: chart, kind: chart }]
`;

/** A world where the caller gets the published version, whose own text is `yaml`. */
async function publishedWorld(yaml) {
  const publishedId = ID(660);
  const world = await tableWorld(() => ({
    status: "published",
    documentId: publishedId,
    publicationId: ID(661),
  }));
  world.published.set(publishedId, {
    document: { id: publishedId, kind: "chart", title: "Orders" },
    publication: { id: ID(661), revisionId: ID(662) },
    snapshot: { root: { yaml } },
  });
  return world;
}

test("DG-593: published rows too large as CSV say both that they are published and why there are none", async () => {
  assert.ok(Buffer.byteLength(LARGE_AS_CSV) < 1_000_000);
  const { read } = await publishedWorld(LARGE_AS_CSV);
  const { value } = await read();
  assert.equal("csv" in value, false);
  assert.equal(value.tableData.status, "published");
  assert.equal(value.tableData.cut, true);
  assert.equal(value.tableData.rowCount, 3000);
  assert.match(value.tableData.message, /^Published version: /);
  assert.match(value.tableData.message, /none of them are in this answer/);
});

test("DG-593: as csv the published version's text is not sent", async () => {
  const { read } = await publishedWorld(STARTER);
  const { value } = await read({ as: "csv" });
  assert.equal(value.csv, chartDataCsv(loadChart(STARTER).chart));
  assert.equal("text" in value, false);
  assert.equal("text" in value.tableData, false);
  assert.equal(value.tableData.status, "published");
  assert.equal(value.tableData.publicationId, ID(661));
});

test("DG-593: without a row service the answer says the rows are not loaded", async () => {
  const world = await chartWorld();
  world.append(world.chart, TABLE_CHART);
  const { value } = await world.call({
    verb: "read",
    documentId: world.chart,
  });
  assert.equal(value.text, TABLE_CHART);
  assert.equal("csv" in value, false);
  assert.deepEqual(value.tableData, {
    status: "not-loaded",
    message: "This chart reads a table. Its rows are not loaded here.",
  });
});

test("DG-593: too many rows is a sentence, never a part of the rows", async () => {
  const { read } = await tableWorld(() => {
    throw new TableRowsError("too-large-to-draw", {
      reason: "rows",
      max: 5000,
    });
  });
  const { ok, value } = await read();
  assert.equal(ok, true, JSON.stringify(value));
  assert.equal(value.text, TABLE_CHART);
  assert.equal("csv" in value, false);
  assert.deepEqual(value.tableData, {
    status: "too-large",
    message:
      "This chart reads more than 5,000 rows, which is the most a chart can draw. Name a view that keeps fewer rows.",
  });
});

test("DG-593: rows past the CSV byte limit are left out whole, and the answer says so", async () => {
  // Every cell within its own limit: only the rows together are too large.
  const region = "N".repeat(200);
  const rows = Array.from({ length: 5000 }, (_, day) => [
    new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10),
    region,
    day,
  ]);
  const { read } = await tableWorld(() => rowsAnswer(rows));
  const { value } = await read();
  assert.equal("csv" in value, false);
  assert.equal(value.tableData.cut, true);
  assert.equal(value.tableData.rowCount, 5000);
  assert.match(value.tableData.message, /none of them are in this answer/);
});

/** The rows published with a chart, as `chartRows` answers them. */
const fixedRows = (rows) => {
  const { rowsVersion: _rowsVersion, ...answer } = rowsAnswer(rows);
  return { ...answer, asOf: "2026-11-30T08:00:00.000Z" };
};
/** A caller without the table: the published version, whose text reads a table, and `rows` for it. */
async function publishedTableWorld(rows) {
  const publishedId = ID(660);
  const answers = [
    { status: "published", documentId: publishedId, publicationId: ID(661) },
    rows,
  ];
  let at = 0;
  const world = await tableWorld(
    () => answers[Math.min(at++, answers.length - 1)],
  );
  world.published.set(publishedId, {
    document: { id: publishedId, kind: "chart", title: "Orders" },
    publication: { id: ID(661), revisionId: ID(662) },
    snapshot: { root: { yaml: TABLE_CHART } },
  });
  return { ...world, publishedId };
}

// Undo: resolve the published text with no rows, or ask for its revision instead.
test("DG-593: a published version that reads a table is read from the rows published with it", async () => {
  const given = fixedRows([["2026-01-01", "North", 5]]);
  const { read, asked, publishedId } = await publishedTableWorld(given);
  const { ok, value } = await read();
  assert.equal(ok, true, JSON.stringify(value));
  assert.deepEqual(value.csv.split("\r\n"), [
    "Month,Region,Orders,Twice",
    "2026-01-01,North,5,10",
  ]);
  assert.equal(value.tableData.status, "published");
  assert.equal(value.tableData.asOf, given.asOf);
  assert.match(value.tableData.message, /^Published version: /);
  assert.equal(value.tableData.publicationId, ID(661));
  assert.equal(value.tableData.text, TABLE_CHART);
  assert.equal(asked.length, 2);
  const { actor: _actor, ...second } = asked[1];
  assert.deepEqual(second, {
    documentId: publishedId,
    publicationId: ID(661),
  });
  const again = await publishedTableWorld(given);
  const csv = await again.read({ as: "csv" });
  assert.equal(csv.value.csv, value.csv);
  assert.equal("text" in csv.value || "text" in csv.value.tableData, false);
});

// Undo: follow every `published` answer.
test("DG-593: a second published answer is not followed", async () => {
  for (const second of [
    { status: "published", documentId: ID(660), publicationId: ID(661) },
    { status: "unavailable" },
  ]) {
    const { read, asked } = await publishedTableWorld(second);
    const { value } = await read();
    assert.deepEqual(value.tableData, {
      status: "unavailable",
      message: "The rows of this chart cannot be shown to you.",
    });
    assert.equal("csv" in value, false);
    assert.equal(asked.length, 2);
  }
});

test("DG-593: a published copy without rows is a table without rows, not a failure", async () => {
  const { read } = await publishedTableWorld(fixedRows([]));
  const { ok, value } = await read();
  assert.equal(ok, true);
  assert.equal(value.tableData.status, "published");
  assert.equal(value.tableData.state, "empty");
  assert.match(value.tableData.message, /^Published version: /);
});

// The refusal the row service lets through: a view that sorts or filters by a column this
// person cannot see (`refuseHidden`). An unreadable table it answers as `unavailable` itself.
test("DG-593: a view that reads a hidden column is refused in words that name none", async () => {
  const { read } = await tableWorld(() => {
    throw new TableRowsError("hidden-source", { key: "secret_margin" });
  });
  const { ok, value } = await read();
  assert.equal(ok, false);
  assert.equal(value.code, "hidden-source");
  assert.equal(value.error, "This comes from a table you cannot open.");
  assert.doesNotMatch(JSON.stringify(value), /secret_margin|rowCount|2026/);
});

test("DG-593: a chart that reads a table is not drawn and cannot be written", async () => {
  const { call, chart, revisionId, tag, saves } = await tableWorld(() =>
    rowsAnswer(TABLE_ROWS),
  );
  const drawn = await call({ verb: "render", documentId: chart });
  assert.equal(drawn.ok, false);
  assert.equal(drawn.value.code, "validation-failed");
  assert.match(
    drawn.value.diagnostics[0].message,
    /its picture cannot be drawn yet/,
  );
  // Why, and what still works.
  assert.match(
    drawn.value.diagnostics[0].message,
    /reads its rows from a table.*shown in Atlas itself.*verb read/,
  );
  const write = { verb: "write", documentId: chart, etag: tag(revisionId) };
  const text = await call({
    ...write,
    expectedRevisionId: revisionId,
    text: TABLE_CHART.replace("title: Orders", "title: More orders"),
  });
  assert.equal(text.ok, false);
  assert.equal(text.value.code, "validation-failed");
  const ops = await call({
    ...write,
    expectedRevisionId: revisionId,
    operations: [{ op: "setText", slot: "title", text: "More orders" }],
  });
  assert.equal(ops.ok, false);
  assert.equal(typeof ops.value.error, "string");
  assert.ok(ops.value.error);
  assert.deepEqual(saves, []);
});
