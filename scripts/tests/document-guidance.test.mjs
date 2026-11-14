/** DG-140 D3: when a section's guidance is shown. */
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
const g = await load("src/managed/document-guidance.ts");
const { parseMarkdown } =
  await import("@elabs-ai/components-editor/markdown/parse");

const G = (t) => `:::guidance\n${t}\n:::\n`;
const tree = (md) => parseMarkdown(md);
const shown = (md) =>
  g.presentGuidance(tree(md)).children.filter((n) => n.type === "atlasGuidance")
    .length;

test("an empty section shows its guidance", () => {
  const md = `# A\n\n${G("hint")}`;
  assert.deepEqual(
    g.guidanceBlocks(tree(md)).map((b) => b.sectionHasContent),
    [false],
  );
  assert.equal(shown(md), 1);
});

test("a section with a paragraph hides it", () => {
  const md = `# A\n\n${G("hint")}\nWritten text.\n`;
  assert.deepEqual(
    g.guidanceBlocks(tree(md)).map((b) => b.sectionHasContent),
    [true],
  );
  const out = g.presentGuidance(tree(md));
  assert.equal(
    out.children.some(
      (n) => n.type === "atlasGuidance" || n.type === "containerDirective",
    ),
    false,
  );
  assert.equal(out.children.length, 2);
});

test("a subheading alone is not content: both sections show guidance", () => {
  const md = `# A\n\n${G("one")}\n## B\n\n${G("two")}`;
  assert.deepEqual(
    g.guidanceBlocks(tree(md)).map((b) => b.sectionHasContent),
    [false, false],
  );
  assert.equal(shown(md), 2);
});

test("the preamble is a section; the front matter is not content", () => {
  const md = `---\nkind: research\n---\n\n${G("pre")}\n# A\n\nText\n`;
  const t = tree(md);
  assert.deepEqual(
    g.guidanceBlocks(t).map((b) => b.sectionHasContent),
    [false],
  );
  assert.equal(shown(md), 1);
  const withText = `Intro text\n\n${G("pre")}\n# A\n`;
  assert.deepEqual(
    g.guidanceBlocks(tree(withText)).map((b) => b.sectionHasContent),
    [true],
  );
});

test("offsets cover the block", () => {
  const md = `# A\n\n${G("hint")}`;
  const [b] = g.guidanceBlocks(tree(md));
  assert.equal(md.slice(b.start, b.end).trim(), ":::guidance\nhint\n:::");
});

test("the input tree is not mutated", () => {
  const t = tree(`# A\n\n${G("hint")}\n# B\n\ntext\n\n${G("gone")}`);
  const before = JSON.stringify(t);
  const out = g.presentGuidance(t);
  assert.equal(JSON.stringify(t), before);
  assert.notEqual(out, t);
  assert.notEqual(out.children, t.children);
});

test("guidance nested deeper than the root is left untouched", () => {
  const md = `# A\n\n> ${"quoted"}\n\n- item\n\n  :::guidance\n  nested\n  :::\n`;
  const t = tree(md);
  assert.deepEqual(g.guidanceBlocks(t), []);
  const out = g.presentGuidance(t);
  assert.equal(JSON.stringify(out.children), JSON.stringify(t.children));
});

// An unclosed `:::guidance` runs to the end of the file in the parser; it reads as ordinary content.
const types = (out) => out.children.map((n) => n.type);
const texts = (out) =>
  out.children.map((n) => (n.children ?? []).map((c) => c.value).join(""));
const boxed = (out) =>
  out.children.some(
    (n) =>
      n.type === "atlasGuidance" ||
      (n.type === "containerDirective" && n.name === "guidance"),
  );

test("an unclosed guidance block after text hides nothing after it", () => {
  const md =
    "# Executive summary\n\nWe chose X.\n\n:::guidance\nSay what this is.\n\n## Risks\n\nRisk text.\n";
  const out = g.presentGuidance(tree(md));
  assert.deepEqual(types(out), [
    "heading",
    "paragraph",
    "paragraph",
    "heading",
    "paragraph",
  ]);
  assert.deepEqual(texts(out), [
    "Executive summary",
    "We chose X.",
    "Say what this is.",
    "Risks",
    "Risk text.",
  ]);
  assert.equal(boxed(out), false);
  assert.deepEqual(g.guidanceBlocks(tree(md)), []);
});

test("an unclosed guidance block in an empty section boxes nothing after it", () => {
  const md =
    "# Executive summary\n\n:::guidance\nSay what this is.\n\n## Risks\n\nRisk text.\n";
  const out = g.presentGuidance(tree(md));
  assert.deepEqual(types(out), [
    "heading",
    "paragraph",
    "heading",
    "paragraph",
  ]);
  assert.deepEqual(texts(out), [
    "Executive summary",
    "Say what this is.",
    "Risks",
    "Risk text.",
  ]);
  assert.equal(boxed(out), false);
});

test("unclosed at the end of the file, with any line ending, is ordinary content", () => {
  for (const md of [
    "# A\n\n:::guidance\nhint",
    "# A\n\n:::guidance\nhint\n",
    "# A\n\n:::guidance\nhint\n\n\n",
    "# A\n\n:::guidance\nhint\n ",
    "# A\n\n:::guidance",
    "# A\n\n:::guidance\n",
    "# A\r\n\r\n:::guidance\r\nhint\r\n",
    "# A\n\n:::guidance\n:::note\nx\n:::",
  ]) {
    const out = g.presentGuidance(tree(md));
    assert.equal(boxed(out), false, JSON.stringify(md));
    assert.deepEqual(g.guidanceBlocks(tree(md)), [], JSON.stringify(md));
  }
});

test("a closed guidance block inside an unclosed one guides its own section", () => {
  const md = "# A\n\n:::guidance\nText.\n\n## B\n\n::::guidance\nhint\n::::\n";
  const out = g.presentGuidance(tree(md));
  assert.deepEqual(types(out), [
    "heading",
    "paragraph",
    "heading",
    "atlasGuidance",
  ]);
  assert.deepEqual(
    g.guidanceBlocks(tree(md)).map((b) => b.sectionHasContent),
    [false],
  );
});

test("a closed guidance block is unchanged, at the end of the file too", () => {
  for (const [md, inner] of [
    ["# A\n\n:::guidance\nhint\n:::\n", ["paragraph"]],
    ["# A\n\n:::guidance\nhint\n:::", ["paragraph"]],
    ["# A\n\n:::guidance\nhint\n  :::", ["paragraph"]],
    ["# A\n\n:::guidance\nhint\n:::  ", ["paragraph"]],
    ["# A\r\n\r\n:::guidance\r\nhint\r\n:::", ["paragraph"]],
    ["# A\n\n::::guidance\nhint\n::::", ["paragraph"]],
    ["# A\n\n:::guidance\n:::", []],
    ["# A\n\n:::guidance[Label]\nhint\n:::", ["paragraph", "paragraph"]],
    ["# A\n\n::::guidance\n:::note\nx\n:::\n::::", ["containerDirective"]],
  ]) {
    const t = tree(md);
    const out = g.presentGuidance(t);
    const [heading, block] = t.children;
    assert.deepEqual(
      out.children,
      [
        heading,
        {
          type: "atlasGuidance",
          children: block.children,
          position: block.position,
        },
      ],
      JSON.stringify(md),
    );
    assert.deepEqual(
      block.children.map((n) => n.type),
      inner,
    );
    const withText = tree(`${md}\n\nWritten.\n`);
    assert.deepEqual(
      g.guidanceBlocks(withText).map((b) => b.sectionHasContent),
      [true],
      JSON.stringify(md),
    );
    assert.deepEqual(types(g.presentGuidance(withText)), [
      "heading",
      "paragraph",
    ]);
  }
});

test("a fence deleted in one section does not swallow the next section", () => {
  const md =
    "# A\n\nWe chose X.\n\n:::guidance\nGA\n\nMore of A.\n\n## B\n\n:::guidance\nGB\n:::\n\n## C\n\nC text.\n";
  const out = g.presentGuidance(tree(md));
  assert.deepEqual(types(out), [
    "heading",
    "paragraph",
    "paragraph",
    "paragraph",
    "heading",
    "atlasGuidance",
    "heading",
    "paragraph",
  ]);
  assert.deepEqual(texts(out).slice(0, 5), [
    "A",
    "We chose X.",
    "GA",
    "More of A.",
    "B",
  ]);
  assert.deepEqual(
    g.guidanceBlocks(tree(md)).map((b) => b.sectionHasContent),
    [false],
  );
});

test("a fence deleted before another guidance block of the same section hides nothing", () => {
  const md =
    "# A\n\nWe chose X.\n\n:::guidance\nG1\n\nMore text.\n\n:::guidance\nG2\n:::\n";
  const out = g.presentGuidance(tree(md));
  assert.deepEqual(texts(out), ["A", "We chose X.", "G1", "More text."]);
  assert.equal(boxed(out), false);
});

test("a closed guidance block that spans a heading reads as content", () => {
  const md = "# A\n\nText.\n\n:::guidance\nhint\n\n## B\n\nB text.\n:::\n";
  const out = g.presentGuidance(tree(md));
  assert.deepEqual(texts(out), ["A", "Text.", "hint", "B", "B text."]);
  assert.equal(boxed(out), false);
  assert.deepEqual(g.guidanceBlocks(tree(md)), []);
});
