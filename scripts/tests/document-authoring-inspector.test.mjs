/**
 * DG-139 step 7: the embed inspector. The model finds the directive at the caret, a restricted
 * target shows only "restricted", choosing a step rewrites only the `step` attribute as one
 * undo step, and the section renders for one directive, a restricted one and none.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}scripts/tests/helpers/document-authoring-inspector-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const A = uuid(801);
const REV = uuid(803);
const ref = `ws/${A}`;
const target = (title = "Shop") => ({
  documentId: A,
  kind: "diagram",
  title,
  revisionId: REV,
  publicationId: null,
});

/** Resolved references for every `ws/` directive of `body`. */
function refs(body, { status = "published", override } = {}) {
  const parsed = M.parseDocumentBody(body, M.documentBodyStart(body));
  const embeds = [];
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "ws") return;
    const restricted = status === "restricted";
    embeds.push({
      directive: index,
      name: directive.name,
      reference: directive.attributes.ref,
      status,
      ...(restricted ? {} : { target: target() }),
      ...(directive.container && override ? { override } : {}),
    });
  });
  return {
    view: "live",
    documentId: uuid(1),
    revisionId: uuid(2),
    publicationId: null,
    changedSinceApproval: 0,
    embeds,
  };
}
const at = (body, marker, delta = 0) => body.indexOf(marker) + delta;
const apply = (body, edit) =>
  body.slice(0, edit.start) + edit.text + body.slice(edit.end);

const DOC = [
  "# Title",
  "",
  `::diagram{ref=${ref} lens=visual}`,
  "",
  "Prose between.",
  "",
  `:::story{ref=${ref} step=st-abc}`,
  "Body of the override.",
  ":::",
  "",
].join("\n");

test("the directive at the caret: inside a leaf, on a block's opening line, between, at the edges", () => {
  const refsOf = refs(DOC);
  const leaf = `::diagram{ref=${ref} lens=visual}`;
  const start = DOC.indexOf(leaf);
  const inside = M.inspectAt(DOC, start + 10, refsOf);
  assert.equal(inside.directive, "diagram");
  assert.equal(inside.target.title, "Shop");
  assert.equal(inside.lens, "visual");
  // The boundaries count: before the first colon and after the closing brace.
  assert.equal(M.inspectAt(DOC, start, refsOf)?.directive, "diagram");
  assert.equal(
    M.inspectAt(DOC, start + leaf.length, refsOf)?.directive,
    "diagram",
  );
  assert.equal(M.inspectAt(DOC, start - 1, refsOf), null);
  assert.equal(M.inspectAt(DOC, start + leaf.length + 1, refsOf), null);
  // Prose between directives.
  assert.equal(M.inspectAt(DOC, at(DOC, "Prose between", 3), refsOf), null);
  // A block directive's opening line, not its body or its closing line.
  const block = at(DOC, ":::story");
  const opened = M.inspectAt(DOC, block + 12, refsOf);
  assert.equal(opened.directive, "story");
  assert.equal(opened.step, "st-abc");
  assert.equal(opened.override, "unchecked", "no server check, no claim");
  assert.equal(M.inspectAt(DOC, at(DOC, "Body of", 4), refsOf), null);
  assert.equal(M.inspectAt(DOC, DOC.lastIndexOf(":::") + 1, refsOf), null);
  assert.equal(M.inspectAt("# No directives here", 3, null), null);
  // No directive inside a fenced block.
  const fenced = "```\n::diagram{ref=" + ref + "}\n```\n";
  assert.equal(M.inspectAt(fenced, 8, refs(fenced)), null);
});

test("override state follows the server's check; a leaf has none", () => {
  const body = `:::story{ref=${ref} step=st-abc}\nx\n:::\n`;
  const changed = M.inspectAt(
    body,
    5,
    refs(body, { override: { sourceChanged: true } }),
  );
  assert.equal(changed.override, "source-changed");
  const same = M.inspectAt(
    body,
    5,
    refs(body, { override: { sourceChanged: false } }),
  );
  assert.equal(same.override, "current");
  assert.equal(
    M.inspectAt(DOC, DOC.indexOf("::diagram") + 4, refs(DOC)).override,
    "none",
  );
});

test("a catalog container and an unresolved container claim nothing about their source", () => {
  const catalog = `:::catalog{ref=catalog/pack/entry}\nx\n:::\n`;
  assert.equal(M.inspectAt(catalog, 5, null).override, "unchecked");
  const lost = `:::story{ref=${ref}}\nx\n:::\n`;
  assert.equal(M.inspectAt(lost, 5, null).override, "unchecked");
  const html = draw({
    editor: fakeEditor(lost, 5).editor,
    readOnly: false,
    references: null,
  });
  assert.doesNotMatch(html, /Override|Source unchanged|None/);
});

test("front matter, a :::internal opening line and CRLF text", () => {
  const front = `---\ntitle: x\n---\n\n::diagram{ref=${ref}}\n`;
  const at = front.indexOf("::diagram") + 4;
  assert.equal(M.inspectAt(front, at, refs(front)).target.title, "Shop");
  assert.equal(M.inspectAt(front, 6, refs(front)), null, "in front matter");
  const internal = `:::internal\n::diagram{ref=${ref}}\n:::\n`;
  assert.equal(M.inspectAt(internal, 4, refs(internal)), null);
  assert.equal(
    M.inspectAt(internal, internal.indexOf("::diagram") + 4, refs(internal))
      .directive,
    "diagram",
  );
  const crlf = `# T\r\n\r\n::story{ref=${ref} lens=visual}\r\n\r\nEnd\r\n`;
  const start = crlf.indexOf("::story");
  const line = `::story{ref=${ref} lens=visual}`;
  assert.equal(
    M.inspectAt(crlf, start + line.length, refs(crlf)).directive,
    "story",
  );
  assert.equal(M.inspectAt(crlf, start + line.length + 1, refs(crlf)), null);
  const edit = M.chooseStep(crlf, start + 3, "st-new");
  assert.equal(
    apply(crlf, edit),
    crlf.replace("lens=visual}", "lens=visual step=st-new}"),
  );
});

test("a step without a valid id is not choosable", () => {
  const body = `::story{ref=${ref}}\n`;
  const model = M.inspectAt(body, 4, refs(body), [
    { number: 1, id: "st-aaa", title: "A" },
    { number: 2, id: "bad id", title: "B" },
    { number: 3, title: "C" },
  ]);
  assert.deepEqual(
    model.steps.map((s) => s.choosable),
    [true, false, false],
  );
});

test("the open-source route names the target, in the embed's lens and the chosen step", () => {
  const steps = [
    { number: 1, id: "st-aaa", title: "One" },
    { number: 2, id: "st-abc", title: "Two" },
    { number: 3, title: "No id" },
  ];
  const body = `::story{ref=${ref} step=st-abc}\n`;
  const model = M.inspectAt(body, 4, refs(body), steps);
  assert.equal(model.route, `#m/doc/${A}&step=2`);
  assert.match(model.route, /step=2/);
  assert.deepEqual(
    model.steps.map((s) => [s.number, s.selected, s.choosable]),
    [
      [1, false, true],
      [2, true, true],
      [3, false, false],
    ],
  );
  const leaf = M.inspectAt(DOC, DOC.indexOf("::diagram") + 4, refs(DOC));
  assert.match(leaf.route, /lens=visual/);
  assert.equal(leaf.steps, null);
});

test("a restricted target is only 'restricted': no title, lens, steps, override or route", () => {
  const body = `:::story{ref=${ref} lens=visual step=st-abc}\nx\n:::\n`;
  const model = M.inspectAt(body, 5, refs(body, { status: "restricted" }), [
    { number: 1, id: "st-abc", title: "Secret step" },
  ]);
  assert.deepEqual(Object.keys(model).sort(), ["range", "restricted"]);
  assert.equal(model.restricted, true);
});

test("an unresolved or catalog directive shows no target", () => {
  const body = `::diagram{ref=${ref}}\n::catalog{ref=catalog/pack/entry}\n`;
  const none = M.inspectAt(body, 4, null);
  assert.equal(none.target, null);
  assert.equal(none.state, "unresolved");
  assert.equal(none.route, null);
  const catalog = M.inspectAt(body, body.indexOf("catalog") + 2, null);
  assert.equal(catalog.target.title, "catalog/pack/entry");
  assert.equal(catalog.route, null);
});

test("choosing a step rewrites only the step value", () => {
  const cases = [
    // [text, expected after choosing st-new]
    [`::story{ref=${ref} step=st-abc}`, `::story{ref=${ref} step=st-new}`],
    [`::story{ref=${ref} step="st-abc"}`, `::story{ref=${ref} step="st-new"}`],
    [
      `::story{step=st-abc ref=${ref} lens=visual caption="A  b"}`,
      `::story{step=st-new ref=${ref} lens=visual caption="A  b"}`,
    ],
    // Absent: added after the last attribute, spacing and quotes kept.
    [`::story{ref=${ref}}`, `::story{ref=${ref} step=st-new}`],
    [
      `::story{ref="${ref}"  lens=visual }`,
      `::story{ref="${ref}"  lens=visual step=st-new }`,
    ],
    [
      `:::story{ref=${ref} caption="x y"}`,
      `:::story{ref=${ref} caption="x y" step=st-new}`,
    ],
    [
      `::story{ref=${ref} step=""}`,
      `::story{ref=${ref} step=""}`.replace('""', '"st-new"'),
    ],
  ];
  for (const [before, after] of cases) {
    const body = `Intro\n\n${before}\n\nOutro\n`;
    const edit = M.chooseStep(body, body.indexOf("::story") + 3, "st-new");
    assert.ok(edit, before);
    assert.equal(apply(body, edit), `Intro\n\n${after}\n\nOutro\n`, before);
  }
  const body = `::story{ref=${ref}}\n`;
  assert.equal(M.chooseStep(body, 3, "not-a-step"), null);
  assert.equal(M.chooseStep(body, 3, "st-ab"), null);
  assert.equal(M.chooseStep("Prose only", 3, "st-new"), null);
  // Only a story takes a step.
  assert.equal(M.chooseStep(`::diagram{ref=${ref}}\n`, 3, "st-new"), null);
});

/** A document as a string with a caret and Monaco's undo-stop grouping. */
function fakeEditor(initial, caret) {
  const state = {
    text: initial,
    caret,
    group: null,
    undo: [],
    stops: 0,
    edits: 0,
    cursor: new Set(),
    content: new Set(),
  };
  const lineStarts = () => {
    const starts = [0];
    for (let i = 0; i < state.text.length; i++)
      if (state.text[i] === "\n") starts.push(i + 1);
    return starts;
  };
  const offsetAt = ({ lineNumber, column }) =>
    lineStarts()[lineNumber - 1] + column - 1;
  const positionAt = (offset) => {
    const starts = lineStarts();
    let line = starts.length;
    while (starts[line - 1] > offset) line--;
    return { lineNumber: line, column: offset - starts[line - 1] + 1 };
  };
  const on = (set) => (listener) => {
    set.add(listener);
    return { dispose: () => set.delete(listener) };
  };
  const editor = {
    getModel: () => ({
      getValue: () => state.text,
      getOffsetAt: offsetAt,
      getPositionAt: positionAt,
    }),
    getPosition: () => positionAt(state.caret),
    onDidChangeCursorPosition: on(state.cursor),
    onDidChangeModelContent: on(state.content),
    onDidChangeModel: on(new Set()),
    pushUndoStop() {
      state.stops += 1;
      if (state.group && state.group.before !== state.text)
        state.undo.push(state.group);
      state.group = null;
      return true;
    },
    executeEdits(_source, edits) {
      state.group ??= { before: state.text };
      for (const edit of edits) {
        const from = offsetAt({
          lineNumber: edit.range.startLineNumber,
          column: edit.range.startColumn,
        });
        const to = offsetAt({
          lineNumber: edit.range.endLineNumber,
          column: edit.range.endColumn,
        });
        state.text =
          state.text.slice(0, from) + edit.text + state.text.slice(to);
        state.edits += 1;
      }
      return true;
    },
  };
  const undo = () => {
    const group = state.undo.pop();
    if (group) state.text = group.before;
  };
  return { editor, state, undo };
}

/** A renderer with the story in memory and a figure for every request. */
function fakeRenderer() {
  const compiled = M.compileText(
    `diagram: "1"
title: Shop
nodes:
  - id: api
    title: Orders API
  - id: db
    title: Orders DB
flows:
  - api -> db: writes
story:
  steps:
    - title: Write
      id: st-abc
      targets: [api -> db]
    - title: Read
      id: st-def
      targets: [api]
`,
    { files: new Map(), catalog: new Map() },
  );
  const story = M.figureStory(compiled);
  return {
    render: () => new Promise(() => undefined),
    peek: (req) => ({
      url: `blob:${req.step ?? "diagram"}`,
      width: 320,
      height: 180,
    }),
    story: () => new Promise(() => undefined),
    peekStory: () => story,
    themeOf: () => "light",
    clear: () => undefined,
    size: () => 0,
  };
}

const draw = (props, renderer = fakeRenderer()) => {
  M.replaceFigureRenderer(renderer);
  try {
    return renderToStaticMarkup(h(M.DirectiveInspector, props));
  } finally {
    M.replaceFigureRenderer(null);
  }
};

test("the section applies a step choice through the editor as one undo step", () => {
  const body = `# T\n\n:::story{ref=${ref} lens=visual}\nbody\n:::\n`;
  const { editor, state, undo } = fakeEditor(
    body,
    body.indexOf(":::story") + 5,
  );
  const html = draw({ editor, readOnly: false, references: refs(body) });
  assert.match(html, /data-slot="document-embed-inspector"/);
  assert.match(html, />Shop</);
  assert.match(html, /visual/);
  // Both steps, each with DG-138's thumbnail.
  assert.match(html, /blob:st-abc/);
  assert.match(html, /blob:st-def/);
  assert.match(html, /Write/);
  assert.match(html, /Read/);
  assert.match(html, /Open source/);
  assert.doesNotMatch(html, / disabled=""/);

  const shown = M.inspectAt(state.text, state.caret, refs(body));
  assert.equal(
    M.applyStep(editor, "st-def", {
      start: shown.range[0],
      reference: shown.reference,
    }),
    true,
  );
  assert.equal(state.edits, 1, "one edit");
  assert.equal(
    state.text,
    body.replace("lens=visual}", "lens=visual step=st-def}"),
  );
  assert.equal(state.stops, 2, "one group of undo stops");
  assert.equal(state.undo.length, 1, "one undo step");
  undo();
  assert.equal(state.text, body, "one undo reverts it");
});

test("applyStep does nothing when the caret is no longer in the directive that was shown", () => {
  const body = `::story{ref=${ref}}\n\nProse.\n\n::story{ref=${ref} lens=visual}\n`;
  const { editor, state } = fakeEditor(body, 4);
  const shown = M.inspectAt(body, 4, refs(body));
  // The caret moved to prose, to another directive, or the shown one's ref changed.
  for (const caret of [
    body.indexOf("Prose") + 2,
    body.lastIndexOf("::story") + 4,
  ]) {
    state.caret = caret;
    assert.equal(
      M.applyStep(editor, "st-new", {
        start: shown.range[0],
        reference: shown.reference,
      }),
      false,
    );
  }
  state.caret = 4;
  assert.equal(
    M.applyStep(editor, "st-new", {
      start: shown.range[0],
      reference: "ws/other",
    }),
    false,
  );
  assert.equal(state.text, body);
  assert.equal(state.edits, 0);
  assert.equal(state.stops, 0);
});

test("a read-only editor shows the same information with the step buttons disabled", () => {
  const body = `::story{ref=${ref}}\n`;
  const { editor } = fakeEditor(body, 4);
  const writable = draw({ editor, readOnly: false, references: refs(body) });
  const locked = draw({ editor, readOnly: true, references: refs(body) });
  assert.doesNotMatch(writable, / (data-)?disabled=""/);
  assert.equal((locked.match(/ disabled=""/g) ?? []).length, 2);
  // Each disabled step also carries the group's `data-disabled` mark.
  assert.equal((locked.match(/ data-disabled=""/g) ?? []).length, 2);
  assert.equal(
    locked.replace(/ (data-)?disabled=""/g, ""),
    writable,
    "same information",
  );
});

test("DG-145: an attached image offers promote in a shared original, never in a private copy or draft", () => {
  const body = `# T\n\n![Logo](asset:${uuid(805)})\n`;
  const { editor } = fakeEditor(body, body.indexOf("Logo"));
  const props = {
    editor,
    readOnly: false,
    references: null,
    documentId: uuid(806),
  };
  const original = draw(props);
  const copy = draw({ ...props, promotable: false });
  for (const html of [original, copy]) {
    assert.match(html, /data-slot="document-image-inspector"/);
    assert.match(html, />Logo</);
  }
  assert.match(original, />Promote to Image asset</);
  assert.doesNotMatch(copy, /Promote/);
});

test("a restricted directive renders only the word restricted; no directive renders nothing", () => {
  const body = `::story{ref=${ref} lens=visual step=st-abc}\n`;
  const { editor } = fakeEditor(body, 4);
  const renderer = fakeRenderer();
  const calls = { story: 0, peek: 0, peekStory: 0, render: 0 };
  for (const name of Object.keys(calls)) {
    const original = renderer[name];
    renderer[name] = (...args) => {
      calls[name] += 1;
      return original(...args);
    };
  }
  const html = draw(
    {
      editor,
      readOnly: false,
      references: refs(body, { status: "restricted" }),
    },
    renderer,
  );
  assert.deepEqual(
    calls,
    { story: 0, peek: 0, peekStory: 0, render: 0 },
    "a restricted target reads no story and draws no figure",
  );
  assert.match(html, /restricted/);
  for (const secret of [
    "Shop",
    "visual",
    "Write",
    "Read",
    "st-abc",
    "Open source",
    "Lens",
    "Override",
  ])
    assert.ok(!html.includes(secret), secret);
  const prose = fakeEditor("Just prose.\n", 3).editor;
  assert.equal(draw({ editor: prose, readOnly: false, references: null }), "");
});

test("the section is one lazily loaded element in the side panel", () => {
  const read = (path) => readFileSync(`${root}${path}`, "utf8");
  const workspace = read("src/managed/markdown-document-workspace.tsx");
  assert.equal(workspace.split("<LazyDirectiveInspector").length, 2);
  assert.equal(workspace.split("lazy-directive-inspector").length, 2);
  // DG-145: only a shared original (no copy lineage) offers promote, as the server requires.
  assert.match(
    workspace,
    /promotable=\{\s*shown\?\.document\.visibility === "shared" &&\s*shown\.document\.lineage === null\s*\}/,
  );
  const lazy = read("src/managed/authoring/lazy-directive-inspector.tsx");
  assert.match(
    lazy,
    /lazy\(\(\) => import\("\.\/directive-inspector-entry"\)\)/,
  );
  assert.doesNotMatch(lazy, /^import .*directive-inspector-entry/m);
  const section = read("src/managed/authoring/directive-inspector.tsx");
  assert.doesNotMatch(section, /markdownTextActions|setText|document-store/);
});
