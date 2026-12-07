/**
 * DG-200 milestones 1 and 6: Home and Reviews & Trash share one page grid (one left edge and
 * maximum width), the empty state is one component, and the Reviews list groups its rows by
 * folder or diagram with a count and shows no "No description" line. Static markup only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { managedSession } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const SHIM = "/@page-grid-react-shim";
const plugins = [
  {
    name: "page-grid-react-shim",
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
  await runnerImport(`${root}scripts/tests/helpers/page-grid-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;
ui.configureManaged({});

function render(element, session = managedSession()) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.TooltipProvider, null, element),
      ),
    ),
  );
}

/** The padding of the scroll region and the classes of the content column. */
function grid(html) {
  const outer = html.match(/<div[^>]*data-page-grid=""[^>]*>/)?.[0];
  const column = html.match(/<div[^>]*data-page-grid-column=""[^>]*>/)?.[0];
  assert.ok(outer && column, "the page sits in the page grid");
  const cls = (tag) =>
    tag
      .match(/class="([^"]*)"/)[1]
      .split(/\s+/)
      .sort();
  return { outer: cls(outer), column: cls(column) };
}

test("Home and both Reviews & Trash tabs render the same page grid", () => {
  const home = grid(render(h(ui.ManagedHome)));
  for (const tab of ["reviews", "trash"]) {
    const html = render(h(ui.ManagedReviewsAndTrashPage, { tab }));
    const views = grid(html);
    assert.deepEqual(views.outer, home.outer);
    for (const token of ["mx-auto", "w-full", ui.PAGE_GRID_COLUMN])
      assert.ok(views.column.includes(token), token);
    assert.ok(home.column.includes("max-w-7xl"));
    assert.equal(
      views.column.find((c) => c.startsWith("max-w-")),
      home.column.find((c) => c.startsWith("max-w-")),
    );
    const selected = tab === "reviews" ? "Reviews" : "Trash";
    assert.match(
      html,
      new RegExp(`aria-selected="true"[^>]*>${selected}</button>`),
    );
    assert.match(html, /<h1[^>]*>Reviews &amp; Trash<\/h1>/);
  }
});

test("the workspace page offers only tabs the session can read", () => {
  const refused = { allowed: false, reason: "forbidden" };
  for (const [tab, action, available] of [
    ["reviews", "proposal.read", "Trash"],
    ["trash", "document.deleted.read", "Reviews"],
  ]) {
    const html = render(
      h(ui.ManagedReviewsAndTrashPage, { tab }),
      managedSession({ [action]: refused }),
    );
    assert.equal(
      (html.match(/role="tab"[^>]*>(Reviews|Trash)<\/button>/g) ?? []).length,
      1,
    );
    assert.match(
      html,
      new RegExp(`aria-selected="true"[^>]*>${available}</button>`),
    );
  }
});

test("legacy contextual review addresses draw no page underneath the dialog", () => {
  for (const selection of [
    null,
    { kind: "proposal", id: "p1" },
    { kind: "folder", id: "f1" },
  ]) {
    const html = renderToStaticMarkup(
      h(ui.ReviewsRouteRedirect, { selection }),
    );
    assert.equal(html, "");
  }
});

test("the empty state shows an icon, a sentence and an action", () => {
  const html = renderToStaticMarkup(
    h(ui.PageEmptyState, {
      title: "Nothing here",
      action: h("button", null, "Do it"),
    }),
  );
  assert.match(html, /Nothing here/);
  assert.match(html, /<svg/);
  assert.match(html, /Do it/);
});

const summary = (id, folder, name, extra = {}) => ({
  id,
  mode: "initial",
  status: "approved",
  requesterId: "r",
  sourceFolderId: folder,
  destinationFolderId: "d",
  publicFolderId: "p",
  name,
  summary: "",
  itemCount: 2,
  createdAt: "2026-10-01T10:00:00Z",
  decisionAt: null,
  ...extra,
});

test("folder publications group per folder, in the server's order", () => {
  const groups = ui.groupFolderPublications([
    summary("1", "a", "Alpha"),
    summary("2", "b", "Beta"),
    summary("3", "a", "Alpha"),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.title, g.items.map((i) => i.id)]),
    [
      ["Alpha", ["1", "3"]],
      ["Beta", ["2"]],
    ],
  );
});

test("proposals group by the diagram, or by the Public folder, they target", () => {
  const p = (id, doc, folder, path, title) => ({
    id,
    targetDocumentId: doc,
    targetFolderId: folder,
    targetFolderPath: path,
    submittedTitle: title,
  });
  const groups = ui.groupProposals([
    p("1", "d1", null, null, "Payments"),
    p("2", null, "f1", ["Public", "Team"], "New one"),
    p("3", "d1", null, null, "Payments"),
    p("4", null, "f1", ["Public", "Team"], "Another"),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.title, g.items.length]),
    [
      ["Payments", 2],
      ["Public › Team", 2],
    ],
  );
});

test("a folder publication row has no No description line", () => {
  const row = (entry) =>
    render(h(ui.FolderPublicationRow, { entry, subjectId: null }));
  assert.doesNotMatch(row(summary("1", "a", "Alpha")), /No description/);
  assert.match(
    row(summary("1", "a", "Alpha", { summary: "Q4 release" })),
    /Q4 release/,
  );
});
