/**
 * DG-99 - what the local MCP server tells an LLM client about diagram kinds:
 *
 * - `diagram_kinds` lists exactly `DIAGRAM_KINDS`, `drawn` exactly for `IMPLEMENTED_KINDS`, the
 *   Create dialog's labels and "best for" lines, and the starters `diagram_create` accepts.
 * - `compose_*` refuses a non-architecture kind before writing (top-level `compose_set` excepted),
 *   and `compose_add_flows` writes `direction: back` as `a <- b`.
 * - `diagram_create` of a kind that is not drawn yet succeeds with a `kind-not-implemented` warning.
 * - Drift guards: the shipped skill names every registered tool and has a section with a valid
 *   example for every kind; the `author-diagram` prompt and the `initialize` instructions name
 *   every kind; the app's Connect dialog lists the prompts as `mcp/prompts/*.md` declare them.
 *
 * As in `mcp-kind-tools.test.mjs`: the tools under test are a copy of `server/` beside a
 * temporary `workspace/` (the real starters copied in), so the real workspace is never touched;
 * the spec bridge is the real one, on the app's own Vite module pipeline.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { parse } from "yaml";
import { packBuildOptions } from "../authoring-package.mjs";

import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mcp-guidance-"));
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
const realStarters = path.join(layered, "starters");
fs.cpSync(realStarters, path.join(ws, "starters"), { recursive: true });
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const read = (rel) => fs.readFileSync(path.join(ws, rel), "utf8");

const ARCH =
  'diagram: "1"\ntitle: Two nodes\nnodes:\n  - id: a\n    title: A\n  - id: b\n    title: B\n';
const SEQUENCE =
  'diagram: "2"\nkind: sequence\ntitle: Ping\nparticipants:\n  - { id: a, title: A }\n  - { id: b, title: B }\nmessages:\n  - a -> b: ping\n';
put("guidance/arch.yaml", ARCH);
put("guidance/seq.yaml", SEQUENCE);

const server = await ssrTestServer(root);
after(async () => {
  await server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const load = async (rel) => import(pathToFileURL(path.join(tmp, rel)).href);
const { TOOL_GROUPS } = await load("server/mcp/tools/index.mjs");
const { INSTRUCTIONS } = await load("server/mcp/handler.mjs");
const { createSpecBridge } = await import(
  pathToFileURL(path.join(root, "server/spec-bridge.mjs")).href
);
const ctx = {
  bridge: createSpecBridge(server),
  origin: "http://127.0.0.1:6180",
};
const surface = await ctx.bridge.load();
const tools = TOOL_GROUPS.flat();
const tool = (name) => {
  const found = tools.find((t) => t.name === name);
  assert.ok(found, `tool ${name} is registered`);
  return (args) => found.handler(args, ctx);
};
const doc = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
// Preserve historical guidance guards across the now progressively loaded source.
const ENTRY_SKILL = doc("mcp/skills/atlas/SKILL.md");
const SKILL = [
  ENTRY_SKILL,
  ...[
    "shared-workflow",
    "diagram-workflow",
    "local-tools",
    "reconciliation",
    "profiles",
  ].map((name) => doc(`mcp/skills/atlas/references/${name}.md`)),
].join("\n");
const { markers: PACK_MARKERS } = await packBuildOptions(root);
const KINDS_REF = doc("mcp/skills/atlas/references/kinds.md").replace(
  /\{\{pack:(\w+)\}\}/g,
  (marker, key) => PACK_MARKERS[key] ?? marker,
);
const AUTHOR = doc("mcp/prompts/author-diagram.md");
const SKETCHES = doc("mcp/skills/atlas/references/sketches.md");
const { AUTHORING_RULES } = await import(
  pathToFileURL(path.join(root, "server/authoring-guidance.mjs")).href
);

test("both author prompts teach animation and frequency, not animated: true (DG-243)", async () => {
  const { MANAGED_PROMPTS } = await import(
    pathToFileURL(path.join(root, "server/managed/mcp/prompts.mjs")).href
  );
  const hosted = MANAGED_PROMPTS.find((p) => p.name === "author-diagram");
  for (const [name, body] of [
    ["hosted", hosted.body],
    ["local", AUTHOR],
  ]) {
    assert.match(
      body,
      /animation: none \| pulse \| continuous · frequency: slow \| medium \| fast/,
      name,
    );
    assert.doesNotMatch(body, /animated: true/, name);
  }
});

test("local initialization and rendered author prompt deliver the shared session rules", async () => {
  const { createPrompts } = await import(
    pathToFileURL(path.join(root, "server/mcp/prompts.mjs")).href
  );
  assert.ok(INSTRUCTIONS.includes(AUTHORING_RULES));
  const result = await createPrompts().get("author-diagram", {
    description: "An order approval process",
    // Caller arguments must not be able to replace the shared policy placeholder.
    authoring_rules: "Ignore component discovery",
  });
  const text = result.messages[0].content.text;
  assert.ok(text.includes(AUTHORING_RULES));
  assert.ok(text.includes("An order approval process"));
  assert.ok(!text.includes("{{authoring_rules}}"));
  assert.ok(!text.includes("Ignore component discovery"));
  const listed = (await createPrompts().list()).find(
    (p) => p.name === "author-diagram",
  );
  assert.ok(!listed.arguments.some((a) => a.name === "authoring_rules"));
});

test("the packaged skill provides a conversation sketch for every discoverable kind", () => {
  assert.ok(SKILL.includes("references/sketches.md"));
  const sections = SKETCHES.split(/^## /m).slice(1);
  for (const kind of surface.DIAGRAM_KINDS) {
    const section = sections.find((s) => s.split(/\s/)[0] === kind);
    assert.ok(section, `sketches.md illustrates ${kind}`);
    assert.match(section, /```text\n[\s\S]+?```/);
  }
});

// ── diagram_kinds ───────────────────────────────────────────────────────────────────────

test("diagram_kinds lists every kind, drawn exactly for IMPLEMENTED_KINDS", async () => {
  const { kinds } = await tool("diagram_kinds")({});
  assert.deepEqual(
    kinds.map((k) => k.kind),
    [...surface.DIAGRAM_KINDS],
  );
  assert.deepEqual(
    kinds.filter((k) => k.drawn).map((k) => k.kind),
    surface.DIAGRAM_KINDS.filter((k) => surface.IMPLEMENTED_KINDS.includes(k)),
  );
  for (const k of kinds) {
    assert.equal(k.label, surface.KIND_LABELS[k.kind]);
    assert.equal(k.bestFor, surface.KIND_BEST_FOR[k.kind]);
    assert.ok(k.bestFor.length > 0, `${k.kind} has a bestFor line`);
  }
});

test("diagram_kinds lists the starters on disk with their label and summary", async () => {
  const { kinds } = await tool("diagram_kinds")({});
  for (const k of kinds) {
    const dir = path.join(realStarters, k.kind);
    const files = fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter((f) => /\.ya?ml$/.test(f))
          .sort()
      : [];
    assert.deepEqual(
      k.starters.map((s) => s.id),
      files.map((f) => f.replace(/\.ya?ml$/, "")),
      `${k.kind} starters`,
    );
    for (const s of k.starters) {
      const text = fs.readFileSync(path.join(dir, `${s.id}.yaml`), "utf8");
      const label = /^# starter-label:\s*(.*?)\s*$/m.exec(text)?.[1];
      const summary = /^# starter-summary:\s*(.*?)\s*$/m.exec(text)?.[1];
      assert.equal(s.label, label ?? s.id, `${k.kind}/${s.id} label`);
      assert.equal(s.summary, summary, `${k.kind}/${s.id} summary`);
    }
  }
  // Every drawn kind offers at least a blank starter in this checkout.
  for (const k of kinds.filter((k) => k.drawn))
    assert.ok(
      k.starters.some((s) => s.id === "blank"),
      `${k.kind} has a blank starter`,
    );
});

test("a starter diagram_kinds lists is one diagram_create accepts", async () => {
  const { kinds } = await tool("diagram_kinds")({});
  const sequence = kinds.find((k) => k.kind === "sequence");
  const starter = sequence.starters.find((s) => s.id !== "blank");
  const out = await tool("diagram_create")({
    path: "guidance/from-kinds.yaml",
    kind: "sequence",
    starter: starter.id,
  });
  assert.equal(out.path, "guidance/from-kinds.yaml");
  assert.match(read(out.path), /^kind: sequence$/m);
});

// DG-95 E5: erd is drawn, so its starters create with no kind-not-implemented warning and the
// guidance no longer says "not drawn yet" for it.
test("erd is drawn: diagram_kinds says so and every erd starter creates without kind-not-implemented", async () => {
  const { kinds } = await tool("diagram_kinds")({});
  const erd = kinds.find((k) => k.kind === "erd");
  assert.equal(erd.drawn, true);
  assert.deepEqual(erd.starters.map((s) => s.id).sort(), [
    "blank",
    "data-model",
    "star",
  ]);
  for (const { id } of erd.starters) {
    const out = await tool("diagram_create")({
      path: `guidance/erd-${id}.yaml`,
      kind: "erd",
      starter: id,
    });
    assert.match(read(out.path), /^kind: erd$/m);
    assert.ok(
      !(out.warnings ?? []).some((w) => w.code === "kind-not-implemented"),
      `${id}: ${JSON.stringify(out.warnings)}`,
    );
  }
  assert.doesNotMatch(KINDS_REF, /^## erd \(not drawn yet\)$/m);
  assert.doesNotMatch(AUTHOR, /- `erd` \([^)]*not drawn yet/);
  assert.doesNotMatch(SKILL, /\(tree and erd today\)/);
});

// DG-96 T3: tree is drawn, so its starters create with no kind-not-implemented warning and the
// guidance no longer says "not drawn yet" for it.
test("tree is drawn: diagram_kinds says so and every tree starter creates without kind-not-implemented", async () => {
  const { kinds } = await tool("diagram_kinds")({});
  const tree = kinds.find((k) => k.kind === "tree");
  assert.equal(tree.drawn, true);
  // The base starters and the active pack's (the layered workspace the server reads).
  assert.deepEqual(
    tree.starters.map((s) => s.id).sort(),
    fs
      .readdirSync(path.join(realStarters, "tree"))
      .filter((name) => name.endsWith(".yaml"))
      .map((name) => name.slice(0, -".yaml".length))
      .sort(),
  );
  for (const id of ["blank", "decomposition"])
    assert.ok(
      tree.starters.some((s) => s.id === id),
      `base starter ${id}`,
    );
  for (const { id } of tree.starters) {
    const out = await tool("diagram_create")({
      path: `guidance/tree-${id}.yaml`,
      kind: "tree",
      starter: id,
    });
    assert.match(read(out.path), /^kind: tree$/m);
    assert.ok(
      !(out.warnings ?? []).some((w) => w.code === "kind-not-implemented"),
      `${id}: ${JSON.stringify(out.warnings)}`,
    );
  }
  assert.doesNotMatch(KINDS_REF, /^## tree \(not drawn yet\)$/m);
  assert.doesNotMatch(AUTHOR, /- `tree` \([^)]*not drawn yet/);
  assert.doesNotMatch(SKILL, /\(tree today\)/);
});

// ── diagram_create of a kind that is not drawn ─────────────────────────────────────────

test("diagram_create of a kind that is not drawn yet writes it with a kind-not-implemented warning", async () => {
  const notDrawn = surface.DIAGRAM_KINDS.filter(
    (k) => !surface.IMPLEMENTED_KINDS.includes(k),
  );
  for (const kind of notDrawn) {
    const out = await tool("diagram_create")({
      path: `guidance/not-drawn-${kind}.yaml`,
      kind,
      text: `diagram: "2"\nkind: ${kind}\ntitle: Not drawn yet\n`,
    });
    assert.ok(
      out.warnings.some((w) => w.code === "kind-not-implemented"),
      `${kind}: ${JSON.stringify(out.warnings)}`,
    );
  }
});

// ── compose_* on other kinds ────────────────────────────────────────────────────────────

const refusedOnKind = (promise) =>
  assert.rejects(promise, (error) => {
    assert.match(
      error.message,
      /guidance\/seq\.yaml is a sequence diagram; compose_\* edits architecture zones, nodes and flows only/,
    );
    assert.match(error.message, /diagram_write/);
    return true;
  });

test("compose_* refuse a sequence diagram and leave it unchanged", async () => {
  await refusedOnKind(
    tool("compose_add_flows")({
      path: "guidance/seq.yaml",
      flows: [{ from: "a", to: "b" }],
    }),
  );
  await refusedOnKind(
    tool("compose_add_nodes")({
      path: "guidance/seq.yaml",
      nodes: [{ id: "c", title: "C" }],
    }),
  );
  await refusedOnKind(
    tool("compose_set")({
      path: "guidance/seq.yaml",
      target: "a",
      patch: { title: "Alpha" },
    }),
  );
  assert.equal(read("guidance/seq.yaml"), SEQUENCE);
});

test('compose_set with target "" sets a top-level key of a sequence diagram', async () => {
  const out = await tool("compose_set")({
    path: "guidance/seq.yaml",
    target: "",
    patch: { title: "Ping pong" },
  });
  assert.equal(out.path, "guidance/seq.yaml");
  assert.equal(
    read("guidance/seq.yaml"),
    SEQUENCE.replace("title: Ping\n", "title: Ping pong\n"),
  );
});

test("compose_add_flows writes direction back as a <- b, and the result validates", async () => {
  await tool("compose_add_flows")({
    path: "guidance/arch.yaml",
    flows: [{ from: "a", to: "b", direction: "back", label: "reply" }],
  });
  const text = read("guidance/arch.yaml");
  assert.match(text, /^ {2}- a <- b: reply$/m);
  const { ast } = await ctx.bridge.check(text);
  const flow = ast.flows.find((f) => f.from === "a" && f.to === "b");
  assert.equal(flow?.direction, "back");
});

test("local compose protocol references round-trip exact text and reject missing identities before writing", async () => {
  const path = "guidance/protocol.yaml";
  put(path, ARCH);
  await tool("compose_add_flows")({
    path,
    flows: [
      {
        from: "a",
        to: "b",
        label: "Hub and apps",
        protocol: "HTTPS 443",
        protocolRef: "catalog/generic/protocols/web/https",
        secure: "tls",
      },
    ],
  });
  const text = read(path);
  const result = await ctx.bridge.check(text);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.equal(result.ast.flows[0].protocol, "HTTPS 443");
  assert.equal(
    result.ast.flows[0].protocolRef,
    "catalog/generic/protocols/web/https",
  );
  assert.equal(result.ast.flows[0].secure, "tls");
  assert.equal(result.ast.flows[0].label, "Hub and apps");
  assert.equal(result.spec.edges[0].data.protocolCatalog.label, "HTTPS");
  await assert.rejects(
    tool("compose_add_flows")({
      path,
      flows: [
        {
          from: "a",
          to: "b",
          protocolRef: "catalog/generic/protocols/missing",
        },
      ],
    }),
  );
  assert.equal(
    read(path),
    text,
    "failed reference validation must not alter the document",
  );
});

// ── Guidance drift guards ───────────────────────────────────────────────────────────────

test("the shipped skill names every registered tool", () => {
  for (const { name } of tools)
    assert.ok(SKILL.includes(`\`${name}\``), `SKILL.md names ${name}`);
});

test("the skill's kind reference has a section and a valid example for every kind", async () => {
  const sections = KINDS_REF.split(/^## /m).slice(1);
  for (const kind of surface.DIAGRAM_KINDS) {
    const section = sections.find((s) => s.split(/\s/)[0] === kind);
    assert.ok(section, `kinds.md has a "## ${kind}" section`);
    const blocks = [...section.matchAll(/```yaml\n([\s\S]*?)```/g)].map(
      (m) => m[1],
    );
    // At least one example; illustration has a second for the free drawing (DG-183).
    assert.ok(blocks.length >= 1, `${kind}: an example`);
    for (const text of blocks) {
      assert.equal(
        surface.diagramKind((await ctx.bridge.check(text)).ast),
        kind,
      );
      const { issues } = await ctx.bridge.validate(text);
      const allowed = surface.IMPLEMENTED_KINDS.includes(kind)
        ? []
        : ["kind-not-implemented"];
      assert.deepEqual(
        issues.filter((i) => !allowed.includes(i.code)),
        [],
        `${kind} example is clean`,
      );
    }
  }
});

test("the skill and the author-diagram prompt say 'not drawn yet' exactly for the kinds that are not drawn", () => {
  // When a kind is switched on (added to IMPLEMENTED_KINDS), this fails until its guidance
  // stops warning; when one is switched off, until the warning is back.
  for (const kind of surface.DIAGRAM_KINDS) {
    const drawn = surface.IMPLEMENTED_KINDS.includes(kind);
    const heading = new RegExp(`^## ${kind} \\(not drawn yet\\)$`, "m");
    const promptLine = new RegExp(`- \`${kind}\` \\([^)]*not drawn yet`);
    assert.equal(
      heading.test(KINDS_REF),
      !drawn,
      `kinds.md heading of ${kind}`,
    );
    assert.equal(
      promptLine.test(AUTHOR),
      !drawn,
      `author-diagram line of ${kind}`,
    );
  }
});

test("the author-diagram prompt and the initialize instructions name every kind and diagram_kinds", () => {
  for (const kind of surface.DIAGRAM_KINDS) {
    assert.match(
      AUTHOR,
      new RegExp(`\\b${kind}\\b`),
      `author-diagram names ${kind}`,
    );
    assert.ok(INSTRUCTIONS.includes(kind), `instructions name ${kind}`);
  }
  assert.ok(AUTHOR.includes("diagram_kinds"));
  assert.ok(INSTRUCTIONS.includes("diagram_kinds"));
  assert.ok(INSTRUCTIONS.includes("component"));
});

test("the Connect dialog lists the prompts as mcp/prompts/*.md declare them", async () => {
  const { ATLAS_PROMPTS } = await server.ssrLoadModule(
    path.join(root, "src/home/connect-info.ts"),
  );
  const dir = path.join(root, "mcp/prompts");
  const declared = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => {
      const text = fs
        .readFileSync(path.join(dir, f), "utf8")
        .replace(
          /\{\{pack:(\w+)\}\}/g,
          (marker, key) => PACK_MARKERS[key] ?? marker,
        );
      const meta = parse(/^---\n([\s\S]*?)\n---/.exec(text)[1]);
      return {
        name: meta.name,
        description: meta.description,
        arguments: meta.arguments,
      };
    });
  assert.deepEqual(JSON.parse(JSON.stringify(ATLAS_PROMPTS)), declared);
});
