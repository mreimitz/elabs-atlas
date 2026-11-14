/**
 * DG-201 client half: "Import folder…" and "Replace from Markdown…".
 *
 * - the server's answer is read by a strict guard (exact keys, enums, a skip's reason);
 * - a dropped folder is walked (`readEntries` in batches) into one zip of its `.md` files, which
 *   the server's own reader opens byte for byte, plus the other files' paths; junk is left out
 *   as the server leaves it out, and the limits match the server's;
 * - the request is one multipart POST with `mode`, `expectedPlanDigest` on apply, `otherFiles`
 *   and `file`;
 * - the review is five count tiles and the list of one, in plain words;
 * - "Import folder…" opens the dialog through the action host for the folder it was opened on;
 * - Replace from Markdown saves the file's exact text against the document's ETag and head.
 *
 * Static markup only: no browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { openPackage } from "../../server/managed/ooxml-package.mjs";
import {
  CSRF,
  errorBody,
  folder,
  managedSession,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/markdown-import-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const L = ui.MARKDOWN_IMPORT_LABELS;

const DOC_A = uuid(2011);
const DOC_B = uuid(2012);
const REV = uuid(2013);

/** A server answer: two new, one updated, one unchanged, two skipped, three links to fix. */
function plan(over = {}) {
  return {
    planDigest: "sha256:abc",
    summary: {
      new: 2,
      updated: 1,
      unchanged: 1,
      skipped: 2,
      linksToFix: 3,
      needsFixing: 1,
      foldersToCreate: 1,
    },
    folders: [
      { path: "notes", action: "create" },
      { path: "notes/old", action: "exists" },
    ],
    items: [
      {
        path: "notes/a.md",
        title: "A",
        action: "create",
        visibility: "shared",
        needsFixing: false,
        linksToFix: [
          { target: "../missing.md", line: 4 },
          { target: "pic.png", line: 9 },
        ],
      },
      {
        path: "notes/b.md",
        title: "B",
        action: "create",
        visibility: "private-draft",
        needsFixing: true,
        linksToFix: [],
      },
      {
        path: "c.md",
        title: "C",
        action: "update",
        visibility: "shared",
        changedInAtlas: true,
        documentId: DOC_A,
        linksToFix: [{ target: "gone.md", line: 1 }],
      },
      {
        path: "d.md",
        title: "D",
        action: "unchanged",
        documentId: DOC_B,
        linksToFix: [],
      },
      {
        path: "pic.png",
        action: "skip",
        reason: "not-markdown",
        linksToFix: [],
      },
      {
        path: "index.md",
        action: "skip",
        reason: "generated-index",
        linksToFix: [],
      },
    ],
    ...over,
  };
}

// ── The server's answer ──────────────────────────────────────────────────────────────────

test("the guard reads a preview and an apply answer exactly", () => {
  const preview = ui.parseMarkdownImport(plan());
  assert.deepEqual(preview, plan());
  const applied = ui.parseMarkdownImport(
    plan({
      results: [
        {
          path: "notes/a.md",
          result: "created",
          documentId: DOC_A,
          revisionId: REV,
        },
        { path: "d.md", result: "unchanged", documentId: DOC_B },
        { path: "pic.png", result: "skipped" },
        { path: "notes/b.md", result: "failed" },
      ],
    }),
  );
  assert.equal(applied.results.length, 4);
  assert.equal(applied.results[0].revisionId, REV);
});

test("the guard refuses a malformed answer", () => {
  const bad = [
    // A missing or an unknown key.
    (p) => delete p.planDigest,
    (p) => (p.extra = 1),
    (p) => delete p.summary.foldersToCreate,
    (p) => (p.summary.more = 1),
    (p) => (p.items[0].other = true),
    // Wrong values.
    (p) => (p.planDigest = ""),
    (p) => (p.summary.new = -1),
    (p) => (p.summary.new = 1.5),
    (p) => (p.items[0].action = "delete"),
    (p) => (p.items[4].reason = "too-old"),
    (p) => (p.items[0].visibility = "public"),
    (p) => (p.items[2].documentId = "not-a-uuid"),
    (p) => (p.items[0].linksToFix[0].line = 0),
    (p) => (p.items[0].path = ""),
    (p) => (p.items[0].path = "x".repeat(1025)),
    (p) => (p.folders[0].action = "delete"),
    (p) => (p.results = [{ path: "a.md", result: "maybe" }]),
    // A skip without its reason, or a reason on an item that is not skipped.
    (p) => delete p.items[4].reason,
    (p) => (p.items[0].reason = "not-markdown"),
  ];
  for (const [index, change] of bad.entries()) {
    const body = plan();
    change(body);
    assert.throws(() => ui.parseMarkdownImport(body), undefined, String(index));
  }
  assert.throws(() => ui.parseMarkdownImport(null));
  assert.throws(() => ui.parseMarkdownImport([]));
});

// ── The review ───────────────────────────────────────────────────────────────────────────

test("the review shows five count tiles in order and the list of the chosen one", () => {
  const p = ui.parseMarkdownImport(plan());
  assert.deepEqual(
    ui.reviewTiles(p).map((t) => [t.key, t.label, t.count]),
    [
      ["new", "New", 2],
      ["updated", "Updated", 1],
      ["unchanged", "Unchanged", 1],
      ["skipped", "Skipped", 2],
      ["linksToFix", "Links to fix", 3],
    ],
  );
  assert.equal(ui.firstTile(p), "new");
  assert.equal(
    ui.firstTile(
      ui.parseMarkdownImport(
        plan({
          summary: { ...plan().summary, new: 0, updated: 0, unchanged: 0 },
        }),
      ),
    ),
    "skipped",
  );
  const rows = (tile) => ui.reviewRows(p, tile);
  assert.deepEqual(
    rows("new").map((r) => [r.path, r.title, r.needsFixing, r.links]),
    [
      ["notes/a.md", "A", false, ["Line 4: ../missing.md", "Line 9: pic.png"]],
      // A private draft needs fixing, whatever the flag says.
      ["notes/b.md", "B", true, []],
    ],
  );
  assert.deepEqual(
    rows("updated").map((r) => [r.path, r.changedInAtlas]),
    [["c.md", true]],
  );
  assert.deepEqual(
    rows("unchanged").map((r) => r.path),
    ["d.md"],
  );
  // Reasons in plain words, never the code.
  assert.deepEqual(
    rows("skipped").map((r) => [r.path, r.reason]),
    [
      ["pic.png", "Not a Markdown file"],
      ["index.md", "A generated index page"],
    ],
  );
  assert.deepEqual(
    rows("linksToFix").map((r) => r.path),
    ["notes/a.md", "c.md"],
  );
  for (const code of ui.MARKDOWN_IMPORT_REASONS)
    assert.ok(
      L.reasons[code] &&
        L.reasons[code] !== code &&
        /^[A-Z]/.test(L.reasons[code]),
      code,
    );
  assert.equal(ui.hasChanges(p), true);
  assert.equal(
    ui.hasChanges(
      ui.parseMarkdownImport(
        plan({ summary: { ...plan().summary, new: 0, updated: 0 } }),
      ),
    ),
    false,
  );
});

test("the review draws its tiles and rows with their slots", () => {
  const p = ui.parseMarkdownImport(plan());
  const html = renderToStaticMarkup(
    h(ui.ImportFolderReview, { plan: p, tile: "new", onTile() {} }),
  );
  const tiles = [
    ...html.matchAll(/data-slot="import-folder-tile" data-tile="([^"]+)"/g),
  ].map((m) => m[1]);
  assert.deepEqual(tiles, [
    "new",
    "updated",
    "unchanged",
    "skipped",
    "linksToFix",
  ]);
  assert.match(html, />New 2</);
  assert.match(html, />Links to fix 3</);
  assert.match(html, /data-slot="import-folder-items" aria-label="New"/);
  assert.match(html, />notes\/a\.md</);
  assert.match(html, />Line 4: \.\.\/missing\.md</);
  assert.match(html, />Needs fixing</);
  const updated = renderToStaticMarkup(
    h(ui.ImportFolderReview, { plan: p, tile: "updated", onTile() {} }),
  );
  assert.match(updated, />Changed in Atlas since the last import</);
  const empty = renderToStaticMarkup(
    h(ui.ImportFolderReview, {
      plan: ui.parseMarkdownImport(plan({ items: [] })),
      tile: "new",
      onTile() {},
    }),
  );
  assert.match(empty, />No files in this group\.</);
});

test("the toasts after Import count what was written and name what failed", () => {
  const done = ui.parseMarkdownImport(
    plan({
      results: [
        { path: "notes/a.md", result: "created", documentId: DOC_A },
        { path: "c.md", result: "updated", documentId: DOC_B },
        { path: "d.md", result: "unchanged", documentId: DOC_B },
        { path: "notes/b.md", result: "failed" },
      ],
    }),
  );
  assert.deepEqual(ui.importReport(done, "Research"), {
    success: {
      title: "Imported 2 files into “Research”",
      description: "1 new, 1 updated, 1 unchanged.",
    },
    failure: {
      title: "Could not import “notes/b.md”",
      description: "notes/b.md",
    },
  });
  assert.deepEqual(ui.importReport(ui.parseMarkdownImport(plan()), "X"), {
    success: null,
    failure: null,
  });
});

// ── The upload ───────────────────────────────────────────────────────────────────────────

const encoder = new TextEncoder();

function fileEntry(name, text, size) {
  const file = new File([encoder.encode(text)], name);
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  return {
    name,
    isFile: true,
    isDirectory: false,
    file: (resolve) => resolve(file),
  };
}

/** A directory whose reader answers in batches of two, then empty, as browsers do. */
function dirEntry(name, children) {
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader() {
      let at = 0;
      return {
        readEntries(resolve) {
          const batch = children.slice(at, at + 2);
          at += batch.length;
          resolve(batch);
        },
      };
    },
  };
}

async function unzip(blob) {
  const pkg = openPackage(new Uint8Array(await blob.arrayBuffer()));
  return Object.fromEntries(
    [...pkg.names].map((name) => [name, pkg.read(name).toString("utf8")]),
  );
}

test("a dropped folder becomes one zip of its .md files and the paths of every other file", async () => {
  const tree = dirEntry("research", [
    fileEntry("topic.md", "# Topic\n\n[a](notes/a.md)\n"),
    fileEntry("cover.png", "png"),
    dirEntry("notes", [
      fileEntry("a.md", "﻿A {#x}\r\n"),
      fileEntry("B.MD", "b"),
      fileEntry("data.csv", "1,2"),
      dirEntry("deep", [fileEntry("c.md", "c")]),
    ]),
    // Junk the server ignores without listing: never sent.
    dirEntry(".git", [fileEntry("HEAD", "ref"), fileEntry("x.md", "x")]),
    fileEntry(".DS_Store", "junk"),
  ]);
  const upload = await ui.uploadOfDrop([tree]);
  assert.equal(upload.fileName, "research.zip");
  assert.deepEqual(upload.otherFiles, [
    "research/cover.png",
    "research/notes/data.csv",
  ]);
  // The server's own package reader opens it, every byte as dropped.
  assert.deepEqual(await unzip(upload.file), {
    "research/topic.md": "# Topic\n\n[a](notes/a.md)\n",
    "research/notes/a.md": "﻿A {#x}\r\n",
    "research/notes/B.MD": "b",
    "research/notes/deep/c.md": "c",
  });
  // Loose files dropped together keep their own names.
  const loose = await ui.uploadOfDrop([
    fileEntry("one.md", "1"),
    fileEntry("two.txt", "2"),
  ]);
  assert.deepEqual(Object.keys(await unzip(loose.file)), ["one.md"]);
  assert.deepEqual(loose.otherFiles, ["two.txt"]);
  assert.equal(loose.fileName, "one.md.zip");
});

test("a single dropped .zip goes as it is; a .zip with anything else is refused", async () => {
  const zip = fileEntry("export.zip", "PK");
  const upload = await ui.uploadOfDrop([zip]);
  assert.equal(upload.fileName, "export.zip");
  assert.deepEqual(upload.otherFiles, []);
  assert.equal(await upload.file.text(), "PK");
  await assert.rejects(
    ui.uploadOfDrop([zip, fileEntry("a.md", "a")]),
    (error) =>
      error instanceof ui.ImportUploadError && error.message === L.oneDrop,
  );
  // A chosen .zip over the limit is refused before anything is sent.
  const big = new File(["x"], "big.zip");
  Object.defineProperty(big, "size", {
    value: ui.MARKDOWN_IMPORT_MAX_BYTES + 1,
  });
  assert.throws(() => ui.zipUpload(big), { message: L.tooLarge });
});

test("the limits refuse what the server would, and nothing it would take", async () => {
  const refused = (message) => (error) =>
    error instanceof ui.ImportUploadError && error.message === message;
  await assert.rejects(
    ui.uploadOfDrop([dirEntry("empty", [fileEntry("a.txt", "a")])]),
    refused(L.noMarkdown),
  );
  // 1,000 Markdown files are taken; a generated index and log page do not count.
  const many = (n) =>
    Array.from({ length: n }, (_, i) => ({
      path: `f/${i}.md`,
      file: new File(["x"], `${i}.md`),
    }));
  const atLimit = await ui.zipWalkedFiles({
    markdown: [
      ...many(1000),
      { path: "f/index.md", file: new File(["i"], "index.md") },
      { path: "f/LOG.md", file: new File(["l"], "LOG.md") },
    ],
    others: [],
  });
  assert.ok(atLimit.file.size > 0);
  await assert.rejects(
    ui.zipWalkedFiles({ markdown: many(1001), others: [] }),
    refused(L.tooManyFiles),
  );
  // 50 MB of Markdown; a file over 2 MB is skipped by the server and not counted.
  const sized = (path, size) => {
    const file = new File(["x"], path);
    Object.defineProperty(file, "size", { value: size });
    return { path, file };
  };
  await assert.rejects(
    ui.zipWalkedFiles({
      markdown: Array.from({ length: 26 }, (_, i) =>
        sized(`f/${i}.md`, 1_950_000),
      ),
      others: [],
    }),
    refused(L.tooLarge),
  );
  await ui.zipWalkedFiles({
    markdown: [
      ...Array.from({ length: 25 }, (_, i) => sized(`f/${i}.md`, 1_950_000)),
      sized("f/huge.md", 3_000_000),
    ],
    others: [],
  });
  // Two names that differ only in case cannot both be written.
  await assert.rejects(
    ui.uploadOfDrop([
      dirEntry("d", [fileEntry("Read.md", "1"), fileEntry("read.md", "2")]),
    ]),
    (error) =>
      error instanceof ui.ImportUploadError &&
      /capital letters/.test(error.message),
  );
  // Other files: at most 5,000 listed, none the server would refuse, none twice.
  const upload = await ui.zipWalkedFiles({
    markdown: [{ path: "a.md", file: new File(["a"], "a.md") }],
    others: [
      "dup.png",
      "dup.png",
      "back\\slash.png",
      "ctrl\u0001.png",
      `${"x".repeat(1025)}.png`,
      ...Array.from({ length: 6000 }, (_, i) => `o/${i}.bin`),
    ],
  });
  assert.equal(upload.otherFiles.length, ui.MARKDOWN_IMPORT_MAX_OTHER_FILES);
  assert.equal(upload.otherFiles[0], "dup.png");
  assert.equal(upload.otherFiles[1], "o/0.bin");
});

test("one request is a multipart form: mode, the digest on apply, otherFiles and the zip", async () => {
  const upload = {
    file: new Blob(["PK"]),
    fileName: "research.zip",
    otherFiles: ["research/a.png"],
  };
  const preview = ui.markdownImportForm(upload, "preview");
  assert.deepEqual([...preview.keys()], ["mode", "otherFiles", "file"]);
  assert.equal(preview.get("mode"), "preview");
  assert.deepEqual(JSON.parse(preview.get("otherFiles")), ["research/a.png"]);
  assert.equal(preview.get("file").name, "research.zip");
  assert.equal(await preview.get("file").text(), "PK");
  const apply = ui.markdownImportForm(
    { ...upload, otherFiles: [] },
    "apply",
    "sha256:abc",
  );
  assert.deepEqual([...apply.keys()], ["mode", "expectedPlanDigest", "file"]);
  assert.equal(apply.get("expectedPlanDigest"), "sha256:abc");
  assert.throws(() => ui.markdownImportForm(upload, "apply"));
});

test("the client posts to the folder's markdown-imports and reads the plan; a changed plan is 412", async () => {
  const folderId = uuid(2014);
  const route = `POST /api/v1/folders/${folderId}/markdown-imports`;
  let status = 200;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [route]: () =>
      status === 200
        ? respond(200, plan())
        : respond(412, errorBody("precondition-failed")),
  });
  const client = ui.createManagedClient(fetcher);
  const upload = { file: new Blob(["PK"]), fileName: "r.zip", otherFiles: [] };
  const result = await client.markdownImport(folderId, upload, "preview");
  assert.equal(result.planDigest, "sha256:abc");
  const post = calls.find((c) => c.key === route);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  // The browser writes the multipart boundary: no Content-Type, no If-Match.
  assert.equal(post.headers.get("Content-Type"), null);
  assert.equal(post.headers.get("If-Match"), null);
  assert.ok(post.body instanceof FormData);
  assert.equal(post.body.get("mode"), "preview");
  status = 412;
  await assert.rejects(
    client.markdownImport(folderId, upload, "apply", "sha256:abc"),
    (error) => error.code === "precondition-failed" && error.status === 412,
  );
  // A malformed answer is refused, not shown.
  const bad = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [route]: () => respond(200, { ...plan(), summary: {} }),
  });
  await assert.rejects(
    ui
      .createManagedClient(bad.fetcher)
      .markdownImport(folderId, upload, "preview"),
  );
});

// ── The menu entry and the dialog ────────────────────────────────────────────────────────

test("Import folder… opens the import dialog for the folder it was opened on", () => {
  const team = folder({ name: "Team Platform" });
  const { actions } = ui.folderActionSets(managedSession(), null);
  actions.importFolder(team);
  const request = ui.currentAction();
  assert.equal(request?.kind, "import-folder");
  assert.equal(request.folder, team);
  assert.equal(request.folderLabel, "Team Platform");
  const dialog = ui.actionDialog(request);
  assert.equal(dialog.type, ui.ImportFolderDialog);
  assert.equal(dialog.props.folder, team);
  assert.equal(ui.actionDialog(request, false).props.folder, null);
  ui.closeAction();
  // Someone who may not create documents has no Import folder….
  const refused = ui.folderActionSets(
    managedSession({
      "document.create": { allowed: false, reason: "forbidden" },
    }),
    null,
  );
  assert.equal(refused.actions.importFolder, undefined);
  // DG-297: the Personal root imports into the root itself; Personal has no fixed Documents.
  const personal = folder({ name: "Personal" });
  const documents = folder({
    name: "Documents",
    parentId: personal.id,
  });
  let target = null;
  const rooted = ui.personalRootActions(
    { importFolder: (f) => (target = f) },
    personal,
    [personal, documents],
  );
  rooted.importFolder(personal);
  assert.equal(target, personal);
  assert.notEqual(target, documents);
});

// ── Replace from Markdown ────────────────────────────────────────────────────────────────

const ETAG = '"doc-etag-1"';

function fakes({ held = true, unsaved = null } = {}) {
  const doc = { id: DOC_A, headRevisionId: REV, title: "T" };
  const head = { id: REV, yaml: "# Old\n" };
  const calls = { saves: [], opened: [], reads: 0 };
  const client = {
    getDocument: async () => {
      calls.reads += 1;
      return { value: doc, etag: '"server-etag"' };
    },
    getRevision: async () => ({ ...head, id: uuid(2020) }),
    saveRevision: async (id, body, etag) => {
      calls.saves.push({ id, body, etag });
      return {
        value: { id: uuid(2021), yaml: body.yaml },
        etag: '"doc-etag-2"',
      };
    },
  };
  const editing = {
    settle: async () => unsaved,
    store: {
      get: () =>
        held
          ? { documentId: DOC_A, loaded: { document: doc, etag: ETAG, head } }
          : { documentId: DOC_B, loaded: null },
    },
    open: (loaded) => calls.opened.push(loaded),
  };
  return { calls, deps: { client: () => client, editing: () => editing } };
}

const markdownFile = (bytes, name = "notes.md") => new File([bytes], name);

test("Replace from Markdown saves the file's exact text against the editor's ETag and head", async () => {
  const { calls, deps } = fakes();
  // A byte order mark, CRLF and a heading without an id: all kept as they are.
  const text = "﻿# New\r\n\r\n[x](other.md)\r\n";
  await ui.replaceFromMarkdownApply(
    { id: DOC_A },
    markdownFile(encoder.encode(text)),
    deps,
  )();
  assert.equal(calls.saves.length, 1);
  const [save] = calls.saves;
  assert.equal(save.id, DOC_A);
  assert.equal(save.etag, ETAG);
  assert.deepEqual(save.body, {
    expectedRevisionId: REV,
    yaml: text,
    schemaVersion: ui.DOCUMENT_SCHEMA_VERSION,
    summary: "Replaced from “notes.md”",
  });
  assert.equal(calls.reads, 0);
  // The editor shows the new head.
  assert.equal(calls.opened.length, 1);
  assert.equal(calls.opened[0].etag, '"doc-etag-2"');
  assert.equal(calls.opened[0].head.yaml, text);
  assert.equal(calls.opened[0].document.headRevisionId, uuid(2021));
});

test("Replace from Markdown reads the server's head when the editor holds another document", async () => {
  const { calls, deps } = fakes({ held: false });
  await ui.replaceFromMarkdownApply(
    { id: DOC_A },
    markdownFile("# New\n"),
    deps,
  )();
  assert.equal(calls.reads, 1);
  assert.equal(calls.saves[0].etag, '"server-etag"');
  assert.equal(calls.saves[0].body.expectedRevisionId, uuid(2020));
  assert.equal(calls.opened.length, 0);
});

test("Replace from Markdown refuses unsaved edits, a file that is not UTF-8 and one too large", async () => {
  const run = (over, file) =>
    ui.replaceFromMarkdownApply({ id: DOC_A }, file, fakes(over).deps)();
  await assert.rejects(
    run({ unsaved: { documentId: DOC_B } }, markdownFile("a")),
    {
      message: ui.REPLACE_MARKDOWN_LABELS.unsaved,
    },
  );
  await assert.rejects(
    run({}, markdownFile(new Uint8Array([0xff, 0xfe, 0x41]), "bad.md")),
    {
      message: ui.REPLACE_MARKDOWN_LABELS.notUtf8("bad.md"),
    },
  );
  const big = markdownFile("a");
  Object.defineProperty(big, "size", { value: 3 * 1024 * 1024 });
  await assert.rejects(run({}, big), {
    message: ui.REPLACE_MARKDOWN_LABELS.tooLarge,
  });
  assert.equal(ui.MARKDOWN_ACCEPT, ".md,.markdown,text/markdown");
});
