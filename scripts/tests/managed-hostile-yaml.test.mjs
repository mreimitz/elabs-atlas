// DG-64 step 2 (safe YAML handling): a hostile-YAML corpus driven through the hosted write
// entries that take YAML source from a person or an MCP client. Every case past a resource
// bound must end in a structured refusal that names the bound, before the store, the catalog
// or any kind's parser reads the text, and in well under a few seconds: never a RangeError, a
// crash, a hang or a 500. The bounds are resources only: whatever the base accepted within
// them (unknown tags, directives, extra documents) still reaches the kind's own inspection,
// and every YAML file the release ships passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentQueryServices } from "../../server/managed/content-query-services.mjs";
import {
  createContentCompatibility,
  inspectContent,
} from "../../server/managed/content-compatibility.mjs";
import { ASSET_KINDS } from "../../server/managed/asset-kinds.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
// A namespace import, so each assertion on the guard fails on its own where it is missing.
import * as safe from "../../server/managed/safe-yaml.mjs";
// DG-440: the read paths over stored revisions and the import plan, as namespaces for the same
// reason.
import * as merging from "../../server/managed/three-way-merge.mjs";
import * as proposalMerge from "../../server/managed/proposal-merge.mjs";
import * as overrides from "../../server/managed/document-overrides.mjs";
import * as importing from "../../server/managed/import-services.mjs";
import { createReconcileServices } from "../../server/managed/reconcile-services.mjs";
import { starterDesignContent } from "../build-managed.mjs";
import { managedInputs } from "../kind-managed-baseline.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/**
 * "A few seconds" of this process's CPU time (user plus system), not wall-clock time: a loaded
 * machine stretches the wall clock of the same work (5 to 6.7 s at load 23-42 for a 3.3 s case,
 * 2026-11-23) but not the CPU it uses. The slowest case measured here takes about 1.5 s of CPU
 * (800 timed runs, 2026-11-23). An unbounded read is far past the budget: the yaml library's
 * pairwise key check alone needs about 1.4 s of CPU for 20,000 keys and grows with their square
 * (an unbounded parse of `many-keys` inside the guard measured 339 s).
 */
const BUDGET_MS = 15000;
const PLAIN = 'diagram: "1"\ntitle: Plan\nnodes:\n  - id: a\n    label: A\n';

/**
 * The corpus: each case's text and the bound the guard names for it. A null bound is within
 * every bound: `publishable` says whether a diagram of that text can still be published (as
 * on the base, which had no guard), else the kind's inspection refuses it.
 */
function corpus() {
  const cases = [];
  const add = (name, text, bound, publishable = false) =>
    cases.push({ name, text, bound, publishable });
  // Cheap cases first: a test that fails on its first case ends before the slow ones.
  add("flow-depth-49", "[".repeat(49) + "]".repeat(49), "flowDepth");
  add(
    "alias-count",
    "base: &x {a: 1}\nlist:\n" + "  - *x\n".repeat(600),
    "aliases",
  );
  {
    // Nine levels of ten aliases each: 10^9 strings when expanded.
    let s =
      'l0: &l0 ["lol","lol","lol","lol","lol","lol","lol","lol","lol","lol"]\n';
    for (let i = 1; i <= 9; i++)
      s += `l${i}: &l${i} [${Array(10)
        .fill(`*l${i - 1}`)
        .join(",")}]\n`;
    add("billion-laughs", s, "aliasExpansion");
  }
  add("recursive-alias", "a: &a [*a]\n", "aliasExpansion");
  add("deep-flow-seq", "[".repeat(50000) + "]".repeat(50000), "flowDepth");
  add(
    "deep-flow-map",
    "{a: ".repeat(30000) + "1" + "}".repeat(30000),
    "flowDepth",
  );
  add("deep-block-seq", "- ".repeat(50000) + "x\n", "depth");
  {
    let s = "";
    for (let i = 0; i < 1500; i++) s += " ".repeat(i) + "a:\n";
    add("deep-block-map", s + " ".repeat(1500) + "x\n", "indent");
  }
  {
    // One space a level: within the indentation bound, past the nesting bound.
    let s = "";
    for (let i = 0; i < 60; i++) s += " ".repeat(i) + "a:\n";
    add("deep-block-map-narrow", s + " ".repeat(60) + "x\n", "depth");
  }
  add(
    "long-scalar",
    'diagram: "1"\ntitle: ' + "x".repeat(1900000) + "\n",
    "lexeme",
  );
  // Known tags the yaml library resolves to a Buffer, Set, Map, Date or Symbol.
  // Just under the token bound: about 690 KB of base64 the library would decode to a Buffer.
  add(
    "tag-binary-huge",
    "blob: !!binary |\n" + ("  " + "QUFB".repeat(19) + "\n").repeat(13000),
    "tags",
  );
  add("tag-binary", 'diagram: "1"\ntitle: !!binary aGk=\n', "tags");
  add(
    "tag-binary-verbatim",
    'diagram: "1"\ntitle: !<tag:yaml.org,2002:binary> aGk=\n',
    "tags",
  );
  add(
    "tag-binary-by-handle",
    '%TAG !y! tag:yaml.org,2002:\n---\ndiagram: "1"\ntitle: !y!binary aGk=\n',
    "tags",
  );
  add("tag-set", 'diagram: "1"\nnodes: !!set {a, b}\n', "tags");
  add("tag-omap", 'diagram: "1"\nnodes: !!omap [a: 1]\n', "tags");
  add("tag-pairs", 'diagram: "1"\nnodes: !!pairs [a: 1]\n', "tags");
  add("tag-timestamp", 'diagram: "1"\ntitle: !!timestamp 2026-11-23\n', "tags");
  add("tag-merge", 'diagram: "1"\nm: {!!merge <<: {a: 1}}\n', "tags");
  // YAML 1.1 reads `yes` as true, dates as Date and `<<` as a merge, in every reader.
  add("yaml-1.1-directive", "%YAML 1.1\n---\n" + PLAIN, "schema");
  {
    let s = "m0: &m0 {k0: 1}\n";
    for (let i = 1; i < 300; i++)
      s += `m${i}: &m${i} {<<: *m${i - 1}, k${i}: 1}\n`;
    add("merge-chain", s, "aliases");
  }
  {
    let s = "m0: &m0 {k0: 1}\n";
    for (let i = 1; i < 25; i++)
      s += `m${i}: &m${i} {<<: [*m${i - 1}, *m${i - 1}], k${i}: 1}\n`;
    add("merge-fanout", s, "aliasExpansion");
  }
  const keys = Array.from({ length: 180000 }, (_, i) => `k${i}: 1`).join("\n");
  add("many-keys", keys + "\n", "keyComparisons");
  // A kind's parser composes the second document too (with its pairwise key check).
  add(
    "second-document-many-keys",
    PLAIN + "---\n" + keys + "\n",
    "keyComparisons",
  );
  // Within every bound: the base's own behaviour, the kind's diagnostics.
  add(
    "custom-tags",
    'diagram: "1"\ntitle: !shout Plan\nnodes:\n  - id: a\n    label: !important\n',
    null,
    true,
  );
  add(
    "js-function-tag",
    'diagram: "1"\ntitle: !!js/function "function () { return process.exit(1) }"\nnodes:\n  - id: a\n',
    null,
    true,
  );
  add(
    "verbatim-custom-tag",
    'diagram: "1"\ntitle: !<tag:example.com,2026:x> Plan\nnodes:\n  - id: a\n',
    null,
    true,
  );
  add("yaml-1.2-directive", "%YAML 1.2\n---\n" + PLAIN, null, true);
  add(
    "tag-directive",
    "%TAG !e! tag:example.com,2026:\n---\n" + PLAIN,
    null,
    true,
  );
  add("end-marker", PLAIN + "...\n", null, true);
  // A private draft keeps these; the kind's inspection reports the second document.
  add("trailing-document-marker", PLAIN + "---\n", null);
  add("two-documents", PLAIN + "---\nmore: 1\n", null);
  add("many-documents", "---\na: 1\n".repeat(100000), null);
  add("duplicate-keys", 'diagram: "1"\ntitle: a\ntitle: b\n', null);
  return cases;
}
const CORPUS = corpus();
const REFUSED = CORPUS.filter((c) => c.bound !== null);
const ADMITTED = CORPUS.filter((c) => c.bound === null);

/** Runs `run` and reports its outcome and `ms`, the CPU milliseconds this process spent on it. */
async function timed(run) {
  const started = process.cpuUsage();
  let outcome;
  try {
    outcome = { value: await run() };
  } catch (error) {
    outcome = { error };
  }
  const { user, system } = process.cpuUsage(started);
  return { ...outcome, ms: (user + system) / 1000 };
}

const UNEXPECTED_IO = "unexpected I/O";
const noIo = () => {
  throw new Error(UNEXPECTED_IO);
};
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });

/** The one diagnostic a refusal of `text` (of a kind with `limits`) carries. */
function limitDiagnostic(text, limits = safe.YAML_WRITE_LIMITS) {
  const found = safe.yamlWriteProblem(text, limits);
  return {
    severity: "error",
    stage: "dialect",
    code: "content-unreadable",
    message: found.message,
    ...(found.range ? { range: found.range } : {}),
  };
}

/**
 * The content-services entries that take a whole YAML source from a caller and parse it
 * before they store it, with a store that refuses any I/O: the guard must refuse a hostile
 * source before the first read.
 */
function entries() {
  const content = createContentServices({
    store: { read: noIo, transaction: noIo },
    tenantId: randomUUID(),
  });
  const create = (kind) => (yaml) =>
    content.create({
      actor,
      input: {
        folderId: randomUUID(),
        title: "Title",
        kind,
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: "req",
    });
  const designCreate = (kind) => (manifest) =>
    content.createDesign({
      actor,
      folderId: randomUUID(),
      kind,
      title: "Title",
      manifest,
      requestId: "req",
    });
  const profile = (kind) => (text) =>
    content.prepareProjectFile({
      actor,
      parentFolderId: randomUUID(),
      title: "Title",
      text,
      requestId: "req",
      kind,
    });
  return [
    // POST /api/v1/documents and the MCP document create (kinds the generic create makes).
    { name: "create diagram", kind: "diagram", run: create("diagram") },
    { name: "create component", kind: "component", run: create("component") },
    {
      name: "create catalog-entry",
      kind: "catalog-entry",
      run: create("catalog-entry"),
    },
    // The brand template import's create (template-import-services.mjs).
    {
      name: "createTemplate story-template",
      kind: "story-template",
      run: (manifest) =>
        content.createTemplate({
          actor,
          folderId: randomUUID(),
          title: "Title",
          manifest,
          requestId: "req",
        }),
    },
    // The release seed's design create (starter-seed.mjs).
    { name: "createDesign theme", kind: "theme", run: designCreate("theme") },
    {
      name: "createDesign document-design",
      kind: "document-design",
      run: designCreate("document-design"),
    },
    // createProject / createProduct (project-services.mjs).
    {
      name: "prepareProjectFile project",
      kind: "project",
      run: profile("project"),
    },
    {
      name: "prepareProjectFile product",
      kind: "product",
      run: profile("product"),
    },
    // The image promote's create (an Image asset's descriptor).
    {
      name: "createImage image",
      kind: "image",
      run: (descriptor) =>
        content.createImage({
          actor,
          folderId: randomUUID(),
          title: "Title",
          descriptor,
          assetId: randomUUID(),
          requestId: "req",
        }),
    },
  ];
}

const TENANT = randomUUID();
function retenant(value) {
  if (value === "T") return TENANT;
  if (Array.isArray(value)) return value.map(retenant);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, retenant(v)]),
    );
  return value;
}
/**
 * A shared team-folder diagram that bob (a contributor) may save, over the policy fixture,
 * with a store whose reads authenticate and load facts but whose transactions refuse: a save
 * reaches its in-read size check (where the document's kind is known) and no further.
 */
function world() {
  const base = retenant(fixture());
  const documentId = randomUUID(),
    revisionId = randomUUID();
  const facts = structuredClone(base.facts);
  facts.documents[documentId] = {
    ...facts.documents.shared,
    id: documentId,
    kind: "diagram",
    headRevisionId: revisionId,
    publicationId: null,
  };
  facts.revisions[revisionId] = {
    ...facts.revisions.draft,
    id: revisionId,
    documentId,
    yaml: PLAIN,
    schemaVersion: "1",
    dependencies: [],
    catalogSnapshots: [],
    manifest: { version: 2, registrationSnapshot: null, catalogSnapshots: [] },
    reviewBasePublicationId: null,
  };
  const calls = { reads: 0, loads: 0, transactions: 0 };
  const bob = { ...base.actors.bob, sessionId: randomUUID() };
  const tx = {
    policyEpoch: 9,
    canWrite() {
      return false;
    },
    write() {
      throw new StoreError("read-only-transaction");
    },
    sessions: { getValid: async ({ id }) => ({ id, subjectId: bob.id }) },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({
            id,
            tenantId: TENANT,
            objectId: bob.objectId,
          }),
        },
      }),
    },
  };
  const config = {
    store: {
      read(fn) {
        calls.reads++;
        return fn(tx);
      },
      transaction() {
        calls.transactions++;
        throw new Error("unexpected transaction");
      },
    },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader: {
      async load() {
        calls.loads++;
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
  };
  return {
    content: createContentServices(config),
    query: createContentQueryServices(config),
    bob,
    documentId,
    revisionId,
    etag: aggregateEtag({
      tenantId: TENANT,
      kind: "document",
      id: documentId,
      version: facts.documents[documentId].version,
    }),
    calls,
  };
}

/** A refusal a route answers as a 4xx: a StoreError whose HTTP mapping is below 500. */
function assertStructuredRefusal(error, label) {
  assert.ok(
    error instanceof StoreError,
    `${label}: expected a StoreError, got ${error?.constructor?.name}: ${String(error?.message).slice(0, 120)}`,
  );
  assert.ok(
    ["invalid-content", "content-too-large"].includes(error.code),
    `${label}: unexpected code ${error.code}`,
  );
  const status = writeError(error)?.status;
  assert.ok(status >= 400 && status < 500, `${label}: HTTP ${status}`);
}

test("every registered asset format is classified as YAML or Markdown source", () => {
  assert.ok(Array.isArray(safe.YAML_SOURCE_FORMATS), "YAML_SOURCE_FORMATS");
  for (const kind of ASSET_KINDS)
    assert.ok(
      safe.YAML_SOURCE_FORMATS.includes(kind.format) ||
        ["markdown", "story"].includes(kind.format),
      `${kind.id}: format ${kind.format} is unclassified`,
    );
});

test("the guard names the bound each hostile case breaks, with a sentence and its place, quickly and without throwing", async () => {
  assert.equal(typeof safe.yamlWriteProblem, "function", "yamlWriteProblem");
  for (const { name, text, bound } of CORPUS) {
    const { value, error, ms } = await timed(() => safe.yamlWriteProblem(text));
    assert.equal(error, undefined, `${name}: threw ${error}`);
    assert.ok(ms < BUDGET_MS, `${name}: ${Math.round(ms)} ms`);
    if (bound === null) {
      assert.equal(value, null, name);
      continue;
    }
    assert.equal(value?.bound, bound, name);
    assert.match(value.message, /^This YAML is past a server limit: \S/, name);
    assert.ok(value.message.length <= 2000, name);
    // Every bound but the size has a place in the text.
    assert.ok(Array.isArray(value.range), `${name}: no range`);
    const [start, end] = value.range;
    assert.ok(0 <= start && start <= end && end <= text.length, name);
  }
});

test("every YAML create entry refuses each hostile case before any I/O, as a 4xx that carries the bound", async () => {
  for (const entry of entries())
    for (const { name, text } of REFUSED) {
      const label = `${entry.name} / ${name}`;
      const { value, error, ms } = await timed(() => entry.run(text));
      assert.equal(value, undefined, `${label}: accepted`);
      assert.notEqual(
        error?.message,
        UNEXPECTED_IO,
        `${label}: reached the store unrefused`,
      );
      assertStructuredRefusal(error, label);
      assert.ok(ms < BUDGET_MS, `${label}: ${Math.round(ms)} ms`);
      // An image's 8,000 bytes and a design's or profile's size refuse first, as before.
      if (error.code === "invalid-content") {
        assert.equal(error.yamlLimit, true, label);
        assert.deepEqual(
          error.diagnostics,
          [
            limitDiagnostic(
              text,
              entry.kind === "catalog-entry"
                ? safe.YAML_CATALOG_WRITE_LIMITS
                : safe.YAML_WRITE_LIMITS,
            ),
          ],
          label,
        );
      }
    }
});

test("spec validation answers each hostile case as an invalid result naming the bound, after authentication and without reading the text", async () => {
  for (const { name, text } of REFUSED) {
    const w = world();
    const { value, error, ms } = await timed(() =>
      w.query.validate({
        actor: w.bob,
        input: { yaml: text, schemaVersion: "1", dependencySelections: [] },
      }),
    );
    assert.equal(error, undefined, `${name}: threw ${error}`);
    assert.deepEqual(
      value,
      { valid: false, diagnostics: [limitDiagnostic(text)] },
      name,
    );
    // One read authenticated the caller; no facts, catalog or capture read, no write.
    assert.deepEqual(
      w.calls,
      { reads: 1, loads: 0, transactions: 0 },
      `${name}: ${JSON.stringify(w.calls)}`,
    );
    assert.ok(ms < BUDGET_MS, `${name}: ${Math.round(ms)} ms`);
  }
  // A caller whose session no longer holds gets no answer.
  const w = world();
  await assert.rejects(
    w.query.validate({
      actor: { ...w.bob, tenantId: randomUUID() },
      input: {
        yaml: REFUSED[0].text,
        schemaVersion: "1",
        dependencySelections: [],
      },
    }),
    (e) => e instanceof StoreError && e.code === "authentication-required",
  );
});

test("a save refuses each hostile case once its read knows the document's kind, before any transaction", async () => {
  for (const { name, text } of REFUSED) {
    const w = world();
    const { error, ms } = await timed(() =>
      w.content.preparedCommands.prepareSave({
        actor: w.bob,
        documentId: w.documentId,
        input: {
          expectedRevisionId: w.revisionId,
          yaml: text,
          schemaVersion: "1",
          summary: "Save",
        },
        ifMatch: w.etag,
        requestId: "req",
      }),
    );
    assertStructuredRefusal(error, name);
    assert.equal(error.code, "invalid-content", name);
    assert.deepEqual(error.diagnostics, [limitDiagnostic(text)], name);
    // The refusal came from inside the save's read: the document's facts were loaded.
    assert.ok(w.calls.loads >= 1, `${name}: refused before the read`);
    assert.equal(w.calls.transactions, 0, name);
    assert.ok(ms < BUDGET_MS, `${name}: ${Math.round(ms)} ms`);
  }
});

test("each kind holds a text to its own bounds: a catalog source takes no alias", () => {
  assert.equal(typeof safe.requireYamlBounds, "function", "requireYamlBounds");
  for (const kind of ASSET_KINDS)
    for (const { name, text, bound } of CORPUS) {
      const label = `${kind.id} / ${name}`;
      if (bound === null || !safe.YAML_SOURCE_FORMATS.includes(kind.format)) {
        // Not refused here: Markdown kinds and resource-safe YAML go to the kind's reader.
        assert.doesNotThrow(() => safe.requireYamlBounds(kind.id, text), label);
        continue;
      }
      assert.throws(
        () => safe.requireYamlBounds(kind.id, text),
        (e) =>
          e instanceof StoreError &&
          e.code === "invalid-content" &&
          e.yamlLimit === true &&
          e.diagnostics?.length === 1,
        label,
      );
    }
  const shared = 'catalog: "1"\nstyle: &s {color: red}\nentry: {style: *s}\n';
  assert.throws(
    () => safe.requireYamlBounds("catalog-entry", shared),
    (e) =>
      e instanceof StoreError &&
      e.code === "invalid-content" &&
      /catalog source uses no aliases/.test(e.diagnostics?.[0]?.message),
  );
  assert.equal(
    safe.yamlWriteProblem(shared, safe.YAML_CATALOG_WRITE_LIMITS)?.bound,
    "aliases",
  );
  // The same text is within a diagram's bounds; an anchor alone is within a catalog's.
  assert.doesNotThrow(() => safe.requireYamlBounds("diagram", shared));
  assert.doesNotThrow(() =>
    safe.requireYamlBounds("catalog-entry", 'catalog: "1"\nstyle: &s {a: 1}\n'),
  );
});

test("a case within the bounds keeps the base's behaviour: it reaches the kind's own inspection", async () => {
  for (const { name, text, publishable } of ADMITTED) {
    assert.equal(safe.yamlWriteProblem(text), null, name);
    for (const entry of entries()) {
      // It passes the guard: the I/O-free store is the next thing it meets (a create
      // inspects the text inside its transaction), or the entry's own input check refuses
      // it as a 4xx that is not a content refusal (a text past the kind's size excepted).
      const { error } = await timed(() => entry.run(text));
      const oversize =
        Buffer.byteLength(text, "utf8") >
        ASSET_KINDS.find((k) => k.id === entry.kind).maxBytes;
      assert.ok(
        error?.message === UNEXPECTED_IO ||
          (error instanceof StoreError &&
            error.code !== "invalid-content" &&
            (error.code !== "content-too-large" || oversize) &&
            writeError(error)?.status < 500),
        `${entry.name} / ${name}: ${error?.code ?? error}`,
      );
    }
    for (const kind of ASSET_KINDS.filter((k) =>
      safe.YAML_SOURCE_FORMATS.includes(k.format),
    )) {
      const { value, error, ms } = await timed(() =>
        inspectContent({ kind: kind.id, yamlText: text }),
      );
      assert.equal(error, undefined, `${kind.id} / ${name}: threw ${error}`);
      assert.equal(typeof value.canPublish, "boolean", `${kind.id} / ${name}`);
      if (kind.id === "diagram")
        assert.equal(value.canPublish, publishable, `${kind.id} / ${name}`);
      assert.ok(ms < BUDGET_MS, `${kind.id} / ${name}: ${Math.round(ms)} ms`);
    }
  }
});

test("the bounds admit their own limits and refuse one past each", () => {
  const problem = (text) => safe.yamlWriteProblem(text)?.bound ?? null;
  assert.equal(typeof safe.yamlWriteProblem, "function", "yamlWriteProblem");
  const nest = (n) => "[".repeat(n) + "]".repeat(n);
  assert.equal(problem(nest(48)), null);
  assert.equal(problem(nest(49)), "flowDepth");
  const block = (n) => {
    let s = "";
    for (let i = 0; i < n; i++) s += " ".repeat(i) + "a:\n";
    return s + " ".repeat(n) + "x\n";
  };
  assert.equal(problem(block(48)), null);
  assert.equal(problem(block(49)), "depth");
  // Anchors and aliases a person may use to share a block: 100 uses of a small one.
  const shared = (n) =>
    "style: &s {color: red, weight: 2}\nnodes:\n" +
    Array.from({ length: n }, (_, i) => `  - {id: n${i}, style: *s}`).join(
      "\n",
    ) +
    "\n";
  assert.equal(problem(shared(100)), null);
  assert.equal(problem(shared(101)), "aliases");
  const keys = (n) =>
    Array.from({ length: n }, (_, i) => `k${i}: 1`).join("\n") + "\n";
  assert.equal(problem(keys(5000)), null);
  assert.equal(problem(keys(5001)), "keyComparisons");
  // The key budget spans documents: a kind's parser composes the second one too.
  assert.equal(problem(keys(3000) + "---\n" + keys(3000)), null);
  assert.equal(problem(keys(4000) + "---\n" + keys(4000)), "keyComparisons");
  assert.equal(
    problem("svg: " + "x".repeat(safe.YAML_WRITE_LIMITS.lexeme) + "\n"),
    null,
  );
  assert.equal(
    problem("svg: " + "x".repeat(safe.YAML_WRITE_LIMITS.lexeme + 1) + "\n"),
    "lexeme",
  );
  // A comment builds no value: a source of one comment up to the size limit is admitted,
  // as before DG-64 (the private-source size test in managed-content-workflows).
  const comment = "#" + "x".repeat(safe.YAML_WRITE_LIMITS.bytes - 1);
  assert.equal(problem(comment), null);
  const trailing = 'diagram: "1" ';
  assert.equal(
    problem(trailing + comment.slice(0, comment.length - trailing.length)),
    null,
  );
  assert.equal(problem(comment + "x"), "bytes");
  // Core schema tags, documents, directives, comments and syntax errors pass: the kind's
  // inspection reports a syntax error with its position, and a private draft keeps it.
  for (const text of [
    "",
    "# only a comment\n",
    '---\ndiagram: "1"\n',
    'diagram: "1"\n...\n',
    'diagram: "1"\n---\n',
    "a: !!str 1\nb: !!int 2\nc: ! x\nd: !!map {}\ne: !!seq []\nf: !!null ~\n",
    "a: !!js/undefined x\nb: !custom y\n",
    "%YAML 1.2\n---\na: 1\n",
    "title: \"[not flow\" \nnote: '*not an alias'\n",
    "a: [unclosed\n",
  ])
    assert.equal(problem(text), null, JSON.stringify(text));
});

test("a parse that throws is refused, never admitted", () => {
  const thrown = safe.yamlWriteProblem('diagram: "1"\n', undefined, {
    parse() {
      throw new RangeError("Maximum call stack size exceeded");
    },
  });
  assert.equal(thrown?.bound, "depth");
  assert.match(thrown.message, /nested deeper than 48 levels/);
});

/** Every YAML file the release ships or seeds, and the generated designs. */
async function shippedYaml() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.ya?ml$/.test(name))
        files.push({
          name: path.slice(root.length),
          text: readFileSync(path, "utf8"),
        });
    }
  };
  for (const dir of [
    "workspace/starters",
    "workspace/examples",
    "workspace/templates",
    "workspace/components",
    "catalog",
  ])
    walk(join(root, dir));
  for (const [name, text] of await starterDesignContent(root))
    files.push({ name: `starter-content/${name}`, text });
  return files;
}

test("no YAML the repository ships is refused by the bounds, and no shipped catalog source uses an alias", async () => {
  assert.equal(typeof safe.yamlWriteProblem, "function", "yamlWriteProblem");
  const files = await shippedYaml();
  // The starters, examples, templates, components, catalog and generated designs.
  assert.ok(files.length >= 45, `only ${files.length} files found`);
  for (const { name, text } of files)
    assert.equal(safe.yamlWriteProblem(text), null, name);
  const catalogs = files.filter(({ name }) => name.startsWith("catalog/"));
  assert.ok(catalogs.length > 0);
  for (const { name, text } of catalogs)
    assert.equal(
      safe.yamlWriteProblem(text, safe.YAML_CATALOG_WRITE_LIMITS),
      null,
      name,
    );
});

test("every kind-baseline input the platform can publish stays within the bounds", async () => {
  const baseline = JSON.parse(
    readFileSync(
      join(root, "scripts/fixtures/kind-baseline/managed.json"),
      "utf8",
    ),
  ).files;
  const inputs = new Map(
    (await managedInputs()).map(({ name, text }) => [name, text]),
  );
  const publishable = Object.entries(baseline).filter(
    ([, r]) => r.canPublish === true,
  );
  assert.ok(publishable.length >= 19, `only ${publishable.length}`);
  for (const [name] of publishable) {
    assert.ok(inputs.has(name), `${name}: input missing`);
    for (const kind of ["diagram", "component"])
      assert.equal(
        safe.yamlBoundsDiagnostics(kind, inputs.get(name)),
        null,
        `${kind} / ${name}`,
      );
  }
});

// DG-440: the read paths over stored revisions (merge, document overrides) and the YAML import
// plan meet the same bounds before any parser reads the text. A revision stored before DG-64
// may be past them; its stored bytes are never changed.

test("a block scalar whose body starts with # is a value held to the token bound; only a real comment is exempt", () => {
  // Pins the behaviour DG-64 shipped: the lexer reads the body as the scalar's source.
  const problem = (text) => safe.yamlWriteProblem(text)?.bound ?? null;
  assert.equal(
    problem("|\n#" + "x".repeat(safe.YAML_WRITE_LIMITS.lexeme) + "\n"),
    "lexeme",
  );
  assert.equal(
    problem("a: |\n  #" + "x".repeat(safe.YAML_WRITE_LIMITS.lexeme) + "\n"),
    "lexeme",
  );
  assert.equal(
    problem("#" + "x".repeat(safe.YAML_WRITE_LIMITS.lexeme) + "\na: 1\n"),
    null,
  );
});

/** The bounds the merge holds a text to: the write bounds, nested to its own depth. */
const MERGE_BOUNDS = Object.freeze({
  ...safe.YAML_WRITE_LIMITS,
  depth: merging.MERGE_LIMITS.maxDepth,
  flowDepth: merging.MERGE_LIMITS.maxDepth,
});
const SIDES = ["base", "ours", "theirs"];
const bytesOf = (...texts) =>
  texts.reduce((n, t) => n + (t === null ? 0 : Buffer.byteLength(t)), 0);

test("the three-way merge refuses a text past a bound on any side before parsing it, quickly", async () => {
  assert.equal(typeof merging.threeWayYamlMerge, "function");
  const admitted = [];
  for (const { name, text } of REFUSED) {
    const bound = safe.yamlWriteProblem(text, MERGE_BOUNDS)?.bound ?? null;
    if (bound === null) {
      admitted.push(name);
      continue;
    }
    for (const side of SIDES) {
      const input = { base: PLAIN, ours: PLAIN, theirs: PLAIN, [side]: text };
      const { value, error, ms } = await timed(() =>
        merging.threeWayYamlMerge(input),
      );
      assert.ok(ms < BUDGET_MS, `${name} as ${side}: ${Math.round(ms)} ms`);
      if (
        bytesOf(input.base, input.ours, input.theirs) >
        merging.MERGE_LIMITS.maxInputBytes
      ) {
        assert.equal(error?.name, "MergeTooLargeError", `${name} as ${side}`);
        continue;
      }
      assert.equal(
        error?.name,
        "MergeBoundsError",
        `${name} as ${side}: ${error ?? JSON.stringify(value)?.slice(0, 120)}`,
      );
      assert.equal(error.side, side, name);
      assert.equal(error.problem.bound, bound, name);
    }
  }
  // Only the nesting the merge has always reached (64 levels) is wider than a write's.
  assert.deepEqual(admitted, ["flow-depth-49", "deep-block-map-narrow"]);
});

test("every YAML the repository ships still merges: the merge bounds refuse none of it", async () => {
  for (const { name, text } of await shippedYaml()) {
    const { error } = await timed(() =>
      merging.threeWayYamlMerge({ base: null, ours: text, theirs: text }),
    );
    assert.equal(error, undefined, `${name}: ${error}`);
  }
});

test("an approval's merge of a stale proposal past a bound is unavailable, never parsed", async () => {
  assert.equal(typeof proposalMerge.mergeIntoCurrent, "function");
  for (const { name, text } of REFUSED) {
    if (safe.yamlWriteProblem(text, MERGE_BOUNDS) === null) continue;
    for (const side of ["base", "current", "submitted"]) {
      const input = {
        kind: "diagram",
        base: PLAIN,
        current: PLAIN,
        submitted: PLAIN,
        [side]: text,
      };
      const { value, error, ms } = await timed(() =>
        proposalMerge.mergeIntoCurrent(input),
      );
      assert.equal(error, undefined, `${name} as ${side}: threw ${error}`);
      assert.ok(ms < BUDGET_MS, `${name} as ${side}: ${Math.round(ms)} ms`);
      assert.deepEqual(value, { outcome: "unavailable" }, `${name} as ${side}`);
    }
  }
});

/** A reconcile over fake services: the plan, the review and the current publication's text. */
function reconcileWith({ base, ours, theirs }) {
  const saves = [];
  const id = {
    submitted: randomUUID(),
    head: randomUUID(),
    base: randomUUID(),
    current: randomUUID(),
  };
  const services = createReconcileServices({
    tenantId: TENANT,
    reviewServices: {
      async reconcilePlan() {
        return {
          kind: "diagram",
          submittedDocumentId: randomUUID(),
          submittedRevisionId: id.submitted,
          expectedPublicationId: id.base,
          currentPublicationId: id.current,
          documentVersion: "3",
          head: {
            id: id.head,
            contentHash: "sha256:none",
            reviewBasePublicationId: id.base,
          },
        };
      },
    },
    readServices: {
      async review() {
        return {
          submitted: {
            root: { revisionId: id.submitted, yaml: ours, schemaVersion: "1" },
          },
          base: { root: { yaml: base } },
        };
      },
      async publicationSnapshot() {
        return { snapshot: { root: { yaml: theirs } } };
      },
    },
    contentServices: {
      async save(args) {
        saves.push(args);
        return { value: { id: randomUUID() } };
      },
    },
  });
  return {
    saves,
    run: () =>
      services.reconcile({
        actor,
        proposalId: randomUUID(),
        input: { expectedRevisionId: id.head },
        ifMatch: `"${"a".repeat(43)}"`,
        requestId: randomUUID(),
      }),
  };
}

test("a reconcile over a stored text past a bound is the save's refusal, with nothing written", async () => {
  for (const { name, text } of REFUSED) {
    const found = safe.yamlWriteProblem(text, MERGE_BOUNDS);
    if (found === null) continue;
    for (const side of SIDES) {
      const texts = { base: PLAIN, ours: PLAIN, theirs: PLAIN, [side]: text };
      if (bytesOf(...Object.values(texts)) > merging.MERGE_LIMITS.maxInputBytes)
        continue;
      const { saves, run } = reconcileWith(texts);
      const { error, ms } = await timed(run);
      assert.ok(ms < BUDGET_MS, `${name} as ${side}: ${Math.round(ms)} ms`);
      assertStructuredRefusal(error, `${name} as ${side}`);
      assert.equal(error.code, "invalid-content", `${name} as ${side}`);
      assert.equal(error.yamlLimit, true, `${name} as ${side}`);
      // The range points into the author's own (submitted) text only.
      assert.deepEqual(
        error.diagnostics,
        [
          {
            severity: "error",
            stage: "dialect",
            code: "content-unreadable",
            message: found.message,
            ...(side === "ours" && found.range ? { range: found.range } : {}),
          },
        ],
        `${name} as ${side}`,
      );
      assert.equal(saves.length, 0, `${name} as ${side}: saved`);
      assert.equal(writeError(error).status, 422, `${name} as ${side}`);
    }
  }
});

test("an override's source part past a bound is unreadable: no engine parse, no hash", async () => {
  let parsed = 0;
  const engine = {
    readOverrideSource: (text) => (parsed++, { text }),
    overrideSourceText: () => "source",
  };
  const key = { directive: "diagram", fragment: "" };
  // Control: a part within the bounds is parsed and hashed.
  assert.match(
    await overrides.overrideSourceHash(engine, PLAIN, key),
    /^sha256:/,
  );
  assert.equal(parsed, 1);
  // Past the key bound but within safeYaml's node and token counts.
  const keys6000 =
    Array.from({ length: 6000 }, (_, i) => `k${i}: 1`).join("\n") + "\n";
  for (const { name, text } of [
    ...REFUSED,
    { name: "keys-6000", text: keys6000 },
  ]) {
    const memo = overrides.overrideSourceHashes(engine);
    for (const read of [
      () => overrides.overrideSourceHash(engine, text, key),
      () => memo("part-revision", text, key),
    ]) {
      const { value, error, ms } = await timed(read);
      assert.equal(error, undefined, `${name}: threw ${error}`);
      assert.ok(ms < BUDGET_MS, `${name}: ${Math.round(ms)} ms`);
      assert.equal(value, null, name);
    }
    assert.equal(parsed, 1, `${name}: the engine parsed it`);
  }
});

test("the YAML import plan refuses a text past its kind's bounds before inspecting it", async () => {
  assert.equal(typeof importing.importBoundsRefusal, "function");
  for (const { name, text } of REFUSED)
    for (const kind of ["diagram", "component"])
      assert.deepEqual(
        importing.importBoundsRefusal(kind, text),
        { reason: "content-unreadable", diagnostics: [limitDiagnostic(text)] },
        `${kind} / ${name}`,
      );
  for (const { name, text } of ADMITTED)
    assert.equal(importing.importBoundsRefusal("diagram", text), null, name);
  // A Markdown document is not YAML source.
  assert.equal(importing.importBoundsRefusal("doc", REFUSED[0].text), null);
  // The plan rejects the item, as it rejects any other unusable file.
  assert.deepEqual(
    importing.planItem({
      local: { ok: false, reason: "content-unreadable" },
      inspection: null,
      receipt: null,
      canCreate: true,
      owner: null,
    }),
    { action: "rejected", reason: "content-unreadable" },
  );
});

test("an imported history version past a bound is skipped, never inspected", async () => {
  const enc = (text) => new Uint8Array(Buffer.from(text, "utf8"));
  const version = (n, text) => ({
    provenance: { source: "git", commit: String(n).padStart(40, "c") },
    bytes: enc(text),
  });
  for (const { name, text } of REFUSED) {
    const inspected = [];
    const sources = {
      async inspect(captured, { yamlText }) {
        inspected.push(yamlText);
        return { yamlText };
      },
      get() {
        return {
          valid: true,
          diagnostics: [],
          documentIds: [],
          inspection: { dialectVersion: "1" },
        };
      },
    };
    const current = PLAIN + "# now\n";
    const chain = await importing.planChain(
      sources,
      { captured: true },
      {
        kind: "diagram",
        sourcePath: "examples/a.yaml",
        bytes: enc(current),
        history: {
          source: "git",
          versions: [version(1, PLAIN), version(2, text)],
        },
      },
      { yamlText: current },
      true,
      async () => assert.fail("a diagram is never derived"),
    );
    assert.deepEqual(
      chain.entries.map((e) => [e.action, e.reason ?? null]),
      [
        ["import", null],
        ["skip", "content-unreadable"],
        ["import", null],
      ],
      name,
    );
    assert.deepEqual(inspected, [PLAIN], `${name}: inspected`);
  }
});

/**
 * The operator import's preview over the policy fixture: bob (a contributor of a team folder,
 * re-keyed to a UUID) previews into it. Reads authenticate and load the fixture's facts, no
 * receipt exists, and a transaction refuses. Every YAML text the kind inspection receives is
 * recorded.
 */
function importWorld() {
  const base = retenant(fixture());
  const facts = structuredClone(base.facts);
  const folderId = randomUUID();
  facts.folders[folderId] = { ...facts.folders.team, id: folderId };
  facts.grants[folderId] = structuredClone(facts.grants.team);
  facts.personalAreas[folderId] = null;
  const bob = { ...base.actors.bob, sessionId: randomUUID() };
  const inspected = [];
  const real = createContentCompatibility();
  const contentCompatibility = new Proxy(real, {
    get(target, key) {
      if (key !== "inspectContent") return target[key];
      return (args) => {
        inspected.push(args.yamlText);
        return target.inspectContent(args);
      };
    },
  });
  const tx = {
    policyEpoch: 9,
    canWrite() {
      return false;
    },
    write() {
      throw new StoreError("read-only-transaction");
    },
    sessions: { getValid: async ({ id }) => ({ id, subjectId: bob.id }) },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({
            id,
            tenantId: TENANT,
            objectId: bob.objectId,
          }),
        },
        // DG-343: every kind's placement reads the folder's area slots (the
        // top of Public/Projects refuses all but a project); a team folder
        // carries none.
        folders: { areaSlots: async () => [null] },
      }),
    },
    imports: { findReceipts: async () => [] },
  };
  const services = importing.createImportServices({
    store: {
      read: (fn) => fn(tx),
      transaction() {
        throw new Error("unexpected transaction");
      },
    },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader: {
      async load() {
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
    contentCompatibility,
  });
  const enc = (text) => new Uint8Array(Buffer.from(text, "utf8"));
  return {
    inspected,
    preview: (items) =>
      services.preview({
        actor: bob,
        folderId,
        items: items.map(({ path, text }) => ({ path, bytes: enc(text) })),
        requestId: "req",
      }),
  };
}

test("the import preview rejects a YAML file past its kind's bounds and never inspects it", async () => {
  const keys6000 =
    Array.from({ length: 6000 }, (_, i) => `k${i}: 1`).join("\n") + "\n";
  const cases = [
    { name: "keys-6000", text: keys6000 },
    // A file past the import's own item size is refused before decoding (`too-large`).
    ...REFUSED.filter(
      ({ text }) =>
        Buffer.byteLength(text) <= importing.IMPORT_LIMITS.maxItemBytes,
    ),
  ];
  for (const { name, text } of cases) {
    const { preview, inspected } = importWorld();
    const control = PLAIN;
    const { value, error } = await timed(() =>
      preview([
        { path: "examples/hostile.yaml", text },
        { path: "examples/control.yaml", text: control },
      ]),
    );
    assert.equal(error, undefined, `${name}: threw ${error?.stack ?? error}`);
    const [item, controlItem] = value.items;
    const label = `${name}: ${JSON.stringify(item).slice(0, 300)}`;
    assert.equal(item.action, "rejected", label);
    assert.equal(item.reason, "content-unreadable", label);
    assert.equal(item.diagnosticCount, 1, label);
    assert.deepEqual(
      item.diagnostics,
      safe.yamlBoundsDiagnostics("diagram", text),
      label,
    );
    // The control item was inspected (the hook sees inspection); the hostile one never.
    assert.notEqual(controlItem.action, "rejected", name);
    assert.deepEqual(inspected, [control], `${name}: inspected`);
  }
});
