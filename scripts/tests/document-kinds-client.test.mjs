/** DG-140 D3: the client kind registry, outlines, template listing and template text. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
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
const kinds = await load("src/managed/document-kinds.ts");
const ph = await load("src/managed/document-placeholders.ts");
const { inspectDocument } = await import(
  `${root}server/managed/document-inspection.mjs`
);
const registry = await import(`${root}server/managed/document-kinds.mjs`);

test("the choices are the offered kinds then the blank document", () => {
  // DG-260: release notes are created by a project's own flow, not offered.
  assert.deepEqual(
    kinds.DOCUMENT_KIND_CHOICES.map((c) => c.id),
    [
      ...registry.DOCUMENT_KIND_IDS.filter((id) => id !== "release-notes"),
      "blank",
    ],
  );
  const blank = kinds.DOCUMENT_KIND_CHOICES.at(-1);
  assert.equal(blank.label, "Blank document");
  assert.equal(blank.kind, null);
  assert.deepEqual(kinds.DOCUMENT_KINDS, registry.DOCUMENT_KINDS);
});

for (const kind of registry.DOCUMENT_KINDS)
  test(`outline of ${kind.id} passes the server check and lists every section`, () => {
    const name = 'Acme "Q3": a\\b';
    const text = kinds.outlineFor(kind.id, name);
    const result = inspectDocument(text);
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.valid, true);
    let at = 0;
    for (const s of kind.sections) {
      const block = `# ${s.title}\n\n:::guidance\n${s.guidance}\n:::\n\n`;
      const found = text.indexOf(block, at);
      assert.ok(found >= at, s.title);
      at = found + block.length;
    }
    // A kind without sections (release notes) is its front matter alone.
    assert.ok(text.endsWith(kind.sections.length ? ":::\n\n" : "---\n\n"));
    assert.ok(text.startsWith(`---\nkind: ${kind.id}\n`));
  });

test("title is the name, other fields stay placeholders", () => {
  const text = kinds.outlineFor("solution-design", "My doc");
  assert.ok(
    text.includes(
      'title: "My doc"\ncustomer: "{{customer}}"\naudience: customer\n',
    ),
  );
  assert.deepEqual(
    ph
      .findPlaceholders(text)
      .map((p) => p.name)
      .slice(0, 1),
    ["customer"],
  );
  const research = kinds.outlineFor("research", "R");
  assert.ok(research.includes('tags: ["{{tags}}"]'));
  // DG-146: `type` and `status` are fixed choices, written as their first value (as `audience`).
  assert.ok(research.includes('type: Research Topic\ntitle: "R"'));
  assert.ok(research.includes("status: planned\n---\n"));
});

test("the blank outline is a single title heading", () => {
  assert.equal(kinds.outlineFor("blank", "Notes"), "# Notes\n");
  assert.equal(kinds.outlineFor("unknown", "Notes"), "# Notes\n");
  assert.equal(inspectDocument(kinds.outlineFor("blank", "Notes")).valid, true);
});

const T = (id, title, kind) => ({
  id,
  title,
  text: kind === undefined ? "# x\n" : `---\nkind: ${kind}\n---\n`,
});

test("templatesForKind groups by front-matter kind and sorts by title", () => {
  const templates = [
    T("1", "Zeta", "research"),
    T("2", "Alpha", "research"),
    T("3", "Plain"),
    T("4", "Odd", "mystery"),
    T("5", "Design", "solution-design"),
    { id: "6", title: "Broken", text: "---\nkind: [\n---\n" },
  ];
  assert.deepEqual(
    kinds.templatesForKind(templates, "research").map((t) => t.id),
    ["2", "1"],
  );
  assert.deepEqual(
    kinds.templatesForKind(templates, "blank").map((t) => t.title),
    ["Broken", "Odd", "Plain"],
  );
  assert.deepEqual(
    kinds.templatesForKind(templates, "solution-design").map((t) => t.id),
    ["5"],
  );
  assert.deepEqual(
    kinds.templatesForKind(templates, "product-description"),
    [],
  );
});

test("filling {{title}} in the seeded template changes nothing else", async () => {
  const template = await readFile(
    `${root}workspace/templates/solution-design.md`,
    "utf8",
  );
  const out = ph.fillPlaceholder(template, "title", 'Q3 "plan"');
  assert.ok(out.includes('title: "Q3 \\"plan\\""'));
  assert.equal(out, template.replace('"{{title}}"', '"Q3 \\"plan\\""'));
  assert.deepEqual(
    ph.findPlaceholders(out).map((p) => p.name),
    ph
      .findPlaceholders(template)
      .map((p) => p.name)
      .filter((n) => n !== "title"),
  );
});
