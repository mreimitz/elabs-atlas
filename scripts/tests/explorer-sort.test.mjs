/**
 * DG-153 task 12 — the explorer's list columns, its sort, folder counts and the detail times
 * (owner 2026-10-17: "the table shows no dates or owner and has no sort at all"):
 *
 * - the list's columns are Name, Kind, Owner, Created, Last edited and Status; the owner reads
 *   "You" or the owner's name, the times the locale's date and time, a missing value an em dash
 *   read as "Unknown"; Kind and Created give way below 48rem;
 * - each header sorts (ascending, then descending) with `aria-sort` and an arrow; the toolbar's
 *   Sort menu sets the same state, kept per account; folders stay first, ties are stable and a
 *   missing time sorts last both ways;
 * - a folder card or row in view loads its folder (at most four at once, each once per session)
 *   so its count becomes known; one that leaves the view or unmounts before its load starts
 *   drops out of the line (task 14); closing the explorer drops what still waits;
 * - the detail panel shows Created and Last edited.
 *
 * Static markup and plain functions only; the stores are prepared directly, so no request is
 * made except where a test says so.
 */
// First: the shell's client-only stores render with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
// And the phone breakpoint reads the window's width as the test sets it.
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

const PHONE = 390;
const DESKTOP = 1440;
const READY = (items = []) => ({
  status: "ready",
  error: null,
  items,
  cursors: { mine: null, "shared-drafts": null, library: null },
});
const OLA = { id: OTHER, displayName: "Ola Other" };

beforeEach(() => {
  window.innerWidth = DESKTOP;
  window.location.hash = "#home";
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
  });
});

/**
 * A shared folder holding two subfolders and three documents: the person's own subfolder and
 * draft, a colleague's subfolder and draft (named owners, times), and a published library entry
 * an older server sent without times or owner.
 */
function teamFolder() {
  const personal = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const team = folder({ name: "Team Platform", ownerIds: [OTHER], owner: OLA });
  const mine = folder({
    name: "Payments",
    parentId: team.id,
    ownerIds: [SUBJECT],
    owner: { id: SUBJECT, displayName: "Dana Example" },
    createdAt: "2026-01-05T10:00:00.000Z",
    updatedAt: "2026-03-01T09:00:00.000Z",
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
    createdAt: "2026-02-10T08:30:00.000Z",
    updatedAt: "2026-02-20T16:45:00.000Z",
  });
  const own = documentBody({
    folderId: team.id,
    title: "Accounts",
    ownerId: SUBJECT,
    owner: { id: SUBJECT, displayName: "Dana Example" },
    createdAt: "2026-01-02T12:00:00.000Z",
    updatedAt: "2026-04-11T07:15:00.000Z",
  });
  const library = {
    ...publishedBody({ title: "Payments landscape" }).document,
    folderId: team.id,
  };
  delete library.owner;
  delete library.createdAt;
  delete library.updatedAt;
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
      [team.id]: READY([colleagues, own, library]),
    },
  });
  return { personal, team, mine, theirs, colleagues, own, library };
}

function renderShell(session = managedSession()) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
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
const headOf = (html) =>
  html.slice(html.indexOf("<thead"), html.indexOf("</thead>"));
/** The header cells' sort keys, in order, each with its `aria-sort` and class. */
const headers = (html) =>
  [
    ...headOf(html).matchAll(
      /<th(?=[\s>])([^>]*)>(?:(?!<\/th>)[\s\S])*?data-explorer-sort="([a-z]+)"(?:(?!<\/th>)[\s\S])*?<\/th>/g,
    ),
  ].map(([cell, attrs, key]) => ({
    key,
    ariaSort: attrs.match(/aria-sort="([a-z]+)"/)?.[1],
    className: attrs.match(/class="([^"]*)"/)?.[1] ?? "",
    arrow: /lucide-arrow-(up|down)\b/.exec(cell)?.[1] ?? null,
  }));
/** The `<tr>` of item `id`, through its closing tag. */
const rowOf = (html, id) =>
  html.match(
    new RegExp(`<tr(?=[^>]*data-explorer-item="${id}")[^>]*>[\\s\\S]*?</tr>`),
  )?.[0];
/** The visible text of each cell of a row (an sr-only span kept apart as `[sr: …]`). */
const cells = (row) =>
  [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, inner]) =>
    inner
      // A person's picture shows their initials until it loads: not the cell's text.
      .replace(
        /<span[^>]*data-slot="person-avatar"[^>]*><span[^>]*data-slot="avatar-fallback"[^>]*>(?:<span[^>]*>[^<]*<\/span>)?<\/span><\/span>/g,
        "",
      )
      // The "…" menu's button: its label is not the cell's text.
      .replace(/<button[^>]*data-slot="item-actions"[\s\S]*?<\/button>/g, "")
      .replace(/<span class="sr-only">([^<]*)<\/span>/g, "[sr:$1]")
      .replace(/<[^>]+>/g, "")
      .trim(),
  );
/** The order of the browser's items. */
const orderOf = (html) =>
  [...browserOf(html).matchAll(/data-explorer-item="([^"]+)"/g)].map(
    ([, id]) => id,
  );

// ── The list's columns ────────────────────────────────────────────────────────────────────

test("the list's columns are Name, Kind, Owner, Created, Last edited and Status, each a sort button", () => {
  const { team } = teamFolder();
  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = browserOf(renderShell());
  const heads = headers(html);
  assert.deepEqual(
    heads.map((head) => head.key),
    ["name", "kind", "owner", "created", "modified", "status"],
  );
  assert.deepEqual(
    [
      ...headOf(html).matchAll(
        /data-explorer-sort="[a-z]+"[^>]*>(?:<span[^>]*>)?([^<]+)</g,
      ),
    ].map(([, label]) => label),
    ["Name", "Kind", "Owner", "Created", "Last edited", "Status"],
  );
  // Each label is a button in the design system's header cell.
  assert.equal(
    [...headOf(html).matchAll(/<button type="button" data-explorer-sort=/g)]
      .length,
    6,
  );
  // ... and a last, unlabelled column holds each row's "…" menu (owner 2026-10-22).
  assert.equal(
    [...headOf(html).matchAll(/<th class="[^"]*font-table-header/g)].length,
    7,
  );
  assert.match(
    headOf(html),
    /<th class="[^"]*w-0[^"]*"[^>]*><span class="sr-only">Actions<\/span><\/th>/,
  );
  // The default sort is Name ascending: its header says so and shows the up arrow, only it.
  assert.deepEqual(
    heads.map((head) => [head.key, head.ariaSort, head.arrow]),
    [
      ["name", "ascending", "up"],
      ["kind", "none", null],
      ["owner", "none", null],
      ["created", "none", null],
      ["modified", "none", null],
      ["status", "none", null],
    ],
  );
  // Kind and Created give way below 48rem of the list's width; the name never does.
  assert.match(html, /<div class="@container">\s*<div[^>]*>\s*<table/);
  const hidden = heads
    .filter((head) => head.className.split(" ").includes("@max-3xl:hidden"))
    .map((head) => head.key);
  assert.deepEqual(hidden, ["kind", "created"]);
});

test("the list always fits: a long name truncates, the other columns keep one line", () => {
  const { team, mine, theirs } = teamFolder();
  // A restricted folder with a long name: the lock comes after it.
  const long =
    "Acme Cloud (SaaS) with a customer-hosted Data Gateway and on-premises sources";
  const locked = { ...theirs, name: long, accessMode: "restricted" };
  const shared = ui.managedNavStore.get().shared;
  ui.managedNavStore.set({
    shared: { ...shared, folders: [team, mine, locked] },
  });
  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = browserOf(renderShell());
  // The Name column takes what the others leave ...
  const name = headers(html).find((head) => head.key === "name");
  assert.ok(name.className.split(" ").includes("w-full"), name.className);
  const row = rowOf(html, locked.id);
  const classes = [...row.matchAll(/<td class="([^"]*)"/g)].map(([, c]) =>
    c.split(" "),
  );
  assert.equal(classes.length, 7);
  // ... and may be narrower than the name (`max-w-0`), which truncates with its whole name
  // in a title, the lock after it kept in view.
  assert.ok(
    ["w-full", "max-w-0"].every((c) => classes[0].includes(c)),
    classes[0].join(" "),
  );
  assert.match(
    row,
    new RegExp(
      `<span class="truncate font-medium" title="${long.replace(/[()]/g, "\\$&")}">`,
    ),
  );
  assert.match(row, /<\/span><svg[^>]*class="lucide lucide-lock[^"]*shrink-0/);
  // Kind, Owner, Created, Last edited and Status keep their content on one line; the "…"
  // menu's cell takes only its button.
  for (const [index, cell] of classes.slice(1, 6).entries())
    assert.ok(cell.includes("whitespace-nowrap"), `cell ${index + 1}`);
  assert.ok(classes[6].includes("w-0"), classes[6].join(" "));
  assert.match(
    row,
    /aria-label="More actions for [^"]+" data-slot="item-actions"/,
  );
});

test("no header label or owner name sets a width a narrow list lacks (DG-436)", () => {
  // DG-436: at 1024 px with the sidebar at half the window, the four-column list was 1 px wider
  // than its 420 px container and scrolled sideways. The Name rows could give way (`max-w-0`),
  // but its header's label and arrow could not, and an owner's name kept its whole width.
  const { team, mine, theirs } = teamFolder();
  const long = "Bartholomew Featherstonehaugh-Montgomery of the Platform Team";
  const named = { ...theirs, owner: { id: OTHER, displayName: long } };
  const shared = ui.managedNavStore.get().shared;
  ui.managedNavStore.set({
    shared: { ...shared, folders: [team, mine, named] },
  });
  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = browserOf(renderShell());
  // The Name header gives way with its column, as the Name cells do ...
  const name = headers(html).find((head) => head.key === "name");
  assert.ok(
    ["w-full", "max-w-0"].every((c) => name.className.split(" ").includes(c)),
    name.className,
  );
  // ... its button kept inside the cell, the label cut with an ellipsis, the arrow kept.
  const button = headOf(html).match(
    /<button type="button" data-explorer-sort="name" class="([^"]*)"[^>]*>([\s\S]*?)<\/button>/,
  );
  assert.ok(button, "the Name header's button renders");
  assert.ok(button[1].split(" ").includes("max-w-full"), button[1]);
  assert.match(button[2], /^<span class="truncate">Name<\/span><svg/);
  // An owner's name is at most 10rem, cut with an ellipsis and named whole in its title (the
  // design system's avatar beside it never shrinks).
  const owner = [
    ...rowOf(html, named.id).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g),
  ][2][1];
  assert.match(
    owner,
    new RegExp(
      `<span class="max-w-40 truncate" title="${long}">${long}</span>`,
    ),
  );
  assert.match(owner, /data-slot="person-avatar"/);
});

test("a row shows its owner as You or by name, its times as date and time, and an em dash read as Unknown", () => {
  const { team, mine, theirs, colleagues, own, library } = teamFolder();
  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = browserOf(renderShell());
  const when = ui.formatWhen;
  const unknown = "—[sr:Unknown]";
  // Name, Kind, Owner, Created, Last edited, Status, then the "…" menu.
  assert.deepEqual(cells(rowOf(html, mine.id)).slice(1), [
    "Folder",
    "You",
    when(mine.createdAt),
    when(mine.updatedAt),
    "",
    "",
  ]);
  assert.deepEqual(cells(rowOf(html, theirs.id)).slice(1), [
    "Folder",
    "Ola Other",
    unknown,
    unknown,
    "",
    "",
  ]);
  // The owner's picture sits before their name.
  assert.match(
    rowOf(html, theirs.id),
    /data-slot="person-avatar"[\s\S]*?Ola Other/,
  );
  // A colleague's draft names its owner; the person's own draft is "You".
  assert.deepEqual(cells(rowOf(html, colleagues.id)).slice(1, 5), [
    "Diagram",
    "Ola Other",
    when(colleagues.createdAt),
    when(colleagues.updatedAt),
  ]);
  assert.deepEqual(cells(rowOf(html, own.id)).slice(1, 5), [
    "Diagram",
    "You",
    when(own.createdAt),
    when(own.updatedAt),
  ]);
  // An older server's library entry: no owner, no times.
  assert.deepEqual(cells(rowOf(html, library.id)).slice(2, 5), [
    unknown,
    unknown,
    unknown,
  ]);
  // The times carry the time of day, not only the date.
  assert.match(when(own.updatedAt), /\d{1,2}:\d{2}/);
  // The narrow columns' cells give way with their headers.
  assert.equal(
    [
      ...rowOf(html, own.id).matchAll(
        /<td[^>]*class="[^"]*@max-3xl:hidden[^"]*"/g,
      ),
    ].length,
    2,
  );
});

test("on a phone the list keeps Name and Status, both sortable, and the toolbar has the Sort menu", () => {
  const { team } = teamFolder();
  window.innerWidth = PHONE;
  ui.explorerStore.set({ open: true, folderId: team.id });
  const html = renderShell();
  assert.deepEqual(
    headers(browserOf(html)).map((head) => head.key),
    ["name", "status"],
  );
  const toolbar = html.slice(html.indexOf('data-slot="explorer-toolbar"'));
  assert.match(
    toolbar,
    /<button(?=[^>]*aria-label="Sort")(?=[^>]*data-explorer-sort-menu="")/,
  );
});

test("the toolbar's Sort menu is an icon button named Sort with a menu, in every layout", () => {
  const { team } = teamFolder();
  for (const layout of ["grid", "list", "columns"]) {
    ui.explorerStore.set({ open: true, folderId: team.id, layout });
    const html = renderShell();
    const toolbar = html.slice(
      html.indexOf('data-slot="explorer-toolbar"'),
      html.indexOf('data-slot="explorer-browser"'),
    );
    const trigger = toolbar.match(
      /<button(?=[^>]*data-explorer-sort-menu="")[^>]*>[\s\S]*?<\/button>/,
    )?.[0];
    assert.ok(trigger, `${layout}: the Sort button is in the toolbar`);
    assert.match(trigger, /aria-label="Sort"/);
    assert.match(trigger, /aria-haspopup="menu"/);
    assert.match(trigger, /lucide-arrow-up-down/);
  }
});

// ── The sort ──────────────────────────────────────────────────────────────────────────────

/** The listing of `teamFolder()` in `sort`, as names. */
function sortedNames(fixture, key, direction) {
  const items = ui.explorerItems(
    fixture.team,
    [fixture.team, fixture.mine, fixture.theirs],
    ui.managedNavStore.get().documents[fixture.team.id],
  );
  return ui
    .sortExplorerItems(items, { key, direction }, SUBJECT)
    .map((item) => ui.itemFacts(item, SUBJECT).name);
}

test("every key sorts both ways, folders always before documents, a missing value last both ways", () => {
  const fixture = teamFolder();
  const cases = {
    // Folders first; then by the key.
    name: [
      ["Archive", "Payments", "Accounts", "Billing", "Payments landscape"],
      ["Payments", "Archive", "Payments landscape", "Billing", "Accounts"],
    ],
    // Folders tie on kind (by name); the library entry is a diagram too.
    kind: [
      ["Archive", "Payments", "Accounts", "Billing", "Payments landscape"],
      ["Archive", "Payments", "Accounts", "Billing", "Payments landscape"],
    ],
    owner: [
      ["Archive", "Payments", "Billing", "Accounts", "Payments landscape"],
      ["Payments", "Archive", "Accounts", "Billing", "Payments landscape"],
    ],
    created: [
      ["Payments", "Archive", "Accounts", "Billing", "Payments landscape"],
      ["Payments", "Archive", "Billing", "Accounts", "Payments landscape"],
    ],
    modified: [
      ["Payments", "Archive", "Billing", "Accounts", "Payments landscape"],
      ["Payments", "Archive", "Accounts", "Billing", "Payments landscape"],
    ],
    // Draft before Published; folders have no status (name order, both ways).
    status: [
      ["Archive", "Payments", "Accounts", "Billing", "Payments landscape"],
      ["Archive", "Payments", "Payments landscape", "Accounts", "Billing"],
    ],
  };
  assert.deepEqual(Object.keys(cases), [...ui.EXPLORER_SORT_KEYS]);
  for (const [key, [ascending, descending]] of Object.entries(cases)) {
    assert.deepEqual(
      sortedNames(fixture, key, "ascending"),
      ascending,
      `${key} ascending`,
    );
    assert.deepEqual(
      sortedNames(fixture, key, "descending"),
      descending,
      `${key} descending`,
    );
  }
});

test("names compare numerically and case-blind; equal values break on the name, then the id", () => {
  const parent = folder({ name: "Team", ownerIds: [OTHER] });
  const docs = [
    documentBody({ folderId: parent.id, title: "item 10" }),
    documentBody({ folderId: parent.id, title: "Item 9" }),
    documentBody({ folderId: parent.id, title: "item 9" }),
  ];
  const items = ui.explorerItems(parent, [parent], READY(docs));
  // Given in reverse, so a stable sort alone would keep the equal names in the wrong order.
  const reversed = [...items].reverse();
  const byName = ui.sortExplorerItems(
    reversed,
    ui.DEFAULT_EXPLORER_SORT,
    SUBJECT,
  );
  const [ten, nineUpper, nineLower] = docs;
  const nines = [nineUpper, nineLower].sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(
    byName.map((item) => item.id),
    [...nines.map((doc) => doc.id), ten.id],
  );
  // The same owner ("You") for all: by name, then id, whichever way the owner sorts.
  for (const direction of ["ascending", "descending"]) {
    assert.deepEqual(
      ui
        .sortExplorerItems(reversed, { key: "owner", direction }, SUBJECT)
        .map((item) => item.id),
      [...nines.map((doc) => doc.id), ten.id],
      `owner ${direction}`,
    );
  }
  // Sorting does not reorder the listing it was given.
  const given = items.map((item) => item.id);
  ui.sortExplorerItems(
    items,
    { key: "name", direction: "descending" },
    SUBJECT,
  );
  assert.deepEqual(
    items.map((item) => item.id),
    given,
  );
});

test("the default (Name, ascending) is the explorer's order: fixed folders first, as before", () => {
  const parent = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const zeta = folder({ name: "zeta", parentId: parent.id });
  const alpha = folder({ name: "Alpha", parentId: parent.id });
  // A fixed folder (Public's, DG-297: Personal has none) sorts before the others.
  const diagrams = folder({
    name: "Assets",
    parentId: parent.id,
    slot: "public-assets",
  });
  const late = documentBody({ folderId: parent.id, title: "Zoning" });
  const early = documentBody({ folderId: parent.id, title: "architecture" });
  const items = ui.explorerItems(
    parent,
    [parent, zeta, alpha, diagrams],
    READY([late, early]),
  );
  assert.deepEqual(
    ui
      .sortExplorerItems(items, ui.DEFAULT_EXPLORER_SORT, SUBJECT)
      .map((item) => item.id),
    items.map((item) => item.id),
  );
  assert.deepEqual(
    ui
      .sortExplorerItems(
        items,
        { key: "name", direction: "descending" },
        SUBJECT,
      )
      .map((item) => item.id),
    [zeta.id, alpha.id, diagrams.id, late.id, early.id],
  );
});

test("a header sorts its column ascending, then descending; the menu's choice is the same state", () => {
  const { team, mine, theirs, colleagues, own, library } = teamFolder();
  ui.explorerStore.set({ open: true, folderId: team.id });
  const sortOf = () =>
    headers(browserOf(renderShell()))
      .filter((head) => head.ariaSort !== "none")
      .map((head) => [head.key, head.ariaSort, head.arrow]);

  ui.explorerActions.sortBy("modified");
  assert.deepEqual(sortOf(), [["modified", "ascending", "up"]]);
  ui.explorerActions.sortBy("modified");
  assert.deepEqual(sortOf(), [["modified", "descending", "down"]]);
  // Last edited, newest first: folders first, then the documents, the one without a time last.
  assert.deepEqual(orderOf(renderShell()), [
    mine.id,
    theirs.id,
    own.id,
    colleagues.id,
    library.id,
  ]);
  // Another header starts ascending.
  ui.explorerActions.sortBy("owner");
  assert.deepEqual(sortOf(), [["owner", "ascending", "up"]]);
  // The Sort menu sets the very state the headers show.
  ui.explorerActions.setSort({ key: "created", direction: "descending" });
  assert.deepEqual(sortOf(), [["created", "descending", "down"]]);
  assert.deepEqual(ui.explorerStore.get().sort, {
    key: "created",
    direction: "descending",
  });
  // Something that is no sort changes nothing.
  ui.explorerActions.setSort({ key: "size", direction: "descending" });
  ui.explorerActions.setSort({ key: "name", direction: "up" });
  assert.deepEqual(ui.explorerStore.get().sort, {
    key: "created",
    direction: "descending",
  });
  // The grid and the columns follow the same order.
  ui.explorerActions.setSort({ key: "name", direction: "descending" });
  const descending = [mine.id, theirs.id, library.id, colleagues.id, own.id];
  for (const layout of ["list", "grid"]) {
    ui.explorerStore.set({ layout });
    assert.deepEqual(orderOf(renderShell()), descending, layout);
  }
  ui.explorerStore.set({ layout: "columns" });
  const columns = renderShell();
  const lastColumn = columns.slice(
    columns.lastIndexOf('data-slot="explorer-column"'),
  );
  assert.deepEqual(
    [...lastColumn.matchAll(/data-explorer-item="([^"]+)"/g)].map(
      ([, id]) => id,
    ),
    descending,
  );
});

test("a re-sort keeps the selection on the same item", () => {
  const { team, own } = teamFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, selection: own.id });
  const selected = (html) =>
    [...browserOf(html).matchAll(/<tr[^>]*>/g)]
      .map(([tag]) => tag)
      .filter((tag) => /aria-selected="true"/.test(tag))
      .map((tag) => tag.match(/data-explorer-item="([^"]+)"/)?.[1]);
  assert.deepEqual(selected(renderShell()), [own.id]);
  const before = orderOf(renderShell()).indexOf(own.id);
  ui.explorerActions.sortBy("name");
  const html = renderShell();
  assert.notEqual(orderOf(html).indexOf(own.id), before, "the row moved");
  assert.equal(ui.explorerStore.get().selection, own.id);
  assert.deepEqual(selected(html), [own.id]);
});

test("the sort is kept per account, and a stored value that is no sort falls back to Name ascending", () => {
  const A = { tenantId: TENANT, id: SUBJECT };
  const B = { tenantId: TENANT, id: OTHER };
  const keyOf = (account) =>
    `atlas.managed.${ui.EXPLORER_SORT_STORAGE_NAME}.v1:${account.tenantId}:${account.id}`;
  ui.setStorageAccount(A);
  assert.deepEqual(ui.explorerStore.get().sort, ui.DEFAULT_EXPLORER_SORT);
  ui.explorerActions.setSort({ key: "modified", direction: "descending" });
  assert.deepEqual(JSON.parse(storage.get(keyOf(A))), {
    key: "modified",
    direction: "descending",
  });
  // Another account has its own (here none yet), never the previous one's.
  ui.setStorageAccount(B);
  assert.deepEqual(ui.explorerStore.get().sort, ui.DEFAULT_EXPLORER_SORT);
  ui.setStorageAccount(A);
  assert.deepEqual(ui.explorerStore.get().sort, {
    key: "modified",
    direction: "descending",
  });
  // What a later version or a hand edit might leave behind falls back to the default.
  for (const stored of [
    '{"key":"size","direction":"ascending"}',
    '{"key":"name","direction":"up"}',
    '{"key":"name","direction":"ascending","extra":1}',
    '["name","ascending"]',
    '"name"',
    "not json",
  ]) {
    storage.set(keyOf(B), stored);
    ui.setStorageAccount(null);
    ui.setStorageAccount(B);
    assert.deepEqual(
      ui.explorerStore.get().sort,
      ui.DEFAULT_EXPLORER_SORT,
      stored,
    );
  }
});

test("headerSort and ariaSort: a new column ascending, the same column flips", () => {
  const sort = { key: "name", direction: "ascending" };
  assert.deepEqual(ui.headerSort(sort, "kind"), {
    key: "kind",
    direction: "ascending",
  });
  assert.deepEqual(ui.headerSort(sort, "name"), {
    key: "name",
    direction: "descending",
  });
  assert.deepEqual(
    ui.headerSort({ key: "name", direction: "descending" }, "name"),
    sort,
  );
  assert.equal(ui.ariaSort(sort, "name"), "ascending");
  assert.equal(ui.ariaSort(sort, "kind"), "none");
  assert.equal(ui.isExplorerSort(sort), true);
  assert.equal(ui.isExplorerSort(null), false);
});

// ── Folder counts ─────────────────────────────────────────────────────────────────────────

/** A load the test settles itself. */
function deferredLoads() {
  const calls = [];
  const load = (folderId) =>
    new Promise((resolve, reject) => {
      calls.push({ folderId, resolve, reject });
    });
  return { calls, load };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("each folder is loaded once, at most four at a time, the rest in the order they came into view", async () => {
  assert.equal(ui.FOLDER_COUNT_LOADS, 4);
  const { calls, load } = deferredLoads();
  const listed = new Set(["already"]);
  const queue = ui.createFolderLoadQueue({
    load,
    listed: (id) => listed.has(id),
  });
  for (const id of ["a", "b", "a", "already", "c", "d", "e", "f", "e"])
    queue.request(id);
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["a", "b", "c", "d"],
  );
  assert.equal(queue.running(), 4);
  assert.deepEqual(queue.waiting(), ["e", "f"]);
  // One finishes: the next in line starts, never more than four.
  listed.add("a");
  calls[0].resolve();
  await tick();
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["a", "b", "c", "d", "e"],
  );
  assert.equal(queue.running(), 4);
  // A failure is not retried, and the queue goes on.
  calls[1].reject(new Error("offline"));
  await tick();
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["a", "b", "c", "d", "e", "f"],
  );
  queue.request("b");
  queue.request("a");
  for (const call of calls.slice(2)) call.resolve();
  await tick();
  assert.equal(calls.length, 6, "no folder is asked for twice");
  assert.equal(queue.running(), 0);
});

test("closing the explorer drops the loads that still wait", async () => {
  const { calls, load } = deferredLoads();
  const queue = ui.createFolderLoadQueue({ load, listed: () => false });
  for (const id of ["a", "b", "c", "d", "e", "f"]) queue.request(id);
  assert.equal(calls.length, 4);
  queue.close();
  assert.deepEqual(queue.waiting(), []);
  for (const call of calls) call.resolve();
  await tick();
  queue.request("g");
  await tick();
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["a", "b", "c", "d"],
  );
});

test("a folder that leaves the view before its load starts is dropped; the others load (task 14)", async () => {
  const { calls, load } = deferredLoads();
  const queue = ui.createFolderLoadQueue({ load, listed: () => false });
  for (const id of ["a", "b", "c", "d", "e", "f", "g"]) queue.request(id);
  assert.deepEqual(queue.waiting(), ["e", "f", "g"]);
  // "e" scrolled away before its turn; "a" is already loading, so its cancel changes nothing.
  queue.cancel("e");
  queue.cancel("a");
  assert.deepEqual(queue.waiting(), ["f", "g"]);
  assert.equal(queue.running(), 4);
  for (let round = 0; round < 3; round += 1) {
    for (const call of calls) call.resolve();
    await tick();
  }
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["a", "b", "c", "d", "f", "g"],
    "the dropped folder never loads, the others all do",
  );
  assert.equal(queue.running(), 0);
  // Back in view, the dropped folder is asked for again and loads once; a loaded one never again.
  queue.request("e");
  queue.request("e");
  queue.request("a");
  await tick();
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["a", "b", "c", "d", "f", "g", "e"],
  );
});

/** An IntersectionObserver the test drives. */
function fakeObserver() {
  const observers = [];
  class Observer {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.connected = true;
      observers.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    disconnect() {
      this.connected = false;
    }
    show(isIntersecting) {
      if (this.connected)
        this.callback(
          this.targets.map((target) => ({ target, isIntersecting })),
        );
    }
  }
  return { Observer, observers };
}

test("a folder's card or row asks for its count as it comes into view, and cancels as it leaves", () => {
  const { Observer, observers } = fakeObserver();
  const asked = [];
  const cancelled = [];
  const watch = (element, id, Kind = Observer) =>
    ui.watchFolderCount(
      element,
      id,
      (folderId) => asked.push(folderId),
      Kind,
      (folderId) => cancelled.push(folderId),
    );
  const element = {};
  const stop = watch(element, "folder-1");
  assert.equal(observers.length, 1);
  assert.deepEqual(observers[0].targets, [element]);
  observers[0].show(false);
  assert.deepEqual(asked, [], "not before it is in view");
  assert.deepEqual(cancelled, [], "nothing to cancel before it was asked");
  observers[0].show(true);
  observers[0].show(true);
  assert.deepEqual(asked, ["folder-1"], "once while it stays in view");
  // Scrolled away (task 14): cancelled; back again: asked again.
  observers[0].show(false);
  assert.deepEqual(cancelled, ["folder-1"]);
  observers[0].show(true);
  assert.deepEqual(asked, ["folder-1", "folder-1"]);
  // Unmounted while asked: cancelled, and the observer stops.
  stop();
  assert.deepEqual(cancelled, ["folder-1", "folder-1"]);
  assert.equal(observers[0].connected, false);
  // Unmounted before it came into view: nothing is asked or cancelled.
  const early = watch({}, "folder-2");
  early();
  observers[1].show(true);
  assert.deepEqual(asked, ["folder-1", "folder-1"]);
  assert.deepEqual(cancelled, ["folder-1", "folder-1"]);
  // Without an observer (a static render) nothing is asked and nothing breaks.
  watch({}, "folder-3", undefined)();
  assert.deepEqual(asked, ["folder-1", "folder-1"]);
});

test("a fast scroll past many folders loads only the ones still on screen (task 14)", async () => {
  const { Observer, observers } = fakeObserver();
  const { calls, load } = deferredLoads();
  const queue = ui.createFolderLoadQueue({ load, listed: () => false });
  const ids = Array.from({ length: 12 }, (_, index) => `folder-${index}`);
  const stops = ids.map((id) =>
    ui.watchFolderCount(
      {},
      id,
      (folderId) => queue.request(folderId),
      Observer,
      (folderId) => queue.cancel(folderId),
    ),
  );
  // Each folder scrolls into view and out again; only the last two stay on screen.
  observers.forEach((observer, index) => {
    observer.show(true);
    if (index < 10) observer.show(false);
  });
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["folder-0", "folder-1", "folder-2", "folder-3"],
    "the first four had started before they left",
  );
  assert.deepEqual(queue.waiting(), ["folder-10", "folder-11"]);
  for (let round = 0; round < 3; round += 1) {
    for (const call of calls) call.resolve();
    await tick();
  }
  assert.deepEqual(
    calls.map((call) => call.folderId),
    ["folder-0", "folder-1", "folder-2", "folder-3", "folder-10", "folder-11"],
  );
  // Unmounting the rest cancels nothing that is not waiting.
  for (const stop of stops) stop();
  assert.equal(queue.running(), 0);
});

test("the open explorer loads a folder through the store's own path; a closed one asks nothing", async () => {
  const { theirs } = teamFolder();
  const documents = () => ui.managedNavStore.get().documents;
  ui.requestFolderCount(theirs.id);
  assert.equal(documents()[theirs.id], undefined, "closed: nothing loads");
  ui.explorerStore.set({ open: true });
  const fetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    throw new TypeError("offline");
  };
  try {
    ui.requestFolderCount(theirs.id);
    ui.requestFolderCount(theirs.id);
    // The store's `loadDocuments`: the folder's listing is loading.
    assert.equal(documents()[theirs.id]?.status, "loading");
    await tick();
    await tick();
    assert.ok(asked.length > 0, "the store asked the server");
    assert.ok(
      asked.every((url) => url.includes(theirs.id) || url.includes("folder")),
    );
  } finally {
    globalThis.fetch = fetch;
    ui.explorerStore.set({ open: false });
  }
});

test("a loaded folder's row and card say how many items it holds; unknown or failed say Folder", () => {
  const { team, mine, theirs } = teamFolder();
  const nested = documentBody({ folderId: mine.id, title: "Nested" });
  ui.managedNavStore.set({
    documents: {
      ...ui.managedNavStore.get().documents,
      [mine.id]: READY([nested, documentBody({ folderId: mine.id })]),
      [theirs.id]: {
        status: "error",
        error: "offline",
        items: [],
        cursors: { mine: null, "shared-drafts": null, library: null },
      },
    },
  });
  ui.explorerStore.set({ open: true, folderId: team.id });
  const list = browserOf(renderShell());
  assert.equal(cells(rowOf(list, mine.id))[1], "Folder · 2 items");
  assert.equal(cells(rowOf(list, theirs.id))[1], "Folder");
  ui.explorerStore.set({ layout: "grid" });
  const grid = browserOf(renderShell());
  const cardText = (id) => {
    const from = grid.indexOf(`data-explorer-item="${id}"`);
    return grid.slice(
      from,
      grid.indexOf('data-slot="browser-result"', from + 1),
    );
  };
  // The card's line under its owner: kind, count, then when it changed.
  assert.match(cardText(mine.id), /data-slot="item-meta">Folder · 2 items · /);
  // Failed, with no known date: just its kind.
  assert.match(cardText(theirs.id), /data-slot="item-meta">Folder</);
});

test("a folder with documents past its first page says N+ items on its row and card", () => {
  const { team, mine } = teamFolder();
  const first = READY([
    documentBody({ folderId: mine.id, title: "One" }),
    documentBody({ folderId: mine.id, title: "Two" }),
  ]);
  ui.managedNavStore.set({
    documents: {
      ...ui.managedNavStore.get().documents,
      [mine.id]: { ...first, cursors: { ...first.cursors, library: "next" } },
    },
  });
  ui.explorerStore.set({ open: true, folderId: team.id });
  const list = browserOf(renderShell());
  assert.equal(cells(rowOf(list, mine.id))[1], "Folder · 2+ items");
  ui.explorerStore.set({ layout: "grid" });
  const grid = browserOf(renderShell());
  const from = grid.indexOf(`data-explorer-item="${mine.id}"`);
  const card = grid.slice(
    from,
    grid.indexOf('data-slot="browser-result"', from + 1),
  );
  assert.match(
    card,
    /data-slot="item-meta">Folder · 2\+ items · /,
    "the card's line under its owner",
  );
  assert.match(card, />2\+ items</, "the card's cover");
  // The whole listing known: the exact count, singular for one.
  assert.equal(
    ui.EXPLORER_LABELS.itemCount({ count: 1, more: false }),
    "1 item",
  );
  assert.equal(
    ui.EXPLORER_LABELS.itemCount({ count: 1, more: true }),
    "1+ items",
  );
  assert.equal(ui.EXPLORER_LABELS.folderSummary(null), "Folder");
});

// ── The detail panel ──────────────────────────────────────────────────────────────────────

/** The detail panel's facts, as [term, value] pairs. */
const factsOf = (html) => {
  const details = html.slice(html.search(/<aside[^>]*aria-label="Details"/));
  return [
    ...details.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]*)<\/dd>/g),
  ].map(([, term, value]) => [term, value]);
};

test("the detail panel shows a document's and a folder's Created and Last edited times", () => {
  const { team, mine, own, theirs } = teamFolder();
  ui.explorerStore.set({ open: true, folderId: team.id, selection: own.id });
  const doc = factsOf(renderShell());
  assert.deepEqual(
    doc.filter(([term]) => term === "Created" || term === "Last edited"),
    [
      ["Created", ui.formatWhen(own.createdAt)],
      ["Last edited", ui.formatWhen(own.updatedAt)],
    ],
  );
  ui.explorerStore.set({ selection: mine.id });
  const folderFacts = factsOf(renderShell());
  assert.deepEqual(
    folderFacts.filter(
      ([term]) => term === "Created" || term === "Last edited",
    ),
    [
      ["Created", ui.formatWhen(mine.createdAt)],
      ["Last edited", ui.formatWhen(mine.updatedAt)],
    ],
  );
  // Unknown times are left out, as every missing fact is.
  ui.explorerStore.set({ selection: theirs.id });
  assert.equal(
    factsOf(renderShell()).some(([term]) => term === "Created"),
    false,
  );
});
