/**
 * DG-146 step 6: a research bundle's page (owner decision of 2026-10-16, "How parts are shown").
 * The list model (entries in reading order, folders, titles, each part's own chapters), the page
 * address of a part or chapter, the preview showing one entry, part markers and part front matter
 * drawn as nothing wherever a document is drawn, document links with a place, and the parts
 * list itself (the published Tree, with an optional per-part mark). Static rendering (effects do
 * not run): no browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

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
const SHIM = "/@bundle-parts-react-shim";
const plugins = [
  {
    name: "bundle-parts-react-shim",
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
  await runnerImport(`${root}scripts/tests/helpers/bundle-parts-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;
ui.setManagedRoutes(true);
// DG-158: these tests read the source pane; Edit opens the visual editor by default.
ui.editorModeActions.setEditor("source");

const DOC = uuid(1461);
const PUB = uuid(1462);
const PATH = ui.managedPath(DOC);

/** A nested bundle written out of order: a source first, a deeper note before its parent. */
const BUNDLE = [
  "---",
  "kind: research",
  "type: Research Topic",
  "title: Payments research",
  "---",
  "# Scope {#scope}",
  "",
  "Topic words.",
  "",
  "## Open questions",
  "",
  "Question words.",
  "",
  '::part{path="sources/survey"}',
  "---",
  "type: Research Source",
  "title: Customer survey",
  "---",
  "# Survey {#survey}",
  "",
  "Survey words.",
  "",
  '::part{path="notes/interviews/acme"}',
  "---",
  "title: Acme call",
  "---",
  "# Acme {#acme}",
  "",
  "Acme words.",
  "",
  '::part{path="notes/interviews"}',
  "---",
  'title: "Interviews"',
  "---",
  "# Findings {#findings}",
  "",
  "Findings words.",
  "",
  "## Detail without id",
  "",
  "Detail words.",
  "",
  "### Deep {#deep}",
  "",
  "Deep words.",
  "",
  '::part{path="outputs/report"}',
  "---",
  "type: Research Output",
  "---",
  "# Report",
  "",
  "Report words.",
  "",
].join("\n");

const PLAIN = [
  "---",
  "kind: solution-design",
  "title: Payments",
  "---",
  "# Design",
  "",
  "A `::part` in code is not a part.",
  "",
  `See [the flow](ws/${uuid(77)}).`,
  "",
].join("\n");

const themed = (element) =>
  renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
      element,
    ),
  );
const md = (text, extensions) =>
  renderToStaticMarkup(h(ui.DocumentationMarkdown, { text, extensions }));
/** The rendered document alone (the preview pane, not the list). */
/** The preview pane up to its own closing tag: it holds sections of its own (DG-249 heroes). */
const previewOf = (markup) => {
  const start = markup.search(/<section[^>]*data-slot="markdown-preview"/);
  assert.ok(start !== -1, "a preview pane");
  const tags = /<(\/?)section\b/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let tag; (tag = tags.exec(markup));) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0)
      return markup.slice(start, markup.indexOf(">", tag.index) + 1);
  }
  assert.fail("the preview pane is not closed");
};
const listOf = (markup) => {
  const at = markup.indexOf('data-slot="bundle-parts"');
  return at === -1 ? null : markup.slice(at);
};
const strip = (entries) =>
  entries.map(({ path, title, chapters }) => ({
    path,
    title,
    chapters: chapterTree(chapters),
  }));
const chapterTree = (chapters) =>
  chapters.map(({ text, id, level, children }) => ({
    text,
    id,
    level,
    children: chapterTree(children),
  }));
/** Each part's leftovers that must never draw as text. */
const HEADS = [
  "::part",
  "path=",
  "type: Research",
  "title: Customer survey",
  "title: Acme call",
  "Interviews&quot;",
];

function page(
  text,
  {
    place,
    references,
    editable = false,
    mode = "view",
    onPlace,
    presentation,
    picture,
  } = {},
) {
  ui.markdownTextActions.load(text, PATH);
  window.location.hash = ui.toHash({ kind: "doc", path: PATH });
  ui.modeActions.setMode(mode, { confirmed: true });
  return themed(
    h(ui.MarkdownDocumentWorkspace, {
      path: PATH,
      editable,
      diagnostics: [],
      savedText: text,
      references,
      place,
      onPlace,
      presentation,
      picture,
    }),
  );
}

// ── The list model ─────────────────────────────────────────────────────────────────────────

test("entries: the topic, then the parts in reading order, with titles and their own chapters", () => {
  const entries = ui.bundleEntries(BUNDLE);
  assert.deepEqual(strip(entries), [
    {
      path: null,
      title: "Payments research",
      chapters: [
        {
          text: "Scope",
          id: "scope",
          level: 1,
          children: [
            { text: "Open questions", id: null, level: 2, children: [] },
          ],
        },
      ],
    },
    {
      path: "sources/survey",
      title: "Customer survey",
      chapters: [{ text: "Survey", id: "survey", level: 1, children: [] }],
    },
    {
      path: "notes/interviews",
      title: "Interviews",
      chapters: [
        {
          text: "Findings",
          id: "findings",
          level: 1,
          children: [
            {
              text: "Detail without id",
              id: null,
              level: 2,
              children: [{ text: "Deep", id: "deep", level: 3, children: [] }],
            },
          ],
        },
      ],
    },
    {
      path: "notes/interviews/acme",
      title: "Acme call",
      chapters: [{ text: "Acme", id: "acme", level: 1, children: [] }],
    },
    // No title in its front matter: its last path segment.
    {
      path: "outputs/report",
      title: "report",
      chapters: [{ text: "Report", id: null, level: 1, children: [] }],
    },
  ]);
  // Each entry's range starts after its front matter; a chapter's line is its line in the text.
  const interviews = entries[2];
  assert.ok(BUNDLE.slice(interviews.start).startsWith("# Findings"));
  assert.ok(BUNDLE.slice(interviews.end).startsWith('::part{path="outputs'));
  const deep = interviews.chapters[0].children[0].children[0];
  assert.equal(BUNDLE.split("\n")[deep.line - 1], "### Deep {#deep}");
  // Not a bundle: no part, or no part with a valid path.
  assert.equal(ui.bundleEntries(PLAIN), null);
  assert.equal(
    ui.bundleEntries('# A\n\n::part{path="drafts/x"}\n---\ntitle: X\n---\nB\n'),
    null,
  );
});

test("the title cache holds only the part front matter of the text read last", () => {
  const before = BUNDLE;
  const after = BUNDLE.replace("title: Acme call", "title: Acme meeting");
  assert.notEqual(after, before);
  ui.bundleEntries(before);
  assert.ok(ui.titleCacheKeysForTests().some((k) => k.includes("Acme call")));
  const entries = ui.bundleEntries(after);
  assert.ok(entries.some((e) => e.title === "Acme meeting"));
  const keys = ui.titleCacheKeysForTests();
  // No key of the earlier text is left; every key is a front matter of the text read last.
  assert.ok(!keys.some((k) => k.includes("Acme call")), JSON.stringify(keys));
  for (const key of keys) assert.ok(after.includes(key), key);
  assert.ok(keys.length > 0 && keys.length <= entries.length - 1);
  // A text that is no bundle leaves nothing behind.
  assert.equal(ui.bundleEntries("# Only\n\nWords.\n"), null);
  assert.deepEqual(ui.titleCacheKeysForTests(), []);
});

test("the tree: the topic first, folders for path segments, a folder with a part becomes it", () => {
  const shape = (nodes) =>
    nodes.map((node) =>
      node.kind === "folder"
        ? { folder: node.path, children: shape(node.children) }
        : { entry: node.path, children: shape(node.children) },
    );
  assert.deepEqual(shape(ui.bundleTree(ui.bundleEntries(BUNDLE))), [
    { entry: null, children: [] },
    {
      folder: "sources",
      children: [{ entry: "sources/survey", children: [] }],
    },
    {
      folder: "notes",
      children: [
        {
          entry: "notes/interviews",
          children: [{ entry: "notes/interviews/acme", children: [] }],
        },
      ],
    },
    {
      folder: "outputs",
      children: [{ entry: "outputs/report", children: [] }],
    },
  ]);
  // A deeper part placed first makes its folders; its parent's part then takes the folder's
  // place; a repeated path is left out; the topic is first wherever it is given.
  const entries = [
    { path: "notes/a/x" },
    { path: null },
    { path: "notes/b/y/z" },
    { path: "notes/a" },
    { path: "notes/a" },
  ];
  assert.deepEqual(shape(ui.bundleTree(entries)), [
    { entry: null, children: [] },
    {
      folder: "notes",
      children: [
        { entry: "notes/a", children: [{ entry: "notes/a/x", children: [] }] },
        {
          folder: "notes/b",
          children: [
            {
              folder: "notes/b/y",
              children: [{ entry: "notes/b/y/z", children: [] }],
            },
          ],
        },
      ],
    },
  ]);
});

test("a place resolves to its entry and chapter; unknown or mismatched places show the topic", () => {
  const entries = ui.bundleEntries(BUNDLE);
  const at = (place) => {
    const { entry, chapter } = ui.resolvePlace(entries, place);
    return [entry.path, chapter?.id ?? null];
  };
  assert.deepEqual(at({}), [null, null]);
  assert.deepEqual(at({ part: "notes/interviews" }), [
    "notes/interviews",
    null,
  ]);
  assert.deepEqual(at({ part: "notes/interviews", section: "deep" }), [
    "notes/interviews",
    "deep",
  ]);
  assert.deepEqual(at({ section: "scope" }), [null, "scope"]);
  // Heading ids are unique in a bundle: a section alone finds its part.
  assert.deepEqual(at({ section: "findings" }), [
    "notes/interviews",
    "findings",
  ]);
  assert.deepEqual(at({ part: "notes/missing" }), [null, null]);
  assert.deepEqual(at({ part: "notes/missing", section: "deep" }), [
    null,
    null,
  ]);
  assert.deepEqual(at({ part: "notes/interviews", section: "survey" }), [
    "notes/interviews",
    null,
  ]);
  assert.deepEqual(at({ section: "nowhere" }), [null, null]);
  // A pick writes the part, and the chapter only when its heading has an id.
  assert.deepEqual(
    ui.placeOfPick({
      part: "notes/interviews",
      chapter: { offset: 1, line: 1, id: "deep" },
    }),
    { part: "notes/interviews", section: "deep" },
  );
  assert.deepEqual(
    ui.placeOfPick({
      part: "notes/interviews",
      chapter: { offset: 1, line: 1, id: null },
    }),
    { part: "notes/interviews" },
  );
  assert.deepEqual(
    ui.placeOfPick({ part: null, chapter: { offset: 1, line: 1, id: null } }),
    {},
  );
  assert.deepEqual(
    ui.placeOfPick({
      part: null,
      chapter: { offset: 1, line: 1, id: "scope" },
    }),
    { section: "scope" },
  );
});

test("the address helpers use the document link grammar", () => {
  assert.deepEqual(ui.readBundleAddress(DOC, ["part=notes/a/section:b"]), {
    part: "notes/a",
    section: "b",
  });
  assert.deepEqual(ui.readBundleAddress(DOC, ["step=2", "section=b"]), {
    section: "b",
  });
  assert.deepEqual(ui.readBundleAddress(DOC, ["part=notes/a%2Fx"]), {
    part: "notes/a/x",
  });
  for (const bad of [["part=../a"], ["part=notes/a/section:B"], ["section=-x"]])
    assert.deepEqual(ui.readBundleAddress(DOC, bad), {}, bad[0]);
  assert.equal(
    ui.writeBundleAddress(DOC, { part: "notes/a", section: "b" }),
    "part=notes/a/section:b",
  );
  assert.equal(ui.writeBundleAddress(DOC, { section: "b" }), "section=b");
  assert.equal(ui.writeBundleAddress(DOC, {}), null);
  assert.equal(ui.writeBundleAddress(DOC, { part: "elsewhere/a" }), null);
});

// ── The page ───────────────────────────────────────────────────────────────────────────────

test("a bundle's page shows the topic and the parts list on its right", () => {
  const markup = page(BUNDLE);
  const preview = previewOf(markup);
  assert.match(preview, /Topic words\./);
  assert.match(preview, /Question words\./);
  for (const other of ["Survey words", "Acme words", "Findings words"])
    assert.ok(!preview.includes(other), other);
  const list = listOf(markup);
  assert.ok(list, "the parts list");
  // After the preview in the row: the right side, as the page reads left to right.
  assert.ok(
    markup.indexOf('data-slot="markdown-preview"') <
      markup.indexOf('data-slot="bundle-parts"'),
  );
  assert.match(markup, /data-slot="bundle-preview"[^>]*class="[^"]*flex-row/);
  // The published Tree: a named tree, one tabbable row, the topic selected.
  assert.match(
    list,
    /role="tree"[^>]*aria-label="Parts"|aria-label="Parts"[^>]*role="tree"/,
  );
  assert.equal((list.match(/tabindex="0"/g) ?? []).length, 1);
  assert.match(list, /aria-selected="true"[^>]*>[\s\S]*?Payments research/);
  // A part's own parts sit inside it, closed until it opens (the shown part is open).
  assert.ok(!list.includes(">Acme call<"));
  for (const label of [
    "Customer survey",
    "Interviews",
    "report",
    "sources",
    "notes",
    "outputs",
    "Scope",
    "Open questions",
  ])
    assert.match(list, new RegExp(`>${label}<`), label);
});

test("picking a part shows only its body: never its marker or front matter", () => {
  const markup = page(BUNDLE, { place: { part: "notes/interviews" } });
  const preview = previewOf(markup);
  for (const shown of ["Findings words", "Detail words", "Deep words"])
    assert.ok(preview.includes(shown), shown);
  for (const hidden of [
    "Topic words",
    "Survey words",
    "Acme words",
    "Report words",
    ...HEADS,
  ])
    assert.ok(!preview.includes(hidden), hidden);
  assert.ok(!/<hr/.test(preview));
  // The list opens the part to its chapters and selects it.
  const list = listOf(markup);
  assert.match(list, /aria-selected="true"[^>]*>[\s\S]*?Interviews/);
  assert.match(list, />Detail without id</);
  assert.match(list, />Deep</);
  assert.match(list, />Acme call</);
  // A part without front matter title or chapters with ids still shows only its body.
  const report = previewOf(page(BUNDLE, { place: { part: "outputs/report" } }));
  assert.match(report, /Report words/);
  assert.ok(!report.includes("Deep words"));
  assert.ok(!report.includes("type: Research Output"));
});

test("a chapter from the address: its part shown, its heading tagged with the line it scrolls to", () => {
  const entries = ui.bundleEntries(BUNDLE);
  const deep = ui.resolvePlace(entries, {
    part: "notes/interviews",
    section: "deep",
  }).chapter;
  const markup = page(BUNDLE, {
    place: ui.bundlePlaceOf(
      ui.parseRoute(`#m/doc/${DOC}&part=notes/interviews/section:deep`),
      PATH,
    ),
  });
  const preview = previewOf(markup);
  assert.match(preview, /Deep words/);
  assert.match(
    preview,
    new RegExp(`data-heading-line="${deep.line}"[^>]*>[\\s\\S]*?Deep`),
  );
  // The chapter row is the selected one.
  assert.match(
    listOf(markup),
    /aria-selected="true"[^>]*>(?:(?!role="treeitem")[\s\S])*?>Deep</,
  );
  // A topic chapter from `&section=`.
  const topic = page(BUNDLE, {
    place: ui.bundlePlaceOf(ui.parseRoute(`#m/doc/${DOC}&section=scope`), PATH),
  });
  assert.match(previewOf(topic), /Topic words/);
  assert.match(
    listOf(topic),
    /aria-selected="true"[^>]*>(?:(?!role="treeitem")[\s\S])*?>Scope</,
  );
  // Malformed or unknown: the topic, no error.
  for (const hash of [
    `#m/doc/${DOC}&part=notes/missing`,
    `#m/doc/${DOC}&part=../x`,
    `#m/doc/${DOC}&section=nowhere`,
  ]) {
    const shown = previewOf(
      page(BUNDLE, { place: ui.bundlePlaceOf(ui.parseRoute(hash), PATH) }),
    );
    assert.match(shown, /Topic words/, hash);
    assert.ok(!shown.includes("Findings words"), hash);
  }
});

test("a heading without an id is listed and scrolls; its pick names only its part", () => {
  const picks = [];
  const entries = ui.bundleEntries(BUNDLE);
  const detail = entries[2].chapters[0].children[0];
  assert.equal(detail.id, null);
  // The list draws it as a chapter row of its part; the page tags its heading's line.
  const markup = page(BUNDLE, {
    place: { part: "notes/interviews" },
    onPlace: (place) => picks.push(place),
  });
  assert.match(listOf(markup), />Detail without id</);
  assert.match(
    previewOf(markup),
    new RegExp(
      `data-heading-line="${detail.line}"[^>]*>[\\s\\S]*?Detail without id`,
    ),
  );
  // Its pick's address names its part only.
  const place = ui.placeOfPick({
    part: "notes/interviews",
    chapter: { offset: detail.offset, line: detail.line, id: detail.id },
  });
  assert.deepEqual(place, { part: "notes/interviews" });
  assert.equal(
    ui.toHash({ kind: "doc", path: PATH, ...place }),
    `#m/doc/${DOC}&part=notes/interviews`,
  );
});

test("the editor page in Edit and the publication reader both show the list", () => {
  const edit = page(BUNDLE, { editable: true, mode: "edit" });
  assert.match(edit, /data-mode="edit"/);
  assert.ok(listOf(edit), "the list beside the live preview");
  const reader = page(BUNDLE, {
    references: {
      client: {
        publicationReferences: () => new Promise(() => {}),
        documentReferences: () => new Promise(() => {}),
      },
      publicationId: PUB,
    },
  });
  assert.match(reader, /data-slot="approval-summary"|As approved/);
  assert.ok(listOf(reader), "the reader's list");
  assert.match(previewOf(reader), /Topic words/);
});

/** DG-184: the reading view's contents panel wraps the preview. */
const CONTENTS = 'data-slot="document-contents-layout"';
/** DG-248: the Web view's section menu, which replaces the contents panel there. */
const MENU = 'data-slot="web-section-menu"';

test("DG-184: the contents panel stands beside a document only while reading it", () => {
  // Both reading modes use the shared right inspector. Editors and bundles keep their own chrome.
  ui.previewViewActions.setView("paged");
  assert.ok(page(PLAIN).includes(CONTENTS), "reading a document, paged");
  // Web retains its navigation controller, rendering the outline into that same inspector.
  ui.previewViewActions.setView("web");
  assert.equal(
    page(PLAIN).includes(CONTENTS),
    true,
    "reading a document in Web",
  );
  const chapters = page("# Design\n\nWords.\n\n# Flow\n\nWords.\n");
  assert.equal(
    chapters.includes(CONTENTS),
    true,
    "a document with chapters in Web",
  );
  assert.equal(chapters.includes(MENU), false, "no duplicate Web contents bar");
  assert.ok(
    chapters.includes('data-slot="web-reader-navigation"'),
    "Web keeps its outline controller",
  );
  for (const [shown, markup] of [
    ["editing", page(PLAIN, { editable: true, mode: "edit" })],
    ["presenting", page(PLAIN, { presentation: true })],
    [
      "an Image asset",
      page("title: Flow\nalt: The flow\n", {
        picture: { kind: "revision", documentId: DOC, revisionId: uuid(1463) },
      }),
    ],
    ["a research bundle, which keeps its parts list", page(BUNDLE)],
  ])
    assert.equal(markup.includes(CONTENTS), false, shown);
  assert.ok(listOf(page(BUNDLE)), "the bundle's own list");
});

/** DG-247: the live preview in the Web view, the result's default view outside a bundle. */
const webLive = () =>
  h(ui.WebPresentationContext.Provider, { value: true }, h(ui.LivePreview));

test("a document that is not a bundle draws exactly as before: no list, the same preview", () => {
  for (const text of [PLAIN, "# Only\n\nWords.\n"]) {
    ui.markdownTextActions.load(text, PATH);
    const before = themed(webLive());
    const now = themed(h(ui.DocumentPreview));
    assert.equal(now, before);
    const markup = page(text);
    assert.equal(listOf(markup), null);
    assert.ok(!markup.includes("bundle-preview"));
  }
  // Part lines outside a research document are no parts: no list, nothing masked.
  for (const text of [
    BUNDLE.replace("kind: research\n", ""),
    BUNDLE.replace("kind: research\n", "kind: solution-design\n"),
  ]) {
    assert.equal(ui.mayHoldParts(text), false);
    assert.equal(ui.bundleEntries(text), null);
    assert.equal(ui.maskPartHeads(text), text);
    ui.markdownTextActions.load(text, PATH);
    assert.equal(themed(h(ui.DocumentPreview)), themed(webLive()));
    const markup = page(text);
    assert.equal(listOf(markup), null);
    assert.ok(!markup.includes("bundle-preview"));
    assert.match(previewOf(markup), /Acme words/);
  }
  // Part lines with no valid path: no list, but the lines and their front matter draw nothing.
  const broken =
    '---\nkind: research\n---\n# A\n\nKept words.\n\n::part{path="drafts/x"}\n---\ntitle: Hidden\n---\nAfter words.\n';
  const markup = page(broken);
  assert.equal(listOf(markup), null);
  const preview = previewOf(markup);
  assert.match(preview, /Kept words/);
  assert.match(preview, /After words/);
  assert.ok(!preview.includes("title: Hidden"));
  assert.ok(!preview.includes("::part"));
});

// ── Previews of the whole text ─────────────────────────────────────────────────────────────

test("markers and part front matter draw nothing in a whole-text preview (history, review)", () => {
  const body = ui.markdownBody(BUNDLE);
  // Without the filter they would draw: a rule, the YAML as a heading, the marker's words.
  const bare = md(body, ui.DOCUMENT_BODY_EXTENSIONS);
  assert.ok(bare.includes("title: Customer survey"));
  const masked = ui.maskPartHeads(BUNDLE);
  // The same length and lines: offsets and line numbers stay the text's.
  assert.equal(masked.length, BUNDLE.length);
  assert.deepEqual(
    [...masked.matchAll(/\n/g)].map((m) => m.index),
    [...BUNDLE.matchAll(/\n/g)].map((m) => m.index),
  );
  const whole = md(ui.markdownBody(masked), ui.DOCUMENT_BODY_EXTENSIONS);
  for (const words of [
    "Topic words",
    "Survey words",
    "Acme words",
    "Deep words",
    "Report words",
  ])
    assert.ok(whole.includes(words), words);
  for (const hidden of HEADS) assert.ok(!whole.includes(hidden), hidden);
  assert.ok(!/<hr/.test(whole));
  // A leading byte order mark does not shift the filter.
  const bom = `${String.fromCharCode(0xfeff)}${BUNDLE}`;
  const withBom = md(ui.markdownBody(ui.maskPartHeads(bom)));
  assert.ok(!withBom.includes("title: Acme call"));
  assert.ok(withBom.includes("Acme words"));
  // The review's document tab and the history's preview.
  const review = themed(
    h(ui.RevisionBody, {
      title: "Plan",
      revision: { yaml: BUNDLE, diagnostics: [] },
      kind: "doc",
    }),
  );
  const history = themed(
    h(ui.RevisionPreview, {
      documentId: DOC,
      revision: {
        id: uuid(1463),
        documentId: DOC,
        createdAt: "2026-10-16T09:30:00.000Z",
        yaml: BUNDLE,
        diagnostics: [],
      },
      name: "Before",
      kind: "doc",
    }),
  );
  for (const [name, markup] of [
    ["review", review],
    ["history", history],
  ]) {
    const rendered = markup.includes('data-slot="markdown-preview"')
      ? previewOf(markup)
      : markup;
    assert.match(rendered, /Deep words/, name);
    for (const hidden of HEADS) assert.ok(!rendered.includes(hidden), name);
  }
  // No part: the text itself.
  assert.equal(ui.maskPartHeads(PLAIN), PLAIN);
});

// Two texts whose part heads used to leak: an HTML block runs until a blank line (the Atlas
// parser has no HTML handling), and a front matter closed by `...` ran into the body.
const HTML_LEAK =
  '---\nkind: research\n---\n# Scope\n\n<details>\n<summary>More\n</details>\n::part{path="notes/a"}\n---\ntype: Research Note\ntitle: Secret A\n---\nBody A.\n';
const DOTS_CLOSE =
  '---\nkind: research\n---\n::part{path="notes/a"}\n---\ntitle: A\n...\nFirst paragraph.\n';
const LEAKS = ["::part", "path=", "type: Research", "Secret A", "title: A"];

test("a part head never leaks through an HTML block or a `...` closer: topic, part, whole text", () => {
  // The topic view: the topic's own words, nothing of the part.
  const topic = previewOf(page(HTML_LEAK));
  assert.match(topic, /Scope/);
  for (const words of [...LEAKS, "Body A."])
    assert.ok(!topic.includes(words), `topic: ${words}`);
  assert.ok(!previewOf(page(DOTS_CLOSE)).includes("First paragraph."));
  // The part view: the part's body, from its first paragraph, and no head.
  for (const [text, words] of [
    [HTML_LEAK, "Body A."],
    [DOTS_CLOSE, "First paragraph."],
  ]) {
    const part = previewOf(page(text, { place: { part: "notes/a" } }));
    assert.match(part, new RegExp(words.replace(".", "\\.")), words);
    for (const leak of LEAKS) assert.ok(!part.includes(leak), `part: ${leak}`);
    // The whole text: the markdown alone, the review's document tab and the history's preview.
    const review = themed(
      h(ui.RevisionBody, {
        title: "Plan",
        revision: { yaml: text, diagnostics: [] },
        kind: "doc",
      }),
    );
    const history = themed(
      h(ui.RevisionPreview, {
        documentId: DOC,
        revision: {
          id: uuid(1466),
          documentId: DOC,
          createdAt: "2026-10-16T09:30:00.000Z",
          yaml: text,
          diagnostics: [],
        },
        name: "Before",
        kind: "doc",
      }),
    );
    for (const [name, markup] of [
      ["markdown", md(ui.markdownBody(ui.maskPartHeads(text)))],
      ["review", review],
      ["history", history],
    ]) {
      assert.ok(markup.includes(words), `${name}: ${words}`);
      for (const leak of LEAKS)
        assert.ok(!markup.includes(leak), `${name}: ${leak}`);
    }
  }
});

// ── Document links with a place ─────────────────────────────────────────────────────────────

test("a document link opens that page, at its part or section when it names one (DG-201: a plain one too)", () => {
  const other = uuid(1464);
  const text = [
    `[deep](ws/${other}#part:notes/interviews/section:deep)`,
    `[scope](ws/${other}#section:scope)`,
    `[part](ws/${other}#part:sources/survey)`,
    `[plain](ws/${other})`,
    `[bad](ws/${other}#part:../x)`,
  ].join("\n\n");
  const markup = md(text, [ui.documentLinksExtension]);
  const hrefs = [...markup.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, [
    `#m/doc/${other}&amp;part=notes/interviews/section:deep`,
    `#m/doc/${other}&amp;section=scope`,
    `#m/doc/${other}&amp;part=sources/survey`,
    `#m/doc/${other}`,
  ]);
  // The address each opens is the page's place.
  const route = ui.parseRoute(hrefs[0].replace("&amp;", "&"));
  assert.deepEqual(ui.bundlePlaceOf(route, ui.managedPath(other)), {
    part: "notes/interviews",
    section: "deep",
  });
  assert.deepEqual(ui.documentLinkRoute(`ws/${other}#part:notes/a`), {
    kind: "doc",
    path: ui.managedPath(other),
    part: "notes/a",
  });
  // DG-201: a plain `ws/<id>` link (as a Markdown folder import leaves it) opens the document.
  assert.deepEqual(ui.documentLinkRoute(`ws/${other}`), {
    kind: "doc",
    path: ui.managedPath(other),
  });
  assert.equal(ui.documentLinkRoute("https://example.com/#part:notes/a"), null);
  assert.equal(ui.documentLinkRoute("ws/not-a-uuid"), null);
  assert.equal(ui.documentLinkRoute(`ws/${other}/x`), null);
  // Malformed and other links draw exactly as without the extension.
  const rest = [
    `[bad](ws/${other}#part:../x)`,
    `[web](https://example.com/)`,
    `[name](ws/not-a-uuid)`,
  ].join("\n\n");
  assert.equal(md(rest, [ui.documentLinksExtension]), md(rest));
  // The page preview has it: the topic's link of a bundle, and a plain document's.
  const linked = page(
    `# T\n\n[go](ws/${other}#section:scope)\n\n::part{path="notes/a"}\n---\ntitle: A\n---\nA.\n`,
  );
  assert.match(
    previewOf(linked),
    new RegExp(`href="#m/doc/${other}&amp;section=scope"`),
  );
});

// ── The list component ─────────────────────────────────────────────────────────────────────

test("the list marks parts added, removed or changed with the published Badge", () => {
  const entries = ui.bundleEntries(BUNDLE);
  const markup = themed(
    h(ui.BundlePartsList, {
      entries,
      selected: { part: null },
      onPick: () => {},
      marks: new Map([
        ["sources/survey", "added"],
        ["outputs/report", "removed"],
        ["notes/interviews", "changed"],
      ]),
      label: "Parts compared",
    }),
  );
  assert.match(markup, /aria-label="Parts compared"/);
  for (const [mark, words, title] of [
    ["added", "Added", "Customer survey"],
    ["removed", "Removed", "report"],
    ["changed", "Changed", "Interviews"],
  ]) {
    const badge = new RegExp(
      `>${title}</span><[^>]*data-slot="badge"[^>]*data-mark="${mark}"[^>]*>${words}<|>${title}</span><[^>]*data-mark="${mark}"[^>]*>${words}<`,
    );
    assert.match(markup, badge, mark);
  }
  assert.equal((markup.match(/data-mark=/g) ?? []).length, 3);
  // Without marks no badge; the list does not need the page (entries of its own work).
  const own = themed(
    h(ui.BundlePartsList, {
      entries: [
        { path: null, title: null, chapters: [] },
        { path: "notes/x", title: "X", chapters: [] },
      ],
      selected: { part: "notes/x" },
      onPick: () => {},
    }),
  );
  assert.ok(!own.includes("data-mark"));
  assert.match(own, />Topic</);
  assert.match(own, /aria-selected="true"[^>]*>[\s\S]*?>X</);
});

test("the list is the published Tree: tree items with levels, open folders", () => {
  const markup = themed(
    h(ui.BundlePartsList, {
      entries: ui.bundleEntries(BUNDLE),
      selected: { part: "notes/interviews", chapter: null },
      onPick: () => {},
    }),
  );
  assert.match(markup, /role="tree"/);
  const items = markup.match(/role="treeitem"/g) ?? [];
  assert.ok(items.length >= 8, `${items.length} rows`);
  // Folders and the selected part are open (their rows say so for assistive technology).
  assert.match(markup, /aria-expanded="true"[^>]*>[\s\S]*?>notes</);
  assert.match(markup, /aria-level="3"/);
});

test("chapter rows are keyed by their place in the heading tree, not by offset", () => {
  const entries = ui.bundleEntries(BUNDLE);
  const interviews = entries[2];
  const keys = [...ui.allChapters(interviews.chapters)].map((c) => [
    c.text,
    c.key,
  ]);
  assert.deepEqual(keys, [
    ["Findings", "0"],
    ["Detail without id", "0.0"],
    ["Deep", "0.0.0"],
  ]);
  assert.equal(ui.chapterAt(interviews, "0.0")?.text, "Detail without id");
  assert.equal(ui.chapterAt(interviews, "9"), null);
  // Typing above a chapter moves its offset and line, not its key.
  const typed = BUNDLE.replace("Topic words", "Topic words, and more words");
  const moved = ui.bundleEntries(typed)[2];
  const detail = ui.chapterAt(moved, "0.0");
  assert.equal(detail?.text, "Detail without id");
  assert.notEqual(detail?.offset, ui.chapterAt(interviews, "0.0")?.offset);
  // The list selects the row the shown chapter's current offset names, the same row before and
  // after typing (a pick carries the key).
  const picks = [];
  const list = (all, chapter) =>
    themed(
      h(ui.BundlePartsList, {
        entries: all,
        selected: { part: "notes/interviews", chapter: chapter.offset },
        onPick: (pick) => picks.push(pick),
      }),
    );
  const before = list(entries, ui.chapterAt(interviews, "0.0"));
  const after = list(ui.bundleEntries(typed), detail);
  for (const markup of [before, after])
    assert.match(
      markup,
      /aria-selected="true"[^>]*>[\s\S]*?>Detail without id</,
    );

  assert.match(after, /data-tree-id="chapter:notes\/interviews:0\.0"/);
  assert.equal(after, before);
});

test("the list picks on a row click and opens only on the chevron; an empty heading is named", () => {
  const markup = themed(
    h(ui.BundlePartsList, {
      entries: [
        { path: null, title: null, chapters: [] },
        {
          path: "notes/x",
          title: "X",
          chapters: [
            {
              offset: 30,
              line: 3,
              level: 1,
              text: "",
              id: null,
              key: "0",
              children: [],
            },
          ],
        },
      ],
      selected: { part: "notes/x" },
      onPick: () => {},
    }),
  );
  assert.match(markup, />Untitled section</);
  assert.equal(ui.BUNDLE_PARTS_LABELS.untitled, "Untitled section");
  assert.ok(!markup.includes(">\u2014<"));
});

test("following a link to a part of the same document keeps presenting; another opens fresh", () => {
  const other = uuid(1467);
  const click = (url) => {
    const route = ui.documentLinkRoute(url);
    const element = ui.documentLinksExtension.nodes.atlasDocumentLink(
      { type: "atlasDocumentLink", route },
      "go",
      "k",
    );
    let prevented = false;
    element.props.onClick({
      button: 0,
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.ok(prevented, url);
    return ui.parseRoute(window.location.hash);
  };
  // Presenting this document at a step: a link to one of its parts stays in the presentation.
  window.location.hash = ui.toHash({
    kind: "doc",
    path: PATH,
    present: true,
    step: 2,
    part: "sources/survey",
  });
  const same = click(`ws/${DOC}#part:notes/interviews/section:deep`);
  assert.equal(same.path, PATH);
  assert.equal(same.present, true);
  assert.equal(same.step, 2);
  assert.equal(same.part, "notes/interviews");
  assert.equal(same.section, "deep");
  // Its old chapter is dropped when the link names a part alone.
  window.location.hash = ui.toHash({
    kind: "doc",
    path: PATH,
    present: true,
    section: "scope",
  });
  const partOnly = click(`ws/${DOC}#part:outputs/report`);
  assert.equal(partOnly.present, true);
  assert.equal(partOnly.part, "outputs/report");
  assert.equal(partOnly.section, undefined);
  // Another document opens fresh: not presenting, no step.
  window.location.hash = ui.toHash({
    kind: "doc",
    path: PATH,
    present: true,
    step: 2,
  });
  const fresh = click(`ws/${other}#part:notes/a`);
  assert.equal(fresh.path, ui.managedPath(other));
  assert.equal(fresh.present, undefined);
  assert.equal(fresh.step, undefined);
  assert.equal(fresh.part, "notes/a");
  window.location.hash = "#home";
});
