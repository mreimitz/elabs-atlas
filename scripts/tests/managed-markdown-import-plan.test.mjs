import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MARKDOWN_IMPORT_LIMITS,
  classifyPath,
  decodeMarkdown,
  documentLink,
  foldersOf,
  isJunkPath,
  markdownTitle,
  needsFixing,
  planDigest,
  resolveRelative,
  rewriteLinks,
  scanLinks,
  validOtherPath,
} from "../../server/managed/markdown-import-plan.mjs";
import {
  parseOtherFiles,
  readArchive,
} from "../../server/managed/markdown-import-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { OKF_FIXTURE, filesOf, zipOf } from "./helpers/markdown-import-zip.mjs";

/**
 * DG-201: the pure half of the Markdown folder import. Which paths become documents, how a file's
 * title is chosen, which links are rewritten to `ws/<id>` (only body links whose relative target
 * is an imported Markdown file) and which are listed to fix, that front matter, code and `{#id}`
 * anchors stay byte-identical, the plan digest, and the archive refusals (413 past a bound, 422
 * for anything that is not a safe ZIP) with fixed messages that echo no file name.
 */

const fixture = (path) => readFileSync(join(OKF_FIXTURE, path), "utf8");
const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

test("paths: Markdown only, generated index and log skipped, junk ignored", () => {
  assert.deepEqual(classifyPath("a/topic.md", 10), { kind: "markdown" });
  assert.deepEqual(classifyPath("a/Topic.MD", 10), { kind: "markdown" });
  assert.equal(classifyPath("a/index.md", 1).reason, "generated-index");
  assert.equal(classifyPath("log.md", 1).reason, "generated-log");
  assert.equal(classifyPath("a/paper.pdf", 1).reason, "not-markdown");
  assert.equal(classifyPath("a/notes.markdown", 1).reason, "not-markdown");
  assert.equal(
    classifyPath("a/big.md", MARKDOWN_IMPORT_LIMITS.maxFileBytes + 1).reason,
    "too-large",
  );
  assert.deepEqual(
    classifyPath("a/edge.md", MARKDOWN_IMPORT_LIMITS.maxFileBytes),
    { kind: "markdown" },
  );
  assert.ok(isJunkPath("__MACOSX/a/._topic.md"));
  assert.ok(isJunkPath("a/.DS_Store"));
  assert.ok(isJunkPath(".git/config"));
  assert.ok(!isJunkPath("a/topic.md"));
  assert.ok(validOtherPath("a/b/c.pdf"));
  for (const bad of [
    "",
    "/a",
    "a//b",
    "a/../b",
    "./a",
    "a\\b",
    "C:/a",
    "a\u0000b",
  ])
    assert.ok(!validOtherPath(bad), JSON.stringify(bad));
  assert.ok(!validOtherPath("a/".repeat(600)));
});

test("text: strict UTF-8 with the byte-order mark kept", () => {
  assert.equal(decodeMarkdown(Buffer.from("# Héllo\n")), "# Héllo\n");
  assert.equal(
    decodeMarkdown(Buffer.from("\uFEFF# T\n")),
    "\uFEFF# T\n",
    "BOM kept so the stored bytes are the uploaded ones",
  );
  assert.equal(decodeMarkdown(Buffer.from([0x23, 0x20, 0xff, 0x0a])), null);
  assert.equal(decodeMarkdown(Buffer.from([0xc3])), null);
});

test("title: front matter title, else the first # heading, else the file name", () => {
  assert.equal(
    markdownTitle(fixture("Research/RS-01-x/topic.md"), "x/topic.md"),
    "RS-01 Example topic",
  );
  assert.equal(
    markdownTitle("# Heading {#h}\n\ntext\n", "a/file.md"),
    "Heading",
  );
  assert.equal(markdownTitle("no heading\n", "a/My file.md"), "My file");
  assert.equal(
    markdownTitle("```\n# not a heading\n```\n## Second\n", "a/f.md"),
    "f",
  );
  const long = markdownTitle(`# ${"x".repeat(2000)}\n`, "a/f.md");
  assert.ok([...long].length <= 512);
});

test("links: body links only; relative .md targets become ws/<id>, others are listed", () => {
  const text = fixture("Research/RS-01-x/topic.md");
  const ids = new Map([
    ["Roadmap/DG-01-y/item.md", ID],
    ["Research/RS-01-x/notes/n.md", ID2],
  ]);
  const r = rewriteLinks(
    text,
    "Research/RS-01-x/topic.md",
    (p) => ids.get(p) ?? null,
  );
  // The fragment of a heading id is the section form; the title in quotes is kept.
  assert.ok(r.text.includes(`[the roadmap item](ws/${ID}#section:scope)`));
  assert.ok(r.text.includes(`[a note](ws/${ID2} "The note")`));
  assert.ok(r.text.includes(`[ref]: ws/${ID}\n`));
  // Untouched: anchors, absolute URLs, mailto, ws/ links, code spans and fenced code.
  assert.ok(r.text.includes("[back up](#overview)"));
  assert.ok(r.text.includes("(https://example.com/atlas)"));
  assert.ok(r.text.includes("(mailto:team@example.com)"));
  assert.ok(r.text.includes("(ws/00000000-0000-4000-8000-000000000001)"));
  assert.ok(r.text.includes("`[not a link](notes/n.md)`"));
  assert.ok(r.text.includes("[also not a link](notes/n.md)\n```"));
  // Front matter (its `see:` path included) and {#id} anchors are byte-identical.
  const front = text.slice(0, text.indexOf("\n---\n", 4) + 5);
  assert.ok(front.includes('see: "notes/n.md"'));
  assert.ok(r.text.startsWith(front));
  for (const anchor of ["{#overview}", "{#findings}"])
    assert.ok(r.text.includes(`${anchor}\n`));
  // Everything that is not a document stays and is listed with its line.
  assert.deepEqual(r.linksToFix, [
    { target: "sources/paper.pdf", line: 12 },
    { target: "sources/figure.png", line: 25 },
    { target: "../RS-02-missing/topic.md", line: 28 },
  ]);
  assert.equal(r.linkCount, 3);
  assert.ok(r.text.includes("[paper](sources/paper.pdf)"));
  assert.ok(r.text.includes("[missing]: ../RS-02-missing/topic.md\n"));
  assert.deepEqual(new Set(r.rewritten), new Set([ID, ID2]));
  // Only the link targets changed.
  const unchangedLines = text
    .split("\n")
    .filter((l) => !/item\.md|notes\/n\.md "|^\[ref\]/.test(l));
  for (const line of unchangedLines) assert.ok(r.text.includes(line), line);
});

test("links: ../ and fragments resolve inside the upload only", () => {
  assert.deepEqual(resolveRelative("a/b/c.md", "../d.md#x"), {
    path: "a/d.md",
    fragment: "x",
  });
  assert.deepEqual(resolveRelative("a/c.md", "./e%20f.md"), {
    path: "a/e f.md",
    fragment: null,
  });
  assert.equal(resolveRelative("a/c.md", "../../escape.md"), null);
  assert.equal(resolveRelative("c.md", "d.md?x=1"), null);
  assert.equal(documentLink(ID, "scope"), `ws/${ID}#section:scope`);
  assert.equal(documentLink(ID, null), `ws/${ID}`);
  assert.equal(documentLink(ID, "Not An Id!"), `ws/${ID}`);
  const scanned = scanLinks("[a](x.md)\n\n    [b](y.md)\n[^1]: z.md\n");
  assert.ok(scanned.some((l) => l.target === "x.md"));
  assert.ok(!scanned.some((l) => l.target === "z.md"), "footnotes stay");
});

test("broken front matter needs fixing; the fixture's other documents do not", () => {
  assert.equal(needsFixing(fixture("Roadmap/DG-01-y/broken.md")), true);
  for (const path of [
    "Research/RS-01-x/topic.md",
    "Research/RS-01-x/notes/n.md",
    "Roadmap/DG-01-y/item.md",
  ])
    assert.equal(needsFixing(fixture(path)), false, path);
});

test("folders and digest: parents first; the digest changes with any decision", () => {
  assert.deepEqual(foldersOf(["a/b/c.md", "a/d.md", "e/f.md", "g.md"]), [
    "a",
    "e",
    "a/b",
  ]);
  const base = {
    folderId: ID,
    folders: [{ path: "a", action: "create" }],
    items: [
      {
        path: "a/x.md",
        action: "create",
        sourceHash: "sha256:00",
        title: "X",
        visibility: "shared",
        needsFixing: false,
        linksToFix: [],
        linkCount: 0,
      },
    ],
  };
  const digest = planDigest(base);
  assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(planDigest(structuredClone(base)), digest);
  for (const change of [
    (p) => (p.folderId = ID2),
    (p) => (p.folders[0].action = "exists"),
    (p) => (p.items[0].action = "update"),
    (p) => (p.items[0].sourceHash = "sha256:01"),
    (p) => (p.items[0].visibility = "private-draft"),
  ]) {
    const next = structuredClone(base);
    change(next);
    assert.notEqual(planDigest(next), digest);
  }
});

test("archive: fixture entries classified, junk ignored, listed files skipped", () => {
  const files = filesOf(OKF_FIXTURE).filter((f) => !f.name.endsWith(".pdf"));
  const entries = readArchive(
    zipOf([
      ...files,
      { name: "__MACOSX/Research/._topic.md", data: "x" },
      { name: "Research/.DS_Store", data: "x" },
      { name: "Research/latin1.md", data: Buffer.from([0x23, 0xe9, 0x0a]) },
    ]),
    parseOtherFiles(
      JSON.stringify(["Research/RS-01-x/sources/paper.pdf", ".hidden/x"]),
    ),
  );
  const byPath = Object.fromEntries(entries.map((e) => [e.path, e.class]));
  assert.deepEqual(Object.keys(byPath).sort(), [
    "Research/RS-01-x/log.md",
    "Research/RS-01-x/notes/n.md",
    "Research/RS-01-x/sources/paper.pdf",
    "Research/RS-01-x/topic.md",
    "Research/index.md",
    "Research/latin1.md",
    "Roadmap/DG-01-y/broken.md",
    "Roadmap/DG-01-y/item.md",
    "Roadmap/index.md",
    "index.md",
    "log.md",
  ]);
  assert.equal(byPath["Research/latin1.md"].reason, "not-utf8");
  assert.equal(
    byPath["Research/RS-01-x/sources/paper.pdf"].reason,
    "not-markdown",
  );
  assert.equal(entries.filter((e) => e.class.kind === "markdown").length, 4);
});

function refusal(fn, status) {
  let failure;
  try {
    fn();
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof StoreError, String(failure));
  assert.equal(failure.code, "invalid-upload");
  assert.equal(failure.upload.status, status);
  return failure.upload;
}

test("archive refusals: 413 past the Markdown bounds, 422 for an unsafe or non-ZIP file", () => {
  const many = Array.from({ length: 1001 }, (_, i) => ({
    name: `d/f${i}.md`,
    data: "# x\n",
  }));
  const tooMany = refusal(() => readArchive(zipOf(many), []), 413);
  assert.equal(tooMany.code, "request-too-large");
  // 1,000 files and index/log files past it are fine: only content files count.
  assert.equal(
    readArchive(
      zipOf([
        ...many.slice(0, 1000),
        ...Array.from({ length: 5 }, (_, i) => ({
          name: `i${i}/index.md`,
          data: "",
        })),
      ]),
      [],
    ).length,
    1005,
  );
  // Declared sizes count: 26 files of 1,999,999 bytes pass 50 MB.
  const big = Buffer.alloc(1_999_999, 0x61);
  refusal(
    () =>
      readArchive(
        zipOf(
          Array.from({ length: 26 }, (_, i) => ({
            name: `b${i}.md`,
            data: big,
          })),
        ),
        [],
      ),
    413,
  );
  // One file over the per-file bound is skipped, not refused.
  const skipped = readArchive(
    zipOf([{ name: "huge.md", data: Buffer.alloc(2_000_001, 0x61) }]),
    [],
  );
  assert.equal(skipped[0].class.reason, "too-large");
  const notZip = refusal(
    () => readArchive(Buffer.from("# just markdown\n"), []),
    422,
  );
  assert.equal(notZip.code, "validation-failed");
  const unsafe = refusal(
    () => readArchive(zipOf([{ name: "../evil.md", data: "# x\n" }]), []),
    422,
  );
  assert.ok(!unsafe.message.includes("evil"), "the message names no entry");
  refusal(
    () =>
      readArchive(
        zipOf([
          { name: "a/T.md", data: "# x\n" },
          { name: "a/t.md", data: "# y\n" },
        ]),
        [],
      ),
    422,
  );
});

test("otherFiles: a JSON array of at most 5,000 safe relative paths", () => {
  assert.deepEqual(parseOtherFiles(undefined), []);
  assert.deepEqual(parseOtherFiles('["a/b.pdf"]'), ["a/b.pdf"]);
  for (const bad of [
    "not json",
    '{"a":1}',
    '["/abs"]',
    '["a/../b"]',
    '["a","a"]',
    "[1]",
    JSON.stringify(Array.from({ length: 5001 }, (_, i) => `f${i}`)),
  ])
    assert.throws(
      () => parseOtherFiles(bad),
      (e) => e instanceof StoreError && e.code === "invalid-input",
      bad.slice(0, 20),
    );
});
