/**
 * DG-144 step 2: the heading-id rules of a document save live in a server module, so the hosted
 * MCP write tools give the ids the editor gives. The server helper must equal the editor's save
 * codec; the built content engine must give the placeholder and outline helpers the editor uses.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  MOVE_HEADING_MAX,
  codeSpans,
  headingIdsOf,
  moveHeadingIdsToEnd,
  prepareMarkdownForSave,
} from "../../server/managed/document-heading-ids.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const editing = await load("src/managed/editing/managed-editing.ts");
const placeholders = await load("src/managed/document-placeholders.ts");
const kinds = await load("src/managed/document-kinds.ts");
const sources = await load("src/managed/markdown-source.ts");

// New ids are random: name each generated id by its order, so two saves compare.
const GENERATED = /\{#(s-[a-z0-9]{3,8})\}/g;
const normalize = (text, known) => {
  const seen = new Map();
  return text.replace(GENERATED, (whole, id) => {
    if (known.includes(id)) return whole;
    if (!seen.has(id)) seen.set(id, `{#NEW${seen.size}}`);
    return seen.get(id);
  });
};

const FIXTURES = [
  ["no head, plain", "# A\n\n## B\n", undefined],
  [
    "lost id returns",
    "# Plan\n\n## Risks\n",
    "# Plan {#s-top1}\n\n## Risks {#s-k2p}\n",
  ],
  [
    "id moved to end",
    "# Plan {#s-top1}\n\n## Risks {#s-k2p} and more\n",
    "# Plan {#s-top1}\n\n## Risks {#s-k2p}\n",
  ],
  [
    "duplicate headings",
    "## Same\n\n## Same\n\n# Other\n",
    "## Same {#s-aaa}\n\n# Other {#s-bbb}\n",
  ],
  ["id in a code span", "## Use `{#s-abc}` here\n", "## Use here {#s-abc}\n"],
  [
    "CRLF text",
    "# One\r\n\r\n## Two {#s-two} tail\r\n",
    "# One {#s-one}\r\n\r\n## Two {#s-two}\r\n",
  ],
  [
    "fenced block untouched",
    "# A\n\n```\n## Not {#s-zzz} heading\n```\n",
    "# A {#s-aaa}\n",
  ],
  ["empty head", "# Only\n", ""],
];

for (const [name, typed, head] of FIXTURES)
  test(`prepareMarkdownForSave equals the editor's prepare: ${name}`, () => {
    const known = head === undefined ? [] : headingIdsOf(head);
    const editor = editing.saveCodec("doc").prepare(typed, head);
    const server = prepareMarkdownForSave(typed, head);
    assert.equal(normalize(server, known), normalize(editor, known));
    assert.equal(
      headingIdsOf(server).length > 0,
      headingIdsOf(editor).length > 0,
    );
  });

test("ids move to the end of the heading", () => {
  assert.equal(
    moveHeadingIdsToEnd("## Risks {#s-k2p} and mitigations\n"),
    "## Risks and mitigations {#s-k2p}\n",
  );
});

test("a head id is never reused for a new heading", () => {
  const head = "# A {#s-aaa}\n\n# B {#s-bbb}\n";
  for (let i = 0; i < 20; i++) {
    const out = prepareMarkdownForSave("# New\n", head);
    const [id] = headingIdsOf(out);
    assert.ok(id && id !== "s-aaa" && id !== "s-bbb", out);
  }
});

test("code spans and fenced blocks are untouched", () => {
  for (const typed of [
    "## Use `{#s-abc}` here\n",
    "```\n## Risks {#s-k2p} more\n```\n",
  ])
    assert.equal(moveHeadingIdsToEnd(typed), typed);
});

// The code spans before DG-144 made them linear: each opener scans the rest of the line for a
// closer. Kept as the reference the linear one must equal.
function scanningCodeSpans(text) {
  const spans = [];
  const runAt = (i) => {
    let n = 0;
    while (text[i + n] === "`") n++;
    return n;
  };
  let i = 0;
  while (i < text.length) {
    if (text[i] === "\\") i += 2;
    else if (text[i] !== "`") i++;
    else {
      const n = runAt(i);
      let close = -1;
      for (let j = i + n; j < text.length;) {
        const r = runAt(j);
        if (r === 0) j++;
        else if (r === n) {
          close = j;
          break;
        } else j += r;
      }
      if (close === -1) i += n;
      else {
        spans.push([i, close + n]);
        i = close + n;
      }
    }
  }
  return spans;
}

test("code spans equal the scanning reference", () => {
  const cases = [
    "Use `{#s-abc}` here",
    "A `{#s-abc}` b",
    "A ``x {#s-abc} y`` b",
    "A \\{#s-abc} b",
    "C `{#s-abc}` d",
    "Risks {#s-k2p} and mitigations",
    "``a`b``",
    "`a``b`",
    "a ` b",
    "```",
    "`` ` ``",
    "\\`a`",
    "\\``x``",
    "\\```x``",
    "a\\\\`b`",
    "`a` `b` ``c`` `",
    "``` a `` b ` c ```",
    "`unclosed ``also `` `",
    "",
  ];
  for (const text of cases)
    assert.deepEqual(codeSpans(text), scanningCodeSpans(text), text);
  // Seeded random lines of backticks, backslashes, letters and blanks.
  let seed = 144;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  const alphabet = ["`", "`", "`", "\\", "a", " "];
  for (let k = 0; k < 20000; k++) {
    let text = "";
    for (let n = random() % 25; n > 0; n--)
      text += alphabet[random() % alphabet.length];
    assert.deepEqual(codeSpans(text), scanningCodeSpans(text), text);
  }
});

// DG-144 security fix: backtick runs of lengths 1, 2, 3 … each without a closer made every
// opener scan the rest of the line, about 2e9 reads for a 2 MB heading (seconds of CPU per
// call). The line is a heading with an id, under the 2,000,000-byte document cap.
const ADVERSARIAL = (() => {
  const parts = ["{#s-abc} x "];
  for (let n = 1; n <= 1990; n++) parts.push("`".repeat(n), "a");
  return parts.join("");
})();

test("code spans of a 2 MB line of unclosed runs take linear time", () => {
  assert.ok(ADVERSARIAL.length > 1_900_000 && ADVERSARIAL.length < 2_000_000);
  const started = performance.now();
  const spans = codeSpans(ADVERSARIAL);
  const elapsed = performance.now() - started;
  assert.deepEqual(spans, []);
  assert.ok(elapsed < 200, `codeSpans took ${Math.round(elapsed)} ms`);
});

test("a heading longer than MOVE_HEADING_MAX keeps its id where typed, quickly", () => {
  const typed = `# ${ADVERSARIAL}\n`;
  const started = performance.now();
  const moved = moveHeadingIdsToEnd(typed);
  const elapsed = performance.now() - started;
  assert.equal(moved, typed);
  assert.ok(
    elapsed < 200,
    `moveHeadingIdsToEnd took ${Math.round(elapsed)} ms`,
  );
  // At the bound the id still moves; one character more and it stays.
  const atMax = `A {#s-abc} ${"b".repeat(MOVE_HEADING_MAX - 11)}`;
  assert.equal(atMax.length, MOVE_HEADING_MAX);
  assert.equal(
    moveHeadingIdsToEnd(`## ${atMax}\n`),
    `## A ${"b".repeat(MOVE_HEADING_MAX - 11)} {#s-abc}\n`,
  );
  assert.equal(moveHeadingIdsToEnd(`## ${atMax}b\n`), `## ${atMax}b\n`);
});

const outDir = await mkdtemp(join(tmpdir(), "atlas-heading-ids-"));
after(() => rm(outDir, { recursive: true, force: true }));

test("the built engine gives the editor's placeholders, outlines and blank document", async () => {
  await buildManagedEngine({ outDir });
  const engine = await import(
    pathToFileURL(join(outDir, "content-engine.mjs")).href
  );
  const text =
    '---\nkind: adr\ntitle: "{{title}}"\n---\n\nSee {{title}} and {{owner}}.\n`{{code}}`\n';
  assert.deepEqual(
    engine.findPlaceholders(text),
    placeholders.findPlaceholders(text),
  );
  assert.ok(engine.findPlaceholders(text).length >= 2);
  for (const value of ["Plan", "a: b", "x\ny"])
    assert.equal(
      engine.fillPlaceholder(text, "title", value),
      placeholders.fillPlaceholder(text, "title", value),
    );
  assert.equal(
    engine.fillPlaceholder(text, "owner", "Ann"),
    placeholders.fillPlaceholder(text, "owner", "Ann"),
  );
  for (const id of [...kinds.DOCUMENT_KIND_IDS, "blank", "nope"])
    assert.equal(
      engine.outlineFor(id, "My  doc"),
      kinds.outlineFor(id, "My  doc"),
      id,
    );
  assert.deepEqual([...engine.DOCUMENT_KIND_IDS], [...kinds.DOCUMENT_KIND_IDS]);
  assert.equal(
    engine.newDocumentSource(" A \n B "),
    sources.newDocumentSource(" A \n B "),
  );
});
