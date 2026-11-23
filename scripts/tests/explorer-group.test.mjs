/**
 * DG-154 milestone 1 (RS-11 §7, criterion 13) — the explorer groups by none, kind, owner or
 * status (Draft, Proposed, Published), in the grid, the list and the columns:
 *
 * - each grouping's sections, in order: Folder first by kind, "You" first by owner, Draft,
 *   Proposed, Published by status, and the items without the value last; the sort holds within
 *   a section;
 * - a draft is Proposed while its head revision is the one a waiting proposal of the person's
 *   submitted (`loadProposedRevisions` pages the person's submitted proposals up to the cap);
 * - the grouping is kept per account beside the sort, and an unknown stored value falls back to
 *   none; with none every layout draws as before;
 * - a folder loads its pages up to 20 of 50 documents; past that the browser says so and offers
 *   the next page, below it no button shows (the browser loads by itself).
 *
 * Static markup and plain functions only; the stores are prepared directly.
 */
import "./helpers/ssr-client-stores.mjs";
import "./helpers/ssr-client-snapshot.mjs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  OTHER,
  SUBJECT,
  TENANT,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};
globalThis.window = {
  innerWidth: 1440,
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    href: "http://x/#home",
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
globalThis.Element ??= class {};

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-shell-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const READY = (items = [], cursors = {}) => ({
  status: "ready",
  error: null,
  items,
  cursors: { mine: null, "shared-drafts": null, library: null, ...cursors },
});
const OLA = { id: OTHER, displayName: "Ola Other" };

beforeEach(() => {
  window.innerWidth = 1440;
  ui.setStorageAccount(null);
  storage.clear();
  ui.explorerStore.set({
    open: false,
    folderId: null,
    selection: null,
    catalogPath: null,
    layout: "list",
    detailHidden: false,
    sort: ui.DEFAULT_EXPLORER_SORT,
    group: ui.DEFAULT_EXPLORER_GROUP,
  });
});

/**
 * A shared folder: two subfolders (own, a colleague's), two drafts (own, a colleague's) and a
 * published entry with no owner; `documents` replaces the folder's listing.
 */
function teamFolder(documents) {
  const personal = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const team = folder({ name: "Team Platform", ownerIds: [OTHER], owner: OLA });
  const mine = folder({
    name: "Payments",
    parentId: team.id,
    ownerIds: [SUBJECT],
    owner: { id: SUBJECT, displayName: "Dana Example" },
  });
  const theirs = folder({
    name: "Archive",
    parentId: team.id,
    ownerIds: [OTHER],
    owner: OLA,
  });
  const colleagues = documentBody({
    folderId: team.id,
    title: "Billing",
    ownerId: OTHER,
    owner: OLA,
  });
  const own = documentBody({
    folderId: team.id,
    title: "Accounts",
    ownerId: SUBJECT,
    owner: { id: SUBJECT, displayName: "Dana Example" },
  });
  const library = {
    ...publishedBody({ title: "Payments landscape" }).document,
    folderId: team.id,
  };
  delete library.owner;
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      area: {
        status: "ready",
        root: personal,
        folders: [],
        cursor: null,
        createFolder: async () => personal,
      },
      error: null,
    },
    shared: {
      status: "ready",
      error: null,
      folders: [team, mine, theirs],
      cursor: null,
    },
    public: { status: "ready", area: { status: "absent" }, error: null },
    index: { status: "ready", error: null, folders: [] },
    expanded: new Set([team.id]),
    documents: {
      [personal.id]: READY(),
      [team.id]: documents ?? READY([colleagues, own, library]),
    },
  });
  return { personal, team, mine, theirs, colleagues, own, library };
}

function renderShell() {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.ThemeProvider,
        null,
        h(ui.DiagramShell, null, h("p", null, "The workspace page")),
        h(ui.StaticExplorer),
      ),
    ),
  );
}

const browserOf = (html) => {
  const from = html.indexOf('data-slot="explorer-browser"');
  const to = html.indexOf('data-slot="explorer-details"', from);
  return html.slice(from, to < 0 ? undefined : to);
};

/** `fixture`'s listing grouped by `group`, as [label, names] pairs. */
function sections(fixture, group, proposed) {
  const items = ui.sortExplorerItems(
    ui.explorerItems(
      fixture.team,
      [fixture.team, fixture.mine, fixture.theirs],
      ui.managedNavStore.get().documents[fixture.team.id],
    ),
    ui.DEFAULT_EXPLORER_SORT,
    SUBJECT,
    proposed,
  );
  return ui
    .groupExplorerItems(items, group, SUBJECT, proposed)
    ?.map((section) => [
      section.label,
      section.items.map((item) => ui.itemFacts(item, SUBJECT).name),
    ]);
}

test("the groupings are none, kind, owner and status; none groups nothing", () => {
  assert.deepEqual(
    [...ui.EXPLORER_GROUPS],
    ["none", "kind", "owner", "status"],
  );
  assert.equal(ui.DEFAULT_EXPLORER_GROUP, "none");
  assert.equal(sections(teamFolder(), "none"), undefined);
});

test("by kind Folder leads; by owner You leads and an unknown owner is last; the sort holds inside", () => {
  const fixture = teamFolder();
  assert.deepEqual(sections(fixture, "kind"), [
    ["Folder", ["Archive", "Payments"]],
    ["Diagram", ["Accounts", "Billing", "Payments landscape"]],
  ]);
  assert.deepEqual(sections(fixture, "owner"), [
    ["You", ["Payments", "Accounts"]],
    ["Ola Other", ["Archive", "Billing"]],
    ["Unknown owner", ["Payments landscape"]],
  ]);
});

test("by status: Draft, Proposed, Published, then the folders under No status", () => {
  const fixture = teamFolder();
  assert.deepEqual(sections(fixture, "status"), [
    ["Draft", ["Accounts", "Billing"]],
    ["Published", ["Payments landscape"]],
    ["No status", ["Archive", "Payments"]],
  ]);
  // The person's draft waits in Reviews at its head revision: Proposed.
  const proposed = new Set([fixture.own.headRevisionId]);
  assert.deepEqual(sections(fixture, "status", proposed), [
    ["Draft", ["Billing"]],
    ["Proposed", ["Accounts"]],
    ["Published", ["Payments landscape"]],
    ["No status", ["Archive", "Payments"]],
  ]);
});

test("a draft is Proposed only while its head is the submitted revision", () => {
  const fixture = teamFolder();
  const items = ui.explorerItems(
    fixture.team,
    [fixture.team],
    ui.managedNavStore.get().documents[fixture.team.id],
  );
  const item = items.find((entry) => entry.id === fixture.own.id);
  assert.ok(item, "the draft is listed");
  const status = (proposed) => ui.itemFacts(item, SUBJECT, proposed).status;
  assert.equal(status(new Set()), "Draft");
  assert.equal(status(new Set([fixture.own.headRevisionId])), "Proposed");
  // Edited since: the proposal waits for an older revision; the draft reads Draft again.
  assert.equal(status(new Set(["an-older-revision"])), "Draft");
});

test("loadProposedRevisions reads the person's submitted proposals, page by page, up to the cap", async () => {
  const asked = [];
  const pages = {
    null: {
      items: [{ status: "submitted", submittedRevisionId: "r1" }],
      nextCursor: "c2",
    },
    c2: {
      items: [
        { status: "submitted", submittedRevisionId: "r2" },
        // A list filtered by status never sends another, but one would not count.
        { status: "withdrawn", submittedRevisionId: "r3" },
      ],
      nextCursor: null,
    },
  };
  const revisions = await ui.loadProposedRevisions({
    listProposals: async (query) => {
      asked.push(query);
      return pages[String(query.cursor)];
    },
  });
  assert.deepEqual([...revisions].sort(), ["r1", "r2"]);
  assert.deepEqual(
    asked.map(({ view, status, cursor }) => ({ view, status, cursor })),
    [
      { view: "mine", status: "submitted", cursor: null },
      { view: "mine", status: "submitted", cursor: "c2" },
    ],
  );
  // A server that never stops paging is read up to the index cap.
  let calls = 0;
  await ui.loadProposedRevisions({
    listProposals: async () => {
      calls += 1;
      return { items: [], nextCursor: `c${calls}` };
    },
  });
  assert.equal(calls, ui.INDEX_PAGE_CAP);
});

test("the grouping is kept per account; a stored value that is no grouping falls back to none", () => {
  const A = { tenantId: TENANT, id: SUBJECT };
  const B = { tenantId: TENANT, id: OTHER };
  const keyOf = (account) =>
    `atlas.managed.${ui.EXPLORER_GROUP_STORAGE_NAME}.v1:${account.tenantId}:${account.id}`;
  ui.setStorageAccount(A);
  assert.equal(ui.explorerStore.get().group, "none");
  ui.explorerActions.setGroup("owner");
  assert.equal(JSON.parse(storage.get(keyOf(A))), "owner");
  assert.equal(ui.explorerStore.get().group, "owner");
  ui.setStorageAccount(B);
  assert.equal(ui.explorerStore.get().group, "none");
  ui.setStorageAccount(A);
  assert.equal(ui.explorerStore.get().group, "owner");
  // Not a grouping: ignored when set, the default when read back.
  ui.explorerActions.setGroup("size");
  assert.equal(ui.explorerStore.get().group, "owner");
  for (const stored of ['"size"', '{"group":"kind"}', "not json"]) {
    storage.set(keyOf(B), stored);
    ui.setStorageAccount(null);
    ui.setStorageAccount(B);
    assert.equal(ui.explorerStore.get().group, "none", stored);
  }
});

/** The section headings a layout drew, in order, with the items after each. */
function drawnSections(html) {
  const marks = [
    ...browserOf(html).matchAll(
      /data-explorer-group="by:([^"]*)"|data-explorer-item="([^"]+)"/g,
    ),
  ];
  const out = [];
  for (const [, key, id] of marks)
    if (key !== undefined) out.push([key, []]);
    else out.at(-1)?.[1].push(id);
  return out;
}

test("the list, the grid and the columns draw the sections in order, each with its heading", () => {
  const fixture = teamFolder();
  const { mine, theirs, own, colleagues, library } = fixture;
  const expected = [
    ["You", [mine.id, own.id]],
    ["Ola Other", [theirs.id, colleagues.id]],
    ["", [library.id]],
  ];
  for (const layout of ["list", "grid", "columns"]) {
    ui.explorerStore.set({
      open: true,
      folderId: fixture.team.id,
      layout,
      group: "owner",
    });
    const html = renderShell();
    // In the columns the last ones are the shown folder's; earlier columns are its parents'.
    assert.deepEqual(drawnSections(html).slice(-3), expected, layout);
    const browser = browserOf(html);
    for (const label of ["You", "Ola Other", "Unknown owner"])
      assert.ok(browser.includes(`>${label}<`), `${layout}: heading ${label}`);
  }
  // The list's heading is a row header spanning every column.
  ui.explorerStore.set({ layout: "list" });
  const list = browserOf(renderShell());
  const head = list.slice(list.indexOf("<thead"), list.indexOf("</thead>"));
  const columnCount = [...head.matchAll(/<th[\s>]/g)].length;
  const heading = list.match(
    /<tr[^>]*data-explorer-group="by:You"[^>]*>([\s\S]*?)<\/tr>/,
  )?.[1];
  assert.ok(heading, "the list has a heading row");
  assert.match(heading, /role="rowheader"/);
  assert.match(heading, new RegExp(`colSpan="${columnCount}"`));
  // A column's section is a group named by its heading.
  ui.explorerStore.set({ layout: "columns" });
  const columns = browserOf(renderShell());
  const group = columns.match(
    /role="group" aria-labelledby="([^"]+)" data-explorer-group="by:You"/,
  );
  assert.ok(group, "a column section is a group");
  assert.match(columns, new RegExp(`id="${group[1]}"[^>]*>You<`));
});

test("with no grouping every layout draws as before: Folders and Files in the grid, no headings", () => {
  const fixture = teamFolder();
  for (const layout of ["list", "grid", "columns"]) {
    ui.explorerStore.set({ open: true, folderId: fixture.team.id, layout });
    const browser = browserOf(renderShell());
    assert.ok(!browser.includes('data-explorer-group="by:'), layout);
    if (layout === "grid") {
      assert.match(browser, /data-explorer-group="folders"/);
      assert.match(browser, /data-explorer-group="files"/);
    }
  }
});

test("a folder loads its pages up to 20 of 50; past that the browser says so and offers more", () => {
  assert.equal(ui.FULL_LISTING_CAP, ui.INDEX_PAGE_CAP * ui.DOCUMENT_PAGE_LIMIT);
  assert.equal(ui.FULL_LISTING_CAP, 1000);
  const many = (count) =>
    Array.from({ length: count }, (_, n) =>
      documentBody({ title: `Doc ${n}`, ownerId: SUBJECT }),
    );
  // Under the cap, with pages left: no button, the browser loads the next page itself.
  const fixture = teamFolder(READY(many(50), { mine: "next" }));
  for (const layout of ["list", "grid", "columns"]) {
    ui.explorerStore.set({ open: true, folderId: fixture.team.id, layout });
    const browser = browserOf(renderShell());
    assert.ok(!browser.includes("explorer-capped"), layout);
    assert.ok(!browser.includes("Load more"), layout);
  }
  // At the cap with more on the server: the notice and the next page.
  const capped = teamFolder(READY(many(1000), { mine: "next" }));
  for (const layout of ["list", "grid", "columns"]) {
    ui.explorerStore.set({ open: true, folderId: capped.team.id, layout });
    const browser = browserOf(renderShell());
    const at = browser.indexOf('data-slot="explorer-capped"');
    assert.ok(at >= 0, `${layout}: the cap notice`);
    const notice = browser.slice(at, browser.indexOf("</button>", at));
    assert.match(
      notice,
      /Showing the first 1000 documents\. Sorting and grouping cover these\./,
    );
    assert.match(notice, /Load more/);
  }
  // At the cap with nothing left: no notice.
  const all = teamFolder(READY(many(1000)));
  ui.explorerStore.set({ open: true, folderId: all.team.id, layout: "list" });
  assert.ok(!browserOf(renderShell()).includes("explorer-capped"));
});
