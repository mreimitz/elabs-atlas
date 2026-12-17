import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SHARED_ARRANGEMENT_LIMITS,
  SHARED_ARRANGEMENT_METHODS,
  groupIdsOf,
  placementOf,
} from "../../server/managed/shared-arrangement-services.mjs";
import {
  SHARED_ARRANGEMENT_ADAPTER_METHODS,
  sharedArrangementAdapter,
  sharedArrangementRoutes,
} from "../../server/managed/routes/shared-arrangement.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

/**
 * DG-300 unit proof: the placement rule, the route table (no remove), the
 * fail-closed seams and the privacy of the two tables (only the service
 * module names them; the backup role cannot read them).
 */
const root = fileURLToPath(new URL("../..", import.meta.url));
const G1 = "11111111-1111-4111-8111-111111111111";
const G2 = "22222222-2222-4222-8222-222222222222";
const G3 = "44444444-4444-4444-8444-444444444444";
const F = "33333333-3333-4333-8333-333333333333";

test("placementOf: no stored row is the default place", () => {
  assert.deepEqual(
    placementOf({ stored: null, basis: [G1], everyone: false }),
    {
      area: "top",
      sharedWithEveryone: false,
    },
  );
  assert.deepEqual(placementOf({ stored: null, basis: [G1], everyone: true }), {
    area: "everyone",
    sharedWithEveryone: true,
  });
});

test("placementOf: a stored row counts while one of its grants still gives access", () => {
  const stored = { area: "folder", folderId: F, basis: [G1, G2] };
  assert.deepEqual(placementOf({ stored, basis: [G2], everyone: false }), {
    area: "folder",
    folderId: F,
    sharedWithEveryone: false,
  });
  // Access ended and came back through a new grant row: loose at the top.
  assert.deepEqual(placementOf({ stored, basis: [G3], everyone: false }), {
    area: "top",
    sharedWithEveryone: false,
  });
  // Ownership only (no grant row) on both sides keeps the row.
  assert.deepEqual(
    placementOf({
      stored: { area: "folder", folderId: F, basis: [] },
      basis: [],
      everyone: false,
    }),
    { area: "folder", folderId: F, sharedWithEveryone: false },
  );
  // Stored with no grant, now reached through a grant: default place.
  assert.deepEqual(
    placementOf({
      stored: { area: "folder", folderId: F, basis: [] },
      basis: [G1],
      everyone: true,
    }),
    { area: "everyone", sharedWithEveryone: true },
  );
});

test("placementOf: the group holds only items still shared with Everyone", () => {
  assert.deepEqual(
    placementOf({
      stored: { area: "everyone", folderId: null, basis: [G1, G2] },
      basis: [G1],
      everyone: false,
    }),
    { area: "top", sharedWithEveryone: false },
  );
  assert.deepEqual(
    placementOf({
      stored: { area: "top", folderId: null, basis: [G1] },
      basis: [G1],
      everyone: true,
    }),
    { area: "top", sharedWithEveryone: true },
  );
});

test("groupIdsOf keeps canonical group ids only and bounds the list", () => {
  assert.deepEqual(
    groupIdsOf({
      groupIds: [
        G1,
        "nope",
        7,
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".toUpperCase(),
      ],
    }),
    [G1],
  );
  assert.deepEqual(groupIdsOf({}), []);
  assert.throws(
    () => groupIdsOf({ groupIds: Array(10001).fill(G1) }),
    (e) => e.code === "invalid-input",
  );
});

test("limits and methods are fixed", () => {
  assert.deepEqual(
    { ...SHARED_ARRANGEMENT_LIMITS },
    { maxFolders: 1000, maxDepth: 16 },
  );
  for (const name of SHARED_ARRANGEMENT_ADAPTER_METHODS)
    assert.ok(SHARED_ARRANGEMENT_METHODS.includes(name), name);
});

test("the route table has no remove for a shared item", () => {
  assert.deepEqual(
    sharedArrangementRoutes.map((r) => `${r.method} ${r.path}`),
    [
      "GET /api/v1/shared/documents",
      "GET /api/v1/shared/folders",
      "POST /api/v1/shared/folders",
      "PATCH /api/v1/shared/folders/{folderId}",
      "DELETE /api/v1/shared/folders/{folderId}",
      "POST /api/v1/shared/items/{itemId}/move",
    ],
  );
  const names = [
    ...SHARED_ARRANGEMENT_METHODS,
    ...sharedArrangementRoutes.map((r) => r.name),
  ];
  for (const name of names)
    assert.doesNotMatch(name, /remove|hide|unshare/i, name);
});

test("the adapter refuses incomplete services", () => {
  assert.throws(() => sharedArrangementAdapter({}), /require/);
  const partial = Object.fromEntries(
    SHARED_ARRANGEMENT_ADAPTER_METHODS.slice(1).map((n) => [n, async () => n]),
  );
  assert.throws(
    () => sharedArrangementAdapter({ arrangement: partial }),
    /require/,
  );
});

test("routes answer 401 without a session and 503 without services", async () => {
  for (const route of sharedArrangementRoutes) {
    const slot = route.path.match(/\{(\w+)\}/);
    const params = slot ? { [slot[1]]: F } : {};
    const base = {
      url: route.path.replace(/\{\w+\}/, F),
      method: route.method,
    };
    await assert.rejects(
      route.handler({
        req: { ...base, headers: {}, headersDistinct: {} },
        res: {},
        params,
        dependencies: {},
      }),
      (e) => e.status === 401,
      route.name,
    );
    await assert.rejects(
      route.handler({
        req: {
          ...base,
          headers: { cookie: "__Host-atlas_session=abc" },
          headersDistinct: { cookie: ["__Host-atlas_session=abc"] },
        },
        res: {},
        params,
        dependencies: {},
      }),
      (e) => e.status === 503,
      route.name,
    );
  }
});

async function sources(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sources(path)));
    else if (entry.name.endsWith(".mjs")) out.push(path);
  }
  return out;
}

// The nightly backup export also reads them (owner decision 2026-11-01); it
// is a backup-only module, never in the runtime image, and only selects.
test("only the service module and the backup export name the arrangement tables", async () => {
  const named = [];
  for (const file of await sources(join(root, "server/managed")))
    if (
      /shared_(arrangement_folders|placements)/.test(
        await readFile(file, "utf8"),
      )
    )
      named.push(file.slice(root.length));
  assert.deepEqual(named.sort(), [
    "server/managed/backup-export-services.mjs",
    // Names the tables of every part of Atlas; data only, no statement.
    "server/managed/content-coverage.mjs",
    "server/managed/shared-arrangement-services.mjs",
  ]);
  const backup = await readFile(
    join(root, "server/managed/backup-export-services.mjs"),
    "utf8",
  );
  const statements = [
    ...backup.matchAll(
      /"([^"]*shared_(?:arrangement_folders|placements)[^"]*)"/g,
    ),
  ].map((m) => m[1]);
  assert.equal(statements.length, 2);
  for (const sql of statements) assert.match(sql, /^SELECT /, sql);
});

// Owner decision 2026-11-01 ("Yes, back them up") reverses the earlier "the
// backup role has no access": it reads every column of both tables, and
// nothing but SELECT.
test("the backup role reads the arrangement, only with SELECT; the runtime cannot delete placements", async () => {
  const backup = await readFile(
    join(root, "infra/azure/sql/30-backup-role.sql"),
    "utf8",
  );
  const backupLines = backup
    .split("\n")
    .filter(
      (l) =>
        /^\s*GRANT/i.test(l) &&
        /shared_(arrangement_folders|placements)/.test(l),
    );
  assert.deepEqual(backupLines, [
    "GRANT SELECT (id, tenant_id, subject_id, parent_id, name, version, created_at, updated_at) ON public.shared_arrangement_folders TO atlas_backup;",
    "GRANT SELECT (subject_id, item_kind, item_id, area, folder_id, basis, placed_at) ON public.shared_placements TO atlas_backup;",
  ]);
  const runtime = await readFile(
    join(root, "infra/azure/sql/20-runtime-grants.sql"),
    "utf8",
  );
  const placements = runtime
    .split("\n")
    .filter((l) => /^\s*GRANT/i.test(l) && /shared_placements/.test(l));
  assert.equal(placements.length, 1);
  assert.doesNotMatch(placements[0], /DELETE/);
});

/**
 * DG-300 (walk step `sharedWithMeTreeWalk` assumes it): another person's Shared folder is not
 * the caller's, administrators included, so DELETE answers 404 before the If-Match is compared
 * (never 412), whatever well-formed If-Match is sent. The owner's own stale If-Match is 412,
 * which shows the 404 comes from ownership and not from the precondition being skipped.
 */
test("DELETE of another person's Shared folder is 404, not 412, whatever If-Match is sent", async () => {
  const { createSharedArrangement } =
    await import("../../server/managed/shared-arrangement-services.mjs");
  const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const OWNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const ADMIN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const NOW = Date.parse("2026-11-01T12:00:00.000Z");
  const actorOf = (id) => ({
    id,
    tenantId: TENANT,
    objectId: id,
    eligible: true,
    complete: true,
    verifiedAt: NOW - 1000,
    expiresAt: NOW + 3600000,
    writableUntil: NOW + 1800000,
    sessionId: id,
    sessionVersion: "1",
    identityVersion: "1",
  });
  const tx = {
    sessions: { getValid: async ({ id }) => ({ subjectId: id }) },
    subjects: { get: async (id) => ({ tenantId: TENANT, objectId: id }) },
    readModels: {
      withMetadataBudget: () => ({
        subjects: {
          get: async ({ id }) => ({ tenantId: TENANT, objectId: id }),
        },
        metadataConsumption: () => ({ total: 0 }),
      }),
    },
    // Only the owner has the folder; every other caller's lookup finds nothing.
    query: async (sql, params = []) => {
      if (/FROM public\.shared_arrangement_folders/.test(sql))
        return params[0] === OWNER && params[1] === F
          ? {
              rows: [
                {
                  id: F,
                  parent_id: null,
                  name: "Mine",
                  version: 1,
                  created_at: "2026-11-01T10:00:00.000Z",
                  updated_at: "2026-11-01T10:00:00.000Z",
                },
              ],
            }
          : { rows: [] };
      return { rows: [] };
    },
  };
  const arrangement = createSharedArrangement({
    store: { transaction: (fn) => fn(tx) },
    tenantId: TENANT,
    clock: () => NOW,
  });
  const route = sharedArrangementRoutes.find(
    (entry) => entry.name === "shared-folders-delete",
  );
  const etag = (c) => `"${c.repeat(43)}"`;
  const request = (actor, ifMatch) => {
    const headers = {
      cookie: "__Host-atlas_session=abc",
      origin: "https://atlas.test",
      "x-csrf-token": "t",
      "if-match": ifMatch,
    };
    return route.handler({
      req: {
        method: "DELETE",
        url: `/api/v1/shared/folders/${F}`,
        headers,
        headersDistinct: Object.fromEntries(
          Object.entries(headers).map(([k, v]) => [k, [v]]),
        ),
      },
      res: { setHeader() {}, writeHead() {}, end() {} },
      params: { folderId: F },
      dependencies: {
        identity: {
          authenticate: async () => actor,
          authenticateUnsafe(input) {
            return unsafeThenAuthenticate(this, input);
          },
          assertUnsafe: async () => {},
        },
        sharedArrangement: sharedArrangementAdapter({ arrangement }),
      },
    });
  };
  for (const ifMatch of [etag("a"), etag("B"), etag("_")])
    await assert.rejects(
      request(actorOf(ADMIN), ifMatch),
      (e) => e.status === 404,
      ifMatch,
    );
  // The owner with a stale If-Match: the precondition is compared and fails.
  await assert.rejects(
    request(actorOf(OWNER), etag("a")),
    (e) => e.status === 412,
  );
});
