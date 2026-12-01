// DG-82: the dialect guide the hosted MCP endpoint sends (the guide tool,
// verb write; spec_guide and the instructions until DG-333) must be true for the engine the managed
// platform validates with. Every claim is checked against that engine, built
// exactly as the image builds it, and the enumerations against the
// generated dialect 1 schema. DG-117: guide write's Layout section and
// layout_report run here over the same engine.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import {
  createContentCompatibility,
  hashContent,
} from "../../server/managed/content-compatibility.mjs";
import {
  DIAGNOSTIC_MEANINGS,
  DIALECT_ENUMS,
  DIALECT_EXAMPLE,
  DIALECT_RULES,
  EXAMPLE_GLYPHS,
  EXAMPLE_ICONS,
  ICON_PACKS,
} from "../../server/managed/mcp/dialect-guide.mjs";
import {
  CATALOG_AUTHORING_EXAMPLE,
  HOSTED_KINDS,
  KIND_GUIDES,
} from "../../server/managed/mcp/kind-guide.mjs";
import { AUTHORING_RULES } from "../../server/authoring-guidance.mjs";
import { instructionsFor } from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import { createContentQueryServices } from "../../server/managed/content-query-services.mjs";
import { layoutAdapter } from "../../server/managed/routes/mcp.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { testFixturePath } from "./helpers/dialect-fixtures.mjs";

const work = await mkdtemp(join(tmpdir(), "atlas-mcp-dialect-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const adapter = createContentCompatibility({ loadEngine: () => engine });
const readJson = async (path) =>
  JSON.parse(await readFile(new URL(`../../${path}`, import.meta.url), "utf8"));

/** `severity:code` of every issue the managed engine reports for `yaml`. */
async function issuesOf(yaml) {
  const result = await adapter.inspectContent({ yamlText: yaml });
  return result.issues.map((issue) => `${issue.severity}:${issue.code}`);
}

test("the guide describes the dialect the managed engine reads and writes", () => {
  assert.equal(engine.DIALECT_VERSION, "1");
  assert.ok(engine.READ_VERSIONS.includes("1"));
  assert.match(DIALECT_EXAMPLE, /^diagram: "1"\n/);
});

test("the guide's example validates without a single diagnostic", async () => {
  const result = await adapter.inspectContent({ yamlText: DIALECT_EXAMPLE });
  assert.equal(result.ok, true);
  assert.equal(result.status, "valid");
  assert.deepEqual(result.issues, []);
});

const DIALECT_TEXT = DIALECT_RULES.join("\n");

test("MCP guidance exposes protocol identity, text fallback and immutable pin retention", () => {
  assert.match(DIALECT_TEXT, /protocolRef/);
  assert.match(DIALECT_TEXT, /Explicit protocol text wins/);
  assert.match(DIALECT_TEXT, /catalog label is displayed/);
  assert.match(
    DIALECT_TEXT,
    /omit dependencySelections to retain its immutable pins/,
  );
  // The pin rule is the dialect rules' alone (DG-113 removed local mode's copy in the session
  // rules).
  assert.match(DIALECT_TEXT, /explicit selections replace all pins/);
  assert.doesNotMatch(AUTHORING_RULES, /never supply only new references/);
  for (const kind of ["sequence", "marketecture", "process", "erd", "tree"])
    assert.ok(
      KIND_GUIDES[kind].rules.some((rule) => rule.includes("protocolRef")),
      kind,
    );
  assert.match(DIALECT_TEXT, /usableIn restricts node placement only/);
  assert.doesNotMatch(AUTHORING_RULES, /usableIn limits node placement only/);
});

test("the guide's enumerations are exactly dialect 1's", async () => {
  const schema = await readJson("schema/arch-diagram.v1.schema.json");
  const zone = schema.$defs.zone.properties;
  const node = schema.$defs.node.properties;
  const flow = schema.$defs.flowObject.properties;
  const root = schema.properties;
  assert.deepEqual(
    {
      owner: zone.owner.enum,
      zoneKind: zone.kind.enum,
      nodeType: node.type.enum,
      variant: node.variant.enum,
      tone: node.tone.enum,
      status: node.status.enum,
      flowKind: flow.kind.enum,
      flowStyle: flow.style.enum,
      secure: flow.secure.enum,
      direction: root.direction.enum,
      nodeStyle: root.nodeStyle.enum,
      legend: root.legend.anyOf[0].enum,
    },
    JSON.parse(JSON.stringify(DIALECT_ENUMS)),
  );
  assert.deepEqual(zone.status.enum, DIALECT_ENUMS.status);
  assert.deepEqual(schema.$defs.style.properties.tone.enum, DIALECT_ENUMS.tone);
  // Every value is written into the guide as "key (a|b|c)".
  for (const values of Object.values(DIALECT_ENUMS))
    assert.ok(DIALECT_TEXT.includes(`(${values.join("|")}`), values.join());
});

test("every value, pack and icon the guide names is accepted without a warning", async () => {
  const kinds = DIALECT_ENUMS.zoneKind.map(
    (kind, i) => `  - id: z${i}\n    owner: saas\n    kind: ${kind}\n`,
  );
  const owners = DIALECT_ENUMS.owner.map(
    (owner, i) => `  - id: o${i}\n    owner: ${owner}\n`,
  );
  const packs = ICON_PACKS.map(
    (pack, i) => `  - id: p${i}\n    owner: saas\n    provider: ${pack}\n`,
  );
  const icons = [
    ...EXAMPLE_ICONS,
    ...EXAMPLE_GLYPHS.map((glyph) => `lucide/${glyph}`),
  ].map((icon, i) => `  - id: i${i}\n    icon: ${icon}\n`);
  const types = DIALECT_ENUMS.nodeType
    .filter((type) => type !== "note")
    .map((type, i) => `  - id: t${i}\n    type: ${type}\n`);
  const flows = DIALECT_ENUMS.flowKind.map(
    (kind, i) =>
      `  - t${i} -> t${(i + 1) % types.length}: { kind: ${kind}, style: ${DIALECT_ENUMS.flowStyle[i % 3]}, secure: ${DIALECT_ENUMS.secure[i]}, step: ${i + 1} }\n`,
  );
  const yaml = [
    'diagram: "1"\n',
    "zones:\n",
    ...kinds,
    ...owners,
    ...packs,
    "nodes:\n",
    ...icons,
    ...types,
    "  - id: memo\n    type: note\n    text: A note.\n",
    ...DIALECT_ENUMS.tone.map(
      (tone, i) =>
        `  - id: tone${i}\n    tone: ${tone}\n    status: ${DIALECT_ENUMS.status[i % 4]}\n    variant: ${DIALECT_ENUMS.variant[i % 2]}\n`,
    ),
    "flows:\n",
    ...flows,
    "  - t2 <-> z0\n",
  ].join("");
  assert.deepEqual(await issuesOf(yaml), []);
  for (const direction of DIALECT_ENUMS.direction)
    for (const [i, nodeStyle] of DIALECT_ENUMS.nodeStyle.entries())
      assert.deepEqual(
        await issuesOf(
          `diagram: "1"\ndirection: ${direction}\nnodeStyle: ${nodeStyle}\nlegend: ${DIALECT_ENUMS.legend[i]}\nnodes: [{ id: a }]\n`,
        ),
        [],
      );
});

test("each rule the guide states produces the code it names", async () => {
  const cases = [
    // References need a pin: without one, ref-missing.
    ['nodes: [{ id: a, ref: "catalog/aws/rds" }]', "error:ref-missing"],
    ['nodes: [{ id: a, ref: "ws/team/tenant" }]', "error:ref-missing"],
    // Unknown keys and icons, and a top-level zone without owner: warnings.
    ["nodes: [{ id: a, colour: red }]", "warning:unknown-prop"],
    ["nodes: [{ id: a, icon: lucide/no-such-glyph }]", "warning:unknown-icon"],
    ["zones: [{ id: z }]", "warning:missing-owner"],
    // Zone keys and node keys never mix in one entry.
    [
      "zones:\n  - id: z\n    owner: saas\n    children:\n      - id: a\n        kind: vnet\n        type: service",
      "error:ambiguous-entry",
    ],
    // Ids, one id space, flows between existing ids.
    ['nodes: [{ id: "my api" }]', "error:bad-id"],
    ["nodes: [{ id: a- }]", "error:bad-id"],
    ["nodes: [{ id: a }, { id: a }]", "error:duplicate-id"],
    ["nodes: [{ id: a }]\nflows: [a -> b]", "error:unknown-endpoint"],
    ["nodes: [{ id: a }, { id: b }]\nflows: [a => b]", "error:bad-flow"],
    ["nodes: [{ id: a, type: database }]", "error:not-in-enum"],
    // A note takes no flows.
    [
      "nodes: [{ id: a }, { id: n, type: note, text: Hi }]\nflows: [a -> n]",
      "error:no-port",
    ],
    // External nodes stay outside zones; never write positions.
    [
      "zones:\n  - id: z\n    owner: saas\n    children:\n      - id: a\n        type: external",
      "warning:external-in-zone",
    ],
    [
      "nodes: [{ id: a, position: { x: 1, y: 2 } }]",
      "error:position-without-manual",
    ],
  ];
  const severity = new Map();
  for (const [body, expected] of cases) {
    const issues = await issuesOf(`diagram: "1"\n${body}\n`);
    assert.deepEqual(issues, [expected], body);
    const [level, code] = expected.split(":");
    severity.set(code, level);
    assert.ok(Object.hasOwn(DIAGNOSTIC_MEANINGS, code), `meaning of ${code}`);
  }
  // The codes the guide calls errors and warnings are exactly that.
  const rules = DIALECT_RULES.join("\n");
  for (const code of [
    "unknown-endpoint",
    "duplicate-id",
    "bad-flow",
    "not-in-enum",
    "ref-missing",
  ]) {
    assert.ok(rules.includes(code), code);
    assert.equal(severity.get(code), "error", code);
  }
  for (const code of ["unknown-prop", "unknown-icon", "missing-owner"]) {
    assert.ok(rules.includes(code), code);
    assert.equal(severity.get(code), "warning", code);
  }
  // An underscore may start an id; a zone may be a flow end.
  assert.deepEqual(
    await issuesOf(
      'diagram: "1"\nzones: [{ id: z, owner: saas }]\nnodes: [{ id: _a }]\nflows: [_a -> z]\n',
    ),
    [],
  );
});

test("diagnostic meanings name only codes of the contract", async () => {
  const contract = await readJson("schema/managed-api.v1.json");
  const codes = contract.components.schemas.Diagnostic.properties.code.enum;
  for (const [code, meaning] of Object.entries(DIAGNOSTIC_MEANINGS)) {
    assert.ok(codes.includes(code), code);
    assert.ok(meaning.length > 10 && meaning.length <= 200, code);
  }
});

/** Every string of a guide answer, joined: what a client reads. */
const servedText = (value) =>
  typeof value === "string"
    ? value
    : value && typeof value === "object"
      ? Object.values(value).map(servedText).join("\n")
      : "";

/** The guide facade over the stub adapters (static text, no actor). */
const guideOf = (adapters = {}) =>
  createManagedTools(adapters).find((entry) => entry.name === "guide");

// DG-333: the instructions are a router; the guide (verb write) carries the
// whole dialect guide the instructions carried before.
test("the guide carries the whole dialect guide; the instructions route to it and point nowhere a client cannot go", async () => {
  for (const names of [["spec_validate", "guide"], []]) {
    const text = instructionsFor(names);
    assert.doesNotMatch(text, /docs\/|\.md\b|repository/);
  }
  assert.match(instructionsFor(["guide"]), /guide \{verb: "start"\}/);
  const served = await guideOf().run({ state: {}, args: { verb: "write" } });
  assert.deepEqual(served.rules, [...DIALECT_RULES]);
  assert.equal(served.example, DIALECT_EXAMPLE);
  const text = servedText(served);
  // Every dialect rule reaches the client.
  for (const rule of DIALECT_RULES) assert.ok(text.includes(rule), rule);
  assert.doesNotMatch(text, /docs\/|\.md\b/);
  // A router: the whole instructions stay under 8,000 characters.
  assert.ok(instructionsFor(["spec_validate", "guide"]).length < 8000);
});

test("the instructions for every hosted tool stay under 8,000 characters", async () => {
  // What a server with every adapter sends: the contract's whole tool list,
  // which adds the component tools to the confirmation list.
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const names = contract["x-managed-mcp"].tools.map((tool) => tool.name);
  assert.ok(names.includes("component_publish"));
  const text = instructionsFor(names);
  assert.ok(text.length < 8000, String(text.length));
  // DG-333: the confirmation list names actions, not tools a core-only
  // client cannot see (component_publish, component_replace, admin_*).
  assert.match(
    text,
    /publishing or replacing a component, and every administrator change/,
  );
  // The session rules moved to guide verb start.
  const start = await guideOf().run({ state: {}, args: { verb: "start" } });
  assert.match(start.sessionRules, /Reconciliation: avoid workspace_tree/);
});

test("all hosted kind examples validate and expose visual selection sketches", async () => {
  assert.deepEqual(
    HOSTED_KINDS.map(({ kind }) => kind),
    [
      "architecture",
      "marketecture",
      "process",
      "sequence",
      "erd",
      "tree",
      "illustration",
    ],
  );
  for (const { kind, sketch } of HOSTED_KINDS) {
    assert.ok(sketch.length > 10, kind);
    const guide = KIND_GUIDES[kind];
    if (!guide) continue;
    for (const example of [
      guide.example,
      guide.drawingExample,
      guide.figureExample,
    ]) {
      if (example === undefined) continue;
      const result = await adapter.inspectContent({ yamlText: example });
      assert.equal(
        result.ok,
        true,
        `${kind}: ${JSON.stringify(result.issues)}`,
      );
      assert.deepEqual(result.issues, [], kind);
    }
  }
  // DG-183: the free-drawing example draws, animates and tells a story over its parts.
  const drawing = KIND_GUIDES.illustration.drawingExample;
  assert.match(drawing, /\nsvg: \|\n/);
  assert.match(drawing, /data-motion="draw flow"/);
  assert.match(drawing, /data-motion="pulse"/);
  assert.match(drawing, /\nparts:\n/);
  assert.match(drawing, /callouts: \[\{ at: status/);
  // DG-472: the figure example is a figure model body, saved by the hosted content engine above
  // as any illustration file is; it holds the model, never a still.
  const figure = KIND_GUIDES.illustration.figureExample;
  assert.match(figure, /\nfigure:\n {2}model: atlas-figure\/1\n/);
  assert.doesNotMatch(figure, /\n(?:svg|elements|arrows|scene):/);
  assert.doesNotMatch(figure, /<svg/);
  // DG-333: the shared session rules are served by guide verb start.
  const start = await guideOf().run({ state: {}, args: { verb: "start" } });
  assert.equal(start.sessionRules, AUTHORING_RULES);
});

test("DG-333, DG-113: one authoring text, the hosted server's, stating each rule once", async () => {
  for (const shared of [/Mandatory reuse order/, /Reconciliation mode:/])
    assert.match(AUTHORING_RULES, shared);
  // The hosted browser and reuse lines; the removed local mode's browser loop and preview flag
  // are gone.
  assert.match(AUTHORING_RULES, /Live browser: diagram tools return canvasUrl/);
  assert.match(AUTHORING_RULES, /component_list/);
  assert.doesNotMatch(
    AUTHORING_RULES,
    /Live browser is part of authoring|&canvas=only|Local view URLs/,
  );
  // guide verb write serves the dialect rules and the authoring rules
  // together; each protocol rule appears once.
  const write = await guideOf().run({ state: {}, args: { verb: "write" } });
  const served = JSON.stringify(write);
  for (const rule of [
    /Explicit protocol text wins/g,
    /usableIn (limits|restricts) node placement only/g,
  ])
    assert.equal(served.match(rule)?.length ?? 0, 1, String(rule));
});

test("hosted catalog authoring example validates as a new governed parts source", async () => {
  const catalog = createCatalogCompatibility({
    loadEngine: () => ({ ...engine, RELEASE_CATALOG: undefined }),
  });
  const example = CATALOG_AUTHORING_EXAMPLE;
  assert.equal(example.kind, "catalog-entry");
  assert.equal(example.schemaVersion, "1");
  const result = await catalog.inspectCatalogSources({
    sources: [],
    requestedReferences: [],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "guide-example",
      slots: [
        { format: "atlas-catalog-v1", role: "hierarchy", vendor: null },
        { format: "atlas-catalog-v1", role: "vendor", vendor: "custom" },
        example.catalogSource,
      ].map((descriptor) => ({ descriptor, documentId: null })),
    },
    candidate: {
      documentId: null,
      targetDocumentId: null,
      descriptor: example.catalogSource,
      yamlText: example.yaml,
      contentHash: hashContent(example.yaml),
    },
  });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.equal(result.canPublish, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.diagnostics, []);
});
const STUBS = Object.fromEntries(
  [
    "reads",
    "writes",
    "history",
    "deletions",
    "personal",
    "proposals",
    "moves",
  ].map((name) => [name, {}]),
);

// ---- DG-117: the Layout section and layout_report over the real engine --------------

// DG-333: moved from spec_guide to guide verb write.
test("guide write's Layout section is the engine's generated guide and names every layout key", async () => {
  const layout = layoutAdapter({
    contentQueryServices: {
      layoutReport: async () => {
        throw new Error("not used");
      },
      layoutSketch: async () => {
        throw new Error("not used");
      },
      layoutGuide: async ({ kind }) => engine.layoutGuide(kind),
    },
  });
  const tools = createManagedTools({ ...STUBS, layout });
  const guideTool = tools.find((entry) => entry.name === "guide");
  const plainGuide = createManagedTools(STUBS).find(
    (entry) => entry.name === "guide",
  );
  const specGuide = {
    run: ({ args }) =>
      guideTool.run({ state: {}, args: { verb: "write", ...args } }),
  };
  for (const kind of ["architecture", "marketecture"]) {
    const guide = await specGuide.run({ args: { kind } });
    const generated = engine.layoutGuide(kind);
    assert.equal(guide.layout, generated.text, kind);
    assert.match(guide.layout, /^## Layout\n/, kind);
    assert.ok(generated.keys.length > 0, kind);
    for (const { key } of generated.keys)
      assert.ok(guide.layout.includes(key), `${kind}: ${key}`);
    // Appended: the kind's own guide is otherwise unchanged.
    // DG-343: the groups note is derived from the text, so the Layout section's
    // own tool names (layout_report, a diagrams tool) add to it.
    const { layout: _layout, groups, ...rest } = guide;
    const { groups: _plainGroups, ...plain } = await plainGuide.run({
      state: {},
      args: { verb: "write", kind },
    });
    assert.deepEqual(rest, plain, kind);
    // DG-343: asserted unconditionally. The architecture Layout section names
    // layout_report and the note names its group; the marketecture section
    // does not name it (the engine's text), so its note does not either.
    const named = kind === "architecture";
    assert.equal(/\blayout_report\b/.test(guide.layout), named, kind);
    assert.equal(
      /diagrams group: [^;]*\blayout_report\b/.test(groups ?? ""),
      named,
      kind,
    );
  }
  assert.equal(
    (await specGuide.run({ args: {} })).layout,
    engine.layoutGuide("architecture").text,
  );
  for (const kind of ["process", "sequence", "erd", "tree"])
    assert.equal(
      Object.hasOwn(await specGuide.run({ args: { kind } }), "layout"),
      false,
      kind,
    );
});

// The layout service over a fake read transaction, the injected facts loader and the real
// policy over the shared policy fixture (as managed-layout-report.test.mjs does): folder
// `team` with bob contributor and alice reader; erin has no grant.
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
function layoutWorld(yaml) {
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
    yaml,
    schemaVersion: "1",
    dependencies: [],
    catalogSnapshots: [],
    manifest: { version: 2, registrationSnapshot: null, catalogSnapshots: [] },
    reviewBasePublicationId: null,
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
    factsLoader: {
      load: async () => ({ ...structuredClone(facts), readRemaining: {} }),
    },
    contentCompatibility: adapter,
    catalogCompatibility: {
      builtInReferences: async () => new Set(),
      releaseContextDescriptors: async () => [],
    },
    loadLayoutEngine: () => engine,
  });
  const tools = createManagedTools({
    ...STUBS,
    layout: layoutAdapter({ contentQueryServices: services }),
  });
  const layoutReport = tools.find((entry) => entry.name === "layout_report");
  const as = (who) => {
    current = { ...base.actors[who], sessionId: randomUUID() };
    return current;
  };
  /** The tool's result, or the client-visible tool error body. */
  async function call(who, args) {
    const state = {};
    try {
      return await layoutReport.run({ actor: as(who), args, state });
    } catch (error) {
      const result = toolError(error, {
        mapError: layoutReport.mapError,
        requestId: "r",
        extra: layoutReport.errorExtra(state),
      });
      return JSON.parse(result.content[0].text);
    }
  }
  return { call, documentId, revisionId };
}

const PEERS = await readFile(
  testFixturePath("scripts/fixtures/layout-quality/peer-environments.yaml"),
  "utf8",
);

test("layout_report returns the engine's report and advisories for the peers fixture", async () => {
  const w = layoutWorld(PEERS);
  const result = await w.call("bob", { yaml: PEERS, schemaVersion: "1" });
  assert.equal(result.valid, true, JSON.stringify(result));
  assert.equal(result.diagnosticCount, 0);
  const checked = engine.checkText(PEERS, engine.ICON_NAMES, {});
  const expected = await engine.layoutReport({
    spec: checked.spec,
    view: checked.view,
  });
  assert.deepEqual(result.report, JSON.parse(JSON.stringify(expected)));
  assert.equal(result.report.sizing, "estimate");
  assert.ok(result.report.advisories.length > 0);
  assert.ok(
    result.report.advisories.some(
      (advisory) => Array.isArray(advisory.patch) && advisory.patch.length > 0,
    ),
  );
  assert.match(
    result.report.summary,
    new RegExp(`${result.report.advisories.length} advisor`),
  );
  const tb = await w.call("bob", {
    yaml: PEERS,
    schemaVersion: "1",
    direction: "TB",
  });
  assert.equal(tb.report.direction, "TB");
});

test("layout_report on a saved diagram respects permissions like spec_validate's revision scope", async () => {
  const w = layoutWorld(PEERS);
  const fromYaml = await w.call("bob", { yaml: PEERS, schemaVersion: "1" });
  assert.deepEqual(await w.call("bob", { documentId: w.documentId }), fromYaml);
  assert.deepEqual(
    await w.call("bob", { documentId: w.documentId, revisionId: w.revisionId }),
    fromYaml,
  );
  // alice reads the folder but may not author; erin has no grant.
  for (const who of ["alice", "erin"]) {
    const refused = await w.call(who, { documentId: w.documentId });
    assert.equal(refused.code, "not-found", who);
    assert.equal(refused.reason, undefined, who);
  }
});

test("layout_report refuses other kinds and oversized diagrams with invalid-request and a reason", async () => {
  const w = layoutWorld(PEERS);
  const sequence = await w.call("bob", {
    yaml: KIND_GUIDES.sequence.example,
    schemaVersion: KIND_GUIDES.sequence.schemaVersion,
  });
  assert.equal(sequence.code, "invalid-request");
  assert.equal(sequence.reason, "unsupported-kind");
  assert.match(sequence.message, /sequence diagram/);
  assert.match(sequence.hint, /spec_validate/);

  // 4 zones, 80 services and 80 flows: 164 above the architecture cap of 120.
  const lines = ['diagram: "1"', "zones:"];
  for (let z = 0; z < 4; z++) {
    lines.push(`  - id: z${z}`, `    title: Zone ${z}`, "    children:");
    for (let i = 0; i < 20; i++)
      lines.push(`      - id: n${z}x${i}`, `        title: Service ${i}`);
  }
  lines.push("flows:");
  for (let z = 0; z < 4; z++)
    for (let i = 0; i < 20; i++)
      lines.push(`  - n${z}x${i} -> n${(z + 1) % 4}x${i}`);
  const large = await w.call("bob", {
    yaml: `${lines.join("\n")}\n`,
    schemaVersion: "1",
  });
  assert.equal(large.code, "invalid-request");
  assert.equal(large.reason, "too-large");
  assert.match(large.message, /at most 120/);
  assert.doesNotMatch(large.message, /[{}<>]/);
});
