/**
 * DG-506: the client reads the people reached through a folder above and General access from a
 * GrantPage, and a folder save sends General access (`guards.ts`, `client.ts`, `asset-access.ts`,
 * `share-dialog.tsx`). A GrantPage without `inherited` and `generalAccess` reads as before. Kept
 * apart from the pure model (`managed-access-choice.test.mjs`) so it loads only modules that
 * existed before DG-506, and a reverted tree fails on its assertions.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  folder,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const guards = await load("src/managed/guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");
const { createAssetAccessClient } = await load("src/managed/asset-access.ts");
const share = await load("src/managed/share-dialog.tsx");

const TENANT = "00000000-0000-4000-8000-000000000001";
const FOLDER = "00000000-0000-4000-8000-0000000000f1";
const ABOVE = "00000000-0000-4000-8000-0000000000f2";
const DOC = "00000000-0000-4000-8000-0000000000a1";
const ETAG = '"etag-1"';
const principal = (type, objectId, displayName, subjectId = null) => ({
  type,
  tenantId: TENANT,
  objectId,
  displayName,
  subjectId,
});
const BEA = principal(
  "user",
  "00000000-0000-4000-8000-0000000000b1",
  "Bea Author",
  "00000000-0000-4000-8000-0000000000b2",
);
const CAL = principal("user", "00000000-0000-4000-8000-0000000000c1", "Cal");
const TEAM = principal("group", "00000000-0000-4000-8000-0000000000d1", "Team");
const grant = (p, role, id = "00000000-0000-4000-8000-000000000099") => ({
  id,
  principal: p,
  role,
});
const inherited = (p, role, folderId, name) => ({
  principal: p,
  role,
  through: { folderId, name },
});

test("A folder save's body carries General access in place of the access mode when given, and the access mode as before otherwise", () => {
  const rows = [{ principal: BEA, role: "folder-owner" }];
  const withChoice = share.grantsInput("inherited", rows, "listed");
  assert.equal(withChoice.generalAccess, "listed");
  assert.equal("accessMode" in withChoice, false);
  const before = share.grantsInput("restricted", rows);
  assert.equal(before.accessMode, "restricted");
  assert.equal("generalAccess" in before, false);
});

test("GrantPage reads inherited and generalAccess when present, and a page without them as before", () => {
  const items = [grant(BEA, "folder-owner")];
  const old = guards.parseGrantPage({ items, nextCursor: null });
  assert.equal("inherited" in old, false);
  assert.equal("generalAccess" in old, false);
  const next = guards.parseGrantPage({
    items,
    nextCursor: null,
    inherited: [
      inherited(CAL, "reader", ABOVE, "Team"),
      inherited(TEAM, "contributor", ABOVE, null),
    ],
    generalAccess: "everyone",
  });
  assert.equal(next.generalAccess, "everyone");
  assert.deepEqual(next.inherited[1].through, { folderId: ABOVE, name: null });
  assert.throws(() =>
    guards.parseGrantPage({ items, nextCursor: null, generalAccess: "all" }),
  );
  assert.throws(() =>
    guards.parseGrantPage({
      items,
      nextCursor: null,
      inherited: [{ principal: CAL, role: "reader" }],
    }),
  );
});

test("The folder and item reads carry inherited and General access to the dialog; the save sends the choice", async () => {
  const body = {
    items: [grant(BEA, "folder-owner")],
    nextCursor: null,
    inherited: [inherited(CAL, "reader", ABOVE, "Team")],
    generalAccess: "parent",
  };
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/folders/${FOLDER}/grants`]: () =>
      respond(200, body, { ETag: ETAG }),
    [`GET /api/v1/folders/${FOLDER}`]: () =>
      respond(200, folder({ id: FOLDER, parentId: ABOVE, name: "Sub" }), {
        ETag: ETAG,
      }),
    [`PUT /api/v1/folders/${FOLDER}/grants`]: () =>
      respond(
        200,
        folder({ id: FOLDER, parentId: ABOVE, accessMode: "restricted" }),
        { ETag: '"etag-2"' },
      ),
    [`GET /api/v1/documents/${DOC}/access`]: () =>
      respond(200, { ...body, generalAccess: "everyone" }, { ETag: ETAG }),
  });
  const client = createManagedClient(fetcher);
  const sharing = await share.loadSharing(client, FOLDER);
  assert.equal(sharing.generalAccess, "parent");
  assert.equal(sharing.inherited[0].principal.displayName, "Cal");
  await share.saveSharing(
    client,
    FOLDER,
    sharing,
    [{ principal: BEA, role: "folder-owner" }],
    { generalAccess: "listed" },
  );
  const put = JSON.parse(calls.at(-1).body);
  assert.equal(put.generalAccess, "listed");
  assert.equal("accessMode" in put, false);
  const asset = await createAssetAccessClient(fetcher).getAccess(DOC);
  assert.equal(asset.generalAccess, "everyone");
  assert.equal(asset.inherited.length, 1);
});
