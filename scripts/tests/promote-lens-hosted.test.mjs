/**
 * DG-111 step 4: "Promote lens to marketecture diagram" for a hosted document. The promotion is
 * local mode's own (`promoteLens`); only the write differs. For every architecture example of
 * the frozen corpus (scripts/fixtures/kind-baseline/corpus):
 *
 * - the hosted create call carries `promoteLens`'s text byte for byte, and that text is local
 *   mode's with only the source's name changed (`ws/<document ID>` for the workspace path);
 * - its dependency selections pin the tiles' one reference to the source's head revision, and
 *   the drill-in resolves through that pin as a render snapshot hands it back, with zero issues;
 * - the new document goes in the source's folder when the source is editable for this session,
 *   otherwise in Personal.
 */
import assert from "node:assert/strict";
import {
  BASE_KIND_CORPUS,
  layeredCorpus,
} from "./helpers/dialect-fixtures.mjs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { folder, managedSession } from "./helpers/managed-ui-fixtures.mjs";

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
globalThis.document ??= new Proxy(
  {
    activeElement: null,
    documentElement: {
      getAttribute: () => null,
      setAttribute() {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      style: {},
    },
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
  },
  {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === "createElement"
          ? () => ({ style: {}, setAttribute() {}, appendChild() {} })
          : () => (/All$|ByTagName$/.test(String(key)) ? [] : null),
  },
);
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/promote-hosted-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const corpus = layeredCorpus();
const read = (path) => readFileSync(join(corpus, path), "utf8");
/** Every corpus file, as the resolver's file snapshot (`components/…`, `examples/…`). */
const files = new Map();
const visit = (rel) => {
  for (const entry of readdirSync(join(corpus, rel), { withFileTypes: true })) {
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) visit(path);
    else if (path.endsWith(".yaml"))
      files.set(path, { text: read(path), mtime: 1 });
  }
};
for (const top of readdirSync(corpus)) visit(top);
const examples = [...files.keys()].filter((path) =>
  path.startsWith("examples/"),
);
const catalog = ui.bundledCatalog();
const describe = (i) =>
  `${i.code} @ ${i.range?.start.line}:${i.range?.start.col} ${i.message}`;

const SOURCE_ID = "0b8f5c2e-3d4a-4f6b-9c1d-2e3f4a5b6c7d";
const HEAD_ID = "5d6e7f80-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
const NEW_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const personal = folder({ name: "Personal" });
const team = folder({ name: "Team" });
const writer = managedSession({
  "document.write": { allowed: true, reason: "allowed" },
});
const reader = managedSession({
  "document.write": { allowed: false, reason: "forbidden" },
});
const noCreate = managedSession({
  "document.create": { allowed: false, reason: "read-only" },
});

/** The page's published state for a hosted source showing `text` as its head revision. */
function shownFor(text, session, { headText = text, title = "Source" } = {}) {
  const document = {
    id: SOURCE_ID,
    folderId: team.id,
    title,
    kind: "diagram",
    visibility: "shared",
    ownerId: "owner",
    headRevisionId: HEAD_ID,
    publicationId: null,
    lineage: null,
    deletedAt: null,
    version: "4",
  };
  return {
    path: ui.managedPath(SOURCE_ID),
    document,
    head: { id: HEAD_ID, documentId: SOURCE_ID, yaml: headText, valid: true },
    permissions: ui.documentPermissions(session, document),
    settled: true,
  };
}

/** A fake server: records each create input, answers with a new document. */
function recordCreates() {
  const sent = [];
  ui.configureManaged({
    client: {
      createDocument: async (input) => {
        sent.push(structuredClone(input));
        return { id: NEW_ID };
      },
    },
  });
  return sent;
}

function personalReady(ready = true) {
  ui.managedNavStore.set({
    ...ui.managedNavStore.get(),
    personal: ready
      ? {
          status: "ready",
          error: null,
          area: {
            status: "ready",
            root: personal,
            folders: [],
            cursor: null,
            createFolder: async () => personal,
          },
        }
      : { status: "idle", error: null, area: null },
  });
}

/** Promote `path` through `target`, as the control does. */
function promote(path, target) {
  const checked = ui.checkText(read(path), ui.ICON_NAMES, { catalog, files });
  const components = ui.buildComponentTable(checked.ast, files, {
    catalog,
    iconNames: ui.ICON_NAMES,
  });
  const { lens } = ui.resolveVisual(checked.ast, { catalog, components });
  assert.ok(lens, `${path}: has a visual lens`);
  const result = ui.promoteLens(
    {
      lens,
      sourcePath: target.sourcePath,
      title: target.title,
      description: checked.ast.description,
    },
    ui.ICON_NAMES,
  );
  assert.ok(result, `${path}: promoted`);
  return { ast: checked.ast, lens, result };
}

// The base corpus's architecture examples, each created below; an organization pack's corpus adds
// its own, and how many it adds is a pack check (pack/<id>/checks/corpus-lenses.test.mjs).
const BASE_EXAMPLES = ["examples/clickhouse-cloud-stack.yaml"];

test("the corpus has architecture examples to promote", () => {
  assert.deepEqual(
    examples.filter((path) => existsSync(join(BASE_KIND_CORPUS, path))).sort(),
    BASE_EXAMPLES,
    examples.join(", "),
  );
});

for (const path of examples) {
  test(`${path}: the hosted create carries the promoted YAML byte for byte, pinned to the head revision`, async () => {
    const sent = recordCreates();
    personalReady();
    const text = read(path);
    const yamlTitle = ui.checkText(text, ui.ICON_NAMES, { catalog, files }).ast
      .title;
    const target = ui.hostedPromoteTarget(
      shownFor(text, writer),
      text,
      yamlTitle,
    );
    assert.ok(target, `${path}: promotable`);
    const { ast, lens, result } = promote(path, target);
    const written = await target.write(result);

    // 1. The create call carries the promoted YAML byte for byte.
    assert.equal(sent.length, 1);
    assert.equal(sent[0].yaml, result.text);
    assert.deepEqual(
      Buffer.from(sent[0].yaml, "utf8"),
      Buffer.from(result.text, "utf8"),
    );
    assert.equal(sent[0].kind, "diagram");
    assert.equal(sent[0].schemaVersion, "2");
    assert.equal(sent[0].title, ui.PROMOTE_UI.title(ast.title));
    assert.equal(written.path, ui.managedPath(NEW_ID));
    assert.equal(written.label, sent[0].title);
    // Local mode's own promotion: the same text but for the source's name.
    const local = ui.promoteLens(
      {
        lens,
        sourcePath: path,
        title: ast.title,
        description: ast.description,
      },
      ui.ICON_NAMES,
    );
    assert.equal(
      result.text,
      local.text
        .replace(
          ui.PROMOTE_UI.header(path),
          ui.PROMOTE_UI.header(`${SOURCE_ID}.yaml`),
        )
        .replaceAll(`ref: ${ui.sourceRef(path)}\n`, `ref: ws/${SOURCE_ID}\n`),
    );

    // 2. The dependency selections pin the source's head revision.
    const reference = `ws/${SOURCE_ID}`;
    assert.deepEqual(sent[0].dependencySelections, [
      {
        kind: "diagram",
        reference,
        source: {
          type: "revision",
          documentId: SOURCE_ID,
          revisionId: HEAD_ID,
        },
      },
    ]);
    assert.match(
      reference,
      /^ws\/(?!.*(?:^|\/)\.\.?(?:\/|$))[a-zA-Z0-9][a-zA-Z0-9_./ -]*$/,
      "the contract's DiagramReference pattern",
    );
    // Every tile carries that reference, and it resolves through the pin as the render
    // snapshot returns it (the source's own pins stay as they were).
    const pinned = new Map([
      ...files,
      ...ui.snapshotComponentFiles({ components: [{ reference, yaml: text }] }),
    ]);
    const checked = ui.checkText(result.text, ui.ICON_NAMES, {
      catalog,
      files: pinned,
    });
    assert.deepEqual(checked.issues.map(describe), [], `${path}: issues`);
    const tiles = ui
      .marketectureItems(checked.ast.marketecture.regions)
      .filter((item) => item.item === "tile");
    assert.equal(tiles.length, result.tiles);
    for (const tile of tiles) assert.equal(tile.ref, reference);
    const entry = checked.components?.get(`${SOURCE_ID}.yaml`);
    assert.equal(entry?.status, "ok", `${path}: the pinned source resolves`);
    assert.equal(entry.kind, "architecture");
    // Without the pin the same text does not resolve: the pin is what makes the drill-in work.
    const unpinned = ui.checkText(result.text, ui.ICON_NAMES, {
      catalog,
      files,
    });
    assert.ok(unpinned.components, `${path}: a reference table`);
    assert.notEqual(
      unpinned.components.get(`${SOURCE_ID}.yaml`)?.status,
      "ok",
      `${path}: unpinned`,
    );

    // 3. The source is editable for this session: the new document goes beside it.
    assert.equal(sent[0].folderId, team.id);
  });
}

test("a source not editable for this session promotes into Personal, still pinned", async () => {
  const sent = recordCreates();
  personalReady();
  const path = examples[0];
  const text = read(path);
  const target = ui.hostedPromoteTarget(shownFor(text, reader), text, "X");
  assert.ok(target);
  const { result } = promote(path, target);
  await target.write(result);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].folderId, personal.id);
  assert.equal(sent[0].yaml, result.text);
  assert.deepEqual(sent[0].dependencySelections, [
    {
      kind: "diagram",
      reference: `ws/${SOURCE_ID}`,
      source: { type: "revision", documentId: SOURCE_ID, revisionId: HEAD_ID },
    },
  ]);
});

test("Personal not loaded: nothing is created, and the reason is thrown", async () => {
  const sent = recordCreates();
  personalReady(false);
  const path = examples[0];
  const text = read(path);
  const target = ui.hostedPromoteTarget(shownFor(text, reader), text, "X");
  const { result } = promote(path, target);
  await assert.rejects(target.write(result), /Personal is not loaded yet/);
  assert.equal(sent.length, 0);
});

test("offered only for the saved head revision, when the session may create", () => {
  const text = read(examples[0]);
  assert.equal(ui.hostedPromoteTarget(null, text, "X"), null);
  // Unsaved edits: the head revision is not what the canvas draws.
  assert.equal(
    ui.hostedPromoteTarget(
      shownFor(text, writer, { headText: `${text}# edited\n` }),
      text,
      "X",
    ),
    null,
  );
  assert.equal(
    ui.hostedPromoteTarget(shownFor(text, noCreate), text, "X"),
    null,
  );
  // Without a YAML title the document's title names the source, as a file name does locally.
  const untitled = ui.hostedPromoteTarget(
    shownFor(text, writer, { title: "Team landscape" }),
    text,
    undefined,
  );
  assert.equal(untitled.title, "Team landscape");
  assert.equal(untitled.sourcePath, `${SOURCE_ID}.yaml`);
  assert.equal(ui.hostedSourceRef(SOURCE_ID), `ws/${SOURCE_ID}`);
});

test("one control: the hosted gates are gone, and local mode still writes a workspace file", () => {
  const bar = readFileSync(`${root}/src/shell/top-bar.tsx`, "utf8");
  // DG-284 (owner decision 2026-11-01, Q6): the toolbar icon left the canvas controls; the one
  // menu item sits in the wide bar's More menu (hosted and local alike) and the compact menu.
  assert.doesNotMatch(bar, /<PromoteLensButton \/>/);
  const element = "<PromoteLensMenuItem />";
  const sites = [];
  for (
    let at = bar.indexOf(element);
    at >= 0;
    at = bar.indexOf(element, at + 1)
  )
    sites.push(at);
  assert.equal(sites.length, 2, "the More menu's item and the compact menu's");
  for (const at of sites) {
    const question = bar.lastIndexOf("?", at);
    const start = Math.max(
      bar.lastIndexOf("{", question),
      bar.lastIndexOf(";", question),
    );
    assert.doesNotMatch(bar.slice(start, at), /managedPath/, `${element} gate`);
  }
  // Owner ruling 2026-11-22: the More menus' actions are `moreActions` (Promote, and a story's
  // Rehearse). It must carry `promoteAction` ungated, and both More menus must take it.
  const more = /const moreActions =([\s\S]*?);\n/.exec(bar)?.[1] ?? "";
  assert.match(more, /\{promoteAction\}/, "moreActions carries Promote");
  assert.doesNotMatch(more, /managedPath/, "moreActions gate");
  assert.match(
    more,
    /promoteAction \|\|/,
    "moreActions exists whenever Promote does",
  );
  assert.equal(
    bar.match(/actions=\{moreActions\}/g)?.length,
    2,
    "both More menus, hosted and local, carry Promote",
  );
  const control = readFileSync(
    `${root}/src/visual/promote-lens-control.tsx`,
    "utf8",
  );
  assert.doesNotMatch(control, /createUniqueFile/, "no local file target");
  assert.match(control, /hostedPromoteTarget\(/);
});
