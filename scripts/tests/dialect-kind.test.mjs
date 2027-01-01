// DG-91 D1 — the root `kind` key: dialect table, diagnostics, v2 schema branches, editor
// completions and the opt-in upgrade, against the frozen kind-baseline corpus.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
import { parse } from "yaml";
import {
  compile,
  corpusDir,
  frozenCatalog,
  inputs,
  loadApi,
} from "../kind-baseline.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { BASE_KIND_CORPUS } from "./helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}src/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const api = await loadApi();
const types = await load("spec/dialect/types.ts");
const { upgradeText } = await load("spec/dialect/upgrade.ts");
const { buildArchSchema, buildArchSchemaV2 } = await load(
  "spec/dialect/schema.ts",
);
const { schemasAt, kindRootSchema } = await load("editor/yaml-schema.ts");
const catalog = await frozenCatalog();
const check = (text) => api.checkText(text, api.ICON_NAMES);
const codes = (result) =>
  result.issues.map(
    (i) => `${i.code}@${i.range?.start.line}:${i.range?.start.col}`,
  );
const readJson = async (path) =>
  JSON.parse(await readFile(join(root, path), "utf8"));
/**
 * The diagram schema file the active pack ships in its own spelling (`dialect.schemas`), else the
 * neutral one in `schema/`; the build writes both from the same generator.
 */
const pack = loadOrganizationPack({ root });
const schemaFile = (name) => {
  const spelled = pack.manifest.dialect?.schemas?.[name];
  return spelled
    ? relative(root, join(pack.directory, spelled))
    : `schema/${name}`;
};

test("the kind table is exactly the owner's seven kinds, architecture by default", () => {
  assert.deepEqual(types.DIAGRAM_KINDS, [
    "architecture",
    "marketecture",
    "process",
    "sequence",
    "erd",
    "tree",
    "illustration", // DG-174
  ]);
  assert.equal(types.DIALECT_VERSION, "1");
  assert.deepEqual(types.READ_VERSIONS, ["0", "1"]);
  assert.deepEqual(types.AUTHORING_READ_VERSIONS, ["0", "1", "2"]);
  assert.deepEqual(
    Object.entries(types.NOT_FOR_KIND).filter(([, keys]) => keys.length),
    [
      // DG-93: a marketecture draws regions, tiles and arrows only. DG-119 B: `labelMode` is
      // the architecture flows' label mode; every kind without those flows rejects it.
      [
        "marketecture",
        [
          "zones",
          "nodes",
          "flows",
          "direction",
          "nodeStyle",
          "visual",
          "labelMode",
          "labelPlacement",
          "acts",
          "stages", // DG-233
          "overview", // DG-234
        ],
      ],
      // DG-94: a process draws lanes, phases, steps and next edges; it keeps `direction`.
      // `items` is the marketecture's presentation key; every other kind rejects it.
      [
        "process",
        [
          "zones",
          "nodes",
          "flows",
          "nodeStyle",
          "visual",
          "items",
          "density", // DG-416
          "labelMode",
          "labelPlacement",
          "acts",
          "stages", // DG-233
          "overview", // DG-234
        ],
      ],
      // DG-92: a sequence draws participants and messages only.
      [
        "sequence",
        [
          "zones",
          "nodes",
          "flows",
          "direction",
          "nodeStyle",
          "visual",
          "items",
          "density", // DG-416
          "labelMode",
          "labelPlacement",
          "acts",
          "stages", // DG-233
          "overview", // DG-234
        ],
      ],
      // DG-95: an erd draws schemas, entities, views and relations; it keeps `direction`.
      [
        "erd",
        [
          "zones",
          "nodes",
          "flows",
          "nodeStyle",
          "visual",
          "items",
          "density", // DG-416
          "labelMode",
          "labelPlacement",
          "acts",
          "stages", // DG-233
          "overview", // DG-234
        ],
      ],
      // DG-96: a tree draws nested nodes (its own `nodes`) and cross links; it keeps `direction`.
      [
        "tree",
        [
          "zones",
          "flows",
          "nodeStyle",
          "visual",
          "items",
          "density", // DG-416
          "labelMode",
          "labelPlacement",
          "acts",
          "stages", // DG-233
          "overview", // DG-234
        ],
      ],
      // DG-174: an illustration draws placed elements and arrows; no direction (each has `at`).
      [
        "illustration",
        [
          "zones",
          "nodes",
          "flows",
          "direction",
          "nodeStyle",
          "visual",
          "items",
          "density", // DG-416
          "labelMode",
          "labelPlacement",
          "acts",
          "stages", // DG-233
          "overview", // DG-234
        ],
      ],
    ],
  );
  assert.equal(types.diagramKind(undefined), "architecture");
  assert.equal(types.diagramKind({}), "architecture");
  assert.equal(types.diagramKind({ kind: "erd" }), "erd");
  assert.equal(types.diagramKind({ kind: "nonsense" }), "architecture");
});

test("kind absent adds no property; v2 reads like v1", () => {
  for (const version of ["0", "1", "2"]) {
    const result = check(`diagram: "${version}"\nnodes: [{id: a}]\n`);
    assert.equal(result.ok, true, JSON.stringify(result.issues));
    assert.equal(result.ast.sourceVersion, version);
    assert.equal(Object.hasOwn(result.ast, "kind"), false);
    assert.equal(Object.hasOwn(result.spec, "kind"), false);
    assert.equal(types.diagramKind(result.spec), "architecture");
  }
  const newer = check('diagram: "99"\nnodes: [{id: a}]\n');
  assert.equal(newer.ast, null);
  assert.deepEqual(codes(newer), ["unsupported-version@1:10"]);
  // The pre-D1 text, byte for byte: the managed engine shares it.
  assert.equal(
    newer.issues[0].message,
    'Dialect "99" is not supported; this app reads dialects "0" and "1".',
  );
});

test('diagram "2" + kind: architecture compiles like v1 over the frozen corpus and fixtures', async () => {
  const compared = { base: 0, pack: 0 };
  for (const { name, text, origin } of await inputs()) {
    if (name.startsWith("probes/")) continue; // edge cases, tested on their own below
    if (name.startsWith("fixtures/") && !name.startsWith("fixtures/valid-"))
      continue;
    const before = await compile(api, text, catalog);
    if (!before.ast || before.ast.kind !== undefined) continue;
    const up = upgradeText(text, { kind: true });
    assert.equal(up.changed, true, `${name}: ${up.reason}`);
    assert.match(up.text, /^diagram: "2"\r?\nkind: architecture\r?$/m, name);
    const after = await compile(api, up.text, catalog);
    assert.equal(after.ast.kind, "architecture", name);
    assert.equal(after.spec.kind, "architecture", name);
    const { kind: _k, ...spec } = after.spec;
    assert.deepEqual(spec, before.spec, `${name}: FlowSpec`);
    const { kind: _a, sourceVersion: _s, ...ast } = after.ast;
    const { sourceVersion: _b, ...beforeAst } = before.ast;
    assert.deepEqual(ast, beforeAst, `${name}: AST`);
    assert.deepEqual(after.view, before.view, `${name}: view`);
    assert.deepEqual(
      after.issues.map((i) => `${i.code}@${i.path}`),
      before.issues.map((i) => `${i.code}@${i.path}`),
      name,
    );
    // Only the version line, the new kind line and (for a schema modeline) line 1 change; the
    // rest of the text, comments included, stays byte for byte.
    const kept = text.split("\n");
    const lines = up.text.split("\n");
    assert.ok(up.lines.length <= 3, `${name}: ${up.lines}`);
    assert.deepEqual(
      lines.filter((_, i) => !up.lines.includes(i + 1)),
      kept.filter(
        (line) =>
          !(/^diagram:/.test(line) && !line.startsWith('diagram: "2"')) &&
          !(line === kept[0] && /arch-diagram\.v[01]\./.test(line)),
      ),
      name,
    );
    assert.equal(upgradeText(up.text, { kind: true }).changed, false, name);
    // The default upgrade is the pre-D1 one (the managed preview): v2 is unsupported there.
    const again = upgradeText(up.text);
    assert.deepEqual(
      [again.changed, again.from, again.reason],
      [false, null, "unsupported-version"],
      name,
    );
    const local = upgradeText(up.text, { authoring: true });
    assert.deepEqual([local.changed, local.from], [false, "2"], name);
    compared[origin] += 1;
  }
  // The base corpus file and fixtures; an organization pack's own inputs are compared too, and its
  // check counts them (pack/<id>/checks/<this file name>).
  assert.equal(compared.base, 12, `compared ${JSON.stringify(compared)}`);
});

test("--kind reports exactly the lines it replaced or inserted", () => {
  const modeline =
    "# yaml-language-server: $schema=./s/arch-diagram.v1.schema.json";
  for (const eol of ["\n", "\r\n"]) {
    const text = [modeline, "# kept", 'diagram: "1"', "nodes: []", ""].join(
      eol,
    );
    const up = upgradeText(text, { kind: true });
    assert.deepEqual(up.lines, [1, 3, 4], JSON.stringify(eol));
    assert.equal(
      up.text,
      [
        modeline.replace("v1", "v2"),
        "# kept",
        'diagram: "2"',
        "kind: architecture",
        "nodes: []",
        "",
      ].join(eol),
    );
  }
  assert.deepEqual(
    upgradeText('diagram: "2"\nnodes: []\n', { kind: true }).lines,
    [2],
  );
  assert.deepEqual(
    upgradeText('diagram: "1"\nkind:\nnodes: []\n', { kind: true }).lines,
    [1, 2],
  );
});

test("--kind keeps a stray v0/v1 kind only when v2 draws the file the same", () => {
  const same = upgradeText(
    'diagram: "1"\nkind: architecture\nnodes: [{id: a}]\n',
    {
      kind: true,
    },
  );
  assert.equal(same.changed, true);
  assert.equal(
    same.text,
    'diagram: "2"\nkind: architecture\nnodes: [{id: a}]\n',
  );
  assert.deepEqual(check(same.text).issues, []);
  for (const kind of ["service", "sequence"]) {
    const text = `diagram: "1"\nkind: ${kind}\nnodes: [{id: a}]\n`;
    const refused = upgradeText(text, { kind: true });
    assert.deepEqual(
      [refused.changed, refused.reason, refused.text],
      [false, "drawing-changed", text],
      kind,
    );
  }
});

test("not-for-kind rejects direction on sequence and marketecture, on the key; process keeps it", () => {
  // DG-92/DG-93/DG-94: sequence, marketecture and process also reject nodes and flows; DG-96: a
  // tree rejects flows and reads its own nodes; DG-95: erd rejects nodes and flows and keeps
  // direction (scripts/tests/erd-dialect.test.mjs). Their own cases follow the loop or live there.
  for (const kind of types.DIAGRAM_KINDS.filter(
    (k) =>
      k !== "sequence" &&
      k !== "marketecture" &&
      k !== "process" &&
      k !== "tree" &&
      k !== "erd" &&
      k !== "illustration",
  )) {
    const text = `diagram: "2"\nkind: ${kind}\ndirection: TB\nnodes: [{id: a}, {id: b}]\nflows: [a -> b]\n`;
    const result = check(text);
    const rejected = types.NOT_FOR_KIND[kind].includes("direction");
    const expected = [
      ...(kind === "architecture" ? [] : ["kind-not-implemented@2:7"]),
      ...(rejected ? ["not-for-kind@3:1"] : []),
    ];
    assert.deepEqual(codes(result), expected, kind);
    assert.equal(result.ok, !rejected, kind);
    // Never a crash: every kind compiles its shared keys.
    assert.deepEqual(
      result.spec.nodes.map((n) => n.id),
      ["a", "b"],
      kind,
    );
    assert.equal(result.spec.kind, kind);
    assert.equal(result.ast.direction, rejected ? "LR" : "TB", kind);
    if (kind !== "architecture")
      assert.match(
        result.issues.find((i) => i.code === "kind-not-implemented").message,
        new RegExp(`The ${kind} kind is not implemented yet`),
      );
  }
  // DG-94: a process keeps `direction` (its flow axis) and rejects nodes and flows; since P4a it
  // is drawn as a process, so no kind-not-implemented warning, and its scene holds no step.
  const process = check(
    'diagram: "2"\nkind: process\ndirection: LR\nnodes: [{id: a}, {id: b}]\nflows: [a -> b]\n',
  );
  assert.deepEqual(codes(process), ["not-for-kind@4:1", "not-for-kind@5:1"]);
  assert.equal(process.ok, false);
  assert.ok(process.process, "compiled through the process pipeline");
  assert.deepEqual(process.spec.nodes, [], "rejected keys are not read");
  assert.equal(process.spec.layout.direction, "LR");
  assert.equal(process.ast.direction, "LR");
  assert.equal(process.spec.kind, "process");
  // A process that writes no direction flows top to bottom.
  assert.equal(check('diagram: "2"\nkind: process\n').ast.direction, "TB");
  // DG-96: a tree keeps `direction` (its depth axis), rejects flows and reads `nodes` as tree
  // nodes; DG-96 T3: it compiles through the tree pipeline, so its scene holds tree nodes only.
  const tree = check(
    'diagram: "2"\nkind: tree\ndirection: LR\nnodes: [{id: a}, {id: b}]\nflows: [a -> b]\n',
  );
  assert.deepEqual(codes(tree), ["not-for-kind@5:1"]);
  assert.ok(tree.tree, "compiled through the tree pipeline");
  assert.deepEqual(
    tree.spec.nodes.map((n) => n.type),
    ["tree/node", "tree/node"],
    "tree nodes are not architecture nodes",
  );
  assert.deepEqual(
    tree.ast.tree.nodes.map((n) => n.id),
    ["a", "b"],
  );
  assert.equal(tree.ast.direction, "LR");
  assert.equal(tree.spec.kind, "tree");
  assert.equal(check('diagram: "2"\nkind: tree\n').ast.direction, "TB");
  const sequence = check(
    'diagram: "2"\nkind: sequence\ndirection: TB\nnodes: [{id: a}, {id: b}]\nflows: [a -> b]\n',
  );
  // DG-92 S4a: sequence is implemented, so no kind-not-implemented warning any more.
  assert.deepEqual(codes(sequence), [
    "not-for-kind@3:1",
    "not-for-kind@4:1",
    "not-for-kind@5:1",
  ]);
  assert.equal(sequence.ok, false);
  assert.deepEqual(sequence.spec.nodes, [], "rejected keys are not read");
  // DG-93 D2b1: marketecture is drawn now, so no kind-not-implemented warning any more.
  const marketecture = check(
    'diagram: "2"\nkind: marketecture\ndirection: TB\nnodes: [{id: a}, {id: b}]\nflows: [a -> b]\n',
  );
  // DG-426: it writes no regions, so it also says it draws nothing (on kind).
  assert.deepEqual(codes(marketecture), [
    "empty-marketecture@2:7",
    "not-for-kind@3:1",
    "not-for-kind@4:1",
    "not-for-kind@5:1",
  ]);
  assert.equal(marketecture.ok, false);
  // Rejected keys are not read: the scene holds only the file's invisible root stack.
  assert.deepEqual(
    marketecture.spec.nodes.map((n) => n.id),
    ["@marketecture"],
    "rejected keys are not read",
  );
  assert.equal(marketecture.ast.direction, "LR");
  // DG-174: an illustration is drawn, so no kind-not-implemented warning; it rejects direction,
  // nodes and flows and its scene holds only the figure.
  const illustration = check(
    'diagram: "2"\nkind: illustration\ndirection: TB\nnodes: [{id: a}, {id: b}]\nflows: [a -> b]\n',
  );
  assert.deepEqual(codes(illustration), [
    "not-for-kind@3:1",
    "not-for-kind@4:1",
    "not-for-kind@5:1",
  ]);
  assert.equal(illustration.ok, false);
  assert.ok(
    illustration.illustration,
    "compiled through the illustration pipeline",
  );
  assert.deepEqual(
    illustration.spec.nodes.map((n) => n.type),
    ["illustration/figure"],
    "rejected keys are not read",
  );
  assert.equal(illustration.spec.kind, "illustration");
  assert.equal(sequence.spec.kind, "sequence");
  assert.equal(sequence.ast.direction, "LR");
  const issue = check('diagram: "2"\nkind: sequence\ndirection: LR\n')
    .issues[0];
  assert.equal(issue.severity, "error");
  assert.equal(
    issue.message,
    '"direction" does not apply to a sequence diagram; remove it.',
  );
});

test("an unknown kind is a positioned enum error with the nearest kind", () => {
  const result = check('diagram: "2"\nkind: sequense\nnodes: [{id: a}]\n');
  assert.deepEqual(codes(result), ["not-in-enum@2:7"]);
  assert.equal(result.issues[0].suggestion, "sequence");
  assert.match(result.issues[0].message, /Did you mean "sequence"\?$/);
  assert.equal(Object.hasOwn(result.ast, "kind"), false);
  const far = check('diagram: "2"\nkind: flowchart\n');
  assert.deepEqual(codes(far), ["not-in-enum@2:7"]);
  assert.equal(far.issues[0].suggestion, undefined);
});

test("a v0 or v1 file never reads kind: the pre-D1 unknown-prop warning", () => {
  for (const version of ["0", "1"])
    for (const extra of [
      "kind: service",
      "kind: sequence\ndirection: TB",
      "kind: architecture",
    ]) {
      const result = check(
        `diagram: "${version}"\n${extra}\nnodes: [{id: a}]\n`,
      );
      assert.equal(result.ok, true, `${version} ${extra}`);
      assert.deepEqual(
        result.issues.map((i) => [i.code, i.severity, i.path, i.message]),
        [
          [
            "unknown-prop",
            "warning",
            "kind",
            '"kind" is not a prop of Diagram.',
          ],
        ],
        `${version} ${extra}`,
      );
      assert.equal(Object.hasOwn(result.ast, "kind"), false);
      assert.equal(Object.hasOwn(result.spec, "kind"), false);
      assert.equal(result.ast.direction, extra.includes("TB") ? "TB" : "LR");
    }
});

test("schema files: v1 unchanged, v2 regenerated with a legacy branch and one branch per kind", async () => {
  assert.deepEqual(
    await readJson(schemaFile("arch-diagram.v1.schema.json")),
    buildArchSchema(),
  );
  const v2 = await readJson(schemaFile("arch-diagram.v2.schema.json"));
  assert.deepEqual(v2, buildArchSchemaV2());
  const [legacy, ...kinds] = v2.oneOf;
  assert.equal("kind" in legacy.properties, false);
  assert.deepEqual(
    kinds.map((b) => b.properties.kind.const),
    types.DIAGRAM_KINDS,
  );
  assert.deepEqual(kinds[0].required, ["diagram"]);
  assert.deepEqual(kinds[3].required, ["diagram", "kind"]);
  assert.equal("direction" in kinds[3].properties, false);
  assert.equal("direction" in kinds[2].properties, true);
});

test("the v2 schema accepts kind only with diagram 2 and rejects the kind fixtures", async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const v1 = ajv.compile(
    await readJson(schemaFile("arch-diagram.v1.schema.json")),
  );
  const v2 = ajv.compile(
    await readJson(schemaFile("arch-diagram.v2.schema.json")),
  );
  const fixtures = join(root, "src/spec/dialect/__fixtures__");
  const read = async (name) =>
    parse(await readFile(join(fixtures, name), "utf8"));
  for (const { name, text } of await inputs()) {
    if (!name.startsWith("corpus/") && !name.startsWith("fixtures/valid-"))
      continue;
    const doc = parse(text);
    if (doc.diagram === "2") assert.ok(v2(doc), name);
    else assert.equal(v2(doc), v1(doc), name);
  }
  assert.ok(v2(await read("valid-kind-default.yaml")));
  assert.ok(v2(await read("valid-kind-architecture.yaml")));
  assert.equal(v2(await read("invalid-kind-unknown.yaml")), false);
  assert.equal(v2(await read("invalid-direction-on-sequence.yaml")), false);
  assert.equal(v1(await read("valid-kind-architecture.yaml")), false);
  for (const diagram of ["0", "1", 1])
    assert.equal(v2({ diagram, kind: "architecture" }), false, `${diagram}`);
  assert.ok(v2({ diagram: "1", direction: "TB" }));
  assert.ok(v2({ diagram: "2", kind: "process", direction: "TB" }));
  assert.ok(v2({ diagram: 2 }));
});

test("editor completions offer kind only in a dialect 2 file, from its branch", async () => {
  const v2 = await readJson("schema/arch-diagram.v2.schema.json");
  const rootKeys = (text) =>
    schemasAt([], text).flatMap((s) => Object.keys(s.properties ?? {}));
  for (const [i, kind] of types.DIAGRAM_KINDS.entries()) {
    assert.deepEqual(
      Object.keys(kindRootSchema(kind).properties).sort(),
      Object.keys(v2.oneOf[i + 1].properties).sort(),
      kind,
    );
    const keys = rootKeys(`diagram: "2"\nkind: ${kind}\n`);
    assert.equal(keys.includes("kind"), true, kind);
    assert.equal(
      keys.includes("direction"),
      !types.NOT_FOR_KIND[kind].includes("direction"),
      kind,
    );
  }
  for (const text of ['diagram: "1"\n', 'diagram: "0"\nkind: sequence\n', ""]) {
    const keys = rootKeys(text);
    assert.equal(keys.includes("kind"), false, text);
    assert.deepEqual(
      [...new Set(keys)].sort(),
      // DG-610: every version reads `brand`; the schema takes it as a pattern, not a property.
      [...Object.keys(v2.oneOf[0].properties), "brand"].sort(),
      text,
    );
    assert.deepEqual(schemasAt(["kind"], text), [], text);
  }
  assert.deepEqual(
    schemasAt(["kind"], 'diagram: "2"\n').flatMap((s) => s.enum ?? []),
    [...types.DIAGRAM_KINDS],
  );
  assert.ok(
    schemasAt(["diagram"], 'diagram: "2"\n')
      .flatMap((s) => s.enum ?? [])
      .includes("2"),
  );
  assert.ok(
    !schemasAt(["diagram"], 'diagram: "1"\n')
      .flatMap((s) => s.enum ?? [])
      .includes("2"),
  );
  assert.ok(rootKeys('diagram: "2"\nkind: nope\n').includes("direction"));
});

test("dialect:upgrade --kind writes v2 on copies only when asked", async () => {
  const run = promisify(execFile);
  const work = await mkdtemp(join(tmpdir(), "atlas-kind-upgrade-"));
  try {
    await cp(corpusDir, work, { recursive: true });
    // The layered corpus: the base file, and the active pack's (its check counts them).
    const files = (await readdir(work, { recursive: true })).filter((n) =>
      n.endsWith(".yaml"),
    ).length;
    assert.equal(
      (await readdir(BASE_KIND_CORPUS, { recursive: true })).filter((n) =>
        n.endsWith(".yaml"),
      ).length,
      1,
    );
    const script = join(root, "scripts/upgrade-workspace.mjs");
    const snapshot = async () => {
      const out = {};
      for (const entry of await readdir(work, {
        recursive: true,
        withFileTypes: true,
      }))
        if (entry.isFile())
          out[join(entry.parentPath, entry.name)] = await readFile(
            join(entry.parentPath, entry.name),
            "utf8",
          );
      return out;
    };
    const original = await snapshot();
    const plain = await run("node", [script, "--dry-run", work], { cwd: root });
    assert.match(plain.stdout, new RegExp(`0 of ${files} files would change`));
    const dry = await run("node", [script, "--kind", "--dry-run", work], {
      cwd: root,
    });
    assert.match(
      dry.stdout,
      new RegExp(`${files} of ${files} files would change`),
    );
    assert.match(dry.stdout, /: 1 → 2 \(lines /);
    assert.deepEqual(await snapshot(), original);
    await run("node", [script, "--kind", work], { cwd: root });
    const written = await snapshot();
    for (const [path, text] of Object.entries(written)) {
      assert.match(text, /^diagram: "2"\nkind: architecture$/m, path);
      assert.equal(upgradeText(original[path], { kind: true }).text, text);
    }
    const again = await run("node", [script, "--kind", work], { cwd: root });
    assert.match(again.stdout, new RegExp(`0 of ${files} files upgraded`));
    const back = await run("node", [script, work], { cwd: root });
    assert.match(back.stdout, /unchanged \(2\)/);
    assert.match(back.stdout, new RegExp(`0 of ${files} files upgraded`));
    assert.deepEqual(await snapshot(), written);
    await assert.rejects(
      run("node", [script, "--kind", "--ref-first", work], { cwd: root }),
      (error) => error.code === 2,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
