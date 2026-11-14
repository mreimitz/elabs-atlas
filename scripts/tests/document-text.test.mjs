import assert from "node:assert/strict";
import { test } from "node:test";
import { runnerImport } from "vite";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: doc } = await runnerImport(
  `${root}src/documentation/document-text.ts`,
  { configFile: false, logLevel: "silent" },
);
test("documentation splices preserve every unrelated YAML byte, comments and multiline Markdown", () => {
  const source =
    '# Keep this header\nversion: "1"\ntitle:   "A special title" # Keep its spacing\nnodes: [ { id: a, title: A } ]\nflows: []\n';
  const content =
    "## Overview\n\n  A formatted note\n\n| Name | Value |\n| --- | --- |\n| A | B |\n";
  const changed = doc.patchDocumentation(source, content);
  assert.equal(doc.documentationFromText(changed), content);
  assert.ok(changed.includes("documentation: |"));
  const cleared = doc.patchDocumentation(changed, "");
  assert.equal(cleared, source);
  const updated = doc.patchDocumentation(
    changed,
    "New content without a trailing newline",
  );
  assert.equal(
    doc.documentationFromText(updated),
    "New content without a trailing newline",
  );
  assert.equal(doc.patchDocumentation(updated, ""), source);
});
test("documentation supports flow mappings and rejects invalid YAML or excessive UTF8 bytes", () => {
  const source = '{ version: "1", title: Test, nodes: [], flows: [] }\n';
  assert.equal(
    doc.documentationFromText(
      doc.patchDocumentation(source, "Line one\nLine two"),
    ),
    "Line one\nLine two",
  );
  assert.throws(
    () => doc.patchDocumentation("title: [oops", "content"),
    /YAML errors/,
  );
  assert.throws(
    () => doc.patchDocumentation("title: Test\n", "😀".repeat(25001)),
    /100 KB/,
  );
});
test("successive prose edits preserve trailing spaces and newlines without accumulating old content", () => {
  for (const eol of ["\n", "\r\n"]) {
    for (const marker of ["|-", "|+", ">-"]) {
      const before =
        "# Keep header" +
        eol +
        "documentation: " +
        marker +
        " # Keep documentation note" +
        eol +
        "  Old prose " +
        eol +
        eol;
      const after =
        "# Keep next field" +
        eol +
        'title:   "Test" # Keep spacing' +
        eol +
        "nodes: []" +
        eol;
      let text = before + after;
      for (const prose of [
        "A retained draft. ",
        "A retained draft. R",
        "A retained draft. Re ",
        "Line one  \n\nLine two\n\n",
        "Last words.",
      ]) {
        text = doc.patchDocumentation(text, prose);
        assert.equal(doc.documentationFromText(text), prose);
        assert.ok(text.startsWith("# Keep header" + eol));
        assert.ok(text.endsWith(after));
        assert.ok(text.includes("# Keep documentation note"));
      }
    }
  }
});
test("opening existing documentation is byte-preserving and edits round-trip all scalar forms at EOF", () => {
  for (const source of [
    'title: Test\ndocumentation: "Old prose" # Preserve note',
    "title: Test\ndocumentation: |-\n  Old prose ",
    "title: Test\ndocumentation: >-\n  Old prose",
    'title: Test\ndocumentation: ""',
    "title: Test\ndocumentation:",
  ]) {
    assert.equal(
      doc.patchDocumentation(source, doc.documentationFromText(source)),
      source,
    );
    for (const prose of [
      "New prose ",
      "New prose\n",
      "New prose\n\n",
      "\nLeading paragraph\n\nFinal words.",
    ]) {
      assert.equal(
        doc.documentationFromText(doc.patchDocumentation(source, prose)),
        prose,
      );
    }
  }
});
