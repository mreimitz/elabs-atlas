// DG-144 step 3: the document write tools (document_write, document_create,
// template_fields, document_validate) over fake route adapters, with the
// editor's own placeholder, outline and blank-document modules behind the
// flow adapter (as the content engine bundles them).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  DOCUMENT_TEXT_MAX_BYTES,
  FILL_MAX_NAMES,
  FILL_VALUE_MAX,
  PLACEHOLDER_TEXT_MAX_BYTES,
  TEMPLATE_TITLE_REFUSED,
  fillSizeBound,
  prepareDocumentText,
} from "../../server/managed/mcp/document-write-tools.mjs";
import {
  headingIdsOf,
  moveHeadingIdsToEnd,
  prepareMarkdownForSave,
} from "../../server/managed/document-heading-ids.mjs";
import {
  addHeadingIds,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  DESIGN_SLUGS,
  decorationDiagnostics,
} from "../../server/managed/design-catalog.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const placeholders = await load("src/managed/document-placeholders.ts");
const kinds = await load("src/managed/document-kinds.ts");
const sources = await load("src/managed/markdown-source.ts");
const createTarget = await load("src/managed/create-target.ts");
const ENGINE = {
  flowFromDirectionText: (yaml) => ({ yaml }),
  findPlaceholders: placeholders.findPlaceholders,
  fillPlaceholder: placeholders.fillPlaceholder,
  outlineFor: kinds.outlineFor,
  newDocumentSource: sources.newDocumentSource,
};

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const NEW_ETAG = `"${"b".repeat(43)}"`;
const FOLDER = ID(1);
const TEMPLATES = ID(2);
const NOTE = ID(10); // a Markdown document
const DIAGRAM = ID(11);
const HIDDEN = ID(12); // exists, but this person may not read it
const TEMPLATE = ID(13); // a published doc in Public/Templates
const OUTSIDE = ID(14); // a published doc outside Templates
const UNPUBLISHED = ID(15); // a doc in Templates, never published
const DIAGRAM_TEMPLATE = ID(16); // a published diagram in Templates
const HIDDEN_TEMPLATE = ID(17); // a published doc in Templates, unreadable
const BAD_TEMPLATE = ID(18); // a template whose header cannot take a name
const HEAD = ID(20);
const OLD = ID(21);
const SAVED = ID(22);
const CREATED = ID(23);
const PUBLICATION = ID(30);
const ASSET = ID(31);
const UNKNOWN = ID(99);

const ACTOR = {
  id: ID(100),
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: Date.now() - 1,
  expiresAt: Date.now() + 3600000,
  writableUntil: Date.now() + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
};

const HEAD_TEXT =
  '---\ntitle: "{{title}}"\nstatus: proposed\n---\n\n# Context {#s-ctx}\n\nSee {{customer}} and {{customer}}.\n\n# Decision {#s-dec}\n\n```\n{{code}}\n```\n';
const OLD_TEXT = "# Old {#s-old}\n";
const TEMPLATE_TEXT =
  '---\nkind: solution-design\ntitle: "{{title}}"\n---\n\n# {{title}}\n\n## Context {#s-tpl}\n';
const BAD_TEMPLATE_TEXT = '---\n"{{title}}": 1\nb: 2\n---\n\n# Start\n';

const notFound = () => new StoreError("not-found");
const documentOf = (id, kind, folderId = FOLDER) => ({
  id,
  tenantId: TENANT,
  folderId,
  title: `Title ${id.slice(-2)}`,
  kind,
  visibility: "shared",
  headRevisionId: HEAD,
  publicationId: null,
});

/** Fake route adapters: one Markdown head, Templates, and every call recorded. */
function world({
  saveError,
  createError,
  saveResult,
  headText = HEAD_TEXT,
  templateText = TEMPLATE_TEXT,
  stalePins,
  note = {},
} = {}) {
  const calls = { saves: [], creates: [], reads: [], references: [] };
  const documents = {
    [NOTE]: { ...documentOf(NOTE, "doc"), ...note },
    [DIAGRAM]: documentOf(DIAGRAM, "diagram"),
  };
  const revisions = { [HEAD]: headText, [OLD]: OLD_TEXT };
  const published = {
    [TEMPLATE]: [documentOf(TEMPLATE, "doc", TEMPLATES), templateText],
    [OUTSIDE]: [documentOf(OUTSIDE, "doc", FOLDER), TEMPLATE_TEXT],
    [DIAGRAM_TEMPLATE]: [
      documentOf(DIAGRAM_TEMPLATE, "diagram", TEMPLATES),
      'diagram: "1"\n',
    ],
    [BAD_TEMPLATE]: [
      documentOf(BAD_TEMPLATE, "doc", TEMPLATES),
      BAD_TEMPLATE_TEXT,
    ],
  };
  const folders = {
    [FOLDER]: { id: FOLDER, slot: null },
    [TEMPLATES]: { id: TEMPLATES, slot: "public-templates" },
  };
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      calls.reads.push(["document", documentId, actor]);
      const value = documents[documentId];
      if (!value) throw notFound();
      return { value, etag: ETAG };
    },
    getRevision: async ({ actor, documentId, revisionId }) => {
      calls.reads.push(["revision", revisionId, actor]);
      if (!documents[documentId] || revisions[revisionId] === undefined)
        throw notFound();
      return { id: revisionId, documentId, yaml: revisions[revisionId] };
    },
    getFolder: async ({ actor, folderId }) => {
      calls.reads.push(["folder", folderId, actor]);
      if (!folders[folderId]) throw notFound();
      return { value: folders[folderId], etag: ETAG };
    },
  };
  const proposals = {
    getPublishedDocument: async ({ actor, documentId, ...rest }) => {
      calls.reads.push(["published", documentId, actor, rest]);
      const entry = published[documentId];
      if (!entry) throw notFound();
      return {
        document: entry[0],
        publication: { id: PUBLICATION },
        snapshot: { root: { yaml: entry[1] } },
        access: "reader",
      };
    },
  };
  const writes = {
    saveRevision: async (call) => {
      calls.saves.push(call);
      if (!documents[call.documentId]) throw notFound();
      if (saveError) throw saveError;
      if (call.ifMatch !== ETAG) throw new StoreError("precondition-failed");
      if (call.input.expectedRevisionId !== HEAD)
        throw new StoreError("conflict");
      if (call.dryRun)
        return saveResult ?? { dryRun: true, valid: true, diagnostics: [] };
      return {
        value: {
          id: SAVED,
          documentId: call.documentId,
          yaml: call.input.yaml,
          diagnostics: [],
        },
        etag: NEW_ETAG,
      };
    },
    createDocument: async (call) => {
      calls.creates.push(call);
      if (createError) throw createError;
      if (call.dryRun) return { dryRun: true, valid: true, diagnostics: [] };
      return {
        value: { ...documentOf(CREATED, "doc"), title: call.input.title },
        // The content service's create answers the new document's etag.
        etag: NEW_ETAG,
      };
    },
  };
  const references = {
    revisionReferences: async (call) => {
      calls.references.push(call);
      return { references: [], ...(stalePins ? { stalePins } : {}) };
    },
    publicationReferences: async () => ({ references: [] }),
  };
  return { calls, reads, proposals, writes, references };
}

const stub = {};
function toolsOf(adapters, { flow, catalog } = {}) {
  return createManagedTools({
    ...(catalog ? { catalog } : {}),
    reads: adapters.reads,
    writes: adapters.writes,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: adapters.proposals,
    moves: stub,
    references: adapters.references,
    flow: flow ?? flowAdapter({ loadEngine: async () => ENGINE }),
  });
}

function caller(adapters, options) {
  const protocol = createMcpProtocol({ tools: toolsOf(adapters, options) });
  return async (name, args, actor = ACTOR) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: "req-1",
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response).slice(0, 2000));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
}

const WRITE_TOOLS = [
  "document_write",
  "document_create",
  "template_fields",
  "document_validate",
];
const writeArgs = (text, extra = {}) => ({
  documentId: NOTE,
  etag: ETAG,
  expectedRevisionId: HEAD,
  text,
  ...extra,
});
/** A deterministic id source for prepareDocumentText. */
const ids = (...values) => {
  let next = 0;
  return (length) => {
    const value = values[next++] ?? `z${next}`.padEnd(length, "0");
    return value.slice(0, length).padEnd(length, "0");
  };
};

const COSTS = {
  document_write: 2,
  document_create: 4,
  document_validate: 4,
  template_fields: 16,
};

test("the write tools need the references adapter and the engine's document methods", () => {
  const adapters = world();
  const names = (tools) =>
    tools.map((t) => t.name).filter((name) => WRITE_TOOLS.includes(name));
  assert.deepEqual(names(toolsOf(adapters)), WRITE_TOOLS);
  // Without references (the contract test's list) none is offered.
  assert.deepEqual(
    names(
      createManagedTools({
        reads: adapters.reads,
        writes: adapters.writes,
        history: stub,
        deletions: stub,
        personal: stub,
        proposals: adapters.proposals,
        moves: stub,
        flow: flowAdapter({ loadEngine: async () => ENGINE }),
      }),
    ),
    [],
  );
  // A flow adapter without the document methods offers none either.
  assert.deepEqual(
    names(toolsOf(adapters, { flow: { fromDirection: async () => ({}) } })),
    [],
  );
  const tools = toolsOf(adapters);
  for (const name of WRITE_TOOLS) {
    const found = tools.find((t) => t.name === name);
    // Weighted by their placeholder parsing (DG-144 security review).
    assert.equal(found.cost, COSTS[name], name);
    assert.equal(found.write, name !== "document_validate", name);
    assert.ok(found.description.length < 2000, name);
  }
});

test("the flow adapter answers unavailable when the engine lacks the document methods", async () => {
  const flow = flowAdapter({
    loadEngine: async () => ({ flowFromDirectionText: () => ({}) }),
  });
  for (const call of [
    () => flow.placeholders("x"),
    () => flow.fillPlaceholder("x", "a", "b"),
    () => flow.outline("solution-design", "T"),
    () => flow.blankDocument("T"),
  ])
    await assert.rejects(call, (error) => error.code === "unavailable");
  const full = flowAdapter({ loadEngine: async () => ENGINE });
  assert.equal(await full.blankDocument("A  B"), "# A B\n");
  assert.equal(
    await full.outline("solution-design", "T"),
    kinds.outlineFor("solution-design", "T"),
  );
});

test("prepareDocumentText never gives a new heading an id the replaced revision had", () => {
  const head = "# Alpha {#s-aaa}\n\n# Beta {#s-bbb}\n";
  // The typed text lost both ids: the editor gives them back, MCP does not.
  const typed = "# Alpha\n\n# Beta\n\n# Gamma\n";
  assert.match(prepareMarkdownForSave(typed, head), /# Alpha \{#s-aaa\}/);
  // The id source offers the replaced ids first: both are skipped.
  const prepared = prepareDocumentText(typed, head, {
    randomId: ids("aaa", "bbb", "ccc", "ddd", "eee"),
  });
  assert.equal(
    prepared,
    "# Alpha {#s-ccc}\n\n# Beta {#s-ddd}\n\n# Gamma {#s-eee}\n",
  );
  for (const id of headingIdsOf(head))
    assert.ok(!headingIdsOf(prepared).includes(id), id);
  // Ids typed inside a heading move to its end first, as in the editor.
  const moved = "# Risks {#s-k2p} and more\n";
  assert.equal(
    prepareDocumentText(moved, undefined),
    moveHeadingIdsToEnd(moved, undefined),
  );
});

test("for a new document prepareDocumentText is the editor's save preparation", () => {
  const complete = "# One {#s-one}\n\n## Two {#s-two} here\n";
  assert.equal(
    prepareDocumentText(complete, undefined),
    prepareMarkdownForSave(complete, undefined),
  );
  const open = "# One\n\n## Two\n";
  assert.equal(
    prepareDocumentText(open, undefined, { randomId: ids("abc", "def") }),
    addHeadingIds(moveHeadingIdsToEnd(open, undefined), {
      randomId: ids("abc", "def"),
    }).text,
  );
  assert.match(
    prepareMarkdownForSave(open, undefined),
    /^# One \{#s-[a-z0-9]{3,8}\}\n\n## Two \{#s-[a-z0-9]{3,8}\}\n$/,
  );
});

test("document_write saves the prepared text as the editor's save, with the heading id lists", async () => {
  const adapters = world();
  const call = caller(adapters);
  // s-dec is dropped, a new heading gets an id, s-ctx stays.
  const text = "# Context {#s-ctx}\n\nNew.\n\n# Added\n";
  const result = await call(
    "document_write",
    writeArgs(text, {
      summary: "Rewrite",
      reviewBasePublicationId: PUBLICATION,
    }),
  );
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(adapters.calls.saves.length, 1);
  const [save] = adapters.calls.saves;
  assert.equal(save.actor, ACTOR);
  assert.equal(save.documentId, NOTE);
  assert.equal(save.ifMatch, ETAG);
  assert.equal(save.dryRun, undefined);
  assert.match(save.requestId, /^[0-9a-f-]{36}$/);
  const added = headingIdsOf(save.input.yaml).filter((id) => id !== "s-ctx");
  assert.equal(added.length, 1);
  assert.deepEqual(save.input, {
    expectedRevisionId: HEAD,
    yaml: `# Context {#s-ctx}\n\nNew.\n\n# Added {#${added[0]}}\n`,
    schemaVersion: "1",
    summary: "Rewrite",
    reviewBasePublicationId: PUBLICATION,
  });
  assert.ok(!["s-ctx", "s-dec"].includes(added[0]));
  assert.deepEqual(result.value.revision, {
    id: SAVED,
    documentId: NOTE,
    diagnostics: [],
    diagnosticCount: 0,
  });
  assert.equal(result.value.etag, NEW_ETAG);
  assert.deepEqual(result.value.headingIdsAdded, added);
  assert.equal(result.value.headingIdsAddedCount, 1);
  assert.deepEqual(result.value.headingIdsRemoved, ["s-dec"]);
  assert.equal(result.value.headingIdsRemovedCount, 1);
  // Omitted summary is empty; assetIds pass through when given.
  await call(
    "document_write",
    writeArgs("# X {#s-x}\n", { assetIds: [ASSET] }),
  );
  assert.deepEqual(adapters.calls.saves[1].input, {
    expectedRevisionId: HEAD,
    yaml: "# X {#s-x}\n",
    schemaVersion: "1",
    summary: "",
    assetIds: [ASSET],
  });
});

test("document_write saves nothing for the replaced revision's text, after the save's own checks", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("document_write", writeArgs(HEAD_TEXT));
  assert.deepEqual(result.value, { unchanged: true, revisionId: HEAD });
  assert.equal(adapters.calls.saves.length, 1);
  assert.equal(adapters.calls.saves[0].dryRun, true);
  // A stale etag is still the save's precondition failure.
  const stale = await call(
    "document_write",
    writeArgs(HEAD_TEXT, { etag: NEW_ETAG }),
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.value.code, "precondition-failed");
  assert.ok(adapters.calls.saves.every((save) => save.dryRun === true));
});

test("document_write refuses a diagram, naming diagram_write, before any save", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("document_write", {
    ...writeArgs("# X\n"),
    documentId: DIAGRAM,
  });
  assert.equal(result.ok, false);
  assert.equal(result.value.code, "invalid-request");
  assert.match(JSON.stringify(result.value), /diagram_write/);
  assert.equal(adapters.calls.saves.length, 0);
});

test("document_write gives the save's answers: unknown and unreadable alike, stale etag and revision", async () => {
  const adapters = world();
  const call = caller(adapters);
  // DG-343: one idempotencyKey for both, so the answers (which return it)
  // compare whole.
  const idempotencyKey = "00000000-0000-4000-8000-0000000000aa";
  const unknown = await call("document_write", {
    ...writeArgs("# X\n"),
    documentId: UNKNOWN,
    idempotencyKey,
  });
  const hidden = await call("document_write", {
    ...writeArgs("# X\n"),
    documentId: HIDDEN,
    idempotencyKey,
  });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.value.code, "not-found");
  const strip = ({ requestId: _r, ...rest }) => rest;
  assert.deepEqual(strip(hidden.value), strip(unknown.value));
  const etag = await call(
    "document_write",
    writeArgs("# X\n", { etag: NEW_ETAG }),
  );
  assert.equal(etag.value.code, "precondition-failed");
  const revision = await call(
    "document_write",
    writeArgs("# X\n", { expectedRevisionId: OLD }),
  );
  assert.equal(revision.value.code, "conflict");
});

test("document_write attaches the refusal's diagnostics to a shared invalid save", async () => {
  const diagnostics = [
    {
      severity: "error",
      code: "reference-unknown",
      message: "The reference names nothing you may read.",
      range: [2, 10],
    },
  ];
  const adapters = world({
    saveError: Object.assign(new StoreError("invalid-content"), {
      diagnostics,
    }),
  });
  const call = caller(adapters);
  const result = await call(
    "document_write",
    writeArgs("---\nkind: nope\n---\n# A {#s-a}\n"),
  );
  assert.equal(result.ok, false);
  assert.equal(result.value.code, "validation-failed");
  assert.ok(result.value.diagnosticCount >= 2, JSON.stringify(result.value));
  assert.equal(result.value.diagnostics[0].code, "reference-unknown");
  assert.equal(result.value.diagnostics[0].line, 1);
  assert.equal(result.value.diagnostics[0].column, 3);
  assert.ok(
    result.value.diagnostics.some((d) => d.code !== "reference-unknown"),
    "the text's own front-matter error is listed too",
  );
  assert.match(result.value.hint, /private document/);
});

test("document_write says once why a chart of an earlier version is refused, with its line", async () => {
  const message = "This chart comes from an earlier version.";
  const text = "# A {#s-a}\n\n::chart-asset{ref=x}\n";
  const adapters = world({
    saveError: Object.assign(new StoreError("invalid-content"), {
      diagnostics: [
        {
          severity: "error",
          stage: "dependency",
          code: "ref-missing",
          message,
          range: [text.indexOf("::chart"), text.length - 1],
        },
      ],
      storyProblems: [{ message, sceneId: null, line: 3 }],
    }),
  });
  const { value } = await caller(adapters)("document_write", writeArgs(text));
  assert.equal(value.code, "validation-failed");
  assert.equal(JSON.stringify(value).split(message).length - 1, 1);
  const said = value.diagnostics.find((d) => d.message === message);
  assert.equal(said.line, 3);
});

test("document_write input checks: required arguments, ids and the text budget before any read", async () => {
  const adapters = world();
  const call = caller(adapters);
  for (const args of [
    { documentId: NOTE, etag: ETAG, text: "# X\n" },
    { documentId: NOTE, expectedRevisionId: HEAD, text: "# X\n" },
    { ...writeArgs("# X\n"), documentId: "nope" },
    { ...writeArgs("# X\n"), text: 3 },
    { ...writeArgs("# X\n"), extra: true },
    { ...writeArgs("# X\n"), dependencySelections: [] },
  ]) {
    const result = await call("document_write", args);
    assert.equal(result.value.code, "invalid-request", JSON.stringify(args));
  }
  const big = await call(
    "document_write",
    writeArgs("a".repeat(DOCUMENT_TEXT_MAX_BYTES + 1)),
  );
  assert.equal(big.value.code, "request-too-large");
  // Multi-byte text is measured in bytes.
  const wide = await call(
    "document_write",
    writeArgs("é".repeat(DOCUMENT_TEXT_MAX_BYTES / 2 + 1)),
  );
  assert.equal(wide.value.code, "request-too-large");
  assert.deepEqual(adapters.calls.reads, []);
  assert.deepEqual(adapters.calls.saves, []);
});

test("document_write dryRun checks the whole save and reports what it would add", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call(
    "document_write",
    writeArgs("# New\n", { dryRun: true }),
  );
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(result.value.dryRun, true);
  assert.equal(result.value.valid, true);
  assert.equal(result.value.headingIdsAddedCount, 1);
  assert.deepEqual(result.value.headingIdsRemoved, ["s-ctx", "s-dec"]);
  assert.equal(adapters.calls.saves[0].dryRun, true);
});

test("DG-596 M7: document_write and document_validate take :value and :calc and report their problems as warnings", async () => {
  const adapters = world();
  const call = caller(adapters);
  const text = [
    "# Prices {#s-p}",
    "",
    ':value[1000]{name="Net"} :calc[{Nett} * 2] :calc[RUNNING({Net})] :calc[{Net} * 2]{format=currency:CHF}',
    "",
  ].join("\n");
  const codes = (value) =>
    value.diagnostics
      .filter((item) => item.severity === "warning")
      .map((item) => item.code);
  // The save goes through (the reader sees "—"); the answer names each problem.
  const saved = await call("document_write", writeArgs(text));
  assert.equal(saved.ok, true, JSON.stringify(saved.value));
  assert.equal(adapters.calls.saves.length, 1);
  assert.deepEqual(codes(saved.value), ["unknown-reference", "order-function"]);
  const [first] = saved.value.diagnostics;
  assert.equal(first.stage, "dialect");
  assert.match(
    first.message,
    /Nothing here is called \{Nett\}\. Did you mean \{Net\}\?/,
  );
  assert.equal(first.line, 3);
  assert.equal(typeof first.column, "number");
  assert.equal(saved.value.diagnosticCount, 2);
  // A dry run reports the same, valid.
  const dry = await call("document_write", writeArgs(text, { dryRun: true }));
  assert.equal(dry.value.valid, true);
  assert.deepEqual(codes(dry.value), ["unknown-reference", "order-function"]);
  // document_validate on the text alone.
  const checked = await call("document_validate", { text });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.equal(checked.value.valid, true);
  assert.deepEqual(codes(checked.value), [
    "unknown-reference",
    "order-function",
  ]);
  // A text whose calculations all work has no warnings, and a write answer without any
  // adds no diagnostics.
  const fine = await call(
    "document_write",
    writeArgs(':value[1000]{name="Net"} :calc[{Net} * 2]\n'),
  );
  assert.equal(fine.ok, true, JSON.stringify(fine.value));
  assert.equal(fine.value.diagnostics, undefined);
});

test("document_create builds the Create dialog's body: blank, outline and own text", async () => {
  const adapters = world();
  const call = caller(adapters);
  const blank = await call("document_create", {
    folderId: FOLDER,
    title: "Plan  A",
  });
  assert.equal(blank.ok, true, JSON.stringify(blank.value));
  const [first] = adapters.calls.creates;
  assert.equal(first.actor, ACTOR);
  // The dialog's body, with the heading id the save would add.
  const expected = createTarget.documentCreateBody("Plan  A", FOLDER);
  assert.deepEqual(
    { ...first.input, yaml: first.input.yaml.replace(/ \{#s-[a-z0-9]+\}/, "") },
    expected,
  );
  assert.equal(expected.yaml, "# Plan A\n");
  assert.equal(blank.value.headingIdsAddedCount, 1);
  assert.equal(blank.value.document.id, CREATED);
  // DG-343: the first document_write's etag and expectedRevisionId.
  assert.equal(blank.value.etag, NEW_ETAG);
  assert.equal(blank.value.revisionId, HEAD);

  await call("document_create", {
    folderId: FOLDER,
    title: "Decision",
    from: { kind: "outline", outline: "solution-design" },
  });
  const outline = kinds.outlineFor("solution-design", "Decision");
  assert.equal(
    adapters.calls.creates[1].input.yaml.replace(/ \{#s-[a-z0-9]+\}/g, ""),
    outline,
  );
  assert.deepEqual(
    { ...adapters.calls.creates[1].input, yaml: outline },
    createTarget.documentCreateBody("Decision", FOLDER, outline),
  );

  await call("document_create", {
    folderId: FOLDER,
    title: "Mine",
    from: { kind: "text", text: "# Mine {#s-own}\n" },
  });
  assert.equal(adapters.calls.creates[2].input.yaml, "# Mine {#s-own}\n");

  for (const from of [
    { kind: "outline" },
    { kind: "outline", outline: "nope" },
    { kind: "blank", text: "x" },
    { kind: "template" },
    { kind: "text" },
    { kind: "other" },
  ]) {
    const refused = await call("document_create", {
      folderId: FOLDER,
      title: "X",
      from,
    });
    assert.equal(refused.value.code, "invalid-request", JSON.stringify(from));
  }
  assert.equal(adapters.calls.creates.length, 3);
});

test("document_create from a template copies its current publication with {{title}} filled", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("document_create", {
    folderId: FOLDER,
    title: 'Pay "now"',
    from: { kind: "template", templateDocumentId: TEMPLATE },
  });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  const filled = placeholders.fillPlaceholder(
    TEMPLATE_TEXT,
    "title",
    'Pay "now"',
  );
  const [create] = adapters.calls.creates;
  assert.equal(create.input.yaml.replace(/ \{#s-[a-z0-9]+\}/, ""), filled);
  assert.match(create.input.yaml, /^# Pay "now" \{#s-[a-z0-9]+\}$/m);
  assert.match(create.input.yaml, /title: "Pay \\"now\\""/);
  // No link back to the template (D29).
  assert.ok(!JSON.stringify(create.input).includes(TEMPLATE));
  // The person's own reads: the target folder (DG-315: is it in Public?),
  // the publication, then the template's folder.
  assert.deepEqual(
    adapters.calls.reads.map(([what, id, actor]) => [
      what,
      id,
      actor === ACTOR,
    ]),
    [
      ["folder", FOLDER, true],
      ["published", TEMPLATE, true],
      ["folder", TEMPLATES, true],
    ],
  );
  // DG-557: the stored text, never one with its old charts converted for
  // reading (`convertCharts`): those charts exist nowhere.
  assert.deepEqual(adapters.calls.reads[1][3], {});
});

test("document_create refuses every id that is not a readable published template identically", async () => {
  const adapters = world();
  const call = caller(adapters);
  const answer = async (templateDocumentId) =>
    (
      await call("document_create", {
        folderId: FOLDER,
        title: "X",
        from: { kind: "template", templateDocumentId },
        // DG-343: one key, so the answers (which return it) compare whole.
        idempotencyKey: "00000000-0000-4000-8000-0000000000aa",
      })
    ).value;
  const strip = ({ requestId: _r, ...rest }) => rest;
  const unknown = strip(await answer(UNKNOWN));
  assert.equal(unknown.code, "not-found");
  for (const id of [OUTSIDE, UNPUBLISHED, DIAGRAM_TEMPLATE, HIDDEN_TEMPLATE])
    assert.deepEqual(strip(await answer(id)), unknown, id);
  assert.equal(adapters.calls.creates.length, 0);
});

test("a readable doc outside Templates is refused like an unknown id", async () => {
  const adapters = world();
  const call = caller(adapters);
  const answer = async (templateDocumentId) => {
    const { value } = await call("document_create", {
      folderId: FOLDER,
      title: "X",
      from: { kind: "template", templateDocumentId },
      // DG-343: one key, so the answers (which return it) compare whole.
      idempotencyKey: "00000000-0000-4000-8000-0000000000aa",
    });
    const { requestId: _r, ...rest } = value;
    return rest;
  };
  assert.deepEqual(await answer(OUTSIDE), await answer(UNKNOWN));
  assert.equal(adapters.calls.creates.length, 0);
});

test("a template whose header cannot take the name is refused with the editor's reason", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("document_create", {
    folderId: FOLDER,
    title: "b",
    from: { kind: "template", templateDocumentId: BAD_TEMPLATE },
  });
  assert.equal(result.ok, false);
  assert.equal(result.value.code, "invalid-request");
  assert.deepEqual(result.value.issues, [TEMPLATE_TITLE_REFUSED]);
  assert.equal(adapters.calls.creates.length, 0);
});

test("document_create gives the create's refusal and diagnostics", async () => {
  const adapters = world({ createError: new StoreError("invalid-input") });
  const call = caller(adapters);
  const result = await call("document_create", {
    folderId: FOLDER,
    title: "X",
  });
  assert.equal(result.value.code, "invalid-request");
  const invalid = world({
    createError: Object.assign(new StoreError("invalid-content"), {
      diagnostics: [],
    }),
  });
  const refused = await caller(invalid)("document_create", {
    folderId: FOLDER,
    title: "X",
    from: { kind: "text", text: "---\nkind: nope\n---\n" },
  });
  assert.equal(refused.value.code, "validation-failed");
  assert.ok(refused.value.diagnosticCount >= 1);
});

test("template_fields lists each placeholder, where it stands and the field it fills", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("template_fields", { documentId: NOTE });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(result.value.revisionId, HEAD);
  assert.equal(result.value.placeholderCount, 2);
  assert.deepEqual(result.value.placeholders, [
    {
      name: "title",
      count: 1,
      occurrences: [{ line: 2, column: 9, in: "front-matter" }],
      fields: ["title"],
    },
    {
      name: "customer",
      count: 2,
      occurrences: [
        { line: 8, column: 5, in: "body" },
        { line: 8, column: 22, in: "body" },
      ],
      fields: [],
    },
  ]);
  // Another revision, and a diagram refused.
  const old = await call("template_fields", {
    documentId: NOTE,
    revisionId: OLD,
  });
  assert.equal(old.value.placeholderCount, 0);
  const diagram = await call("template_fields", { documentId: DIAGRAM });
  assert.equal(diagram.value.code, "invalid-request");
  assert.equal(adapters.calls.saves.length, 0);
});

test("template_fields fills every occurrence, quotes front-matter values and saves through document_write's path", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("template_fields", {
    documentId: NOTE,
    etag: ETAG,
    expectedRevisionId: HEAD,
    values: { title: "true", customer: "ACME" },
  });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  const [save] = adapters.calls.saves;
  let expected = placeholders.fillPlaceholder(HEAD_TEXT, "title", "true");
  expected = placeholders.fillPlaceholder(expected, "customer", "ACME");
  assert.equal(save.input.yaml, expected);
  assert.match(save.input.yaml, /title: "true"/);
  assert.match(save.input.yaml, /See ACME and ACME\./);
  // Code is not filled.
  assert.match(save.input.yaml, /\{\{code\}\}/);
  assert.equal(save.ifMatch, ETAG);
  assert.equal(save.input.expectedRevisionId, HEAD);
  assert.deepEqual(result.value.headingIdsRemoved, []);
});

test("template_fields refuses a fill that would change another value and saves nothing", async () => {
  const adapters = world();
  const text = '---\n"{{k}}": 1\nb: 2\n---\n\n{{k}}\n';
  const call = caller({
    ...adapters,
    reads: {
      ...adapters.reads,
      getRevision: async () => ({ id: HEAD, documentId: NOTE, yaml: text }),
    },
  });
  const result = await call("template_fields", {
    documentId: NOTE,
    etag: ETAG,
    expectedRevisionId: HEAD,
    values: { k: "b" },
  });
  assert.equal(result.ok, false);
  assert.equal(result.value.code, "invalid-request");
  assert.match(result.value.issues[0], /^values\.k: .*nothing was saved/);
  assert.equal(adapters.calls.saves.length, 0);
});

test("template_fields input checks", async () => {
  const adapters = world();
  const call = caller(adapters);
  const base = { documentId: NOTE, etag: ETAG, expectedRevisionId: HEAD };
  const many = Object.fromEntries(
    Array.from({ length: FILL_MAX_NAMES + 1 }, (_, i) => [`n${i}`, "v"]),
  );
  for (const args of [
    { documentId: NOTE, values: { title: "x" } },
    { ...base, values: {} },
    { ...base, values: many },
    { ...base, values: { "1bad": "x" } },
    { ...base, values: { title: "x".repeat(FILL_VALUE_MAX + 1) } },
    { ...base, values: { title: 3 } },
    { ...base, values: { title: "x" }, revisionId: OLD },
    { documentId: NOTE, etag: ETAG },
    { ...base, values: { unknown: "x" } },
  ]) {
    const result = await call("template_fields", args);
    assert.equal(
      result.value.code,
      "invalid-request",
      JSON.stringify(args).slice(0, 200),
    );
  }
  assert.equal(adapters.calls.saves.length, 0);
});

test("document_validate without an id runs the pure checks and lists unfilled placeholders as information", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("document_validate", { text: HEAD_TEXT });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(result.value.valid, true);
  assert.equal(result.value.checked, "text");
  assert.equal(result.value.referencesResolved, false);
  assert.equal(result.value.diagnosticCount, 0);
  assert.deepEqual(
    result.value.information.map(({ name, count, severity }) => [
      name,
      count,
      severity,
    ]),
    [
      ["title", 1, "info"],
      ["customer", 2, "info"],
    ],
  );
  const invalid = await call("document_validate", {
    text: "---\nkind: nope\n---\n# A\n",
  });
  assert.equal(invalid.value.valid, false);
  assert.ok(invalid.value.diagnostics[0].line >= 1);
  assert.equal(invalid.value.headingIdsAddedCount, 1);
  assert.equal(adapters.calls.saves.length + adapters.calls.creates.length, 0);
});

test("DG-178: document_validate of a text checks decorations against the tenant's current pieces", async () => {
  const adapters = world();
  const asked = [];
  // The tenant retired the swoosh and added night-sky (currentDesignSlugs).
  const current = [
    ...DESIGN_SLUGS.filter((slug) => slug !== "swoosh"),
    "night-sky",
  ];
  const catalog = {
    designSlugs: async (input) => {
      asked.push(input);
      return current;
    },
  };
  const call = caller(adapters, { catalog });
  const text = [
    // A heading id of its own: the checked text is this text (no id added).
    "# Pictures {#s-pic}",
    "",
    "::decoration{ref=design/swoosh}",
    "",
    "::decoration{ref=design/night-sky}",
    "",
  ].join("\n");
  const result = await call("document_validate", { text });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(result.value.checked, "text");
  const flags = result.value.diagnostics.filter((d) => d.code === "bad-ref");
  assert.deepEqual(
    flags.map((d) => text.slice(d.range[0], d.range[1])),
    ["design/swoosh"],
  );
  // DG-569: the lookup gets the checked text, whose own design decides first.
  assert.deepEqual(asked, [{ actor: ACTOR, text }]);
  // The warning the client gives for the same text and pieces (savedDecorationDiagnostics).
  const [expected] = decorationDiagnostics(
    parseDocumentBody(text, documentBodyStart(text)),
    current,
  );
  assert.deepEqual(
    [flags[0].stage, flags[0].code, flags[0].severity, flags[0].message],
    [expected.stage, expected.code, expected.severity, expected.message],
  );
  assert.deepEqual(flags[0].range, expected.range);
});

// DG-323 carry-over 4: a text's front matter `design` is checked against the tenant's published
// document design names, as a save checks it, and only a text that may name one asks for them.
test("DG-323: document_validate of a text checks the front matter design against the published names", async () => {
  const adapters = world();
  const asked = [];
  const catalog = {
    documentDesignNames: async ({ actor }) => {
      asked.push(actor);
      return ["brand", "plain"];
    },
  };
  const call = caller(adapters, { catalog });
  const designs = (result) =>
    result.value.diagnostics.filter(
      (d) => d.code === "not-in-enum" || d.code === "wrong-field-type",
    );
  // A design the tenant published is named; the shipped whitepaper, not published here, is not.
  const brand = await call("document_validate", {
    text: "---\ndesign: brand\n---\n# Context {#s-c}\n",
  });
  assert.equal(brand.ok, true, JSON.stringify(brand.value));
  assert.equal(brand.value.checked, "text");
  assert.deepEqual(designs(brand), []);
  const whitepaper = await call("document_validate", {
    text: "---\ndesign: whitepaper\n---\n# Context {#s-c}\n",
  });
  assert.equal(whitepaper.value.valid, false);
  assert.equal(designs(whitepaper).length, 1);
  assert.match(designs(whitepaper)[0].message, /brand/);
  assert.deepEqual(asked, [ACTOR, ACTOR]);
  // A text that names no design asks nothing.
  await call("document_validate", { text: "# Context {#s-c}\n" });
  assert.equal(asked.length, 2);
});

test("DG-377: document_validate reports a reader the Web view does not know as a warning, and the document stays valid", async () => {
  const call = caller(world());
  const readers = (result) =>
    result.value.diagnostics.filter((d) => d.path === "reader");
  const magazine = await call("document_validate", {
    text: "---\nreader: magazine\n---\n# Context {#s-c}\n",
  });
  assert.equal(magazine.ok, true, JSON.stringify(magazine.value));
  assert.equal(magazine.value.valid, true);
  assert.equal(readers(magazine).length, 1, JSON.stringify(magazine.value));
  const [warning] = readers(magazine);
  assert.equal(warning.severity, "warning");
  assert.equal(warning.code, "not-in-enum");
  assert.match(warning.message, /article/);
  assert.match(warning.message, /reference/);
  assert.match(warning.message, /hub/);
  for (const reader of ["article", "reference", "hub"]) {
    const named = await call("document_validate", {
      text: `---\nreader: ${reader}\n---\n# Context {#s-c}\n`,
    });
    assert.equal(named.value.valid, true, reader);
    assert.deepEqual(readers(named), [], reader);
  }
});

test("document_validate with an id runs the save or create as a dry run only", async () => {
  const adapters = world();
  const call = caller(adapters);
  const save = await call("document_validate", {
    text: "# Context\n",
    documentId: NOTE,
  });
  assert.equal(save.ok, true, JSON.stringify(save.value));
  assert.equal(save.value.checked, "save");
  assert.equal(save.value.referencesResolved, true);
  assert.equal(adapters.calls.saves.length, 1);
  const [dry] = adapters.calls.saves;
  assert.equal(dry.dryRun, true);
  assert.equal(dry.ifMatch, ETAG);
  assert.equal(dry.actor, ACTOR);
  assert.equal(dry.input.expectedRevisionId, HEAD);
  // The new heading id is never one of the head's.
  assert.ok(!["s-ctx", "s-dec"].includes(save.value.headingIdsAdded[0]));
  const create = await call("document_validate", {
    text: "# A\n",
    folderId: FOLDER,
  });
  assert.equal(create.value.checked, "create");
  assert.equal(adapters.calls.creates[0].dryRun, true);
  assert.equal(adapters.calls.creates[0].input.kind, "doc");
  const both = await call("document_validate", {
    text: "# A\n",
    folderId: FOLDER,
    documentId: NOTE,
  });
  assert.equal(both.value.code, "invalid-request");
  const unknown = await call("document_validate", {
    text: "# A\n",
    documentId: UNKNOWN,
  });
  assert.equal(unknown.value.code, "not-found");
});

test("document_validate reports a refused shared save as invalid with its diagnostics", async () => {
  const adapters = world({
    saveError: Object.assign(new StoreError("invalid-content"), {
      diagnostics: [
        {
          severity: "error",
          code: "reference-unknown",
          message: "x",
          range: [0, 1],
        },
      ],
    }),
  });
  const result = await caller(adapters)("document_validate", {
    text: "# A\n",
    documentId: NOTE,
  });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(result.value.valid, false);
  assert.equal(result.value.diagnostics[0].code, "reference-unknown");
});

// DG-144 fix round (security review): the placeholder engine parses the whole
// text in this process, so no text over PLACEHOLDER_TEXT_MAX_BYTES reaches it.

/** The test engine, counting what reaches the placeholder find and fill. */
function countingFlow() {
  const counts = { find: 0, fills: [] };
  const engine = {
    ...ENGINE,
    findPlaceholders: (text) => {
      counts.find++;
      return ENGINE.findPlaceholders(text);
    },
    fillPlaceholder: (text, name, value) => {
      counts.fills.push(name);
      return ENGINE.fillPlaceholder(text, name, value);
    },
  };
  return { counts, flow: flowAdapter({ loadEngine: async () => engine }) };
}
const OVER_CAP = `# Big {#s-big}\n\n{{a}}\n\n${"x".repeat(PLACEHOLDER_TEXT_MAX_BYTES)}\n`;
const tooLarge = (result, size) => {
  assert.equal(result.ok, false);
  assert.equal(
    result.value.code,
    "request-too-large",
    JSON.stringify(result.value),
  );
  assert.equal(result.value.limitBytes, PLACEHOLDER_TEXT_MAX_BYTES);
  if (size !== undefined) assert.equal(result.value.sizeBytes, size);
  assert.ok(result.value.sizeBytes > PLACEHOLDER_TEXT_MAX_BYTES);
  assert.match(result.value.hint, /nothing was saved/);
};

test("fillSizeBound is never below the engine's filled size", () => {
  let seed = 7;
  const random = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const pick = (list) => list[random(list.length)];
  const fronts = [
    "",
    '---\ntitle: "{{a}}"\n---\n',
    "---\ntitle: {{a}}\n# about {{a}}\nlist: [{{a}}, {{b}}]\nn: |\n  {{a}} x\n---\n",
    "---\r\nt: {{a}} and {{a}}\r\n...\r\n",
    "\uFEFF---\nt: '{{b}}'\n---\n",
  ];
  const bodies = [
    "{{a}} {{b}}\n",
    "```\n{{a}}\n```\n",
    "- {{a}}{{a}}\n",
    "text\n",
  ];
  const values = [
    "v",
    "true",
    'q"\\\n\t\u0001',
    "{{b}}".repeat(20),
    "é".repeat(50),
    "x ".repeat(300),
  ];
  for (let round = 0; round < 300; round++) {
    let text = pick(fronts);
    for (let i = random(6); i >= 0; i--) text += pick(bodies);
    const name = pick(["a", "b"]);
    const value = pick(values);
    const filled = ENGINE.fillPlaceholder(text, name, value);
    if (filled === null) continue;
    assert.ok(
      fillSizeBound(text, name, value) >= Buffer.byteLength(filled),
      JSON.stringify({ text, name, value }),
    );
  }
});

test("template_fields refuses a chained fill before the fill that would outgrow the limit; nothing is saved", async () => {
  const adapters = world({ headText: "# T {#s-t}\n\n{{a}} {{b}} {{c}}\n" });
  const { counts, flow } = countingFlow();
  const result = await caller(adapters, { flow })("template_fields", {
    documentId: NOTE,
    etag: ETAG,
    expectedRevisionId: HEAD,
    values: {
      a: "{{b}}".repeat(FILL_VALUE_MAX / 5),
      b: "{{c}}".repeat(FILL_VALUE_MAX / 5),
      c: "x".repeat(FILL_VALUE_MAX),
    },
  });
  tooLarge(result);
  assert.match(result.value.hint, /\{\{b\}\}/);
  // {{a}} was filled; the fill of {{b}}, which would make the text about
  // 800 KB, was never called, nor anything after it.
  assert.deepEqual(counts.fills, ["a"]);
  assert.deepEqual(adapters.calls.saves, []);
});

test("template_fields refuses a revision over the limit in list and fill mode before the engine", async () => {
  const size = Buffer.byteLength(OVER_CAP);
  const adapters = world({ headText: OVER_CAP });
  const { counts, flow } = countingFlow();
  const call = caller(adapters, { flow });
  tooLarge(await call("template_fields", { documentId: NOTE }), size);
  tooLarge(
    await call("template_fields", {
      documentId: NOTE,
      etag: ETAG,
      expectedRevisionId: HEAD,
      values: { a: "v" },
    }),
    size,
  );
  assert.deepEqual(counts, { find: 0, fills: [] });
  assert.deepEqual(adapters.calls.saves, []);
});

test("document_create refuses a template over the limit before the engine", async () => {
  const adapters = world({
    templateText: OVER_CAP.replace("{{a}}", "{{title}}"),
  });
  const { counts, flow } = countingFlow();
  const result = await caller(adapters, { flow })("document_create", {
    folderId: FOLDER,
    title: "Pitch",
    from: { kind: "template", templateDocumentId: TEMPLATE },
  });
  tooLarge(result);
  assert.match(result.value.hint, /^The template is \d+ bytes\./);
  assert.deepEqual(counts, { find: 0, fills: [] });
  assert.deepEqual(adapters.calls.creates, []);
});

test("document_validate over the limit skips only the placeholder check and says so", async () => {
  const adapters = world({
    saveError: Object.assign(new StoreError("invalid-content"), {
      diagnostics: [
        {
          severity: "error",
          code: "reference-unknown",
          message: "x",
          range: [0, 1],
        },
      ],
    }),
  });
  const { counts, flow } = countingFlow();
  const result = await caller(adapters, { flow })("document_validate", {
    text: OVER_CAP,
    documentId: NOTE,
  });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(counts.find, 0);
  assert.equal(result.value.checked, "save");
  assert.equal(result.value.valid, false);
  assert.equal(result.value.diagnostics[0].code, "reference-unknown");
  assert.equal(result.value.informationCount, 1);
  assert.equal(result.value.information[0].code, "placeholders-not-checked");
  assert.match(
    result.value.information[0].message,
    new RegExp(
      `${Buffer.byteLength(OVER_CAP)} bytes.*${PLACEHOLDER_TEXT_MAX_BYTES} bytes`,
    ),
  );
  assert.equal(adapters.calls.saves.length, 1);
  assert.equal(adapters.calls.saves[0].dryRun, true);
});

/** DG-469: one stale pin as the references answer lists it. */
const STALE_PIN = {
  reference: `ws/${DIAGRAM}`,
  documentId: DIAGRAM,
  kind: "diagram",
  pinned: {
    revisionId: OLD,
    publicationId: null,
    createdAt: "2026-11-22T00:00:00.000Z",
  },
  head: {
    status: "published",
    revisionId: ID(24),
    publicationId: PUBLICATION,
    createdAt: "2026-11-29T00:00:00.000Z",
  },
};
const repinArgs = (extra = {}) => ({
  documentId: NOTE,
  etag: ETAG,
  expectedRevisionId: HEAD,
  repin: true,
  ...extra,
});

test("document_write repin saves the replaced revision's text unchanged, as one new revision", async () => {
  const adapters = world({ stalePins: [STALE_PIN] });
  const call = caller(adapters);
  const result = await call("document_write", repinArgs());
  assert.equal(result.ok, true, JSON.stringify(result.value));
  // The stale list is the references answer's, for the replaced revision as it is now.
  assert.deepEqual(
    adapters.calls.references.map(({ actor, documentId, revisionId, view }) => [
      actor,
      documentId,
      revisionId,
      view,
    ]),
    [[ACTOR, NOTE, HEAD, "live"]],
  );
  assert.equal(adapters.calls.saves.length, 1);
  const [save] = adapters.calls.saves;
  assert.equal(save.dryRun, undefined);
  assert.equal(save.ifMatch, ETAG);
  // The exact head text: no heading-id preparation, nothing changed.
  // A shared original is based on its current publication (none yet), as the editor's save is.
  assert.deepEqual(save.input, {
    expectedRevisionId: HEAD,
    yaml: HEAD_TEXT,
    schemaVersion: "1",
    summary: "Update pins",
    reviewBasePublicationId: null,
  });
  assert.equal(result.value.revision.id, SAVED);
  assert.equal(result.value.etag, NEW_ETAG);
  assert.deepEqual(result.value.repinned, [STALE_PIN]);
  // A summary of the caller's own is kept.
  await call("document_write", repinArgs({ summary: "Pins" }));
  assert.equal(adapters.calls.saves[1].input.summary, "Pins");
});

test("document_write repin bases a published shared document on its current publication, so it can be proposed", async () => {
  const base = async (note, extra = {}) => {
    const adapters = world({ stalePins: [STALE_PIN], note });
    const result = await caller(adapters)("document_write", repinArgs(extra));
    assert.equal(result.ok, true, JSON.stringify(result.value));
    const { input } = adapters.calls.saves.at(-1);
    return Object.hasOwn(input, "reviewBasePublicationId")
      ? input.reviewBasePublicationId
      : "kept";
  };
  assert.equal(await base({ publicationId: PUBLICATION }), PUBLICATION);
  // The caller's own base wins.
  const other = ID(99);
  assert.equal(
    await base(
      { publicationId: PUBLICATION },
      { reviewBasePublicationId: other },
    ),
    other,
  );
  // A private draft, a copy and an original published into Public keep the parent's base.
  assert.equal(await base({ visibility: "private" }), "kept");
  assert.equal(
    await base({
      publicationId: PUBLICATION,
      lineage: { sourceDocumentId: ID(98), sourcePublicationId: ID(97) },
    }),
    "kept",
  );
  assert.equal(
    await base({ publicationId: PUBLICATION, publishedAs: ID(96) }),
    "kept",
  );
});

test("document_write repin with no stale pin saves nothing, after the save's own checks", async () => {
  const adapters = world();
  const call = caller(adapters);
  const result = await call("document_write", repinArgs());
  assert.deepEqual(result.value, {
    unchanged: true,
    revisionId: HEAD,
    stalePins: [],
  });
  assert.equal(adapters.calls.saves.length, 1);
  assert.equal(adapters.calls.saves[0].dryRun, true);
  // A concurrent edit is still the save's precondition failure, stale or not.
  for (const world_ of [world(), world({ stalePins: [STALE_PIN] })]) {
    const stale = await caller(world_)(
      "document_write",
      repinArgs({ etag: NEW_ETAG }),
    );
    assert.equal(stale.ok, false);
    assert.equal(stale.value.code, "precondition-failed");
  }
});

test("document_write repin dryRun lists the stale pins and writes nothing", async () => {
  const adapters = world({ stalePins: [STALE_PIN] });
  const call = caller(adapters);
  const result = await call("document_write", repinArgs({ dryRun: true }));
  assert.deepEqual(result.value, {
    dryRun: true,
    valid: true,
    stalePins: [STALE_PIN],
  });
  assert.ok(adapters.calls.saves.every((save) => save.dryRun === true));
});

test("document_write repin takes no text, and a save without repin needs one", async () => {
  const adapters = world({ stalePins: [STALE_PIN] });
  const call = caller(adapters);
  for (const [args, said] of [
    [repinArgs({ text: HEAD_TEXT }), /repin changes no text/],
    [
      { documentId: NOTE, etag: ETAG, expectedRevisionId: HEAD },
      /repin: true to update the embed pins only/,
    ],
    [repinArgs({ repin: false }), /repin: true to update the embed pins only/],
    [repinArgs({ repin: "yes" }), /repin/],
  ]) {
    const result = await call("document_write", args);
    assert.equal(result.value.code, "invalid-request", JSON.stringify(args));
    assert.match(JSON.stringify(result.value), said, JSON.stringify(args));
  }
  assert.deepEqual(adapters.calls.reads, []);
  assert.deepEqual(adapters.calls.saves, []);
});

test("document_write repin refuses a diagram and answers an unknown document as the save does", async () => {
  const adapters = world({ stalePins: [STALE_PIN] });
  const call = caller(adapters);
  const diagram = await call(
    "document_write",
    repinArgs({ documentId: DIAGRAM }),
  );
  assert.equal(diagram.value.code, "invalid-request");
  assert.match(JSON.stringify(diagram.value), /diagram_write/);
  const unknown = await call(
    "document_write",
    repinArgs({ documentId: UNKNOWN }),
  );
  assert.equal(unknown.value.code, "not-found");
  // No stale list is read for a document the caller cannot read.
  assert.deepEqual(adapters.calls.references, []);
  assert.ok(adapters.calls.saves.every((save) => save.dryRun === true));
});
