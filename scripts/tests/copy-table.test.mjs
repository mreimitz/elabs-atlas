/**
 * DG-199: the copy table (`src/shell/copy.ts`). The listed surfaces read their shared labels
 * from it and spell none of them out themselves; the old labels (Bright, Submit for approval, a
 * "Delete …?" title on a move to Trash) are gone from the source; the light theme is Light in the
 * theme menu and Settings; a move to Trash asks "Move to Trash?"; the File menu and the explorer
 * say Suggest changes… to someone who asks for review (DG-315; it said Propose changes… before)
 * and Publish… to someone who may approve their own change; Properties is offered only on a
 * document with a field to fill in.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  documentBody,
  folder,
  managedSession,
  OTHER,
  revision,
  SUBJECT,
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
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/copy-table-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const COPY_FILE = "src/shell/copy.ts";

/** Every source file under `src/`, as [path relative to the root, text]. */
function sources(dir = join(root, "src")) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(tsx?|mjs|css|md)$/.test(name))
      out.push([relative(root, path), readFileSync(path, "utf8")]);
  }
  return out;
}
const SOURCES = sources();
/** A source's code without its comments: a comment may name a label. */
const code = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (path) => readFileSync(join(root, path), "utf8");

/** The surfaces that show a shared label, and the copy table names each one reads. */
const SURFACES = {
  "src/themes/app-theme.ts": ["THEME_COPY"],
  "src/settings/appearance-section.tsx": ["THEME_COPY"],
  "src/managed/delete-document.tsx": ["TRASH_COPY"],
  "src/managed/nav-labels.ts": ["TRASH_COPY"],
  "src/managed/document-permissions.ts": ["TRASH_COPY"],
  "src/managed/menu-entries.tsx": ["PUBLISH_COPY", "TRASH_COPY"],
  "src/managed/document-chrome.tsx": ["proposeCopy"],
  "src/managed/proposals.tsx": ["PUBLISH_COPY", "proposeCopy"],
  "src/managed/publish-to-public.tsx": ["PUBLISH_COPY"],
  "src/managed/component-publication.tsx": ["PUBLISH_COPY"],
  "src/managed/self-approval.ts": ["proposeCopy"],
  "src/components/component-workflow.tsx": ["PUBLISH_COPY"],
  "src/managed/clone-catalog-file.ts": ["PUBLISH_COPY"],
  "src/catalog/entry-editor.tsx": ["DELETE_COPY"],
  "src/explorer/explorer-media.ts": ["DELETE_COPY"],
};

test("every listed surface imports its shared labels from the copy table", () => {
  for (const [path, names] of Object.entries(SURFACES)) {
    const text = read(path);
    const imports = [
      ...text.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*"(?:\.\.\/)+shell\/copy"/g,
      ),
    ].flatMap((m) => m[1].split(",").map((name) => name.trim()));
    for (const name of names)
      assert.ok(imports.includes(name), `${path} imports ${name}`);
  }
  // The explorer's menus take the proposal words through the same table.
  assert.match(
    read("src/explorer/item-context-menu.tsx"),
    /withProposeLabel\(/,
  );
});

test("no source file spells out a copy table label itself", () => {
  const labels = [
    ...Object.values(ui.TRASH_COPY),
    ...Object.values(ui.PUBLISH_COPY),
  ].filter(
    // One plain word ("Publish") is too common to own; every phrase is the table's alone.
    (value) => typeof value === "string" && /[\s…]/.test(value),
  );
  for (const [path, text] of SOURCES) {
    if (path === COPY_FILE) continue;
    for (const label of labels)
      for (const quote of ['"', "`", "'"])
        assert.ok(
          !code(text).includes(`${quote}${label}${quote}`),
          `${path} spells out ${quote}${label}${quote}`,
        );
  }
  // The theme surfaces name no theme themselves.
  for (const path of [
    "src/themes/app-theme.ts",
    "src/settings/appearance-section.tsx",
  ])
    for (const name of Object.values(ui.THEME_COPY))
      assert.ok(!read(path).includes(`"${name}"`), `${path} spells ${name}`);
});

test("the old labels are found only in the copy table's history", () => {
  for (const [path, text] of SOURCES) {
    if (path === COPY_FILE) continue;
    for (const old of ["Bright", "Submit for approval", "Propose changes"])
      assert.ok(!text.includes(old), `${path} still says ${old}`);
  }
  const history = read(COPY_FILE);
  assert.match(history, /"Bright"/);
  assert.match(history, /"Submit for approval…"/);
  assert.match(history, /"Propose changes…"/);
  // A move to Trash never asks "Delete …?"; only the irreversible deletions say Delete.
  const trash = read("src/managed/delete-document.tsx");
  assert.ok(!trash.includes("Delete “"));
  assert.ok(!trash.includes('"Delete"'));
});

test("the theme menu and Settings show the same three names: System, Light, Dark", () => {
  // The top bar's switcher lists the theme definitions' labels after brand-ui's own "System".
  const menu = ui.appThemes.map((theme) => theme.label);
  assert.deepEqual(menu, ["Light", "Dark"]);
  // The stored values are the pack's scheme names, so a saved choice keeps working (the default
  // pack's own names are its check, pack/<id>/checks/copy-table.test.mjs).
  const { schemes } = loadOrganizationPack({ log: null }).manifest.theme;
  assert.deepEqual(
    ui.appThemes.map((theme) => theme.value),
    [schemes.light, schemes.dark],
  );
  const settings = Object.values(ui.APPEARANCE_LABELS.themes).map(
    ([name]) => name,
  );
  assert.deepEqual(settings.sort(), ["Dark", "Light", "System"]);
  assert.deepEqual([...menu, ui.THEME_COPY.system].sort(), [
    "Dark",
    "Light",
    "System",
  ]);
});

test("moving a document to Trash asks Move to Trash? with a Move to Trash button", () => {
  assert.equal(ui.DELETE_DOCUMENT_LABELS.title, "Move to Trash?");
  assert.equal(ui.DELETE_DOCUMENT_LABELS.confirm, "Move to Trash");
  assert.match(ui.DELETE_DOCUMENT_LABELS.description("Plan"), /“Plan”/);
  assert.equal(ui.NAV_LABELS.delete, "Move to Trash…");
  assert.equal(ui.MANAGED_FILE_LABELS.delete, "Move to Trash…");
  assert.equal(
    ui.ITEM_ACTIONS.find((entry) => entry.id === "delete").label,
    "Move to Trash…",
  );
  // An empty folder is deleted for good: it still says Delete.
  assert.match(ui.DELETE_FOLDER_LABELS.title("Team"), /^Delete folder/);
  assert.equal(ui.DELETE_FOLDER_LABELS.confirm, "Delete folder");
});

const PERMISSIONS = {
  edit: true,
  readOnlyReason: null,
  history: true,
  submit: true,
  publish: true,
  move: true,
  delete: true,
  copy: true,
  create: true,
};

function fileMenu({ kind = "diagram", yaml, approve = false } = {}) {
  return ui.managedFileMenuEntries(
    {
      document: { publicationId: null, kind },
      head: revision(yaml === undefined ? {} : { yaml }),
      permissions: PERMISSIONS,
      settled: true,
    },
    true,
    approve,
  );
}
const labelOf = (entries, id) => entries.find((e) => e.id === id)?.label;

test("the File menu says Suggest changes… to a reviewer's requester and Publish… to an approver", () => {
  assert.equal(labelOf(fileMenu(), "submit"), "Suggest changes…");
  assert.equal(labelOf(fileMenu({ approve: true }), "submit"), "Publish…");
  for (const approve of [false, true]) {
    const entries = fileMenu({ approve });
    assert.equal(labelOf(entries, "publish"), "Publish to Public…");
    assert.equal(labelOf(entries, "publications"), "Published versions");
    assert.ok(!entries.some((e) => /Submit/.test(e.label)));
  }
  // The dialog's title follows the same words.
  assert.deepEqual(ui.proposeCopy(false), {
    menu: "Suggest changes…",
    title: "Suggest changes",
  });
  assert.deepEqual(ui.proposeCopy(true), {
    menu: "Publish…",
    title: "Publish",
  });
  assert.equal(ui.PROPOSAL_LABELS.submitTitle, "Suggest changes");
  assert.equal(ui.PUBLIC_LABELS.menu, "Publish to Public…");
});

test("the explorer's menu entry says Publish… only where the person may approve", () => {
  const entries = [
    { id: "copy", label: "Make a copy" },
    { id: "submit", label: "Suggest changes…" },
  ];
  assert.deepEqual(ui.withProposeLabel(entries, false), entries);
  assert.deepEqual(
    ui.withProposeLabel(entries, true).map((e) => e.label),
    ["Make a copy", "Publish…"],
  );
  const session = managedSession();
  const team = folder({ ownerIds: [OTHER] });
  const own = documentBody({ ownerId: SUBJECT, folderId: team.id });
  const theirs = documentBody({ ownerId: OTHER, folderId: team.id });
  assert.equal(ui.approvesOwnProposal(session, own, [team]), true);
  assert.equal(ui.approvesOwnProposal(session, theirs, [team]), false);
  assert.equal(
    ui.approvesOwnProposal(session, theirs, [
      folder({ ...team, ownerIds: [SUBJECT] }),
    ]),
    true,
  );
  // A private copy proposes to its source, a Personal document published into Public to that
  // Public document: their owners are not known here, so those ask for review.
  assert.equal(
    ui.approvesOwnProposal(
      session,
      { ...own, lineage: { sourceDocumentId: theirs.id } },
      [team],
    ),
    false,
  );
  assert.equal(
    ui.approvesOwnProposal(session, { ...own, publishedAs: theirs.id }, [team]),
    false,
  );
  assert.equal(ui.approvesOwnProposal(null, own, [team]), false);
});

test("the component toolbar says Publish component… or Suggest changes…", () => {
  assert.equal(ui.COMPONENT_LABELS.button, "Publish component…");
  assert.equal(ui.COMPONENT_LABELS.title, "Publish component");
  assert.equal(ui.SUBMIT_ONLY_LABELS.button, "Suggest changes…");
  assert.equal(ui.SUBMIT_ONLY_LABELS.title, "Suggest changes");
});

test("Properties: always on a story, document and diagram; on another plain-text kind only with a field to fill in", () => {
  const offered = (kind, yaml) =>
    fileMenu({ kind, yaml })
      .map((entry) => entry.id)
      .includes("properties");
  const NO_FIELD = "# Notes\n\nNothing to fill in.\n";
  const FIELD = "# Notes for {{customer}}\n";
  // DG-329: Properties is where their Design or Theme lives, so they need no field.
  for (const kind of ["story", "doc", "diagram"]) {
    assert.ok(offered(kind, NO_FIELD), `${kind} with no field`);
    assert.ok(offered(kind, FIELD), `${kind} with a field`);
  }
  // DG-199: a story design is held as plain text and has no Design of its own: only a field
  // to fill in gives it the window.
  assert.ok(!offered("story-template", NO_FIELD));
  assert.ok(offered("story-template", FIELD));
  // Never, even with a placeholder in the text: a picture's descriptor and YAML kinds.
  for (const kind of [
    "image",
    "component",
    "catalog-entry",
    "project",
    "product",
  ]) {
    assert.ok(!offered(kind, NO_FIELD), `${kind} with no field`);
    assert.ok(!offered(kind, FIELD), `${kind} with a field`);
  }
});
