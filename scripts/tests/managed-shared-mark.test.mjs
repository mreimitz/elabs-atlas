/**
 * DG-508 (owner decision 4, 2026-11-30): the shared mark in Personal. Its wording (names, "and N
 * more", "+N of its own", the folder header's "Shared with N"), and what the side bar draws in
 * Personal: the mark on the folder or item shared on itself only, "+N" on an item that also
 * inherits its folder's people, no restricted lock in Personal, the private-draft lock kept, and
 * nothing in Shared with me. The server's summary is in managed-sharing-summary.test.mjs; the
 * hosted walk step is `personalSharedMarkWalk` in scripts/tests/managed-e2e-browser.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  managedValidator,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The shell modules read these at import; nothing here navigates or stores anything.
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
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const ui = await load("scripts/tests/helpers/managed-ui-entry.ts");
const mark = await load("src/managed/shared-mark.tsx");
const items = await load("src/explorer/explorer-items.ts");

const summary = (over = {}) => ({
  people: 0,
  everyone: false,
  own: 0,
  inherited: false,
  ...over,
});

test("the mark's words: the first two people by name, the rest as more, everyone signed in last", () => {
  const { sharedWithText } = mark;
  assert.equal(sharedWithText(undefined), null);
  assert.equal(sharedWithText(summary()), null);
  assert.equal(
    sharedWithText(summary({ people: 1, own: 1, names: ["Dana"] })),
    "Shared with Dana",
  );
  assert.equal(
    sharedWithText(summary({ people: 2, own: 2, names: ["Dana", "Priya"] })),
    "Shared with Dana and Priya",
  );
  // A group counts in "more", never named (owner decision 2026-11-30).
  assert.equal(
    sharedWithText(summary({ people: 3, own: 3, names: ["Dana", "Priya"] })),
    "Shared with Dana, Priya and 1 more",
  );
  // A failed name read keeps the counts.
  assert.equal(
    sharedWithText(summary({ people: 3, own: 3 })),
    "Shared with 3 people",
  );
  assert.equal(
    sharedWithText(summary({ people: 1, own: 1 })),
    "Shared with 1 person",
  );
  assert.equal(
    sharedWithText(summary({ everyone: true, own: 1 })),
    "Shared with everyone signed in",
  );
  assert.equal(
    sharedWithText(
      summary({ people: 1, everyone: true, own: 2, names: ["Dana"] }),
    ),
    "Shared with Dana and everyone signed in",
  );
});

test("only an item shared on itself is marked; one that also inherits shows +N of its own", () => {
  const { sharedMark } = mark;
  assert.equal(sharedMark(undefined), null);
  // Shared only through its folder: the folder's header says it, the item carries nothing.
  assert.equal(sharedMark(summary({ people: 2, inherited: true })), null);
  assert.deepEqual(
    sharedMark(summary({ people: 2, own: 2, names: ["Dana", "Priya"] })),
    { everyone: false, extra: null, label: "Shared with Dana and Priya" },
  );
  assert.deepEqual(
    sharedMark(
      summary({ people: 3, own: 1, inherited: true, names: ["Erin", "Dana"] }),
    ),
    {
      everyone: false,
      extra: 1,
      label: "+1 of its own. Shared with Erin, Dana and 1 more",
    },
  );
  assert.equal(sharedMark(summary({ everyone: true, own: 1 })).everyone, true);
});

test("the folder header says it once: Shared with N, or with everyone signed in", () => {
  const { sharedHeaderText } = mark;
  assert.equal(sharedHeaderText(undefined), null);
  assert.equal(sharedHeaderText(summary()), null);
  assert.equal(
    sharedHeaderText(summary({ people: 4, own: 1, inherited: true })),
    "Shared with 4",
  );
  assert.equal(
    sharedHeaderText(summary({ everyone: true, own: 1 })),
    "Shared with everyone signed in",
  );
});

test("a folder is in Personal at the area root or anywhere below it", () => {
  const rootFolder = folder({ name: "Personal" });
  const child = folder({ name: "Plans", parentId: rootFolder.id });
  const grandchild = folder({ name: "Q1", parentId: child.id });
  const other = folder({ name: "Team" });
  const known = [rootFolder, child, grandchild, other];
  assert.equal(items.inPersonalArea(rootFolder.id, known, rootFolder.id), true);
  assert.equal(items.inPersonalArea(grandchild.id, known, rootFolder.id), true);
  assert.equal(items.inPersonalArea(other.id, known, rootFolder.id), false);
  assert.equal(items.inPersonalArea(child.id, known, null), false);
  assert.equal(items.inPersonalArea(null, known, rootFolder.id), false);
});

function render(element) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(ui.SidebarProvider, { open: true, onOpenChange() {} }, element),
    ),
  );
}

/**
 * Personal with `Plans` shared with two people (restricted, as a shared Personal folder is) and
 * `Notes` private; in `Plans`, `Roadmap` with one person of its own beside the folder's two,
 * `Inherits` shared only through the folder, and a private draft. Shared with me holds a
 * restricted team folder of the person's that also carries a summary.
 */
function prepare() {
  const mine = (name, more = {}) =>
    folder({ name, ownerIds: [SUBJECT], ...more });
  const personalRoot = mine("Personal", {
    accessMode: "restricted",
    sharing: summary(),
  });
  const plans = mine("Plans", {
    parentId: personalRoot.id,
    accessMode: "restricted",
    sharing: summary({ people: 2, own: 2, names: ["Dana", "Priya"] }),
  });
  const notes = mine("Notes", {
    parentId: personalRoot.id,
    accessMode: "restricted",
    sharing: summary(),
  });
  const roadmap = documentBody({
    folderId: plans.id,
    title: "Roadmap",
    sharing: summary({
      people: 3,
      own: 1,
      inherited: true,
      names: ["Erin", "Dana"],
    }),
  });
  const inherits = documentBody({
    folderId: plans.id,
    title: "Inherits",
    sharing: summary({ people: 2, inherited: true, names: ["Dana", "Priya"] }),
  });
  const draft = documentBody({
    folderId: plans.id,
    title: "Scratch",
    visibility: "private",
  });
  const team = mine("Team", {
    accessMode: "restricted",
    sharing: summary({ people: 5, own: 5 }),
  });
  for (const [name, body] of [
    ["Folder", personalRoot],
    ["Folder", plans],
    ["Folder", notes],
    ["Folder", team],
    ["Document", roadmap],
    ["Document", inherits],
    ["Document", draft],
  ])
    assert.equal(managedValidator(name)(body), true, body.name ?? body.title);
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personalRoot,
        folders: [plans, notes],
        cursor: null,
        createFolder: async () => notes,
      },
    },
    shared: { status: "ready", error: null, folders: [team], cursor: null },
    index: { status: "ready", error: null, folders: [] },
    expanded: new Set([plans.id]),
    documents: {
      [plans.id]: {
        status: "ready",
        error: null,
        items: [roadmap, inherits, draft],
        cursors: { mine: null, "shared-drafts": null },
      },
    },
  });
  return { plans, notes, roadmap, inherits, draft, team };
}

/** The markup of one side bar row: from its own attribute to the next row's. */
function rowOf(html, attribute) {
  const start = html.indexOf(attribute);
  assert.notEqual(start, -1, `${attribute} is rendered`);
  const rowStart = html.lastIndexOf("<li", start);
  const next = html.indexOf("<li", start);
  return html.slice(rowStart, next === -1 ? undefined : next);
}

test("the side bar marks the shared Personal folder and the item with people of its own, and nothing else", () => {
  const f = prepare();
  const html = render(h(ui.ManagedNavigation));
  const plans = rowOf(html, `data-managed-folder="${f.plans.id}"`);
  assert.match(plans, /data-shared-mark="shared"/);
  assert.match(plans, /aria-label="Shared with Dana and Priya"/);
  // In Personal a shared folder is restricted; private is the normal state, so no lock.
  assert.doesNotMatch(plans, /aria-label="Restricted folder"/);
  const notes = rowOf(html, `data-managed-folder="${f.notes.id}"`);
  assert.doesNotMatch(notes, /data-shared-mark/);
  assert.doesNotMatch(notes, /aria-label="Restricted folder"/);
  const roadmap = rowOf(html, `href="#m/doc/${f.roadmap.id}"`);
  assert.match(roadmap, /data-shared-mark="extra"/);
  assert.match(roadmap, />\+1</);
  assert.match(
    roadmap,
    /aria-label="\+1 of its own\. Shared with Erin, Dana and 1 more"/,
  );
  // Shared only through its folder: the folder says it, the item does not.
  assert.doesNotMatch(
    rowOf(html, `href="#m/doc/${f.inherits.id}"`),
    /data-shared-mark/,
  );
  const draft = rowOf(html, `href="#m/doc/${f.draft.id}"`);
  assert.match(draft, /aria-label="Private draft"/);
  assert.doesNotMatch(draft, /data-shared-mark/);
  // Shared with me is not Personal: no mark, and the restricted lock stays.
  const team = rowOf(html, `data-managed-folder="${f.team.id}"`);
  assert.doesNotMatch(team, /data-shared-mark/);
  assert.match(team, /aria-label="Restricted folder"/);
  // One mark per shared thing: the folder and Roadmap.
  assert.equal(html.match(/data-shared-mark=/g)?.length, 2);
});
