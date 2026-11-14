// DG-98 — one bounded YAML reader for every caller. A self-referencing alias, an alias fan-out, a
// chain of anchors in keys or a large anchor copied many times is reported as a positioned YAML
// issue instead of overflowing the stack or stalling, in the compile, the hosted engine (MCP), the
// published viewer and the editor; valid files with aliases read exactly as before.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/bounded-yaml-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const { module: engine } = await runnerImport(
  join(root, "server/managed/content-engine-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const catalog = m.bundledCatalog();
const arch = (body) => `diagram: "1"\n${body}`;
const tree = (body) => `diagram: "2"\nkind: tree\n${body}`;
/** The 1-based line of the first `needle` in `text`. */
const lineOf = (text, needle) =>
  text.slice(0, text.indexOf(needle)).split("\n").length;

/** An alias inside the value it names, in a list. */
const loopInList = "loop: &x [*x]\n";
/** An alias inside the mapping it names. */
const loopInMap = "loop: &x { title: A, meta: *x }\n";
/** A tree node whose children name the list that holds it. */
const loopInTree = "nodes: &x\n  - id: a\n    children: *x\n";
/** A 7-level fan-out of 10 aliases (10^7 values when followed). */
const fanOut = (() => {
  let text = "fan: &a [x, x, x, x, x, x, x, x, x, x]\n";
  const names = "abcdefgh";
  for (let i = 1; i < names.length; i++)
    text += `f${i}: &${names[i]} [${Array(10)
      .fill(`*${names[i - 1]}`)
      .join(", ")}]\n`;
  return text;
})();
/** 1500 anchors chained through map keys (expansions nested 1500 deep). */
const keyChain = (() => {
  let text = "defs:\n  ? &c0 x\n  : 1\n";
  for (let i = 1; i < 1500; i++) text += `  ? &c${i} [*c${i - 1}]\n  : 1\n`;
  return `${text}deep: *c1499\n`;
})();
/** A 5000-entry anchor copied 100 times (half a million values). */
const largeAnchor = (() => {
  let text = "big: &big\n";
  for (let i = 0; i < 5000; i++) text += `  k${i}: { a: 1, b: [x, y, z] }\n`;
  return `${text}copies:\n${"  - *big\n".repeat(100)}`;
})();

// Each shape, where its issue points, and the sentence it gets.
const LOOP = (name) =>
  `The alias "*${name}" is inside the value it names, so reading it never ends; write that part out instead of aliasing it.`;
const TOO_MUCH =
  "Aliases expand to too much data here; remove the nested or repeated aliases.";
const shapes = [
  ["alias in its own list", loopInList, "*x]", LOOP("x")],
  ["alias in its own mapping", loopInMap, "*x }", LOOP("x")],
  ["alias in its own tree node", loopInTree, "*x\n", LOOP("x")],
  // The issue points at the outermost alias whose expansion crossed the bound: f4's first.
  ["alias fan-out", fanOut, "f4:", TOO_MUCH],
  ["anchor chain in keys", keyChain, "*c1499", TOO_MUCH],
  // 30,001 values a copy: the fourth crosses the bound.
  [
    "large anchor copied",
    largeAnchor,
    (text) => lineOf(text, "copies:") + 4,
    TOO_MUCH,
  ],
];
const texts = (body) => [
  arch(`${body}nodes:\n  - id: a\n`),
  tree(`${body.replace(/^nodes:/m, "held:")}nodes:\n  - id: a\n`),
];

/** The one alias issue of a reading, as `code @ line: message`. */
const aliasIssue = (issues) =>
  issues
    .filter((i) => i.code === "yaml-syntax")
    .map((i) => `${i.code} @ ${i.range?.start.line}: ${i.message}`);

test("DG-98 1–2: every pathological alias shape is one positioned yaml issue, in the reader and the compile", () => {
  for (const [name, body, at, message] of shapes)
    for (const text of name === "alias in its own tree node"
      ? [tree(`${body}`)]
      : texts(body)) {
      const line = typeof at === "function" ? at(text) : lineOf(text, at);
      const expected = [`yaml-syntax @ ${line}: ${message}`];
      const parsed = m.parseArchYaml(text);
      assert.equal(parsed.raw, undefined, name);
      assert.deepEqual(aliasIssue(parsed.issues), expected, name);
      assert.equal(parsed.sourceMap.values.size, 0, name);
      assert.deepEqual(
        aliasIssue(m.checkText(text, m.ICON_NAMES, { catalog }).issues),
        expected,
        `${name}: compile`,
      );
    }
});

test("DG-98 1–2: the hosted engine (MCP), the app's compile, the viewer and the editor report or skip it, never throw", async () => {
  for (const [name, body, at, message] of shapes.filter(([name]) =>
    [
      "alias in its own list",
      "alias in its own mapping",
      "alias fan-out",
      "anchor chain in keys",
    ].includes(name),
  )) {
    const text = arch(`${body}nodes:\n  - id: a\n`);
    const expected = [`yaml-syntax @ ${lineOf(text, at)}: ${message}`];
    assert.deepEqual(
      aliasIssue(engine.checkText(text, m.ICON_NAMES, { catalog }).issues),
      expected,
      `${name}: engine`,
    );
    assert.deepEqual(
      aliasIssue(m.compileText(text, { catalog }).issues),
      expected,
      `${name}: compileText`,
    );
    // The publisher refuses the file (its own check reads it first), and no stack overflows.
    await assert.rejects(
      m.createViewerSnapshot({
        text,
        theme: "light",
        catalog,
        iconNames: m.ICON_NAMES,
        loadDocument: async (path) => {
          throw new Error(`no document should be needed: ${path}`);
        },
        loadIcon: async () => ({ label: "x", src: "data:," }),
      }),
      (error) => error instanceof Error && !(error instanceof RangeError),
      `${name}: viewer`,
    );
    assert.doesNotThrow(() => m.endpointMetadata(text, catalog), name);
    assert.deepEqual(
      m
        .endpointMetadata(tree(`${body}nodes:\n  - id: a\n`), catalog)
        .map((e) => e.id),
      ["a"],
      `${name}: editor reads the tree tolerantly`,
    );
  }
});

/** Runs `run` with `Alias.resolve` counted. */
function countingResolve(run) {
  const resolve = m.Alias.prototype.resolve;
  let calls = 0;
  m.Alias.prototype.resolve = function (...args) {
    calls += 1;
    return resolve.apply(this, args);
  };
  try {
    return { result: run(), calls: () => calls };
  } finally {
    m.Alias.prototype.resolve = resolve;
  }
}

test("DG-98 2: a valid file with aliases reads exactly as yaml reads it, without a whole-document search per alias", () => {
  const wideKey = (i) =>
    `[${Array.from({ length: 20 }, (_, j) => `k${i}-${j}`).join(", ")}]`;
  const valid = {
    "shared mapping": "s: &s { title: Same, n: [1, 2] }\nlist: [*s, *s]\n",
    "redefined anchor": "a: &a 1\nb: *a\nc: &a 2\nd: *a\ne: [&a 3, *a]\n",
    "nested anchors": "a: &a [x]\nb: &b [*a, *a]\nc: [*b, *b]\n",
    "10,000 aliases": `one: &one 1\nrefs:\n${"  - *one\n".repeat(10_000)}`,
  };
  for (const [name, body] of Object.entries(valid)) {
    const text = arch(body);
    const { result, calls } = countingResolve(() => m.parseArchYaml(text));
    assert.equal(calls(), 0, name);
    assert.deepEqual(result.issues, [], name);
    assert.deepEqual(
      result.raw,
      m.parseYamlSource(text).doc.toJS({ maxAliasCount: -1 }),
      name,
    );
  }
  // A non-scalar key reads as its node's JSON (yaml's own toJS writes YAML), as before; an alias
  // inside a key is written as its name there, never followed.
  const keyed = m.parseArchYaml(
    arch("k:\n  ? &k [p, q]\n  : 1\n  ? &s [*s]\n  : 2\nv: *k\n"),
  );
  assert.deepEqual(keyed.issues, []);
  assert.deepEqual(keyed.raw.k, { '["p","q"]': 1, '[{"source":"s"}]': 2 });
  assert.deepEqual(keyed.raw.v, ["p", "q"]);
  const wide = `wide: &wide\n${Array.from(
    { length: 100 },
    (_, i) => `  ? ${wideKey(i)}\n  : ${i}\n`,
  ).join("")}copies:\n${"  - *wide\n".repeat(500)}`;
  const { result: widely, calls } = countingResolve(() =>
    m.parseArchYaml(arch(wide)),
  );
  assert.equal(calls(), 0);
  assert.equal(widely.raw.copies.length, 500);
  for (const copy of widely.raw.copies) assert.deepEqual(copy, widely.raw.wide);
  // An aliased value points at its anchor's text, as before.
  const text = arch("s: &s { title: Same }\nlist: [*s]\n");
  const { sourceMap } = m.parseArchYaml(text);
  const start = text.indexOf("Same");
  assert.deepEqual(sourceMap.values.get("list[0].title"), [start, start + 4]);
  assert.deepEqual(
    sourceMap.values.get("list[0].title"),
    sourceMap.values.get("s.title"),
  );
});

test("DG-98 2: the limits are where they say", () => {
  // MAX_ALIAS_DEPTH anchors, each holding an alias to the one before: read; one more is not.
  const chain = (n) => {
    let text = "a0: &a0 [x]\n";
    for (let i = 1; i <= n; i++) text += `a${i}: &a${i} [*a${i - 1}]\n`;
    return `${text}top: *a${n}\n`;
  };
  const depth = m.MAX_ALIAS_DEPTH;
  assert.deepEqual(m.parseArchYaml(arch(chain(depth - 1))).issues, []);
  assert.deepEqual(aliasIssue(m.parseArchYaml(arch(chain(depth))).issues), [
    `yaml-syntax @ ${depth + 3}: ${TOO_MUCH}`,
  ]);
  // MAX_ALIAS_VALUES values read from inside aliases: a list of 999 (1000 values) copied 100
  // times is exactly the bound; a 101st copy passes it, and the issue points at that copy.
  const copies = (n) =>
    arch(
      `l: &l [${Array(999).fill("x").join(", ")}]\nc:\n${"  - *l\n".repeat(n)}`,
    );
  assert.equal(m.MAX_ALIAS_VALUES, 100_000);
  assert.deepEqual(m.parseArchYaml(copies(100)).issues, []);
  assert.deepEqual(aliasIssue(m.parseArchYaml(copies(101)).issues), [
    `yaml-syntax @ 104: ${TOO_MUCH}`,
  ]);
});

test("DG-98 3: the editor offers a tree's aliased nodes as the compile draws them", () => {
  const ids = (text) => m.endpointMetadata(text, catalog).map((e) => e.id);
  const drawn = (text) => {
    const checked = m.checkText(text, m.ICON_NAMES, { catalog });
    return m.resolveTree(checked.ast.tree).nodes.map((n) => n.spec.id);
  };
  for (const body of [
    "nodes:\n  - &web { title: Web }\n  - *web\n",
    "nodes:\n  - id: root\n    children: &kids [{ title: Api }, { title: Db }]\n  - id: copy\n    children: *kids\n",
  ]) {
    const text = tree(body);
    assert.ok(drawn(text).length >= 2, body);
    assert.deepEqual(ids(text), drawn(text), body);
  }
  // A buffer with a YAML error, or with an alias the reader refuses, is read tolerantly.
  const midEdit = ids(
    tree("nodes:\n  - &web { title: Web }\n  - *web\n  - : : x\n"),
  );
  assert.ok(midEdit.includes("web") && !midEdit.includes("web-2"), midEdit);
  assert.deepEqual(ids(tree("loop: &x [*x]\nnodes:\n  - id: keep\n")), [
    "keep",
  ]);
});

test("DG-98 3: a source parsed from other text is ignored", () => {
  const text = tree("nodes: [A]\n");
  const other = m.parseYamlSource(tree("nodes: [B]\n"));
  const parsed = m.parseArchYaml(text, { source: other });
  assert.notEqual(parsed.doc, other.doc);
  assert.deepEqual(parsed.raw.nodes, ["A"]);
  const same = m.parseYamlSource(text);
  assert.equal(same.text, text);
  assert.equal(m.parseArchYaml(text, { source: same }).doc, same.doc);
});

test("DG-98 3: the id seed is pure", () => {
  assert.deepEqual(m.idSeed(Object.freeze({ ref: "ws/a/web", title: "T" })), {
    base: "web",
    from: "ref",
  });
  assert.deepEqual(m.idSeed(Object.freeze({ title: "Docs" })), {
    base: "docs",
    from: "title",
  });
  assert.deepEqual(m.idSeed(Object.freeze({ title: "--" })), {
    base: "node",
    from: "fallback",
  });
  const checked = m.checkText(
    tree("nodes: [{ ref: ws/a/web }, { title: Docs }, { id: z }]\n"),
    m.ICON_NAMES,
    { catalog },
  );
  assert.deepEqual(
    checked.ast.tree.nodes.map((n) => [n.id, n.idFrom]),
    [
      ["web", "ref"],
      ["docs", "title"],
      ["z", undefined],
    ],
  );
});

test("DG-98 3: resolveTree holds a hand-built tree to the placer's rule, whatever `hidden` says", () => {
  const spec = (id, extra = {}) => ({
    id,
    idWritten: true,
    path: `nodes[${id}]`,
    ...extra,
  });
  const r = m.resolveTree({
    nodes: [spec("a"), spec("a"), spec("c", { parent: 1 })],
    cross: [
      { path: "cross[0]", id: "x", idWritten: false, from: "a", to: "c" },
    ],
    variant: "tidy",
  });
  assert.deepEqual(
    r.nodes.map((n) => n.spec.id),
    ["a"],
  );
  assert.deepEqual(
    r.issues.map((i) => i.code),
    ["duplicate-id"],
  );
  assert.ok(r.hiddenNodes.has("c"));
  const chain = Array.from({ length: 40 }, (_, i) =>
    spec(`n${i}`, i > 0 ? { parent: i - 1 } : {}),
  );
  const deep = m.resolveTree({ nodes: chain, cross: [], variant: "tidy" });
  assert.equal(deep.nodes.length, 32);
});
