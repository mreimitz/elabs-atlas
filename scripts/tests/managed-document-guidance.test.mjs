/**
 * DG-140 step 4 (editor side): the document page of a Markdown document shows a section's
 * guidance only while the section is empty, on the editor's preview, the reading page, the
 * proposal review and the revision preview alike; lists the unfilled placeholders as fields in
 * the source pane, stored like typing; and places the client's front-matter messages on their
 * lines without repeating the server's copy. Static rendering only: no browser, no server.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore` (as the chrome test).
const SHIM = "/@managed-document-guidance-react-shim";
const plugins = [
  {
    name: "managed-document-guidance-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/managed-document-guidance-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
ui.setManagedRoutes(true);
// DG-158: these tests read the source pane; Edit opens the visual editor by default.
ui.editorModeActions.setEditor("source");

const themed = (element) =>
  renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
      element,
    ),
  );

/** A solution design: the summary is empty (guidance shows), the current state has text. */
const OUTLINE = [
  "---",
  "kind: solution-design",
  "title: Payments",
  'customer: "{{customer}}"',
  "audience: customer",
  "---",
  "# Executive summary",
  "",
  ":::guidance",
  "State the **goal** in three sentences.",
  ":::",
  "",
  "# Current state",
  "",
  "We run SAP today for {{customer}}.",
  "",
  ":::guidance",
  "Describe the systems and pain points.",
  ":::",
  "",
].join("\n");

const NOTE = /<aside role="note"[^>]*>[\s\S]*?<\/aside>/g;
const notes = (markup) => markup.match(NOTE) ?? [];

// ── Guidance ───────────────────────────────────────────────────────────────────────────────

test("the preview draws an empty section's guidance as a note and hides a filled section's", () => {
  const markup = renderToStaticMarkup(
    h(ui.MarkdownPreview, {
      text: OUTLINE,
      extensions: ui.DOCUMENT_BODY_EXTENSIONS,
    }),
  );
  const [note, ...rest] = notes(markup);
  assert.equal(rest.length, 0, "one note: the empty section's");
  assert.match(note, /aria-label="Guidance"/);
  assert.match(note, /data-slot="document-guidance"/);
  assert.match(note, /State the <strong>goal<\/strong> in three sentences\./);
  assert.ok(!markup.includes("Describe the systems"), "filled section");
  assert.match(markup, /We run SAP today/);
  // The shared list is the formula values (DG-596, first so it reads the whole tree), then the
  // guidance extension, then the heading-id extension (DG-137), then the highlight (DG-194).
  assert.equal(ui.DOCUMENT_BODY_EXTENSIONS.length, 4);
  assert.equal(ui.DOCUMENT_BODY_EXTENSIONS[1], ui.guidanceExtension);
});

test("once the empty section gets a paragraph its guidance is gone; emptying it shows it again", () => {
  const filled = OUTLINE.replace(
    "# Current state",
    "We move payments to the cloud.\n\n# Current state",
  );
  const markup = renderToStaticMarkup(
    h(ui.MarkdownPreview, {
      text: filled,
      extensions: ui.DOCUMENT_BODY_EXTENSIONS,
    }),
  );
  assert.equal(notes(markup).length, 0);
  assert.ok(!markup.includes("State the"));
  assert.ok(!markup.includes("Guidance"));
  assert.match(markup, /We move payments to the cloud\./);
  // The source keeps the block: the original text shows it again.
  assert.ok(filled.includes(":::guidance\nState the **goal**"));
});

function readingPage(text) {
  const document = documentBody({ id: uuid(901), kind: "doc", title: "Plan" });
  const path = ui.managedPath(document.id);
  ui.markdownTextActions.load(text, path);
  window.location.hash = ui.toHash({ kind: "doc", path });
  return { path, document };
}

test("the reading page, the proposal review and the revision preview show guidance as the editor's preview does", () => {
  const preview = notes(
    renderToStaticMarkup(
      h(ui.MarkdownPreview, {
        text: OUTLINE,
        extensions: ui.DOCUMENT_BODY_EXTENSIONS,
      }),
    ),
  );
  assert.equal(preview.length, 1);
  // The document page in view mode (the reading page): its preview is the live text.
  const { path, document } = readingPage(OUTLINE);
  ui.modeActions.setMode("view", { confirmed: true });
  const page = themed(
    h(ui.MarkdownDocumentWorkspace, {
      path,
      editable: false,
      diagnostics: [],
      savedText: OUTLINE,
    }),
  );
  assert.match(page, /data-mode="view"/);
  assert.deepEqual(notes(page), preview);
  assert.ok(!page.includes("Describe the systems"));
  // The proposal review's document tab.
  const review = themed(
    h(ui.RevisionBody, {
      title: "Plan",
      revision: { yaml: OUTLINE, diagnostics: [] },
      kind: "doc",
    }),
  );
  assert.deepEqual(notes(review), preview);
  assert.ok(!review.includes("Describe the systems"));
  // The history's revision preview.
  const before = themed(
    h(ui.RevisionPreview, {
      documentId: document.id,
      revision: revision({ documentId: document.id, yaml: OUTLINE }),
      name: "Before",
      kind: "doc",
    }),
  );
  assert.match(before, /data-preview="markdown"/);
  assert.deepEqual(notes(before), preview);
  assert.ok(!before.includes("Describe the systems"));
});

test("without the extension the renderer is unchanged: no note, the guidance text as plain prose", () => {
  const markup = renderToStaticMarkup(
    h(ui.DocumentationMarkdown, { text: OUTLINE }),
  );
  assert.equal(notes(markup).length, 0);
  assert.ok(!markup.includes('data-slot="document-guidance"'));
  assert.match(markup, /State the <strong>goal<\/strong>/);
  assert.match(markup, /Describe the systems/);
  // The documentation reader and editor and the title block pass no extensions.
  for (const file of [
    "src/documentation/documentation-reader.tsx",
    "src/documentation/documentation-editor.tsx",
    "src/chrome/title-block.tsx",
  ]) {
    const source = readFileSync(`${root}${file}`, "utf8");
    const calls = source.match(/<DocumentationMarkdown\b[^>]*\/>/g) ?? [];
    assert.ok(calls.length > 0, file);
    for (const call of calls) assert.doesNotMatch(call, /extensions/, file);
  }
});

// ── Fields ─────────────────────────────────────────────────────────────────────────────────

function editPage(
  text,
  { editable = true, diagnostics = [], savedText = text } = {},
) {
  const { path } = readingPage(text);
  ui.modeActions.setMode("edit", { confirmed: true });
  return themed(
    h(ui.MarkdownDocumentWorkspace, {
      path,
      editable,
      diagnostics,
      savedText,
    }),
  );
}

test("the source pane keeps no fields under the editor: they open in the Properties window", () => {
  const pane = editPage(OUTLINE);
  assert.match(pane, /data-mode="edit"/);
  // Owner request 2026-10-19: the fields left the space under the editor for the File menu's
  // Properties window, which draws nothing until it is opened.
  assert.ok(!pane.includes('data-slot="document-fields"'));
  assert.ok(!pane.includes("Fields to fill in"));
  // The problems are listed by the top bar's Done button (owner report 2026-10-18).
  assert.ok(!pane.includes('data-slot="issues-panel"'));
  // Inside the window: the unfilled placeholders as fields.
  const fields = renderToStaticMarkup(
    h(ui.DocumentFieldsPanel, {
      ...ui.sourceFieldsProps(OUTLINE, false),
      alwaysShown: true,
    }),
  );
  assert.match(fields, /data-placeholder="customer"/);
  assert.match(fields, /Customer <span[^>]*>\(used 2 times\)<\/span>/);
  assert.match(fields, /aria-label="Apply Customer"/);
});

test("a document without placeholders says so in the window and draws nothing elsewhere", () => {
  const plain = OUTLINE.replaceAll("{{customer}}", "Acme");
  assert.equal(
    renderToStaticMarkup(
      h(ui.DocumentFieldsPanel, ui.sourceFieldsProps(plain, false)),
    ),
    "",
  );
  const shown = renderToStaticMarkup(
    h(ui.DocumentFieldsPanel, {
      ...ui.sourceFieldsProps(plain, false),
      alwaysShown: true,
    }),
  );
  assert.match(shown, /Fields to fill in/);
  assert.match(shown, /This document has no fields to fill in\./);
  assert.ok(!shown.includes("data-placeholder"));
});

test("a reader sees the fields but cannot fill them", () => {
  const panel = renderToStaticMarkup(
    h(ui.DocumentFieldsPanel, {
      ...ui.sourceFieldsProps(OUTLINE, true),
      alwaysShown: true,
    }),
  );
  assert.match(panel, /data-placeholder="customer"/);
  assert.ok(!panel.includes("<input"));
  assert.ok(!panel.includes("Apply"));
});

test("a fill is stored through the typing path, exactly as fillPlaceholder writes it", () => {
  const { path } = readingPage(OUTLINE);
  const props = ui.sourceFieldsProps(OUTLINE, false);
  assert.equal(props.text, OUTLINE);
  assert.equal(props.readOnly, false);
  assert.equal(ui.sourceFieldsProps(OUTLINE, true).readOnly, true);
  // What the panel does on Apply (`fillOutcome`, then `onChange(next)`), with no editor
  // mounted yet: the fill still stores the text, through the action typing uses.
  const outcome = ui.fillOutcome(OUTLINE, "customer", "Acme & Co", 0);
  props.onChange(outcome.next);
  const expected = ui.fillPlaceholder(OUTLINE, "customer", "Acme & Co");
  assert.equal(ui.markdownTextStore.get().text, expected);
  assert.equal(ui.markdownTextStore.get().path, path);
  assert.ok(!expected.includes("{{customer}}"));
  // The editor's own change handler stores through that same action.
  ui.markdownTextActions.setText(OUTLINE);
  const typing = ui.sourceProps(
    OUTLINE,
    () => ui.markdownTextStore.get().text,
    ui.markdownTextActions.setText,
    () => undefined,
  );
  assert.equal(typing.value, OUTLINE);
  typing.onChange(expected);
  assert.equal(ui.markdownTextStore.get().text, expected);
});

test("a fill closes the typing before it, so one undo takes back the fill alone", () => {
  readingPage(OUTLINE);
  const calls = [];
  const editor = {
    pushUndoStop: () => calls.push(["stop", ui.markdownTextStore.get().text]),
  };
  const props = ui.sourceFieldsProps(
    OUTLINE,
    false,
    () => editor,
    () => calls.push(["filled", ui.markdownTextStore.get().text]),
  );
  const { next } = ui.fillOutcome(OUTLINE, "customer", "Acme", 0);
  props.onChange(next);
  // The stop and the pending mark both come before the text is stored.
  assert.deepEqual(calls, [
    ["stop", OUTLINE],
    ["filled", OUTLINE],
  ]);
  assert.equal(ui.markdownTextStore.get().text, next);
  // An editor that is not mounted (`null`) does not stop a fill either.
  ui.markdownTextActions.setText(OUTLINE);
  ui.sourceFieldsProps(OUTLINE, false, () => null).onChange(next);
  assert.equal(ui.markdownTextStore.get().text, next);
  // The pane closes the fill's own group after the editor applied it: an effect on the text.
  const source = readFileSync(
    fileURLToPath(
      new URL(
        "../../src/managed/markdown-document-workspace.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  assert.match(
    source,
    /if \(!fillPending\.current\) return;\s*fillPending\.current = false;[\s\S]*?editorRef\.current\?\.pushUndoStop\(\);\s*\}, \[text\]\);/,
  );
});

// ── Front-matter messages ──────────────────────────────────────────────────────────────────

const MISSING = [
  "---",
  "kind: solution-design",
  "title: Payments",
  "audience: partners",
  "---",
  "# Body",
  "",
].join("\n");

/** The server's copy of the same problems, for the whole front matter. */
const SERVER = [
  {
    stage: "dialect",
    code: "missing-field",
    severity: "error",
    message: "A solution design document needs `customer` in its front matter.",
    range: [0, 66],
  },
  {
    stage: "dialect",
    code: "not-in-enum",
    severity: "error",
    message: "A solution design document needs `audience` to be one of them.",
    range: [0, 66],
  },
];

test("front-matter messages sit on their lines, once, and other server diagnostics stay", () => {
  const client = ui.frontMatterIssues(MISSING);
  assert.deepEqual(
    client.map((issue) => [issue.code, issue.path, issue.line]),
    [
      ["missing-field", "customer", undefined],
      ["not-in-enum", "audience", 4],
    ],
  );
  const other = [
    {
      stage: "dialect",
      code: "content-unreadable",
      severity: "error",
      message: "A document may not contain control characters.",
      range: [70, 71],
    },
    { severity: "warning", message: "Something else." },
    // Same code, other stage or severity: not the client's message, so it stays.
    {
      stage: "catalog",
      code: "missing-field",
      severity: "error",
      message: "Catalog field.",
    },
    {
      stage: "dialect",
      code: "missing-field",
      severity: "warning",
      message: "A warning.",
    },
  ];
  // What the source pane lists: the client's messages, then the saved text's server ones.
  const issues = [
    ...ui.frontMatterLineIssues(MISSING),
    ...ui.serverIssues([...SERVER, ...other], MISSING),
  ];
  const missing = issues.filter((issue) => issue.path === "customer");
  assert.equal(missing.length, 1, "one message for the missing customer");
  // Not written: on the front matter's opening line.
  assert.deepEqual(missing[0].range.start, { line: 1, col: 1 });
  assert.deepEqual(missing[0].range.end, { line: 1, col: 4 });
  assert.equal(missing[0].severity, "error");
  assert.equal(missing[0].stage, "dialect");
  assert.equal(missing[0].message, client[0].message);
  const audience = issues.filter((issue) => issue.code === "not-in-enum");
  assert.equal(audience.length, 1);
  assert.deepEqual(audience[0].range.start, { line: 4, col: 1 });
  assert.deepEqual(audience[0].range.end, {
    line: 4,
    col: "audience: partners".length + 1,
  });
  // Every other server diagnostic is kept, unchanged.
  assert.deepEqual(
    issues.slice(2).map((issue) => [issue.code, issue.message]),
    [
      ["content-unreadable", other[0].message],
      ["document", "Something else."],
      ["missing-field", "Catalog field."],
      ["missing-field", "A warning."],
    ],
  );
  assert.deepEqual(issues[2].range.start, { line: 6, col: 6 });
});

test("a line with a byte order mark or CRLF ending is ranged on its text alone", () => {
  const text = `\uFEFF${MISSING.replaceAll("\n", "\r\n")}`;
  const [missing, audience] = ui.frontMatterLineIssues(text);
  assert.deepEqual(missing.range.start, { line: 1, col: 1 });
  assert.deepEqual(missing.range.end, { line: 1, col: 4 });
  assert.deepEqual(missing.range.offset, [1, 4]);
  assert.equal(text.slice(...missing.range.offset), "---");
  assert.equal(text.slice(...audience.range.offset), "audience: partners");
  assert.deepEqual(audience.range.end, { line: 4, col: 19 });
  // No front matter, no kind or unreadable front matter: no client messages.
  assert.deepEqual(ui.frontMatterLineIssues("# Notes\n"), []);
  assert.deepEqual(ui.frontMatterLineIssues("---\ntitle: A\n---\n"), []);
  assert.deepEqual(ui.frontMatterLineIssues("---\nkind: [\n---\n"), []);
});

test("Done's problem list shows the client's front-matter messages for the text being edited", () => {
  const saved = MISSING.replace("audience: partners", "audience: customer");
  const pane = editPage(MISSING, { diagnostics: SERVER, savedText: saved });
  assert.ok(!pane.includes('data-slot="issues-panel"'));
  const issues = ui.documentProblems(
    MISSING,
    ui.serverIssues(SERVER, saved),
    false,
  );
  const list = renderToStaticMarkup(
    h(ui.ProblemsList, { issues, onReveal: () => {} }),
  );
  assert.equal(
    list.match(/needs <code[^>]*>customer<\/code>|needs `customer`/g)?.length ??
      0,
    1,
  );
  assert.match(list, /Line 1, column 1/);
  assert.match(list, /Line 4, column 1/);
  assert.ok(!list.includes("No problems"));
});

// A story opens with no problem on Done: it is checked against its template's kinds, never the
// document kinds, and the same text as a document still is.
test("documentProblems: a story is not checked against the document kinds", () => {
  const contract = {
    template: { name: "corporate" },
    kinds: [{ id: "customer-pitch", fields: ["customer"] }],
  };
  const story = (front) =>
    `---\n${front}\n---\n--- {#s-1 layout=title-content}\n# First\n\nBody\n`;
  const pitch = story(
    "kind: customer-pitch\ntemplate: corporate\ntitle: A pitch\ncustomer: Acme",
  );
  const saved = [
    {
      stage: "dialect",
      code: "L-001",
      severity: "error",
      path: "",
      message: "Saved",
    },
    {
      stage: "brand",
      code: "L-103",
      severity: "warning",
      path: "",
      message: "Colour",
    },
  ];
  assert.deepEqual(ui.documentProblems(pitch, [], false, { rules: null }), []);
  assert.deepEqual(
    ui.documentProblems(pitch, [], false, { rules: contract }),
    [],
  );
  const asDocument = ui.documentProblems(pitch, [], false);
  assert.ok(asDocument.some((issue) => issue.code === "not-in-enum"));
  // A kind the template does not have: one line, the compiler's words, the saved copy gone.
  const wrong = ui.documentProblems(
    story("kind: pitch-deck\ntemplate: corporate"),
    saved,
    false,
    { rules: contract },
  );
  assert.deepEqual(
    wrong.map((issue) => [issue.code, issue.message]),
    [
      ["L-001", "Kind pitch-deck does not exist."],
      ["L-103", "Colour"],
    ],
  );
  assert.equal(wrong[0].range.start.line, 2);
  // What the client does not report of the saved text stays.
  assert.deepEqual(
    ui
      .documentProblems(pitch, saved, false, { rules: contract })
      .map((issue) => issue.message),
    ["Saved", "Colour"],
  );
});
