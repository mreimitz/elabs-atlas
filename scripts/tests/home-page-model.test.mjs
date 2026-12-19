/**
 * DG-489 steps 6 to 11: the pure parts of the Home page. Owning a document from the existing
 * reads, Earlier's filters and row state, New in Public's pick, what each Needs-you and Since row
 * says and where its one action goes, and the quiet-day line. No React, no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const NOW = new Date(2026, 10, 30, 14, 0, 0); // Monday 30 Nov 2026, 14:00, local
const HOUR = 3_600_000;
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
const DOC = "11111111-1111-4111-8111-111111111111";
const THREAD = "22222222-2222-4222-8222-222222222222";
const PROPOSAL = "33333333-3333-4333-8333-333333333333";
const PUB = "44444444-4444-4444-8444-444444444444";
const actor = { id: "u1", displayName: "Anna Keller" };

test("a person owns a document through a recent entry without an owner, or the mine listing", () => {
  const mineOwner = { owner: undefined };
  const theirs = { owner: { id: "u2", displayName: "Jonas" } };
  assert.equal(ui.ownsDocumentFrom([theirs, mineOwner], null), true);
  assert.equal(ui.ownsDocumentFrom([theirs], { items: [{}] }), true);
  assert.equal(ui.ownsDocumentFrom([theirs], { items: [] }), false);
  // A failed mine read counts as none.
  assert.equal(ui.ownsDocumentFrom([theirs], null), false);
  assert.equal(ui.ownsDocumentFrom([], null), false);
});

test("Earlier's filters are All, Diagrams, Documents, Stories and By assistant, each one recent query", () => {
  assert.deepEqual(
    ui.EARLIER_FILTERS.map(([, label]) => label),
    ["All", "Diagrams", "Documents", "Stories", "By assistant"],
  );
  assert.equal(ui.earlierQuery("all"), null);
  assert.deepEqual(ui.earlierQuery("diagram"), { kind: "diagram" });
  assert.deepEqual(ui.earlierQuery("doc"), { kind: "doc" });
  assert.deepEqual(ui.earlierQuery("story"), { kind: "story" });
  assert.deepEqual(ui.earlierQuery("assistant"), { by: "assistant" });
});

test("an Earlier row states its last action and when, without a leading 'on'", () => {
  assert.equal(
    ui.earlierState({ lastAction: "opened", at: ago(30 * HOUR) }, NOW),
    "Opened yesterday",
  );
  assert.equal(
    ui.earlierState(
      { lastAction: "edited", at: new Date(2026, 10, 20, 9).toISOString() },
      NOW,
    ),
    "Edited Nov 20",
  );
  assert.equal(
    ui.earlierState({ lastAction: "assistant-edited", at: ago(2 * HOUR) }, NOW),
    "Assistant edited 2 hours ago",
  );
});

test("New in Public: only Public work, newest publication first, four at most", () => {
  const folders = [
    { id: "pub", parentId: null, slot: "public-root" },
    { id: "pub-docs", parentId: "pub", slot: undefined },
    { id: "personal", parentId: null, slot: "personal-root" },
  ];
  const item = (id, folderId, kind, day) => ({
    id,
    folderId,
    kind,
    title: id,
    publishedAt: new Date(2026, 10, day).toISOString(),
  });
  const items = [
    item("old", "pub", "diagram", 1),
    item("doc", "pub-docs", "doc", 20),
    item("story", "pub", "story", 18),
    item("mine", "personal", "diagram", 29),
    item("picture", "pub", "image", 28),
    item("theme", "pub", "theme", 27),
    item("entry", "pub", "catalog-entry", 26),
    item("design", "pub", "document-design", 25),
    item("package", "pub", "design-package", 24),
    item("part", "pub", "component", 10),
    item("plan", "pub-docs", "diagram", 5),
  ];
  assert.deepEqual(
    ui.newInPublic(items, folders).map((i) => i.id),
    ["doc", "story", "part", "plan"],
  );
  assert.deepEqual(
    ui.newInPublic(items, folders, 2).map((i) => i.id),
    ["doc", "story"],
  );
  assert.deepEqual(ui.newInPublic(items, []), []);
  // DG-491: a new user's New in Public is the same order, cut to three rows.
  assert.equal(ui.NEW_IN_PUBLIC_ROWS, 3);
  assert.deepEqual(
    ui.newInPublic(items, folders, ui.NEW_IN_PUBLIC_ROWS).map((i) => i.id),
    ["doc", "story", "part"],
  );
});

test("a mention or reply says who and where, and Reply opens its thread on the document", () => {
  const mention = ui.needsRowText({
    id: `mention:${THREAD}`,
    kind: "mention",
    actor,
    count: 1,
    createdAt: ago(HOUR),
    excerpt: "Can we split the gateway?",
    document: { documentId: DOC, title: "Platform block view" },
  });
  assert.equal(mention.title, "Anna Keller mentioned you");
  assert.equal(
    mention.detail,
    "Platform block view · “Can we split the gateway?”",
  );
  assert.equal(mention.action.label, "Reply");
  assert.match(mention.action.href, new RegExp(`^#m/doc/${DOC}`));
  assert.match(mention.action.href, new RegExp(`${THREAD}$`));
  const reply = ui.needsRowText({
    id: `reply:${THREAD}`,
    kind: "reply",
    actor: null,
    count: 1,
    createdAt: ago(HOUR),
    excerpt: null,
    document: { documentId: DOC, title: "Notes" },
  });
  assert.equal(reply.title, "Someone replied to you");
  assert.equal(reply.detail, "Notes");
});

test("a review request opens its proposal or folder publication; a template update its publication", () => {
  const proposal = ui.needsRowText({
    id: `review-request:proposal:${PROPOSAL}`,
    kind: "review-request",
    actor: { id: "u3", displayName: "Jonas Weber" },
    count: 1,
    createdAt: ago(HOUR),
    excerpt: null,
    document: { documentId: DOC, title: "Payments" },
  });
  assert.equal(proposal.title, "Jonas Weber asked for a review");
  assert.equal(proposal.detail, "Payments · proposed for Public");
  assert.deepEqual(proposal.action, {
    label: "Review",
    href: `#m/review/${PROPOSAL}`,
  });
  const folder = ui.needsRowText({
    id: `review-request:folder-publication:${PUB}`,
    kind: "review-request",
    actor,
    count: 1,
    createdAt: ago(HOUR),
    excerpt: null,
    folderPublication: { id: PUB, name: "Runbooks" },
  });
  assert.equal(folder.detail, "Runbooks · proposed for Public");
  assert.equal(folder.action.href, `#m/folder-review/${PUB}`);
  const template = ui.needsRowText({
    id: `template-update:${PUB}`,
    kind: "template-update",
    actor: null,
    count: 6,
    createdAt: ago(HOUR),
    excerpt: null,
    template: {
      documentId: DOC,
      title: "corporate",
      version: "1.4.0",
      publicationId: PUB,
    },
  });
  assert.equal(template.title, "corporate 1.4.0 is available");
  assert.equal(template.detail, "6 of your stories follow this template");
  assert.deepEqual(template.action, {
    label: "See what changes",
    href: `#m/pub/${PUB}`,
  });
});

test("starter content runs its own flow; orphaned folders open Settings", () => {
  const starter = ui.needsRowText({
    id: "starter-content",
    kind: "starter-content",
    actor: null,
    count: 1,
    createdAt: ago(HOUR),
    excerpt: null,
  });
  assert.equal(starter.title, "Starter content is unfinished");
  assert.deepEqual(starter.action, {
    label: "Finish adding",
    starterContent: true,
  });
  const orphaned = ui.needsRowText({
    id: "orphaned-folders",
    kind: "orphaned-folders",
    actor: null,
    count: 3,
    createdAt: ago(HOUR),
    excerpt: null,
  });
  assert.equal(orphaned.title, "3 folders have no owner");
  assert.equal(orphaned.action.href, "#settings&tab=users");
});

test("narrow Needs you shows two rows and counts the rest for the inbox", () => {
  const rows = ["a", "b", "c", "d"];
  assert.deepEqual(ui.needsShown(rows, 4, true), { rows: ["a", "b"], more: 2 });
  assert.deepEqual(ui.needsShown(rows, 4, false), { rows, more: 0 });
  // The server cut the list: the total counts what it left out.
  assert.deepEqual(ui.needsShown(rows, 9, false), { rows, more: 5 });
});

test("a Since row says who changed what, with the product's own name on an update", () => {
  const shared = ui.sinceRowText(
    {
      kind: "document-shared",
      actor: { id: "u4", displayName: "Lena Fischer" },
      target: { type: "folder", id: "f1", title: "Runbooks" },
      count: 1,
      at: new Date(2026, 10, 24, 10).toISOString(),
    },
    "Atlas",
    NOW,
  );
  assert.equal(shared.title, "Lena Fischer shared Runbooks with you");
  assert.equal(shared.detail, "Tuesday");
  assert.deepEqual(shared.target, { folderId: "f1" });
  const changes = ui.sinceRowText(
    {
      kind: "folder-changes",
      actor: { id: "u5", displayName: "Louis Caron" },
      target: { type: "folder", id: "f2", title: "Payments" },
      count: 3,
      at: new Date(2026, 10, 20, 10).toISOString(),
    },
    "Atlas",
    NOW,
  );
  assert.equal(changes.title, "Louis Caron changed 3 assets in Payments");
  assert.equal(changes.detail, "Nov 20");
  const project = ui.sinceRowText(
    {
      kind: "project-update",
      actor: { id: "u6", displayName: "Wes Duarte" },
      target: { type: "project", id: DOC, title: "Ledger" },
      count: 1,
      at: new Date(2026, 10, 7, 10).toISOString(),
    },
    "Atlas",
    NOW,
  );
  assert.equal(project.title, "Wes Duarte updated Ledger");
  assert.equal(project.detail, "Project you follow · Nov 7");
  assert.deepEqual(project.target, { href: `#m/doc/${DOC}` });
  const watched = ui.sinceRowText(
    {
      kind: "watched-publication",
      actor: { id: "u7", displayName: "Mara Lind" },
      target: { type: "document", id: DOC, title: "Payments" },
      count: 1,
      at: new Date(2026, 10, 26, 10).toISOString(),
    },
    "Atlas",
    NOW,
  );
  assert.equal(watched.title, "Mara Lind published Payments");
  assert.equal(watched.detail, "Publication you watch · Thursday");
  assert.deepEqual(watched.target, { href: `#m/doc/${DOC}` });
  // A share records no sharer: the row names only what was shared.
  const unnamed = ui.sinceRowText(
    {
      kind: "document-shared",
      actor: null,
      target: { type: "document", id: DOC, title: "Notes" },
      count: 1,
      at: ago(2 * HOUR),
    },
    "Atlas",
    NOW,
  );
  assert.equal(unnamed.title, "Notes was shared with you");
  assert.equal(unnamed.detail, "2 hours ago");
  const release = ui.sinceRowText(
    {
      kind: "product-update",
      actor: null,
      target: { type: "release", id: "2.4.0", title: "2.4.0" },
      count: 1,
      at: ago(HOUR),
    },
    "Orbit",
    NOW,
  );
  assert.equal(release.title, "Orbit was updated. See what is new");
  assert.equal(release.detail, "1 hour ago");
  assert.deepEqual(release.target, { href: "#settings&release=2.4.0" });
});

test("DG-502: a template update names its version step; without one the detail is unchanged", () => {
  const row = (step) => ({
    id: `template-update:${PUB}`,
    kind: "template-update",
    actor: null,
    count: 6,
    createdAt: ago(HOUR),
    excerpt: null,
    template: {
      documentId: DOC,
      title: "corporate",
      version: "1.4.0",
      publicationId: PUB,
      ...(step ? { step } : {}),
    },
  });
  assert.equal(
    ui.needsRowText(row("minor")).detail,
    "6 of your stories follow this template · minor version",
  );
  assert.equal(
    ui.needsRowText(row("patch")).detail,
    "6 of your stories follow this template · patch version",
  );
  assert.equal(
    ui.needsRowText(row()).detail,
    "6 of your stories follow this template",
  );
  assert.equal(
    ui.needsRowText({ ...row("major"), count: 1 }).detail,
    "1 of your stories follows this template · major version",
  );
});

test("DG-502: a folder share names the sharer, a stage move the stage, a product update its headline", () => {
  const folder = ui.sinceRowText(
    {
      kind: "folder-shared",
      actor: { id: "u4", displayName: "Lena Fischer" },
      target: { type: "folder", id: "f1", title: "Runbooks" },
      count: 1,
      at: new Date(2026, 10, 24, 10).toISOString(),
    },
    "Atlas",
    NOW,
  );
  assert.equal(
    folder.title,
    "Lena Fischer shared the folder Runbooks with you",
  );
  assert.equal(folder.detail, "Tuesday");
  assert.deepEqual(folder.target, { folderId: "f1" });
  const someone = ui.sinceRowText(
    {
      kind: "folder-shared",
      actor: null,
      target: { type: "folder", id: "f1", title: "Runbooks" },
      count: 1,
      at: ago(2 * HOUR),
    },
    "Atlas",
    NOW,
  );
  assert.equal(someone.title, "The folder Runbooks was shared with you");
  assert.equal(someone.detail, "2 hours ago");
  const moved = ui.sinceRowText(
    {
      kind: "project-update",
      actor: { id: "u6", displayName: "Wes Duarte" },
      target: { type: "project", id: DOC, title: "Ledger" },
      count: 1,
      at: new Date(2026, 10, 7, 10).toISOString(),
      stage: "released",
    },
    "Atlas",
    NOW,
  );
  assert.equal(moved.title, "Wes Duarte moved Ledger to Released");
  assert.equal(moved.detail, "Project you follow · Nov 7");
  assert.deepEqual(moved.target, { href: `#m/doc/${DOC}` });
  const release = ui.sinceRowText(
    {
      kind: "product-update",
      actor: null,
      target: { type: "release", id: "2.4.0", title: "2.4.0" },
      count: 1,
      at: ago(HOUR),
      headline: "Folder shares on Home",
    },
    "Orbit",
    NOW,
  );
  assert.equal(release.title, "Orbit was updated. See what is new");
  assert.equal(release.detail, "Folder shares on Home");
  assert.deepEqual(release.target, { href: "#settings&release=2.4.0" });
});

test("a quiet day names the day the mark was set", () => {
  assert.equal(
    ui.nothingChangedSince(new Date(2026, 10, 27, 9).toISOString()),
    "Nothing changed since Friday, Nov 27.",
  );
  assert.equal(
    ui.nothingChangedSince("not a date"),
    "Nothing changed since your last visit.",
  );
});

// ── DG-494: Featured in New in Public and the reader's wide card ────────────────────────

const FEATURED_FOLDERS = [
  { id: "pub", parentId: null, slot: "public-root" },
  { id: "personal", parentId: null, slot: "personal-root" },
];
const listed = (id, day, folderId = "pub") => ({
  id,
  folderId,
  kind: "doc",
  title: id,
  publishedAt: new Date(2026, 10, day).toISOString(),
});

test("Featured leads New in Public in its own order, is never repeated and the list stays four", () => {
  const items = [
    listed("a", 20),
    listed("b", 19),
    listed("c", 18),
    listed("d", 17),
    listed("old-1", 1),
    listed("old-2", 2),
  ];
  const featured = [listed("old-1", 1), listed("old-2", 2)];
  const ids = ui
    .newInPublic(items, FEATURED_FOLDERS, undefined, featured)
    .map((i) => i.id);
  assert.deepEqual(ids, ["old-1", "old-2", "a", "b"]);
  assert.equal(new Set(ids).size, ids.length);
  // None featured (the server dropped a withdrawn one): the ordinary list.
  assert.deepEqual(
    ui.newInPublic(items, FEATURED_FOLDERS, undefined, []).map((i) => i.id),
    ["a", "b", "c", "d"],
  );
});

test("a featured publication outside the loaded pages still leads", () => {
  const items = [listed("a", 20), listed("b", 19)];
  const featured = [listed("elsewhere", 3)];
  assert.deepEqual(
    ui
      .newInPublic(items, FEATURED_FOLDERS, undefined, featured)
      .map((i) => i.id),
    ["elsewhere", "a", "b"],
  );
});

test("the reader's first featured publication is the wide card, then three ordinary cards", () => {
  const items = [
    listed("a", 20),
    listed("b", 19),
    listed("c", 18),
    listed("d", 17),
    listed("f", 1),
  ];
  const featured = [{ ...listed("f", 1), summary: "Why", views30d: 12 }];
  const list = ui.newInPublic(items, FEATURED_FOLDERS, undefined, featured);
  const reader = ui.splitLead(list, featured, true);
  assert.equal(reader.lead.id, "f");
  assert.equal(reader.lead.views30d, 12);
  assert.deepEqual(
    reader.cards.map((i) => i.id),
    ["a", "b", "c"],
  );
  // Not the reader: the plain list, four ordinary cards.
  const author = ui.splitLead(list, featured, false);
  assert.equal(author.lead, null);
  assert.equal(author.cards.length, 4);
  // A reader with no featured publication: four ordinary cards.
  const none = ui.splitLead(
    ui.newInPublic(items, FEATURED_FOLDERS, undefined, []),
    [],
    true,
  );
  assert.equal(none.lead, null);
  assert.deepEqual(
    none.cards.map((i) => i.id),
    ["a", "b", "c", "d"],
  );
});

test("the featured words: the label and the views of the last 30 days", () => {
  assert.equal(ui.HOME_PAGE_LABELS.featured, "Featured");
  assert.equal(
    ui.HOME_PAGE_LABELS.viewsLast30Days(1),
    "1 view in the last 30 days",
  );
  assert.equal(
    ui.HOME_PAGE_LABELS.viewsLast30Days(0),
    "0 views in the last 30 days",
  );
});
