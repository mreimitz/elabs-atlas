/**
 * DG-377 (RS-33 contract 4 sections 1 and 2, decision D7): the archetype a document is drawn as,
 * the front matter's `reader` key and its warning, and directory and routes detection. The
 * archetype cases and the directory fixture are read from
 * `tests/fixtures/document-reader/archetypes/`. It fails if a rule of `archetypeOf` moves, if a
 * `reader` outside article, reference and hub is accepted or not reported, if a directory or
 * routes block is missed or a plain list or table becomes one, or if a directory leaves the text
 * track (DG-568, owner 2026-12-06: every block sits on the text width; RS-33 contract 4 had it on
 * the wide track) or the shared column template.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const fixture = (name) =>
  readFileSync(
    `${root}tests/fixtures/document-reader/archetypes/${name}`,
    "utf8",
  );
const json = (name) => JSON.parse(fixture(name));

test("archetypeOf passes every case of archetype.cases.json", async () => {
  const { archetypeOf } = await load("src/managed/document-web/archetype.ts");
  const cases = json("archetype.cases.json");
  assert.ok(cases.length >= 8);
  for (const c of cases)
    assert.deepEqual(archetypeOf(c.input), c.expected, c.name);
});

test("the front matter's reader names an archetype; another value is ignored with a warning", async () => {
  const kinds = await import("../../server/managed/document-kinds.mjs");
  assert.deepEqual(
    [...kinds.READER_ARCHETYPES],
    ["article", "reference", "hub"],
  );
  for (const reader of ["article", "reference", "hub"])
    assert.deepEqual(kinds.frontMatterDiagnostics({ reader }), [], reader);
  assert.deepEqual(kinds.frontMatterDiagnostics({ reader: "" }), []);
  for (const reader of ["magazine", "Hub", 3, true]) {
    const found = kinds.frontMatterDiagnostics({ kind: "research", reader });
    const own = found.filter((d) => d.path === "reader");
    assert.equal(own.length, 1, `one diagnostic for ${reader}`);
    assert.equal(own[0].code, "not-in-enum");
    assert.equal(own[0].severity, "warning", "an ignored value blocks no save");
    assert.match(own[0].message, /`article`, `reference` or `hub`/);
  }
  const fm = await load("src/managed/document-front-matter.ts");
  assert.equal(fm.readerOf({ reader: "hub" }), "hub");
  assert.equal(fm.readerOf({ reader: "magazine" }), null);
  assert.equal(fm.readerOf(null), null);
  // The browser's live diagnostics carry the same warning, on the `reader` line.
  const issues = fm.frontMatterIssues(
    "---\ntitle: T\nreader: magazine\n---\n# A\n",
  );
  const own = issues.filter((d) => d.path === "reader");
  assert.equal(own.length, 1);
  assert.equal(own[0].line, 3);
});

test("documentArchetype reads the kind, the reader and the directory blocks, includes counted", async () => {
  const { documentArchetype } = await load(
    "src/managed/document-web/archetype.ts",
  );
  const list = (n) =>
    `- [A](ws/00000000-0000-4000-8000-00000000000${n}) - one\n- [B](ws/00000000-0000-4000-8000-00000000000${n + 1}) - two\n`;
  const three = [list(1), list(3), list(5)].join("\n## Next\n\n");
  assert.deepEqual(documentArchetype(`# Hub\n\n${three}`), {
    archetype: "hub",
    rule: "directory blocks >= 3",
  });
  assert.deepEqual(
    documentArchetype(`---\nkind: research\n---\n# Part\n\n${list(1)}`),
    { archetype: "reference", rule: "kind research" },
  );
  // Two in the body and one in an include make a hub.
  assert.deepEqual(
    documentArchetype(`# Hub\n\n${list(1)}\n## Next\n\n${list(3)}`, [
      `## Files\n\n${list(5)}`,
    ]),
    { archetype: "hub", rule: "directory blocks >= 3" },
  );
  assert.deepEqual(documentArchetype(fixture("directory.md")), {
    archetype: "hub",
    rule: "front matter",
  });
  assert.deepEqual(documentArchetype("# Plain\n\nWords.\n"), {
    archetype: "article",
    rule: "default",
  });
});

test("directory and routes detection and tracks pass directory.expected.json", async () => {
  const { readHub } = await load("src/managed/document-web/hub-model.ts");
  const { documentArchetype } = await load(
    "src/managed/document-web/archetype.ts",
  );
  const expected = json("directory.expected.json");
  const text = fixture("directory.md");
  const model = readHub(text);
  assert.deepEqual(documentArchetype(text), expected.archetype);
  assert.equal(model.directoryBlocks, expected.directoryBlocks);
  assert.equal(model.blocks.length, expected.blocks.length);
  expected.blocks.forEach((want, i) => {
    const got = model.blocks[i];
    assert.equal(got.block, want.block, `block ${i}`);
    assert.equal(got.form, want.form, `${want.block} form: ${want.why}`);
    assert.equal(got.track, want.track, `${want.block} track`);
    if (want.rows) assert.deepEqual(got.rows, want.rows, `${want.block} rows`);
    else assert.equal(got.rows, undefined, `${want.block} has no rows`);
    if (want.cards)
      assert.deepEqual(got.cards, want.cards, `${want.block} cards`);
    else assert.equal(got.cards, undefined, `${want.block} has no cards`);
  });
  assert.equal(model.template.columns, expected.template.columns);
  assert.deepEqual(model.template.sharedBy, expected.template.sharedBy);
  assert.deepEqual(
    model.groupHeadings.map(({ id, text, count }) => ({ id, text, count })),
    expected.groupHeadings,
  );
});

test("readWebBody marks directory and routes blocks with their row count, and only those", async () => {
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  const blocks = readWebBody(fixture("directory.md")).blocks.filter(
    (b) => b.role === "list" || b.role === "table",
  );
  assert.deepEqual(
    blocks.map((b) => [b.id, b.marks, b.facts.rows]),
    [
      ["table#0", ["directory"], 2],
      ["list#0", ["directory"], 2],
      ["list#1", ["routes"], 2],
      ["table#1", [], undefined],
      ["list#2", [], undefined],
    ],
  );
});

test("near misses stay lists and tables", async () => {
  const { readHub } = await load("src/managed/document-web/hub-model.ts");
  const forms = (text) => readHub(text).blocks.map((b) => b.form);
  const ws = (n) => `ws/00000000-0000-4000-8000-00000000000${n}`;
  // One item; an outside link; a link not first; a nested list; a first cell with two links.
  assert.deepEqual(forms(`- [A](${ws(1)}) - one\n`), ["list"]);
  assert.deepEqual(
    forms(`- [A](https://example.org) - one\n- [B](${ws(2)}) - two\n`),
    ["list"],
  );
  assert.deepEqual(forms(`- See [A](${ws(1)})\n- [B](${ws(2)}) - two\n`), [
    "list",
  ]);
  assert.deepEqual(
    forms(`- [A](${ws(1)}) - one\n  - nested\n- [B](${ws(2)}) - two\n`),
    ["list"],
  );
  assert.deepEqual(
    forms(
      `| Doc | Purpose |\n| --- | --- |\n| [A](${ws(1)}) [B](${ws(2)}) | two |\n`,
    ),
    ["table"],
  );
  // A route of one link, and a route without its colon.
  assert.deepEqual(forms(`- **Only:** [A](${ws(1)})\n`), ["list"]);
  assert.deepEqual(forms(`- **Label** [A](${ws(1)}) → [B](${ws(2)})\n`), [
    "list",
  ]);
  // The colon after the bold label, and `->` as the arrow, are routes too.
  assert.deepEqual(forms(`- **Label**: [A](${ws(1)}) -> [B](${ws(2)})\n`), [
    "routes",
  ]);
});

test("include heading rules M1 and M2 pass include-headings.expected.json", async () => {
  const { pageHeadings } = await load(
    "src/managed/document-web/include-headings.ts",
  );
  const { documentArchetype, directoryBlocksOf } = await load(
    "src/managed/document-web/archetype.ts",
  );
  const expected = json("include-headings.expected.json");
  const text = fixture("include-headings.md");
  const included = Object.values(expected.includes).map((i) => i.text);
  assert.equal(
    included.reduce((n, part) => n + directoryBlocksOf(part), 0) +
      directoryBlocksOf(text),
    expected.directoryBlocks,
  );
  const { archetype } = documentArchetype(text, included);
  assert.equal(archetype, "hub");
  const headings = pageHeadings(text, expected.includes, archetype);
  assert.deepEqual(
    headings.map((h) => h.text),
    expected.today,
    "every heading the page draws today, in order",
  );
  assert.deepEqual(
    headings
      .filter((h) => !h.dropped)
      .map(({ text, element }) => ({ text, element })),
    expected.drawn,
  );
  assert.deepEqual(
    headings.filter((h) => h.dropped).map((h) => [h.text, h.dropped]),
    expected.dropped.map((d) => [d.text, d.rule]),
  );
  for (const kept of expected.kept)
    assert.ok(
      headings.some((h) => h.text === kept.text && !h.dropped),
      `${kept.text} is kept: ${kept.why}`,
    );
  // Outside a hub M2 does not apply; M1 does in every archetype.
  const article = pageHeadings(text, expected.includes, "article");
  assert.deepEqual(
    article.filter((h) => h.dropped).map((h) => [h.text, h.dropped]),
    [["Architecture index", "M1"]],
  );
});

test("M1 gives way to an explicit heading=true; a dropped heading keeps its id", async () => {
  const { webIncludeAttributes, droppedHeadingOffsets, m2Dropped } = await load(
    "src/managed/document-web/include-headings.ts",
  );
  const ref = "ws/0f3c1a2b-0000-4000-8000-00000000000a";
  const under = `# A {#a}\n::include{ref=${ref}}\n`;
  const at = under.indexOf("::include");
  assert.deepEqual(webIncludeAttributes(under, at, { ref }), {
    ref,
    heading: "false",
  });
  const written = `# A {#a}\n::include{ref=${ref} heading=true}\n`;
  assert.deepEqual(
    webIncludeAttributes(written, written.indexOf("::include"), {
      ref,
      heading: "true",
    }),
    { ref, heading: "true" },
  );
  const between = `# A {#a}\n\nWords.\n\n::include{ref=${ref}}\n`;
  assert.deepEqual(
    webIncludeAttributes(between, between.indexOf("::include"), { ref }),
    { ref },
  );
  const section = `# A {#a}\n::include{ref=${ref} section=intro}\n`;
  assert.deepEqual(
    webIncludeAttributes(section, section.indexOf("::include"), {
      ref,
      section: "intro",
    }),
    { ref, section: "intro" },
  );
  const hub = [
    "# Hub {#hub}",
    "## Files {#files}",
    "- [A](ws/00000000-0000-4000-8000-000000000001) - one",
    "- [B](ws/00000000-0000-4000-8000-000000000002) - two",
    "",
    "## Contents {#contents}",
    "",
    "Words first.",
    "",
    "- [A](ws/00000000-0000-4000-8000-000000000001) - one",
    "- [B](ws/00000000-0000-4000-8000-000000000002) - two",
    "",
  ].join("\n");
  assert.deepEqual(
    m2Dropped(hub, "hub").map(({ id, text, rule }) => ({ id, text, rule })),
    [{ id: "files", text: "Files", rule: "M2" }],
    "a label over one directory, not one over words and a directory",
  );
  assert.deepEqual(
    [...droppedHeadingOffsets(hub, "hub")],
    [hub.indexOf("## Files")],
  );
  assert.deepEqual([...droppedHeadingOffsets(hub, "reference")], []);
});
