import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { ASSET_KIND_IDS } from "../../server/managed/asset-kinds.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import {
  AREA_CHILD_AUDIT_ACTIONS,
  PERSONAL_ROOT_AUDIT_ACTION,
  PUBLIC_ROOT_AUDIT_ACTION,
} from "../../server/managed/folder-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  NO_MIGRATION,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migrations 047 (the Projects slot) and 048 (the project kind), DG-260, on
 * PostgreSQL. A database stopped at schema 46 through the real runner holds
 * one complete Public area (its root owned by Alice, its fixed children
 * provisioned by Erin) and Bob's Personal area with one Markdown document;
 * its slot checks refuse `public-projects` and its kind checks refuse
 * `project`. After the full migration: 047 and 048 are recorded with their
 * checksums and 001-046 are unchanged; the Public root has exactly one
 * Projects folder (slot public-projects), inherited, owned by Public/Diagrams'
 * owner with exactly the matching folder-owner grant, one folder.area.create
 * audit row and one folder.policy.changed event, and one policy epoch
 * advance; no document and no existing folder or grant changed; the slot
 * checks take only the fixed name under the Public root; every kind check
 * (stored kind, dependency kind, reference index, export part) takes
 * `project` and still refuses an unknown value; at most one live project file
 * per folder is an index; a rerun applies nothing. A second database without
 * a Public area gains no Projects folder.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const HOUR_MS = 60 * 60 * 1000;
const SLOT_FILE = "047-projects-slot.sql";
const KIND_FILE = "048-project-kind.sql";
const REQUEST = "migration-047-projects-slot";
const migrationsDirectory = new URL(
  "../../server/managed/migrations/",
  import.meta.url,
);

/**
 * DG-287: migration 078 renames the story kinds and the `presentation` pin
 * kind in place. A database stopped before it holds the former names, which
 * this maps the registry's to; after the full migration only the new names
 * pass.
 */
const FORMER_NAME = {
  story: "presentation",
  "story-template": "presentation-template",
};
const former = (kinds) => kinds.map((kind) => FORMER_NAME[kind] ?? kind);
const current = (kinds) =>
  kinds.map((kind) =>
    kind === "presentation"
      ? "story"
      : kind === "presentation-template"
        ? "story-template"
        : kind,
  );
/**
 * Kinds a later migration adds (057: product, DG-256; 080: theme and
 * document-design, DG-320; 130: whiteboard, DG-533; 132: chart, DG-554;
 * 138: design-package, DG-547).
 */
const LATER_KINDS = [
  "product",
  "theme",
  "document-design",
  "whiteboard",
  "chart",
  "design-package",
];
/**
 * What later migrations add to each kind check after 048: 057 (DG-256) the
 * product kind, 080 (DG-320) the two design kinds, 130 (DG-533) the
 * whiteboard kind, 132 (DG-554) the chart kind and 138 (DG-547) the
 * design-package kind to the stored-kind checks;
 * 057 the product kind to the export part names and the presentation and
 * product pins to the dependency checks and the reference index (the
 * presentation pin by its name after 078, `story`); 130 and 132 their kinds
 * to the reference index; 134 (DG-554) the chart pin to the dependency
 * checks and the `chart-asset` part to the export part names; 144 (DG-539)
 * the whiteboard pin to the dependency checks; 146 (DG-539) the `whiteboard`
 * part to the export part names; 135 (DG-537)
 * every other stored kind to the reference index (a whiteboard places any),
 * and so 138 the design-package kind.
 */
const LATER_ADDS = {
  documents_kind_check: LATER_KINDS,
  proposal_display_metadata_submitted_kind_check: LATER_KINDS,
  publication_display_metadata_kind_check: LATER_KINDS,
  revision_dependencies_kind_check: ["story", "product", "chart", "whiteboard"],
  publication_dependencies_kind_check: [
    "story",
    "product",
    "chart",
    "whiteboard",
  ],
  reference_edges_kind_check: [
    "story",
    "product",
    "whiteboard",
    "chart",
    "catalog-entry",
    "story-template",
    "theme",
    "document-design",
    "design-package",
  ],
  export_parts_name_check: ["product", "chart-asset", "whiteboard"],
};
/** Every kind check 048 widens: table, column, constraint, values before. */
const STORED = former(
  ASSET_KIND_IDS.filter(
    (kind) => kind !== "project" && !LATER_KINDS.includes(kind),
  ),
);
const KIND_CHECKS = [
  ["documents", "kind", "documents_kind_check", STORED],
  [
    "proposal_display_metadata",
    "submitted_kind",
    "proposal_display_metadata_submitted_kind_check",
    STORED,
  ],
  [
    "publication_display_metadata",
    "kind",
    "publication_display_metadata_kind_check",
    STORED,
  ],
  [
    "revision_dependencies",
    "kind",
    "revision_dependencies_kind_check",
    ["diagram", "catalog", "doc", "image"],
  ],
  [
    "publication_dependencies",
    "kind",
    "publication_dependencies_kind_check",
    ["diagram", "catalog", "doc", "image"],
  ],
  [
    "reference_edges",
    "kind",
    "reference_edges_kind_check",
    ["diagram", "doc", "image"],
  ],
  [
    "export_parts",
    "name",
    "export_parts_name_check",
    ["diagram", "story", "element", "catalog", "include", "image"],
  ],
];
const PROBED = [
  ...new Set([
    ...ASSET_KIND_IDS,
    "catalog",
    "story",
    "element",
    "include",
    "projects",
    "Project",
    // 134 (DG-554): an export part name, refused before it.
    "chart-asset",
    // DG-287: the former names pass no check after 078.
    "presentation",
    "presentation-template",
    "",
  ]),
];

/**
 * The values the check `constraint` takes: its definition is copied onto a
 * temporary table with the same column, which then takes each value or
 * refuses it with 23514.
 */
async function accepted(db, table, column, constraint, values) {
  const { rows } = await db.query(
    `SELECT pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = $1 AND c.conname = $2`,
    [table, constraint],
  );
  assert.equal(rows.length, 1, constraint);
  const probe = `probe_${randomUUID().replaceAll("-", "")}`;
  await db.query(`CREATE TEMP TABLE ${probe} (${column} text)`);
  await db.query(
    `ALTER TABLE ${probe} ADD CONSTRAINT ${probe}_check ${rows[0].def}`,
  );
  const taken = [];
  for (const value of values) {
    try {
      await db.query(`INSERT INTO ${probe} (${column}) VALUES ($1)`, [value]);
      taken.push(value);
    } catch (error) {
      assert.equal(error.code, "23514", `${constraint} ${value}`);
    }
  }
  await db.query(`DROP TABLE ${probe}`);
  return taken;
}
const sorted = (values) => [...values].sort();

/** A fresh database; returns `{ url, db, store, cleanup }`. */
async function freshDatabase(admin, prefix) {
  const name = `${prefix}_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  return {
    url: url.href,
    db,
    store,
    async cleanup() {
      await db.end();
      await store.close();
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    },
  };
}

/** Migrates `url` to just before `file` through the real runner. */
async function migrateBefore(url, file) {
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-projects-migrations-"),
  );
  try {
    const position = MIGRATION_FILES.indexOf(file);
    const before = MIGRATION_FILES.slice(0, position);
    for (const name of before)
      await writeFile(
        join(prefixDirectory, name),
        await readFile(new URL(name, migrationsDirectory)),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: url,
        ssl: false,
        directory: prefixDirectory,
      }),
      prefixMigration(before),
    );
    return position;
  } finally {
    await rm(prefixDirectory, { recursive: true, force: true });
  }
}

test("migrations 047 and 048: the Projects slot and the project kind on an upgraded PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const { url, db, store, cleanup } = await freshDatabase(
    admin,
    "atlas_projects_mig",
  );
  t.after(async () => {
    await cleanup();
    await admin.end();
  });

  // The database stops at schema 46 (before the Projects slot).
  const position = await migrateBefore(url, SLOT_FILE);
  assert.equal(position, 46);
  assert.equal(MIGRATION_FILES[47], KIND_FILE);
  const priorChecks = (
    await db.query(
      "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
    )
  ).rows;
  assert.equal(priorChecks.length, 46);

  // Fixtures at schema 46, written with the repository calls the schema-46
  // provisioning made (today's would also create Projects, which schema 46
  // refuses); the document through the real content service.
  const now = Date.now();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + HOUR_MS),
        idleExpiresAt: new Date(now + HOUR_MS),
      }),
    );
    return {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
  }
  const alice = await employee("Alice"),
    erin = await employee("Erin"),
    bob = await employee("Bob");
  const ownerGrant = (who) => ({
    id: randomUUID(),
    role: "folder-owner",
    principal: { tenantId, type: "user", objectId: who.objectId },
  });
  const audit = (who, action, details) => ({
    actorId: who.id,
    action,
    requestId: randomUUID(),
    details,
  });
  const fixture = (work) => store.transaction(work, { policyMutation: true });
  // The Public children of that schema, written out: the runtime's
  // PUBLIC_AREA_CHILDREN follows the current schema (DG-298 replaced the
  // Diagrams, Documents and Components sections with Assets).
  const OLD_PUBLIC = {
    "public-diagrams": "Diagrams",
    "public-documents": "Documents",
    "public-components": "Components",
    "public-templates": "Templates",
    "public-examples": "Examples",
    "public-catalog": "Catalog",
  };
  assert.equal(Object.keys(OLD_PUBLIC).length, 6);
  const publicRoot = await fixture(async (tx) => {
    const root = (
      await tx.folders.createPublicRoot({
        ownerId: alice.id,
        grants: [
          ownerGrant(alice),
          {
            id: randomUUID(),
            role: "reader",
            principal: {
              tenantId,
              type: "everyone-signed-in",
              objectId: tenantId,
            },
          },
        ],
        tenantId,
        audit: audit(alice, PUBLIC_ROOT_AUDIT_ACTION, {
          kind: "public-root",
          authority: "fixture",
        }),
      })
    ).value;
    for (const [slot, folderName] of Object.entries(OLD_PUBLIC))
      await tx.folders.createSlotChild({
        parentId: root.id,
        slot,
        name: folderName,
        ownerId: erin.id,
        grants: [ownerGrant(erin)],
        tenantId,
        audit: audit(erin, AREA_CHILD_AUDIT_ACTIONS.create, { slot }),
      });
    return root;
  });
  const bobRoot = await fixture(
    async (tx) =>
      (
        await tx.folders.createPersonalRoot({
          ownerId: bob.id,
          grants: [ownerGrant(bob)],
          tenantId,
          audit: audit(bob, PERSONAL_ROOT_AUDIT_ACTION, {
            kind: "personal-root",
          }),
        })
      ).value,
  );
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  await content.create({
    actor: bob,
    input: {
      folderId: bobRoot.id,
      title: "Notes",
      kind: "doc",
      yaml: "# Notes\n",
      schemaVersion: "1",
      dependencySelections: [],
    },
    requestId: randomUUID(),
  });

  // At schema 46 neither the slot nor the kind exists.
  const insertFolder = (parentId, folderName, slot) =>
    db.query(
      "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,slot) VALUES(gen_random_uuid(),$1,$2,'inherited',gen_random_uuid(),$3)",
      [parentId, folderName, slot],
    );
  const rejectsWith = async (promise, code, constraint) => {
    await assert.rejects(promise, (error) => {
      assert.equal(error.code, code, error.message);
      if (constraint) assert.equal(error.constraint, constraint, error.message);
      return true;
    });
  };
  await db.query("BEGIN");
  try {
    await rejectsWith(
      insertFolder(publicRoot.id, "Projects", "public-projects"),
      "23514",
      "folders_slot_check",
    );
  } finally {
    await db.query("ROLLBACK");
  }
  for (const [table, column, constraint, before] of KIND_CHECKS)
    assert.deepEqual(
      sorted(await accepted(db, table, column, constraint, PROBED)),
      sorted(before),
      `${constraint} at schema 46`,
    );

  const documentsTable = async () =>
    (
      await db.query(
        "SELECT id,folder_id,kind,version,head_revision_id,updated_at FROM documents ORDER BY id",
      )
    ).rows;
  const foldersTable = async () =>
    (
      await db.query(
        "SELECT id,parent_id,name,slot,access_mode,version,policy_revision,updated_at FROM folders ORDER BY id",
      )
    ).rows;
  const grantsTable = async () =>
    (
      await db.query(
        "SELECT folder_id,tenant_id,principal_type,object_id,role FROM folder_grants ORDER BY folder_id,object_id,role",
      )
    ).rows;
  const scalar = async (sql) => (await db.query(sql)).rows[0].v;
  const before = {
    documents: await documentsTable(),
    folders: await foldersTable(),
    grants: await grantsTable(),
    epoch: await scalar(
      "SELECT epoch::text AS v FROM policy_state WHERE singleton",
    ),
    sequence: await scalar(
      "SELECT sequence::text AS v FROM event_clock WHERE singleton",
    ),
    audit: await scalar("SELECT count(*)::int AS v FROM audit"),
  };
  assert.equal(before.folders.length, 1 + 6 + 1);
  assert.equal(before.documents.length, 1);

  // The full migration applies 047, 048 and every later migration.
  assert.deepEqual(
    await migrateManaged({ connectionString: url, ssl: false }),
    migratedFrom(position),
  );
  // Of the later ones, 056 (DG-256) writes an area folder: Public ›
  // Products, in a policy change of its own (one folder, its owner grant,
  // one audit row, one event, one epoch advance), checked by
  // managed-products-migration. 063 (DG-298) creates Public › Assets the
  // same way and moves the former Diagrams, Documents and Components
  // sections below it (one audit row and one event each, in the same
  // policy change), checked by managed-public-assets-migration. The checks
  // below leave those folders out.
  const later = (
    await db.query(
      "SELECT id FROM folders WHERE slot IN ('public-products','public-assets')",
    )
  ).rows.map((r) => r.id);
  assert.equal(later.length, 2);
  const released = (
    await db.query(
      "SELECT resource_id AS id FROM audit WHERE action='folder.area.release' AND request_id='migration-063-public-assets'",
    )
  ).rows.map((r) => r.id);
  assert.equal(released.length, 3);
  // 064 (DG-299) makes the Catalog section the Catalog root (its slot,
  // parent and version change, it takes the Public root's owners and
  // grants), in a policy change of its own (one audit row, one event, one
  // epoch advance), checked by managed-catalog-area-migration. The checks
  // below leave that folder and its grants out.
  const promoted = (
    await db.query(
      "SELECT resource_id AS id FROM audit WHERE action='folder.area.promote' AND request_id='migration-064-catalog-area'",
    )
  ).rows.map((r) => r.id);
  assert.equal(promoted.length, 1);
  const LATER = {
    epoch: 2n + 1n,
    sequence: BigInt(later.length + released.length + promoted.length),
    audit: later.length + released.length + promoted.length,
    folders: later,
    released: [...released, ...promoted],
    promoted,
  };

  await t.test(
    "047 and 048 are recorded with their checksums and 001-046 are unchanged",
    async () => {
      const rows = (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
      assert.deepEqual(rows.slice(0, 46), priorChecks);
      const expected = [];
      for (const [version, file] of [
        [47, SLOT_FILE],
        [48, KIND_FILE],
      ])
        expected.push({
          version,
          name: file,
          checksum: sha(
            (await readFile(new URL(file, migrationsDirectory))).toString(),
          ),
        });
      // Later migrations (049 onward) may follow; this test owns 047 and 048.
      assert.deepEqual(rows.slice(46, 48), expected);
    },
  );

  const projectsOf = async (rootId) =>
    (
      await db.query(
        "SELECT id,name,slot,access_mode,personal_owner_id,version::text AS version FROM folders WHERE parent_id=$1 AND slot='public-projects'",
        [rootId],
      )
    ).rows;
  let created = null;

  await t.test(
    "the Public root gains exactly one Projects folder, owned as provisioning would own it",
    async () => {
      const rows = await projectsOf(publicRoot.id);
      assert.equal(rows.length, 1);
      const [row] = rows;
      created = row.id;
      assert.deepEqual(
        {
          name: row.name,
          slot: row.slot,
          access_mode: row.access_mode,
          personal_owner_id: row.personal_owner_id,
          version: row.version,
        },
        {
          name: "Projects",
          slot: "public-projects",
          access_mode: "inherited",
          personal_owner_id: null,
          version: "1",
        },
      );
      // Public/Diagrams' owner (Erin), not the root's (Alice).
      assert.deepEqual(
        (
          await db.query(
            "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
            [row.id],
          )
        ).rows.map((r) => r.subject_id),
        [erin.id],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT tenant_id,principal_type,object_id,role FROM folder_grants WHERE folder_id=$1",
            [row.id],
          )
        ).rows,
        [
          {
            tenant_id: tenantId,
            principal_type: "user",
            object_id: erin.objectId,
            role: "folder-owner",
          },
        ],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,action,resource_version::text AS version,request_id,details FROM audit WHERE resource_id=$1",
            [row.id],
          )
        ).rows,
        [
          {
            actor_id: erin.id,
            action: AREA_CHILD_AUDIT_ACTIONS.create,
            version: "1",
            request_id: REQUEST,
            details: { slot: "public-projects", from: "migration-047" },
          },
        ],
      );
    },
  );

  await t.test(
    "one policy change: one epoch advance and one event",
    async () => {
      assert.equal(
        BigInt(
          await scalar(
            "SELECT epoch::text AS v FROM policy_state WHERE singleton",
          ),
        ),
        BigInt(before.epoch) + 1n + LATER.epoch,
      );
      assert.equal(
        BigInt(
          await scalar(
            "SELECT sequence::text AS v FROM event_clock WHERE singleton",
          ),
        ),
        BigInt(before.sequence) + 1n + LATER.sequence,
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT type,resource_id FROM event_outbox WHERE request_id=$1",
            [REQUEST],
          )
        ).rows,
        [{ type: "folder.policy.changed", resource_id: created }],
      );
      assert.equal(
        await scalar("SELECT count(*)::int AS v FROM audit"),
        before.audit + 1 + LATER.audit,
      );
    },
  );

  await t.test(
    "no document and no existing folder or grant changes",
    async () => {
      assert.deepEqual(await documentsTable(), before.documents);
      const folders = await foldersTable();
      const added = [created, ...LATER.folders];
      assert.deepEqual(
        folders.filter(
          (f) => !added.includes(f.id) && !LATER.released.includes(f.id),
        ),
        before.folders.filter((f) => !LATER.released.includes(f.id)),
      );
      assert.equal(
        folders.length,
        before.folders.length + 1 + LATER.folders.length,
      );
      assert.deepEqual(
        (await grantsTable()).filter(
          (g) =>
            !added.includes(g.folder_id) &&
            !LATER.promoted.includes(g.folder_id),
        ),
        before.grants.filter((g) => !LATER.promoted.includes(g.folder_id)),
      );
    },
  );

  await t.test(
    "the slot checks take only the fixed name under the Public root",
    async () => {
      for (const [parentId, folderName, slot, code, constraint] of [
        [
          publicRoot.id,
          "Project",
          "public-projects",
          "23514",
          "folders_slot_name",
        ],
        // One per root (the slot's unique index).
        [publicRoot.id, "Projects", "public-projects", "23505"],
        // Never in a Personal area.
        [bobRoot.id, "Projects", "public-projects", "23514"],
      ]) {
        await db.query("BEGIN");
        try {
          await rejectsWith(
            insertFolder(parentId, folderName, slot),
            code,
            constraint,
          );
        } finally {
          await db.query("ROLLBACK");
        }
      }
    },
  );

  await t.test(
    "every kind check takes project and still refuses an unknown value",
    async () => {
      for (const [table, column, constraint, prior] of KIND_CHECKS)
        assert.deepEqual(
          sorted(await accepted(db, table, column, constraint, PROBED)),
          sorted([...current(prior), "project", ...LATER_ADDS[constraint]]),
          constraint,
        );
    },
  );

  await t.test("one live project file per folder is an index", async () => {
    assert.deepEqual(
      (
        await db.query(
          "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='documents_one_project_per_folder'",
        )
      ).rows,
      [
        {
          indexdef:
            "CREATE UNIQUE INDEX documents_one_project_per_folder ON public.documents USING btree (folder_id) WHERE ((kind = 'project'::text) AND (deleted_at IS NULL))",
        },
      ],
    );
  });

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url, ssl: false }),
      NO_MIGRATION,
    );
    assert.equal((await projectsOf(publicRoot.id)).length, 1);
  });
});

test("migration 047 creates nothing where no Public area exists", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const { url, db, cleanup } = await freshDatabase(
    admin,
    "atlas_projects_empty",
  );
  t.after(async () => {
    await cleanup();
    await admin.end();
  });
  const position = await migrateBefore(url, SLOT_FILE);
  const before = (
    await db.query(
      "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM audit) AS audit,(SELECT epoch::text FROM policy_state WHERE singleton) AS epoch",
    )
  ).rows[0];
  assert.deepEqual(
    await migrateManaged({ connectionString: url, ssl: false }),
    migratedFrom(position),
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM audit) AS audit,(SELECT epoch::text FROM policy_state WHERE singleton) AS epoch",
      )
    ).rows[0],
    before,
  );
});
