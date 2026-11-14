/**
 * DG-91 D5 - the kind parameters of the MCP tools: diagram_create (kind, starter),
 * spec_schema (kind), catalog_search (usableIn) and the starters/ exclusion of workspace_tree.
 *
 * The workspace root is a constant of `server/workspace-fs.mjs`, so the tools under test are
 * a copy of `server/` placed beside a temporary `workspace/` (and a read-only link to the
 * real `catalog/`): the real fs safety code runs, the real workspace is never touched. The
 * spec bridge is the real one, on the app's own Vite module pipeline.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { NO_STAND_IN, STAND_IN } from "./fixtures/stand-in-kind.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mcp-kind-"));
fs.cpSync(path.join(root, "server"), path.join(tmp, "server"), {
  recursive: true,
  filter: (src) => !src.includes(`${path.sep}server${path.sep}managed`),
});
fs.symlinkSync(path.join(root, "catalog"), path.join(tmp, "catalog"));
fs.symlinkSync(path.join(root, "public"), path.join(tmp, "public"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(tmp, "node_modules"));
fs.copyFileSync(
  path.join(root, "package.json"),
  path.join(tmp, "package.json"),
);
const ws = path.join(tmp, "workspace");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};

const BLANK = 'diagram: "1"\ntitle: Blank\nnodes:\n  - id: a\n    title: A\n';
const TWO_ZONES =
  'diagram: "1"\ntitle: Two zones\nzones:\n  - id: z1\n    title: One\n    nodes:\n      - id: a\n        title: A\n  - id: z2\n    title: Two\n    nodes:\n      - id: b\n        title: B\n';
put("starters/architecture/blank.yaml", BLANK);
put("starters/architecture/two-zones.yaml", TWO_ZONES);
put("starters/architecture/Bad_Id.yaml", BLANK); // not a starter id
put("starters/sequence/.gitkeep", "");
put("examples/existing.yaml", BLANK);

const server = await ssrTestServer(root);
after(async () => {
  await server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const tools = async (name) =>
  import(pathToFileURL(path.join(tmp, "server/mcp/tools", name)).href);
const { workspaceTools, KINDS } = await tools("workspace.mjs");
const { specTools } = await tools("spec.mjs");
const { catalogTools } = await tools("catalog.mjs");
const { createSpecBridge } = await import(
  pathToFileURL(path.join(root, "server/spec-bridge.mjs")).href
);
const ctx = {
  bridge: createSpecBridge(server),
  origin: "http://127.0.0.1:5180",
};
const tool = (list, name) => list.find((t) => t.name === name);
const create = (args) =>
  tool(workspaceTools, "diagram_create").handler(args, ctx);
const exists = (rel) => fs.existsSync(path.join(ws, rel));
const refused = (promise, ...parts) =>
  assert.rejects(promise, (error) => {
    for (const part of parts)
      assert.ok(
        error.message.includes(part),
        `"${error.message}" should include "${part}"`,
      );
    return true;
  });

test("the tool schemas' kind enum matches DIAGRAM_KINDS", async () => {
  const surface = await ctx.bridge.load();
  assert.deepEqual(KINDS, [...surface.DIAGRAM_KINDS]);
});

test("diagram_create with a starter writes it and returns the view URL", async () => {
  const out = await create({ path: "new/from-starter.yaml", starter: "blank" });
  assert.equal(out.path, "new/from-starter.yaml");
  assert.equal(fs.readFileSync(path.join(ws, out.path), "utf8"), BLANK);
  assert.ok(out.mtime > 0 && out.size === Buffer.byteLength(BLANK));
  assert.deepEqual(out.warnings, []);
  assert.equal(
    out.view,
    "http://127.0.0.1:5180/#d/new/from-starter.yaml&canvas=only",
  );
});

test("diagram_create with kind architecture and a starter reads starters/architecture/", async () => {
  const out = await create({
    path: "new/two.yaml",
    kind: "architecture",
    starter: "two-zones",
  });
  assert.equal(fs.readFileSync(path.join(ws, out.path), "utf8"), TWO_ZONES);
});

test("diagram_create refuses an unknown kind, naming kind and listing the kinds", async () => {
  await refused(
    create({ path: "new/k.yaml", kind: "gantt", starter: "blank" }),
    'kind "gantt" is not a diagram kind',
    "available: architecture, marketecture, process, sequence, erd, tree",
  );
  assert.ok(!exists("new/k.yaml"));
});

test("diagram_create refuses an unknown starter, naming starter and listing the starters", async () => {
  await refused(
    create({ path: "new/s.yaml", starter: "foo" }),
    'starter "foo" is not a starter for kind "architecture"; available: blank, two-zones.',
  );
  assert.ok(!exists("new/s.yaml"));
});

test("diagram_create refuses a starter id that is not an id, and a traversal", async () => {
  for (const starter of ["../examples/existing", "Bad_Id", "a/b", ""]) {
    await refused(
      create({ path: "new/t.yaml", starter }),
      "starter",
      "available: blank, two-zones",
    );
  }
  assert.ok(!exists("new/t.yaml"));
});

test('diagram_create says "none yet" for a known kind without starters', async (t) => {
  await refused(
    create({ path: "new/q.yaml", kind: "sequence", starter: "blank" }),
    'starter "blank" is not a starter for kind "sequence"; available: none yet.',
  );
  // DG-96: an undrawn kind without its own vocabulary has no starters either; derived
  // (fixtures/stand-in-kind.mjs), not hard-coded.
  if (STAND_IN)
    await refused(
      create({ path: "new/q.yaml", kind: STAND_IN, starter: "blank" }),
      "available: none yet",
    );
  else t.diagnostic(NO_STAND_IN);
  assert.ok(!exists("new/q.yaml"));
});

test("diagram_create refuses text and starter together, and neither", async () => {
  await refused(
    create({ path: "new/b.yaml", text: BLANK, starter: "blank" }),
    "text",
    "starter",
    "not both",
  );
  await refused(create({ path: "new/n.yaml" }), "text", "starter");
  assert.ok(!exists("new/b.yaml") && !exists("new/n.yaml"));
});

test("diagram_create never overwrites, with a starter or with text", async () => {
  const before = fs.readFileSync(
    path.join(ws, "examples/existing.yaml"),
    "utf8",
  );
  await assert.rejects(
    create({ path: "examples/existing.yaml", starter: "two-zones" }),
    /already exists/,
  );
  await assert.rejects(
    create({ path: "examples/existing.yaml", text: TWO_ZONES }),
    /already exists/,
  );
  assert.equal(
    fs.readFileSync(path.join(ws, "examples/existing.yaml"), "utf8"),
    before,
  );
});

test("diagram_create refuses text whose kind differs from kind, without rewriting it", async () => {
  await refused(
    create({ path: "new/m.yaml", kind: "sequence", text: BLANK }),
    'text is of kind "architecture"',
    'kind is "sequence"',
  );
  const sequence = 'diagram: "2"\nkind: sequence\ntitle: S\n';
  await refused(
    create({ path: "new/m.yaml", kind: "architecture", text: sequence }),
    'text is of kind "sequence"',
    'kind is "architecture"',
  );
  assert.ok(!exists("new/m.yaml"));
});

test("diagram_create keeps today's behaviour for text alone and for matching text and kind", async (t) => {
  const out = await create({ path: "new/plain.yaml", text: BLANK });
  assert.equal(fs.readFileSync(path.join(ws, out.path), "utf8"), BLANK);
  // DG-96: a kind that stays undrawn and still reads nodes as architecture nodes (sequence,
  // marketecture and process reject them; since DG-96 a tree reads them as tree nodes),
  // derived (fixtures/stand-in-kind.mjs), not hard-coded.
  if (!STAND_IN) return t.diagnostic(NO_STAND_IN);
  const v2 = `diagram: "2"\nkind: ${STAND_IN}\ntitle: S\nnodes:\n  - id: a\n    title: A\n`;
  const typed = await create({
    path: `new/${STAND_IN}.yaml`,
    kind: STAND_IN,
    text: v2,
  });
  assert.equal(fs.readFileSync(path.join(ws, typed.path), "utf8"), v2);
  assert.ok(typed.warnings.some((w) => w.code === "kind-not-implemented"));
});

test("diagram_create still refuses invalid YAML before writing", async () => {
  await assert.rejects(
    create({ path: "new/bad.yaml", text: "diagram: [" }),
    /Nothing was written/,
  );
  assert.ok(!exists("new/bad.yaml"));
});

test("diagram_create's schema requires only path and offers the kind enum", () => {
  const { inputSchema } = tool(workspaceTools, "diagram_create");
  assert.deepEqual(inputSchema.required, ["path"]);
  assert.deepEqual(inputSchema.properties.kind.enum, KINDS);
  assert.ok(inputSchema.properties.starter && inputSchema.properties.text);
});

test("spec_schema without kind is byte-identical to the v1 schema", async () => {
  const surface = await ctx.bridge.load();
  const out = await tool(specTools, "spec_schema").handler({}, ctx);
  assert.equal(JSON.stringify(out), JSON.stringify(surface.buildArchSchema()));
  assert.equal(out.properties.kind, undefined);
});

test("spec_schema with kind returns that kind's v2 branch", async () => {
  const handler = tool(specTools, "spec_schema").handler;
  const arch = await handler({ kind: "architecture" }, ctx);
  assert.equal(arch.properties.kind.const, "architecture");
  assert.deepEqual(arch.required, ["diagram"]);
  assert.ok(arch.properties.direction);
  assert.ok(arch.$defs.kindDiagram && arch.$defs.rootTitle);
  const sequence = await handler({ kind: "sequence" }, ctx);
  assert.equal(sequence.properties.kind.const, "sequence");
  assert.deepEqual(sequence.required, ["diagram", "kind"]);
  assert.equal(sequence.properties.direction, undefined);
  for (const kind of KINDS) {
    const branch = await handler({ kind }, ctx);
    assert.equal(branch.properties.kind.const, kind);
  }
});

test("spec_schema refuses an unknown kind", async () => {
  await refused(
    tool(specTools, "spec_schema").handler({ kind: "gantt" }, ctx),
    'kind "gantt" is not a diagram kind',
    "available: architecture",
  );
});

test("catalog_search usableIn filters: entries usable in the kind, plus entries with none", async () => {
  const { handler } = tool(catalogTools, "catalog_search");
  const base = await handler({ query: "lambda" }, ctx);
  assert.ok(base.results.length > 0);
  // An entry that names no kinds is usable in every kind.
  for (const usableIn of KINDS) {
    assert.deepEqual(await handler({ query: "lambda", usableIn }, ctx), base);
  }
  // Protocols name architecture and sequence only.
  const names = async (usableIn) =>
    (await handler({ query: "tls", usableIn, limit: 100 }, ctx)).results.map(
      (r) => r.name,
    );
  const all = (await handler({ query: "tls", limit: 100 }, ctx)).results.map(
    (r) => r.name,
  );
  const has = (list) =>
    list.some((n) => n.startsWith("generic/") && n.endsWith("/tls"));
  assert.ok(has(all));
  assert.ok(has(await names("sequence")));
  assert.ok(has(await names("architecture")));
  assert.ok(!has(await names("erd")));
  await refused(
    handler({ query: "lambda", usableIn: "gantt" }, ctx),
    'usableIn "gantt"',
  );
});

test("workspace_tree lists no starters/ entries", async () => {
  const tree = await tool(workspaceTools, "workspace_tree").handler({}, ctx);
  assert.ok(tree.files.some((f) => f.path === "examples/existing.yaml"));
  assert.ok(!tree.files.some((f) => f.path.startsWith("starters")));
  assert.ok(!tree.folders.some((f) => f.startsWith("starters")));
});

test("diagram_create writes exactly starterBody(file): no starter metadata, v1 for architecture", async () => {
  const FILE =
    '# starter-label: With notes\n# starter-summary: A starter that carries list metadata.\n# yaml-language-server: $schema=../../schema/arch-diagram.v2.schema.json\ndiagram: "2"\nkind: architecture\ntitle: With notes\nnodes:\n  - id: a\n    title: A\n';
  put("starters/architecture/with-notes.yaml", FILE);
  const surface = await ctx.bridge.load();
  const out = await create({ path: "new/notes.yaml", starter: "with-notes" });
  const written = fs.readFileSync(path.join(ws, out.path), "utf8");
  assert.equal(written, surface.starterBody(FILE, "architecture"));
  assert.doesNotMatch(written, /starter-/);
  assert.match(written, /^diagram: "1"$/m);
  assert.doesNotMatch(written, /^kind:|v2\.schema/m);
  // The plain blank starter is written verbatim, as before.
  const blank = await create({
    path: "new/verbatim-blank.yaml",
    starter: "blank",
  });
  assert.equal(fs.readFileSync(path.join(ws, blank.path), "utf8"), BLANK);
});

test("diagram_create refuses a misfiled starter as a kind mismatch", async () => {
  put(
    "starters/architecture/misfiled.yaml",
    '# starter-label: Misfiled\ndiagram: "2"\nkind: sequence\ntitle: Misfiled\nparticipants:\n  - { id: a }\n  - { id: b }\nmessages:\n  - a -> b: hi\n',
  );
  await refused(
    create({ path: "new/misfiled.yaml", starter: "misfiled" }),
    "starter",
    "kind",
  );
  assert.equal(exists("new/misfiled.yaml"), false);
});
