/**
 * DG-494-C2: "Feature on Home" and "Stop featuring" in a Public publication's item menu.
 *
 * - the entries are offered to administrators only, for a Public publication that is Public work;
 * - one entry at a time: Stop featuring where it is on the list, else Feature on Home, and none
 *   while the list is unknown;
 * - a third is refused with a clear message and nothing is written; a second goes last;
 *   Stop featuring keeps the other in its place;
 * - the client's write: PUT /admin/home/featured with the CSRF token and the ordered ids;
 * - the Home announcement guard takes the whole of what the server's text can hold.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import {
  CSRF,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/home-featured-menu-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

beforeEach(() => ui.resetHomeFeatured());

const listing = fx.library;
const isFeaturedEntry = (label) =>
  label === "Feature on Home" || label === "Stop featuring";
const labelsOf = (featuredIds) =>
  ui
    .documentSurfaceEntries(
      "explorer",
      listing,
      null,
      {},
      [],
      {},
      null,
      featuredIds,
    )
    .map((entry) => entry.label)
    .filter(isFeaturedEntry);

const item = (publicationId) => ({
  id: uuid(),
  folderId: uuid(),
  title: "Landscape",
  kind: "doc",
  owner: { id: uuid(), displayName: "Bea Author" },
  publicationId,
  publicationNumber: 1,
  publishedAt: "2026-11-30T10:00:00.000Z",
  displayMetadataStatus: "recorded",
});

/** A client whose write answers the ids it was sent, as the server does. */
function fakeClient() {
  const writes = [];
  return {
    writes,
    client: () => ({
      setHomeFeatured: async (ids) => {
        writes.push([...ids]);
        return { items: ids.map(item) };
      },
    }),
  };
}

const later = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the entries sit in the Share group, after Publications and before Watch", () => {
  const ids = ui.ITEM_ACTIONS.map((entry) => entry.id);
  assert.equal(ids.indexOf("feature-home"), ids.indexOf("publications") + 1);
  assert.equal(ids.indexOf("unfeature-home"), ids.indexOf("feature-home") + 1);
  assert.equal(ids.indexOf("watch"), ids.indexOf("unfeature-home") + 1);
  for (const id of ["feature-home", "unfeature-home"]) {
    const definition = ui.ITEM_ACTIONS.find((entry) => entry.id === id);
    assert.equal(definition.group, "share");
    assert.equal(definition.dialog, false);
  }
});

test("only an administrator, and only a Public publication that is Public work, is offered them", () => {
  const known = fx.known;
  assert.equal(ui.featurable(fx.sessions.admin, listing, known), true);
  assert.equal(ui.featurable(fx.sessions.reader, listing, known), false);
  assert.equal(ui.featurable(fx.sessions.owner, listing, known), false);
  assert.equal(ui.featurable(null, listing, known), false);
  // Outside Public.
  assert.equal(
    ui.featurable(
      fx.sessions.admin,
      { ...listing, folderId: fx.personalPlain.id },
      known,
    ),
    false,
  );
  // Never published.
  assert.equal(
    ui.featurable(
      fx.sessions.admin,
      { ...listing, publicationId: null },
      known,
    ),
    false,
  );
  for (const kind of [
    "catalog-entry",
    "image",
    "theme",
    "document-design",
    "design-package",
  ])
    assert.equal(
      ui.featurable(fx.sessions.admin, { ...listing, kind }, known),
      false,
      kind,
    );
});

test("one entry at a time, and none while the list is unknown or for a menu that is not asked", () => {
  assert.deepEqual(labelsOf(undefined), []);
  assert.deepEqual(labelsOf(null), []);
  assert.deepEqual(labelsOf([]), ["Feature on Home"]);
  assert.deepEqual(labelsOf([listing.publicationId]), ["Stop featuring"]);
  // Two others are featured: Feature on Home is still offered (it refuses with a message).
  assert.deepEqual(labelsOf([uuid(), uuid()]), ["Feature on Home"]);
});

test("Feature on Home puts the publication last, and refuses a third without writing", async () => {
  const { writes, client } = fakeClient();
  const first = uuid();
  ui.homeFeaturedOffers(listing, [first], client)["feature-home"].run(null);
  await later();
  assert.deepEqual(writes, [[first, listing.publicationId]]);
  assert.deepEqual(ui.knownHomeFeaturedIds(), [first, listing.publicationId]);

  writes.length = 0;
  ui.homeFeaturedOffers(listing, [uuid(), uuid()], client)["feature-home"].run(
    null,
  );
  await later();
  assert.deepEqual(writes, [], "two are set: nothing is sent");
  assert.match(ui.HOME_FEATURED_LABELS.full, /Two publications are already/);
  assert.match(ui.HOME_FEATURED_LABELS.full, /Stop featuring one first/);
});

test("Stop featuring removes only this publication and keeps the other in place", async () => {
  const { writes, client } = fakeClient();
  const other = uuid();
  await ui.stopFeaturing(
    listing,
    listing.publicationId,
    [listing.publicationId, other],
    client,
  );
  assert.deepEqual(writes, [[other]]);
  assert.deepEqual(ui.knownHomeFeaturedIds(), [other]);
  await ui.stopFeaturing(listing, other, [other], client);
  assert.deepEqual(writes.at(-1), []);
});

test("the list is read once and kept; a failed read stays unknown", async () => {
  let reads = 0;
  const ok = () => ({
    getHomeFeatured: async () => {
      reads += 1;
      return { items: [item(listing.publicationId)] };
    },
  });
  await ui.loadHomeFeaturedIds(ok);
  await ui.loadHomeFeaturedIds(ok);
  assert.equal(reads, 1);
  assert.deepEqual(ui.knownHomeFeaturedIds(), [listing.publicationId]);
  ui.resetHomeFeatured();
  await ui.loadHomeFeaturedIds(() => ({
    getHomeFeatured: async () => {
      throw new Error("down");
    },
  }));
  assert.equal(ui.knownHomeFeaturedIds(), null);
});

test("the client's write: PUT /admin/home/featured with the CSRF token and the ordered ids", async () => {
  const [a, b] = [uuid(), uuid()];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "PUT /api/v1/admin/home/featured": () =>
      respond(200, { items: [item(a), item(b)] }),
  });
  const answer = await ui.createManagedClient(fetcher).setHomeFeatured([a, b]);
  assert.deepEqual(
    answer.items.map((i) => i.publicationId),
    [a, b],
  );
  const put = calls.find((c) => c.key === "PUT /api/v1/admin/home/featured");
  assert.equal(put.headers.get("X-CSRF-Token"), CSRF);
  assert.deepEqual(JSON.parse(put.body), { publicationIds: [a, b] });
  await assert.rejects(() =>
    ui.createManagedClient(fetcher).setHomeFeatured(["not-an-id"]),
  );
});

test("the Home note guard takes a block, an item and a count as large as the server's 10000-character text allows", () => {
  const note = (blocks) => ({
    announcement: { id: "a", text: "T.", subject: "T.", blocks },
  });
  const long = "x".repeat(10000);
  assert.equal(
    ui.parseHomeAnnouncement(note([{ kind: "p", text: long }])).announcement
      .blocks.length,
    1,
  );
  assert.throws(() =>
    ui.parseHomeAnnouncement(note([{ kind: "p", text: long + "x" }])),
  );
  const items = Array.from({ length: 2500 }, () => "a");
  assert.equal(
    ui.parseHomeAnnouncement(note([{ kind: "ul", start: 0, items }]))
      .announcement.blocks[0].items.length,
    2500,
  );
  const many = Array.from({ length: 3334 }, () => ({ kind: "p", text: "a" }));
  assert.equal(
    ui.parseHomeAnnouncement(note(many)).announcement.blocks.length,
    3334,
  );
});

test("the Home sentence and subject are at most 255 code points, as the server keeps them", () => {
  const note = (text) => ({
    announcement: { id: "a", text, subject: text, blocks: [] },
  });
  assert.ok(ui.parseHomeAnnouncement(note("𝒳".repeat(255))).announcement);
  assert.throws(() => ui.parseHomeAnnouncement(note("x".repeat(256))));
});
