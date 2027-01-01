import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_MANIFEST_NAME,
} from "../../server/managed/backup-export-services.mjs";
import {
  chooseRestoreFolder,
  createRestoreServices,
  planRestoreItem,
  restorePlanDigest,
  rowsFollowText,
  RESTORE_FORMAT,
  RESTORE_FORMAT_VERSION,
  selectBackupItems,
  soleReader,
} from "../../server/managed/restore-services.mjs";
import { StoreError, storeError } from "../../server/managed/store-errors.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TABLE_LIMIT_SETTINGS,
} from "../../server/managed/table-rows.mjs";
import { CliError } from "../managed-output.mjs";
import { CHART_TABLE_REFUSED } from "../../server/managed/import-references.mjs";
import {
  referencedIds,
  restoreUnits,
} from "../../server/managed/restore-order.mjs";
import {
  formatRestoreReport,
  loadRestoreEnvironment,
  parseRestoreArgs,
  readSelectedItems,
  readTableRowsDump,
  readVerifiedBackup,
  RESTORE_SESSION_MAX_AGE_MS,
  formatRestoreTest,
  restoreFailed,
  runRestoreCli,
  validBackupPath,
} from "../restore-managed.mjs";

const A = "00000000-0000-4000-8000-00000000000a",
  B = "00000000-0000-4000-8000-00000000000b",
  F = "00000000-0000-4000-8000-00000000000f",
  G = "00000000-0000-4000-8000-000000000010",
  T = "00000000-0000-4000-8000-0000000000aa",
  R = "00000000-0000-4000-8000-0000000000bb";
const DIGEST = `sha256:${"a".repeat(64)}`;
const sha = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

test("the restore reads exactly the backup format the nightly backup writes", () => {
  assert.equal(RESTORE_FORMAT, BACKUP_FORMAT);
  assert.equal(RESTORE_FORMAT_VERSION, BACKUP_FORMAT_VERSION);
});

test("selection: exactly one mode, every name in the backup, no repeats", () => {
  const manifest = {
    items: [
      { documentId: A, path: "team/a.yaml" },
      { documentId: B, path: "personal/b.yaml" },
    ],
  };
  assert.deepEqual(
    selectBackupItems(manifest, { documentIds: [B] }).map((i) => i.path),
    ["personal/b.yaml"],
  );
  assert.deepEqual(
    selectBackupItems(manifest, { paths: ["team/a.yaml"] }).map(
      (i) => i.documentId,
    ),
    [A],
  );
  assert.equal(selectBackupItems(manifest, { all: true }).length, 2);
  const code = (fn) => {
    try {
      fn();
    } catch (error) {
      return error.code;
    }
    return "none";
  };
  assert.equal(
    code(() => selectBackupItems(manifest, {})),
    "invalid-input",
  );
  assert.equal(
    code(() => selectBackupItems(manifest, { documentIds: [A], all: true })),
    "invalid-input",
  );
  assert.equal(
    code(() => selectBackupItems(manifest, { documentIds: [A, A] })),
    "invalid-input",
  );
  assert.equal(
    code(() => selectBackupItems(manifest, { documentIds: [F] })),
    "not-in-backup",
  );
  assert.equal(
    code(() => selectBackupItems(manifest, { paths: ["team/x.yaml"] })),
    "not-in-backup",
  );
});

test("selection: a document brings the charts that belong to it", () => {
  const manifest = {
    items: [
      { documentId: A, path: "team/a.yaml", kind: "story" },
      {
        documentId: F,
        path: "team/c1.yaml",
        kind: "chart",
        parentDocumentId: A,
      },
      { documentId: B, path: "team/b.yaml", kind: "story" },
      {
        documentId: G,
        path: "team/c2.yaml",
        kind: "chart",
        parentDocumentId: B,
      },
    ],
  };
  const ids = (selection) =>
    selectBackupItems(manifest, selection).map((i) => i.documentId);
  assert.deepEqual(ids({ documentIds: [A] }), [A, F]);
  assert.deepEqual(ids({ paths: ["team/b.yaml"] }), [B, G]);
  // Named as well, it still comes once; alone, it brings nothing.
  assert.deepEqual(ids({ documentIds: [F, A] }), [F, A]);
  assert.deepEqual(ids({ documentIds: [G] }), [G]);
  assert.equal(ids({ all: true }).length, 4);
});

test("selection: a document brings its chart and the chart's own table", () => {
  const item = (documentId, kind, parentDocumentId) => ({
    documentId,
    path: `team/${documentId}.yaml`,
    kind,
    ...(parentDocumentId && { parentDocumentId }),
  });
  // The table stands first, so one pass over the file would miss it.
  const manifest = {
    items: [
      item(G, "table", F),
      item(F, "chart", A),
      item(A, "doc"),
      item(B, "doc"),
    ],
  };
  const ids = (documentIds) =>
    selectBackupItems(manifest, { documentIds }).map((i) => i.documentId);
  assert.deepEqual(ids([A]), [A, F, G]);
  assert.deepEqual(ids([F]), [F, G]);
  assert.deepEqual(ids([A, G]), [A, G, F]);
  assert.deepEqual(ids([B]), [B]);
});

test("references: each document a text names, once, and nothing that only looks like one", () => {
  assert.deepEqual(
    referencedIds(
      "doc",
      `a: ws/${A}\nb: ws/${B}@3\nc: "ws/${A}"\nd: ws/${F}0\ne: ws/name\nf: news/${G}`,
    ),
    [A, B],
  );
  assert.deepEqual(referencedIds("doc", "no references"), []);
  // A whiteboard places a document by its bare id.
  assert.deepEqual(
    referencedIds(
      "whiteboard",
      `whiteboard: 1\nobjects:\n  - { id: p, type: placement, asset: ${B} }\n  - { id: q, type: placement, asset: ${B} }\n  - { id: n, type: sticky, text: ws/${A} }\n`,
    ),
    [B],
  );
  assert.deepEqual(referencedIds("whiteboard", "a: [unreadable"), []);
});

test("write order: targets first, charts after what they belong to, rings together", () => {
  const item = (refs = [], extra = {}) => ({
    refs,
    parent: null,
    exists: false,
    ...extra,
  });
  assert.deepEqual(restoreUnits([]), []);
  assert.deepEqual(restoreUnits([item([1]), item([2]), item()]), [
    [2],
    [1],
    [0],
  ]);
  // A text that names itself is no ring.
  assert.deepEqual(restoreUnits([item([0])]), [[0]]);
  // A new story and the chart it names are one unit; nothing else joins it.
  assert.deepEqual(
    restoreUnits([item([1, 2]), item([], { parent: 0 }), item()]),
    [[2], [0, 1]],
  );
  // With the story live, its chart is written first and the story names it.
  assert.deepEqual(
    restoreUnits([item([1], { exists: true }), item([], { parent: 0 })]),
    [[1], [0]],
  );
  // A ring through a live document is written one by one, around that document.
  const order = restoreUnits([
    item([1]),
    item([2]),
    item([0], { exists: true }),
  ]);
  assert.deepEqual(
    order.map((unit) => unit.length),
    [1, 1, 1],
  );
  assert.ok(
    order.findIndex((u) => u[0] === 1) < order.findIndex((u) => u[0] === 0),
  );
  // As long as a backup may be, without running out of stack.
  const chain = Array.from({ length: 5000 }, (_, i) =>
    item(i < 4999 ? [i + 1] : []),
  );
  assert.deepEqual(restoreUnits(chain)[0], [4999]);
  assert.equal(restoreUnits(chain).length, 5000);
});

test("one reader: a draft's author, or the owner of the Personal area it lies in", () => {
  const reader = (x) =>
    soleReader({
      visibility: "shared",
      authorId: A,
      personalOwnerId: null,
      ...x,
    });
  assert.equal(reader({}), null);
  assert.equal(reader({ visibility: "private" }), A);
  assert.equal(reader({ personalOwnerId: B }), B);
  // A draft in another person's area is still its author's alone.
  assert.equal(reader({ visibility: "private", personalOwnerId: B }), A);
});

test("folder choice: original while usable, else a fallback that is not another person's area", () => {
  const usable = { trashed: false, curated: false, personalOwnerId: null };
  const base = {
    ownerId: A,
    originalFolderId: F,
    original: usable,
    fallbackFolderId: G,
    fallback: usable,
  };
  assert.deepEqual(chooseRestoreFolder(base), {
    folderId: F,
    folderSource: "original",
  });
  for (const original of [
    null,
    { ...usable, trashed: true },
    { ...usable, curated: true },
  ])
    assert.deepEqual(chooseRestoreFolder({ ...base, original }), {
      folderId: G,
      folderSource: "fallback",
    });
  assert.deepEqual(
    chooseRestoreFolder({
      ...base,
      original: null,
      fallbackFolderId: null,
      fallback: null,
    }),
    { reason: "folder-missing" },
  );
  assert.deepEqual(
    chooseRestoreFolder({ ...base, original: null, fallback: null }),
    { reason: "fallback-folder-unusable" },
  );
  assert.deepEqual(
    chooseRestoreFolder({
      ...base,
      original: null,
      fallback: { ...usable, curated: true },
    }),
    { reason: "fallback-folder-unusable" },
  );
  assert.deepEqual(
    chooseRestoreFolder({
      ...base,
      original: null,
      fallback: { ...usable, personalOwnerId: B },
    }),
    { reason: "fallback-folder-not-owners-area" },
  );
  assert.deepEqual(
    chooseRestoreFolder({
      ...base,
      original: null,
      fallback: { ...usable, personalOwnerId: A },
    }),
    { folderId: G, folderSource: "fallback" },
  );
});

test("folder choice: a private draft goes into the fallback folder only if its author reads it", () => {
  const usable = { trashed: false, curated: false, personalOwnerId: null };
  const authorArea = { ...usable, personalOwnerId: B };
  const base = {
    ownerId: A,
    originalFolderId: F,
    original: null,
    fallbackFolderId: G,
    fallback: usable,
    authorId: B,
    authorRootId: R,
    authorRoot: authorArea,
  };
  assert.deepEqual(chooseRestoreFolder(base), {
    folderId: G,
    folderSource: "fallback",
  });
  // Atlas never grants the author the folder: the draft goes to the top of their own area.
  assert.deepEqual(
    chooseRestoreFolder({ ...base, authorReadsFallback: false }),
    { folderId: R, folderSource: "personal-area" },
  );
  for (const root of [
    { authorRootId: null, authorRoot: null },
    { authorRoot: { ...authorArea, trashed: true } },
    { authorRoot: { ...authorArea, personalOwnerId: A } },
  ])
    assert.deepEqual(
      chooseRestoreFolder({ ...base, authorReadsFallback: false, ...root }),
      { reason: "fallback-unreadable-by-author" },
    );
  // Only the fallback folder is checked: the original folder is where the draft lived.
  assert.deepEqual(
    chooseRestoreFolder({
      ...base,
      original: usable,
      authorReadsFallback: false,
    }),
    { folderId: F, folderSource: "original" },
  );
});

test("folder choice: a Personal area's content goes back into that area or nowhere", () => {
  const team = { trashed: false, curated: false, personalOwnerId: null },
    mine = { ...team, personalOwnerId: A },
    base = {
      ownerId: A,
      areaOwnerId: A,
      originalFolderId: F,
      original: mine,
      personalRootId: R,
      personalRoot: mine,
      fallbackFolderId: G,
      fallback: team,
    };
  assert.deepEqual(chooseRestoreFolder(base), {
    folderId: F,
    folderSource: "original",
  });
  // The folder is gone, in the Trash, or now lies where other people read.
  for (const original of [
    null,
    { ...mine, trashed: true },
    team,
    { ...mine, personalOwnerId: B },
  ])
    assert.deepEqual(chooseRestoreFolder({ ...base, original }), {
      folderId: R,
      folderSource: "personal-area",
    });
  for (const root of [
    { personalRootId: null, personalRoot: null },
    { personalRoot: { ...mine, trashed: true } },
    { personalRoot: { ...mine, personalOwnerId: B } },
  ])
    assert.deepEqual(
      chooseRestoreFolder({ ...base, original: null, ...root }),
      { reason: "personal-area-missing" },
    );
});

test("item decision: append, skip, create, private draft and every refusal", () => {
  const live = {
    documentId: A,
    kind: "diagram",
    visibility: "shared",
    headContentHash: `sha256:${"b".repeat(64)}`,
    foreign: false,
  };
  const place = { trashed: false, curated: false, personalOwnerId: null };
  const item = {
    kind: "diagram",
    contentHash: DIGEST,
    originalVisibility: "shared",
    areaOwnerId: null,
    existing: null,
    existingPlace: null,
    ownerKnown: true,
    authorKnown: true,
    folder: { folderId: F, folderSource: "original" },
    placeable: true,
    valid: true,
  };
  const on = (existing, extra = {}) =>
    planRestoreItem({ ...item, existing, existingPlace: place, ...extra });
  assert.deepEqual(on(live), { action: "append" });
  assert.deepEqual(on({ ...live, headContentHash: DIGEST }), {
    action: "skip-identical",
    reason: "current",
  });
  assert.deepEqual(
    on({ ...live, headContentHash: DIGEST, viaEarlierRestore: true }),
    { action: "skip-identical", reason: "restored-earlier" },
  );
  assert.equal(on({ ...live, kind: "component" }).reason, "kind-changed");
  assert.equal(
    on({ ...live, foreign: true }).reason,
    "document-of-another-tenant",
  );
  assert.equal(
    on(live, { existingPlace: { ...place, curated: true } }).reason,
    "curated-area",
  );
  assert.equal(on(live, { existingPlace: null }).reason, "folder-unreadable");
  assert.equal(
    on(live, { valid: false }).reason,
    "invalid-content-on-shared-document",
  );
  assert.deepEqual(on({ ...live, visibility: "private" }, { valid: false }), {
    action: "append",
  });
  assert.deepEqual(planRestoreItem(item), {
    action: "create",
    disposition: "original-visibility",
  });
  assert.deepEqual(planRestoreItem({ ...item, valid: false }), {
    action: "create",
    disposition: "private-draft",
  });
  assert.equal(
    planRestoreItem({ ...item, ownerKnown: false }).reason,
    "owner-missing",
  );
  // Only a private draft needs its author: nobody else could read it.
  assert.equal(
    planRestoreItem({
      ...item,
      originalVisibility: "private",
      authorKnown: false,
    }).reason,
    "author-missing",
  );
  assert.equal(
    planRestoreItem({ ...item, authorKnown: false }).action,
    "create",
  );
  // A draft's text never goes into a document that other people read now.
  const draft = { originalVisibility: "private" };
  assert.equal(on(live, draft).reason, "audience-wider-now");
  assert.deepEqual(on({ ...live, visibility: "private" }, draft), {
    action: "append",
  });
  assert.equal(on(live, { areaOwnerId: A }).reason, "audience-wider-now");
  assert.deepEqual(
    on(live, {
      areaOwnerId: A,
      existingPlace: { ...place, personalOwnerId: A },
    }),
    { action: "append" },
  );
  // Those readers have the version in the document's own history already.
  assert.deepEqual(on({ ...live, sourceRevisionPresent: true }, draft), {
    action: "append",
  });
  assert.equal(
    planRestoreItem({ ...item, folder: { reason: "folder-missing" } }).reason,
    "folder-missing",
  );
  assert.equal(
    planRestoreItem({ ...item, placeable: false }).reason,
    "folder-refuses-kind",
  );
  assert.equal(
    planRestoreItem({
      ...item,
      placementRefusal: "only-a-story-belongs-here",
    }).reason,
    "only-a-story-belongs-here",
  );
  assert.equal(
    planRestoreItem({ ...item, kind: "presentation" }).reason,
    "kind-not-restorable",
  );
  // A draft that does not check comes back as the draft it was.
  assert.deepEqual(
    planRestoreItem({ ...item, originalVisibility: "private", valid: false }),
    { action: "create", disposition: "original-visibility" },
  );
  // DG-572 C5: shared text that does not check becomes its owner's draft, so in a fallback folder
  // its owner cannot read it goes to the top of their Personal area, or nowhere.
  const fallback = { folderId: F, folderSource: "fallback" };
  const area = { folderId: A, folderSource: "personal-area" };
  const ownerDraft = {
    folder: area,
    placeable: true,
    placementRefusal: null,
  };
  const inFallback = (extra) =>
    planRestoreItem({ ...item, folder: fallback, ownerDraft, ...extra });
  assert.deepEqual(inFallback({ valid: false }), {
    action: "create",
    disposition: "private-draft",
    folder: area,
  });
  assert.equal(
    inFallback({
      valid: false,
      ownerDraft: { folder: { reason: "fallback-unreadable-by-author" } },
    }).reason,
    "fallback-unreadable-by-owner",
  );
  assert.equal(
    inFallback({
      valid: false,
      ownerDraft: { ...ownerDraft, placeable: false },
    }).reason,
    "folder-refuses-kind",
  );
  assert.equal(
    inFallback({
      valid: false,
      ownerDraft: {
        ...ownerDraft,
        placementRefusal: "only-a-story-belongs-here",
      },
    }).reason,
    "only-a-story-belongs-here",
  );
  // Text that checks stays shared in the fallback folder, where its readers are.
  assert.deepEqual(inFallback({ valid: true }), {
    action: "create",
    disposition: "original-visibility",
  });
  // An owner who reads the fallback folder has no `ownerDraft`: the draft stays there.
  assert.deepEqual(inFallback({ valid: false, ownerDraft: null }), {
    action: "create",
    disposition: "private-draft",
  });
});

test("item decision: a chart goes back to what it belongs to, never to more readers", () => {
  const parent = {
    curated: false,
    visibility: "shared",
    authorId: B,
    personalOwnerId: null,
  };
  const chart = (extra = {}, on = {}) =>
    planRestoreItem({
      kind: "chart",
      contentHash: DIGEST,
      originalVisibility: "shared",
      areaOwnerId: null,
      authorId: B,
      existing: null,
      existingPlace: null,
      // Its owner, folder and placement are the parent's, so these do not count.
      ownerKnown: false,
      authorKnown: false,
      folder: { reason: "folder-missing" },
      placeable: false,
      valid: true,
      parent: { ...parent, ...on },
      ...extra,
    });
  assert.deepEqual(chart(), {
    action: "create",
    disposition: "original-visibility",
  });
  assert.equal(chart({ parent: null }).reason, "parent-missing");
  // DG-593: a chart gets no table of its own from a backup yet, and the report says so.
  assert.deepEqual(chart({ kind: "table" }, { kind: "chart" }), {
    action: "rejected",
    reason: "table-of-a-chart-not-supported-yet",
  });
  assert.equal(chart({ kind: "table" }, { kind: "doc" }).action, "create");
  assert.equal(chart({}, { curated: true }).reason, "curated-area");
  assert.equal(
    chart({ valid: false }).reason,
    "invalid-content-on-shared-document",
  );
  // Its document came back as a draft, so the chart is one too.
  assert.deepEqual(chart({ valid: false }, { visibility: "private" }), {
    action: "create",
    disposition: "private-draft",
  });
  // A chart of a draft never joins a document others read, nor another person's draft.
  const draft = { originalVisibility: "private" };
  assert.equal(chart(draft).reason, "audience-wider-now");
  assert.equal(
    chart(draft, { visibility: "private", authorId: A }).reason,
    "audience-wider-now",
  );
  assert.equal(chart(draft, { visibility: "private" }).action, "create");
  // Nor does a chart of a Personal area leave it with its document.
  assert.equal(chart({ areaOwnerId: B }).reason, "audience-wider-now");
  assert.equal(
    chart({ areaOwnerId: B }, { personalOwnerId: A }).reason,
    "audience-wider-now",
  );
  assert.equal(
    chart({ areaOwnerId: B }, { personalOwnerId: B }).action,
    "create",
  );
});

test("the plan digest covers every decision field", () => {
  const items = [
    {
      path: "team/a.yaml",
      sourceDocumentId: A,
      sourceRevisionId: R,
      contentHash: DIGEST,
      kind: "diagram",
      title: "A",
      action: "create",
      disposition: "original-visibility",
      folderId: F,
      folderSource: "original",
      ownerId: B,
      authorId: B,
      visibility: "shared",
      targetDocumentId: A,
    },
  ];
  const base = {
    tenantId: T,
    manifestHash: DIGEST,
    fallbackFolderId: null,
    items,
  };
  const d = restorePlanDigest(base);
  assert.match(d, /^sha256:[a-f0-9]{64}$/);
  assert.equal(restorePlanDigest(structuredClone(base)), d);
  for (const [key, value] of [
    ["folderId", G],
    ["visibility", "private"],
    ["ownerId", A],
    ["authorId", A],
    ["folderSource", "fallback"],
    ["action", "append"],
    ["targetDocumentId", null],
    ["title", "B"],
    ["parentDocumentId", G],
  ])
    assert.notEqual(
      restorePlanDigest({ ...base, items: [{ ...items[0], [key]: value }] }),
      d,
      key,
    );
  assert.notEqual(restorePlanDigest({ ...base, fallbackFolderId: G }), d);
  assert.notEqual(
    restorePlanDigest({ ...base, manifestHash: `sha256:${"c".repeat(64)}` }),
    d,
  );
});

function fakeStore() {
  return {
    read: async () => {
      throw new Error("the store must not be read");
    },
    transaction: async () => {
      throw new Error("the store must not be written");
    },
  };
}
const entry = (bytes, extra = {}) => ({
  path: "team/a.yaml",
  area: "team",
  documentId: A,
  revisionId: R,
  contentHash: sha(bytes),
  byteLength: bytes.byteLength,
  kind: "diagram",
  visibility: "shared",
  title: "A",
  owner: { id: B, displayName: "B" },
  author: { id: B, displayName: "B" },
  folderId: F,
  ...extra,
});
const actor = { id: B };

test("the service refuses a backup whose bytes, format or tenant do not match before reading the store", async () => {
  const services = createRestoreServices({ store: fakeStore(), tenantId: T });
  const bytes = new TextEncoder().encode("kind: diagram\n");
  const backup = (over = {}, item = { entry: entry(bytes), bytes }) => ({
    format: RESTORE_FORMAT,
    formatVersion: RESTORE_FORMAT_VERSION,
    tenantId: T,
    manifestHash: DIGEST,
    areas: [{ path: "team", kind: "team", documentCount: 1 }],
    items: [item],
    ...over,
  });
  const code = async (b) =>
    services.preview({ actor, backup: b, requestId: "r" }).then(
      () => "none",
      (e) => e.code,
    );
  const changed = new TextEncoder().encode("kind: diagram\n#");
  assert.equal(
    await code(backup({}, { entry: entry(bytes), bytes: changed })),
    "backup-integrity-failed",
  );
  assert.equal(
    await code(backup({}, { entry: entry(bytes, { byteLength: 99 }), bytes })),
    "backup-integrity-failed",
  );
  assert.equal(
    await code(backup({ formatVersion: 2 })),
    "backup-format-unsupported",
  );
  assert.equal(
    await code(backup({ format: "other" })),
    "backup-format-unsupported",
  );
  assert.equal(await code(backup({ tenantId: F })), "backup-tenant-mismatch");
  assert.equal(
    await code(
      backup({}, { entry: entry(bytes, { documentId: "nope" }), bytes }),
    ),
    "backup-manifest-invalid",
  );
  // Who may read an item is never guessed: no author, no known area, no areas.
  for (const extra of [
    { author: undefined },
    { author: { id: "nope" } },
    { area: undefined },
    { area: "personal/somebody" },
  ])
    assert.equal(
      await code(backup({}, { entry: entry(bytes, extra), bytes })),
      "backup-manifest-invalid",
      JSON.stringify(extra),
    );
  for (const areas of [
    undefined,
    [{ path: "team", kind: "other" }],
    [{ path: "team", kind: "personal", owner: { id: "nope" } }],
    [
      { path: "team", kind: "team" },
      { path: "team", kind: "personal", owner: { id: B } },
    ],
  ])
    assert.equal(
      await code(backup({ areas })),
      "backup-manifest-invalid",
      JSON.stringify(areas),
    );
  await assert.rejects(
    services.apply({
      actor,
      backup: backup(),
      requestId: "r",
    }),
    { code: "invalid-input" },
  );
});

test("CLI arguments: preview by default, apply only with a plan digest", () => {
  const base = ["--backup", "b", "--actor", A];
  const parsed = parseRestoreArgs([...base, "--document", B, "--json"]);
  assert.equal(parsed.apply, false);
  assert.equal(parsed.json, true);
  assert.deepEqual(parsed.documentIds, [B]);
  assert.deepEqual(
    parseRestoreArgs([...base, "--path", "a", "--path", "b"]).paths,
    ["a", "b"],
  );
  assert.equal(
    parseRestoreArgs([...base, "--all", "--apply", "--expect-plan", DIGEST])
      .expectPlan,
    DIGEST,
  );
  for (const argv of [
    ["--actor", A, "--all"],
    ["--backup", "b", "--all"],
    ["--backup", "b", "--actor", "A", "--all"],
    base,
    [...base, "--all", "--document", B],
    [...base, "--document", B, "--document", B],
    [...base, "--document", "x"],
    [...base, "--all", "--apply"],
    [...base, "--all", "--expect-plan", DIGEST],
    [...base, "--all", "--apply", "--expect-plan", "sha256:x"],
    [...base, "--all", "--fallback-folder", "x"],
    [...base, "--all", "--backup", "c"],
    [...base, "--all", "stray"],
    [...base, "--all", "--unknown"],
  ])
    assert.throws(
      () => parseRestoreArgs(argv),
      { code: "usage" },
      argv.join(" "),
    );
});

test("CLI arguments: a restore test writes nothing, a recorded database test takes nothing else", () => {
  const base = ["--backup", "b", "--actor", A, "--all"];
  const tested = parseRestoreArgs([...base, "--fallback-folder", F, "--test"]);
  assert.equal(tested.test, true);
  assert.equal(tested.apply, false);
  assert.equal(parseRestoreArgs(base).test, false);
  const record = ["--actor", A, "--record-database-test"];
  for (const outcome of ["passed", "failed"])
    assert.equal(
      parseRestoreArgs([...record, outcome, "--json"]).recordDatabaseTest,
      outcome,
    );
  for (const argv of [
    [...base, "--test", "--apply", "--expect-plan", DIGEST],
    [...base, "--test", "--expect-plan", DIGEST],
    [...base, "--test", "--skip-review-history"],
    ["--backup", "b", "--actor", A, "--test"],
    ["--actor", A, "--all", "--test"],
    record,
    [...record, "ok"],
    [...record, "passed", "--backup", "b"],
    [...record, "passed", "--all"],
    [...record, "passed", "--document", B],
    [...record, "passed", "--test"],
    [...record, "passed", "--apply"],
    [...record, "passed", "--fallback-folder", F],
    ["--record-database-test", "passed"],
    ["--actor", "A", "--record-database-test", "passed"],
  ])
    assert.throws(
      () => parseRestoreArgs(argv),
      { code: "usage" },
      argv.join(" "),
    );
});

test("CLI environment: explicit database and identity only", () => {
  const env = {
    ATLAS_RESTORE_DATABASE_URL: "postgres://x",
    ATLAS_RESTORE_IDENTITY_CONFIG: "i.json",
    ATLAS_RESTORE_CLIENT_SECRET: "s",
    ATLAS_RESTORE_SESSION_TOKEN: "t",
  };
  assert.equal(loadRestoreEnvironment(env).tls, "verify");
  assert.throws(
    () => loadRestoreEnvironment({ ...env, ATLAS_RESTORE_DATABASE_URL: "" }),
    { code: "database-config-required" },
  );
  assert.throws(
    () =>
      loadRestoreEnvironment({ ...env, ATLAS_RESTORE_DATABASE_TLS: "maybe" }),
    { code: "database-config-required" },
  );
  for (const key of [
    "ATLAS_RESTORE_IDENTITY_CONFIG",
    "ATLAS_RESTORE_CLIENT_SECRET",
    "ATLAS_RESTORE_SESSION_TOKEN",
  ])
    assert.throws(() => loadRestoreEnvironment({ ...env, [key]: "" }), {
      code: "identity-required",
    });
  // DG-80: the identity settings as JSON (the Azure job), never both forms.
  const json = {
    ...env,
    ATLAS_RESTORE_IDENTITY_CONFIG: "",
    ATLAS_RESTORE_IDENTITY_CONFIG_JSON: "{}",
  };
  assert.equal(loadRestoreEnvironment(json).identityConfigJson, "{}");
  assert.equal(loadRestoreEnvironment(json).identityConfigPath, null);
  assert.throws(
    () =>
      loadRestoreEnvironment({
        ...env,
        ATLAS_RESTORE_IDENTITY_CONFIG_JSON: "{}",
      }),
    { code: "identity-required" },
  );
  assert.throws(
    () =>
      loadRestoreEnvironment({
        ...json,
        ATLAS_RESTORE_IDENTITY_CONFIG_JSON: "x".repeat(65537),
      }),
    { code: "identity-required" },
  );
  // DG-593: the server's own limits on tables, as its settings have them.
  assert.equal(
    loadRestoreEnvironment(env).tableLimits.rowsPerTable,
    TABLE_LIMIT_DEFAULTS.rowsPerTable,
  );
  assert.equal(
    loadRestoreEnvironment({
      ...env,
      [TABLE_LIMIT_SETTINGS.rowsPerTable]: "20",
    }).tableLimits.rowsPerTable,
    20,
  );
  assert.throws(
    () =>
      loadRestoreEnvironment({
        ...env,
        [TABLE_LIMIT_SETTINGS.rowsPerTable]: "no",
      }),
    { code: "table-limits-invalid" },
  );
  // Import's variables never configure a restore.
  assert.throws(
    () =>
      loadRestoreEnvironment({
        ATLAS_IMPORT_DATABASE_URL: "postgres://x",
      }),
    { code: "database-config-required" },
  );
});

test("DG-593: a restored table's cells follow its older text, or the restore of it fails", async () => {
  const given = {
    kind: "table",
    actor: { id: A },
    documentId: "d",
    beforeRevisionId: "r",
    yaml: "older",
  };
  const read = [];
  const tx = {
    revisions: {
      get: async (id) => {
        read.push(id);
        return { sourceBytes: new Uint8Array(Buffer.from("newer")) };
      },
    },
  };
  const calls = [];
  const applyTableDefinition = async (...args) => void calls.push(args);
  await rowsFollowText(tx, { ...given, applyTableDefinition });
  assert.deepEqual(read, ["r"]);
  assert.deepEqual(calls, [
    [
      tx,
      {
        actor: { id: A },
        documentId: "d",
        before: "newer",
        yaml: "older",
        approval: true,
      },
    ],
  ]);
  // Never skipped in silence, and a refusal reaches the write's transaction.
  await assert.rejects(rowsFollowText(tx, given), { code: "unavailable" });
  await assert.rejects(
    rowsFollowText(tx, {
      ...given,
      applyTableDefinition: async () => {
        throw new StoreError("invalid-content");
      },
    }),
    { code: "invalid-content" },
  );
  // Only a table has cells.
  await rowsFollowText(tx, { ...given, kind: "diagram" });
  assert.equal(calls.length, 1);
});

test("an older text written over a table takes its rows along, in the same transaction", () => {
  const source = readFileSync(
    new URL("../../server/managed/restore-services.mjs", import.meta.url),
    "utf8",
  );
  const appends = source.split("await tx.documents.append({").slice(1);
  assert.equal(appends.length, 1, "one place writes over a standing document");
  // The very next thing done after the version is written, before its result counts.
  assert.match(
    appends[0].slice(0, appends[0].indexOf("results.set(")),
    /\n {10}\}\);\n {10}await rowsFollowText\(tx, \{\n {12}applyTableDefinition: config\.applyTableDefinition,/,
  );
});

test("backup paths stay relative and inside the backup", () => {
  assert.equal(validBackupPath("team/a.yaml"), true);
  for (const p of [
    "",
    "/a",
    "a//b",
    "../a",
    "a/../b",
    "./a",
    "a\\b",
    "a\0b",
    7,
  ])
    assert.equal(validBackupPath(p), false, String(p));
});

function writeBackup(files, extra = {}, fields = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-restore-"));
  const items = [];
  for (const [path, text] of Object.entries(files)) {
    const bytes = Buffer.from(text);
    mkdirSync(join(dir, ...path.split("/").slice(0, -1)), { recursive: true });
    writeFileSync(join(dir, ...path.split("/")), bytes);
    items.push({
      path,
      contentHash: sha(bytes),
      byteLength: bytes.byteLength,
      ...fields[path],
    });
  }
  const manifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    tenantId: T,
    items,
    ...extra,
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  writeFileSync(join(dir, BACKUP_MANIFEST_NAME), manifestBytes);
  return { dir, manifest, manifestHash: sha(manifestBytes) };
}

test("the whole backup is verified against its manifest before anything is planned", async (t) => {
  const ok = writeBackup({ "team/a.yaml": "a\n", "personal/b.yaml": "b\n" });
  t.after(() => rmSync(ok.dir, { recursive: true, force: true }));
  const read = await readVerifiedBackup(ok.dir);
  assert.equal(read.manifestHash, ok.manifestHash);
  assert.equal(read.manifest.items.length, 2);
  const selected = await readSelectedItems(read.rootReal, [
    read.manifest.items[1],
  ]);
  assert.equal(Buffer.from(selected[0].bytes).toString(), "b\n");

  // Any listed file that changed, vanished, became a symlink or escapes refuses the run.
  const changed = writeBackup({ "team/a.yaml": "a\n" });
  t.after(() => rmSync(changed.dir, { recursive: true, force: true }));
  writeFileSync(join(changed.dir, "team", "a.yaml"), "tampered\n");
  await assert.rejects(readVerifiedBackup(changed.dir), {
    code: "backup-integrity-failed",
  });
  const missing = writeBackup({ "team/a.yaml": "a\n" });
  t.after(() => rmSync(missing.dir, { recursive: true, force: true }));
  rmSync(join(missing.dir, "team", "a.yaml"));
  await assert.rejects(readVerifiedBackup(missing.dir), {
    code: "backup-integrity-failed",
  });
  const linked = writeBackup({ "team/a.yaml": "a\n", "team/b.yaml": "a\n" });
  t.after(() => rmSync(linked.dir, { recursive: true, force: true }));
  rmSync(join(linked.dir, "team", "b.yaml"));
  symlinkSync(
    join(linked.dir, "team", "a.yaml"),
    join(linked.dir, "team", "b.yaml"),
  );
  await assert.rejects(readVerifiedBackup(linked.dir), {
    code: "backup-integrity-failed",
  });
  const escaping = writeBackup(
    {},
    { items: [{ path: "../x.yaml", contentHash: DIGEST, byteLength: 1 }] },
  );
  t.after(() => rmSync(escaping.dir, { recursive: true, force: true }));
  await assert.rejects(readVerifiedBackup(escaping.dir), {
    code: "backup-integrity-failed",
  });
  // A non-item file the manifest lists (an image, a comment file) is verified too.
  const extraFile = writeBackup(
    { "team/a.yaml": "a\n" },
    {
      documentImages: {
        files: [{ path: "document-images/x.png", contentHash: DIGEST }],
      },
    },
  );
  t.after(() => rmSync(extraFile.dir, { recursive: true, force: true }));
  await assert.rejects(readVerifiedBackup(extraFile.dir), {
    code: "backup-integrity-failed",
  });
  const noManifest = mkdtempSync(join(tmpdir(), "atlas-restore-"));
  t.after(() => rmSync(noManifest, { recursive: true, force: true }));
  await assert.rejects(readVerifiedBackup(noManifest), {
    code: "backup-manifest-invalid",
  });
});

test("the CLI refuses a tampered backup before it opens the database", async (t) => {
  const b = writeBackup({ "team/a.yaml": "a\n" });
  t.after(() => rmSync(b.dir, { recursive: true, force: true }));
  writeFileSync(join(b.dir, "team", "a.yaml"), "b\n");
  let opened = false;
  await assert.rejects(
    runRestoreCli({
      argv: ["--backup", b.dir, "--actor", A, "--all"],
      env: {
        ATLAS_RESTORE_DATABASE_URL: "postgres://x",
        ATLAS_RESTORE_IDENTITY_CONFIG: "i.json",
        ATLAS_RESTORE_CLIENT_SECRET: "s",
        ATLAS_RESTORE_SESSION_TOKEN: "t",
      },
      deps: {
        createStore: () => {
          opened = true;
          return {};
        },
      },
    }),
    { code: "backup-integrity-failed" },
  );
  assert.equal(opened, false);
});

test("the terminal report escapes control and bidi characters and names the rerun", () => {
  const text = formatRestoreReport({
    mode: "preview",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: ["blocks", "images"] },
    summary: { create: 1 },
    items: [
      {
        action: "create",
        path: "team/‮a.yaml",
        title: "x\u001b[2J",
        folderSource: "original",
        folderId: F,
        visibility: "private",
        disposition: "private-draft",
        valid: false,
        diagnosticCount: 2,
      },
    ],
  });
  assert.equal(text.includes(String.fromCodePoint(0x1b)), false);
  assert.equal(text.includes(String.fromCodePoint(0x202e)), false);
  assert.match(text, /\\u202e/);
  assert.match(text, /private draft/);
  assert.match(text, /Not restored: blocks, images\./);
  assert.match(text, new RegExp(`--apply --expect-plan ${DIGEST}`));
});

test("the terminal report says in words why a private draft finds no folder its author reads", () => {
  const text = formatRestoreReport({
    mode: "preview",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: [] },
    summary: { rejected: 1 },
    items: [
      {
        action: "rejected",
        path: "team/Draft.yaml",
        title: "Draft",
        reason: "fallback-unreadable-by-author",
      },
    ],
  });
  const why =
    /fallback-unreadable-by-author[ ,:].*its author cannot read the fallback folder and has no Personal area here; Atlas grants nobody a folder/;
  const [items, left] = text.split("Will not be restored");
  assert.match(items, why);
  assert.match(left, why);
});

test("the terminal report says in words that a chart's own table is not restored", () => {
  const text = formatRestoreReport({
    mode: "preview",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: [] },
    summary: { rejected: 1 },
    items: [
      {
        action: "rejected",
        path: "tables/Data.yaml",
        title: "Data",
        reason: CHART_TABLE_REFUSED,
      },
    ],
  });
  const [, left] = text.split("Will not be restored");
  assert.match(
    left,
    /a chart's own data table cannot be restored from a backup yet/,
  );
});

test("DG-591: a report that makes a table says its sharing and downloads must be checked", () => {
  const report = (mode, items) =>
    formatRestoreReport(
      {
        mode,
        manifestHash: DIGEST,
        planDigest: DIGEST,
        scope: { notRestored: [] },
        results: {},
        items: items.map((item) => ({
          path: "team/t.yaml",
          title: "T",
          sourceDocumentId: B,
          ...item,
        })),
      },
      { titles: false },
    );
  const line =
    /shared with, and whether its rows may be downloaded, are not part of this backup\. Its owner must check both before sharing the table again\./g;
  const table = { kind: "table", action: "create" };
  const made = { ...table, result: "created" };
  for (const text of [
    report("preview", [table, table]),
    report("apply", [made, made, { ...table, result: "failed" }]),
  ])
    assert.equal(text.match(line)?.length, 1, text);
  for (const text of [
    // A new version of a table that is here keeps the sharing it has.
    report("preview", [{ kind: "table", action: "append" }]),
    report("preview", [{ kind: "table", action: "rejected" }]),
    report("preview", [{ kind: "doc", action: "create" }]),
    report("apply", [{ ...table, result: "failed" }]),
    report("apply", [{ ...table, result: "not-applied" }]),
  ])
    assert.doesNotMatch(text, line);
});

// DG-80: the CLI with every seam stubbed: the session's age decides.
const IDENTITY_JSON = JSON.stringify({
  tenantId: T,
  clientId: "44444444-4444-4444-8444-444444444444",
  origin: "https://atlas.example.test",
  callbackUrl: "https://atlas.example.test/api/auth/callback",
  eligibilityGroupIds: [G],
  membershipMode: "direct",
  readinessObjectId: "66666666-6666-4666-8666-666666666666",
  absoluteSessionMs: 3600000,
  idleSessionMs: 1800000,
  evidenceMaxAgeMs: 300000,
  attemptTtlMs: 600000,
  networkTimeoutMs: 5000,
  maxGraphPages: 10,
  maxGraphResults: 1000,
  maxGraphResponseBytes: 1048576,
});
async function stubbedRestore(
  t,
  {
    createdAt,
    at,
    args = null,
    backup = { "team/a.yaml": "a\n" },
    fields = {},
    preview = () => ({ mode: "preview", items: [] }),
    recordTest = () => {},
    apply = async () => assert.fail("nothing was applied"),
    writeRows = null,
    ...rest
  },
) {
  const b = writeBackup(backup, {}, fields);
  t.after(() => rmSync(b.dir, { recursive: true, force: true }));
  const calls = {
    sessions: [],
    services: [],
    previews: 0,
    tests: [],
    closed: 0,
    opened: 0,
  };
  const run = runRestoreCli({
    ...rest,
    argv: args?.(b.dir) ?? ["--backup", b.dir, "--actor", A, "--all"],
    env: {
      ATLAS_RESTORE_DATABASE_URL: "postgres://x",
      ATLAS_RESTORE_IDENTITY_CONFIG_JSON: IDENTITY_JSON,
      ATLAS_RESTORE_CLIENT_SECRET: "s",
      ATLAS_RESTORE_SESSION_TOKEN: "t",
    },
    now: () => at,
    deps: {
      createStore: () => ({
        ready: async () => {
          calls.opened++;
          return true;
        },
        close: async () => {
          calls.closed++;
        },
        transaction: async (fn) =>
          fn({
            ...(writeRows && { write() {}, query: writeRows }),
            sessions: {
              getValid: async (input) => {
                calls.sessions.push(input);
                return createdAt === null
                  ? null
                  : { id: R, createdAt: new Date(createdAt).toISOString() };
              },
            },
          }),
      }),
      createIdentity: () => ({
        authenticate: async () => ({
          id: A,
          sessionId: R,
          sessionVersion: "3",
        }),
      }),
      createRestoreServices: (given) => {
        calls.services.push(given);
        return {
          preview: async () => {
            calls.previews++;
            return preview();
          },
          apply,
          recordTest: async ({ actor, requestId, test }) => {
            assert.equal(actor.id, A);
            assert.match(requestId, /^restore-/);
            calls.tests.push(test);
            return recordTest();
          },
        };
      },
    },
  });
  return { run, calls };
}

test("a restore refuses a session signed in more than 15 minutes ago", async (t) => {
  const at = Date.parse("2026-12-01T10:00:00Z");
  const fresh = await stubbedRestore(t, {
    createdAt: at - 15 * 60 * 1000,
    at,
  });
  assert.equal((await fresh.run).mode, "preview");
  assert.equal(fresh.calls.previews, 1);
  // DG-593: a restored table's cells follow its text, by the server's own rule.
  assert.equal(typeof fresh.calls.services[0].applyTableDefinition, "function");
  assert.deepEqual(fresh.calls.sessions, [
    { id: R, version: "3", now: new Date(at) },
  ]);
  for (const createdAt of [at - 15 * 60 * 1000 - 1, null]) {
    const old = await stubbedRestore(t, { createdAt, at });
    await assert.rejects(old.run, { code: "session-too-old" });
    assert.equal(old.calls.previews, 0);
    assert.equal(old.calls.closed, 1);
  }
});

// DG-572: the same seams, with --test and --record-database-test.
const AT = Date.parse("2026-12-01T10:00:00Z");
const TEST_COMMIT = "c".repeat(40);
const restoreTest = (t, options = {}) =>
  stubbedRestore(t, {
    createdAt: AT,
    at: AT,
    commit: TEST_COMMIT,
    args: (dir) => ["--backup", dir, "--actor", A, "--all", "--test"],
    ...options,
  });
const fault = (code) => Object.assign(new Error("a secret"), { code });

test("a restore test plans the restore, writes no content and records how it ended", async (t) => {
  const items = [
    { action: "create" },
    { action: "rejected", reason: "folder-missing" },
  ];
  const passed = await restoreTest(t, { preview: () => ({ items }) });
  const result = await passed.run;
  const counts = { restorable: 1, heldBack: 1, unusable: 0 };
  assert.deepEqual(result.test, {
    kind: "documents",
    outcome: "passed",
    counts,
    recorded: true,
  });
  assert.equal(result.report.items, items);
  assert.equal(restoreFailed(result), false);
  assert.equal(passed.calls.previews, 1);
  assert.equal(passed.calls.closed, 1);
  assert.equal(passed.calls.tests.length, 1);
  const [{ manifestHash, ...recorded }] = passed.calls.tests;
  assert.match(manifestHash, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(recorded, {
    kind: "documents",
    outcome: "passed",
    counts,
    commit: TEST_COMMIT,
  });

  // A document whose own file can never be restored fails the test.
  const unusable = await restoreTest(t, {
    preview: () => ({
      items: [...items, { action: "rejected", reason: "not-utf8" }],
    }),
  });
  const failed = await unusable.run;
  assert.equal(failed.test.code, "documents-unusable");
  assert.equal(failed.test.counts.unusable, 1);
  assert.equal(restoreFailed(failed), true);
  assert.equal(unusable.calls.tests[0].outcome, "failed");
});

test("a backup that fails its checks or cannot be fetched is a recorded, failed restore test", async (t) => {
  const tampered = await restoreTest(t, {
    args: (dir) => {
      writeFileSync(join(dir, "team", "a.yaml"), "b\n");
      return ["--backup", dir, "--actor", A, "--all", "--test"];
    },
  });
  assert.deepEqual((await tampered.run).test, {
    kind: "documents",
    outcome: "failed",
    code: "backup-integrity-failed",
    recorded: true,
  });
  assert.equal(tampered.calls.previews, 0);
  assert.deepEqual(tampered.calls.tests, [
    {
      kind: "documents",
      outcome: "failed",
      code: "backup-integrity-failed",
      commit: TEST_COMMIT,
    },
  ]);

  const unfetched = await restoreTest(t, {
    failure: fault("git-fetch-failed"),
  });
  assert.equal((await unfetched.run).test.code, "git-fetch-failed");
  assert.equal(unfetched.calls.previews, 0);
  assert.equal(unfetched.calls.tests[0].code, "git-fetch-failed");

  const refused = await restoreTest(t, {
    preview: () => {
      throw fault("backup-tenant-mismatch");
    },
  });
  assert.equal((await refused.run).test.code, "backup-tenant-mismatch");
  assert.equal(refused.calls.tests.length, 1);
});

test("a restore test that did not run is an error, never a failed or a passed test", async (t) => {
  // A fault outside the backup, and a session that is too old.
  const unavailable = await restoreTest(t, {
    preview: () => {
      throw fault("store-unavailable");
    },
  });
  await assert.rejects(unavailable.run, { code: "store-unavailable" });
  assert.deepEqual(unavailable.calls.tests, []);
  const old = await restoreTest(t, { createdAt: null });
  await assert.rejects(old.run, { code: "session-too-old" });
  assert.deepEqual(old.calls.tests, []);

  // A pass counts only once it is recorded ...
  const recordTest = () => {
    throw fault("store-unavailable");
  };
  const lost = await restoreTest(t, { recordTest });
  await assert.rejects(lost.run, { code: "store-unavailable" });
  // ... but a failure is said even when nobody could record it.
  const unrecorded = await restoreTest(t, {
    recordTest,
    failure: fault("git-fetch-failed"),
  });
  const { test: ended } = await unrecorded.run;
  assert.equal(ended.outcome, "failed");
  assert.equal(ended.recorded, false);
});

test("a test restore of the database is recorded as the operator says, without a backup", async (t) => {
  for (const outcome of ["passed", "failed"]) {
    const recorded = await restoreTest(t, {
      args: () => ["--actor", A, "--record-database-test", outcome],
    });
    const result = await recorded.run;
    assert.deepEqual(result, {
      test: { kind: "database", outcome, recorded: true },
      report: null,
    });
    assert.equal(restoreFailed(result), outcome === "failed");
    assert.deepEqual(recorded.calls.tests, [{ kind: "database", outcome }]);
    assert.equal(recorded.calls.previews, 0);
  }
  const old = await restoreTest(t, {
    createdAt: AT - RESTORE_SESSION_MAX_AGE_MS - 1,
    args: () => ["--actor", A, "--record-database-test", "passed"],
  });
  await assert.rejects(old.run, { code: "session-too-old" });
  assert.deepEqual(old.calls.tests, []);
});

test("the last line of a restore test is the one the alert reads, and says nothing about a document", async (t) => {
  const { run } = await restoreTest(t, {
    preview: () => ({
      mode: "preview",
      manifestHash: DIGEST,
      planDigest: DIGEST,
      scope: { notRestored: [] },
      summary: {},
      items: [],
    }),
  });
  const text = formatRestoreTest(await run);
  assert.deepEqual(JSON.parse(text.trimEnd().split("\n").at(-1)), {
    restoreTest: "passed",
    kind: "documents",
    restorable: 0,
    heldBack: 0,
    unusable: 0,
    recorded: true,
  });
});

test("the job's report names documents by ID, never by path or title", () => {
  const report = {
    mode: "preview",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: ["blocks"] },
    summary: { create: 1 },
    items: [
      {
        action: "create",
        sourceDocumentId: A,
        path: "team/Secret plans.yaml",
        title: "Secret plans",
        folderSource: "original",
        folderId: F,
        visibility: "private",
      },
    ],
  };
  const text = formatRestoreReport(report, { titles: false });
  assert.match(text, new RegExp(`create  document ${A}`));
  assert.equal(text.includes("Secret"), false);
  assert.match(formatRestoreReport(report), /Secret plans/);
});

test("the report says which document a restored chart belongs to", () => {
  const text = formatRestoreReport({
    mode: "preview",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: [] },
    summary: { create: 1 },
    items: [
      {
        action: "create",
        path: "team/c.yaml",
        title: "C",
        folderSource: "parent",
        folderId: F,
        parentDocumentId: A,
        visibility: "shared",
        disposition: "original-visibility",
      },
    ],
  });
  assert.match(text, new RegExp(`new chart of ${A}, shared`));
  assert.doesNotMatch(text, /parent folder/);
});

test("the report ends with what was not restored, each with its reason", () => {
  const report = {
    mode: "preview",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: ["blocks"] },
    summary: { rejected: 1, create: 1 },
    items: [
      {
        action: "rejected",
        reason: "author-missing",
        sourceDocumentId: A,
        path: "team/Secret plans.yaml",
        title: "Secret plans",
      },
      { action: "create", sourceDocumentId: B, path: "b.yaml", title: "B" },
    ],
  };
  assert.match(
    formatRestoreReport(report),
    /Will not be restored \(1\):\n {2}author-missing {2}team\/Secret plans\.yaml/,
  );
  const job = formatRestoreReport(report, { titles: false });
  assert.match(job, new RegExp(`author-missing {2}document ${A}`));
  assert.equal(job.includes("Secret"), false);
  const applied = formatRestoreReport({
    ...report,
    mode: "apply",
    items: [
      { ...report.items[0], result: "not-applied" },
      { ...report.items[1], result: "failed", code: "precondition-failed" },
    ],
  });
  assert.match(applied, /Not restored \(2\):/);
  assert.match(applied, /\n {2}precondition-failed {2}b\.yaml/);
  assert.equal(
    formatRestoreReport({ ...report, items: [report.items[1]] }).includes(
      "Will not be restored",
    ),
    false,
  );
});

// DG-594: a table comes back with its rows from the nightly row dump.
const TABLE = "00000000-0000-4000-8000-0000000000cc",
  STORE = "00000000-0000-4000-8000-0000000000dd";
/**
 * A row dump file as the nightly job writes it: one store of `rows` rows. Only `lines` puts rows
 * and entries of answers in it, after the store.
 */
function writeDump(
  dir,
  {
    tenantId = T,
    name = "table-rows-2026-12-01.dump",
    rows = "3",
    damage = false,
    version = 1,
    lines: more = [],
    copies = [],
  } = {},
) {
  const lines = [
    {
      t: "header",
      format: "atlas-table-rows",
      version,
      tenantId,
      takenAt: "2026-12-01T02:00:00.000Z",
    },
    {
      t: "store",
      id: STORE,
      documentId: TABLE,
      changeSeq: "5",
      rowCount: rows,
      bytes: "0",
      tail: "0",
      createdAt: "2026-11-01 00:00:00+00",
    },
    ...copies,
    ...more,
  ].map((o) => `${JSON.stringify(o)}\n`);
  const count = (t) => more.filter((o) => o.t === t).length;
  const hash = createHash("sha256");
  for (const l of lines) hash.update(l);
  const end = {
    t: "end",
    counts: {
      stores: 1 + copies.length,
      rows: count("row"),
      links: 0,
      changes: 0,
      ...(version > 3 && { answers: count("answer") }),
    },
    sha256: damage ? DIGEST : `sha256:${hash.digest("hex")}`,
  };
  const path = join(dir, name);
  writeFileSync(path, gzipSync(lines.join("") + `${JSON.stringify(end)}\n`));
  return path;
}

test("CLI arguments: the row dump, or restoring tables empty on purpose, never both and never in a test", () => {
  const base = ["--backup", "b", "--actor", A, "--all"];
  assert.equal(parseRestoreArgs([...base, "--table-rows", "d"]).tableRows, "d");
  assert.equal(parseRestoreArgs(base).tableRows, null);
  assert.equal(
    parseRestoreArgs([...base, "--without-table-rows"]).withoutTableRows,
    true,
  );
  for (const argv of [
    [...base, "--table-rows", "d", "--without-table-rows"],
    [...base, "--table-rows", "d", "--table-rows", "e"],
    [...base, "--table-rows"],
    [...base, "--test", "--table-rows", "d"],
    [...base, "--test", "--without-table-rows"],
    ["--actor", A, "--record-database-test", "passed", "--table-rows", "d"],
  ])
    assert.throws(
      () => parseRestoreArgs(argv),
      { code: "usage" },
      argv.join(" "),
    );
});

test("a selection with a table needs its row dump, checked whole before the database is opened", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-restore-dump-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const table = (args) => ({
    createdAt: AT,
    at: AT,
    backup: { "team/t.yaml": "table: 1\n" },
    fields: { "team/t.yaml": { kind: "table", documentId: TABLE } },
    args: (b) => ["--backup", b, "--actor", A, "--all", ...args],
    preview: () => ({
      mode: "preview",
      items: [{ kind: "table", sourceDocumentId: TABLE, action: "create" }],
    }),
  });
  // No dump and no choice: refused, the database never opened.
  const none = await stubbedRestore(t, table([]));
  await assert.rejects(none.run, { code: "table-rows-required" });
  assert.equal(none.calls.opened, 0);
  // A dump that is a folder, a link, misnamed, damaged or of another installation.
  const good = writeDump(dir);
  symlinkSync(good, join(dir, "table-rows-2026-12-02.dump"));
  for (const [path, code] of [
    [dir, "table-rows-dump-invalid"],
    [join(dir, "table-rows-2026-12-02.dump"), "table-rows-dump-invalid"],
    [join(dir, "missing.dump"), "table-rows-dump-invalid"],
    [writeDump(dir, { name: "rows.dump" }), "table-rows-dump-invalid"],
    [
      writeDump(dir, { name: "table-rows-2026-12-03.dump", damage: true }),
      "table-rows-dump-invalid",
    ],
    [
      writeDump(dir, { name: "table-rows-2026-12-04.dump", rows: "x" }),
      "table-rows-dump-invalid",
    ],
    [
      writeDump(dir, { name: "table-rows-2026-12-05.dump", tenantId: F }),
      "table-rows-dump-tenant-mismatch",
    ],
  ]) {
    const run = await stubbedRestore(t, table(["--table-rows", path]));
    await assert.rejects(run.run, { code }, path);
    assert.equal(run.calls.opened, 0, path);
  }
  // With the dump, the preview names each table's rows.
  const planned = await stubbedRestore(t, table(["--table-rows", good]));
  const report = await planned.run;
  assert.equal(report.tableRows.dump, "table-rows-2026-12-01.dump");
  assert.match(report.tableRows.sha256, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(report.tableRows.tables, [
    { sourceDocumentId: TABLE, rows: 3, changes: 5, inDump: true },
  ]);
  const read = await readTableRowsDump(good, { cwd: dir, tenantId: T });
  assert.deepEqual(
    [...read.stores],
    [[TABLE, { storeId: STORE, rows: "3", changes: "5" }]],
  );
  // Restoring the tables empty is a stated choice; the report then names no dump.
  const empty = await stubbedRestore(t, table(["--without-table-rows"]));
  assert.equal((await empty.run).tableRows, undefined);
  // A selection without a table needs neither.
  const plain = await stubbedRestore(t, { createdAt: AT, at: AT });
  assert.equal((await plain.run).mode, "preview");
  // ... and a row dump named for it is refused: it would restore nothing.
  const unused = await stubbedRestore(t, {
    createdAt: AT,
    at: AT,
    args: (b) => ["--backup", b, "--actor", A, "--all", "--table-rows", good],
  });
  await assert.rejects(unused.run, { code: "table-rows-unused" });
  assert.equal(unused.calls.opened, 0);
});

test("the report names each table's rows by document ID, and a failed row step fails the run", () => {
  const base = {
    mode: "apply",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: [] },
    results: { created: 1 },
    items: [
      { action: "create", result: "created", path: "team/t.yaml", title: "T" },
    ],
  };
  const tableRows = {
    dump: "table-rows-2026-12-01.dump",
    sha256: DIGEST,
    result: "applied",
    tables: [
      { sourceDocumentId: TABLE, rows: 3, result: "restored" },
      { sourceDocumentId: A, rows: 0, result: "new-document", documentId: B },
      {
        sourceDocumentId: F,
        rows: 0,
        result: "skipped",
        reason: "store-in-use",
      },
    ],
  };
  const text = formatRestoreReport({ ...base, tableRows }, { titles: false });
  assert.match(text, new RegExp(`document ${TABLE}: 3 rows restored`));
  assert.match(
    text,
    new RegExp(
      `document ${A}: restored as a new document; its rows stay with the table in the Trash \\(now ${B}\\)`,
    ),
  );
  assert.match(
    text,
    new RegExp(`document ${F}: rows left as they are \\(store-in-use\\)`),
  );
  assert.equal(restoreFailed({ ...base, tableRows }), false);
  const failed = {
    ...tableRows,
    result: "failed",
    code: "table-rows-dump-invalid",
  };
  assert.equal(restoreFailed({ ...base, tableRows: failed }), true);
  assert.match(
    formatRestoreReport({ ...base, tableRows: failed }),
    /failed \(table-rows-dump-invalid\); the documents above are written, no row is/,
  );
});

// DG-593: the copies publications show, by the copy's ID only.
const aCopy = (n, over = {}) => ({
  t: "store",
  id: `00000000-0000-4000-8000-0000000001${n}`,
  documentId: null,
  kind: "source",
  shownIn: TABLE,
  sourceStoreId: STORE,
  proposalId: R,
  shownColumns: '{"columns": []}',
  sourceDocumentId: TABLE,
  sourceView: null,
  historyFrom: "0",
  changeSeq: "0",
  rowCount: "0",
  bytes: "0",
  tail: "0",
  createdAt: "2026-11-01 00:00:00+00",
  ...over,
});
const inPublic = { kind: "copy", sourceDocumentId: null, shownColumns: null };

test("a row dump that holds published copies is read, and a table counts its own rows, not a copy's (DG-593)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-restore-copies-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const copies = [
    aCopy(11, { ...inPublic, rowCount: "7" }),
    aCopy(12, { rowCount: "8" }),
    // A table that is only in Public has no rows of its own.
    aCopy(13, { ...inPublic, shownIn: B, rowCount: "9" }),
    aCopy(14, { shownIn: A }),
  ];
  const read = (list) =>
    readTableRowsDump(writeDump(dir, { copies: list }), {
      cwd: dir,
      tenantId: T,
    });
  assert.deepEqual(
    [...(await read(copies)).stores],
    [
      [TABLE, { storeId: STORE, rows: "3", changes: "5" }],
      [B, { storeId: copies[2].id, rows: "9", changes: "0" }],
    ],
  );
  await assert.rejects(read([aCopy(11, { shownIn: 5 })]), {
    code: "table-rows-dump-invalid",
  });
});

test("restore-managed --table-rows takes a dump with published copies, in a preview and with --apply: the table keeps its own result, and a lost copy is named (DG-593)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-restore-beside-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [kept, lost] = [
    aCopy(11, inPublic),
    // Taken from a table that is not there any more.
    aCopy(12, { sourceStoreId: F, sourceDocumentId: B }),
  ];
  const item = {
    kind: "table",
    sourceDocumentId: TABLE,
    documentId: TABLE,
    action: "create",
    path: "team/t.yaml",
    title: "T",
  };
  const dump = writeDump(dir, { rows: "0", copies: [kept, lost] });
  const command = (...more) => ({
    createdAt: AT,
    at: AT,
    backup: { "team/t.yaml": "table: 1\n" },
    fields: { "team/t.yaml": { kind: "table", documentId: TABLE } },
    args: (b) => [
      ...["--backup", b, "--actor", A, "--all", "--table-rows", dump],
      ...more,
    ],
  });
  const preview = await stubbedRestore(t, {
    ...command(),
    preview: () => ({ mode: "preview", items: [item] }),
  });
  assert.deepEqual((await preview.run).tableRows.tables, [
    { sourceDocumentId: TABLE, rows: 0, changes: 5, inDump: true },
  ]);
  const { run } = await stubbedRestore(t, {
    ...command("--apply", "--expect-plan", DIGEST),
    apply: async () => ({
      mode: "apply",
      manifestHash: DIGEST,
      planDigest: DIGEST,
      scope: { notRestored: [] },
      results: { created: 1 },
      items: [{ ...item, result: "created" }],
    }),
    writeRows: async (sql) => {
      if (sql.startsWith("WITH gone AS"))
        return { rows: [{ leftOut: 1, undecided: 0, links: 0 }] };
      if (sql.includes("AS without_author"))
        return { rows: [{ without_author: 0 }] };
      if (sql.includes("FROM public.documents d"))
        return { rowCount: 1, rows: [{}] };
      return { rowCount: 0, rows: [] };
    },
  });
  const { tableRows } = await run;
  assert.equal(tableRows.result, "applied");
  assert.equal(tableRows.tables[0].result, "restored");
  assert.equal(tableRows.tables[0].rows, 0);
  assert.deepEqual(tableRows.copies, [
    { storeId: kept.id, leftOut: 1, undecided: 0 },
  ]);
  assert.deepEqual(tableRows.copiesSkipped, [
    { storeId: lost.id, reason: "source-gone" },
  ]);
});

test("the report says what became of each published copy by its ID, and which rows were left out (DG-593)", () => {
  const [full, cut, gone, kept, bare] = [11, 12, 13, 14, 15].map(
    (n) => aCopy(n).id,
  );
  const text = formatRestoreReport({
    mode: "apply",
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: [] },
    results: { created: 1 },
    items: [],
    tableRows: {
      dump: "table-rows-2026-12-01.dump",
      sha256: DIGEST,
      result: "applied",
      tables: [{ sourceDocumentId: TABLE, rows: 3, result: "restored" }],
      copies: [
        { storeId: full, leftOut: 0, undecided: 0 },
        { storeId: cut, leftOut: 1, undecided: 2, emptied: 3 },
        { storeId: bare, leftOut: 0, undecided: 0, emptied: 1 },
      ],
      copiesSkipped: [
        { storeId: gone, reason: "source-gone" },
        { storeId: kept, reason: "store-in-use" },
      ],
    },
  });
  for (const line of [
    `  copy ${cut}: 1 row left out, deleted from the table since the dump; 2 rows left out, because Atlas could not tell whether they were deleted since the dump; 3 cells left empty, because a row they were made from is gone`,
    `  copy ${bare}: 1 cell left empty, because a row they were made from is gone`,
    `  copy ${gone}: not brought back, because the table it was taken from is gone (source-gone)`,
    `  copy ${kept}: left as it is (store-in-use)`,
  ])
    assert.ok(text.split("\n").includes(line), `${line}\n${text}`);
  assert.ok(!text.includes(full));
});

test("an answer the same person already gave ends the row step with its own plain sentence, without the person (DG-590)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-restore-clash-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const item = {
    kind: "table",
    sourceDocumentId: TABLE,
    documentId: TABLE,
    action: "create",
    path: "team/t.yaml",
    title: "T",
  };
  // As the store of server/managed/postgres.mjs hands on what its callback throws.
  const { run } = await stubbedRestore(t, {
    createdAt: AT,
    at: AT,
    backup: { "team/t.yaml": "table: 1\n" },
    fields: { "team/t.yaml": { kind: "table", documentId: TABLE } },
    args: (b) => [
      ...["--backup", b, "--actor", A, "--all"],
      ...["--table-rows", writeDump(dir), "--apply", "--expect-plan", DIGEST],
    ],
    apply: async () => ({
      mode: "apply",
      manifestHash: DIGEST,
      planDigest: DIGEST,
      scope: { notRestored: [] },
      results: { created: 1 },
      items: [{ ...item, result: "created" }],
    }),
    writeRows: async () => {
      throw storeError(
        new CliError("table-rows-answer-clash", "not shown here"),
        "callback",
      );
    },
  });
  const report = await run;
  assert.equal(report.tableRows.result, "failed");
  assert.equal(report.tableRows.code, "table-rows-answer-clash");
  assert.equal(restoreFailed(report), true);
  const text = formatRestoreReport(report);
  assert.match(
    text,
    /: failed \(table-rows-answer-clash\); the documents above are written, no row is\. This form already has an answer from the same person in another table\.\n/,
  );
  assert.doesNotMatch(text, /Run the same restore again/);
});

test("a preview and a restore say how many answers come back without a known author, never whose or which (DG-590)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-restore-authors-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const row = (n) => `00000000-0000-4000-8000-0000000001${n}`;
  const answer = (n, over = {}) => ({
    t: "row",
    storeId: STORE,
    id: row(n),
    position: "1",
    cells: '{"Name":"Said in private"}',
    version: 1,
    createdBy: F,
    createdAt: "2026-11-01 00:00:00+00",
    updatedBy: F,
    updatedAt: "2026-11-01 00:00:00+00",
    viaForm: F,
    privateAnswer: true,
    ...over,
  });
  // Two answers nobody can be named for, one that names its author, one plain row.
  const rows = [
    answer("01"),
    answer("02"),
    answer("03", { createdBy: B }),
    answer("04", { createdBy: B, viaForm: null }),
  ];
  const entry = (n) => ({
    t: "answer",
    storeId: STORE,
    rowId: row(n),
    formId: F,
    respondent: B,
    once: true,
    at: "2026-11-01 00:00:00+00",
    goneAt: null,
  });
  const known = [entry("01"), entry("02"), entry("03")];
  const item = {
    kind: "table",
    sourceDocumentId: TABLE,
    targetDocumentId: TABLE,
    action: "create",
    path: "team/t.yaml",
    title: "T",
  };
  const base = {
    manifestHash: DIGEST,
    planDigest: DIGEST,
    scope: { notRestored: [] },
    results: { created: 1 },
  };
  const asked = [];
  let files = 0;
  const restore = async (
    dump,
    { apply = false, over = {}, found = 0 } = {},
  ) => {
    asked.length = 0;
    const path = writeDump(dir, {
      name: `table-rows-2026-12-${String(++files).padStart(2, "0")}.dump`,
      ...dump,
    });
    const { run } = await stubbedRestore(t, {
      createdAt: AT,
      at: AT,
      backup: { "team/t.yaml": "table: 1\n" },
      fields: { "team/t.yaml": { kind: "table", documentId: TABLE } },
      args: (b) => [
        ...["--backup", b, "--actor", A, "--all", "--table-rows", path],
        ...(apply ? ["--apply", "--expect-plan", DIGEST] : []),
      ],
      preview: () => ({
        ...base,
        mode: "preview",
        items: [{ ...item, ...over }],
      }),
      apply: async () => ({
        ...base,
        mode: "apply",
        items: [{ ...item, documentId: TABLE, result: "created" }],
      }),
      // A database with the document and no store of it; `found` is what either count answers.
      writeRows: async (sql, values) => {
        if (sql.includes("AS without_author")) {
          asked.push({ sql, values });
          return { rowCount: 1, rows: [{ without_author: found }] };
        }
        if (sql.includes("reapply_table_erasures("))
          return { rowCount: 1, rows: [{ erased: 0 }] };
        if (sql.startsWith("INSERT INTO public.form_answers("))
          return { rowCount: JSON.parse(values[0]).length, rows: [] };
        return {
          rowCount: sql.includes("FROM public.documents d") ? 1 : 0,
          rows: [],
        };
      },
    });
    const report = await run;
    return { tableRows: report.tableRows, text: formatRestoreReport(report) };
  };
  const silent = ({ tableRows, text }) => {
    assert.equal("answersWithoutAuthor" in tableRows, false);
    assert.doesNotMatch(text, /without a known author/);
  };
  const nameless = ({ tableRows, text }) =>
    assert.doesNotMatch(
      JSON.stringify(tableRows) + text,
      new RegExp([row("0"), F, B, STORE, "Said in private"].join("|")),
    );

  // The preview asks the database about the two, by id, and shows only its number.
  for (const version of [2, 3, 4]) {
    const preview = await restore({ version, lines: rows }, { found: 2 });
    assert.equal(preview.tableRows.answersWithoutAuthor, 2);
    assert.match(
      preview.text,
      /\n {2}2 answers will come back without a known author(\n|$)/,
    );
    nameless(preview);
    assert.equal(asked.length, 1);
    assert.deepEqual(JSON.parse(asked[0].values[0]), [
      { store_id: STORE, row_id: row("01"), document_id: TABLE },
      { store_id: STORE, row_id: row("02"), document_id: TABLE },
    ]);
    assert.equal(asked[0].values[1], T);
  }
  // Only the preview asks, so an apply does not even collect them.
  const plain = writeDump(dir, {
    name: "table-rows-2026-11-01.dump",
    version: 3,
    lines: rows,
  });
  const collected = async (more) =>
    (await readTableRowsDump(plain, { cwd: dir, tenantId: T, ...more }))
      .withoutAuthor.length;
  assert.equal(await collected(), 2);
  assert.equal(await collected({ apply: true }), 0);
  // DG-593: a published copy beside them changes nothing: its rows have their publisher, and even
  // one that named a form would be no answer.
  const copies = [aCopy(11, inPublic), aCopy(12, { shownIn: B })];
  const shown = (n, over) =>
    answer(n, { storeId: copies[0].id, createdBy: B, viaForm: null, ...over });
  const beside = await restore(
    {
      version: 4,
      copies,
      lines: [...rows, shown("01"), shown("02", { createdBy: F, viaForm: F })],
    },
    { found: 2 },
  );
  assert.equal(beside.tableRows.answersWithoutAuthor, 2);
  assert.deepEqual(
    JSON.parse(asked[0].values[0]).map((a) => [a.store_id, a.row_id]),
    [
      [STORE, row("01")],
      [STORE, row("02")],
    ],
  );
  // Every one erased since, or its table in use: nothing to say.
  silent(await restore({ version: 3, lines: rows }));
  assert.equal(asked.length, 1);
  // With their entries, or for a table that does not come back under its own ID: not even asked.
  silent(
    await restore({ version: 4, lines: [...rows, ...known] }, { found: 2 }),
  );
  assert.equal(asked.length, 0);
  for (const over of [{ targetDocumentId: null }, { action: "rejected" }]) {
    silent(await restore({ version: 3, lines: rows }, { over, found: 2 }));
    assert.equal(asked.length, 0);
  }

  const applied = await restore(
    { version: 3, lines: rows },
    { apply: true, found: 1 },
  );
  assert.equal(applied.tableRows.result, "applied");
  assert.equal(applied.tableRows.answersWithoutAuthor, 1);
  assert.match(
    applied.text,
    /\n {2}1 answer came back without a known author(\n|$)/,
  );
  nameless(applied);
  silent(
    await restore({ version: 4, lines: [...rows, ...known] }, { apply: true }),
  );
});
