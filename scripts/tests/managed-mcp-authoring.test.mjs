// DG-112: local MCP's spec_compile and compose_* on the hosted endpoint give
// what the removed local mode gave for the same text. The hosted side runs the private
// content engine (built here, as the managed image builds it) through the
// hosted tools; the expected side is what the local tools computed (DG-113
// removed them), rebuilt from the spec bridge on the app's Vite module
// pipeline and the shared compose edits, over the repository catalog (read only).
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createAuthoringServices } from "../../server/managed/authoring-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createSpecBridge } from "./helpers/spec-bridge.mjs";
import { COMPOSE_EDITS } from "../../server/compose-edits.mjs";
import {
  erdFromTablesAndKeys,
  MODEL_IMPORT,
} from "../../server/tables-and-keys-erd.mjs";
import * as localCatalog from "../../server/catalog-fs.mjs";

import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const work = await mkdtemp(join(tmpdir(), "atlas-mcp-authoring-"));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const vite = await ssrTestServer(root);
after(async () => {
  await vite.close();
  await rm(work, { recursive: true, force: true });
});
const bridge = createSpecBridge(vite);
const surface = await bridge.load();
// The repository catalog as the removed local mode read it: the same entries feed both
// sides, so any difference is the compile or the edit, not the catalog.
const local = await localCatalog.readAll(surface.ICON_NAMES);
const images = Object.fromEntries(
  [...surface.ICON_NAMES]
    .filter((name) => name.startsWith("custom/"))
    .map((name) => [name, {}]),
);

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACTOR = { id: ID(100) };
const ETAG = '"e1"';

/** The hosted tools over fakes: one diagram document whose head is `yaml`. */
function hosted({ yaml, kind = "diagram", saveRevision } = {}) {
  const saved = [];
  const catalogReads = [];
  const document = {
    id: ID(2),
    kind,
    headRevisionId: ID(3),
    visibility: "shared",
  };
  const reads = {
    getDocument: async ({ documentId }) => {
      if (documentId !== ID(2)) throw new StoreError("not-found");
      return { value: document, etag: ETAG };
    },
    getRevision: async ({ revisionId }) => ({
      id: revisionId,
      yaml,
      schemaVersion: "1",
    }),
  };
  const created = [];
  const writes = {
    createDocument: async (call) => {
      created.push(call);
      return { value: { id: ID(9), kind: call.input.kind }, etag: '"e1"' };
    },
    saveRevision:
      saveRevision ??
      (async (call) => {
        if (call.ifMatch !== ETAG || call.input.expectedRevisionId !== ID(3))
          throw new StoreError("precondition-failed");
        saved.push(call);
        return {
          value: { id: ID(4), yaml: call.input.yaml, valid: true },
          etag: '"e2"',
        };
      }),
  };
  const catalog = {
    readAll: async ({ actor }) => {
      catalogReads.push(actor);
      return { entries: local.entries, images, problems: [] };
    },
  };
  const validation = {
    validate: async () => ({ valid: true, diagnostics: [] }),
    ...createAuthoringServices({ loadEngine: () => engine, catalog }),
  };
  const stub = {};
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads,
      writes,
      history: stub,
      deletions: stub,
      personal: stub,
      proposals: stub,
      moves: stub,
      validation,
      catalog,
    }),
  });
  const call = async (name, args, actor = ACTOR) => {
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
    const result = response.result;
    assert.ok(result, JSON.stringify(response));
    return {
      ok: result.isError !== true,
      value: JSON.parse(result.content[0].text),
    };
  };
  return { call, saved, created, catalogReads };
}

const json = (value) => JSON.parse(JSON.stringify(value));
/** What local `spec_compile` answered: validation, then the resolved AST. */
const localCompile = async (text) => {
  const { ok, issues } = await bridge.validate(text);
  const { ast } = await bridge.check(text);
  return json({ ok, issues, diagram: ast });
};

/** What local `spec_schema` answered: the v1 schema, or one kind's v2 branch. */
function localSchema({ kind }) {
  if (kind === undefined) return surface.buildArchSchema();
  const { oneOf, $defs, $schema, description } = surface.buildArchSchemaV2();
  const branch = oneOf.find((b) => b.properties?.kind?.const === kind);
  assert.ok(branch, kind);
  return {
    $schema,
    ...branch,
    title: `brand-ui architecture diagram (dialect v2, kind: ${kind})`,
    description,
    $defs,
  };
}

/** What local `diagram_kinds` answered, its starters read from the release starters. */
async function localKinds() {
  const dir = join(layered, "starters");
  return Promise.all(
    surface.DIAGRAM_KINDS.map(async (kind) => {
      let names = [];
      try {
        names = await readdir(join(dir, kind));
      } catch {
        // A kind without a starters folder has no starters.
      }
      const ids = names
        .filter((name) => name.endsWith(".yaml"))
        .map((name) => name.slice(0, -".yaml".length))
        .filter(
          (id) =>
            /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) &&
            !(kind === "erd" && id === MODEL_IMPORT.starter),
        )
        .sort();
      const starters = [];
      for (const id of ids) {
        const meta = surface.starterMeta(
          await readFile(join(dir, kind, `${id}.yaml`), "utf8"),
        );
        starters.push({
          id,
          label: meta.label || id,
          ...(meta.summary && { summary: meta.summary }),
        });
      }
      return {
        kind,
        label: surface.KIND_LABELS[kind],
        drawn: surface.IMPLEMENTED_KINDS.includes(kind),
        bestFor: surface.KIND_BEST_FOR[kind],
        starters,
      };
    }),
  );
}

const COMMENTED = [
  "# Exact header comment",
  'diagram: "1"',
  "title: Shop # trailing comment",
  "zones:",
  "  - id: edge",
  "    title: Edge",
  "    children:",
  "      # a comment inside the zone",
  "      - id: web",
  "        title: Web",
  "nodes:",
  "  - id: db # the store",
  "    title: Database",
  "    type: datastore",
  "  - id: fn",
  "    ref: catalog/aws/compute/lambda",
  "flows:",
  "  - web -> db: Reads # keep me",
  "",
].join("\n");

test("spec_compile answers exactly what local spec_compile answers", async () => {
  const { call, catalogReads } = hosted();
  for (const text of [
    COMMENTED,
    'diagram: "1"\nnodes:\n  - id: a\n    icon: no/such\nflows:\n  - a -> missing\n',
    "not: [valid",
    'diagram: "9"\nnodes: []\n',
    'diagram: "2"\nkind: sequence\ntitle: Seq\nparticipants:\n  - id: a\n  - id: b\nmessages:\n  - a -> b: Hello\n',
  ]) {
    const result = await call("spec_compile", { text });
    assert.equal(result.ok, true, JSON.stringify(result.value));
    assert.deepEqual(result.value, await localCompile(text), text);
  }
  // The catalog is read as the person, through the catalog services.
  assert.deepEqual(catalogReads.at(-1), ACTOR);
});

// DG-112: spec_schema and diagram_kinds are static dialect tools: the same input gives
// local's output, and the hosted tool reads no catalog.
test("spec_schema answers exactly what local spec_schema answers", async () => {
  const { call, catalogReads } = hosted();
  for (const args of [{}, ...surface.DIAGRAM_KINDS.map((kind) => ({ kind }))]) {
    const result = await call("spec_schema", args);
    assert.equal(result.ok, true, JSON.stringify(args));
    assert.deepEqual(
      result.value,
      json(localSchema(args)),
      JSON.stringify(args),
    );
  }
  assert.equal(catalogReads.length, 0);
  // An unknown kind is refused by the input schema, with the valid values named.
  const refused = await call("spec_schema", { kind: "gantt" });
  assert.equal(refused.ok, false);
});

test("the tools' kind enum is the app's DIAGRAM_KINDS", () => {
  const { DIAGRAM_KINDS } = engine;
  assert.deepEqual([...DIAGRAM_KINDS], [...surface.DIAGRAM_KINDS]);
});

test("diagram_kinds lists local's kinds and the starters the release bundles", async () => {
  const { call, catalogReads } = hosted();
  const result = await call("diagram_kinds", {});
  assert.equal(result.ok, true, JSON.stringify(result.value));
  const expected = json(await localKinds());
  const hostedKinds = result.value.kinds;
  assert.deepEqual(
    hostedKinds.map(({ starters: _starters, ...rest }) => rest),
    expected.map(({ starters: _starters, ...rest }) => rest),
  );
  // The test checkout's workspace/starters is the release content: same ids, labels, summaries.
  const bundled = await readdir(join(layered, "starters"), {
    recursive: true,
  });
  const files = bundled.filter((path) => path.endsWith(".yaml")).sort();
  assert.ok(files.length > 0);
  assert.deepEqual(
    hostedKinds
      .flatMap(({ kind, starters }) =>
        starters.map(({ id }) => `${kind}/${id}.yaml`),
      )
      .sort(),
    files,
  );
  assert.deepEqual(hostedKinds, expected);
  assert.equal(catalogReads.length, 0);
});

// DG-112: diagram_create's starter argument builds local diagram_create's YAML, byte for byte.
test("diagram_create with a starter writes the bytes local diagram_create writes", async () => {
  const { call, created } = hosted();
  const files = (await readdir(join(layered, "starters"), { recursive: true }))
    .filter((path) => path.endsWith(".yaml"))
    .sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    const [kind, name] = file.split("/");
    const id = name.replace(/\.yaml$/, "");
    const source = await readFile(join(layered, "starters", file), "utf8");
    const expected = surface.starterBody(source, kind);
    const before = created.length;
    const result = await call("diagram_create", {
      folderId: ID(1),
      title: "T",
      starter: id,
      starterKind: kind,
    });
    assert.equal(result.ok, true, `${file}: ${JSON.stringify(result.value)}`);
    assert.equal(created.length, before + 1);
    const { input } = created.at(-1);
    assert.equal(input.yaml, expected, file);
    assert.equal(
      input.schemaVersion,
      kind === "architecture" ? "1" : "2",
      file,
    );
    assert.equal(input.kind, "diagram");
    assert.deepEqual(created.at(-1).actor, ACTOR);
  }
  // starterKind defaults to architecture, as local's kind does.
  const blank = await call("diagram_create", {
    folderId: ID(1),
    title: "T",
    starter: "blank",
  });
  assert.equal(blank.ok, true, JSON.stringify(blank.value));
  assert.equal(
    created.at(-1).input.yaml,
    surface.starterBody(
      await readFile(join(layered, "starters/architecture/blank.yaml"), "utf8"),
      "architecture",
    ),
  );
});

// DG-112: the virtual model-import starter (the active pack's `modelImport.starter` guidance slot).
// Local diagram_create writes `erdFromTablesAndKeys(...).text` verbatim (workspace.mjs), so the
// hosted bytes must equal that text. The model is the banking fixture another builder keeps.
const IMPORT_STARTER = MODEL_IMPORT.starter;
test("diagram_create with the model-import starter writes the bytes local diagram_create writes", async () => {
  const { call, created } = hosted();
  const banking = JSON.parse(
    await readFile(
      join(root, "scripts/tests/fixtures/banking-model.json"),
      "utf8",
    ),
  );
  for (const appId of [undefined, "app-1"]) {
    const expected = erdFromTablesAndKeys(banking, { appId }).text;
    const result = await call("diagram_create", {
      folderId: ID(1),
      title: "T",
      starter: IMPORT_STARTER,
      starterKind: "erd",
      model: banking,
      ...(appId !== undefined && { appId }),
    });
    assert.equal(result.ok, true, JSON.stringify(result.value));
    const { input } = created.at(-1);
    assert.equal(input.yaml, expected);
    assert.equal(input.schemaVersion, "2");
    assert.equal(input.kind, "diagram");
  }
  const before = created.length;
  const bad = [
    { model: banking },
    { starter: "blank", starterKind: "erd", model: banking },
    { starter: IMPORT_STARTER, starterKind: "erd" },
    { starter: IMPORT_STARTER, starterKind: "erd", model: [] },
    { starter: IMPORT_STARTER, starterKind: "erd", model: banking, appId: 5 },
    {
      starter: IMPORT_STARTER,
      starterKind: "erd",
      model: banking,
      schemaVersion: "2",
    },
    { starter: IMPORT_STARTER, starterKind: "erd", model: { qtr: "nope" } },
  ];
  for (const extra of bad) {
    const result = await call("diagram_create", {
      folderId: ID(1),
      title: "T",
      yaml: undefined,
      ...extra,
    });
    assert.equal(result.ok, false, JSON.stringify(Object.keys(extra)));
    assert.equal(result.value.code, "invalid-request");
  }
  assert.equal(created.length, before);
  // The mapper's refusal reads as local's.
  let localMessage;
  try {
    erdFromTablesAndKeys({ qtr: "nope" });
  } catch (error) {
    localMessage = error.message;
  }
  const refused = await call("diagram_create", {
    folderId: ID(1),
    title: "T",
    starter: IMPORT_STARTER,
    starterKind: "erd",
    model: { qtr: "nope" },
  });
  assert.ok(
    JSON.stringify(refused.value).includes(
      `${MODEL_IMPORT.failure}: ${localMessage}. Nothing was written.`,
    ),
    JSON.stringify(refused.value),
  );
});

test("diagram_create refuses a bad starter as invalid-request and writes nothing", async () => {
  const { call, created } = hosted();
  const base = { folderId: ID(1), title: "T" };
  const cases = [
    { starter: "no-such-starter" },
    { starter: "Not A Id" },
    { starter: "blank", starterKind: "gantt" },
    { starter: "hub", starterKind: "erd" },
    { starter: IMPORT_STARTER, starterKind: "erd" },
    { starter: "blank", yaml: 'diagram: "1"\n' },
    { starter: "blank", schemaVersion: "1" },
    { yaml: 'diagram: "1"\n', schemaVersion: "1", starterKind: "erd" },
    {},
    { yaml: 'diagram: "1"\n' },
  ];
  for (const extra of cases) {
    const result = await call("diagram_create", { ...base, ...extra });
    assert.equal(result.ok, false, JSON.stringify(extra));
    assert.equal(result.value.code, "invalid-request", JSON.stringify(extra));
  }
  assert.equal(created.length, 0);
});

// DG-113 moved these from the local diagram_create tests: the refusal names the kind and
// lists every starter that kind has, so a client can pick one without another call.
test("diagram_create's starter refusals name the kind and list its starters", async () => {
  const { call, created } = hosted();
  const base = { folderId: ID(1), title: "T" };
  const refusal = async (extra) => {
    const result = await call("diagram_create", { ...base, ...extra });
    assert.equal(result.ok, false, JSON.stringify(extra));
    return JSON.stringify(result.value);
  };
  for (const { kind, starters } of await localKinds()) {
    const list = starters.length
      ? starters.map((s) => s.id).join(", ")
      : "none yet";
    const text = await refusal({ starter: "no-such", starterKind: kind });
    assert.ok(
      text.includes(
        JSON.stringify(
          `starter "no-such" is not a starter for kind "${kind}"; available: ${list}.`,
        ).slice(1, -1),
      ),
      text,
    );
  }
  const unknown = await refusal({ starter: "blank", starterKind: "gantt" });
  assert.ok(unknown.includes("gantt"), unknown);
  for (const kind of surface.DIAGRAM_KINDS)
    assert.ok(unknown.includes(kind), `${kind}: ${unknown}`);
  assert.equal(created.length, 0);
});

/** Local's edit on `text` with the local surface: the text local compose writes. */
async function localEdit(name, args, text) {
  const { ast } = await bridge.check(text);
  return COMPOSE_EDITS[name](args).edit(text, ast, surface);
}

const PRE = { documentId: ID(2), etag: ETAG, expectedRevisionId: ID(3) };

// DG-113 moved these from the local compose tests: a flow back is written `a <- b`, and a
// protocol reference is checked against the catalog before anything is saved.
test("compose_add_flows writes direction back as a <- b and checks protocol references before saving", async () => {
  {
    const args = {
      flows: [{ from: "fn", to: "db", direction: "back", label: "reply" }],
    };
    const { call, saved } = hosted({ yaml: COMMENTED });
    const result = await call("compose_add_flows", { ...PRE, ...args });
    assert.equal(result.ok, true, JSON.stringify(result.value));
    const written = saved[0].input.yaml;
    assert.match(written, /^ {2}- fn <- db: reply$/m);
    assert.equal(
      written,
      await localEdit("compose_add_flows", args, COMMENTED),
    );
    const { ast } = await bridge.check(written);
    const flow = ast.flows.find((f) => f.from === "fn" && f.to === "db");
    assert.equal(flow?.direction, "back");
  }
  {
    const { call, saved } = hosted({ yaml: COMMENTED });
    const result = await call("compose_add_flows", {
      ...PRE,
      flows: [
        {
          from: "web",
          to: "fn",
          label: "Hub and apps",
          protocol: "HTTPS 443",
          protocolRef: "catalog/generic/protocols/web/https",
          secure: "tls",
        },
      ],
    });
    assert.equal(result.ok, true, JSON.stringify(result.value));
    const checked = await bridge.check(saved[0].input.yaml);
    assert.equal(checked.ok, true, JSON.stringify(checked.issues));
    const flow = checked.ast.flows.find(
      (f) => f.from === "web" && f.to === "fn",
    );
    assert.equal(flow.protocol, "HTTPS 443");
    assert.equal(flow.protocolRef, "catalog/generic/protocols/web/https");
    assert.equal(flow.secure, "tls");
  }
  {
    const { call, saved } = hosted({ yaml: COMMENTED });
    const result = await call("compose_add_flows", {
      ...PRE,
      flows: [
        {
          from: "web",
          to: "fn",
          protocolRef: "catalog/generic/protocols/missing",
        },
      ],
    });
    assert.equal(result.ok, false, JSON.stringify(result.value));
    assert.equal(saved.length, 0);
  }
});

test("compose_* write local's exact text, comments and untouched lines included", async () => {
  const cases = [
    [
      "compose_set",
      { target: "db", patch: { title: "Orders DB", tone: "info" } },
    ],
    [
      "compose_set",
      { target: "flow:web->db", patch: { label: "CDC", step: 1 } },
    ],
    ["compose_set", { target: "", patch: { direction: "LR" } }],
    ["compose_set", { target: "db", patch: { type: null } }],
    [
      "compose_add_nodes",
      { into: "edge", nodes: [{ id: "cdn", title: "CDN", type: "service" }] },
    ],
    ["compose_add_nodes", { nodes: [{ id: "queue", type: "queue" }] }],
    [
      "compose_add_flows",
      { flows: [{ from: "fn", to: "db", label: "Writes", kind: "data" }] },
    ],
  ];
  for (const [name, args] of cases) {
    const { call, saved } = hosted({ yaml: COMMENTED });
    const result = await call(name, { ...PRE, ...args, summary: "MCP edit" });
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result.value)}`);
    assert.equal(saved.length, 1);
    const written = saved[0].input.yaml;
    assert.equal(written, await localEdit(name, args, COMMENTED), name);
    // Every comment on a line the edit does not rewrite survives (a flow edit
    // rewrites that flow's own line, in both modes).
    for (const comment of [
      "# Exact header comment",
      "# trailing comment",
      "# a comment inside the zone",
      "# the store",
      ...(args.target?.startsWith("flow:") ? [] : ["# keep me"]),
    ])
      assert.ok(written.includes(comment), `${name}: ${comment}`);
    // Every line the edit does not touch is byte-identical.
    const kept = COMMENTED.split("\n").filter(
      (line) =>
        !/web -> db|id: db|title: (Shop|Database)|type: datastore/.test(line),
    );
    for (const line of kept)
      assert.ok(written.split("\n").includes(line), `${name}: ${line}`);
    // The save carries the caller's preconditions and the head's version.
    assert.equal(saved[0].ifMatch, ETAG);
    assert.equal(saved[0].input.expectedRevisionId, ID(3));
    assert.equal(saved[0].input.schemaVersion, "1");
    assert.equal(saved[0].input.summary, "MCP edit");
    assert.equal(result.value.etag, '"e2"');
    assert.equal(result.value.revision.id, ID(4));
    assert.equal(result.value.revision.yaml, undefined);
    assert.ok(Array.isArray(result.value.warnings));
  }
});

test("compose_add_flows takes the animation and frequency keys guide write teaches (DG-243)", async () => {
  const args = {
    flows: [
      {
        from: "fn",
        to: "db",
        label: "Stream",
        animation: "continuous",
        frequency: "fast",
      },
      { from: "web", to: "fn", animation: "none", frequency: "slow" },
    ],
  };
  const { call, saved } = hosted({ yaml: COMMENTED });
  const result = await call("compose_add_flows", { ...PRE, ...args });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(saved.length, 1);
  const written = saved[0].input.yaml;
  assert.equal(written, await localEdit("compose_add_flows", args, COMMENTED));
  assert.match(written, /animation: continuous/);
  assert.match(written, /frequency: fast/);
  assert.match(written, /animation: none/);
});

test("compose_set on a node with a catalog icon hints the reference, as local does", async () => {
  const { call } = hosted({ yaml: COMMENTED });
  const result = await call("compose_set", {
    ...PRE,
    target: "db",
    patch: { icon: "aws/compute/lambda" },
  });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  const text = await localEdit(
    "compose_set",
    { target: "db", patch: { icon: "aws/compute/lambda" } },
    COMMENTED,
  );
  assert.deepEqual(
    result.value.hints ?? [],
    await bridge.refHints(text, ["db"]),
  );
});

test("a stale etag or revision gets precondition-failed and writes nothing", async () => {
  for (const stale of [{ etag: '"old"' }, { expectedRevisionId: ID(9) }]) {
    const { call, saved } = hosted({ yaml: COMMENTED });
    const result = await call("compose_add_flows", {
      ...PRE,
      ...stale,
      flows: [{ from: "db", to: "web" }],
    });
    assert.equal(result.ok, false);
    assert.equal(result.value.code, "precondition-failed");
    assert.equal(saved.length, 0);
  }
});

test("the document services decide: a refused save is the route's refusal", async () => {
  const { call } = hosted({
    yaml: COMMENTED,
    saveRevision: async () => {
      throw new StoreError("not-found");
    },
  });
  const result = await call("compose_set", {
    ...PRE,
    target: "db",
    patch: { title: "X" },
  });
  assert.equal(result.value.code, "not-found");
});

test("compose refusals mirror local and write nothing", async () => {
  const refusals = [
    [{ target: "nope", patch: { title: "X" } }, /No zone or node has the id/],
    [{ target: "flow:a->b", patch: { label: "X" } }, /No flow a -> b/],
  ];
  for (const [args, message] of refusals) {
    const { call, saved } = hosted({ yaml: COMMENTED });
    const result = await call("compose_set", { ...PRE, ...args });
    assert.equal(result.value.code, "invalid-request");
    assert.match(result.value.issues[0], message);
    assert.equal(saved.length, 0);
  }
  // DG-113: an id inside a referenced diagram (a node drawn by `expand: true`)
  // is that diagram's, never this one's (was tests/inline-expansion.mjs over
  // local /mcp).
  {
    const referencing =
      'diagram: "1"\ntitle: Parent # c\nnodes:\n  - id: tenant\n    ref: ws/shared/tenant\n    expand: true\n';
    const { call, saved } = hosted({ yaml: referencing });
    const result = await call("compose_set", {
      ...PRE,
      target: "tenant.qtdi",
      patch: { title: "Forbidden" },
    });
    assert.equal(result.value.code, "invalid-request");
    assert.match(
      result.value.issues[0],
      /^tenant\.qtdi is inside ws\/shared\/tenant; edit that diagram instead\.$/,
    );
    assert.equal(saved.length, 0);
  }
  // An edit that adds an error is refused with its diagnostics.
  {
    const { call, saved } = hosted({ yaml: COMMENTED });
    const result = await call("compose_add_flows", {
      ...PRE,
      flows: [{ from: "db", to: "ghost" }],
    });
    assert.equal(result.value.code, "validation-failed");
    assert.ok(result.value.diagnostics.length > 0);
    assert.match(result.value.hint, /Nothing was written/);
    assert.equal(saved.length, 0);
  }
  // Another kind: only top-level keys; a catalog source is never composed.
  {
    const sequence =
      'diagram: "2"\nkind: sequence\ntitle: Seq # c\nparticipants:\n  - id: a\n  - id: b\nmessages:\n  - a -> b: Hello\n';
    const { call, saved } = hosted({ yaml: sequence });
    const refused = await call("compose_add_nodes", {
      ...PRE,
      nodes: [{ id: "c" }],
    });
    assert.equal(refused.value.code, "invalid-request");
    assert.match(refused.value.issues[0], /sequence diagram/);
    const top = await call("compose_set", {
      ...PRE,
      target: "",
      patch: { title: "Renamed" },
    });
    assert.equal(top.ok, true, JSON.stringify(top.value));
    assert.equal(
      saved[0].input.yaml,
      await localEdit(
        "compose_set",
        { target: "", patch: { title: "Renamed" } },
        sequence,
      ),
    );
  }
  {
    const { call } = hosted({ yaml: "{}\n", kind: "catalog-entry" });
    const result = await call("compose_set", {
      ...PRE,
      target: "",
      patch: { title: "X" },
    });
    assert.equal(result.value.code, "invalid-request");
  }
});
