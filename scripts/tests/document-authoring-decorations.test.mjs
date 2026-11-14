/**
 * DG-139 step 3: the titles beside reference ids. Pure model: positions per reference,
 * restricted wins, the picker's titles until the next save, edits move the decorations.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}src/managed/authoring/title-decorations.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { titleDecorations, createInsertionRecord, plainTitle } = model;

const A = "0b9c1c2e-5d6f-4a1b-8c3d-1e2f3a4b5c6d";
const B = "1c0d2d3f-6e7a-4b2c-9d4e-2f3a4b5c6d7e";
const C = "2d1e3e4a-7f8b-4c3d-8e5f-3a4b5c6d7e8f";

const embed = (id, status, title, extra = {}) => ({
  directive: 0,
  name: "diagram",
  reference: `ws/${id}`,
  status,
  ...(title === undefined
    ? {}
    : {
        target: {
          documentId: id,
          kind: "diagram",
          title,
          publicationId: null,
        },
      }),
  ...extra,
});
const refs = (embeds, revisionId = "rev-1") => ({
  view: "live",
  documentId: "self",
  revisionId,
  publicationId: null,
  changedSinceApproval: 0,
  embeds,
});
const none = new Map();
const run = (text, references = null, inserted = none) =>
  titleDecorations({ text, references, inserted });

test("a resolved title sits just after the closing quote of each reference", () => {
  const text = `# Doc\n\n::diagram{ref="ws/${A}"}\n\n::include{ref=ws/${B} section=intro}\n`;
  const found = run(
    text,
    refs([embed(A, "published", "Orders"), embed(B, "draft", "Billing")]),
  );
  assert.deepEqual(found, [
    { line: 3, column: `::diagram{ref="ws/${A}"`.length + 1, text: "Orders" },
    { line: 5, column: `::include{ref=ws/${B}`.length + 1, text: "Billing" },
  ]);
  const line3 = text.split("\n")[2];
  assert.equal(line3.slice(0, found[0].column - 1).endsWith('"'), true);
  assert.equal(
    text.split("\n")[4].slice(found[1].column - 1),
    " section=intro}",
  );
});

test("front matter shifts nothing and a fenced directive-looking line gets none", () => {
  const text = `---\ntitle: x\n---\n\n\`\`\`\n::diagram{ref="ws/${A}"}\n\`\`\`\n\n::diagram{ref="ws/${B}"}\n`;
  const found = run(
    text,
    refs([embed(A, "published", "Orders"), embed(B, "published", "Billing")]),
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 9);
  assert.equal(found[0].text, "Billing");
});

test("restricted shows the word, never a title, also after a picker insert", () => {
  const text = `::diagram{ref="ws/${A}"}\n`;
  const references = refs([embed(A, "restricted", "Secret")]);
  assert.deepEqual(
    run(text, references).map((d) => d.text),
    ["restricted"],
  );
  assert.deepEqual(
    run(text, references, new Map([[`ws/${A}`, "Secret"]])).map((d) => d.text),
    ["restricted"],
  );
});

test("other statuses show nothing, even with a picker title", () => {
  const text = `::diagram{ref="ws/${A}"}\n`;
  for (const status of ["cycle", "too-deep", "over-budget"])
    assert.deepEqual(
      run(text, refs([embed(A, status)]), new Map([[`ws/${A}`, "Picked"]])),
      [],
    );
});

test("an unanswered reference shows the picker's title, otherwise nothing", () => {
  const text = `::diagram{ref="ws/${A}"}\n::diagram{ref="ws/${B}"}\n`;
  const inserted = new Map([[`ws/${A}`, "Orders"]]);
  assert.deepEqual(
    run(text, refs([]), inserted).map((d) => [d.line, d.text]),
    [[1, "Orders"]],
  );
  assert.deepEqual(
    run(text, null, inserted).map((d) => [d.line, d.text]),
    [[1, "Orders"]],
  );
  assert.deepEqual(run(text, null), []);
});

test("decorations follow edits: lines inserted above move them, a deleted directive loses its own", () => {
  const references = refs([
    embed(A, "published", "Orders"),
    embed(B, "published", "Billing"),
  ]);
  const text = `::diagram{ref="ws/${A}"}\n\n::diagram{ref="ws/${B}"}\n`;
  assert.deepEqual(
    run(text, references).map((d) => d.line),
    [1, 3],
  );
  assert.deepEqual(
    run(`New\n\nlines\n${text}`, references).map((d) => d.line),
    [4, 6],
  );
  assert.deepEqual(
    run(`::diagram{ref="ws/${B}"}\n`, references).map((d) => d.text),
    ["Billing"],
  );
});

test("a save replaces the picker's title for what the answer covers", () => {
  const record = createInsertionRecord();
  record.sync(refs([], "rev-1"));
  record.note(`ws/${C}`, "Picked");
  const text = `::diagram{ref="ws/${C}"}\n`;
  assert.deepEqual(
    run(text, refs([]), record.titles()).map((d) => d.text),
    ["Picked"],
  );
  record.sync(refs([], "rev-1"));
  assert.equal(record.titles().size, 1);
  const saved = refs([embed(C, "published", "Resolved")], "rev-2");
  record.sync(saved);
  assert.equal(record.titles().size, 0);
  assert.deepEqual(
    run(text, saved, record.titles()).map((d) => d.text),
    ["Resolved"],
  );
});

test("a title picked after a save began survives that save's answer", () => {
  const record = createInsertionRecord();
  record.note(`ws/${A}`, "Before");
  record.note(`ws/${B}`, "After");
  record.sync(refs([embed(A, "published", "Before")], "rev-2"));
  assert.deepEqual([...record.titles()], [[`ws/${B}`, "After"]]);
});

test("an insert while references load survives their first arrival", () => {
  const record = createInsertionRecord();
  record.sync(null);
  record.note(`ws/${C}`, "Picked");
  record.sync(refs([embed(A, "published", "Orders")], "rev-1"));
  assert.equal(record.titles().size, 1);
});

test("a container embed shows a resolved title, restricted, or the picker's title", () => {
  const text = `:::diagram{ref="ws/${A}"}\nbody\n:::\n\n:::include{ref="ws/${B}"}\n:::\n\n:::diagram{ref="ws/${C}"}\n:::\n`;
  const found = run(
    text,
    refs([embed(A, "published", "Orders"), embed(B, "restricted", "Hidden")]),
    new Map([[`ws/${C}`, "Picked"]]),
  );
  assert.deepEqual(
    found.map((d) => [d.line, d.text]),
    [
      [1, "Orders"],
      [5, "restricted"],
      [8, "Picked"],
    ],
  );
});

test("titles are one line of plain text and bounded", () => {
  const text = `::diagram{ref="ws/${A}"}\n`;
  const nasty = "Or\u0000ders\n‮billing\t ​x";
  const [one] = run(text, refs([embed(A, "published", nasty)]));
  assert.equal(one.text, "Or ders billing x");
  assert.doesNotMatch(one.text, /[\p{Cc}\p{Cf}]/u);
  const [long] = run(text, refs([embed(A, "published", "x".repeat(500))]));
  assert.equal([...long.text].length, 80);
  assert.ok(long.text.endsWith("…"));
  assert.equal(plainTitle("  \n​ "), null);
  assert.deepEqual(run(text, refs([embed(A, "published", " \n ")])), []);
});

test("nested resolved embeds are not matched; titles come from top-level embeds", () => {
  const text = `::diagram{ref="ws/${B}"}\n`;
  const references = refs([
    embed(A, "published", "Doc", {
      embeds: [embed(B, "published", "Nested")],
    }),
  ]);
  assert.deepEqual(run(text, references), []);
});

const { attachTitleDecorations } = (
  await runnerImport(
    `${root}src/managed/authoring/title-decorations-editor.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

function stubEditor(value) {
  const calls = { set: [], cleared: 0, content: [], disposed: 0 };
  let text = value;
  return {
    calls,
    edit(next) {
      text = next;
      for (const f of calls.content) f();
    },
    getModel: () => ({ getValue: () => text }),
    createDecorationsCollection: () => ({
      set: (d) => calls.set.push(d),
      clear: () => calls.cleared++,
    }),
    onDidChangeModelContent(f) {
      calls.content.push(f);
      return { dispose: () => calls.disposed++ };
    },
    onDidChangeModel: () => ({ dispose: () => calls.disposed++ }),
  };
}

test("the stub editor gets after-text decorations, redrawn after edits, cleared on dispose", async () => {
  const editor = stubEditor(`::diagram{ref="ws/${A}"}\n`);
  const references = refs([embed(A, "published", "Orders")]);
  const drawing = attachTitleDecorations(editor, {
    references: () => references,
    titles: () => none,
    delay: 5,
  });
  assert.equal(editor.calls.set.length, 1);
  const [first] = editor.calls.set[0];
  assert.equal(first.options.after.content, "Orders");
  assert.equal(first.options.after.inlineClassNameAffectsLetterSpacing, true);
  assert.equal(first.options.showIfCollapsed, true);
  editor.edit(`New\n::diagram{ref="ws/${A}"}\n`);
  editor.edit(`New\n\n::diagram{ref="ws/${A}"}\n`);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(editor.calls.set.length, 2, "debounced into one redraw");
  assert.equal(editor.calls.set[1][0].range.startLineNumber, 3);
  drawing.dispose();
  assert.equal(editor.calls.cleared, 1);
  assert.equal(editor.calls.disposed, 2);
  editor.edit("x");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(editor.calls.set.length, 2, "nothing drawn after dispose");
});

test("the component never attaches in a read-only editor and notes only accepted picks", () => {
  const source = readFileSync(
    `${root}src/managed/authoring/authoring-aids.tsx`,
    "utf8",
  );
  // Source-level checks: the component needs React and Monaco to run, which this suite lacks.
  assert.match(
    source,
    /if \(!aidsEnabled\(readOnly\)\) return;\s*record\.sync\(effective\);\s*const drawing = attachTitleDecorations/,
  );
  const note = source.indexOf("record.note(");
  const accepted = source.indexOf("if (accepted) {");
  assert.ok(
    accepted > 0 && note > accepted,
    "note sits inside the accepted branch",
  );
  assert.equal(source.split("record.note(").length, 2);
});
