/** DG-140 D3: the client's front-matter fence rules agree with the server's frontMatterOf. */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const client = await load("src/managed/document-front-matter.ts");
const server = await import(`${root}server/managed/document-inspection.mjs`);

const cases = {
  none: "# Title\n",
  empty: "",
  bom: "﻿---\na: 1\n---\nbody",
  crlf: "---\r\na: 1\r\n---\r\nbody",
  dots: "---\na: 1\n...\nbody",
  unclosed: "---\na: 1\nbody",
  openOnly: "---",
  openNoNewline: "---\n",
  emptyBlock: "---\n---\n",
  notFirst: "\n---\na: 1\n---\n",
  indented: " ---\na: 1\n---\n",
  closeAtEof: "---\na: 1\n---",
};

for (const [name, text] of Object.entries(cases))
  test(`fence rules match the server: ${name}`, () => {
    const s = server.frontMatterOf(text);
    const c = client.frontMatterRange(text);
    if (s === null) return assert.equal(c, null);
    assert.deepEqual(
      { yaml: c.yaml, start: c.start, end: c.end, closed: c.closed },
      s,
    );
  });

test("readFrontMatter reads a mapping, empty and absent front matter", () => {
  assert.deepEqual(client.readFrontMatter("---\na: 1\nb: [x, y]\n---\n"), {
    value: { a: 1, b: ["x", "y"] },
    ok: true,
  });
  assert.deepEqual(client.readFrontMatter("---\n---\n"), {
    value: null,
    ok: true,
  });
  assert.deepEqual(client.readFrontMatter("# x"), { value: null, ok: true });
  assert.equal(client.readFrontMatter("---\na: 1\n").ok, false);
  assert.equal(client.readFrontMatter("---\n- a\n---\n").ok, false);
  assert.equal(client.readFrontMatter("---\na: &x 1\nb: *x\n---\n").ok, false);
  assert.equal(client.readFrontMatter("---\na: [\n---\n").ok, false);
  assert.equal(
    client.readFrontMatter(`---\na: "${"x".repeat(70000)}"\n---\n`).ok,
    true,
  );
});

test("the mapping is a plain object, so the registry sees it", () => {
  const { value } = client.readFrontMatter("---\nkind: research\n---\n");
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
});

test("documentKindOf names known kinds only", () => {
  assert.equal(client.documentKindOf("---\nkind: research\n---\n"), "research");
  assert.equal(client.documentKindOf("---\nkind: other\n---\n"), null);
  assert.equal(client.documentKindOf("---\nkind: 3\n---\n"), null);
  assert.equal(client.documentKindOf("# x"), null);
  assert.equal(client.documentKindOf("---\nkind: research\n"), null);
});

test("frontMatterIssues carry the line of the offending field", () => {
  const text =
    "---\nkind: solution-design\ntitle: T\ncustomer: ''\naudience: x\n---\n";
  const issues = client.frontMatterIssues(text);
  assert.deepEqual(
    issues.map((i) => [i.path, i.code, i.line]),
    [
      ["customer", "missing-field", 4],
      ["audience", "not-in-enum", 5],
    ],
  );
  const missing = client.frontMatterIssues("---\nkind: research\n---\n");
  assert.ok(missing.length > 0 && missing.every((i) => i.line === undefined));
  assert.equal(client.frontMatterIssues("# x").length, 0);
  assert.equal(client.frontMatterIssues("---\nkind: nope\n---\n")[0].line, 2);
});

const { inspectDocument } = await import(
  `${root}server/managed/document-inspection.mjs`
);

const parityCases = {
  plain: "---\nkind: research\na: 1\n---\n",
  overLexemes: "---\nkind: research\na: [" + "1,".repeat(30000) + "1]\n---\n",
  overLexemesFewNodes:
    "---\nkind: research\na: [" + "1, ".repeat(15000) + "1]\n---\n",
  wideComment: "---\nkind: research\n" + " ".repeat(100) + "# c\n---\n",
  deepFlow: "---\na: " + "[".repeat(49) + "]".repeat(49) + "\n---\n",
  list: "---\n- a\n---\n",
  scalar: "---\njust text\n---\n",
  alias: "---\na: &x 1\nb: *x\n---\n",
  badYaml: "---\na: [\n---\n",
  dupKey: "---\na: 1\na: 2\n---\n",
  empty: "---\n---\n",
};
for (const [name, text] of Object.entries(parityCases))
  test(`readFrontMatter agrees with the server: ${name}`, () => {
    const server = inspectDocument(text).diagnostics.some(
      (d) =>
        d.message.includes("not readable YAML") ||
        d.message.includes("must be a YAML mapping"),
    );
    assert.equal(client.readFrontMatter(text).ok, !server);
  });

test("the size cap is the server's largest source size", async () => {
  const { MAX_ASSET_SOURCE_BYTES } = await import(
    `${root}server/managed/asset-kinds.mjs`
  );
  assert.equal(client.MAX_FRONT_MATTER_BYTES, MAX_ASSET_SOURCE_BYTES);
});

// ── DG-146 step 3: the bundle rules read any YAML value, as the server does ────────────────

const { safeYaml } = await import(`${root}server/managed/safe-yaml.mjs`);
const yamlValues = {
  scalar: "just text",
  number: "3",
  timestamp: "2026-10-16T10:00:00Z",
  list: "- a\n- b\n",
  mapping: "a: 1\nb: [x, y]\n",
  empty: "",
  comment: "# only a comment\n",
  unreadable: "a: [\n",
  alias: "a: &x 1\nb: *x\n",
  dupKey: "a: 1\na: 2\n",
  tagged: "a: !!binary aGk=\n",
};
for (const [name, yaml] of Object.entries(yamlValues))
  test(`readYamlValue agrees with the server's safeYaml: ${name}`, () => {
    const s = safeYaml(yaml);
    const c = client.readYamlValue(yaml);
    assert.equal(c.ok, s.ok);
    if (s.ok) assert.deepEqual(c.value, s.value ?? null);
  });

test("readYamlValue is unreadable past the read budget where safeYaml throws", () => {
  const yaml = "a: [" + "1,".repeat(30000) + "1]\n";
  assert.throws(() => safeYaml(yaml), { code: "read-budget-exceeded" });
  assert.equal(client.readYamlValue(yaml).ok, false);
  // readYamlText keeps its mapping-only answer.
  assert.equal(client.readYamlText("- a\n").ok, false);
  assert.deepEqual(client.readYamlText("a: 1\n"), {
    value: { a: 1 },
    ok: true,
  });
});

// ── DG-444: the browser holds a text to the write bounds before it parses, as the server does ──

const keys = (n) =>
  Array.from({ length: n }, (_, i) => `k${i}: 1`).join("\n") + "\n";
const pastBound = {
  lexeme: `a: "${"x".repeat(1048577)}"\n`,
  schema: "%YAML 1.1\n---\na: yes\n",
  keyComparisons: keys(5001),
  tags: "a: !!set { x }\n",
};
// Unreadable in the browser exactly where the server's boundedYaml names that bound.
const unreadablePast = (bound, yaml) => {
  const s = server.boundedYaml(yaml);
  assert.equal(s.ok, false);
  assert.equal(s.bound.bound, bound);
  assert.deepEqual(client.readYamlValue(yaml), { value: null, ok: false });
};

test("readYamlValue is unreadable past the lexeme bound, as the server's boundedYaml", () =>
  unreadablePast("lexeme", pastBound.lexeme));

test("readYamlValue is unreadable past the schema bound, as the server's boundedYaml", () =>
  unreadablePast("schema", pastBound.schema));

test("readYamlValue is unreadable past the keyComparisons bound, as the server's boundedYaml", () =>
  unreadablePast("keyComparisons", pastBound.keyComparisons));

test("readYamlValue is unreadable past the tags bound, as the server's boundedYaml", () => {
  unreadablePast("tags", pastBound.tags);
  // The other YAML 1.1 collection tags the browser's parser read before DG-444.
  unreadablePast("tags", "a: !!omap [ { x: 1 } ]\n");
  unreadablePast("tags", "a: !!pairs [ { x: 1 } ]\n");
});

test("front matter past a write bound is unreadable in the browser", () => {
  for (const bound of ["lexeme", "keyComparisons", "tags"])
    assert.equal(
      client.readFrontMatter(`---\n${pastBound[bound]}---\n# Doc\n`).ok,
      false,
      bound,
    );
  // Just inside the key bound still reads.
  assert.equal(client.readFrontMatter(`---\n${keys(5000)}---\n`).ok, true);
});

test("frontMatterIssues add a research bundle's rules, each with its 1-based line", () => {
  const text = [
    "---",
    "kind: research",
    "type: Research Topic",
    "title: T",
    "description: D",
    "tags: [a]",
    "status: active",
    "---",
    "# T",
    '::part{path="notes/a"}',
    "---",
    "type: Research Output",
    "status: draft",
    "title: T",
    "description: D",
    "tags: [a]",
    "---",
    "Text.",
    "",
  ].join("\n");
  assert.deepEqual(
    client
      .frontMatterIssues(text)
      .map((i) => [i.path, i.code, i.severity, i.line]),
    [
      ["parts/notes/a:type", "not-in-enum", "error", 12],
      ["parts/notes/a", "missing-field", "warning", 10],
    ],
  );
  // The same parts in a document without kind: research get no bundle rules on the client.
  assert.deepEqual(
    client.frontMatterIssues(text.replace("kind: research\n", "")),
    [],
  );
});

// ── DG-146 review: field lines are found in linear time ─────────────────────────────────────

const LONG_KEY = `? a${" ".repeat(199996)}b`;

test(
  "frontMatterIssues find a topic's field lines past a 200,000-character line without a colon",
  { timeout: 2000 },
  () => {
    const start = performance.now();
    const issues = client.frontMatterIssues(
      `---\nkind: research\n${LONG_KEY}\n: v\nstatus: draft\n---\n# T\n`,
    );
    assert.deepEqual(
      issues.map((i) => [i.path, i.code, i.line]),
      [
        ["type", "missing-field", undefined],
        ["title", "missing-field", undefined],
        ["description", "missing-field", undefined],
        ["tags", "missing-field", undefined],
        ["status", "not-in-enum", 5],
      ],
    );
    assert.ok(
      performance.now() - start < 1500,
      `${performance.now() - start} ms`,
    );
  },
);

test(
  "frontMatterIssues find a part's field line past a 200,000-character line without a colon",
  { timeout: 2000 },
  () => {
    const text =
      "---\nkind: research\ntype: Research Topic\ntitle: T\ndescription: D\ntags: [a]\nstatus: active\n---\n# T\n" +
      `::part{path="notes/a"}\n---\n${LONG_KEY}\n: v\n` +
      "type: Research Note\nstatus: final\ndescription: D\ntags: [a]\ntitle: 3\n---\nText.\n\n# Citations\n";
    const start = performance.now();
    assert.deepEqual(
      client.frontMatterIssues(text).map((i) => [i.path, i.code, i.line]),
      [["parts/notes/a:title", "wrong-field-type", 18]],
    );
    assert.ok(
      performance.now() - start < 1500,
      `${performance.now() - start} ms`,
    );
  },
);
