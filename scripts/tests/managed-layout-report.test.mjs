// DG-117 (117-D): the hosted server computes the layout report and the layout guide with no
// browser. The private content engine is built to a temporary directory and imported by a
// plain `node` child with no CSS loader; its report of the layout-quality fixture must equal
// the report of the same source modules loaded through Vite. The layout service reuses the
// validation path: a stored document is read under document.read plus authoring access with
// its own pins, new YAML is validated and size-limited like spec_validate, and refusals are
// typed, plain-language errors. Service tests use a fake read transaction, an injected facts
// loader and the real policy over the shared policy fixture (as managed-deletion-scan does).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import { testFixturePath } from "./helpers/dialect-fixtures.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  createContentQueryServices,
  LAYOUT_REPORT_LIMITS,
  LayoutReportError,
} from "../../server/managed/content-query-services.mjs";
import { LAYOUT_SUMMARY_LIMIT } from "../../server/managed/mcp/tools.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { layoutAdapter } from "../../server/managed/routes/mcp.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE_PATH = testFixturePath(
  "scripts/fixtures/layout-quality/peer-environments.yaml",
);
const FIXTURE = await readFile(FIXTURE_PATH, "utf8");

const outDir = await mkdtemp(join(tmpdir(), "atlas-layout-engine-"));
after(() => rm(outDir, { recursive: true, force: true }));
const built = await buildManagedEngine({ outDir });
const enginePath = join(outDir, "content-engine.mjs");
const engine = await import(pathToFileURL(enginePath).href);

test("the engine build neutralises stylesheets and emits only the engine module", async (t) => {
  const output = (Array.isArray(built) ? built[0] : built).output;
  assert.deepEqual(
    output.map((chunk) => chunk.fileName),
    ["content-engine.mjs"],
  );
  assert.deepEqual(
    output[0].moduleIds.filter((id) => /\.(?:css|scss|less)(?:$|\?)/.test(id)),
    [],
  );
  assert.deepEqual(await readdir(outDir), ["content-engine.mjs"]);
  const { size } = await stat(enginePath);
  t.diagnostic(`content engine ${size} bytes`);
  for (const name of [
    "layoutReport",
    "layoutSketch",
    "layoutGuide",
    "diagramKind",
    "checkText",
  ])
    assert.equal(typeof engine[name], "function", name);
  assert.deepEqual(
    [...engine.LAYOUT_REPORT_KINDS],
    ["architecture", "marketecture"],
  );
});

// The child runs plain `node`: no --import, no NODE_OPTIONS, so no CSS loader and no DOM.
const CHILD = `
const engine = await import(process.argv[1]);
const { readFileSync } = await import("node:fs");
const loadedWithoutDom = typeof document === "undefined" && typeof window === "undefined";
const checked = engine.checkText(readFileSync(process.argv[2], "utf8"), engine.ICON_NAMES, {});
const report = await engine.layoutReport({ spec: checked.spec, view: checked.view });
const tb = await engine.layoutReport({ spec: checked.spec, view: checked.view }, { direction: "TB" });
const guides = ["architecture", "marketecture"].map((kind) => engine.layoutGuide(kind));
process.stdout.write(JSON.stringify({ loadedWithoutDom, report, tb, guides }));
`;

test("plain Node imports the engine with no CSS loader and its report equals the Vite-loaded report", async () => {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      CHILD,
      pathToFileURL(enginePath).href,
      FIXTURE_PATH,
    ],
    { env, execArgv: [], maxBuffer: 32 * 1024 * 1024 },
  );
  const child = JSON.parse(stdout);
  assert.equal(child.loadedWithoutDom, true);

  const server = await ssrTestServer(root);
  try {
    const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
    const { checkText } = await load("spec/check-text.ts");
    const { ICON_NAMES } = await load("icons/icon-names.ts");
    const { layoutReport } = await load("layout/layout-report.ts");
    const { layoutGuide } = await load("spec/dialect/layout-guide.ts");
    const checked = checkText(FIXTURE, ICON_NAMES, {});
    const json = (value) => JSON.parse(JSON.stringify(value));
    const viaVite = json(
      await layoutReport({ spec: checked.spec, view: checked.view }),
    );
    assert.equal(viaVite.kind, "architecture");
    assert.ok(viaVite.zones.length > 0);
    assert.deepEqual(child.report, viaVite);
    assert.deepEqual(
      child.tb,
      json(
        await layoutReport(
          { spec: checked.spec, view: checked.view },
          { direction: "TB" },
        ),
      ),
    );
    assert.deepEqual(
      child.guides,
      json(["architecture", "marketecture"].map((k) => layoutGuide(k))),
    );
  } finally {
    await server.close();
  }
});

// ---- the layout service ---------------------------------------------------------------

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

/** A team-folder diagram (folder `team`: bob contributor, alice reader). */
function world({
  yaml = FIXTURE,
  kind = "diagram",
  layoutEngine = engine,
} = {}) {
  const base = retenant(fixture());
  const documentId = randomUUID(),
    revisionId = randomUUID();
  const facts = structuredClone(base.facts);
  facts.documents[documentId] = {
    ...facts.documents.shared,
    id: documentId,
    kind,
    headRevisionId: revisionId,
    publicationId: null,
  };
  facts.revisions[revisionId] = {
    ...facts.revisions.draft,
    id: revisionId,
    documentId,
    yaml,
    schemaVersion: "1",
    dependencies: [],
    catalogSnapshots: [],
    manifest: { version: 2, registrationSnapshot: null, catalogSnapshots: [] },
    reviewBasePublicationId: null,
  };
  const calls = [];
  const factsLoader = {
    async load(_tx, { action, resource }) {
      calls.push({ action, resource: structuredClone(resource) });
      return { ...structuredClone(facts), readRemaining: {} };
    },
  };
  let current = null;
  const tx = {
    policyEpoch: 9,
    canWrite() {
      return false;
    },
    write() {
      throw new StoreError("read-only-transaction");
    },
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: current.id }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({
            id,
            tenantId: TENANT,
            objectId: current.objectId,
          }),
        },
        catalogs: { readRegistrationSlots: async () => ({ slots: [] }) },
      }),
    },
  };
  const services = createContentQueryServices({
    store: { read: (fn) => fn(tx) },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader,
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: {
      builtInReferences: async () => new Set(),
      releaseContextDescriptors: async () => [],
    },
    loadLayoutEngine: () => layoutEngine,
  });
  const as = (who) => {
    current = { ...base.actors[who], sessionId: randomUUID() };
    return current;
  };
  return { services, as, documentId, revisionId, calls };
}
const yamlInput = (yaml, extra = {}) => ({
  yaml,
  schemaVersion: "1",
  dependencySelections: [],
  ...extra,
});
const typed = (reason) => (error) =>
  error instanceof LayoutReportError &&
  error.code === "invalid-input" &&
  error.reason === reason &&
  !/[{}<>]/.test(error.message);

test("service: new YAML gets spec_validate's validation plus the engine's report", async () => {
  const w = world();
  const actor = w.as("bob");
  const result = await w.services.layoutReport({
    actor,
    input: yamlInput(FIXTURE),
  });
  const validation = await w.services.validate({
    actor,
    input: yamlInput(FIXTURE),
  });
  assert.deepEqual(
    { valid: result.valid, diagnostics: result.diagnostics },
    validation,
  );
  assert.equal(result.valid, true);
  const checked = engine.checkText(FIXTURE, engine.ICON_NAMES, {});
  assert.deepEqual(
    result.report,
    await engine.layoutReport({ spec: checked.spec, view: checked.view }),
  );
  const tb = await w.services.layoutReport({
    actor,
    input: yamlInput(FIXTURE, { direction: "TB" }),
  });
  assert.equal(tb.report.direction, "TB");
});

test("service: a stored document needs read and authoring access; readers and strangers get not-found", async () => {
  const w = world();
  const fromYaml = await w.services.layoutReport({
    actor: w.as("bob"),
    input: yamlInput(FIXTURE),
  });
  const head = await w.services.layoutReport({
    actor: w.as("bob"),
    input: { documentId: w.documentId },
  });
  assert.deepEqual(head, fromYaml);
  assert.ok(
    w.calls.some(
      (c) => c.action === "document.read" && c.resource.id === w.documentId,
    ),
  );
  const pinned = await w.services.layoutReport({
    actor: w.as("bob"),
    input: { documentId: w.documentId, revisionId: w.revisionId },
  });
  assert.deepEqual(pinned, fromYaml);
  for (const who of ["alice", "erin"])
    await assert.rejects(
      w.services.layoutReport({
        actor: w.as(who),
        input: { documentId: w.documentId },
      }),
      (error) => error.code === "not-found",
      who,
    );
  await assert.rejects(
    w.services.layoutReport({
      actor: w.as("bob"),
      input: { documentId: w.documentId, revisionId: randomUUID() },
    }),
    (error) => error.code === "not-found",
  );
  for (const input of [
    { documentId: "shared" },
    { documentId: w.documentId, yaml: FIXTURE },
    { documentId: w.documentId, direction: "RL" },
    // DG-234: only the three detail levels.
    { documentId: w.documentId, detail: "loud" },
  ])
    await assert.rejects(
      w.services.layoutReport({ actor: w.as("bob"), input }),
      (error) => error.code === "invalid-input" && !error.reason,
    );
});

test("service: invalid YAML answers spec_validate's diagnostics and no report", async () => {
  const w = world();
  const actor = w.as("bob");
  const bad =
    'diagram: "1"\nzones:\n  - id: a\n    children: 7\nflows: [a -> nowhere]\n';
  const result = await w.services.layoutReport({
    actor,
    input: yamlInput(bad),
  });
  assert.equal(result.valid, false);
  assert.equal(result.report, null);
  assert.ok(result.diagnostics.length > 0);
  assert.deepEqual(
    { valid: result.valid, diagnostics: result.diagnostics },
    await w.services.validate({ actor, input: yamlInput(bad) }),
  );
  // Oversized text is refused exactly as validation refuses it.
  await assert.rejects(
    w.services.layoutReport({
      actor,
      input: yamlInput("#".repeat(2_000_001)),
    }),
    (error) => error.code === "invalid-input" && !error.reason,
  );
});

const sequence = await readFile(
  join(root, "workspace/starters/sequence/request-response.yaml"),
  "utf8",
);
test("service: other kinds and non-diagrams get a typed unsupported-kind error", async () => {
  const w = world();
  await assert.rejects(
    w.services.layoutReport({
      actor: w.as("bob"),
      input: yamlInput(sequence, {
        schemaVersion: sequence.match(/diagram: "(\d)"/)?.[1] ?? "1",
      }),
    }),
    typed("unsupported-kind"),
  );
  const catalogEntry = world({ kind: "catalog-entry" });
  await assert.rejects(
    catalogEntry.services.layoutReport({
      actor: catalogEntry.as("bob"),
      input: { documentId: catalogEntry.documentId },
    }),
    typed("unsupported-kind"),
  );
  await assert.rejects(
    w.services.layoutGuide({ kind: "sequence" }),
    typed("unsupported-kind"),
  );
});

function largeArchitecture(services) {
  const lines = ['diagram: "1"', "direction: LR", "zones:"];
  for (let z = 0; z < 4; z++) {
    lines.push(`  - id: z${z}`, `    title: Zone ${z}`, "    children:");
    for (let i = 0; i < services; i++)
      lines.push(`      - id: n${z}x${i}`, `        title: Service ${i}`);
  }
  lines.push("flows:");
  for (let z = 0; z < 4; z++)
    for (let i = 0; i < services; i++)
      lines.push(`  - n${z}x${i} -> n${(z + 1) % 4}x${i}`);
  return lines.join("\n") + "\n";
}
test("service: a diagram above the architecture cap gets a typed too-large error", async () => {
  const w = world();
  const actor = w.as("bob");
  // 4 zones + 4n services + 4n flows.
  const under = Math.floor((LAYOUT_REPORT_LIMITS.architecture - 4) / 8);
  const ok = await w.services.layoutReport({
    actor,
    input: yamlInput(largeArchitecture(under)),
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.report.kind, "architecture");
  await assert.rejects(
    w.services.layoutReport({
      actor,
      input: yamlInput(largeArchitecture(under + 1)),
    }),
    typed("too-large"),
  );
});

/** The real engine, recording each layoutReport call's options. */
function spiedEngine() {
  const options = [];
  return {
    options,
    engine: {
      ...engine,
      layoutReport: (input, opts) => {
        options.push(opts);
        return engine.layoutReport(input, opts);
      },
    },
  };
}

test("service: the diagram_write summary path lowers the cap before any layout and skips label growth", async () => {
  // 4 zones + 4n services + 4n flows: n = 4 is 36 elements, n = 5 is 44.
  const small = largeArchitecture(4);
  const spy = spiedEngine();
  const w = world({ yaml: small, layoutEngine: spy.engine });
  const summaryInput = (documentId) => ({
    documentId,
    limit: LAYOUT_SUMMARY_LIMIT,
    labelGrowth: false,
  });
  const ok = await w.services.layoutReport({
    actor: w.as("bob"),
    input: summaryInput(w.documentId),
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.report.kind, "architecture");
  assert.deepEqual(spy.options, [{ labelGrowth: false }]);
  // layout_report's own call keeps the default (label growth on).
  await w.services.layoutReport({
    actor: w.as("bob"),
    input: { documentId: w.documentId },
  });
  assert.deepEqual(spy.options.at(-1), {});

  const bigSpy = spiedEngine();
  const big = world({
    yaml: largeArchitecture(5),
    layoutEngine: bigSpy.engine,
  });
  await assert.rejects(
    big.services.layoutReport({
      actor: big.as("bob"),
      input: summaryInput(big.documentId),
    }),
    (error) =>
      typed("too-large")(error) &&
      /44 nodes, zones and flows, at most 40/.test(error.message),
  );
  assert.deepEqual(bigSpy.options, [], "no layout ran");
  // Without the lower limit the same diagram is reported.
  const full = await big.services.layoutReport({
    actor: big.as("bob"),
    input: { documentId: big.documentId },
  });
  assert.equal(full.valid, true);
  assert.equal(bigSpy.options.length, 1);
});

test("service: limit can only lower the cap; layout_report still reports 100 elements", async () => {
  const w = world();
  const actor = w.as("bob");
  // n = 12 is exactly 100 elements, within the architecture cap of 120.
  const hundred = await w.services.layoutReport({
    actor,
    input: yamlInput(largeArchitecture(12)),
  });
  assert.equal(hundred.valid, true);
  assert.equal(hundred.report.kind, "architecture");
  // n = 15 is 124: above 120 whatever limit is passed.
  for (const limit of [121, 1000, Number.MAX_SAFE_INTEGER])
    await assert.rejects(
      w.services.layoutReport({
        actor,
        input: yamlInput(largeArchitecture(15), { limit }),
      }),
      (error) =>
        typed("too-large")(error) && /at most 120\b/.test(error.message),
      String(limit),
    );
  for (const extra of [
    { limit: 0 },
    { limit: -1 },
    { limit: 1.5 },
    { limit: "40" },
    { limit: Infinity },
    { labelGrowth: true },
    { labelGrowth: "false" },
  ])
    await assert.rejects(
      w.services.layoutReport({ actor, input: yamlInput(FIXTURE, extra) }),
      (error) => error.code === "invalid-input" && !error.reason,
      JSON.stringify(extra),
    );
});

test("service: the evaluated text rides along non-enumerably, never serialised", async () => {
  const bad =
    'diagram: "1"\nzones:\n  - id: a\n    children: 7\nflows: [a -> nowhere]\n';
  const w = world({ yaml: bad });
  const actor = w.as("bob");
  for (const input of [{ documentId: w.documentId }, yamlInput(bad)]) {
    const result = await w.services.layoutReport({ actor, input });
    assert.equal(result.valid, false);
    assert.equal(result.yaml, bad);
    assert.equal(Object.keys(result).includes("yaml"), false);
    assert.equal(JSON.stringify(result).includes("nowhere"), false);
  }
  const good = await w.services.layoutReport({
    actor,
    input: yamlInput(FIXTURE),
  });
  assert.equal(good.yaml, FIXTURE);
  assert.equal(Object.keys(good).includes("yaml"), false);
});

test("service: layout guides and the layout adapter", async () => {
  const w = world();
  const adapter = layoutAdapter({ contentQueryServices: w.services });
  for (const kind of ["architecture", "marketecture"])
    assert.deepEqual(await adapter.guide({ kind }), engine.layoutGuide(kind));
  const result = await adapter.report({
    actor: w.as("bob"),
    input: { documentId: w.documentId },
  });
  assert.equal(result.report.kind, "architecture");
  const sketched = await adapter.sketch({
    actor: w.as("bob"),
    input: { documentId: w.documentId },
  });
  assert.equal(sketched.sketch.kind, "architecture");
  assert.throws(() => layoutAdapter({}), /content query services/);
});

// ---- the layout sketch (diagram_render) -----------------------------------------------

test("service: a sketch takes layout_report's input and validation and answers the engine's sketch", async () => {
  const w = world();
  const actor = w.as("bob");
  const result = await w.services.layoutSketch({
    actor,
    input: yamlInput(FIXTURE),
  });
  assert.deepEqual(
    { valid: result.valid, diagnostics: result.diagnostics },
    await w.services.validate({ actor, input: yamlInput(FIXTURE) }),
  );
  assert.equal(result.valid, true);
  assert.equal(Object.hasOwn(result, "report"), false);
  const checked = engine.checkText(FIXTURE, engine.ICON_NAMES, {});
  assert.deepEqual(
    result.sketch,
    await engine.layoutSketch({ spec: checked.spec, view: checked.view }),
  );
  assert.equal(result.sketch.format, "svg");
  assert.match(
    result.sketch.svg,
    /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /,
  );
  const tb = await w.services.layoutSketch({
    actor,
    input: yamlInput(FIXTURE, { direction: "TB" }),
  });
  assert.equal(tb.sketch.direction, "TB");
  // `limit` and `labelGrowth` belong to the diagram_write summary, not to the sketch.
  for (const input of [
    yamlInput(FIXTURE, { limit: 40 }),
    yamlInput(FIXTURE, { labelGrowth: false }),
    yamlInput(FIXTURE, { direction: "RL" }),
    { documentId: w.documentId, limit: 40 },
  ])
    await assert.rejects(
      w.services.layoutSketch({ actor, input }),
      (error) => error.code === "invalid-input" && !error.reason,
      JSON.stringify(input),
    );
  for (const input of [null, [], "yaml"])
    await assert.rejects(
      w.services.layoutSketch({ actor, input }),
      (error) => error.code === "invalid-input",
    );
});

test("service: a stored sketch needs read and authoring access; readers and strangers get not-found", async () => {
  const w = world();
  const fromYaml = await w.services.layoutSketch({
    actor: w.as("bob"),
    input: yamlInput(FIXTURE),
  });
  w.calls.length = 0;
  const head = await w.services.layoutSketch({
    actor: w.as("bob"),
    input: { documentId: w.documentId, revisionId: w.revisionId },
  });
  assert.deepEqual(head, fromYaml);
  assert.ok(
    w.calls.some(
      (c) => c.action === "document.read" && c.resource.id === w.documentId,
    ),
  );
  for (const who of ["alice", "erin"])
    await assert.rejects(
      w.services.layoutSketch({
        actor: w.as(who),
        input: { documentId: w.documentId },
      }),
      (error) => error.code === "not-found",
      who,
    );
});

test("service: an invalid sketch is null with spec_validate's diagnostics; kinds and sizes are refused as sketches", async () => {
  const w = world();
  const actor = w.as("bob");
  const bad =
    'diagram: "1"\nzones:\n  - id: a\n    children: 7\nflows: [a -> nowhere]\n';
  const invalid = await w.services.layoutSketch({
    actor,
    input: yamlInput(bad),
  });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.sketch, null);
  assert.deepEqual(
    { valid: invalid.valid, diagnostics: invalid.diagnostics },
    await w.services.validate({ actor, input: yamlInput(bad) }),
  );
  assert.equal(invalid.yaml, bad);
  assert.equal(Object.keys(invalid).includes("yaml"), false);

  await assert.rejects(
    w.services.layoutSketch({
      actor,
      input: yamlInput(sequence, {
        schemaVersion: sequence.match(/diagram: "(\d)"/)?.[1] ?? "1",
      }),
    }),
    (error) =>
      typed("unsupported-kind")(error) &&
      /^Layout sketches cover/.test(error.message),
  );
  const under = Math.floor((LAYOUT_REPORT_LIMITS.architecture - 4) / 8);
  const ok = await w.services.layoutSketch({
    actor,
    input: yamlInput(largeArchitecture(under)),
  });
  assert.equal(ok.sketch.kind, "architecture");
  await assert.rejects(
    w.services.layoutSketch({
      actor,
      input: yamlInput(largeArchitecture(under + 1)),
    }),
    (error) =>
      typed("too-large")(error) &&
      /too large for a layout sketch/.test(error.message),
  );
});

test("service: a sketch the engine cannot draw is unavailable, not bad input", async () => {
  const w = world({
    layoutEngine: {
      ...engine,
      layoutSketch: () => {
        throw new Error("private engine detail");
      },
    },
  });
  await assert.rejects(
    w.services.layoutSketch({ actor: w.as("bob"), input: yamlInput(FIXTURE) }),
    (error) => error.code === "unavailable" && !/private/.test(error.message),
  );
});

test("service: an engine that cannot load is unavailable, not bad input", async () => {
  const services = createContentQueryServices({
    store: { read: () => assert.fail("no store use") },
    tenantId: TENANT,
    loadLayoutEngine: () => {
      throw new Error("private engine detail");
    },
  });
  await assert.rejects(
    services.layoutGuide({ kind: "architecture" }),
    (error) => error.code === "unavailable" && !/private/.test(error.message),
  );
});

test("timing summary over the corpus and fixtures", async (t) => {
  // DG-348: the starter folders with the active organization pack's files layered over them.
  const layered = layeredWorkspace();
  const dirs = [
    join(root, "scripts/fixtures/layout-quality"),
    join(layered, "examples"),
    join(layered, "templates"),
    join(layered, "components"),
    join(layered, "starters/architecture"),
    join(layered, "starters/marketecture"),
  ];
  const files = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true }))
      if (entry.isDirectory()) await walk(join(dir, entry.name));
      else if (/\.ya?ml$/.test(entry.name)) files.push(join(dir, entry.name));
  };
  for (const dir of dirs) await walk(dir).catch(() => {});
  const times = [];
  let largest = 0;
  for (const file of files) {
    const checked = engine.checkText(
      await readFile(file, "utf8"),
      engine.ICON_NAMES,
      {},
    );
    if (
      !checked.spec ||
      !engine.LAYOUT_REPORT_KINDS.includes(engine.diagramKind(checked.spec))
    )
      continue;
    const size = checked.spec.nodes.length + checked.spec.edges.length;
    largest = Math.max(largest, size);
    const input = { spec: checked.spec, view: checked.view };
    await engine.layoutReport(input);
    const start = performance.now();
    await engine.layoutReport(input);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const at = (q) =>
    times[Math.min(times.length - 1, Math.floor(q * times.length))];
  t.diagnostic(
    `layout report over ${times.length} diagrams: p50 ${at(0.5).toFixed(1)} ms, p95 ${at(0.95).toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms; largest ${largest} nodes+flows, cap ${LAYOUT_REPORT_LIMITS.architecture}`,
  );
  assert.ok(times.length >= 10);
  assert.ok(largest <= LAYOUT_REPORT_LIMITS.architecture);
});
