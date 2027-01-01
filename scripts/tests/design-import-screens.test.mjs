// DG-609 (D4): the import start's file rules, its request and report sentence, and the "Check
// this" marks as the package text holds them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const imp = await load("src/design/design-import-model.ts");
const checks = await load("src/managed/profile/package-checks-model.ts");
const guards = await load("src/managed/guards.ts");

test("the format comes from the extension", () => {
  assert.equal(imp.importFormatOf("DESIGN.md"), "design-md");
  assert.equal(imp.importFormatOf("design.tokens.json"), "tokens-json");
  assert.equal(imp.importFormatOf("brand.PPTX"), "pptx");
  assert.equal(imp.importFormatOf("master.potx"), "pptx");
  assert.equal(imp.importFormatOf("guide.pdf"), "pdf");
  assert.equal(imp.importFormatOf("notes.txt"), null);
  assert.equal(imp.importFormatOf("pdf"), null);
});

test("a file is refused before sending when it is unknown, empty or over 5 MiB", () => {
  assert.equal(imp.importFileProblem({ name: "a.md", size: 10 }), null);
  assert.equal(
    imp.importFileProblem({ name: "a.pdf", size: imp.IMPORT_MAX_BYTES }),
    null,
  );
  assert.equal(
    imp.importFileProblem({ name: "a.pdf", size: imp.IMPORT_MAX_BYTES + 1 }),
    imp.IMPORT_FILE_WORDS.tooLarge,
  );
  assert.equal(
    imp.importFileProblem({ name: "a.doc", size: 1 }),
    imp.IMPORT_FILE_WORDS.unknown,
  );
  assert.equal(
    imp.importFileProblem({ name: "a.md", size: 0 }),
    imp.IMPORT_FILE_WORDS.empty,
  );
});

test("a DESIGN.md goes as text, the others as base64, with the folder only when chosen", () => {
  const design = { name: "acme", label: "Acme" };
  const md = imp.importRequest({
    format: "design-md",
    bytes: new TextEncoder().encode("# Acme"),
    design,
    folderId: "",
  });
  assert.deepEqual(md, {
    name: "acme",
    label: "Acme",
    format: "design-md",
    text: "# Acme",
  });
  const pdf = imp.importRequest({
    format: "pdf",
    bytes: new Uint8Array([1, 2, 3, 250]),
    design,
    folderId: "f1",
  });
  const tokens = imp.importRequest({
    format: "tokens-json",
    bytes: new TextEncoder().encode('{"a":1}'),
    design,
    folderId: "",
  });
  assert.deepEqual(tokens, {
    name: "acme",
    label: "Acme",
    format: "tokens-json",
    text: '{"a":1}',
  });
  assert.match(imp.IMPORT_ACCEPT, /\.json/);
  assert.equal(pdf.file, "AQID+g==");
  assert.equal(pdf.folderId, "f1");
  assert.equal("text" in pdf, false);
});

test("base64 of a large file does not overflow the stack", () => {
  const big = new Uint8Array(imp.IMPORT_MAX_BYTES).fill(65);
  assert.equal(imp.toBase64(big).length, Math.ceil(big.length / 3) * 4);
});

const report = (over = {}) => ({
  brought: {
    colours: 8,
    type: 2,
    scale: 0,
    logos: 1,
    artwork: 0,
    rules: 3,
    description: true,
  },
  notImported: [],
  notImportedOmitted: 0,
  problems: [],
  checks: 0,
  ...over,
});

test("the report names the values brought in, those to check and what was left out", () => {
  const none = imp.importReportWords(report());
  assert.equal(none.title, "Design system created. 15 values brought in.");
  assert.equal(none.description, "Nothing needs checking.");
  const some = imp.importReportWords(
    report({
      checks: 1,
      notImported: [
        { part: "logos", key: "mark", reason: "x" },
        { part: "type", key: "display", reason: "x" },
        { part: "type", key: "mono", reason: "x" },
        { part: "type", key: "serif", reason: "x" },
      ],
      notImportedOmitted: 2,
    }),
  );
  assert.equal(
    some.description,
    "1 value needs checking. Not brought in: mark, display, mono and 3 more.",
  );
});

test("DG-652: the slide layouts brought in are counted; an answer without them counts none", () => {
  const { brought } = report();
  assert.equal(imp.broughtCount({ ...brought, layouts: 2 }), 17);
  assert.equal(imp.broughtCount(brought), 15);
  assert.equal(
    imp.importReportWords(report({ brought: { ...brought, layouts: 2 } }))
      .title,
    "Design system created. 17 values brought in.",
  );
});

const TEXT = `package: acme
version: 1.0.0
theme: acme
checks:
  - part: colours
    key: brand.surface
    from: slide 2
  - part: scale
    key: h1
    from: slide 3
  - part: colours
    key: brand.surface
    from: again
  - part: nonsense
    key: x
    from: y
`;

test("the marks are read from the package text, once each", () => {
  const marks = checks.readPackageChecks(TEXT);
  assert.deepEqual(
    marks.map((m) => `${m.part}:${m.key}`),
    ["colours:brand.surface", "scale:h1", "nonsense:x"],
  );
  assert.deepEqual(checks.readPackageChecks("package: acme\n"), []);
  assert.deepEqual(checks.readPackageChecks(": : :\n\t"), []);
  assert.deepEqual(checks.readPackageChecks("checks: nope\n"), []);
});

test("marks are grouped under the page that shows the value", () => {
  const groups = checks.groupChecks(checks.readPackageChecks(TEXT));
  assert.deepEqual(
    groups.map((g) => [g.id, g.marks.length]),
    [
      ["colours", 1],
      ["type", 1],
      ["overview", 1],
    ],
  );
  assert.equal(
    checks.checkTitle({ part: "colours", key: "brand.surface", from: "" }),
    "Brand surface",
  );
  assert.match(checks.CHECK_WORDS.submitReason(2), /2 values/);
});

test("the import answer and the confirm answer are read exactly", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  assert.throws(() => guards.parseDesignChecksConfirmation({}));
  const confirmed = guards.parseDesignChecksConfirmation({
    documentId: id,
    revisionId: id,
    confirmed: [{ part: "colours", key: "a", from: "b" }],
    open: [],
  });
  assert.equal(confirmed.confirmed.length, 1);
  assert.throws(() =>
    guards.parseDesignSystemImport({ system: {}, report: report() }),
  );
});

test("the import answer may count the slide layouts, and is read without the count too", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  const system = {
    id,
    documentId: id,
    authorId: id,
    lineage: null,
    kind: "design-package",
    basePublicationId: null,
    sourceVersion: null,
    currentVersion: null,
    packageDraftId: null,
  };
  const read = (over) =>
    guards.parseDesignSystemImport({
      system,
      report: report({ brought: { ...report().brought, ...over } }),
    }).report.brought;
  assert.deepEqual(read({}), report().brought);
  assert.equal(read({ layouts: 0 }).layouts, 0);
  assert.equal(read({ layouts: 2 }).layouts, 2);
  for (const layouts of [-1, 1.5, "2", null, 1_000_001])
    assert.throws(() => read({ layouts }), String(layouts));
  assert.throws(() => read({ pictures: 1 }));
});
