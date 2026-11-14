/**
 * DG-261 (owner 2026-10-27): the Explorer grid's project cards. One `listProjects` read per grid
 * view (`scope: "all"`, and `"mine"` inside Personal, archived projects included), cards matched
 * to folder tiles by `folderId`; any other item, a project folder without a card, and a view
 * with no project folder keep the ordinary tile and read nothing. The project card drawn in a
 * grid cell has no link of its own and keeps the tile's "…" menu.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { folder, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/explorer/explorer-project-cards.ts");
const { ProjectCardView } = await load("src/managed/project/project-card.tsx");

function projectFolder(name) {
  const documentId = uuid();
  const one = folder({
    name,
    profile: {
      kind: "project",
      documentId,
      name,
      slug: name.toLowerCase(),
      iconDocumentId: null,
      stage: "idea",
      type: "software",
    },
  });
  return { kind: "folder", id: one.id, folder: one };
}

function card(item, overrides = {}) {
  return {
    folderId: item.id,
    documentId: item.folder.profile.documentId,
    name: item.folder.name,
    slug: item.folder.profile.slug,
    type: "software",
    stage: "idea",
    summary: "",
    iconDocumentId: null,
    coverDocumentId: null,
    owner: null,
    contributorCount: 0,
    followerCount: 0,
    tags: [],
    products: [],
    lastRelease: null,
    lastActivityAt: "2026-10-25T10:00:00Z",
    draft: false,
    publicationId: null,
    etag: '"doc-1"',
    permissions: { setStage: false },
    following: false,
    ...overrides,
  };
}

const plain = { kind: "folder", id: uuid(), folder: folder({ name: "Plain" }) };
const doc = { kind: "document", id: uuid() };

test("cards are matched to project folder tiles by folderId; everything else keeps its tile", () => {
  const atlas = projectFolder("Atlas");
  const orbit = projectFolder("Orbit");
  const cards = model.projectCardsByFolder([[card(atlas)]]);
  assert.equal(model.cardForItem(atlas, cards)?.name, "Atlas");
  // A project folder whose card did not come back (past the page, no access yet): its tile.
  assert.equal(model.cardForItem(orbit, cards), null);
  // A plain folder or a document never takes a card, even one filed under its id.
  const stray = model.projectCardsByFolder([
    [card(atlas, { folderId: plain.id }), card(atlas, { folderId: doc.id })],
  ]);
  assert.equal(model.cardForItem(plain, stray), null);
  assert.equal(model.cardForItem(doc, stray), null);
  // Before the read returns the map is empty: every tile stays.
  assert.equal(model.cardForItem(atlas, new Map()), null);
});

test("cards from both reads are merged; a folder listed twice keeps its first card", () => {
  const atlas = projectFolder("Atlas");
  const draft = projectFolder("Draft");
  const cards = model.projectCardsByFolder([
    [card(atlas, { stage: "live" })],
    [card(atlas, { stage: "idea" }), card(draft, { draft: true })],
  ]);
  assert.equal(cards.size, 2);
  assert.equal(cards.get(atlas.id).stage, "live");
  assert.equal(cards.get(draft.id).draft, true);
});

test("one read per view: every project, plus the caller's drafts inside Personal, archived included", () => {
  assert.deepEqual(model.projectCardQueries(false), [
    { scope: "all", archived: true, limit: 100 },
  ]);
  assert.deepEqual(model.projectCardQueries(true), [
    { scope: "all", archived: true, limit: 100 },
    { scope: "mine", archived: true, limit: 100 },
  ]);
  assert.equal(model.PROJECT_CARDS_LIMIT, 100);
});

test("a view with no project folder reads nothing; the key follows the folder, Personal and its project folders", () => {
  const atlas = projectFolder("Atlas");
  const orbit = projectFolder("Orbit");
  const here = uuid();
  assert.equal(model.projectCardsKey(here, false, [plain, doc]), null);
  assert.equal(model.projectCardsKey(here, false, []), null);
  const key = model.projectCardsKey(here, false, [atlas, plain, orbit]);
  assert.ok(key);
  // The order the folder lists them in does not matter; a plain item does not count.
  assert.equal(model.projectCardsKey(here, false, [orbit, doc, atlas]), key);
  // A project folder added, Personal, or another folder: another view.
  assert.notEqual(model.projectCardsKey(here, false, [atlas]), key);
  assert.notEqual(model.projectCardsKey(here, true, [atlas, orbit]), key);
  assert.notEqual(model.projectCardsKey(uuid(), false, [atlas, orbit]), key);
});

test("in a grid cell the card's name is no link and the cell's menu shows; the board's card keeps both as they were", () => {
  const atlas = projectFolder("Atlas");
  const one = card(atlas);
  const menu = h("button", { "data-slot": "item-actions" }, "…");
  const cell = renderToStaticMarkup(
    h(ProjectCardView, {
      card: one,
      embed: true,
      linked: false,
      actions: menu,
    }),
  );
  assert.doesNotMatch(cell, /<a[\s>]/);
  assert.match(cell, />Atlas<\/h3>/);
  assert.match(cell, /data-slot="item-actions"/);
  assert.doesNotMatch(cell, /data-slot="project-card-open"/);
  assert.doesNotMatch(cell, /draggable/);
  // The `::project` card (embed, linked by default) and the board's card: one stretched link.
  for (const props of [{ embed: true }, {}]) {
    const html = renderToStaticMarkup(
      h(ProjectCardView, { card: one, ...props }),
    );
    assert.equal(html.match(/<a /g)?.length, 1);
    assert.ok(html.includes(`href="#m/doc/${one.documentId}"`));
  }
});
