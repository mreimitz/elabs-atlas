// DG-301: sharing one diagram or document on its own, in the browser. The asset access seam
// (`src/managed/asset-access.ts`, the assumed server shapes at its top) over a scripted fetch,
// the parts question and "share them too", where sharing is offered, the "Not available to
// you" placeholders every view draws from a render snapshot, and single shared items in the
// Shared with me tree and the Explorer. The hosted walk step is `singleAssetShareWalk` in
// scripts/tests/managed-e2e-browser.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  TENANT,
  documentBody,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import {
  grant,
  renderSnapshot,
} from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const asset = await load("src/managed/asset-access.ts");
const guards = await load("src/managed/guards.ts");
const { snapshotComponentFiles, snapshotCatalog } = await load(
  "src/managed/component-files.ts",
);
const tree = await load("src/managed/shared-tree.ts");
const items = await load("src/explorer/explorer-items.ts");

const DOC = uuid(301);
const ETAG = '"asset-1"';
const csrfRoute = () => respond(200, { token: CSRF });

test("the seam reads and writes an item's own grants with its ETag", async () => {
  const alice = grant({ role: "contributor" });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": csrfRoute,
    [`GET /api/v1/documents/${DOC}/access`]: () =>
      respond(200, { items: [alice], nextCursor: null }, { ETag: ETAG }),
    [`PUT /api/v1/documents/${DOC}/access`]: () =>
      respond(200, { items: [alice], nextCursor: null }, { ETag: '"asset-2"' }),
  });
  const client = asset.createAssetAccessClient(fetcher);
  const read = await client.getAccess(DOC);
  assert.equal(read.etag, ETAG);
  assert.equal(read.grants[0].role, "contributor");
  const written = await client.setAccess(DOC, read.grants, read.etag);
  assert.equal(written.etag, '"asset-2"');
  const put = calls.find((call) => call.key.startsWith("PUT"));
  assert.equal(put.headers.get("If-Match"), ETAG);
  assert.equal(put.headers.get("X-CSRF-Token"), CSRF);
  // Exactly the contract's keys: no display name, no grant id, no access mode.
  assert.deepEqual(JSON.parse(put.body), {
    grants: [
      {
        principal: {
          type: "user",
          tenantId: TENANT,
          objectId: alice.principal.objectId,
        },
        role: "contributor",
      },
    ],
  });
});

test("the seam asks which parts the chosen people cannot see", async () => {
  const part = {
    id: uuid(302),
    kind: "component",
    title: "Tenant",
    folderId: uuid(303),
  };
  const locked = { ...part, id: uuid(304), title: "Vault", canShare: false };
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": csrfRoute,
    [`POST /api/v1/documents/${DOC}/access/unreadable-parts`]: () =>
      respond(200, { parts: [part, locked] }),
  });
  const principal = { type: "user", tenantId: TENANT, objectId: uuid(305) };
  const parts = await asset
    .createAssetAccessClient(fetcher)
    .unreadableParts(DOC, [{ ...principal, displayName: "Bea" }]);
  assert.deepEqual(parts, [part, locked]);
  const post = calls.find((call) => call.key.startsWith("POST"));
  assert.deepEqual(JSON.parse(post.body), { principals: [principal] });
});

test("a server without single shared items lists none; other failures still fail", async () => {
  for (const status of [404, 405, 501]) {
    const { fetcher } = scriptedFetch({
      "GET /api/v1/shared/documents?limit=100": () =>
        respond(status, errorBody("not-found")),
    });
    assert.deepEqual(
      await asset.createAssetAccessClient(fetcher).listSharedDocuments(),
      { items: [], nextCursor: null },
    );
  }
  const placed = {
    ...documentBody({ id: uuid(306) }),
    sharedPlacement: { area: "everyone", sharedWithEveryone: true },
  };
  const { fetcher } = scriptedFetch({
    "GET /api/v1/shared/documents?limit=100": () =>
      respond(200, { items: [placed], nextCursor: null }),
  });
  const page = await asset
    .createAssetAccessClient(fetcher)
    .listSharedDocuments();
  assert.equal(page.items[0].id, placed.id);
  assert.deepEqual(page.items[0].sharedPlacement, placed.sharedPlacement);
  const broken = scriptedFetch({
    "GET /api/v1/shared/documents?limit=100": () =>
      respond(500, errorBody("internal")),
  });
  await assert.rejects(
    asset.createAssetAccessClient(broken.fetcher).listSharedDocuments(),
  );
});

test("sharing is offered on ordinary items in Personal and team folders only", () => {
  const offered = (visibility, inPublic, inCatalog) =>
    asset.assetSharingOffered({ visibility, inPublic, inCatalog });
  assert.equal(offered("shared", false, false), true);
  assert.equal(offered("private", false, false), false, "private copy");
  assert.equal(offered("shared", true, false), false, "Public");
  assert.equal(offered("shared", true, true), false, "Catalog");
});

// The refusal is read from the seam's own errors (one module graph per import here).
test("a refused read means the item is not shareable here; an ended session does not", async () => {
  const refusal = async (status) => {
    const { fetcher } = scriptedFetch({
      [`GET /api/v1/documents/${DOC}/access`]: () =>
        respond(status, errorBody("forbidden")),
    });
    const error = await asset
      .createAssetAccessClient(fetcher)
      .getAccess(DOC)
      .catch((caught) => caught);
    return asset.assetAccessRefused(error);
  };
  assert.equal(await refusal(403), true);
  assert.equal(await refusal(404), true);
  assert.equal(await refusal(401), false);
  assert.equal(await refusal(503), false);
});

test("the people a save adds, and the parts shared too at the same role", async () => {
  const bea = grant({ role: "reader" });
  const cem = grant({ role: "contributor" });
  assert.deepEqual(
    asset.addedPrincipals([bea], [bea, cem]).map((row) => row.principal),
    [cem.principal],
  );
  const owner = grant({ role: "folder-owner" });
  // Cem is already a co-owner of the first part: he keeps the higher role.
  const already = { ...cem, role: "folder-owner" };
  const writes = [];
  const parts = [
    { id: uuid(310), kind: "component", title: "Tenant", folderId: uuid(311) },
    { id: uuid(312), kind: "component", title: "Vault", folderId: uuid(311) },
  ];
  const outcome = await asset.sharePartsToo(
    {
      getAccess: async (id) => {
        if (id === parts[1].id) throw new Error("refused");
        return { grants: [owner, already], etag: '"p"' };
      },
      setAccess: async (id, rows, etag) => {
        writes.push({ id, rows, etag });
        return { grants: [], etag: '"q"' };
      },
    },
    parts,
    [cem, bea],
  );
  assert.deepEqual(outcome, { shared: 1, failed: ["Vault"] });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].etag, '"p"');
  assert.deepEqual(
    writes[0].rows.map((row) => [row.principal.objectId, row.role]),
    [
      [owner.principal.objectId, "folder-owner"],
      [cem.principal.objectId, "folder-owner"],
      [bea.principal.objectId, "reader"],
    ],
  );
});

test("a part the reader cannot read opens as 'Not available to you'", async () => {
  const parsed = guards.parseRenderSnapshot(
    renderSnapshot(undefined, {
      components: [{ reference: "ws/components/vault", unavailable: true }],
      catalog: [{ reference: "catalog/acme/secret-db", unavailable: true }],
    }),
  );
  assert.deepEqual(parsed.components, []);
  assert.deepEqual(parsed.catalog, []);
  assert.deepEqual(parsed.unavailable, [
    { reference: "ws/components/vault", part: "component" },
    { reference: "catalog/acme/secret-db", part: "catalog" },
  ]);
  // A snapshot with no marks keeps its old shape.
  assert.equal(
    "unavailable" in guards.parseRenderSnapshot(renderSnapshot()),
    false,
  );
  // A mark without a reference is still a broken snapshot.
  assert.throws(() =>
    guards.parseRenderSnapshot(
      renderSnapshot(undefined, { components: [{ unavailable: true }] }),
    ),
  );

  const files = snapshotComponentFiles(parsed);
  const placeholder = files.get("components/vault.yaml");
  assert.match(placeholder.text, /Not available to you/);
  const catalog = snapshotCatalog(parsed);
  assert.equal(catalog.get("acme/secret-db").label, "Not available to you");

  // The diagram compiles with the placeholder in the part's place.
  const { checkText } = await load("src/spec/check-text.ts");
  const result = checkText(
    'diagram: "1"\nnodes:\n  - id: a\n    ref: ws/components/vault\n  - id: b\nflows:\n  - a -> b\n',
    new Set(["lucide/lock"]),
    { catalog, files },
  );
  assert.equal(result.ok, true, JSON.stringify(result.issues));
});

{
  const arrangement = [
    {
      id: uuid(320),
      parentId: null,
      name: "Work",
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-01T10:00:00.000Z",
      etag: '"w"',
    },
  ];
  const doc = (n, title, sharedPlacement) => ({
    ...documentBody({ id: uuid(330 + n), title }),
    ...(sharedPlacement ? { sharedPlacement } : {}),
  });
  const loose = doc(1, "Loose diagram");
  const everyone = doc(2, "Town hall", {
    area: "everyone",
    sharedWithEveryone: true,
  });
  const filed = doc(3, "Specs", {
    area: "folder",
    folderId: arrangement[0].id,
    sharedWithEveryone: false,
  });
  const built = tree.buildSharedTree([], arrangement, [loose, everyone, filed]);
  const ids = (list) => list.map((entry) => `${entry.kind}:${entry.id}`);

  test("Shared with me places single items: loose at the top, Everyone in the group", () => {
    assert.deepEqual(
      built.topDocuments.map((d) => d.title),
      ["Loose diagram"],
    );
    assert.deepEqual(
      built.everyoneDocuments.map((d) => d.title),
      ["Town hall"],
    );
    assert.deepEqual(
      built.folders[0].documents.map((d) => d.title),
      ["Specs"],
    );
    // A tree without single items has empty lists, so DG-300 callers are unchanged.
    const bare = tree.buildSharedTree([], arrangement);
    assert.deepEqual(bare.topDocuments, []);
    assert.deepEqual(bare.folders[0].documents, []);
  });

  test("the Explorer lists single items as documents that open the original", () => {
    assert.deepEqual(ids(items.sharedExplorerItems(built, null)), [
      `shared-folder:${items.SHARED_EVERYONE_ID}`,
      `shared-folder:${arrangement[0].id}`,
      `document:${loose.id}`,
    ]);
    assert.deepEqual(ids(items.sharedExplorerItems(built, "everyone")), [
      `document:${everyone.id}`,
    ]);
    assert.deepEqual(ids(items.sharedExplorerItems(built, arrangement[0].id)), [
      `document:${filed.id}`,
    ]);
    const [, , item] = items.sharedExplorerItems(built, null);
    assert.equal(item.listing.id, loose.id);
  });

  test("deleting an own folder sends its single items back to the top", () => {
    const next = tree.afterArrangementDelete(
      [filed],
      arrangement,
      arrangement[0].id,
    );
    assert.deepEqual(next.items[0].sharedPlacement, {
      area: "top",
      sharedWithEveryone: false,
    });
  });
}

test("the hosted walk runs the single-asset share step", async () => {
  const { readFile } = await import("node:fs/promises");
  const walk = await readFile(
    `${root}/scripts/tests/managed-e2e-browser.mjs`,
    "utf8",
  );
  assert.match(walk, /async function singleAssetShareWalk\(/);
  assert.match(walk, /adminAndReader\(singleAssetShareWalk\)/);
});
