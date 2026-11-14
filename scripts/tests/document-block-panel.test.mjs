/**
 * DG-193: the block handle's menu and the Block panel, in the engine and in the source.
 *
 * - Every control the Block panel draws, followed through its forms across files, is a
 *   published `@elabs-ai/components-ui` control: no raw `<input>`, `<select>`, `<textarea>` or
 *   `<button>`, and no component from another library.
 * - A panel edit saves the same Markdown as the same edit made in Source mode.
 * - Turn into offers only the block's own family and keeps its content.
 * - Duplicate (Cmd+D) and Delete (Cmd+Backspace) are one undo step each.
 * - The panel stays on its block while the document changes around it and closes with it.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active pack's illustration icon set (`icons.sets[].illustration`), whose names an icon
// attribute takes.
const ICON_SET = loadOrganizationPack({ root }).manifest.icons.sets.find(
  (set) => set.illustration,
)?.name;
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

// ── Brand-ui only: the panel's JSX, followed across files ───────────────────────────────

/** The packages whose components the panel may draw. */
const ALLOWED_PACKAGES = new Set(["@elabs-ai/components-ui", "lucide-react"]);
/** The published flow package, through its local seam (the Inspector's chrome). */
const ALLOWED_SEAMS = new Set(["src/compat/flow/index.ts"]);
/** Raw form controls the panel must not draw. */
const RAW_CONTROLS = new Set(["input", "select", "textarea", "button"]);

function resolveModule(from, specifier, exists) {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    `${base}/index.tsx`,
    `${base}/index.ts`,
  ])
    if (candidate !== base && exists(candidate)) return candidate;
  return exists(base) ? base : null;
}

/**
 * The problems in the JSX drawn by `start` (a function of `file`) and every component it
 * draws, followed into same-file functions and relative imports. `read` and `exists` let a
 * test check made-up files.
 */
function rawControls(
  file,
  start,
  { read = (f) => readFileSync(f, "utf8"), exists = existsSync } = {},
) {
  const problems = [];
  const seen = new Set();
  const parsed = new Map();
  const parse = (path) => {
    if (!parsed.has(path)) {
      const source = ts.createSourceFile(
        path,
        read(path),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const imports = new Map();
      const functions = new Map();
      for (const statement of source.statements) {
        if (ts.isImportDeclaration(statement)) {
          const from = statement.moduleSpecifier.text;
          const bindings = statement.importClause?.namedBindings;
          if (bindings && ts.isNamedImports(bindings))
            for (const element of bindings.elements)
              imports.set(element.name.text, {
                from,
                name: (element.propertyName ?? element.name).text,
              });
        } else if (ts.isFunctionDeclaration(statement) && statement.name)
          functions.set(statement.name.text, statement);
        else if (ts.isVariableStatement(statement))
          for (const declaration of statement.declarationList.declarations)
            if (ts.isIdentifier(declaration.name) && declaration.initializer)
              functions.set(declaration.name.text, declaration.initializer);
      }
      parsed.set(path, { imports, functions });
    }
    return parsed.get(path);
  };
  const visit = (path, name) => {
    const key = `${path}#${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    const { imports, functions } = parse(path);
    const body = functions.get(name);
    if (!body) {
      problems.push(`${path}: no function ${name}`);
      return;
    }
    const tag = (node) => {
      const tagName =
        ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
          ? node.tagName
          : null;
      if (tagName) {
        const text = tagName.getText();
        const head = text.split(".")[0];
        if (/^[a-z]/.test(text)) {
          if (RAW_CONTROLS.has(text))
            problems.push(`${path}: ${name} draws a raw <${text}>`);
        } else if (functions.has(head)) visit(path, head);
        else if (imports.has(head)) {
          const { from, name: imported } = imports.get(head);
          if (ALLOWED_PACKAGES.has(from)) {
            // A published control.
          } else if (from.startsWith(".")) {
            const target = resolveModule(path, from, exists);
            const relative = target?.slice(root.length);
            if (!target) problems.push(`${path}: cannot resolve ${from}`);
            else if (!ALLOWED_SEAMS.has(relative)) visit(target, imported);
          } else problems.push(`${path}: ${name} draws <${text}> from ${from}`);
        } else problems.push(`${path}: ${name} draws an unknown <${text}>`);
      }
      ts.forEachChild(node, tag);
    };
    tag(body);
  };
  visit(file, start);
  return problems;
}

test("the checker flags a raw control and a control from another library", () => {
  const files = {
    "/x/panel.tsx": [
      'import { Input } from "@elabs-ai/components-ui";',
      'import { Form } from "./form";',
      "export function Panel() { return <div><Input /><Form /></div>; }",
    ].join("\n"),
    "/x/form.tsx": [
      'import { Switch } from "@radix-ui/react-switch";',
      "function Row() { return <input />; }",
      "export function Form() { return <><Row /><Switch /></>; }",
    ].join("\n"),
  };
  const problems = rawControls("/x/panel.tsx", "Panel", {
    read: (path) => files[path],
    exists: (path) => path in files,
  });
  assert.deepEqual(problems, [
    "/x/form.tsx: Row draws a raw <input>",
    "/x/form.tsx: Form draws <Switch> from @radix-ui/react-switch",
  ]);
});

test("every control of the Block panel and its forms is a brand-ui control", () => {
  const panel = `${root}src/document-editor/block-panel.tsx`;
  assert.deepEqual(rawControls(panel, "BlockPanel"), []);
  // The walk reached every form the panel shows.
  const source = readFileSync(panel, "utf8");
  for (const form of ["WhitepaperForm", "DecorationForm", "BrandBlockForm"])
    assert.match(source, new RegExp(`<${form}\\b`), form);
});

// ── The engine ──────────────────────────────────────────────────────────────────────────

let window;
let engine;
let writeBack;
let blocks;
let moves;
let turn;
let host;
let panel;
let wp;
let prose;
let history;
let heading;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  writeBack = await load("src/document-editor/engine/write-back.ts");
  blocks = await load("src/document-editor/engine/blocks.ts");
  moves = await load("src/document-editor/engine/block-moves.ts");
  turn = await load("src/document-editor/engine/turn-into.ts");
  host = await load("src/document-editor/block-host.ts");
  panel = await load("src/document-editor/block-panel.tsx");
  wp = await load("src/document-editor/engine/whitepaper.ts");
  prose = await import("@milkdown/kit/prose/state");
  history = await import("@milkdown/kit/prose/history");
  heading = await load("src/document-editor/engine/heading-ids.ts");
});

after(() => window?.close());

async function open(markdown, withHost = false) {
  const { $prose } = await import("@milkdown/kit/utils");
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({
    root: el,
    defaultValue: markdown,
    plugins: withHost ? [$prose(() => host.blockHostPlugin())] : [],
  });
}

/** The position of the first directive block named `name` (the `index`th). */
function blockPos(handle, name, index = 0) {
  const found = [];
  handle.view().state.doc.descendants((node, pos) => {
    if (
      ["atlas_container", "atlas_leaf", "atlas_block"].includes(
        node.type.name,
      ) &&
      node.attrs.name === name
    )
      found.push(pos);
  });
  assert.ok(found.length > index, `a ${name} block`);
  return found[index];
}

const saved = (handle, text) =>
  writeBack.mergeWriteBack(text, handle.markdown(), {
    blocksOf: blocks.blocksOf,
    normalize: handle.normalize,
  });

// A changed top-level block is written in the editor's spelling (DG-158, `write-back.ts`), as
// after any visual edit; the blocks here are spelled that way, so the two edits must agree byte
// for byte.
const DOC = [
  "# Paper {#s-top}",
  "",
  ':::band{tone="dark" page="true"}',
  "## In a band {#s-band}",
  "",
  "Band text with **bold**.",
  ":::",
  "",
  ':::features{columns="2"}',
  `:::feature{icon="${ICON_SET}/rocket" title="Fast"}`,
  "Quick to start.",
  ":::",
  "",
  ':::feature{title="Safe"}',
  "Governed.",
  ":::",
  ":::",
  "",
  ':::hero{title="Big" subtitle="Small"}',
  "Hero body.",
  ":::",
  "",
  "Last line.",
  "",
].join("\n");

test("a panel edit saves the same Markdown as the same edit in Source mode", async () => {
  const cases = [
    {
      what: "a band's colour",
      name: "band",
      next: (node) => ({
        attributes: wp.withAttribute(node.attrs.attributes, "tone", "light"),
      }),
      source: (text) =>
        text.replace(':::band{tone="dark"', ':::band{tone="light"'),
    },
    {
      what: "a band's text size (a new key, written last)",
      name: "band",
      next: (node) => ({
        attributes: wp.withAttribute(node.attrs.attributes, "size", "large"),
      }),
      source: (text) =>
        text.replace('page="true"}', 'page="true" size="large"}'),
    },
    {
      what: "a band's page key removed",
      name: "band",
      next: (node) => ({
        attributes: wp.withAttribute(node.attrs.attributes, "page", ""),
      }),
      source: (text) => text.replace(' page="true"', ""),
    },
    {
      what: "a feature's heading",
      name: "feature",
      next: (node) => ({
        attributes: wp.withAttribute(node.attrs.attributes, "title", "Quick"),
      }),
      source: (text) => text.replace('title="Fast"', 'title="Quick"'),
    },
    {
      what: "a hero's subtitle and body",
      name: "hero",
      next: (node) => ({
        attributes: { ...node.attrs.attributes, subtitle: "Smaller" },
        body: "Hero body, longer.",
      }),
      source: (text) =>
        text
          .replace('subtitle="Small"', 'subtitle="Smaller"')
          .replace("Hero body.", "Hero body, longer."),
    },
  ];
  for (const { what, name, next, source } of cases) {
    const handle = await open(DOC);
    const view = handle.view();
    const pos = blockPos(handle, name);
    const tr = panel.blockPanelChange(
      view.state,
      pos,
      next(view.state.doc.nodeAt(pos)),
    );
    assert.ok(tr, what);
    view.dispatch(tr);
    const expected = source(DOC);
    assert.notEqual(expected, DOC, `${what}: the source edit changes the text`);
    assert.equal(saved(handle, DOC), expected, what);
    await handle.destroy();
    // The source edit, opened in the editor, saves as itself.
    const again = await open(expected);
    assert.equal(saved(again, expected), expected, `${what}: round trip`);
    await again.destroy();
  }
});

test("Turn into on a band offers only band variants and keeps the content", async () => {
  const handle = await open(DOC);
  const view = handle.view();
  const pos = blockPos(handle, "band");
  const choices = turn.turnIntoChoices(view.state.doc.nodeAt(pos), 1);
  assert.deepEqual(
    choices.map((c) => [c.id, c.label, c.current]),
    [
      ["band", "Dark band", true],
      ["band-teal", "Teal band", false],
      ["band-light", "Light band", false],
    ],
  );
  const tr = turn.turnInto(view.state, pos, "band-light");
  assert.ok(tr);
  view.dispatch(tr);
  assert.equal(
    saved(handle, DOC),
    DOC.replace(':::band{tone="dark"', ':::band{tone="light"'),
  );
  // Another family's variant is refused.
  assert.equal(turn.turnInto(view.state, pos, "quote-dark"), null);
  assert.equal(turn.turnInto(view.state, pos, "features-list"), null);
  // A feature grid turns into a list: only its own keys change.
  const grid = blockPos(handle, "features");
  assert.deepEqual(
    turn.turnIntoChoices(view.state.doc.nodeAt(grid), 1).map((c) => c.id),
    ["features", "features-list"],
  );
  view.dispatch(turn.turnInto(view.state, grid, "features-list"));
  assert.match(
    handle.markdown(),
    /:::features\{layout="list"\}\n:::feature\{icon/,
  );
  await handle.destroy();
});

test("Turn into: a block of one variant has none, a top-level-only variant only at the top", async () => {
  const text = [
    `:::callout{icon="${ICON_SET}/ai" tone="teal"}`,
    "Note.",
    ":::",
    "",
    ":::columns",
    ":::column",
    ':::quote{by="Ada"}',
    "Nested.",
    ":::",
    ":::",
    "",
    ":::column",
    "Right",
    ":::",
    ":::",
    "",
  ].join("\n");
  const handle = await open(text);
  const view = handle.view();
  const callout = blockPos(handle, "callout");
  assert.deepEqual(turn.turnIntoChoices(view.state.doc.nodeAt(callout), 1), []);
  const quote = blockPos(handle, "quote");
  const depth = view.state.doc.resolve(quote).depth + 1;
  assert.ok(depth > 1, "the quote is nested");
  assert.deepEqual(
    turn.turnIntoChoices(view.state.doc.nodeAt(quote), depth).map((c) => c.id),
    ["quote"],
    "no dark-band quote inside a column",
  );
  assert.equal(turn.turnInto(view.state, quote, "quote-dark"), null);
  await handle.destroy();
});

/** Presses a key on the editor as the browser would (Cmd on a Mac, Ctrl elsewhere). */
function press(view, key) {
  const mac = /Mac|iP(hone|[oa]d)/.test(globalThis.navigator?.platform ?? "");
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    metaKey: mac,
    ctrlKey: !mac,
  });
  return view.someProp("handleKeyDown", (f) => f(view, event)) === true;
}

test("Cmd+D duplicates the selected block and one undo removes the copy", async () => {
  const handle = await open(DOC);
  const view = handle.view();
  const before = handle.markdown();
  const feature = blockPos(handle, "feature");
  view.dispatch(moves.selectBlockAt(view.state, feature));
  assert.equal(press(view, "d"), true, "the key is handled");
  const twice = handle.markdown();
  assert.equal(
    (
      twice.match(
        new RegExp(
          `:::feature\\{icon="${ICON_SET}/rocket" title="Fast"\\}\\nQuick to start\\.\\n:::`,
          "g",
        ),
      ) ?? []
    ).length,
    2,
    twice,
  );
  // The copy is selected, right after the original.
  assert.equal(
    view.state.selection.from,
    feature + view.state.doc.nodeAt(feature).nodeSize,
  );
  history.undo(view.state, view.dispatch);
  assert.equal(handle.markdown(), before);
  await handle.destroy();
});

test("a duplicated last feature saves as the Source edit would, with no blank line before the closing fence", async () => {
  // The features block is written with equal fences, which the Markdown parser reads as pieces:
  // the copy is a new piece, and the save still parts the pieces as the serializer did.
  const handle = await open(DOC);
  const view = handle.view();
  view.dispatch(
    moves.selectBlockAt(view.state, blockPos(handle, "feature", 1)),
  );
  view.dispatch(moves.duplicateBlock(view.state));
  const safe = ':::feature{title="Safe"}\nGoverned.\n:::';
  assert.equal(saved(handle, DOC), DOC.replace(safe, `${safe}\n\n${safe}`));
  await handle.destroy();
});

test("a duplicated block drops its heading ids, so the copy does not repeat them", async () => {
  const handle = await open(DOC);
  const view = handle.view();
  view.dispatch(moves.selectBlockAt(view.state, blockPos(handle, "band")));
  view.dispatch(moves.duplicateBlock(view.state));
  const out = handle.markdown();
  assert.equal((out.match(/\{#s-band\}/g) ?? []).length, 1, out);
  assert.equal((out.match(/## In a band/g) ?? []).length, 2, out);
  await handle.destroy();
});

test("Cmd+Backspace deletes the selected block in one undo step, and not text", async () => {
  const handle = await open(DOC);
  const view = handle.view();
  const before = handle.markdown();
  view.dispatch(moves.selectBlockAt(view.state, blockPos(handle, "hero")));
  assert.equal(press(view, "Backspace"), true);
  assert.doesNotMatch(handle.markdown(), /:::hero/);
  assert.match(handle.markdown(), /Last line\./);
  history.undo(view.state, view.dispatch);
  assert.equal(handle.markdown(), before);
  // The menu's Delete is the same one step.
  view.dispatch(moves.selectBlockAt(view.state, blockPos(handle, "band")));
  view.dispatch(moves.deleteBlock(view.state));
  assert.doesNotMatch(handle.markdown(), /:::band/);
  history.undo(view.state, view.dispatch);
  assert.equal(handle.markdown(), before);
  // With a caret in text the key is not a block delete.
  const text = view.state.doc.textBetween(0, view.state.doc.content.size);
  assert.ok(text.includes("Last line."));
  let at = null;
  view.state.doc.descendants((node, pos) => {
    if (at === null && node.isText && node.text.includes("Last line"))
      at = pos + 4;
  });
  view.dispatch(
    view.state.tr.setSelection(prose.TextSelection.create(view.state.doc, at)),
  );
  press(view, "Backspace");
  assert.match(handle.markdown(), /:::hero/, "the blocks stay");
  await handle.destroy();
});

test("the panel stays on its block as the text changes and closes when the block goes", async () => {
  const handle = await open(DOC, true);
  const view = handle.view();
  assert.equal(host.hasBlockPanel(view.state), true);
  const pos = blockPos(handle, "feature", 1);
  view.dispatch(host.setPanelBlock(view.state, pos));
  assert.equal(host.panelBlockPos(view.state), pos);
  // Typing before the block moves it; the panel follows.
  view.dispatch(view.state.tr.insertText("Wide ", 3));
  assert.equal(host.panelBlockPos(view.state), pos + 5);
  assert.equal(
    view.state.doc.nodeAt(host.panelBlockPos(view.state)).attrs.attributes
      .title,
    "Safe",
  );
  // Its Content tab edits the heading; Appearance and Layout are not offered to a feature.
  const plan = panel.blockPanelPlan(
    view.state.doc.nodeAt(host.panelBlockPos(view.state)),
    (name) => (name === "feature" ? ["icon", "title"] : []),
  );
  assert.deepEqual(panel.blockPanelTabsOf(plan), ["content"]);
  // Deleting the block closes the panel.
  view.dispatch(
    moves.selectBlockAt(view.state, host.panelBlockPos(view.state)),
  );
  view.dispatch(moves.deleteBlock(view.state));
  assert.equal(host.panelBlockPos(view.state), null);
  await handle.destroy();
  // A surface without the host has no panel.
  const plain = await open(DOC);
  assert.equal(host.hasBlockPanel(plain.view().state), false);
  await plain.destroy();
});

test("the panel stays on a hero and a band as their own fields change them", async () => {
  const handle = await open(DOC, true);
  const view = handle.view();
  // A hero is an atom: a change of its fields replaces the whole node.
  const hero = blockPos(handle, "hero");
  view.dispatch(host.setPanelBlock(view.state, hero));
  for (const subtitle of ["S", "Sm", "Smaller"]) {
    view.dispatch(
      panel.blockPanelChange(view.state, hero, {
        attributes: {
          ...view.state.doc.nodeAt(hero).attrs.attributes,
          subtitle,
        },
        body: "Hero body.",
      }),
    );
    assert.equal(host.panelBlockPos(view.state), hero, `after "${subtitle}"`);
  }
  assert.match(handle.markdown(), /subtitle="Smaller"/);
  // A band's colour, and a Turn into, keep it on the band.
  const band = blockPos(handle, "band");
  view.dispatch(host.setPanelBlock(view.state, band));
  view.dispatch(
    panel.blockPanelChange(view.state, band, {
      attributes: wp.withAttribute(
        view.state.doc.nodeAt(band).attrs.attributes,
        "tone",
        "teal",
      ),
    }),
  );
  assert.equal(host.panelBlockPos(view.state), band);
  view.dispatch(turn.turnInto(view.state, band, "band-light"));
  assert.equal(host.panelBlockPos(view.state), band);
  // A copy right after it leaves the panel on the band.
  view.dispatch(moves.selectBlockAt(view.state, band));
  view.dispatch(moves.duplicateBlock(view.state));
  assert.equal(host.panelBlockPos(view.state), band);
  await handle.destroy();
});

test("the panel stays on its block when the text changes from outside, around it", async () => {
  // A changed `value` the editor did not make (a Source edit, a restored revision) replaces
  // its whole document: every position maps as deleted, yet the band is still there. A save
  // that only adds heading ids does not replace: it sets them in place (DG-191).
  const plain = DOC.replace("## In a band {#s-band}", "## In a band");
  const handle = await open(plain, true);
  const view = handle.view();
  view.dispatch(host.setPanelBlock(view.state, blockPos(handle, "band")));
  // A paragraph added before it moves it; the panel follows.
  const moved = plain.replace(
    "# Paper {#s-top}",
    "# Paper {#s-top}\n\nNew first line.",
  );
  handle.replace(moved);
  assert.equal(host.panelBlockPos(view.state), blockPos(handle, "band"));
  // A heading id given back by a save, set in place, leaves it where it is.
  const ids = heading.headingIdRewrite(
    handle.parse(moved),
    handle.parse(moved.replace("## In a band", "## In a band {#s-new}")),
  );
  assert.ok(ids);
  view.dispatch(heading.setHeadingIds(view.state, ids));
  assert.equal(host.panelBlockPos(view.state), blockPos(handle, "band"));
  // On the second feature, a change inside the first leaves it in place.
  view.dispatch(host.setPanelBlock(view.state, blockPos(handle, "feature", 1)));
  handle.replace(plain.replace("Quick to start.", "Quick to start, and more."));
  assert.equal(host.panelBlockPos(view.state), blockPos(handle, "feature", 1));
  // Its own settings changed from outside, or the block gone: the panel closes.
  handle.replace(plain.replace('title="Safe"', 'title="Safer"'));
  assert.equal(host.panelBlockPos(view.state), null);
  view.dispatch(host.setPanelBlock(view.state, blockPos(handle, "band")));
  handle.replace(plain.replace(/:::band[^]*?\n:::\n\n/, ""));
  assert.equal(host.panelBlockPos(view.state), null);
  await handle.destroy();
});

test("the panel's tabs: a band's colour under Appearance, its page under Layout", async () => {
  const handle = await open(DOC);
  const node = handle.view().state.doc.nodeAt(blockPos(handle, "band"));
  const plan = panel.blockPanelPlan(node, () => ["tone", "page", "size"]);
  assert.deepEqual(plan.tabs, {
    appearance: ["tone", "size"],
    layout: ["page"],
  });
  assert.deepEqual(panel.blockPanelTabsOf(plan), ["appearance", "layout"]);
  const hero = panel.blockPanelPlan(
    handle.view().state.doc.nodeAt(blockPos(handle, "hero")),
    () => [],
  );
  assert.deepEqual(hero.tabs, { content: ["text", "body"] });
  await handle.destroy();
});

test("a band's background picture is set under Appearance, with the grammar's own keys", async () => {
  // Walk (blockPanelWalk): DG-249's band `image` fell to a Content tab the band never had.
  const { directiveSpecOf } = await load(
    "server/managed/document-references.mjs",
  );
  const handle = await open(DOC);
  const node = handle.view().state.doc.nodeAt(blockPos(handle, "band"));
  const plan = panel.blockPanelPlan(
    node,
    (name) => directiveSpecOf(name)?.keys ?? [],
  );
  assert.deepEqual(plan.tabs, {
    appearance: ["tone", "size", "image"],
    layout: ["page"],
  });
  assert.deepEqual(panel.blockPanelTabsOf(plan), ["appearance", "layout"]);
  await handle.destroy();
});

test("the floating toolbar's block tools gain Duplicate (Cmd+D) beside Delete", async () => {
  const tools = await load("src/document-editor/document-tools.tsx");
  const group = tools.documentToolGroups().find((g) => g.id === "block");
  assert.ok(group?.floating, "the block group is the floating toolbar's");
  const ids = group.tools.map((t) => t.id);
  assert.ok(
    ids.indexOf("duplicate-block") !== -1 &&
      ids.indexOf("duplicate-block") === ids.indexOf("delete-block") - 1,
    ids.join(","),
  );
  const duplicate = group.tools.find((t) => t.id === "duplicate-block");
  assert.equal(duplicate.shortcut, "Mod-d");
  const handle = await open(DOC);
  const view = handle.view();
  const ctx = () => ({
    handle,
    state: view.state,
    readOnly: false,
    openLink: () => {},
    insertPicture: () => {},
    insertReference: () => {},
    openMedia: () => {},
  });
  assert.equal(duplicate.isShown(ctx()), false, "not with a text caret");
  view.dispatch(moves.selectBlockAt(view.state, blockPos(handle, "hero")));
  assert.equal(duplicate.isEnabled(ctx()), true);
  duplicate.run(ctx());
  assert.equal((handle.markdown().match(/:::hero/g) ?? []).length, 2);
  await handle.destroy();
});
