/**
 * DG-388 milestone 4, the app side of "Import a file": the Create dialog's "Start from: A file"
 * option (only under Blank document, unavailable with one sentence without a convert service),
 * the client's two calls and strict answer guard, the report's words, and the file drop's type
 * check. Pure over scripted data: no server, static markup only. The hosted flow end to end is
 * the walk step `file-import` and the DB suite `managed-file-import`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  managedValidator,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", replace() {} },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/file-import-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const FOLDER = "11111111-1111-4111-8111-111111111111";
const DOC = "22222222-2222-4222-8222-222222222222";
const REV = "33333333-3333-4333-8333-333333333333";

function answer(report = {}) {
  return {
    documentId: DOC,
    revisionId: REV,
    title: "Quarterly review",
    report: {
      engine: { name: "docling", version: "2.15.0" },
      sourceSha256: "a".repeat(64),
      pages: 12,
      tables: 3,
      figures: 1,
      uncertainPages: [3, 7],
      headings: 9,
      furniture: { removed: 11, lines: ["Page 1 of 12", "Acme confidential"] },
      headingLevelsRebuilt: 0,
      ...report,
    },
  };
}

test("the file option is the Blank document's last start, and only when the target imports files", () => {
  const ids = (choice, files) =>
    ui.documentStartOptions(choice, [], [], files).map((o) => o.id);
  assert.deepEqual(ids(ui.BLANK_CHOICE, null), [ui.OUTLINE_OPTION]);
  assert.deepEqual(ids(ui.BLANK_CHOICE, "available"), [
    ui.OUTLINE_OPTION,
    ui.FILE_OPTION,
  ]);
  // A kind with its own outline is never a file: the import writes its own text.
  for (const choice of ui.DOCUMENT_KIND_CHOICES.filter((c) => c.kind !== null))
    assert.ok(!ids(choice, "available").includes(ui.FILE_OPTION), choice.id);

  const option = (files) =>
    ui
      .documentStartOptions(ui.BLANK_CHOICE, [], [], files)
      .find((o) => o.id === ui.FILE_OPTION);
  assert.deepEqual(
    [option("available").label, option("available").hint],
    [ui.FILE_IMPORT_LABELS.startFrom, ui.FILE_IMPORT_LABELS.hint],
  );
  assert.ok(!option("available").disabled);
  // Without a convert service the option still takes YAML (owner, 2026-11-24, via the supervisor).
  assert.ok(!option("unavailable").disabled);
  assert.equal(option("unavailable").hint, ui.FILE_IMPORT_LABELS.yamlOnly);
  assert.equal(
    option("unavailable").hint,
    "YAML only: converting PDF and Office files is not set up on this Atlas.",
  );
  assert.equal(option("checking").disabled, true);
  assert.equal(option("checking").hint, ui.FILE_IMPORT_LABELS.checking);
});

test("without a convert service the file option renders choosable, YAML only, with its one sentence as the description", () => {
  const html = renderToStaticMarkup(
    h(ui.DocumentStartFrom, {
      id: "s",
      options: ui.documentStartOptions(ui.BLANK_CHOICE, [], [], "unavailable"),
      value: ui.FILE_OPTION,
      loading: false,
      onChange() {},
    }),
  );
  const radio = html.match(/<button[^>]*data-start-from="file"[^>]*>/)?.[0];
  assert.ok(radio, html);
  assert.doesNotMatch(radio, /disabled=""/);
  assert.match(radio, /aria-describedby="s-option-file-hint"/);
  assert.match(radio, /aria-checked="true"/);
  assert.match(
    html,
    /id="s-option-file-hint"[^>]*>YAML only: converting PDF and Office files is not set up on this Atlas\.</,
  );
  const outline = html.match(/<button[^>]*data-start-from="outline"[^>]*>/)[0];
  assert.match(outline, /aria-checked="false"/);
});

test("while the server is asked the file option is disabled and never the selection", () => {
  const html = renderToStaticMarkup(
    h(ui.DocumentStartFrom, {
      id: "s",
      options: ui.documentStartOptions(ui.BLANK_CHOICE, [], [], "checking"),
      value: ui.FILE_OPTION,
      loading: false,
      onChange() {},
    }),
  );
  const radio = html.match(/<button[^>]*data-start-from="file"[^>]*>/)?.[0];
  assert.ok(radio, html);
  assert.match(radio, /disabled=""/);
  assert.match(radio, /aria-checked="false"/);
  const outline = html.match(/<button[^>]*data-start-from="outline"[^>]*>/)[0];
  assert.match(outline, /aria-checked="true"/);
});

test("the file type check: PDF, Word, PowerPoint and Excel by extension, any case, a name before the dot", () => {
  for (const name of [
    "a.pdf",
    "Plan.DOCX",
    "deck.pptx",
    "sheet.Xlsx",
    "x.y.pdf",
  ])
    assert.ok(ui.importableFileName(name), name);
  for (const name of [
    ".pdf",
    "a.doc",
    "a.ppt",
    "a.xls",
    "pdf",
    "a.pdf.txt",
    "a.md",
    "",
  ])
    assert.ok(!ui.importableFileName(name), name);
  assert.equal(ui.FILE_IMPORT_ACCEPT, ".pdf,.docx,.pptx,.xlsx");
});

test("Import file… routes by extension: YAML to the YAML import, PDF and Office to the convert service, the rest refused", () => {
  for (const name of ["a.yaml", "B.YML", "x.y.yaml", "Plan.Yaml"])
    assert.equal(ui.importRoute(name), "yaml", name);
  for (const name of ["a.pdf", "Plan.DOCX", "deck.pptx", "sheet.xlsx"])
    assert.equal(ui.importRoute(name), "convert", name);
  for (const name of [
    ".yaml",
    ".pdf",
    "a.md",
    "a.zip",
    "a.yaml.txt",
    "a.doc",
    "",
  ])
    assert.equal(ui.importRoute(name), "unsupported", name);
  // One picker holds both sets of types.
  assert.deepEqual(ui.IMPORT_FILE_ACCEPT.split(","), [
    ".yaml",
    ".yml",
    "application/yaml",
    "text/yaml",
    ".pdf",
    ".docx",
    ".pptx",
    ".xlsx",
  ]);
  assert.equal(
    ui.FILE_IMPORT_LABELS.unsupported,
    "Atlas imports YAML, PDF, Word, PowerPoint and Excel files.",
  );
  assert.equal(
    ui.FILE_IMPORT_LABELS.refused(["a.md"]),
    "“a.md” was not imported",
  );
  assert.equal(
    ui.FILE_IMPORT_LABELS.refused(["a.md", "b.zip"]),
    "2 files were not imported",
  );
});

test("a mixed pick: each file goes to its own route, refusals first, YAML before the conversions", async () => {
  const file = (name) => ({ name });
  const files = [
    "one.yaml",
    "deck.pptx",
    "notes.md",
    "two.yml",
    "a.pdf",
    "b.zip",
  ].map(file);
  const calls = [];
  await ui.importFilesByType(files, {
    yaml: async (group) => void calls.push(["yaml", group.map((f) => f.name)]),
    convert: async (group) =>
      void calls.push(["convert", group.map((f) => f.name)]),
    refuse: (group) => void calls.push(["refuse", group.map((f) => f.name)]),
  });
  assert.deepEqual(calls, [
    ["refuse", ["notes.md", "b.zip"]],
    ["yaml", ["one.yaml", "two.yml"]],
    ["convert", ["deck.pptx", "a.pdf"]],
  ]);
  // A route with no files is not called; an empty pick calls nothing.
  calls.length = 0;
  await ui.importFilesByType([file("only.yaml")], {
    yaml: async () => void calls.push("yaml"),
    convert: async () => void calls.push("convert"),
    refuse: () => void calls.push("refuse"),
  });
  assert.deepEqual(calls, ["yaml"]);
  calls.length = 0;
  await ui.importFilesByType([], {
    yaml: async () => void calls.push("yaml"),
    convert: async () => void calls.push("convert"),
    refuse: () => void calls.push("refuse"),
  });
  assert.deepEqual(calls, []);
});

test("Create's Start from: A file takes YAML too: one file goes by its type, another type is refused and nothing is made", async () => {
  // Owner, 2026-11-24: "based on what i pick atlas will handle it the right way".
  const made = [];
  const routes = {
    yaml: async (file) => (made.push(["yaml", file.name]), `doc:${file.name}`),
    convert: async (file) => (
      made.push(["convert", file.name]),
      `draft:${file.name}`
    ),
  };
  const file = (name) => new File(["x"], name);
  assert.equal(
    await ui.importOneFileByType(file("Plan.YAML"), routes),
    "doc:Plan.YAML",
  );
  assert.equal(
    await ui.importOneFileByType(file("a.yml"), routes),
    "doc:a.yml",
  );
  assert.equal(
    await ui.importOneFileByType(file("Q3 review.pdf"), routes),
    "draft:Q3 review.pdf",
  );
  await assert.rejects(ui.importOneFileByType(file("notes.md"), routes), {
    message: "Atlas imports YAML, PDF, Word, PowerPoint and Excel files.",
  });
  assert.deepEqual(made, [
    ["yaml", "Plan.YAML"],
    ["yaml", "a.yml"],
    ["convert", "Q3 review.pdf"],
  ]);
  // Without a convert service (no convert route): YAML still made, a PDF refused, nothing sent.
  made.length = 0;
  const yamlOnly = { yaml: routes.yaml, convert: null };
  assert.equal(
    await ui.importOneFileByType(file("b.yaml"), yamlOnly),
    "doc:b.yaml",
  );
  await assert.rejects(ui.importOneFileByType(file("Q4.pdf"), yamlOnly), {
    message: "Converting PDF and Office files is not set up on this Atlas.",
  });
  assert.deepEqual(made, [["yaml", "b.yaml"]]);
  // The option's words name YAML, and the field's picker is "Import file…"'s one list.
  assert.match(ui.FILE_IMPORT_LABELS.hint, /^YAML, or PDF/);
  assert.equal(
    ui.IMPORT_FILE_ACCEPT,
    ".yaml,.yml,application/yaml,text/yaml,.pdf,.docx,.pptx,.xlsx",
  );
});

test("the strict answer guard takes the contract's FileImport and refuses anything else", () => {
  const validate = managedValidator("FileImport");
  assert.ok(validate(answer()), JSON.stringify(validate.errors));
  assert.deepEqual(ui.parseFileImport(answer()), answer());
  assert.deepEqual(ui.parseFileImportService({ available: false }), {
    available: false,
  });
  const bad = [
    { ...answer(), extra: 1 },
    { ...answer(), documentId: "x" },
    { ...answer(), title: "" },
    answer({ sourceSha256: "A".repeat(64) }),
    answer({ pages: -1 }),
    answer({ uncertainPages: [0] }),
    answer({ furniture: { removed: 1, lines: ["x".repeat(121)] } }),
    answer({ engine: { name: "docling" } }),
    answer({ extra: true }),
    answer({ headingLevelsRebuilt: -1 }),
    answer({ headingLevelsRebuilt: undefined }),
  ];
  for (const value of bad) {
    assert.throws(() => ui.parseFileImport(value), {
      name: "ManagedResponseError",
    });
    assert.ok(!validate(value), JSON.stringify(value));
  }
  for (const value of [{}, { available: "yes" }, { available: true, x: 1 }])
    assert.throws(() => ui.parseFileImportService(value), {
      name: "ManagedResponseError",
    });
});

test("the report in plain sentences: counts, the pages to check, the lines left out", () => {
  assert.equal(
    ui.fileImportReportText(answer().report),
    "12 pages, 3 tables, 1 picture and 9 headings. Check pages 3 and 7: the converter was unsure there. 11 lines of page numbers, headers or footers left out.",
  );
  assert.equal(
    ui.fileImportReportText(
      answer({
        pages: 1,
        tables: 0,
        figures: 0,
        headings: 1,
        uncertainPages: [],
        furniture: { removed: 0, lines: [] },
      }).report,
    ),
    "1 page, 0 tables, 0 pictures and 1 heading.",
  );
  assert.match(
    ui.fileImportReportText(answer({ uncertainPages: [4] }).report),
    /Check page 4: /,
  );
  assert.match(
    ui.fileImportReportText(
      answer({ uncertainPages: Array.from({ length: 13 }, (_, i) => i + 1) })
        .report,
    ),
    /Check pages 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 3 more: /,
  );
  assert.match(
    ui.fileImportReportText(answer({ headingLevelsRebuilt: 4 }).report),
    / 4 headings took their level from their section number\.$/,
  );
  assert.match(
    ui.fileImportReportText(answer({ headingLevelsRebuilt: 1 }).report),
    / 1 heading took its level from its section number\.$/,
  );
});

test("the client asks whether files import, and sends one file part to the folder's import route", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/v1/file-import-service": () => respond(200, { available: true }),
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/folders/${FOLDER}/file-imports`]: () =>
      respond(201, answer()),
  });
  const client = ui.createManagedClient(fetcher);
  assert.deepEqual(await client.fileImportService(), { available: true });
  const file = new File(
    [new Uint8Array([0x25, 0x50, 0x44, 0x46])],
    "Q3 review.pdf",
    {
      type: "application/pdf",
    },
  );
  assert.deepEqual(await client.importFile(FOLDER, file), answer());
  const post = calls.find((c) => c.key.startsWith("POST"));
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("If-Match"), null);
  assert.equal(
    post.headers.get("Content-Type"),
    null,
    "the browser sets the boundary",
  );
  assert.ok(post.body instanceof FormData);
  assert.deepEqual([...post.body.keys()], ["file"]);
  assert.equal(post.body.get("file").name, "Q3 review.pdf");

  const none = scriptedFetch({});
  await assert.rejects(
    ui.createManagedClient(none.fetcher).importFile("../x", file),
    { code: "invalid-request" },
  );
  assert.equal(none.calls.length, 0);
  const bad = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/folders/${FOLDER}/file-imports`]: () =>
      respond(201, { ...answer(), extra: true }),
  });
  await assert.rejects(
    ui.createManagedClient(bad.fetcher).importFile(FOLDER, file),
    { code: "invalid-response" },
  );
});

test("a drag holding files is a file drop; a tree row's own drag never is", () => {
  assert.ok(ui.droppingFiles({ types: ["Files"] }));
  assert.ok(ui.droppingFiles({ types: ["text/uri-list", "Files"] }));
  assert.ok(!ui.droppingFiles({ types: ["text/plain"] }));
  assert.ok(
    !ui.droppingFiles({
      types: ["Files", "application/x-atlas-managed-resource"],
    }),
  );
});
