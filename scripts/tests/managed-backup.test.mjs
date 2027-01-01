import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BACKUP_DEFAULT_LIMITS,
  BACKUP_HARD_LIMITS,
  BACKUP_MANIFEST_NAME,
  BACKUP_MANIFEST_PARTS,
  BACKUP_SCOPE,
  BACKUP_DOCUMENT_IMAGES_SCOPE,
  BACKUP_MAX_TAG_BYTES,
  BACKUP_MAX_BLOCK_BYTES,
  BACKUP_MAX_REVIEW_BYTES,
  BACKUP_THEME_ARTWORK_SCOPE,
  BACKUP_THEME_FONTS_SCOPE,
  allocatePersonalAreas,
  backupManifestFiles,
  buildBackupManifest,
  bytePages,
  createBackupExportServices,
  manifestBytes,
  planBackup,
  planThemeArtwork,
  planThemeFonts,
  resolveBackupLimits,
} from "../../server/managed/backup-export-services.mjs";
import { otfFont, ttfFont, woff2Font } from "./helpers/theme-fonts.mjs";
import { backupStoreError } from "../../server/managed/backup-store.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/schema-version.mjs";
import {
  createBackupWriter,
  describeBackupError,
  loadBackupEnvironment,
  parseBackupArgs,
  previousBackup,
  runBackupCli,
} from "../backup-managed.mjs";

const tenant = "33333333-3333-4333-8333-333333333333";
const id = (n) =>
  `${String(n).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const code = (c) => (e) => e.code === c;

// A small world: a team tree with a restricted subfolder, two Personal areas
// whose owners share a display name, private drafts, a component and a
// catalog document.
function world() {
  const ada = id(1),
    bob = id(2),
    bob2 = id(3),
    stranger = id(4);
  const folders = new Map(
    [
      { id: id(10), parentId: null, name: "Platform", personalOwnerId: null },
      {
        id: id(11),
        parentId: id(10),
        name: "Data/Lake",
        personalOwnerId: null,
      },
      { id: id(12), parentId: null, name: "platform", personalOwnerId: null },
      { id: id(20), parentId: null, name: "Personal", personalOwnerId: ada },
      { id: id(21), parentId: id(20), name: "Ideas", personalOwnerId: null },
      { id: id(30), parentId: null, name: "Personal", personalOwnerId: bob },
      { id: id(40), parentId: null, name: "Personal", personalOwnerId: bob2 },
    ].map((f) => [f.id, f]),
  );
  const subjects = new Map([
    [ada, { tenantId: tenant, displayName: "Ada Lovelace" }],
    [bob, { tenantId: tenant, displayName: "Bob" }],
    [bob2, { tenantId: tenant, displayName: "bob" }],
    [stranger, { tenantId: id(99), displayName: "Elsewhere" }],
  ]);
  const bytes = new Map();
  const doc = (n, extra) => {
    const text = Buffer.from(`diagram: "1"\ntitle: Doc ${n}\n`, "utf8");
    bytes.set(id(100 + n), text);
    return {
      id: id(200 + n),
      headRevisionId: id(100 + n),
      contentHash: sha(text),
      byteLength: text.byteLength,
      ownerId: ada,
      authorId: ada,
      kind: "diagram",
      visibility: "shared",
      createdAt: "2026-01-01T00:00:00.000Z",
      ...extra,
    };
  };
  const documents = [
    doc(1, { folderId: id(10), title: "Overview" }),
    doc(2, { folderId: id(10), title: "Overview" }),
    doc(3, { folderId: id(11), title: "Ingest" }),
    doc(4, { folderId: id(12), title: "Ingest" }),
    doc(5, {
      folderId: id(10),
      title: "Bob's draft",
      visibility: "private",
      ownerId: bob,
      authorId: bob,
    }),
    doc(6, { folderId: id(10), title: "Gateway", kind: "component" }),
    doc(7, { folderId: id(10), title: "Vendor parts", kind: "catalog-entry" }),
    doc(8, {
      folderId: id(21),
      title: "Idea",
      visibility: "private",
    }),
    doc(9, { folderId: id(20), title: "Root note" }),
    doc(10, {
      folderId: id(30),
      title: "Notes",
      ownerId: bob,
      authorId: bob,
    }),
    doc(11, {
      folderId: id(40),
      title: "Notes",
      ownerId: bob2,
      authorId: bob2,
      visibility: "private",
    }),
  ];
  const catalogSources = new Map([
    [id(207), { format: "atlas-catalog-v1", role: "parts", vendor: "acme" }],
  ]);
  return {
    folders,
    subjects,
    documents,
    catalogSources,
    bytes,
    ada,
    bob,
    bob2,
    stranger,
  };
}

test("backup limits have safe defaults and accept only bounded integers", () => {
  assert.deepEqual(resolveBackupLimits(), BACKUP_DEFAULT_LIMITS);
  assert.equal(BACKUP_DEFAULT_LIMITS.maxDocuments, 20000);
  assert.equal(BACKUP_DEFAULT_LIMITS.maxTotalBytes, 1000000000);
  assert.equal(BACKUP_DEFAULT_LIMITS.maxHistoryFiles, 50000);
  assert.equal(BACKUP_DEFAULT_LIMITS.maxHistoryBytes, 2000000000);
  assert.equal(
    resolveBackupLimits({ maxDocuments: 5, maxTotalBytes: undefined })
      .maxDocuments,
    5,
  );
  for (const bad of [
    { maxDocuments: 0 },
    { maxDocuments: -1 },
    { maxDocuments: 1.5 },
    { maxDocuments: "10" },
    { maxDocuments: BACKUP_HARD_LIMITS.maxDocuments + 1 },
    { maxTotalBytes: BACKUP_HARD_LIMITS.maxTotalBytes + 1 },
    { maxHistoryFiles: 0 },
    { maxHistoryFiles: BACKUP_HARD_LIMITS.maxHistoryFiles + 1 },
    { maxHistoryBytes: BACKUP_HARD_LIMITS.maxHistoryBytes + 1 },
    { somethingElse: 1 },
  ])
    assert.throws(() => resolveBackupLimits(bad), code("invalid-input"));
});

test("layout separates team folders from Personal areas, each with its own kind roots", () => {
  const w = world();
  const { areas, items } = planBackup({ tenantId: tenant, ...w });
  const byDoc = Object.fromEntries(items.map((i) => [i.documentId, i]));
  const path = (n) => byDoc[id(200 + n)].path;
  // Team: kind root first, then the folder chain from the team root.
  assert.equal(path(1), "team/diagrams/Platform/Overview.yaml");
  assert.equal(
    path(2),
    `team/diagrams/Platform/Overview-${id(202).slice(0, 8)}.yaml`,
  );
  assert.deepEqual(byDoc[id(202)].pathAdjustments, ["collision"]);
  assert.equal(path(3), "team/diagrams/Platform/Data-Lake/Ingest.yaml");
  // Team roots whose names differ only by case get distinct directories.
  assert.equal(
    path(4),
    `team/diagrams/platform-${id(12).slice(0, 8)}/Ingest.yaml`,
  );
  assert.deepEqual(byDoc[id(204)].pathAdjustments, ["folder-name"]);
  // A private draft in a team folder stays in the team tree and is marked.
  assert.equal(path(5), "team/diagrams/Platform/Bob-s draft.yaml");
  assert.equal(byDoc[id(205)].visibility, "private");
  assert.deepEqual(byDoc[id(205)].owner, { id: w.bob, displayName: "Bob" });
  assert.deepEqual(byDoc[id(205)].author, { id: w.bob, displayName: "Bob" });
  assert.equal(path(6), "team/components/Platform/Gateway.yaml");
  assert.equal(path(7), "team/catalog/Platform/Vendor parts.yaml");
  assert.deepEqual(byDoc[id(207)].catalogSource, {
    format: "atlas-catalog-v1",
    role: "parts",
    vendor: "acme",
  });
  // Personal areas: <display name>-<short id>, the Personal root itself omitted.
  assert.equal(
    path(8),
    `personal/Ada Lovelace-${w.ada.slice(0, 8)}/diagrams/Ideas/Idea.yaml`,
  );
  assert.equal(
    path(9),
    `personal/Ada Lovelace-${w.ada.slice(0, 8)}/diagrams/Root note.yaml`,
  );
  // Two people whose names differ only by case get distinct directories.
  assert.equal(
    path(10),
    `personal/Bob-${w.bob.slice(0, 8)}/diagrams/Notes.yaml`,
  );
  assert.equal(
    path(11),
    `personal/bob-${w.bob2.slice(0, 8)}/diagrams/Notes.yaml`,
  );
  // The import root and the path below it, so a restore can use --root <area>.
  assert.equal(byDoc[id(203)].area, "team");
  assert.equal(
    byDoc[id(203)].importPath,
    "diagrams/Platform/Data-Lake/Ingest.yaml",
  );
  assert.equal(byDoc[id(206)].importPath.split("/")[0], "components");
  assert.equal(
    byDoc[id(208)].area,
    `personal/Ada Lovelace-${w.ada.slice(0, 8)}`,
  );
  assert.equal(byDoc[id(208)].importPath, "diagrams/Ideas/Idea.yaml");
  // The manifest keeps the full folder chain, the Personal root included.
  assert.deepEqual(
    byDoc[id(208)].folderPath.map((f) => f.name),
    ["Personal", "Ideas"],
  );
  assert.equal(byDoc[id(208)].folderId, id(21));
  assert.deepEqual(
    areas.map((a) => [a.path, a.kind, a.documentCount]),
    [
      [`personal/Ada Lovelace-${w.ada.slice(0, 8)}`, "personal", 2],
      [`personal/Bob-${w.bob.slice(0, 8)}`, "personal", 1],
      [`personal/bob-${w.bob2.slice(0, 8)}`, "personal", 1],
      ["team", "team", 7],
    ],
  );
  assert.equal(areas[0].rootFolderId, id(20));
  assert.deepEqual(areas[0].owner, { id: w.ada, displayName: "Ada Lovelace" });
  // Sorted by path, one file per path even case-insensitively.
  assert.deepEqual(
    items.map((i) => i.path),
    [...items.map((i) => i.path)].sort(),
  );
  assert.equal(
    new Set(items.map((i) => i.path.toLowerCase())).size,
    items.length,
  );
  // Input order does not change the plan.
  assert.deepEqual(
    planBackup({
      tenantId: tenant,
      ...w,
      documents: [...w.documents].reverse(),
    }),
    { areas, items },
  );
});

test("Personal area names are sanitized and collision-free", () => {
  const a = "aaaaaaaa-0000-4000-8000-000000000001",
    b = "aaaaaaaa-0000-4000-8000-000000000002",
    c = "cccccccc-0000-4000-8000-000000000003";
  const paths = allocatePersonalAreas([
    { id: b, displayName: "Eve" },
    { id: a, displayName: "Eve" },
    { id: c, displayName: "../..\u0000/con" },
  ]);
  // Same name and same short ID: the second falls back to the full ID.
  assert.equal(paths.get(a), `personal/Eve-${a.slice(0, 8)}`);
  assert.equal(paths.get(b), `personal/Eve-${b}`);
  assert.match(paths.get(c), /^personal\/[^/]+-cccccccc$/);
  for (const p of paths.values()) {
    assert.ok(!p.split("/").includes(".."));
    assert.ok(![...p].some((ch) => ch.codePointAt(0) < 32));
  }
  // An empty name still yields a usable directory.
  assert.equal(
    allocatePersonalAreas([{ id: c, displayName: "" }]).get(c),
    `personal/person-${c.slice(0, 8)}`,
  );
});

test("over-long paths fall back to _long-paths inside the area", () => {
  const w = world();
  const deep = new Map(w.folders);
  let parent = id(10);
  for (let i = 0; i < 20; i++) {
    const fid = `${String(i).padStart(8, "0")}-1111-4000-8000-000000000000`;
    deep.set(fid, {
      id: fid,
      parentId: parent,
      name: "x".repeat(60),
      personalOwnerId: null,
    });
    parent = fid;
  }
  const docs = [{ ...w.documents[0], folderId: parent }];
  const { items } = planBackup({
    tenantId: tenant,
    ...w,
    folders: deep,
    documents: docs,
  });
  assert.equal(items[0].path, `team/diagrams/_long-paths/${docs[0].id}.yaml`);
  assert.deepEqual(items[0].pathAdjustments, ["too-long"]);
});

test("inconsistent snapshots fail the whole plan", () => {
  const w = world();
  const fails = (patch) =>
    assert.throws(
      () => planBackup({ tenantId: tenant, ...w, ...patch }),
      code("backup-inconsistent"),
    );
  // A person of another tenant.
  fails({ documents: [{ ...w.documents[0], ownerId: w.stranger }] });
  // An unknown person or folder.
  fails({ documents: [{ ...w.documents[0], authorId: id(77) }] });
  fails({ documents: [{ ...w.documents[0], folderId: id(77) }] });
  // A folder cycle.
  const cyclic = new Map(w.folders);
  cyclic.set(id(10), { ...cyclic.get(id(10)), parentId: id(11) });
  fails({ folders: cyclic });
  // A catalog document without its descriptor, or a descriptor on a diagram.
  fails({ catalogSources: new Map() });
  fails({
    catalogSources: new Map([
      ...w.catalogSources,
      [id(201), { format: "atlas-catalog-v1", role: "parts", vendor: "x" }],
    ]),
  });
  fails({ documents: [{ ...w.documents[0], kind: "spreadsheet" }] });
});

// DG-572 C6c: a part the writer can leave out must be in its list, or a restore would call it
// unknown when it was only empty.
test("the manifest's list of parts names every part the writer can leave out", () => {
  const files = { files: [] },
    split = { files: [], people: { byteLength: 0 }, storedFiles: [] };
  const full = buildBackupManifest({
    tenantId: tenant,
    sourceSchemaVersion: SUPPORTED_SCHEMA_VERSION,
    areas: [],
    items: [],
    catalogSources: [{ byteLength: 0 }],
    documentImages: files,
    comments: { files: [], pictures: [], people: { byteLength: 0 } },
    sharedArrangements: files,
    tags: files,
    blocks: files,
    reviews: { files: [], revisionFiles: [] },
    themeArtwork: files,
    themeFonts: files,
    reviewHistory: split,
    contentDetails: split,
  });
  const bare = buildBackupManifest({
    tenantId: tenant,
    sourceSchemaVersion: SUPPORTED_SCHEMA_VERSION,
    areas: [],
    items: [],
  });
  const always = new Set([
    ...Object.keys(bare),
    "catalogSourceCount",
    "yamlFileCount",
  ]);
  assert.deepEqual(
    Object.keys(full)
      .filter((key) => !always.has(key))
      .sort(),
    [...BACKUP_MANIFEST_PARTS].sort(),
  );
  assert.deepEqual(bare.parts, [...BACKUP_MANIFEST_PARTS]);
});

test("the manifest is deterministic, carries no YAML and marks private drafts", () => {
  const w = world();
  const plan = planBackup({ tenantId: tenant, ...w });
  const manifest = buildBackupManifest({
    tenantId: tenant,
    sourceSchemaVersion: SUPPORTED_SCHEMA_VERSION,
    ...plan,
  });
  assert.equal(manifest.format, "atlas-backup");
  assert.equal(manifest.formatVersion, 1);
  assert.equal(manifest.tenantId, tenant);
  assert.equal(manifest.sourceSchemaVersion, SUPPORTED_SCHEMA_VERSION);
  assert.deepEqual(manifest.scope, BACKUP_SCOPE);
  assert.equal(manifest.scope.privateDrafts, "included");
  assert.equal(manifest.scope.deleted, "not-exported");
  assert.equal(manifest.documentCount, w.documents.length);
  assert.equal(manifest.privateDraftCount, 3);
  assert.equal(
    manifest.totalBytes,
    w.documents.reduce((n, d) => n + d.byteLength, 0),
  );
  // DG-572 C6c: every part the writer knows is named, held or not.
  assert.deepEqual(manifest.parts, [...BACKUP_MANIFEST_PARTS]);
  // No run ID or time: the same content gives the same bytes.
  assert.equal(JSON.stringify(manifest).includes("runId"), false);
  const again = manifestBytes(
    buildBackupManifest({
      tenantId: tenant,
      sourceSchemaVersion: SUPPORTED_SCHEMA_VERSION,
      ...planBackup({
        tenantId: tenant,
        ...w,
        documents: [...w.documents].reverse(),
      }),
    }),
  );
  assert.ok(manifestBytes(manifest).equals(again));
  assert.equal(manifestBytes(manifest).includes("diagram: "), false);
  for (const item of manifest.items)
    assert.deepEqual(Object.keys(item), [
      "path",
      "area",
      "importPath",
      "documentId",
      "revisionId",
      "contentHash",
      "byteLength",
      "kind",
      "visibility",
      "title",
      "owner",
      "author",
      "folderId",
      "folderPath",
      "catalogSource",
      "createdAt",
      "pathAdjustments",
    ]);
});

test("byte pages are bounded by count and bytes and hold at least one item", () => {
  const items = [5, 5, 5, 20, 1, 1].map((byteLength, n) => ({ n, byteLength }));
  assert.deepEqual(
    bytePages(items, { documents: 2, bytes: 10 }).map((p) => p.map((i) => i.n)),
    [[0, 1], [2], [3], [4, 5]],
  );
});

// The statements of the review history and the content details (DG-572): the
// list of `w.history` or `w.details` each one answers from, and its key. A
// paged statement takes its cursor and page size last; the others take IDs.
const SECTION_STATEMENTS = [
  ["FROM publications p JOIN documents d", "publications", ["id"]],
  ["FROM publication_dependencies n", "dependencies", "publication_id"],
  ["FROM story_publication_templates u", "templates", "publication_id"],
  ["FROM content_theme_publications u", "themes", "publication_id"],
  ["FROM document_publication_designs u", "designs", "publication_id"],
  ["FROM content_package_publications u", "packages", "publication_id"],
  ["FROM design_package_members g", "members", "publication_id"],
  ["FROM proposals h LEFT JOIN documents pd", "proposals", ["id"]],
  ["FROM template_review_stories v", "stories", "proposal_id"],
  ["FROM design_package_proposal_members g", "proposed", "proposal_id"],
  ["FROM folder_publications p LEFT JOIN folders s", "requests", ["id"]],
  ["FROM folder_publication_folders f", "folders", "folder_publication_id"],
  ["FROM folder_publication_items i", "items", "folder_publication_id"],
  ["FROM revisions r JOIN documents k", "revisions", "id"],
  ["FROM revision_assets ra JOIN asset_objects a", "images", "revision_id"],
  ["FROM revision_dependencies n", "revisionPins", "revision_id"],
  ["FROM revision_override_bases n", "overrideBases", "revision_id"],
  ["FROM revision_catalog_manifests m", "catalogManifests", "revision_id"],
  ["FROM revision_catalog_snapshots s", "catalogParts", "revision_id"],
  ["FROM revision_catalog_sources n", "catalogSources", "revision_id"],
  ["FROM revision_block_pins n JOIN document_blocks b", "pins", "revision_id"],
  [
    "FROM revision_conversions c JOIN documents d",
    "convertedHeads",
    ["revision_id"],
  ],
  ["FROM chart_conversions m JOIN documents d", "changedCharts", ["chart_id"]],
  ["FROM revision_conversions v", "conversions", "revision_id"],
  [
    "FROM revision_conversions h JOIN documents d",
    "headConversions",
    ["revision_id"],
  ],
  [
    "FROM chart_conversions x JOIN documents d",
    "convertedCharts",
    ["chart_id"],
  ],
  ["FROM copy_origins o JOIN documents d", "origins", ["document_id"]],
  [
    "FROM documents d WHERE d.deleted_at IS NULL AND d.published_as",
    "publishedAs",
    ["id"],
  ],
  ["FROM document_folders f", "mediaFolders", ["id"]],
  ["FROM document_media_items i", "mediaItems", ["id"]],
  ["FROM document_import_sources i", "imports", ["document_id"]],
  ["FROM design_package_memberships g", "memberships", ["member_document_id"]],
  [
    "FROM design_package_draft_members g",
    "draftMembers",
    ["package_draft_document_id", "member_document_id"],
  ],
  ["FROM design_defaults c", "defaults", ["id"], true],
  ["FROM hosted_catalog_images m", "catalogImages", ["name"], true],
  ["FROM hosted_catalog_history x", "catalogHistory", ["id"], true],
];
function sectionRows(w, sql, values) {
  const found = SECTION_STATEMENTS.find(
    ([marker, , key]) =>
      sql.includes(marker) &&
      (Array.isArray(key) || sql.includes("=ANY($1::uuid[])")),
  );
  if (!found) return null;
  const [, list, key, ofTenant] = found;
  const rows = w.history?.[list] ?? w.details?.[list] ?? [];
  if (!Array.isArray(key))
    return structuredClone(rows.filter((r) => values[0].includes(r[key])));
  if (ofTenant) assert.equal(values[0], tenant);
  const cursor = ofTenant ? values.slice(1) : values;
  const order = (a, b) => {
    for (const column of key)
      if (a[column] !== b[column]) return a[column] < b[column] ? -1 : 1;
    return 0;
  };
  const after =
    cursor[0] === null
      ? null
      : Object.fromEntries(key.map((column, n) => [column, cursor[n]]));
  return structuredClone(
    rows
      .filter((r) => after === null || order(r, after) > 0)
      .sort(order)
      .slice(0, cursor[key.length]),
  );
}
// The statements that fetch the bytes of the two sections, by their table.
function sectionBodies(w, sql, values) {
  const source = [
    ["source_bytes AS body FROM revisions", "revision"],
    ["definition_yaml AS body FROM document_block_revisions", "block"],
    ["b.bytes AS body FROM asset_bytes b", "asset"],
    ["s.canonical_metadata AS body FROM", "part"],
    ["image_bytes AS body FROM hosted_catalog_images", "catalog-image"],
    ["old_text AS body FROM hosted_catalog_history", "catalog-text-before"],
    ["new_text AS body FROM hosted_catalog_history", "catalog-text-after"],
  ].find(([marker]) => sql.includes(marker))?.[1];
  if (!source) return null;
  if (source.startsWith("catalog-")) assert.equal(values[1], tenant);
  return {
    source,
    rows: values[0]
      .filter((key) => w.bodies?.[source]?.has(key))
      .map((key) => ({ key, body: w.bodies[source].get(key) })),
  };
}

// A fake backup store answering the service's statements from a world.
function fakeStore(
  w,
  { schema = SUPPORTED_SCHEMA_VERSION, tamper = null } = {},
) {
  const calls = [];
  const live = w.documents;
  const tx = {
    async query(sql, values = []) {
      const c = w.comments ?? {};
      const page = (rows, key, after, limit) =>
        rows
          .filter((r) => after === null || r[key] > after)
          .sort((a, b) => (a[key] < b[key] ? -1 : 1))
          .slice(0, limit);
      const arr = w.arrangements ?? {};
      const bodies = sectionBodies(w, sql, values);
      if (bodies) {
        calls.push(["bodies", bodies.source, bodies.rows.map((r) => r.key)]);
        return {
          rows: bodies.rows.map(({ key, body }) => ({
            key,
            body: tamper?.(key, Buffer.from(body)) ?? body,
          })),
        };
      }
      const section = sectionRows(w, sql, values);
      if (section) return { rows: section };
      // Tags (DG-319): only rows of live documents and of folders outside
      // the Trash (the statements' joins), by (item, key), one page.
      for (const [table, column, liveIds] of [
        ["document_tags", "document_id", new Set(live.map((d) => d.id))],
        ["folder_tags", "folder_id", new Set(w.folders.keys())],
      ])
        if (sql.includes(`FROM ${table} t`)) {
          const key = (r) => `${r[column]}/${r.tag_key}`;
          const after = values[0] === null ? null : `${values[0]}/${values[1]}`;
          return {
            rows: (w.tags?.[table] ?? [])
              .filter((r) => liveIds.has(r[column]) || r.leak)
              .filter((r) => after === null || key(r) > after)
              .sort((a, b) => (key(a) < key(b) ? -1 : 1))
              .slice(0, values[2])
              .map(({ leak: _leak, ...r }) => ({ ...r })),
          };
        }
      // Publications and proposals (DG-80): each statement by its key, one
      // page after the cursor values. The rows stand for what the
      // statements' joins return (live documents, open proposals on live
      // targets, open requests of live folders).
      const rv = w.reviews ?? {};
      for (const [marker, list, columns] of [
        [
          "FROM documents d JOIN publications p",
          "publications",
          ["document_id"],
        ],
        [
          "FROM documents d JOIN publication_dependencies dp",
          "dependencies",
          ["publication_id", "reference"],
        ],
        ["FROM proposals q", "proposals", ["id"]],
        ["FROM folder_publications p JOIN folders s", "requests", ["id"]],
        [
          "FROM folder_publication_folders f",
          "requestFolders",
          ["folder_publication_id", "source_folder_id"],
        ],
        [
          "FROM folder_publication_items i",
          "requestItems",
          ["folder_publication_id", "position"],
        ],
      ])
        if (sql.includes(marker)) {
          const order = (a, b) => {
            for (const column of columns)
              if (a[column] !== b[column])
                return a[column] < b[column] ? -1 : 1;
            return 0;
          };
          const after =
            values[0] === null
              ? null
              : Object.fromEntries(columns.map((c, n) => [c, values[n]]));
          return {
            rows: structuredClone(
              (rv[list] ?? [])
                .filter((r) => after === null || order(r, after) > 0)
                .sort(order)
                .slice(0, values[columns.length]),
            ),
          };
        }
      // Blocks (DG-165, DG-80): live blocks at their heads and the pins of
      // the live heads (the statements' joins keep live documents only), by
      // (document, block), one page.
      for (const [marker, list] of [
        ["FROM document_blocks b JOIN documents d", "live"],
        ["FROM revision_block_pins p JOIN documents d", "pinned"],
      ])
        if (sql.includes(marker)) {
          const key = (r) => `${r.document_id}/${r.block_id}`;
          const after = values[0] === null ? null : `${values[0]}/${values[1]}`;
          return {
            rows: structuredClone(
              (w.blocks?.[list] ?? [])
                .filter((r) => after === null || key(r) > after)
                .sort((a, b) => (key(a) < key(b) ? -1 : 1))
                .slice(0, values[2]),
            ),
          };
        }
      if (sql.includes("FROM shared_arrangement_folders f"))
        return {
          rows: structuredClone(
            page(arr.folders ?? [], "id", values[0], values[1]),
          ),
        };
      if (sql.includes("FROM shared_placements p")) {
        const key = (r) => `${r.subject_id}/${r.item_kind}/${r.item_id}`;
        const after =
          values[0] === null ? null : `${values[0]}/${values[1]}/${values[2]}`;
        return {
          rows: structuredClone(
            (arr.placements ?? [])
              .filter((r) => after === null || key(r) > after)
              .sort((a, b) => (key(a) < key(b) ? -1 : 1))
              .slice(0, values[3]),
          ),
        };
      }
      if (sql.includes("FROM comment_threads t JOIN documents d"))
        return {
          rows: structuredClone(
            page(c.threads ?? [], "id", values[0], values[1]),
          ),
        };
      if (sql.includes("FROM comment_entries e"))
        return {
          rows: structuredClone(
            page(c.entries ?? [], "id", values[0], values[1]),
          ),
        };
      if (sql.includes("FROM comment_participants p"))
        return {
          rows: structuredClone(
            (c.participants ?? [])
              .map((r) => ({ ...r, key: `${r.thread_id}/${r.subject_id}` }))
              .filter(
                (r) =>
                  values[0] === null || r.key > `${values[0]}/${values[1]}`,
              )
              .sort((a, b) => (a.key < b.key ? -1 : 1))
              .slice(0, values[2])
              .map(({ key: _key, ...r }) => r),
          ),
        };
      if (sql.includes("FROM comment_pictures c"))
        return {
          rows: (c.pictures ?? [])
            .filter((r) => values[0].includes(r.asset_id))
            .map(({ bytes: _bytes, ...r }) => ({ ...r })),
        };
      if (sql.includes("FROM documents d JOIN revision_assets ra")) {
        // Only links of live heads, in (revision, asset) order, one page.
        const heads = new Set(live.map((d) => d.headRevisionId));
        const key = (r) => `${r.revision_id}/${r.asset_id}`;
        const after = values[0] === null ? null : `${values[0]}/${values[1]}`;
        return {
          rows: (w.images ?? [])
            .filter((r) => heads.has(r.revision_id) || r.anyRevision)
            .filter((r) => after === null || key(r) > after)
            .sort((a, b) => (key(a) < key(b) ? -1 : 1))
            .slice(0, values[2])
            .map(({ bytes: _b, anyRevision: _a, noBytes: _n, ...r }) => r),
        };
      }
      if (sql.includes("FROM asset_bytes b")) {
        calls.push(["pictures", values[0].length]);
        return {
          rows: [...(c.pictures ?? []), ...(w.images ?? [])]
            .filter((r) => values[0].includes(r.object_key) && !r.noBytes)
            .map((r) => ({
              object_key: r.object_key,
              bytes: tamper?.(r.object_key, Buffer.from(r.bytes)) ?? r.bytes,
            })),
        };
      }
      // Theme pictures (DG-328): the store and the two frozen DG-178 tables,
      // listed by hash in pages, fetched by hash. Rows of another tenant
      // never match the statements' tenant_id filter.
      for (const [table, source] of [
        ["theme_artwork", "theme-artwork"],
        ["hosted_design_art", "design-art"],
        ["hosted_design_pieces", "design-pieces"],
      ])
        if (sql.includes(`FROM ${table} WHERE`)) {
          const rows = (w.themeArtwork?.[source] ?? []).filter(
            (r) => (r.tenantId ?? w.tenantId ?? values[0]) === values[0],
          );
          if (sql.includes("=ANY(")) {
            calls.push(["theme-artwork", source, values[1].length]);
            return {
              rows: rows
                .filter((r) => values[1].includes(r.hash) && !r.noBytes)
                .map((r) => ({
                  hash: r.hash,
                  bytes:
                    tamper?.(r.hash, Buffer.from(r.bytes)) ??
                    Buffer.from(r.bytes),
                })),
            };
          }
          return {
            rows: rows
              .filter((r) => values[1] === null || r.hash > values[1])
              .sort((a, b) => (a.hash < b.hash ? -1 : 1))
              .slice(0, values[2])
              .map((r) => ({
                hash: r.hash,
                type: r.type,
                size: String(r.size ?? Buffer.from(r.bytes).length),
              })),
          };
        }
      // Theme fonts (DG-549): listed by hash in pages, fetched by hash.
      if (sql.includes("FROM theme_fonts WHERE")) {
        const rows = (w.themeFonts ?? []).filter(
          (r) => (r.tenantId ?? w.tenantId ?? values[0]) === values[0],
        );
        if (sql.includes("=ANY(")) {
          calls.push(["theme-fonts", values[1].length]);
          return {
            rows: rows
              .filter((r) => values[1].includes(r.hash) && !r.noBytes)
              .map((r) => ({
                hash: r.hash,
                bytes:
                  tamper?.(r.hash, Buffer.from(r.bytes)) ??
                  Buffer.from(r.bytes),
              })),
          };
        }
        return {
          rows: rows
            .filter((r) => values[1] === null || r.hash > values[1])
            .sort((a, b) => (a.hash < b.hash ? -1 : 1))
            .slice(0, values[2])
            .map((r) => ({
              hash: r.hash,
              type: r.type,
              size: String(r.size ?? Buffer.from(r.bytes).length),
            })),
        };
      }
      if (sql.includes("WHERE s.marker_color IS NOT NULL"))
        return {
          rows: page(
            [...w.subjects]
              .filter(([, s]) => (s.markerColor ?? null) !== null)
              .map(([sid]) => ({ id: sid })),
            "id",
            values[0],
            values[1],
          ),
        };
      if (sql.includes("FROM hosted_catalog_sources")) {
        const rows = w.hostedCatalog ?? [];
        assert.equal(values[0], tenant);
        if (sql.includes("AS sources"))
          return {
            rows: [
              {
                sources: String(rows.length),
                bytes: String(
                  rows.reduce(
                    (sum, row) => sum + Buffer.byteLength(row.source_text),
                    0,
                  ),
                ),
              },
            ],
          };
        return { rows: structuredClone(rows) };
      }
      if (sql.includes("FROM schema_migrations"))
        return { rows: [{ count: schema, version: schema }] };
      if (sql.startsWith("SELECT now()"))
        return { rows: [{ started_at: new Date("2026-10-05T01:00:00.000Z") }] };
      if (sql.includes("AS documents"))
        return {
          rows: [
            {
              documents: String(live.length),
              bytes: String(live.reduce((n, d) => n + d.byteLength, 0)),
              folders: String(w.folders.size),
            },
          ],
        };
      if (sql.includes("FROM folders WHERE"))
        return {
          rows: [...w.folders.values()]
            .filter((f) => values[0] === null || f.id > values[0])
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, values[1])
            .map((f) => ({
              id: f.id,
              parent_id: f.parentId,
              name: f.name,
              personal_owner_id: f.personalOwnerId,
            })),
        };
      if (sql.includes("FROM documents d JOIN revisions r"))
        return {
          rows: [...live]
            .filter((d) => values[0] === null || d.id > values[0])
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, values[1])
            .map((d) => ({
              id: d.id,
              folder_id: d.folderId,
              owner_id: d.ownerId,
              title: d.title,
              kind: d.kind,
              visibility: d.visibility,
              head_revision_id: d.headRevisionId,
              content_hash: d.contentHash,
              byte_length: String(d.byteLength),
              root_actor_ids: [d.authorId],
              parent_document_id: d.parentDocumentId ?? null,
              created_at: new Date(d.createdAt ?? "2026-01-01T00:00:00Z"),
            })),
        };
      if (sql.includes("FROM subjects"))
        return {
          rows: values[0]
            .filter((s) => w.subjects.has(s))
            .map((s) => ({
              id: s,
              tenant_id: w.subjects.get(s).tenantId,
              display_name: w.subjects.get(s).displayName,
              marker_color: w.subjects.get(s).markerColor ?? null,
            })),
        };
      if (sql.includes("FROM catalog_source_descriptors"))
        return {
          rows: values[0]
            .filter((d) => w.catalogSources.has(d))
            .map((d) => ({ document_id: d, ...w.catalogSources.get(d) })),
        };
      if (sql.includes("FROM revisions WHERE id=ANY"))
        return {
          rows: values[0].flatMap((rid) => {
            const d = live.find((x) => x.headRevisionId === rid);
            // Revisions other than the heads: published and submitted ones.
            const other = w.reviews?.revisions?.get(rid);
            if (!d && !other) return [];
            const bytes = Buffer.from(d ? w.bytes.get(rid) : other.bytes);
            return [
              {
                id: rid,
                document_id: d ? d.id : other.documentId,
                content_hash: d ? d.contentHash : sha(Buffer.from(other.bytes)),
                source_bytes: tamper?.(rid, bytes) ?? bytes,
              },
            ];
          }),
        };
      if (sql.startsWith("INSERT INTO backup_runs")) {
        calls.push(["record", values]);
        return {
          rows: [{ completed_at: new Date("2026-10-05T01:00:05.000Z") }],
        };
      }
      throw new Error(`unexpected SQL ${sql}`);
    },
  };
  return {
    calls,
    snapshot: async (fn) => (calls.push(["snapshot"]), fn(tx)),
    read: async (fn) => (calls.push(["read"]), fn(tx)),
    write: async (fn) => (calls.push(["write"]), fn(tx)),
    close: async () => calls.push(["close"]),
  };
}
const memoryWriter = (log) => ({
  async writeDocument(f) {
    log.push(["document", f.path, sha(f.bytes) === f.contentHash]);
  },
  async writeManifest(m) {
    log.push(["manifest", m.name, sha(m.bytes) === m.digest]);
  },
  async verify(v) {
    log.push(["verify", v.documents.length, v.manifest.name]);
  },
});

test("an export writes documents in path order, the manifest last, verifies, and records nothing", async () => {
  const w = world(),
    store = fakeStore(w),
    log = [];
  const backups = createBackupExportServices({
    store,
    tenantId: tenant,
    page: { documents: 4, bytes: 1000000 },
    idFactory: () => id(500),
  });
  const exported = await backups.exportBackup({ writer: memoryWriter(log) });
  const written = log.filter((l) => l[0] === "document");
  // The review history's people file, empty here, follows the documents (DG-572).
  assert.deepEqual(written.at(-1)?.[1], "review-history/people.json");
  const docs = written.slice(0, -1);
  assert.equal(docs.length, w.documents.length);
  assert.ok(docs.every((l) => l[2]));
  assert.deepEqual(
    docs.map((l) => l[1]),
    docs.map((l) => l[1]).sort(),
  );
  assert.deepEqual(log.at(-2), ["manifest", BACKUP_MANIFEST_NAME, true]);
  assert.deepEqual(log.at(-1), [
    "verify",
    w.documents.length + 1,
    BACKUP_MANIFEST_NAME,
  ]);
  // One snapshot and bounded byte pages; no write: nothing is recorded yet.
  assert.deepEqual(
    store.calls.map((c) => c[0]),
    ["snapshot", "read", "read", "read"],
  );
  assert.ok(Object.isFrozen(exported));
  assert.deepEqual(
    { ...exported, totalBytes: 0, manifestDigest: "" },
    {
      runId: id(500),
      tenantId: tenant,
      startedAt: "2026-10-05T01:00:00.000Z",
      formatVersion: 1,
      sourceSchemaVersion: SUPPORTED_SCHEMA_VERSION,
      documentCount: w.documents.length,
      totalBytes: 0,
      privateDraftCount: 3,
      teamDocumentCount: 7,
      personalAreaCount: 3,
      manifestDigest: "",
      // The empty review history's people file (DG-572).
      historyFileCount: 1,
      reusedFileCount: 0,
    },
  );
  // The summary names no titles, paths or YAML.
  assert.equal(JSON.stringify(exported).includes("Overview"), false);
  assert.equal(JSON.stringify(exported).includes("diagram: "), false);
});

test("a run row is recorded once, for a real export, with where the backup went", async () => {
  const w = world();
  const prepared = async () => {
    const store = fakeStore(w);
    const backups = createBackupExportServices({
      store,
      tenantId: tenant,
      idFactory: () => id(500),
    });
    return {
      store,
      backups,
      exported: await backups.exportBackup({ writer: memoryWriter([]) }),
    };
  };
  const commit = "a".repeat(40);
  // A directory: no commit.
  const directory = await prepared();
  const report = await directory.backups.recordRun({
    exported: directory.exported,
    destination: "directory",
  });
  assert.deepEqual(
    directory.store.calls.slice(-2).map((c) => c[0]),
    ["write", "record"],
  );
  const recorded = directory.store.calls.at(-1)[1];
  assert.deepEqual(recorded.slice(0, 5), [
    id(500),
    tenant,
    "2026-10-05T01:00:00.000Z",
    w.documents.length,
    directory.exported.totalBytes,
  ]);
  assert.equal(recorded[5], directory.exported.manifestDigest);
  assert.deepEqual(recorded.slice(6), [
    1,
    SUPPORTED_SCHEMA_VERSION,
    "directory",
    null,
  ]);
  assert.deepEqual(report, {
    backup: "complete",
    ...directory.exported,
    completedAt: "2026-10-05T01:00:05.000Z",
    destination: "directory",
    gitCommit: null,
  });
  // Only once.
  await assert.rejects(
    directory.backups.recordRun({
      exported: directory.exported,
      destination: "directory",
    }),
    code("invalid-input"),
  );
  // Git: the verified commit, SHA-1 or SHA-256 object ID.
  for (const gitCommit of [commit, "b".repeat(64)]) {
    const git = await prepared();
    const gitReport = await git.backups.recordRun({
      exported: git.exported,
      destination: "git",
      gitCommit,
    });
    assert.deepEqual(git.store.calls.at(-1)[1].slice(8), ["git", gitCommit]);
    assert.equal(gitReport.gitCommit, gitCommit);
  }
  // Refused, with nothing written: a forged or foreign export, an unknown
  // destination, git without a valid commit, a directory with one.
  const refused = await prepared();
  const other = await prepared();
  for (const args of [
    { exported: { ...refused.exported }, destination: "directory" },
    { exported: other.exported, destination: "directory" },
    { exported: refused.exported, destination: "s3" },
    { exported: refused.exported, destination: "git" },
    { exported: refused.exported, destination: "git", gitCommit: "abc" },
    {
      exported: refused.exported,
      destination: "git",
      gitCommit: commit.toUpperCase(),
    },
    { exported: refused.exported, destination: "directory", gitCommit: commit },
  ])
    await assert.rejects(
      refused.backups.recordRun(args),
      code("invalid-input"),
      JSON.stringify({ ...args, exported: undefined }),
    );
  assert.equal(
    refused.store.calls.some((c) => c[0] === "write"),
    false,
  );
});

test("limits, schema, integrity and writer failures fail the export, which records nothing", async () => {
  const w = world();
  const attempt = async (options, storeOptions = {}, writer = null) => {
    const store = fakeStore(w, storeOptions),
      log = [];
    const backups = createBackupExportServices({
      store,
      tenantId: tenant,
      ...options,
    });
    const error = await backups
      .exportBackup({ writer: writer ?? memoryWriter(log) })
      .then(
        () => null,
        (e) => e,
      );
    assert.ok(error, "the export must fail");
    assert.equal(
      store.calls.some((c) => c[0] === "write" || c[0] === "record"),
      false,
      "no run row",
    );
    return { error, log };
  };
  // Over the document or byte limit: nothing is written at all.
  for (const limits of [
    { maxDocuments: w.documents.length - 1 },
    { maxTotalBytes: 10 },
  ]) {
    const { error, log } = await attempt({ limits });
    assert.equal(error.code, "backup-capacity-exceeded");
    assert.deepEqual(log, []);
  }
  // Exactly at the limit is fine.
  const fits = fakeStore(w);
  const exactly = createBackupExportServices({
    store: fits,
    tenantId: tenant,
    limits: { maxDocuments: w.documents.length },
  });
  await exactly.recordRun({
    exported: await exactly.exportBackup({ writer: memoryWriter([]) }),
    destination: "directory",
  });
  assert.equal(fits.calls.at(-1)[0], "record");
  // Another schema version is refused before reading content.
  const schema = await attempt({}, { schema: SUPPORTED_SCHEMA_VERSION - 1 });
  assert.equal(schema.error.code, "backup-schema-unsupported");
  assert.deepEqual(schema.log, []);
  // Bytes that do not match their hash.
  const tampered = await attempt(
    {},
    {
      tamper: (rid, bytes) =>
        rid === id(103) ? Buffer.concat([bytes, Buffer.from("#")]) : null,
    },
  );
  assert.equal(tampered.error.code, "backup-integrity-failed");
  // A failing writer, a failing manifest and a failing verification.
  for (const failing of ["writeDocument", "writeManifest", "verify"]) {
    const writer = memoryWriter([]);
    writer[failing] = async () => {
      throw Object.assign(new Error("disk"), { code: "write-failed" });
    };
    assert.equal((await attempt({}, {}, writer)).error.code, "write-failed");
  }
  // Another tenant's person anywhere fails the whole run.
  await assert.rejects(
    createBackupExportServices({
      store: fakeStore({
        ...w,
        documents: [{ ...w.documents[0], ownerId: w.stranger }],
      }),
      tenantId: tenant,
    }).exportBackup({ writer: memoryWriter([]) }),
    code("backup-inconsistent"),
  );
});

test("service and store inputs are validated", () => {
  const store = fakeStore(world());
  assert.throws(
    () => createBackupExportServices({ store, tenantId: "TENANT" }),
    code("invalid-input"),
  );
  assert.throws(
    () => createBackupExportServices({ store: {}, tenantId: tenant }),
    code("invalid-input"),
  );
  return assert.rejects(
    createBackupExportServices({ store, tenantId: tenant }).exportBackup({
      writer: {},
    }),
    code("invalid-input"),
  );
});

test("missing grants and unknown schemas map to their own store codes", () => {
  assert.equal(
    backupStoreError({ code: "42501" }).code,
    "backup-grant-missing",
  );
  assert.equal(
    backupStoreError({ code: "42P01" }).code,
    "backup-schema-unsupported",
  );
  assert.equal(
    backupStoreError({ code: "42703" }).code,
    "backup-schema-unsupported",
  );
  assert.equal(
    backupStoreError({ code: "57014" }).code,
    "transaction-retry-required",
  );
  assert.equal(backupStoreError(new Error("x")).code, "store-unavailable");
});

const goodEnv = {
  ATLAS_BACKUP_DATABASE_URL:
    "postgresql://atlas_backup:secret-password@db.example.test:5432/atlas",
  ATLAS_BACKUP_TENANT_ID: tenant,
};

test("backup CLI arguments and environment are explicit and validated", () => {
  assert.deepEqual(parseBackupArgs(["--out", "x"]), { out: "x" });
  for (const argv of [
    [],
    ["--out"],
    ["--out", "--json"],
    ["--out", "a", "--out", "b"],
    ["--json"],
    ["x"],
  ])
    assert.throws(() => parseBackupArgs(argv), code("usage"));
  const config = loadBackupEnvironment(goodEnv);
  assert.equal(config.tls, "verify");
  assert.equal(config.tenantId, tenant);
  assert.deepEqual(
    { ...config.limits },
    {
      maxDocuments: undefined,
      maxTotalBytes: undefined,
      maxHistoryFiles: undefined,
      maxHistoryBytes: undefined,
    },
  );
  assert.deepEqual(
    {
      ...loadBackupEnvironment({
        ...goodEnv,
        ATLAS_BACKUP_MAX_DOCUMENTS: "50",
        ATLAS_BACKUP_MAX_BYTES: "1000",
        ATLAS_BACKUP_MAX_HISTORY_FILES: "60",
        ATLAS_BACKUP_MAX_HISTORY_BYTES: "2000",
      }).limits,
    },
    {
      maxDocuments: 50,
      maxTotalBytes: 1000,
      maxHistoryFiles: 60,
      maxHistoryBytes: 2000,
    },
  );
  const refused = (env, c) => {
    let error;
    try {
      loadBackupEnvironment(env);
    } catch (e) {
      error = e;
    }
    assert.equal(error?.code, c, JSON.stringify(Object.keys(env)));
    // Fixed messages: never the URL, password or host.
    assert.equal(error.message.includes("secret-password"), false);
    assert.equal(error.message.includes("db.example.test"), false);
  };
  refused({}, "database-config-required");
  refused(
    { ...goodEnv, ATLAS_BACKUP_DATABASE_URL: "mysql://u@h/d" },
    "database-config-required",
  );
  refused(
    { ...goodEnv, ATLAS_BACKUP_DATABASE_URL: "not a url" },
    "database-config-required",
  );
  refused(
    {
      ...goodEnv,
      ATLAS_BACKUP_DATABASE_URL: `${goodEnv.ATLAS_BACKUP_DATABASE_URL}?sslmode=disable`,
    },
    "database-config-required",
  );
  refused(
    {
      ...goodEnv,
      ATLAS_BACKUP_DATABASE_URL: "postgresql://db.example.test/atlas",
    },
    "database-config-required",
  );
  refused(
    { ...goodEnv, ATLAS_BACKUP_DATABASE_TLS: "off" },
    "database-config-required",
  );
  refused(
    { ...goodEnv, ATLAS_BACKUP_DATABASE_TLS: "disable" },
    "database-config-required",
  );
  assert.equal(
    loadBackupEnvironment({
      ...goodEnv,
      ATLAS_BACKUP_DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/atlas",
      ATLAS_BACKUP_DATABASE_TLS: "disable",
    }).tls,
    "disable",
  );
  refused({ ...goodEnv, ATLAS_BACKUP_TENANT_ID: undefined }, "tenant-required");
  refused(
    { ...goodEnv, ATLAS_BACKUP_TENANT_ID: `AAAAAAAA${tenant.slice(8)}` },
    "tenant-required",
  );
  refused(
    { ...goodEnv, ATLAS_BACKUP_MAX_DOCUMENTS: "0" },
    "backup-config-invalid",
  );
  refused(
    { ...goodEnv, ATLAS_BACKUP_MAX_DOCUMENTS: "1e3" },
    "backup-config-invalid",
  );
  refused(
    {
      ...goodEnv,
      ATLAS_BACKUP_MAX_BYTES: String(BACKUP_HARD_LIMITS.maxTotalBytes + 1),
    },
    "backup-config-invalid",
  );
  refused(
    { ...goodEnv, ATLAS_BACKUP_MAX_HISTORY_FILES: "0" },
    "backup-config-invalid",
  );
  refused(
    {
      ...goodEnv,
      ATLAS_BACKUP_MAX_HISTORY_BYTES: String(
        BACKUP_HARD_LIMITS.maxHistoryBytes + 1,
      ),
    },
    "backup-config-invalid",
  );
});

test("backup errors print fixed messages only", () => {
  const leak = Object.assign(
    new Error("postgresql://u:secret@host/db title: Secret"),
    {
      code: "store-unavailable",
    },
  );
  const described = describeBackupError(leak);
  assert.deepEqual(described, {
    code: "store-unavailable",
    message: "The backup database is unavailable.",
  });
  assert.deepEqual(describeBackupError(new Error("boom")), {
    code: "backup-failed",
    message: "Backup failed (backup-failed).",
  });
  assert.match(
    describeBackupError({ code: "backup-capacity-exceeded" }).message,
    /limit/,
  );
});

test("the backup CLI writes a safe, verified tree and leaves nothing on a refused run", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-backup-cli-"));
  try {
    const w = world();
    let store;
    const deps = {
      createStore: (options) => {
        assert.equal(
          options.connectionString,
          goodEnv.ATLAS_BACKUP_DATABASE_URL,
        );
        assert.deepEqual(options.ssl, { rejectUnauthorized: true });
        return (store = fakeStore(w));
      },
    };
    // --out must not exist: refused before any database work.
    await mkdir(join(base, "exists"));
    await assert.rejects(
      runBackupCli({
        argv: ["--out", "exists"],
        env: goodEnv,
        cwd: base,
        deps,
      }),
      code("out-exists"),
    );
    assert.equal(store, undefined);
    // A parent others can write to without the sticky bit is refused.
    await mkdir(join(base, "open"));
    await chmod(join(base, "open"), 0o777);
    await assert.rejects(
      runBackupCli({
        argv: ["--out", "open/x"],
        env: goodEnv,
        cwd: base,
        deps,
      }),
      code("out-invalid"),
    );
    // Over a limit: refused, no directory is created and no run row is written.
    await assert.rejects(
      runBackupCli({
        argv: ["--out", "limited"],
        env: { ...goodEnv, ATLAS_BACKUP_MAX_DOCUMENTS: "2" },
        cwd: base,
        deps,
      }),
      code("backup-capacity-exceeded"),
    );
    await assert.rejects(lstat(join(base, "limited")), code("ENOENT"));
    assert.equal(
      store.calls.some((c) => c[0] === "record"),
      false,
    );
    assert.equal(store.calls.at(-1)[0], "close");
    // A complete run.
    const report = await runBackupCli({
      argv: ["--out", "backup"],
      env: goodEnv,
      cwd: base,
      deps,
    });
    assert.equal(store.calls.at(-1)[0], "close");
    assert.equal(store.calls.at(-2)[0], "record");
    // Recorded as a directory backup, after the directory was verified.
    assert.deepEqual(store.calls.at(-2)[1].slice(8), ["directory", null]);
    assert.equal(report.destination, "directory");
    assert.equal(report.gitCommit, null);
    const out = join(base, "backup");
    assert.equal((await stat(out)).mode & 0o777, 0o700);
    const manifest = JSON.parse(
      await readFile(join(out, BACKUP_MANIFEST_NAME), "utf8"),
    );
    assert.equal(
      sha(await readFile(join(out, BACKUP_MANIFEST_NAME))),
      report.manifestDigest,
    );
    assert.equal(manifest.items.length, w.documents.length);
    for (const item of manifest.items) {
      const file = join(out, ...item.path.split("/"));
      assert.equal((await stat(file)).mode & 0o777, 0o600, item.path);
      const bytes = await readFile(file);
      assert.ok(bytes.equals(w.bytes.get(item.revisionId)), item.path);
    }
    assert.deepEqual((await readdir(out)).sort(), [
      BACKUP_MANIFEST_NAME,
      "personal",
      "review-history",
      "team",
    ]);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("the writer's verification catches extra, missing and changed files", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-backup-verify-"));
  try {
    const file = { path: "team/diagrams/a.yaml", bytes: Buffer.from("a: 1\n") };
    file.contentHash = sha(file.bytes);
    const manifest = Buffer.from("{}\n");
    const expected = {
      documents: [
        {
          path: file.path,
          contentHash: file.contentHash,
          byteLength: file.bytes.byteLength,
        },
      ],
      manifest: {
        name: BACKUP_MANIFEST_NAME,
        digest: sha(manifest),
        byteLength: manifest.byteLength,
      },
    };
    const prepare = async (name) => {
      const writer = createBackupWriter(name, base);
      await writer.writeDocument(file);
      await writer.writeManifest({
        name: BACKUP_MANIFEST_NAME,
        bytes: manifest,
        digest: sha(manifest),
      });
      return writer;
    };
    await (await prepare("ok")).verify(expected);
    const extra = await prepare("extra");
    await writeFile(join(extra.root, "team", "stray.yaml"), "x");
    await assert.rejects(extra.verify(expected), code("verify-failed"));
    const changed = await prepare("changed");
    await chmod(join(changed.root, "team/diagrams/a.yaml"), 0o600);
    await writeFile(join(changed.root, "team/diagrams/a.yaml"), "a: 2\n");
    await assert.rejects(changed.verify(expected), code("verify-failed"));
    const missing = await prepare("missing");
    await rm(join(missing.root, "team/diagrams/a.yaml"));
    await assert.rejects(missing.verify(expected), code("verify-failed"));
    // A document path may not take the manifest's name, and bytes must match.
    const writer = createBackupWriter("reserved", base);
    await assert.rejects(
      writer.writeDocument({ ...file, path: BACKUP_MANIFEST_NAME }),
      code("path-invalid"),
    );
    await assert.rejects(
      writer.writeDocument({
        ...file,
        path: "team/b.yaml",
        contentHash: sha(Buffer.from("other")),
      }),
      code("hash-mismatch"),
    );
    await assert.rejects(
      writer.writeManifest({
        name: BACKUP_MANIFEST_NAME,
        bytes: manifest,
        digest: sha(Buffer.from("x")),
      }),
      code("hash-mismatch"),
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

function hostedSource(role, vendor, source_text) {
  return {
    tenant_id: tenant,
    role,
    vendor,
    source_text,
    revision: sha(Buffer.from(source_text)).slice(7),
  };
}

test("hosted catalog exact UTF-8 sources share snapshot, limits, manifest and verified output with documents", async () => {
  const w = world();
  w.hostedCatalog = [
    hostedSource("vendor", "acme", "\uFEFF# Café\r\nname: naïve  \r\n"),
    hostedSource("parts", "acme", "parts:\n  - id: one\n"),
    hostedSource("hierarchy", "", "folders: []\r\n"),
  ];
  const originals = w.hostedCatalog.map((row) => ({ ...row }));
  const base = fakeStore(w);
  const store = {
    ...base,
    snapshot: async (fn) => {
      const result = await base.snapshot(fn);
      w.hostedCatalog[0].source_text = "changed after snapshot";
      return result;
    },
  };
  const files = new Map();
  let manifest, verified;
  const service = createBackupExportServices({ store, tenantId: tenant });
  const exported = await service.exportBackup({
    writer: {
      writeDocument: async (file) => {
        assert.equal(sha(file.bytes), file.contentHash);
        assert.ok(!files.has(file.path));
        files.set(file.path, Buffer.from(file.bytes));
      },
      writeManifest: async (file) => {
        manifest = JSON.parse(file.bytes.toString("utf8"));
      },
      verify: async (proof) => {
        verified = proof.documents;
        for (const item of proof.documents) {
          assert.equal(sha(files.get(item.path)), item.contentHash);
          assert.equal(files.get(item.path).length, item.byteLength);
        }
      },
    },
  });
  assert.equal(exported.documentCount, w.documents.length);
  assert.equal(exported.catalogSourceCount, 3);
  assert.equal(exported.yamlFileCount, w.documents.length + 3);
  assert.equal(manifest.documentCount, w.documents.length);
  assert.equal(manifest.items.length, w.documents.length);
  assert.deepEqual(
    manifest.catalogSources.map((item) => item.path),
    ["catalog/.folders.yaml", "catalog/acme.yaml", "catalog/parts/acme.yaml"],
  );
  assert.deepEqual(
    files.get("catalog/acme.yaml"),
    Buffer.from(originals[0].source_text),
  );
  assert.deepEqual(
    files.get("catalog/parts/acme.yaml"),
    Buffer.from(originals[1].source_text),
  );
  assert.deepEqual(
    files.get("catalog/.folders.yaml"),
    Buffer.from(originals[2].source_text),
  );
  assert.ok(
    files.has("team/catalog/Platform/Vendor parts.yaml"),
    "document catalog and hosted catalog paths do not collide",
  );
  // The 3 catalog sources and the empty review history's people file (DG-572).
  assert.equal(verified.length, w.documents.length + 4);
  assert.equal(
    manifest.totalBytes,
    [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0),
  );
  assert.equal(exported.totalBytes, manifest.totalBytes);
  assert.ok(!JSON.stringify(manifest).includes("naïve"));
  assert.ok(!base.calls.some((call) => call[0] === "write"));
});

test("hosted catalog rejects wrong tenant, corrupt hash, unsafe names, duplicate paths and combined capacity", async () => {
  for (const [change, expected] of [
    [
      (row) => {
        row.tenant_id = id(999);
      },
      "backup-inconsistent",
    ],
    [
      (row) => {
        row.revision = "0".repeat(64);
      },
      "backup-integrity-failed",
    ],
    [
      (row) => {
        row.vendor = "../escape";
      },
      "backup-inconsistent",
    ],
    [
      (row) => {
        row.role = "unknown";
      },
      "backup-inconsistent",
    ],
  ]) {
    const w = world();
    w.hostedCatalog = [hostedSource("vendor", "acme", "name: acme\n")];
    change(w.hostedCatalog[0]);
    const log = [];
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w),
        tenantId: tenant,
      }).exportBackup({ writer: memoryWriter(log) }),
      code(expected),
    );
    assert.equal(log.length, 0);
  }
  const w = world();
  w.hostedCatalog = [hostedSource("vendor", "acme", "name: acme\n")];
  const documentBytes = w.documents.reduce(
    (sum, item) => sum + item.byteLength,
    0,
  );
  for (const limits of [
    { maxDocuments: w.documents.length },
    { maxTotalBytes: documentBytes },
  ]) {
    const log = [];
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w),
        tenantId: tenant,
        limits,
      }).exportBackup({ writer: memoryWriter(log) }),
      code("backup-capacity-exceeded"),
    );
    assert.equal(log.length, 0);
  }
  w.hostedCatalog.push({ ...w.hostedCatalog[0] });
  await assert.rejects(
    createBackupExportServices({
      store: fakeStore(w),
      tenantId: tenant,
    }).exportBackup({ writer: memoryWriter([]) }),
    code("backup-inconsistent"),
  );
});

// Comments (DG-203): threads of two documents, a reply, a deleted entry kept
// as its tombstone, participants, a picture, and marker colours, one of a
// person without any exported comment.
function withComments(w) {
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    Buffer.from("comment picture bytes"),
  ]);
  w.subjects.get(w.ada).markerColor = 2;
  w.subjects.get(w.bob2).markerColor = 0;
  const at = (s) => new Date(`2026-10-24T08:00:${s}.000Z`);
  const thread = (n, documentId, extra = {}) => ({
    id: id(600 + n),
    document_id: documentId,
    anchor: { kind: "element", id: `node-${n}` },
    anchor_label: `Node ${n}`,
    revision_id: id(100 + Number(documentId.slice(-3)) - 200),
    publication_id: null,
    proposal_id: null,
    mode: "comment",
    patch: null,
    status: "open",
    created_by: w.ada,
    created_at: at(String(10 + n)),
    resolved_by: null,
    resolved_at: null,
    resolved_note: null,
    resolved_revision_id: null,
    orphaned: false,
    orphaned_revision_id: null,
    published_anchor: null,
    published_anchor_label: null,
    ...extra,
  });
  const entry = (n, threadId, extra = {}) => ({
    id: id(700 + n),
    thread_id: threadId,
    author_id: w.ada,
    body: `Entry ${n}`,
    mentions: [],
    mention_groups: [],
    picture_id: null,
    via: null,
    created_at: at(String(20 + n)),
    edited_at: null,
    deleted_at: null,
    ...extra,
  });
  w.comments = {
    threads: [
      thread(2, id(201), {
        status: "resolved",
        resolved_by: w.bob,
        resolved_at: at("40"),
        resolved_note: "Done",
        resolved_revision_id: id(101),
      }),
      thread(1, id(201)),
      thread(3, id(205), { created_by: w.bob }),
    ],
    entries: [
      // Inserted out of order: the export orders by time, then ID.
      entry(3, id(601), { author_id: w.bob, mentions: [w.ada], via: "mcp" }),
      entry(1, id(601), { picture_id: id(800) }),
      entry(2, id(602), {
        body: "",
        deleted_at: at("50"),
        edited_at: at("45"),
      }),
      entry(4, id(603), { author_id: w.bob }),
    ],
    participants: [
      {
        thread_id: id(601),
        subject_id: w.bob,
        last_read_at: at("59"),
        muted: true,
      },
      {
        thread_id: id(601),
        subject_id: w.ada,
        last_read_at: null,
        muted: false,
      },
    ],
    pictures: [
      {
        asset_id: id(800),
        document_id: id(201),
        uploaded_by: w.ada,
        created_at: at("05"),
        object_key: "objects/comment-800",
        content_type: "image/png",
        content_hash: sha(png),
        byte_length: png.byteLength,
        bytes: png,
      },
    ],
  };
  return w;
}
const capture = (files) => ({
  async writeDocument(f) {
    assert.equal(files.has(f.path), false, `written twice: ${f.path}`);
    files.set(f.path, Buffer.from(f.bytes));
  },
  async writeManifest(m) {
    files.set(m.name, Buffer.from(m.bytes));
  },
  async verify(v) {
    files.set("<verify>", v);
  },
});

test("comments export as deterministic per-document files, pictures and people, listed in the manifest", async () => {
  const run = async (w) => {
    const files = new Map();
    const store = fakeStore(w);
    const exported = await createBackupExportServices({
      store,
      tenantId: tenant,
      page: { documents: 4, bytes: 1000000 },
      idFactory: () => id(500),
    }).exportBackup({ writer: capture(files) });
    return { files, exported, calls: store.calls };
  };
  const a = await run(withComments(world()));
  // Row order from the database does not change a single byte.
  const shuffled = withComments(world());
  for (const list of Object.values(shuffled.comments)) list.reverse();
  const b = await run(shuffled);
  const verified = a.files.get("<verify>");
  a.files.delete("<verify>");
  b.files.delete("<verify>");
  assert.deepEqual([...a.files.keys()].sort(), [...b.files.keys()].sort());
  for (const [path, bytes] of a.files)
    assert.ok(bytes.equals(b.files.get(path)), `${path} differs`);
  const commentPaths = [...a.files.keys()]
    .filter((p) => p.startsWith("comments/"))
    .sort();
  assert.deepEqual(commentPaths, [
    `comments/${id(201)}.json`,
    `comments/${id(205)}.json`,
    "comments/people.json",
    `comments/pictures/${id(800)}.png`,
  ]);
  // Picture bytes are exact, fetched after the snapshot in one bounded page.
  const w = withComments(world());
  assert.ok(
    a.files
      .get(`comments/pictures/${id(800)}.png`)
      .equals(w.comments.pictures[0].bytes),
  );
  assert.deepEqual(
    a.calls.filter((c) => c[0] === "pictures"),
    [["pictures", 1]],
  );
  const doc = JSON.parse(a.files.get(`comments/${id(201)}.json`));
  assert.equal(doc.format, "atlas-backup-comments");
  assert.deepEqual(
    doc.threads.map((t) => t.id),
    [id(601), id(602)],
  );
  const [first, second] = doc.threads;
  assert.deepEqual(
    first.entries.map((e) => [e.id, e.authorId, e.via, e.pictureId]),
    [
      [id(701), w.ada, null, id(800)],
      [id(703), w.bob, "mcp", null],
    ],
  );
  assert.deepEqual(first.entries[1].mentions, [w.ada]);
  assert.deepEqual(first.participants, [
    { subjectId: w.ada, lastReadAt: null, muted: false },
    {
      subjectId: w.bob,
      lastReadAt: "2026-10-24T08:00:59.000Z",
      muted: true,
    },
  ]);
  // A deleted entry stays as its stored tombstone: no text, its times kept.
  assert.deepEqual(second.entries, [
    {
      id: id(702),
      authorId: w.ada,
      body: "",
      mentions: [],
      mentionGroups: [],
      pictureId: null,
      via: null,
      createdAt: "2026-10-24T08:00:22.000Z",
      editedAt: "2026-10-24T08:00:45.000Z",
      deletedAt: "2026-10-24T08:00:50.000Z",
    },
  ]);
  assert.equal(second.status, "resolved");
  assert.equal(second.resolvedBy, w.bob);
  assert.equal(second.resolvedNote, "Done");
  // Everyone named, plus every marker colour (bob, "bob", holds one without
  // any exported comment); the person of another tenant is not named.
  assert.deepEqual(JSON.parse(a.files.get("comments/people.json")).people, [
    { id: w.ada, displayName: "Ada Lovelace", markerColor: 2 },
    { id: w.bob, displayName: "Bob", markerColor: null },
    { id: w.bob2, displayName: "bob", markerColor: 0 },
  ]);
  const manifest = JSON.parse(a.files.get(BACKUP_MANIFEST_NAME));
  assert.deepEqual(manifest.scope, BACKUP_SCOPE);
  assert.equal(
    manifest.comments.scope.entries,
    "current-deleted-as-tombstones",
  );
  assert.equal(manifest.comments.scope.restore, "supported");
  assert.deepEqual(
    [
      manifest.comments.documentCount,
      manifest.comments.threadCount,
      manifest.comments.entryCount,
      manifest.comments.pictureCount,
      manifest.comments.personCount,
    ],
    [2, 3, 4, 1, 3],
  );
  // The manifest describes every comment file by hash and length, holds no
  // comment text, and the verification checks exactly those files too.
  const described = [
    ...manifest.comments.files,
    ...manifest.comments.pictures,
    manifest.comments.people,
  ];
  for (const d of described) {
    assert.equal(sha(a.files.get(d.path)), d.contentHash);
    assert.equal(a.files.get(d.path).byteLength, d.byteLength);
  }
  assert.equal(a.files.get(BACKUP_MANIFEST_NAME).includes("Entry 1"), false);
  // Readers of a stored backup (the nightly commit check) list the same files.
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  assert.deepEqual(
    verified.documents
      .map((d) => d.path)
      .filter((p) => p.startsWith("comments/"))
      .sort(),
    commentPaths,
  );
  const sum = [...a.files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME)
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(a.exported.totalBytes, sum);
  assert.equal(a.exported.commentFileCount, 4);
  assert.equal(a.exported.documentCount, w.documents.length);
});

test("a database without comments or marker colours keeps the manifest without a comments section", async () => {
  const files = new Map();
  const exported = await createBackupExportServices({
    store: fakeStore(world()),
    tenantId: tenant,
    idFactory: () => id(500),
  }).exportBackup({ writer: capture(files) });
  const manifest = JSON.parse(files.get(BACKUP_MANIFEST_NAME));
  assert.equal(Object.hasOwn(manifest, "comments"), false);
  assert.equal(
    [...files.keys()].some((p) => p.startsWith("comments/")),
    false,
  );
  // Nor a document images section (DG-151).
  assert.equal(Object.hasOwn(manifest, "documentImages"), false);
  assert.equal(Object.hasOwn(exported, "documentImageCount"), false);
  assert.equal(
    [...files.keys()].some((p) => p.startsWith("document-images/")),
    false,
  );
  // Nor a Shared with me arrangement section (DG-300): the same manifest.
  assert.equal(Object.hasOwn(manifest, "sharedArrangements"), false);
  assert.equal(Object.hasOwn(exported, "arrangementFileCount"), false);
  assert.equal(
    [...files.keys()].some((p) => p.startsWith("shared-arrangements/")),
    false,
  );
  // Nor a tags section (DG-319): the same manifest.
  assert.equal(Object.hasOwn(manifest, "tags"), false);
  assert.equal(Object.hasOwn(exported, "tagFileCount"), false);
  assert.equal(
    [...files.keys()].some((p) => p.startsWith("tags/")),
    false,
  );
  // Nor a publications and proposals section (DG-80): the same manifest.
  assert.equal(Object.hasOwn(manifest, "reviews"), false);
  assert.equal(Object.hasOwn(exported, "reviewFileCount"), false);
  assert.equal(
    [...files.keys()].some((p) =>
      ["publications/", "proposals/", "folder-publications/"].some((root) =>
        p.startsWith(root),
      ),
    ),
    false,
  );
  // Nor a blocks section (DG-80): the same manifest.
  assert.equal(Object.hasOwn(manifest, "blocks"), false);
  assert.equal(Object.hasOwn(exported, "blockFileCount"), false);
  assert.equal(
    [...files.keys()].some((p) => p.startsWith("blocks/")),
    false,
  );
  const plan = planBackup({ tenantId: tenant, ...world() });
  // Besides the review history every backup has, empty here (DG-572).
  assert.equal(manifest.reviewHistory.proposalCount, 0);
  assert.ok(
    files.get(BACKUP_MANIFEST_NAME).equals(
      manifestBytes(
        buildBackupManifest({
          tenantId: tenant,
          sourceSchemaVersion: SUPPORTED_SCHEMA_VERSION,
          ...plan,
          reviewHistory: manifest.reviewHistory,
        }),
      ),
    ),
  );
});

// Shared with me arrangements (DG-300, owner decision 2026-11-01): Ada has
// two folders (one inside the other) and three placements, one of them in a
// folder; Bob has only a placement in the "Shared with everyone" group.
function withArrangements(w) {
  const at = (s) => new Date(`2026-11-01T09:00:${s}.000Z`);
  const folder = (n, subjectId, extra = {}) => ({
    id: id(900 + n),
    tenant_id: tenant,
    subject_id: subjectId,
    parent_id: null,
    name: `Folder ${n}`,
    version: "1",
    created_at: at(String(10 + n)),
    updated_at: at(String(10 + n)),
    ...extra,
  });
  const placement = (subjectId, item, extra = {}) => ({
    subject_id: subjectId,
    item_kind: "folder",
    item_id: id(item),
    area: "top",
    folder_id: null,
    basis: [id(990)],
    placed_at: at("30"),
    ...extra,
  });
  w.arrangements = {
    folders: [
      // Inserted out of order: the export orders by time, then ID.
      folder(2, w.ada, {
        parent_id: id(901),
        name: "Archive",
        version: "3",
        updated_at: at("40"),
      }),
      folder(1, w.ada),
    ],
    placements: [
      placement(w.ada, 952, { area: "folder", folder_id: id(902) }),
      placement(w.bob, 951, { area: "everyone", basis: [] }),
      placement(w.ada, 951, { basis: [id(992), id(991)] }),
      placement(w.ada, 950, { item_kind: "document" }),
    ],
  };
  return w;
}

test("each person's Shared with me arrangement exports as one deterministic file, listed in the manifest", async () => {
  const run = async (w) => {
    const files = new Map();
    const exported = await createBackupExportServices({
      store: fakeStore(w),
      tenantId: tenant,
      idFactory: () => id(500),
    }).exportBackup({ writer: capture(files) });
    return { files, exported };
  };
  const w = withArrangements(world());
  const a = await run(w);
  const shuffled = withArrangements(world());
  for (const list of Object.values(shuffled.arrangements)) list.reverse();
  const b = await run(shuffled);
  const verified = a.files.get("<verify>");
  a.files.delete("<verify>");
  b.files.delete("<verify>");
  for (const [path, bytes] of a.files)
    assert.ok(bytes.equals(b.files.get(path)), `${path} differs`);
  const paths = [...a.files.keys()]
    .filter((p) => p.startsWith("shared-arrangements/"))
    .sort();
  assert.deepEqual(
    paths,
    [w.ada, w.bob].sort().map((s) => `shared-arrangements/${s}.json`),
  );
  const ada = JSON.parse(a.files.get(`shared-arrangements/${w.ada}.json`));
  assert.deepEqual(ada, {
    format: "atlas-backup-shared-arrangement",
    formatVersion: 1,
    person: { id: w.ada, displayName: "Ada Lovelace" },
    folders: [
      {
        id: id(901),
        parentId: null,
        name: "Folder 1",
        version: 1,
        createdAt: "2026-11-01T09:00:11.000Z",
        updatedAt: "2026-11-01T09:00:11.000Z",
      },
      {
        id: id(902),
        parentId: id(901),
        name: "Archive",
        version: 3,
        createdAt: "2026-11-01T09:00:12.000Z",
        updatedAt: "2026-11-01T09:00:40.000Z",
      },
    ],
    placements: [
      {
        itemKind: "document",
        itemId: id(950),
        area: "top",
        folderId: null,
        basis: [id(990)],
        placedAt: "2026-11-01T09:00:30.000Z",
      },
      {
        itemKind: "folder",
        itemId: id(951),
        area: "top",
        folderId: null,
        // Stored order, not sorted.
        basis: [id(992), id(991)],
        placedAt: "2026-11-01T09:00:30.000Z",
      },
      {
        itemKind: "folder",
        itemId: id(952),
        area: "folder",
        folderId: id(902),
        basis: [id(990)],
        placedAt: "2026-11-01T09:00:30.000Z",
      },
    ],
  });
  const bob = JSON.parse(a.files.get(`shared-arrangements/${w.bob}.json`));
  assert.deepEqual(bob.folders, []);
  assert.deepEqual(
    bob.placements.map((p) => [p.itemId, p.area, p.basis]),
    [[id(951), "everyone", []]],
  );
  const manifest = JSON.parse(a.files.get(BACKUP_MANIFEST_NAME));
  assert.deepEqual(manifest.scope, BACKUP_SCOPE);
  assert.deepEqual(manifest.sharedArrangements.scope, {
    folders: "current",
    placements: "as-stored",
    restore: "not-supported",
  });
  assert.deepEqual(
    [
      manifest.sharedArrangements.personCount,
      manifest.sharedArrangements.folderCount,
      manifest.sharedArrangements.placementCount,
    ],
    [2, 2, 4],
  );
  for (const d of manifest.sharedArrangements.files) {
    assert.equal(sha(a.files.get(d.path)), d.contentHash);
    assert.equal(a.files.get(d.path).byteLength, d.byteLength);
    assert.equal(d.path, `shared-arrangements/${d.subjectId}.json`);
  }
  // The manifest names no folder, and the verification and the nightly
  // commit check list exactly the same files.
  assert.equal(a.files.get(BACKUP_MANIFEST_NAME).includes("Archive"), false);
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  const sum = [...a.files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME)
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(a.exported.totalBytes, sum);
  assert.equal(a.exported.arrangementFileCount, 2);
  assert.equal(a.exported.documentCount, w.documents.length);
});

test("arrangement rows of another tenant or person and the limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, limits = null) => {
    const w = withArrangements(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(limits ? { limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
  };
  // A folder row of another tenant, and a person of another tenant.
  await fails((w) => {
    w.arrangements.folders[0].tenant_id = id(99);
  }, "backup-inconsistent");
  await fails((w) => {
    w.arrangements.placements[1].subject_id = w.stranger;
  }, "backup-inconsistent");
  // A placement in a folder that is not its person's, and a parent folder
  // of another person.
  await fails((w) => {
    w.arrangements.placements[1].area = "folder";
    w.arrangements.placements[1].folder_id = id(902);
  }, "backup-inconsistent");
  await fails((w) => {
    w.arrangements.folders[0].subject_id = w.bob;
  }, "backup-inconsistent");
  // An unknown area, and a folder area without a folder.
  await fails((w) => {
    w.arrangements.placements[0].area = "elsewhere";
  }, "backup-inconsistent");
  await fails((w) => {
    w.arrangements.placements[0].folder_id = null;
  }, "backup-inconsistent");
  // Arrangement files count towards the document limit (11 documents + 2).
  await fails(() => {}, "backup-capacity-exceeded", { maxDocuments: 12 });
});

// Tags (DG-319): two live documents and two live folders carry tags (one of
// them added out of position order), a deleted document and a folder in the
// Trash carry tags that are not exported.
function withTags(w) {
  const tag = (column, item, label, position) => ({
    [column]: item,
    label,
    position,
    tag_key: label.toLowerCase(),
  });
  w.tags = {
    document_tags: [
      tag("document_id", id(201), "Customer X", 1),
      tag("document_id", id(201), "alpha", 0),
      tag("document_id", id(208), "Draft idea", 0),
      // A deleted document is not in the snapshot.
      tag("document_id", id(299), "Gone", 0),
    ],
    folder_tags: [
      tag("folder_id", id(21), "Ideas", 0),
      tag("folder_id", id(10), "Platform team", 0),
      tag("folder_id", id(10), "EMEA", 1),
      // A folder in the Trash is not in the snapshot.
      tag("folder_id", id(77), "Binned", 0),
    ],
  };
  return w;
}

test("the tags of every exported document and folder export as one deterministic file, listed in the manifest", async () => {
  const run = async (w) => {
    const files = new Map();
    const exported = await createBackupExportServices({
      store: fakeStore(w),
      tenantId: tenant,
      idFactory: () => id(500),
    }).exportBackup({ writer: capture(files) });
    return { files, exported };
  };
  const w = withTags(world());
  const a = await run(w);
  const shuffled = withTags(world());
  for (const list of Object.values(shuffled.tags)) list.reverse();
  const b = await run(shuffled);
  const verified = a.files.get("<verify>");
  a.files.delete("<verify>");
  b.files.delete("<verify>");
  assert.deepEqual([...a.files.keys()].sort(), [...b.files.keys()].sort());
  for (const [path, bytes] of a.files)
    assert.ok(bytes.equals(b.files.get(path)), `${path} differs`);
  assert.deepEqual(
    [...a.files.keys()].filter((p) => p.startsWith("tags/")),
    ["tags/tags.json"],
  );
  const text = a.files.get("tags/tags.json").toString("utf8");
  const file = JSON.parse(text);
  // Labels keep their spelling and stored order; items are sorted by ID.
  assert.deepEqual(file, {
    format: "atlas-backup-tags",
    formatVersion: 1,
    documents: {
      [id(201)]: ["alpha", "Customer X"],
      [id(208)]: ["Draft idea"],
    },
    folders: {
      [id(10)]: ["Platform team", "EMEA"],
      [id(21)]: ["Ideas"],
    },
  });
  assert.deepEqual(Object.keys(file.documents), [id(201), id(208)]);
  assert.deepEqual(Object.keys(file.folders), [id(10), id(21)]);
  assert.equal(text.includes("Gone"), false);
  assert.equal(text.includes("Binned"), false);
  const manifest = JSON.parse(a.files.get(BACKUP_MANIFEST_NAME));
  assert.deepEqual(manifest.tags, {
    scope: {
      documents: "live",
      folders: "live",
      order: "as-stored",
      restore: "documents-only",
    },
    documentCount: 2,
    folderCount: 2,
    tagCount: 6,
    files: [
      {
        path: "tags/tags.json",
        documentCount: 2,
        folderCount: 2,
        tagCount: 6,
        contentHash: sha(a.files.get("tags/tags.json")),
        byteLength: a.files.get("tags/tags.json").byteLength,
      },
    ],
  });
  // The manifest holds no tag text, and the verification and the nightly
  // commit check list exactly the same files.
  assert.equal(a.files.get(BACKUP_MANIFEST_NAME).includes("Customer X"), false);
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  const sum = [...a.files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME)
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(a.exported.totalBytes, sum);
  assert.equal(a.exported.tagFileCount, 1);
  assert.equal(a.exported.documentCount, w.documents.length);

  // More tag rows than one metadata page: every one is read, in its order.
  const many = withTags(world());
  const labels = Array.from({ length: 1100 }, (_, n) => `Tag ${n}`);
  many.tags.document_tags = labels.map((label, position) => ({
    document_id: id(203),
    label,
    position,
    tag_key: label.toLowerCase(),
  }));
  const paged = await run(many);
  assert.deepEqual(JSON.parse(paged.files.get("tags/tags.json")).documents, {
    [id(203)]: labels,
  });
});

test("tag rows of items outside the export and the limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, limits = null) => {
    const w = withTags(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(limits ? { limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
    assert.equal(files.has("tags/tags.json"), false);
  };
  // A tag of a document or folder the snapshot does not export.
  await fails((w) => {
    w.tags.document_tags[3].leak = true;
  }, "backup-inconsistent");
  await fails((w) => {
    w.tags.folder_tags[3].leak = true;
  }, "backup-inconsistent");
  // An empty label, a malformed position, and the same key twice.
  await fails((w) => {
    w.tags.document_tags[0].label = "";
  }, "backup-inconsistent");
  await fails((w) => {
    w.tags.folder_tags[0].position = -1;
  }, "backup-inconsistent");
  await fails((w) => {
    w.tags.document_tags.push({
      document_id: id(201),
      label: "ALPHA",
      position: 2,
      tag_key: "alpha",
    });
  }, "backup-inconsistent");
  // More tag rows than the snapshot may hold.
  await fails((w) => {
    w.tags.folder_tags[0].label = "x".repeat(BACKUP_MAX_TAG_BYTES);
  }, "backup-capacity-exceeded");
  // The tag file counts towards the document limit (11 documents + 1).
  await fails(() => {}, "backup-capacity-exceeded", { maxDocuments: 11 });
});

// Blocks (DG-165, DG-80): document 201 has a chart edited since the text
// was saved (its head is revision 2, the text pins revision 1), a hero at
// its head and pinned, a deleted table the text still pins, and a block it
// does not reference; document 203 has one block. The pin rows of a deleted
// document never reach the export (the statement's join), so none is here.
function withBlocks(w) {
  const rev = (n, yaml) => ({
    revision_id: id(n),
    number: n % 10,
    definition_yaml: yaml,
    content_hash: sha(Buffer.from(yaml, "utf8")),
  });
  const block = (document, blockN, kind, title, head, deleted = false) => ({
    document_id: id(document),
    block_id: id(blockN),
    kind,
    title,
    head_revision_id: id(head),
    deleted,
  });
  const chart1 = rev(601, "chart: bar\ntitle: Revenue\n"),
    chart2 = rev(602, "chart: line\ntitle: Revenue été\n"),
    hero = rev(611, "title: Welcome\n"),
    table = rev(621, "columns: [a]\n"),
    spare = rev(631, "kind: pricing\n"),
    other = rev(641, "columns: [b]\n");
  w.blocks = {
    live: [
      { ...block(201, 600, "chart", "Revenue", 602), ...chart2 },
      { ...block(201, 610, "hero", "Welcome", 611), ...hero },
      { ...block(201, 630, "pricing", "Plans", 631), ...spare },
      { ...block(203, 640, "datatable", "Other", 641), ...other },
    ],
    pinned: [
      { ...block(201, 600, "chart", "Revenue", 602), ...chart1 },
      { ...block(201, 610, "hero", "Welcome", 611), ...hero },
      {
        ...block(201, 620, "datatable", "Old table", 621, true),
        ...table,
      },
    ],
  };
  return w;
}

test("each live document's blocks export as one deterministic file with the revisions its text shows, listed in the manifest", async () => {
  const run = async (w) => {
    const files = new Map();
    const exported = await createBackupExportServices({
      store: fakeStore(w),
      tenantId: tenant,
      idFactory: () => id(500),
    }).exportBackup({ writer: capture(files) });
    return { files, exported };
  };
  const w = withBlocks(world());
  const a = await run(w);
  const shuffled = withBlocks(world());
  for (const list of Object.values(shuffled.blocks)) list.reverse();
  const b = await run(shuffled);
  const verified = a.files.get("<verify>");
  a.files.delete("<verify>");
  b.files.delete("<verify>");
  assert.deepEqual([...a.files.keys()].sort(), [...b.files.keys()].sort());
  for (const [path, bytes] of a.files)
    assert.ok(bytes.equals(b.files.get(path)), `${path} differs`);
  const first = `blocks/${id(201)}.json`,
    second = `blocks/${id(203)}.json`;
  assert.deepEqual(
    [...a.files.keys()].filter((p) => p.startsWith("blocks/")).sort(),
    [first, second],
  );
  const revision = (n, number, yaml) => ({
    revisionId: id(n),
    number,
    contentHash: sha(Buffer.from(yaml, "utf8")),
    definitionYaml: yaml,
  });
  assert.deepEqual(JSON.parse(a.files.get(first)), {
    format: "atlas-backup-blocks",
    formatVersion: 1,
    documentId: id(201),
    revisionId: id(101),
    blocks: [
      {
        blockId: id(600),
        kind: "chart",
        title: "Revenue",
        deleted: false,
        headRevisionId: id(602),
        pinnedRevisionId: id(601),
        revisions: [
          revision(601, 1, "chart: bar\ntitle: Revenue\n"),
          revision(602, 2, "chart: line\ntitle: Revenue été\n"),
        ],
      },
      {
        blockId: id(610),
        kind: "hero",
        title: "Welcome",
        deleted: false,
        headRevisionId: id(611),
        pinnedRevisionId: id(611),
        revisions: [revision(611, 1, "title: Welcome\n")],
      },
      {
        blockId: id(620),
        kind: "datatable",
        title: "Old table",
        deleted: true,
        headRevisionId: id(621),
        pinnedRevisionId: id(621),
        revisions: [revision(621, 1, "columns: [a]\n")],
      },
      {
        blockId: id(630),
        kind: "pricing",
        title: "Plans",
        deleted: false,
        headRevisionId: id(631),
        pinnedRevisionId: null,
        revisions: [revision(631, 1, "kind: pricing\n")],
      },
    ],
  });
  assert.equal(JSON.parse(a.files.get(second)).revisionId, id(103));
  const manifest = JSON.parse(a.files.get(BACKUP_MANIFEST_NAME));
  const descriptor = (path, documentId, blockCount, revisionCount) => ({
    path,
    documentId,
    blockCount,
    revisionCount,
    contentHash: sha(a.files.get(path)),
    byteLength: a.files.get(path).byteLength,
  });
  assert.deepEqual(manifest.blocks, {
    scope: {
      documents: "live",
      blocks: "live-or-pinned-by-current-revision",
      revisions: "current-and-pinned",
      restore: "supported",
    },
    documentCount: 2,
    blockCount: 5,
    revisionCount: 6,
    files: [
      descriptor(first, id(201), 4, 5),
      descriptor(second, id(203), 1, 1),
    ],
  });
  // The manifest holds no definition or title, and the verification and the
  // nightly commit check list exactly the same files.
  const manifestText = a.files.get(BACKUP_MANIFEST_NAME).toString("utf8");
  assert.equal(manifestText.includes("chart: bar"), false);
  assert.equal(manifestText.includes("Old table"), false);
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  const sum = [...a.files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME)
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(a.exported.totalBytes, sum);
  assert.equal(a.exported.blockFileCount, 2);

  // More blocks than one metadata page: every one is read.
  const many = withBlocks(world());
  many.blocks.pinned = [];
  many.blocks.live = Array.from({ length: 1100 }, (_, n) => {
    const yaml = `title: Block ${n}\n`;
    return {
      document_id: id(202),
      block_id: id(10000 + n),
      kind: "hero",
      title: `Block ${n}`,
      head_revision_id: id(20000 + n),
      deleted: false,
      revision_id: id(20000 + n),
      number: 1,
      definition_yaml: yaml,
      content_hash: sha(Buffer.from(yaml, "utf8")),
    };
  });
  const paged = await run(many);
  assert.equal(
    JSON.parse(paged.files.get(`blocks/${id(202)}.json`)).blocks.length,
    1100,
  );
});

test("a block whose text does not match its hash, a block of an unexported document and the limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, limits = null) => {
    const w = withBlocks(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(limits ? { limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
    assert.equal(
      [...files.keys()].some((p) => p.startsWith("blocks/")),
      false,
    );
  };
  // A definition that does not match its stored hash.
  await fails((w) => {
    w.blocks.pinned[0].definition_yaml = "chart: pie\n";
  }, "backup-integrity-failed");
  // A block of a document the snapshot does not export, an unknown kind, a
  // live block the pin calls deleted, a block whose title differs between
  // the two reads.
  await fails((w) => {
    w.blocks.live[0].document_id = id(299);
  }, "backup-inconsistent");
  await fails((w) => {
    w.blocks.live[0].kind = "spreadsheet";
  }, "backup-inconsistent");
  await fails((w) => {
    w.blocks.pinned[1].deleted = true;
  }, "backup-inconsistent");
  await fails((w) => {
    w.blocks.pinned[1].title = "Renamed";
  }, "backup-inconsistent");
  // More definition text than the snapshot may hold.
  await fails((w) => {
    const yaml = "x".repeat(BACKUP_MAX_BLOCK_BYTES);
    Object.assign(w.blocks.live[2], {
      definition_yaml: yaml,
      content_hash: sha(Buffer.from(yaml, "utf8")),
    });
  }, "backup-capacity-exceeded");
  // The two block files count towards the document limit (11 documents + 2).
  await fails(() => {}, "backup-capacity-exceeded", { maxDocuments: 12 });
});

// Publications and proposals (DG-80, owner decision 2026-11-24): document
// 201 is published at its current text (the bytes are already the exported
// document); document 202 was published at an older revision, whose bytes
// export beside the record. Bob proposes a new text for document 203 from
// his draft 205; Ada proposes her component 206 into folder 10 (its display
// metadata was never recorded). Bob asks to publish folder 11.
function withReviews(w) {
  const ada = id(1),
    bob = id(2);
  const older = 'diagram: "1"\ntitle: Doc 2 as published\n',
    proposed = 'diagram: "1"\ntitle: Doc 3 proposed été\n';
  const hashOf = (text) => sha(Buffer.from(text, "utf8"));
  const head = (n) => w.documents.find((d) => d.id === id(n));
  const publication = (n, extra) => ({
    document_id: id(n),
    id: id(700 + n),
    number: "1",
    revision_document_id: id(n),
    revision_id: head(n).headRevisionId,
    proposal_id: id(710 + n),
    author_id: ada,
    approver_id: bob,
    renderer_version: "renderer-1",
    created_at: new Date("2026-11-01T10:00:00.000Z"),
    content_hash: head(n).contentHash,
    byte_length: String(head(n).byteLength),
    tenant_id: tenant,
    display_status: "recorded",
    title: `Published ${n}`,
    display_kind: "diagram",
    decision_comment: "Looks right",
    decision_at: new Date("2026-11-01T09:59:00.000Z"),
    ...extra,
  });
  const dependency = (publication, reference, n) => ({
    publication_id: id(publication),
    reference,
    kind: "diagram",
    document_id: id(n),
    revision_id: head(n).headRevisionId,
    content_hash: head(n).contentHash,
    hash_meaning: "yaml-bytes",
    source_publication_id: null,
    source_target_document_id: null,
  });
  w.reviews = {
    publications: [
      publication(201),
      publication(202, {
        number: "3",
        revision_id: id(752),
        content_hash: hashOf(older),
        byte_length: String(Buffer.byteLength(older)),
      }),
    ],
    dependencies: [
      dependency(902, "parts/ingest", 203),
      dependency(902, "overview", 201),
    ],
    proposals: [
      {
        id: id(720),
        target_document_id: id(203),
        target_folder_id: null,
        submitted_document_id: id(205),
        revision_id: id(721),
        expected_publication_id: null,
        resealed_revision_id: null,
        redraw_design: "corporate",
        author_id: bob,
        created_at: new Date("2026-11-02T08:00:00.000Z"),
        document_kind: "diagram",
        content_hash: hashOf(proposed),
        byte_length: String(Buffer.byteLength(proposed)),
        tenant_id: tenant,
        display_status: "recorded",
        submitted_title: "Ingest, revised",
        submitted_kind: "diagram",
        submission_summary: "Adds the queue",
      },
      {
        id: id(730),
        target_document_id: null,
        target_folder_id: id(10),
        submitted_document_id: id(206),
        revision_id: id(106),
        expected_publication_id: null,
        resealed_revision_id: null,
        redraw_design: null,
        author_id: ada,
        created_at: new Date("2026-11-03T08:00:00.000Z"),
        document_kind: "component",
        content_hash: head(206).contentHash,
        byte_length: String(head(206).byteLength),
        tenant_id: tenant,
        display_status: "unavailable",
        submitted_title: null,
        submitted_kind: "component",
        submission_summary: null,
      },
    ],
    requests: [
      {
        id: id(740),
        tenant_id: tenant,
        mode: "request",
        status: "submitted",
        requester_id: bob,
        source_folder_id: id(11),
        destination_folder_id: id(12),
        public_folder_id: id(741),
        summary: "Publish the lake",
        created_at: new Date("2026-11-04T08:00:00.000Z"),
      },
    ],
    requestFolders: [
      {
        folder_publication_id: id(740),
        source_folder_id: id(11),
        public_folder_id: id(741),
        public_parent_id: id(12),
        action: "create",
        name: "Data/Lake",
        depth: 0,
      },
    ],
    requestItems: [1, 0].map((position) => ({
      folder_publication_id: id(740),
      position,
      source_document_id: id(203 + position),
      source_revision_id: id(103 + position),
      source_folder_id: id(11),
      public_document_id: id(750 + position),
      action: "create",
      kind: "diagram",
      title: `Lake ${position}`,
      content_hash: head(203 + position).contentHash,
    })),
    revisions: new Map([
      [id(752), { documentId: id(202), bytes: older }],
      [id(721), { documentId: id(205), bytes: proposed }],
    ]),
  };
  return w;
}
const REVIEW_PATH = /^(publications|proposals|folder-publications)\//;

test("current publications, open proposals and open folder publication requests export as deterministic files with their exact bytes, listed in the manifest", async () => {
  const run = async (w) => {
    const files = new Map();
    const exported = await createBackupExportServices({
      store: fakeStore(w),
      tenantId: tenant,
      idFactory: () => id(500),
    }).exportBackup({ writer: capture(files) });
    return { files, exported };
  };
  const a = await run(withReviews(world()));
  const shuffled = withReviews(world());
  for (const list of Object.values(shuffled.reviews))
    if (Array.isArray(list)) list.reverse();
  const b = await run(shuffled);
  const verified = a.files.get("<verify>");
  a.files.delete("<verify>");
  b.files.delete("<verify>");
  assert.deepEqual([...a.files.keys()].sort(), [...b.files.keys()].sort());
  for (const [path, bytes] of a.files)
    assert.ok(bytes.equals(b.files.get(path)), `${path} differs`);
  assert.deepEqual(
    [...a.files.keys()].filter((p) => REVIEW_PATH.test(p)).sort(),
    [
      `folder-publications/${id(740)}.json`,
      `proposals/${id(720)}.json`,
      `proposals/${id(720)}.yaml`,
      `proposals/${id(730)}.json`,
      `publications/${id(201)}.json`,
      `publications/${id(202)}.json`,
      `publications/${id(202)}.yaml`,
    ],
  );
  const manifest = JSON.parse(a.files.get(BACKUP_MANIFEST_NAME));
  const itemPath = (documentId) =>
    manifest.items.find((i) => i.documentId === documentId).path;
  const json = (path) => JSON.parse(a.files.get(path));
  const fileOf = (path) => ({
    contentHash: sha(a.files.get(path)),
    byteLength: a.files.get(path).byteLength,
  });
  const heads = new Map(world().documents.map((d) => [d.id, d]));
  // The exact older published bytes beside the record; the current ones
  // are the exported document already.
  assert.equal(
    a.files.get(`publications/${id(202)}.yaml`).toString("utf8"),
    'diagram: "1"\ntitle: Doc 2 as published\n',
  );
  assert.deepEqual(json(`publications/${id(201)}.json`).revision, {
    documentId: id(201),
    revisionId: id(101),
    contentHash: heads.get(id(201)).contentHash,
    byteLength: heads.get(id(201)).byteLength,
    bytesPath: itemPath(id(201)),
  });
  const dependency = (reference, n) => ({
    reference,
    kind: "diagram",
    documentId: id(n),
    revisionId: heads.get(id(n)).headRevisionId,
    contentHash: heads.get(id(n)).contentHash,
    hashMeaning: "yaml-bytes",
    sourcePublicationId: null,
    sourceTargetDocumentId: null,
  });
  assert.deepEqual(json(`publications/${id(202)}.json`), {
    format: "atlas-backup-publication",
    formatVersion: 1,
    documentId: id(202),
    publicationId: id(902),
    number: 3,
    proposalId: id(912),
    author: { id: id(1), displayName: "Ada Lovelace" },
    approver: { id: id(2), displayName: "Bob" },
    rendererVersion: "renderer-1",
    createdAt: "2026-11-01T10:00:00.000Z",
    title: "Published 202",
    kind: "diagram",
    approval: {
      comment: "Looks right",
      decidedAt: "2026-11-01T09:59:00.000Z",
    },
    revision: {
      documentId: id(202),
      revisionId: id(752),
      ...fileOf(`publications/${id(202)}.yaml`),
      bytesPath: `publications/${id(202)}.yaml`,
    },
    dependencies: [
      dependency("overview", 201),
      dependency("parts/ingest", 203),
    ],
  });
  assert.equal(
    a.files.get(`proposals/${id(720)}.yaml`).toString("utf8"),
    'diagram: "1"\ntitle: Doc 3 proposed été\n',
  );
  assert.deepEqual(json(`proposals/${id(720)}.json`), {
    format: "atlas-backup-proposal",
    formatVersion: 1,
    proposalId: id(720),
    targetDocumentId: id(203),
    targetFolderId: null,
    expectedPublicationId: null,
    resealedRevisionId: null,
    redrawDesign: "corporate",
    author: { id: id(2), displayName: "Bob" },
    createdAt: "2026-11-02T08:00:00.000Z",
    title: "Ingest, revised",
    kind: "diagram",
    summary: "Adds the queue",
    revision: {
      documentId: id(205),
      revisionId: id(721),
      ...fileOf(`proposals/${id(720)}.yaml`),
      bytesPath: `proposals/${id(720)}.yaml`,
    },
  });
  // A folder proposal whose submitted text is an exported document, and
  // whose display metadata was never recorded.
  const folderProposal = json(`proposals/${id(730)}.json`);
  assert.equal(folderProposal.targetDocumentId, null);
  assert.equal(folderProposal.targetFolderId, id(10));
  assert.equal(folderProposal.title, null);
  assert.equal(folderProposal.summary, null);
  assert.equal(folderProposal.kind, "component");
  assert.equal(folderProposal.revision.bytesPath, itemPath(id(206)));
  // A folder publication request: its people by name, no reader list.
  const request = json(`folder-publications/${id(740)}.json`);
  assert.equal(request.format, "atlas-backup-folder-publication");
  assert.deepEqual(request.requester, { id: id(2), displayName: "Bob" });
  assert.equal(Object.hasOwn(request, "requesterId"), false);
  assert.equal(Object.hasOwn(request, "readerIds"), false);
  assert.equal(request.summary, "Publish the lake");
  assert.deepEqual(
    request.items.map((i) => [i.position, i.title, i.sourceDocumentId]),
    [
      [0, "Lake 0", id(203)],
      [1, "Lake 1", id(204)],
    ],
  );
  assert.deepEqual(request.folders, [
    {
      sourceFolderId: id(11),
      publicFolderId: id(741),
      publicParentId: id(12),
      action: "create",
      name: "Data/Lake",
      depth: 0,
    },
  ]);
  // The manifest lists every file by hash, and holds no title, summary,
  // comment or text.
  const descriptor = (path, kind, key) => ({
    path,
    kind,
    ...key,
    ...fileOf(path),
  });
  assert.deepEqual(manifest.reviews, {
    scope: {
      documents: "live",
      publications: "current",
      proposals: "open",
      folderPublications: "open",
      history: "review-history-section",
      permissions: "not-exported",
      restore: "not-supported",
    },
    publicationCount: 2,
    proposalCount: 2,
    folderPublicationCount: 1,
    files: [
      descriptor(`publications/${id(201)}.json`, "publication", {
        documentId: id(201),
      }),
      descriptor(`publications/${id(202)}.json`, "publication", {
        documentId: id(202),
      }),
      descriptor(`proposals/${id(720)}.json`, "proposal", {
        proposalId: id(720),
      }),
      descriptor(`proposals/${id(730)}.json`, "proposal", {
        proposalId: id(730),
      }),
      descriptor(`folder-publications/${id(740)}.json`, "folder-publication", {
        folderPublicationId: id(740),
      }),
    ],
    revisionFiles: [
      {
        path: `publications/${id(202)}.yaml`,
        documentId: id(202),
        revisionId: id(752),
        ...fileOf(`publications/${id(202)}.yaml`),
      },
      {
        path: `proposals/${id(720)}.yaml`,
        documentId: id(205),
        revisionId: id(721),
        ...fileOf(`proposals/${id(720)}.yaml`),
      },
    ],
  });
  assert.equal(manifest.scope.publications, "every-publication");
  assert.equal(manifest.scope.proposals, "every-state");
  const manifestText = a.files.get(BACKUP_MANIFEST_NAME).toString("utf8");
  for (const text of [
    "Published 202",
    "Looks right",
    "Adds the queue",
    "Publish the lake",
    "Lake 0",
    "Doc 2 as published",
  ])
    assert.equal(manifestText.includes(text), false, text);
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  const sum = [...a.files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME)
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(a.exported.totalBytes, sum);
  assert.equal(a.exported.reviewFileCount, 7);

  // More dependencies than one metadata page: every one is read.
  const many = withReviews(world());
  many.reviews.dependencies = Array.from({ length: 1100 }, (_, n) => ({
    ...many.reviews.dependencies[0],
    reference: `part-${String(n).padStart(4, "0")}`,
  }));
  const paged = await run(many);
  assert.equal(
    JSON.parse(paged.files.get(`publications/${id(202)}.json`)).dependencies
      .length,
    1100,
  );
});

test("review rows outside the export, other tenants, changed bytes and the limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, options = {}) => {
    const w = withReviews(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w, options.store),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(options.limits ? { limits: options.limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
  };
  // Published bytes that no longer match their hash, or are missing.
  await fails(() => {}, "backup-integrity-failed", {
    store: {
      tamper: (rid, bytes) =>
        rid === id(752) ? Buffer.concat([bytes, Buffer.from("x")]) : null,
    },
  });
  await fails((w) => {
    w.reviews.revisions.delete(id(721));
  }, "backup-inconsistent");
  // Bytes of another document than the record names.
  await fails((w) => {
    w.reviews.revisions.get(id(721)).documentId = id(204);
  }, "backup-inconsistent");
  // A publication of a document the snapshot does not export, a dependency
  // of a publication it does not read, a proposal on a target outside it, a
  // proposal with two targets, a request of an unexported folder, a
  // captured document of a request it does not read.
  await fails((w) => {
    w.reviews.publications[0].document_id = id(299);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.dependencies[0].publication_id = id(999);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.proposals[0].target_document_id = id(299);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.proposals[1].target_folder_id = id(99);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.proposals[0].target_folder_id = id(10);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.requests[0].source_folder_id = id(99);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.requestItems[0].folder_publication_id = id(999);
  }, "backup-inconsistent");
  // Rows of another tenant, and a person of another tenant.
  await fails((w) => {
    w.reviews.requests[0].tenant_id = id(99);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.publications[1].tenant_id = id(99);
  }, "backup-inconsistent");
  await fails((w) => {
    w.reviews.proposals[0].author_id = id(4);
  }, "backup-inconsistent");
  // More title and summary text than the snapshot may hold.
  await fails((w) => {
    w.reviews.proposals[0].submission_summary = "x".repeat(
      BACKUP_MAX_REVIEW_BYTES,
    );
  }, "backup-capacity-exceeded");
  // The seven review files count towards the document limit (11 + 7).
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: { maxDocuments: 17 },
  });
});

test("comment pictures, people and limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, options = {}) => {
    const w = withComments(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w, options),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(options.limits ? { limits: options.limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
  };
  // Picture bytes that do not match the snapshot's hash.
  await fails(() => {}, "backup-integrity-failed", {
    tamper: (key, bytes) =>
      key === "objects/comment-800" ? Buffer.concat([bytes, bytes]) : null,
  });
  // A picture of another document, an unknown picture type, a missing
  // picture row, and a commenter of another tenant.
  await fails((w) => {
    w.comments.pictures[0].document_id = id(202);
  }, "backup-inconsistent");
  await fails((w) => {
    w.comments.pictures[0].content_type = "image/gif";
  }, "backup-inconsistent");
  await fails((w) => {
    w.comments.pictures = [];
  }, "backup-inconsistent");
  await fails((w) => {
    w.comments.entries[0].author_id = w.stranger;
  }, "backup-inconsistent");
  // A thread of a document outside the exported set.
  await fails((w) => {
    w.comments.threads[0].document_id = id(299);
  }, "backup-inconsistent");
  // Comment files count towards the document limit (11 documents + 4).
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: { maxDocuments: 14 },
  });
});

test("the backup CLI writer stores comment files and pictures in their directories and verifies them", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-backup-comments-"));
  try {
    const out = join(base, "out");
    const writer = createBackupWriter(out, base);
    await createBackupExportServices({
      store: fakeStore(withComments(world())),
      tenantId: tenant,
      idFactory: () => id(500),
    }).exportBackup({ writer });
    const names = await readdir(join(out, "comments"));
    assert.deepEqual(names.sort(), [
      `${id(201)}.json`,
      `${id(205)}.json`,
      "people.json",
      "pictures",
    ]);
    const picture = await readFile(
      join(out, "comments", "pictures", `${id(800)}.png`),
    );
    assert.equal(picture.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// Document images (DG-151, owner decision 2026-11-02): Doc 1 links a PNG and
// an SVG; Bob's Notes link the same PNG, so it is written once for each.
function withImages(w) {
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    Buffer.from("document image bytes"),
  ]);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
  const image = (revision, asset, bytes, contentType, objectKey) => ({
    revision_id: revision,
    asset_id: asset,
    object_key: objectKey,
    content_type: contentType,
    content_hash: sha(bytes),
    byte_length: String(bytes.byteLength),
    bytes,
  });
  w.images = [
    image(id(101), id(900), png, "image/png", "image/doc-900"),
    image(id(101), id(901), svg, "image/svg+xml", "image/doc-901"),
    image(id(110), id(900), png, "image/png", "image/doc-900"),
  ];
  return w;
}

test("images every exported head links export under document-images/, listed in the manifest", async () => {
  const run = async (w) => {
    const files = new Map();
    const store = fakeStore(w);
    const exported = await createBackupExportServices({
      store,
      tenantId: tenant,
      idFactory: () => id(500),
    }).exportBackup({ writer: capture(files) });
    return { files, exported, calls: store.calls };
  };
  const a = await run(withImages(world()));
  // Row order from the database does not change a single byte.
  const shuffled = withImages(world());
  shuffled.images.reverse();
  const b = await run(shuffled);
  const verified = a.files.get("<verify>");
  a.files.delete("<verify>");
  b.files.delete("<verify>");
  assert.deepEqual([...a.files.keys()].sort(), [...b.files.keys()].sort());
  for (const [path, bytes] of a.files)
    assert.ok(bytes.equals(b.files.get(path)), `${path} differs`);
  const imagePaths = [...a.files.keys()]
    .filter((p) => p.startsWith("document-images/"))
    .sort();
  assert.deepEqual(imagePaths, [
    `document-images/${id(201)}/${id(900)}.png`,
    `document-images/${id(201)}/${id(901)}.svg`,
    `document-images/${id(210)}/${id(900)}.png`,
  ]);
  const w = withImages(world());
  for (const [path, image] of [
    [imagePaths[0], w.images[0]],
    [imagePaths[1], w.images[1]],
    [imagePaths[2], w.images[0]],
  ])
    assert.ok(a.files.get(path).equals(image.bytes), path);
  // The bytes come after the snapshot, each stored image fetched once.
  assert.deepEqual(
    a.calls.filter((c) => c[0] === "pictures"),
    [["pictures", 2]],
  );
  const manifest = JSON.parse(a.files.get(BACKUP_MANIFEST_NAME));
  assert.equal(manifest.scope.assets, "head-revision-images");
  assert.deepEqual(manifest.documentImages.scope, BACKUP_DOCUMENT_IMAGES_SCOPE);
  assert.equal(manifest.documentImages.documentCount, 2);
  assert.equal(manifest.documentImages.imageCount, 3);
  // Each image names its document and that document's exported text.
  const textOf = new Map(manifest.items.map((i) => [i.documentId, i.path]));
  for (const f of manifest.documentImages.files) {
    assert.equal(f.documentPath, textOf.get(f.documentId));
    assert.equal(sha(a.files.get(f.path)), f.contentHash);
    assert.equal(a.files.get(f.path).byteLength, f.byteLength);
    assert.equal(Object.hasOwn(f, "objectKey"), false);
  }
  assert.equal(a.files.get(BACKUP_MANIFEST_NAME).includes("image/doc-"), false);
  // Readers of a stored backup list the same files the writer verified.
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  const sum = [...a.files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME)
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(a.exported.totalBytes, sum);
  assert.equal(a.exported.documentImageCount, 3);
});

test("document image rows, bytes and limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, options = {}) => {
    const w = withImages(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w, options),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(options.limits ? { limits: options.limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
  };
  // Image bytes that do not match the snapshot's hash.
  await fails(() => {}, "backup-integrity-failed", {
    tamper: (key, bytes) =>
      key === "image/doc-901" ? Buffer.concat([bytes, bytes]) : null,
  });
  // A link of a revision that is no exported head, an unknown image type,
  // a corrupt hash and missing bytes.
  await fails((w) => {
    w.images[1].revision_id = id(199);
    w.images[1].anyRevision = true;
  }, "backup-inconsistent");
  await fails((w) => {
    w.images[1].content_type = "image/gif";
  }, "backup-inconsistent");
  await fails((w) => {
    w.images[1].content_hash = "sha256:nope";
  }, "backup-inconsistent");
  await fails((w) => {
    w.images[1].noBytes = true;
  }, "backup-inconsistent");
  // Image files count towards the document limit (11 documents + 3) and the
  // byte limit.
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: { maxDocuments: 13 },
  });
  const w = world();
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: {
      maxTotalBytes: w.documents.reduce((n, d) => n + d.byteLength, 0) + 10,
    },
  });
});

test("the backup CLI writer stores document images in one directory per document and verifies them", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-backup-images-"));
  try {
    const out = join(base, "out");
    await createBackupExportServices({
      store: fakeStore(withImages(world())),
      tenantId: tenant,
      idFactory: () => id(500),
    }).exportBackup({ writer: createBackupWriter(out, base) });
    assert.deepEqual((await readdir(join(out, "document-images"))).sort(), [
      id(201),
      id(210),
    ]);
    const image = await readFile(
      join(out, "document-images", id(210), `${id(900)}.png`),
    );
    assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

// Theme pictures (DG-328, lead decision 2026-11-19): every picture of the
// theme artwork store and the frozen DG-178 pictures, once per hash.
const hex = (b) => createHash("sha256").update(b).digest("hex");
function withThemeArtwork(w) {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
  );
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    Buffer.from("theme picture bytes"),
  ]);
  const frozen = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
  const row = (bytes, type, extra = {}) => ({
    hash: hex(bytes),
    type,
    bytes,
    ...extra,
  });
  w.themeArtwork = {
    "theme-artwork": [
      row(svg, "image/svg+xml"),
      row(png, "image/png"),
      // Another tenant's picture never reaches this backup.
      row(Buffer.from("<svg>other tenant</svg>"), "image/svg+xml", {
        tenantId: "44444444-4444-4444-8444-444444444444",
      }),
    ],
    // The same picture in the store and in the frozen table is written once.
    "design-art": [row(svg, "image/svg+xml"), row(frozen, "image/svg+xml")],
    "design-pieces": [row(frozen, "image/svg+xml")],
  };
  return { w, svg, png, frozen };
}

test("theme pictures plan once per hash, in path order, first store first", () => {
  assert.equal(planThemeArtwork({ pictures: [] }), null);
  const a = "a".repeat(64),
    b = "b".repeat(64);
  const plan = planThemeArtwork({
    pictures: [
      {
        source: "design-pieces",
        hash: b,
        contentType: "image/svg+xml",
        byteLength: 4,
      },
      {
        source: "theme-artwork",
        hash: b,
        contentType: "image/png",
        byteLength: 4,
      },
      {
        source: "design-art",
        hash: a,
        contentType: "image/svg+xml",
        byteLength: 3,
      },
    ],
  });
  assert.deepEqual(plan.files, [
    {
      path: `theme-artwork/${a}.svg`,
      hash: a,
      contentType: "image/svg+xml",
      contentHash: `sha256:${a}`,
      byteLength: 3,
      sources: ["design-art"],
    },
    {
      path: `theme-artwork/${b}.png`,
      hash: b,
      contentType: "image/png",
      contentHash: `sha256:${b}`,
      byteLength: 4,
      sources: ["theme-artwork", "design-pieces"],
    },
  ]);
  // One hash with two lengths, or an unknown store, is inconsistent.
  assert.throws(
    () =>
      planThemeArtwork({
        pictures: [
          {
            source: "theme-artwork",
            hash: a,
            contentType: "image/png",
            byteLength: 4,
          },
          {
            source: "design-art",
            hash: a,
            contentType: "image/png",
            byteLength: 5,
          },
        ],
      }),
    code("backup-inconsistent"),
  );
  assert.throws(
    () =>
      planThemeArtwork({
        pictures: [
          {
            source: "elsewhere",
            hash: a,
            contentType: "image/png",
            byteLength: 4,
          },
        ],
      }),
    code("backup-inconsistent"),
  );
});

test("theme pictures export under theme-artwork/ with their exact bytes, listed in the manifest", async () => {
  const { w, svg, png, frozen } = withThemeArtwork(world());
  const files = new Map();
  const store = fakeStore(w);
  const exported = await createBackupExportServices({
    store,
    tenantId: tenant,
    idFactory: () => id(500),
  }).exportBackup({ writer: capture(files) });
  const verified = files.get("<verify>");
  const paths = [...files.keys()]
    .filter((p) => p.startsWith("theme-artwork/"))
    .sort();
  const expected = [
    [svg, "svg"],
    [png, "png"],
    [frozen, "svg"],
  ]
    .map(([bytes, ext]) => [`theme-artwork/${hex(bytes)}.${ext}`, bytes])
    .sort(([x], [y]) => (x < y ? -1 : 1));
  assert.deepEqual(
    paths,
    expected.map(([p]) => p),
  );
  for (const [path, bytes] of expected)
    assert.ok(files.get(path).equals(bytes), path);
  // Each hash is fetched once, from the first store that lists it.
  assert.deepEqual(
    store.calls.filter((c) => c[0] === "theme-artwork"),
    [
      ["theme-artwork", "theme-artwork", 2],
      ["theme-artwork", "design-art", 1],
    ],
  );
  const manifest = JSON.parse(files.get(BACKUP_MANIFEST_NAME));
  assert.deepEqual(manifest.themeArtwork.scope, BACKUP_THEME_ARTWORK_SCOPE);
  assert.equal(manifest.themeArtwork.scope.restore, "supported");
  assert.equal(manifest.themeArtwork.imageCount, 3);
  for (const f of manifest.themeArtwork.files) {
    assert.equal(sha(files.get(f.path)), f.contentHash);
    assert.equal(files.get(f.path).byteLength, f.byteLength);
  }
  assert.deepEqual(
    manifest.themeArtwork.files.find((f) => f.contentHash === sha(svg)).sources,
    ["theme-artwork", "design-art"],
  );
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  const sum = [...files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME && p !== "<verify>")
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(exported.totalBytes, sum);
  assert.equal(exported.themeArtworkCount, 3);
  // Without theme pictures the manifest has no section.
  const bare = new Map();
  const plain = await createBackupExportServices({
    store: fakeStore(world()),
    tenantId: tenant,
    idFactory: () => id(500),
  }).exportBackup({ writer: capture(bare) });
  assert.equal(
    Object.hasOwn(JSON.parse(bare.get(BACKUP_MANIFEST_NAME)), "themeArtwork"),
    false,
  );
  assert.equal(Object.hasOwn(plain, "themeArtworkCount"), false);
});

test("theme picture rows, bytes and limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, options = {}) => {
    const { w } = withThemeArtwork(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w, options),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(options.limits ? { limits: options.limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
  };
  const { png } = withThemeArtwork(world());
  await fails(() => {}, "backup-integrity-failed", {
    tamper: (hash, bytes) =>
      hash === hex(png) ? Buffer.concat([bytes, bytes]) : null,
  });
  await fails((w) => {
    w.themeArtwork["theme-artwork"][1].noBytes = true;
  }, "backup-inconsistent");
  await fails((w) => {
    w.themeArtwork["design-art"][1].type = "image/gif";
  }, "backup-inconsistent");
  await fails((w) => {
    w.themeArtwork["design-pieces"][0].hash = "nope";
  }, "backup-inconsistent");
  // Theme pictures count towards the document limit (11 documents + 3) and
  // the byte limit.
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: { maxDocuments: 13 },
  });
  const w = world();
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: {
      maxTotalBytes: w.documents.reduce((n, d) => n + d.byteLength, 0) + 10,
    },
  });
});

// Theme fonts (DG-549, as the theme pictures above): every font file of the
// theme font store, once per hash, with its media type.
function withThemeFonts(w) {
  const woff2 = woff2Font("backup");
  const ttf = ttfFont("backup");
  const otf = otfFont("backup");
  const row = (bytes, type, extra = {}) => ({
    hash: hex(bytes),
    type,
    bytes,
    ...extra,
  });
  w.themeFonts = [
    row(woff2, "font/woff2"),
    row(ttf, "font/ttf"),
    row(otf, "font/otf"),
    // Another tenant's font never reaches this backup.
    row(woff2Font("other tenant"), "font/woff2", {
      tenantId: "44444444-4444-4444-8444-444444444444",
    }),
  ];
  return { w, woff2, ttf, otf };
}

test("theme fonts plan once per hash, in path order, with their format as extension", () => {
  assert.equal(planThemeFonts({ fonts: [] }), null);
  assert.equal(planThemeFonts({}), null);
  const a = "a".repeat(64),
    b = "b".repeat(64);
  const plan = planThemeFonts({
    fonts: [
      { hash: b, contentType: "font/ttf", byteLength: 4 },
      { hash: a, contentType: "font/woff2", byteLength: 3 },
    ],
  });
  assert.deepEqual(plan.files, [
    {
      path: `theme-fonts/${a}.woff2`,
      hash: a,
      contentType: "font/woff2",
      contentHash: `sha256:${a}`,
      byteLength: 3,
    },
    {
      path: `theme-fonts/${b}.ttf`,
      hash: b,
      contentType: "font/ttf",
      contentHash: `sha256:${b}`,
      byteLength: 4,
    },
  ]);
  // A hash listed twice, or a media type no theme font has, is inconsistent.
  assert.throws(
    () =>
      planThemeFonts({
        fonts: [
          { hash: a, contentType: "font/ttf", byteLength: 4 },
          { hash: a, contentType: "font/ttf", byteLength: 4 },
        ],
      }),
    code("backup-inconsistent"),
  );
  assert.throws(
    () =>
      planThemeFonts({
        fonts: [{ hash: a, contentType: "font/woff", byteLength: 4 }],
      }),
    code("backup-inconsistent"),
  );
});

test("theme fonts export under theme-fonts/ with their exact bytes, listed in the manifest", async () => {
  const { w, woff2, ttf, otf } = withThemeFonts(world());
  const files = new Map();
  const store = fakeStore(w);
  const exported = await createBackupExportServices({
    store,
    tenantId: tenant,
    idFactory: () => id(500),
  }).exportBackup({ writer: capture(files) });
  const verified = files.get("<verify>");
  const expected = [
    [woff2, "woff2", "font/woff2"],
    [ttf, "ttf", "font/ttf"],
    [otf, "otf", "font/otf"],
  ]
    .map(([bytes, ext, type]) => [
      `theme-fonts/${hex(bytes)}.${ext}`,
      bytes,
      type,
    ])
    .sort(([x], [y]) => (x < y ? -1 : 1));
  assert.deepEqual(
    [...files.keys()].filter((p) => p.startsWith("theme-fonts/")).sort(),
    expected.map(([p]) => p),
  );
  for (const [path, bytes] of expected)
    assert.ok(files.get(path).equals(bytes), path);
  // The bytes are fetched once, in one page.
  assert.deepEqual(
    store.calls.filter((c) => c[0] === "theme-fonts"),
    [["theme-fonts", 3]],
  );
  const manifest = JSON.parse(files.get(BACKUP_MANIFEST_NAME));
  assert.deepEqual(manifest.themeFonts.scope, BACKUP_THEME_FONTS_SCOPE);
  assert.equal(manifest.themeFonts.scope.restore, "supported");
  assert.equal(manifest.themeFonts.fontCount, 3);
  assert.deepEqual(
    manifest.themeFonts.files.map((f) => [f.path, f.contentType]),
    expected.map(([p, , type]) => [p, type]),
  );
  for (const f of manifest.themeFonts.files) {
    assert.equal(sha(files.get(f.path)), f.contentHash);
    assert.equal(files.get(f.path).byteLength, f.byteLength);
  }
  assert.deepEqual(
    backupManifestFiles(manifest).sort((x, y) => (x.path < y.path ? -1 : 1)),
    verified.documents
      .map((d) => ({ path: d.path, contentHash: d.contentHash }))
      .sort((x, y) => (x.path < y.path ? -1 : 1)),
  );
  const sum = [...files]
    .filter(([p]) => p !== BACKUP_MANIFEST_NAME && p !== "<verify>")
    .reduce((n, [, bytes]) => n + bytes.byteLength, 0);
  assert.equal(manifest.totalBytes, sum);
  assert.equal(exported.totalBytes, sum);
  assert.equal(exported.themeFontCount, 3);
  // Without theme fonts the manifest has no section.
  const bare = new Map();
  const plain = await createBackupExportServices({
    store: fakeStore(world()),
    tenantId: tenant,
    idFactory: () => id(500),
  }).exportBackup({ writer: capture(bare) });
  assert.equal(
    Object.hasOwn(JSON.parse(bare.get(BACKUP_MANIFEST_NAME)), "themeFonts"),
    false,
  );
  assert.equal(Object.hasOwn(plain, "themeFontCount"), false);
});

test("theme font rows, bytes and limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, options = {}) => {
    const { w } = withThemeFonts(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w, options),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(options.limits ? { limits: options.limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
  };
  const { ttf } = withThemeFonts(world());
  // Bytes that no longer match their hash are refused, as tampered artwork.
  await fails(() => {}, "backup-integrity-failed", {
    tamper: (hash, bytes) =>
      hash === hex(ttf) ? Buffer.concat([bytes, bytes]) : null,
  });
  await fails(() => {}, "backup-integrity-failed", {
    tamper: (hash, bytes) => {
      if (hash !== hex(ttf)) return null;
      const changed = Buffer.from(bytes);
      changed[changed.length - 1] ^= 1;
      return changed;
    },
  });
  await fails((w) => {
    w.themeFonts[1].noBytes = true;
  }, "backup-inconsistent");
  await fails((w) => {
    w.themeFonts[0].type = "font/woff";
  }, "backup-inconsistent");
  await fails((w) => {
    w.themeFonts[2].hash = "nope";
  }, "backup-inconsistent");
  // Theme fonts count towards the document limit (11 documents + 3) and the
  // byte limit.
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: { maxDocuments: 13 },
  });
  const w = world();
  await fails(() => {}, "backup-capacity-exceeded", {
    limits: {
      maxTotalBytes: w.documents.reduce((n, d) => n + d.byteLength, 0) + 10,
    },
  });
});

test("a chart that belongs to a document names it in the manifest (DG-574)", () => {
  const w = world();
  const [note, chart, library] = ["doc", "chart", "chart"].map((kind, n) => ({
    ...w.documents[0],
    id: id(260 + n),
    headRevisionId: id(160 + n),
    title: `Part ${n}`,
    kind,
  }));
  const plan = (documents) => planBackup({ tenantId: tenant, ...w, documents });
  const own = { ...chart, parentDocumentId: note.id };
  const items = plan([...w.documents, own, note, library]).items;
  assert.deepEqual(
    items
      .filter((i) => Object.hasOwn(i, "parentDocumentId"))
      .map((i) => [i.documentId, i.parentDocumentId, i.folderId]),
    [[chart.id, note.id, note.folderId]],
  );
  // DG-593: a chart's table is in the backup too, under its chart.
  const table = { ...library, kind: "table", parentDocumentId: chart.id };
  assert.deepEqual(
    plan([table, own, note])
      .items.filter((i) => Object.hasOwn(i, "parentDocumentId"))
      .map((i) => [i.documentId, i.parentDocumentId])
      .sort(),
    [
      [chart.id, note.id],
      [table.id, chart.id],
    ].sort(),
  );
  for (const documents of [
    [table],
    [table, { ...own, folderId: id(11) }, note],
    [{ ...table, kind: "doc" }, own, note],
    [own],
    [own, { ...note, kind: "diagram" }],
    [own, { ...note, folderId: id(11) }],
    [{ ...own, kind: "doc" }, note],
  ])
    assert.throws(() => plan(documents), code("backup-inconsistent"));
});

// The review history and content details of DG-572: one document published
// twice with a rejected and an open proposal, a proposal of a new document
// that was withdrawn, a folder request that was rejected, and the details of
// the same document. `bodies` holds the bytes of every text and file.
function withHistory(w) {
  const [ada, bob] = [w.ada, w.bob];
  const head = (n) => w.documents.find((d) => d.id === id(n));
  const at = (n) =>
    new Date(`2026-11-${String(n).padStart(2, "0")}T10:00:00.000Z`);
  const bodies = {
    revision: new Map(),
    block: new Map(),
    asset: new Map(),
    part: new Map(),
    "catalog-image": new Map(),
    "catalog-text-before": new Map(),
    "catalog-text-after": new Map(),
  };
  const revisions = [];
  const revision = (rid, documentId, text, extra) => {
    const bytes = Buffer.from(text, "utf8");
    bodies.revision.set(rid, bytes);
    revisions.push({
      id: rid,
      document_id: documentId,
      actor_id: bob,
      content_hash: sha(bytes),
      byte_length: String(bytes.byteLength),
      kind: "diagram",
      created_at: at(1),
      summary: null,
      revision_kind: "edit",
      schema_version: "1",
      renderer_version: "renderer-1",
      valid: true,
      diagnostics: [],
      review_target_id: documentId,
      review_base_publication_id: null,
      ...extra,
    });
  };
  revision(id(801), id(201), "diagram: first published\n");
  revision(id(101), id(201), w.bytes.get(id(101)).toString("utf8"));
  revision(id(811), id(205), "diagram: first proposed\n");
  revision(id(812), id(205), "diagram: second proposed\n", {
    summary: "Adds the pump",
    revision_kind: "mcp",
    review_target_id: id(201),
    review_base_publication_id: id(821),
  });
  revision(id(813), id(205), "diagram: rejected\n");
  revision(id(814), id(205), "diagram: still open\n");
  revision(id(106), id(206), w.bytes.get(id(106)).toString("utf8"), {
    kind: "component",
  });
  revision(id(103), id(203), w.bytes.get(id(103)).toString("utf8"));
  // Only pinned: 815 by the published 801, 816 by 815, 817 as the basis of an
  // override, 818 as the source of a catalog part.
  revision(id(815), id(207), "diagram: pinned\n");
  revision(id(816), id(207), "diagram: pinned by the pinned\n");
  revision(id(817), id(203), "diagram: basis\n");
  revision(id(818), id(209), "diagram: parts\n");
  // Only referred to by the conversion of older charts (DG-557): 802 is what a
  // person saved before the current version of 202 was converted, 803 the
  // first version of a chart somebody has changed since, 804 what the pinned
  // 816 was converted from.
  revision(id(802), id(202), "diagram: before the conversion\n");
  revision(id(803), id(208), "diagram: the chart as converted\n");
  revision(id(804), id(207), "diagram: before 816\n");
  const partText = '{"name":"pump"}';
  bodies.part.set(sha(partText), partText);
  const registration = { version: 1, complete: true, slots: [] };
  const pin = (n, reference, documentId, revisionId) => ({
    revision_id: id(n),
    reference,
    kind: "diagram",
    document_id: documentId,
    dependency_revision_id: revisionId,
    content_hash: sha(bodies.revision.get(revisionId)),
    hash_meaning: "yaml-bytes",
    source_publication_id: null,
    source_target_document_id: null,
  });
  const asset = (n, key, type, text) => {
    const bytes = Buffer.from(text, "utf8");
    bodies.asset.set(key, bytes);
    return {
      asset_id: id(n),
      object_key: key,
      content_type: type,
      content_hash: sha(bytes),
      byte_length: String(bytes.byteLength),
    };
  };
  const blockText = Buffer.from("block: earlier\n", "utf8");
  bodies.block.set(id(831), blockText);
  const proposal = (n, extra) => ({
    id: id(n),
    target_document_id: id(201),
    target_folder_id: null,
    created_document_id: null,
    created_revision_id: null,
    publication_document_id: id(201),
    publication_revision_document_id: null,
    publication_revision_id: null,
    submitted_document_id: id(205),
    submitted_revision_id: null,
    expected_publication_id: null,
    resealed_revision_id: null,
    redraw_design: null,
    approved_revision_id: null,
    author_id: bob,
    status: "submitted",
    version: 1,
    created_at: at(1),
    decision_actor_id: null,
    decision_at: null,
    decision_comment: null,
    comment: null,
    tenant_id: tenant,
    display_status: "recorded",
    submitted_title: `Proposal ${n}`,
    submitted_kind: "diagram",
    submission_summary: `Summary ${n}`,
    proposal_version: null,
    approver_id: null,
    source_document_id: null,
    source_publication_id: null,
    source_revision_id: null,
    ...extra,
  });
  const approved = (n, submitted, revisionId, extra) =>
    proposal(n, {
      status: "approved",
      version: 2,
      submitted_revision_id: submitted,
      approved_revision_id: revisionId,
      publication_revision_document_id: id(201),
      publication_revision_id: revisionId,
      decision_actor_id: ada,
      decision_at: at(2),
      decision_comment: `Approved ${n}`,
      proposal_version: "2",
      approver_id: ada,
      ...extra,
    });
  const publication = (n, number, revisionId, proposalId) => ({
    id: id(n),
    document_id: id(201),
    number: String(number),
    revision_document_id: id(201),
    revision_id: revisionId,
    proposal_id: proposalId,
    author_id: bob,
    approver_id: ada,
    renderer_version: "renderer-1",
    created_at: at(number + 1),
    tenant_id: tenant,
    display_status: "recorded",
    title: `Version ${number}`,
    display_kind: "diagram",
    source_reviewed_proposal_id: null,
  });
  const used = (publicationId, n, name) => ({
    publication_id: id(publicationId),
    document_id: id(201),
    used_document_id: id(n),
    used_publication_id: id(n + 1),
    used_name: name,
    used_version: "1.2.0",
    pinned: true,
    created_at: at(2),
  });
  w.bodies = bodies;
  w.history = {
    publications: [
      publication(821, 1, id(801), id(841)),
      publication(822, 2, id(101), id(842)),
    ],
    dependencies: [
      {
        publication_id: id(821),
        reference: "parts/ingest",
        kind: "diagram",
        document_id: id(203),
        revision_id: id(103),
        content_hash: head(203).contentHash,
        hash_meaning: "yaml-bytes",
        source_publication_id: null,
        source_target_document_id: null,
      },
    ],
    templates: [used(821, 870, "Quarterly story")],
    themes: [used(821, 880, "Corporate")],
    designs: [used(822, 890, "Report")],
    packages: [used(822, 894, "House style")],
    members: [],
    proposals: [
      approved(841, id(811), id(801)),
      approved(842, id(812), id(101), {
        expected_publication_id: id(821),
        source_document_id: id(201),
        source_publication_id: id(821),
        source_revision_id: id(801),
      }),
      proposal(843, {
        status: "rejected",
        version: 2,
        submitted_revision_id: id(813),
        decision_actor_id: ada,
        decision_at: at(5),
        decision_comment: "Not now",
      }),
      proposal(844, {
        redraw_design: "corporate",
        submitted_revision_id: id(814),
        expected_publication_id: id(822),
      }),
      proposal(845, {
        status: "withdrawn",
        version: 2,
        target_document_id: null,
        target_folder_id: id(10),
        publication_document_id: null,
        submitted_document_id: id(206),
        submitted_revision_id: id(106),
        submitted_kind: "component",
      }),
    ],
    stories: [
      {
        proposal_id: id(843),
        position: 0,
        document_id: id(203),
        created_at: at(4),
      },
    ],
    proposed: [],
    requests: [
      {
        id: id(850),
        tenant_id: tenant,
        mode: "request",
        status: "rejected",
        requester_id: bob,
        source_folder_id: id(11),
        destination_folder_id: id(12),
        public_folder_id: id(851),
        summary: "Publish the lake",
        created_at: at(6),
        decision_actor_id: ada,
        decision_at: at(7),
        decision_comment: "Split it first",
        published_count: 0,
        folders_done: 0,
        batch_count: 0,
        failure_code: null,
        failure_position: null,
        failure_at: null,
        stopped_actor_id: null,
        stopped_at: null,
        named_audience: false,
      },
    ],
    folders: [
      {
        folder_publication_id: id(850),
        source_folder_id: id(11),
        public_folder_id: id(851),
        public_parent_id: id(12),
        action: "create",
        name: "Data/Lake",
        depth: 0,
      },
    ],
    items: [
      {
        folder_publication_id: id(850),
        position: 0,
        source_document_id: id(203),
        source_revision_id: id(103),
        source_folder_id: id(11),
        public_document_id: id(852),
        action: "create",
        kind: "diagram",
        title: "Ingest",
        content_hash: head(203).contentHash,
      },
    ],
    revisions,
    convertedHeads: [
      {
        revision_id: id(102),
        document_id: id(202),
        authored_revision_id: id(802),
      },
    ],
    changedCharts: [{ chart_id: id(208), chart_revision_id: id(803) }],
    conversions: [
      { revision_id: id(803), authored_revision_id: null },
      { revision_id: id(816), authored_revision_id: id(804) },
    ],
    revisionPins: [
      pin(801, "parts/flow", id(207), id(815)),
      pin(815, "parts/inner", id(207), id(816)),
    ],
    overrideBases: [
      {
        revision_id: id(801),
        directive: "diagram",
        reference: `ws/${id(203)}`,
        fragment: "",
        occurrence: 0,
        body_hash: sha("body"),
        source_hash: sha("source"),
        basis_revision_id: id(817),
      },
    ],
    catalogManifests: [801, 816].map((n) => ({
      revision_id: id(n),
      registration_snapshot: registration,
    })),
    catalogParts: [801, 816].map((n) => ({
      revision_id: id(n),
      reference: "catalog/pump",
      requested_references: ["catalog/pump"],
      metadata_hash: sha(partText),
      byte_length: String(partText.length),
      adapter_version: "atlas-catalog-v1",
      icon_index_hash: sha("icons"),
      provenance: "managed-catalog",
    })),
    catalogSources: [
      {
        revision_id: id(801),
        reference: "catalog/pump",
        role: "parts",
        vendor: "acme",
        document_id: id(209),
        source_revision_id: id(818),
        content_hash: sha("diagram: parts\n"),
        source_publication_id: null,
        source_target_document_id: null,
      },
    ],
    images: [
      {
        revision_id: id(801),
        ...asset(860, "assets/earlier", "image/png", "earlier picture"),
      },
    ],
    pins: [
      {
        revision_id: id(801),
        block_id: id(830),
        block_revision_id: id(831),
        kind: "diagram",
        title: "Flow",
        number: "3",
        content_hash: sha(blockText),
        byte_length: String(blockText.byteLength),
      },
    ],
  };
  const texts = {
    old: Buffer.from("parts: old\n", "utf8"),
    new: Buffer.from("parts: new\n", "utf8"),
    logo: Buffer.from("<svg/>", "utf8"),
  };
  bodies["catalog-image"].set("logo", texts.logo);
  // Catalog texts are text columns: the driver gives strings.
  bodies["catalog-text-before"].set(id(877), "parts: old\n");
  bodies["catalog-text-after"].set(id(877), "parts: new\n");
  const bare = (bytes) => sha(bytes).slice("sha256:".length);
  w.details = {
    headConversions: [
      {
        revision_id: id(102),
        document_id: id(202),
        authored_revision_id: id(802),
      },
      {
        revision_id: id(103),
        document_id: id(203),
        authored_revision_id: null,
      },
    ],
    convertedCharts: [
      {
        chart_id: id(208),
        chart_revision_id: id(803),
        document_id: id(202),
        source_revision_id: id(802),
        block_id: null,
        source_name: "sales",
        source_title: "Sales per quarter",
        source_hash: sha("old chart"),
        occurrence: 1,
        changed_from_publication: true,
        created_at: at(9),
      },
    ],
    origins: [
      {
        document_id: id(201),
        source_document_id: id(202),
        source_publication_id: id(861),
        source_revision_id: id(862),
      },
    ],
    publishedAs: [{ id: id(205), published_as: id(201) }],
    mediaFolders: [
      {
        id: id(863),
        document_id: id(201),
        root: "images",
        parent_id: null,
        name: "Photos",
      },
    ],
    mediaItems: [
      {
        id: id(864),
        document_id: id(201),
        root: "images",
        folder_id: id(863),
        kind: "image",
        name: "site.webp",
        ...asset(865, "assets/site", "image/webp", "site picture"),
      },
    ],
    imports: [
      {
        document_id: id(202),
        file_name: "handbook.pdf",
        media_type: "application/pdf",
        ...asset(866, "assets/handbook", "application/pdf", "%PDF handbook"),
      },
    ],
    memberships: [
      {
        member_document_id: id(203),
        tenant_id: tenant,
        package_document_id: id(204),
        kind: "theme",
        name: "Corporate",
        joined_at: at(8),
      },
    ],
    draftMembers: [
      {
        package_draft_document_id: id(204),
        member_document_id: id(203),
        member_draft_document_id: id(208),
        created_at: at(9),
      },
    ],
    defaults: [1, 0].map((n) => ({
      id: id(870 + n),
      kind: "theme",
      document_id: n ? null : id(203),
      actor_id: ada,
      created_at: at(10 + n),
    })),
    catalogImages: [
      {
        name: "logo",
        media_type: "image/svg+xml",
        revision: bare(texts.logo),
        byte_length: String(texts.logo.byteLength),
      },
    ],
    catalogHistory: [
      {
        id: id(877),
        version: "4",
        action: "update",
        role: "parts",
        vendor: "acme",
        old_revision: bare(texts.old),
        new_revision: bare(texts.new),
        old_length: String(texts.old.byteLength),
        new_length: String(texts.new.byteLength),
        actor_id: bob,
        created_at: at(12),
      },
    ],
  };
  return w;
}
const SECTION_PATH = /^(review-history|content-details)\//;
async function exportHistory(w, { store = {}, reuse, limits } = {}) {
  const files = new Map(),
    fake = fakeStore(w, store);
  const exported = await createBackupExportServices({
    store: fake,
    tenantId: tenant,
    idFactory: () => id(500),
    ...(limits ? { limits } : {}),
  }).exportBackup({ writer: capture(files), ...(reuse ? { reuse } : {}) });
  const verified = files.get("<verify>");
  files.delete("<verify>");
  return { files, exported, verified, calls: fake.calls };
}

test("every publication, proposal and folder request exports with its people, decisions, exact versions and texts", async () => {
  const a = await exportHistory(withHistory(world()));
  const shuffled = withHistory(world());
  for (const part of [shuffled.history, shuffled.details])
    for (const [name, list] of Object.entries(part))
      // Rows the statements order themselves stay in that order.
      if (
        !["dependencies", "images", "pins", "folders", "items"].includes(name)
      )
        list.reverse();
  const b = await exportHistory(shuffled);
  assert.deepEqual([...a.files.keys()], [...b.files.keys()]);
  for (const [path, bytes] of a.files)
    assert.ok(bytes.equals(b.files.get(path)), `${path} differs`);

  const json = (path) => JSON.parse(a.files.get(path));
  const record = json(`review-history/documents/${id(201)}.json`);
  assert.equal(record.format, "atlas-backup-review-history");
  assert.deepEqual(
    record.publications.map((p) => [
      p.number,
      p.publicationId,
      p.proposalId,
      p.revisionId,
      p.approverId,
      p.createdAt,
      p.title,
    ]),
    [
      [
        1,
        id(821),
        id(841),
        id(801),
        id(1),
        "2026-11-02T10:00:00.000Z",
        "Version 1",
      ],
      [
        2,
        id(822),
        id(842),
        id(101),
        id(1),
        "2026-11-03T10:00:00.000Z",
        "Version 2",
      ],
    ],
  );
  // Each publication names the exact template, theme, design and package
  // version it was approved with.
  const version = (n, name) => ({
    documentId: id(n),
    publicationId: id(n + 1),
    name,
    version: "1.2.0",
    pinned: true,
    createdAt: "2026-11-02T10:00:00.000Z",
  });
  const [first, second] = record.publications;
  assert.deepEqual(first.storyTemplate, version(870, "Quarterly story"));
  assert.deepEqual(first.theme, version(880, "Corporate"));
  assert.equal(first.documentDesign, null);
  assert.deepEqual(second.documentDesign, version(890, "Report"));
  assert.deepEqual(second.designPackage, version(894, "House style"));
  assert.equal(first.dependencies[0].reference, "parts/ingest");
  assert.deepEqual(
    record.proposals.map((p) => [p.proposalId, p.status, p.version]),
    [
      [id(841), "approved", 2],
      [id(842), "approved", 2],
      [id(843), "rejected", 2],
      [id(844), "submitted", 1],
    ],
  );
  assert.deepEqual(record.proposals[0].decision, {
    actorId: id(1),
    decidedAt: "2026-11-02T10:00:00.000Z",
    comment: "Approved 841",
  });
  assert.deepEqual(record.proposals[0].approvalReceipt, {
    proposalVersion: 2,
    approverId: id(1),
  });
  assert.deepEqual(record.proposals[1].submittedCopyOf, {
    documentId: id(201),
    publicationId: id(821),
    revisionId: id(801),
  });
  assert.equal(record.proposals[2].decision.comment, "Not now");
  assert.deepEqual(record.proposals[2].reviewedStories, [
    {
      position: 0,
      documentId: id(203),
      createdAt: "2026-11-04T10:00:00.000Z",
    },
  ]);
  // DG-610: the design a proposal's Public copy is redrawn with, if any.
  assert.deepEqual(
    record.proposals.map((p) => p.redrawDesign),
    [null, null, null, "corporate"],
  );
  assert.equal(record.proposals[3].decision, null);
  assert.equal(record.proposals[3].approvalReceipt, null);
  // Every text a record names is there by its hash, with the pictures and
  // block texts of an earlier version.
  const world1 = withHistory(world());
  for (const revision of record.revisions)
    assert.ok(
      a.files
        .get(`review-history/revisions/${revision.contentHash.slice(7)}.yaml`)
        .equals(world1.bodies.revision.get(revision.revisionId)),
      revision.revisionId,
    );
  assert.deepEqual(
    record.revisions.map((r) => r.revisionId),
    [id(101), id(801), id(811), id(812), id(813), id(814)],
  );
  const earlier = record.revisions[1];
  assert.equal(
    a.files
      .get(
        `review-history/images/${earlier.images[0].contentHash.slice(7)}.png`,
      )
      .toString("utf8"),
    "earlier picture",
  );
  assert.equal(
    a.files
      .get(
        `review-history/blocks/${earlier.blocks[0].contentHash.slice(7)}.yaml`,
      )
      .toString("utf8"),
    "block: earlier\n",
  );
  // The storage key of a picture is nowhere.
  for (const [path, bytes] of a.files)
    assert.equal(bytes.includes("assets/"), false, path);
  // What a version carries beside its text, so that it can be put back as it
  // was: where it was meant to go, what it pins and the catalog parts it used.
  const proposed = record.revisions.find((r) => r.revisionId === id(812));
  assert.deepEqual(
    [
      proposed.createdAt,
      proposed.summary,
      proposed.savedAs,
      proposed.rendererVersion,
      proposed.reviewTargetId,
      proposed.reviewBasePublicationId,
      proposed.catalog,
    ],
    [
      "2026-11-01T10:00:00.000Z",
      "Adds the pump",
      "mcp",
      "renderer-1",
      id(201),
      id(821),
      null,
    ],
  );
  assert.deepEqual(
    earlier.dependencies.map((d) => [d.reference, d.documentId, d.revisionId]),
    [["parts/flow", id(207), id(815)]],
  );
  assert.equal(earlier.overrideBases[0].basisRevisionId, id(817));
  const [part] = earlier.catalog.parts;
  assert.equal(part.reference, "catalog/pump");
  assert.equal(part.sources[0].revisionId, id(818));
  assert.equal(
    a.files
      .get(`review-history/catalog-parts/${part.metadataHash.slice(7)}.json`)
      .toString("utf8"),
    '{"name":"pump"}',
  );
  assert.deepEqual(
    json("review-history/catalog-registrations.json").registrations,
    {
      [earlier.catalog.registration]: { version: 1, complete: true, slots: [] },
    },
  );
  // A version that only another one pins is there too, however deep.
  const pinned = (n) =>
    json(`review-history/pinned/${id(n)}.json`).revisions.map(
      (r) => r.revisionId,
    );
  assert.deepEqual(pinned(207), [id(804), id(815), id(816)]);
  assert.deepEqual(pinned(203), [id(817)]);
  assert.deepEqual(pinned(209), [id(818)]);
  // So is the version a conversion was made from, and a converted chart's
  // first one; each version says whether a person saved it.
  assert.deepEqual(pinned(202), [id(802)]);
  assert.deepEqual(pinned(208), [id(803)]);
  const conversions = Object.fromEntries(
    [...a.files.keys()]
      .filter((path) =>
        /^review-history\/(documents|folders|folder-requests|pinned)\//.test(
          path,
        ),
      )
      .flatMap((path) => json(path).revisions)
      .map((r) => [r.revisionId, r.converted]),
  );
  assert.equal(Object.keys(conversions).length, 15);
  for (const [revisionId, converted] of Object.entries(conversions))
    assert.deepEqual(
      converted,
      {
        [id(803)]: { authoredRevisionId: null },
        [id(816)]: { authoredRevisionId: id(804) },
      }[revisionId] ?? null,
      revisionId,
    );
  const folder = json(`review-history/folders/${id(10)}.json`);
  assert.deepEqual(
    folder.proposals.map((p) => [p.proposalId, p.status, p.kind]),
    [[id(845), "withdrawn", "component"]],
  );
  const request = json(`review-history/folder-requests/${id(850)}.json`);
  assert.equal(request.status, "rejected");
  assert.equal(request.decision.comment, "Split it first");
  // Whether only named people were to read it, never who (DG-572).
  assert.equal(request.namedAudience, false);
  assert.equal(request.items[0].sourceRevisionId, id(103));
  assert.deepEqual(json("review-history/people.json").people, {
    [id(1)]: "Ada Lovelace",
    [id(2)]: "Bob",
  });

  // What belongs to a document beside its text.
  const details = json(`content-details/documents/${id(201)}.json`);
  assert.deepEqual(details.copiedFrom, {
    documentId: id(202),
    publicationId: id(861),
    revisionId: id(862),
  });
  assert.equal(details.mediaItems[0].name, "site.webp");
  assert.equal(
    a.files
      .get(
        `content-details/files/${details.mediaItems[0].contentHash.slice(7)}.webp`,
      )
      .toString("utf8"),
    "site picture",
  );
  assert.equal(
    json(`content-details/documents/${id(205)}.json`).publishedAs,
    id(201),
  );
  assert.equal(
    json(`content-details/documents/${id(202)}.json`).importedFrom.fileName,
    "handbook.pdf",
  );
  assert.equal(
    json(`content-details/documents/${id(203)}.json`).memberOfPackage
      .packageDocumentId,
    id(204),
  );
  assert.equal(
    json(`content-details/documents/${id(204)}.json`).packageDraftMembers[0]
      .draftDocumentId,
    id(208),
  );
  // What the conversion of older charts wrote, beside the current version it
  // wrote and beside the chart it made; null where it did nothing.
  const converted = (n) => {
    const { headConversion, convertedFrom } = json(
      `content-details/documents/${id(n)}.json`,
    );
    return [headConversion, convertedFrom];
  };
  assert.deepEqual(converted(202), [{ authoredRevisionId: id(802) }, null]);
  assert.deepEqual(converted(203), [{ authoredRevisionId: null }, null]);
  assert.deepEqual(converted(201), [null, null]);
  assert.deepEqual(converted(208), [
    null,
    {
      documentId: id(202),
      sourceRevisionId: id(802),
      chartRevisionId: id(803),
      blockId: null,
      sourceName: "sales",
      sourceTitle: "Sales per quarter",
      sourceHash: sha("old chart"),
      occurrence: 1,
      changedFromPublication: true,
      createdAt: "2026-11-09T10:00:00.000Z",
    },
  ]);
  // In the order the choices were made: the last one is the current default.
  assert.deepEqual(
    json("content-details/design-defaults.json").choices.map(
      (c) => c.documentId,
    ),
    [id(203), null],
  );
  const change = json("content-details/catalog/history.json").changes[0];
  const catalogText = (text) =>
    a.files
      .get(`content-details/catalog/texts/${text.contentHash.slice(7)}.yaml`)
      .toString("utf8");
  assert.equal(catalogText(change.oldText), "parts: old\n");
  assert.equal(catalogText(change.newText), "parts: new\n");
  assert.equal(json("content-details/catalog/images.json").images.length, 1);

  // The manifest lists every file by hash, and holds no title, summary,
  // comment, file name or text.
  const manifest = JSON.parse(a.files.get(BACKUP_MANIFEST_NAME));
  assert.deepEqual(manifest.scope, BACKUP_SCOPE);
  assert.equal(manifest.formatVersion, 1);
  assert.equal(manifest.reviewHistory.publicationCount, 2);
  assert.equal(manifest.reviewHistory.proposalCount, 5);
  assert.equal(manifest.reviewHistory.folderRequestCount, 1);
  assert.equal(manifest.reviewHistory.revisionCount, 15);
  assert.equal(manifest.contentDetails.documentCount, 6);
  assert.equal(manifest.contentDetails.catalogChangeCount, 1);
  const manifestText = a.files.get(BACKUP_MANIFEST_NAME).toString("utf8");
  for (const text of [
    "Version 1",
    "Summary 841",
    "Approved 841",
    "handbook.pdf",
    "Quarterly story",
  ])
    assert.equal(manifestText.includes(text), false, text);
  const listed = [manifest.reviewHistory, manifest.contentDetails].flatMap(
    (s) => [...s.files, s.people, ...s.storedFiles],
  );
  assert.deepEqual(
    listed.map((f) => f.path).sort(),
    [...a.files.keys()].filter((p) => SECTION_PATH.test(p)).sort(),
  );
  for (const f of listed) {
    assert.equal(f.contentHash, sha(a.files.get(f.path)), f.path);
    assert.equal(f.byteLength, a.files.get(f.path).byteLength, f.path);
  }
  assert.deepEqual(
    backupManifestFiles(manifest)
      .map((f) => f.path)
      .sort(),
    a.verified.documents.map((d) => d.path).sort(),
  );
  assert.equal(
    manifest.totalBytes,
    [...a.files]
      .filter(([p]) => p !== BACKUP_MANIFEST_NAME)
      .reduce((n, [, bytes]) => n + bytes.byteLength, 0),
  );
  assert.equal(a.exported.historyFileCount, listed.length);
  assert.equal(a.exported.reusedFileCount, 0);
});

test("an organization that never proposed anything still has an empty review history, and no details without any", async () => {
  const { files, exported } = await exportHistory(world());
  const manifest = JSON.parse(files.get(BACKUP_MANIFEST_NAME));
  // Present though empty, so a restore can tell "none" from "an older release made it".
  const history = manifest.reviewHistory;
  assert.deepEqual(
    [
      history.publicationCount,
      history.proposalCount,
      history.folderRequestCount,
      history.revisionCount,
    ],
    [0, 0, 0, 0],
  );
  assert.deepEqual(history.files, []);
  assert.deepEqual(history.storedFiles, []);
  assert.equal(Object.hasOwn(manifest, "contentDetails"), false);
  // Its people file names nobody, and is the only file the two sections have.
  assert.deepEqual(
    [...files.keys()].filter((p) => SECTION_PATH.test(p)),
    [history.people.path],
  );
  assert.equal(exported.historyFileCount, 1);
});

test("a converted document nobody ever proposed keeps the version its author saved", async () => {
  const w = withHistory(world());
  for (const [name, list] of Object.entries(w.history))
    if (!["revisions", "convertedHeads"].includes(name)) list.length = 0;
  w.details = null;
  const { files } = await exportHistory(w);
  assert.deepEqual(
    [...files.keys()].filter((p) => SECTION_PATH.test(p)).sort(),
    [
      "review-history/people.json",
      `review-history/pinned/${id(202)}.json`,
      `review-history/revisions/${sha(w.bodies.revision.get(id(802))).slice(7)}.yaml`,
    ].sort(),
  );
  const { reviewHistory } = JSON.parse(files.get(BACKUP_MANIFEST_NAME));
  assert.deepEqual(
    [
      reviewHistory.publicationCount,
      reviewHistory.proposalCount,
      reviewHistory.folderRequestCount,
      reviewHistory.revisionCount,
    ],
    [0, 0, 0, 1],
  );
});

test("unchanged history is taken from the previous backup, and only new texts are read from the database", async () => {
  const first = await exportHistory(withHistory(world()));
  const stored = (manifest) =>
    [manifest.reviewHistory, manifest.contentDetails].flatMap((s) =>
      s.storedFiles.map((f) => f.path),
    );
  const paths = stored(JSON.parse(first.files.get(BACKUP_MANIFEST_NAME)));
  const bodies = (calls) => calls.filter(([name]) => name === "bodies");
  assert.ok(bodies(first.calls).length > 0);
  const fromPrevious = async ({ path }) => first.files.get(path) ?? null;

  // The same world: the same files, and no history text is read again.
  const again = await exportHistory(withHistory(world()), {
    reuse: fromPrevious,
  });
  assert.deepEqual(bodies(again.calls), []);
  assert.equal(again.exported.reusedFileCount, paths.length);
  assert.deepEqual([...again.files.keys()], [...first.files.keys()]);
  for (const [path, bytes] of first.files)
    assert.ok(bytes.equals(again.files.get(path)), path);

  // One more proposal: its text alone is read.
  const changed = withHistory(world());
  const text = Buffer.from("diagram: one more\n", "utf8");
  changed.bodies.revision.set(id(819), text);
  changed.history.revisions.push({
    ...changed.history.revisions.find((r) => r.id === id(814)),
    id: id(819),
    content_hash: sha(text),
    byte_length: String(text.byteLength),
  });
  changed.history.proposals.push({
    ...changed.history.proposals.find((p) => p.id === id(844)),
    id: id(846),
    submitted_revision_id: id(819),
  });
  const next = await exportHistory(changed, { reuse: fromPrevious });
  assert.deepEqual(bodies(next.calls), [["bodies", "revision", [id(819)]]]);
  assert.equal(next.exported.reusedFileCount, paths.length);

  // A previous file that was changed, with its length kept or not, is never
  // taken: the database gives the bytes.
  const rejectedPath = `review-history/revisions/${sha(Buffer.from("diagram: rejected\n")).slice(7)}.yaml`;
  for (const damage of [
    (bytes) =>
      Buffer.from(bytes.toString("latin1").replace("d", "D"), "latin1"),
    (bytes) => Buffer.concat([bytes, Buffer.from("x")]),
    () => "diagram: rejected\n",
  ]) {
    const repaired = await exportHistory(withHistory(world()), {
      reuse: async ({ path }) =>
        path === rejectedPath
          ? damage(first.files.get(path))
          : first.files.get(path),
    });
    assert.deepEqual(bodies(repaired.calls), [
      ["bodies", "revision", [id(813)]],
    ]);
    assert.ok(
      repaired.files.get(rejectedPath).equals(first.files.get(rejectedPath)),
    );
  }
});

test("history rows that do not fit the snapshot, changed bytes and the history limits fail the export instead of a partial backup", async () => {
  const fails = async (change, expected, options = {}) => {
    const w = withHistory(world());
    change(w);
    const files = new Map();
    await assert.rejects(
      createBackupExportServices({
        store: fakeStore(w, options.store),
        tenantId: tenant,
        idFactory: () => id(500),
        ...(options.limits ? { limits: options.limits } : {}),
      }).exportBackup({ writer: capture(files) }),
      code(expected),
    );
    assert.equal(files.has(BACKUP_MANIFEST_NAME), false);
  };
  // A text that no longer matches its hash, or is missing.
  await fails(() => {}, "backup-integrity-failed", {
    store: {
      tamper: (key, bytes) =>
        key === id(801) ? Buffer.concat([bytes, Buffer.from("x")]) : null,
    },
  });
  await fails((w) => {
    w.bodies.revision.delete(id(813));
  }, "backup-inconsistent");
  for (const change of [
    // A publication without its proposal, or of a document not exported.
    (w) => w.history.proposals.splice(0, 1),
    (w) => (w.history.publications[0].document_id = id(299)),
    // A proposal in an unknown state, of a folder in the Trash, of another
    // organization, or by a person of another organization.
    (w) => (w.history.proposals[2].status = "archived"),
    (w) => (w.history.proposals[4].target_folder_id = id(99)),
    (w) => (w.history.proposals[2].tenant_id = id(99)),
    (w) => (w.history.proposals[2].author_id = id(4)),
    // A folder request without the fact whether it was for named people.
    (w) => (w.history.requests[0].named_audience = null),
    // A version record or a text that belongs to another document.
    (w) => (w.history.themes[0].document_id = id(202)),
    (w) => (w.history.revisions[0].document_id = id(202)),
    (w) => w.history.revisions.pop(),
    // A pin, a basis or a catalog source whose version is not there, or is of
    // another document, and a catalog part without its catalog record.
    (w) => (w.history.revisionPins[1].dependency_revision_id = id(899)),
    (w) => (w.history.revisionPins[0].document_id = id(202)),
    (w) => (w.history.overrideBases[0].basis_revision_id = id(899)),
    (w) => (w.history.catalogSources[0].source_revision_id = id(899)),
    (w) => w.history.catalogManifests.shift(),
    // A conversion of a document not exported, one whose saved version is not
    // there or is of another document, and a converted chart without its
    // first version.
    (w) => (w.history.convertedHeads[0].document_id = id(299)),
    (w) => (w.history.convertedHeads[0].authored_revision_id = id(899)),
    (w) => (w.history.convertedHeads[0].document_id = id(203)),
    (w) => (w.history.changedCharts[0].chart_revision_id = id(899)),
    (w) => (w.history.conversions[1].authored_revision_id = id(899)),
    (w) => (w.details.headConversions[0].document_id = id(299)),
    (w) => (w.details.convertedCharts[0].source_hash = "old chart"),
    (w) => (w.details.convertedCharts[0].changed_from_publication = null),
    // A folder request without a live folder.
    (w) => (w.history.requests[0].source_folder_id = id(99)),
    // Details of a document not exported, and a file of an unknown type.
    (w) => (w.details.mediaFolders[0].document_id = id(299)),
    (w) => (w.details.mediaItems[0].content_type = "text/html"),
    (w) => (w.details.memberships[0].tenant_id = id(99)),
    (w) => (w.details.defaults[0].actor_id = id(4)),
  ])
    await fails(change, "backup-inconsistent");
  // The two sections have limits of their own.
  await fails(() => {}, "backup-history-capacity-exceeded", {
    limits: { maxHistoryFiles: 10 },
  });
  await fails(() => {}, "backup-history-capacity-exceeded", {
    limits: { maxHistoryBytes: 1000 },
  });
  // They do not count towards the document limit.
  const exported = await exportHistory(withHistory(world()), {
    limits: { maxDocuments: 11 },
  });
  assert.equal(exported.exported.documentCount, 11);
});

test("the nightly run's previous backup gives only regular files of the right length", async () => {
  const root = await mkdtemp(join(tmpdir(), "atlas-previous-backup-"));
  try {
    await mkdir(join(root, "review-history", "revisions"), { recursive: true });
    await writeFile(join(root, "review-history/revisions/a.yaml"), "abc");
    await symlink(
      join(root, "review-history/revisions/a.yaml"),
      join(root, "review-history/revisions/b.yaml"),
    );
    const read = previousBackup(root);
    const at = (path, byteLength) =>
      read({ path: `review-history/${path}`, byteLength });
    assert.deepEqual(await at("revisions/a.yaml", 3), Buffer.from("abc"));
    assert.equal(await at("revisions/a.yaml", 4), null);
    assert.equal(await at("revisions/b.yaml", 3), null);
    assert.equal(await at("revisions/missing.yaml", 3), null);
    assert.equal(await at("revisions", 3), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
