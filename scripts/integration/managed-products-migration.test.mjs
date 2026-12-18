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
import { acceptedValues, kindCheckReference } from "./kind-check-reference.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migrations 056 (the Products slot) and 057 (the product kind), DG-256, on
 * PostgreSQL. A database stopped at schema 55 through the real runner holds
 * one complete Public area (its root owned by Alice, its seven fixed
 * children, Projects included, provisioned by Erin) and Bob's Personal area
 * with one Markdown document; its slot checks refuse `public-products`, its
 * stored-kind checks refuse `product` and its pin-kind checks refuse
 * `presentation` and `product`. After the full migration: 056 and 057 are
 * recorded with their checksums and 001-055 are unchanged; the Public root
 * has exactly one Products folder (slot public-products), inherited, owned by
 * Public/Diagrams' owner with exactly the matching folder-owner grant, one
 * folder.area.create audit row and one folder.policy.changed event, and one
 * policy epoch advance; no document and no existing folder or grant changed;
 * the slot checks take only the fixed name under the Public root; every kind
 * check (stored kind, dependency kind, reference index, export part) takes
 * exactly its new values and still refuses an unknown value; at most one
 * live product file per folder is an index; the exact-source trigger, kept
 * with its triggers and privileges, takes a `presentation` (since 078
 * `story`) or `product` pin
 * only when it names an exact revision of a document of that kind; the
 * reference index records both new pin kinds; a rerun applies nothing. A
 * second database without a Public area gains no Products folder.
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
const SLOT_FILE = "056-products-slot.sql";
const KIND_FILE = "057-product-kind.sql";
const REQUEST = "migration-056-products-slot";
const migrationsDirectory = new URL(
  "../../server/managed/migrations/",
  import.meta.url,
);

/**
 * The two pin kinds 057 adds to the dependency and reference checks, by
 * their names after 078 (the full migration): `presentation` is `story`.
 */
const NEW_PINS = ["story", "product"];
/** The same two at schema 57, before 078 renames `presentation`. */
const NEW_PINS_THEN = ["presentation", "product"];
/**
 * Every kind check 057 widens: table, column, constraint, the values before
 * and the values 057 adds (by their names at schema 57).
 */
assert.ok(ASSET_KIND_IDS.includes("product"));
assert.ok(ASSET_KIND_IDS.includes("story"));
/**
 * The stored kinds at schema 55, by their names then: a historical fact, so
 * it never changes when a later migration adds a kind. What later
 * migrations add is measured (scripts/integration/kind-check-reference.mjs),
 * not listed here (DG-597).
 */
const STORED = [
  "diagram",
  "component",
  "catalog-entry",
  "doc",
  "image",
  "presentation",
  "presentation-template",
  "project",
];
const PINS = ["diagram", "catalog", "doc", "image", "project"];
const EDGES = ["diagram", "doc", "image", "project"];
const PARTS = [
  "diagram",
  "story",
  "element",
  "catalog",
  "include",
  "image",
  "project",
];
const KIND_CHECKS = [
  ["documents", "kind", "documents_kind_check", STORED, ["product"]],
  [
    "proposal_display_metadata",
    "submitted_kind",
    "proposal_display_metadata_submitted_kind_check",
    STORED,
    ["product"],
  ],
  [
    "publication_display_metadata",
    "kind",
    "publication_display_metadata_kind_check",
    STORED,
    ["product"],
  ],
  [
    "revision_dependencies",
    "kind",
    "revision_dependencies_kind_check",
    PINS,
    NEW_PINS_THEN,
  ],
  [
    "publication_dependencies",
    "kind",
    "publication_dependencies_kind_check",
    PINS,
    NEW_PINS_THEN,
  ],
  [
    "reference_edges",
    "kind",
    "reference_edges_kind_check",
    EDGES,
    NEW_PINS_THEN,
  ],
  ["export_parts", "name", "export_parts_name_check", PARTS, ["product"]],
];
const PROBED = [
  ...new Set([
    ...ASSET_KIND_IDS,
    "catalog",
    "story",
    "element",
    "include",
    "products",
    "Product",
    "Presentation",
    "presentations",
    // 134 (DG-554): an export part name, refused before it.
    "chart-asset",
    // DG-287: the former names pass no check after 078.
    "presentation",
    "presentation-template",
    "",
  ]),
];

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
    join(tmpdir(), "atlas-products-migrations-"),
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

/** The quoted kinds a trigger's WHEN list names, sorted. */
const quotedKinds = (definition) =>
  sorted([...definition.matchAll(/'([a-z-]+)'::text/g)].map((m) => m[1]));
/** DG-287: 078 renames the `presentation` kinds in place. */
const current = (kinds) =>
  kinds.map((kind) =>
    kind === "presentation"
      ? "story"
      : kind === "presentation-template"
        ? "story-template"
        : kind,
  );
/** The kind lists of the reference index's triggers and reference_edges_of(). */
async function indexKinds(db) {
  const triggers = {};
  for (const { on_table, def } of (
    await db.query(
      "SELECT tgrelid::regclass::text AS on_table,pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgname='refresh_reference_edges' AND tgrelid::regclass::text <> 'documents'",
    )
  ).rows)
    triggers[on_table] = quotedKinds(def);
  const edgesOf = (
    await db.query(
      "SELECT pg_get_functiondef('public.reference_edges_of(uuid)'::regprocedure) AS def",
    )
  ).rows[0].def;
  return {
    triggers,
    edgesOf: [...edgesOf.matchAll(/p\.kind IN \(([^)]*)\)/g)].map((m) =>
      sorted([...m[1].matchAll(/'([a-z-]+)'/g)].map((v) => v[1])),
    ),
  };
}
/** 057 and the full migration, measured once on a scratch database. */
let referencePromise;
const fullReference = () =>
  (referencePromise ??= kindCheckReference({
    connectionString,
    through: KIND_FILE,
    probe: async (scratch) => {
      const checks = {};
      for (const [table, column, constraint] of KIND_CHECKS)
        checks[constraint] = await acceptedValues(
          scratch,
          table,
          column,
          constraint,
          PROBED,
        );
      return { checks, ...(await indexKinds(scratch)) };
    },
  }));

test("migrations 056 and 057: the Products slot and the product kind on an upgraded PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const { url, db, store, cleanup } = await freshDatabase(
    admin,
    "atlas_products_mig",
  );
  t.after(async () => {
    await cleanup();
    await admin.end();
  });

  // The database stops at schema 55 (before the Products slot).
  const position = await migrateBefore(url, SLOT_FILE);
  assert.equal(position, 55);
  assert.equal(MIGRATION_FILES[56], KIND_FILE);
  const priorChecks = (
    await db.query(
      "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
    )
  ).rows;
  assert.equal(priorChecks.length, 55);

  // Fixtures at schema 55, written with the repository calls the schema-55
  // provisioning made (a later one would also create Products, which schema
  // 55 refuses); the document through the real content service.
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
    "public-projects": "Projects",
  };
  assert.equal(Object.keys(OLD_PUBLIC).length, 7);
  assert.equal(OLD_PUBLIC["public-projects"], "Projects");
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
  const notes = (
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
    })
  ).value;

  // At schema 55 neither the slot nor the kind nor the pin kinds exist.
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
      insertFolder(publicRoot.id, "Products", "public-products"),
      "23514",
      "folders_slot_check",
    );
  } finally {
    await db.query("ROLLBACK");
  }
  for (const [table, column, constraint, prior] of KIND_CHECKS)
    assert.deepEqual(
      sorted(await acceptedValues(db, table, column, constraint, PROBED)),
      sorted(prior),
      `${constraint} at schema 55`,
    );

  // What 057 replaces in place must keep its triggers, owner and privileges.
  const functionsTable = async () =>
    (
      await db.query(
        "SELECT p.proname,p.proowner::regrole::text AS owner,p.proacl::text AS acl,p.prosecdef FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('check_dependency_source','reference_edges_of','refresh_reference_edges') ORDER BY p.proname",
      )
    ).rows;
  const sourceTriggers = async () =>
    (
      await db.query(
        "SELECT tgrelid::regclass::text AS on_table,tgname FROM pg_trigger WHERE tgfoid='public.check_dependency_source'::regproc ORDER BY 1,2",
      )
    ).rows;
  const priorFunctions = await functionsTable();
  assert.equal(priorFunctions.length, 3);
  const priorSourceTriggers = await sourceTriggers();
  assert.ok(priorSourceTriggers.length >= 2);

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
  assert.equal(before.folders.length, 1 + 7 + 1);
  assert.equal(before.documents.length, 1);

  // The full migration applies 056, 057 and every later migration.
  assert.deepEqual(
    await migrateManaged({ connectionString: url, ssl: false }),
    migratedFrom(position),
  );
  // Of the later ones, 063 (DG-298) creates Public › Assets and moves the
  // former Diagrams, Documents and Components sections below it, in a
  // policy change of its own (one audit row and one event per folder, one
  // epoch advance), checked by managed-public-assets-migration. The checks
  // below leave those folders out.
  const later = (
    await db.query("SELECT id FROM folders WHERE slot='public-assets'")
  ).rows.map((r) => r.id);
  assert.equal(later.length, 1);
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
    epoch: 1n + 1n,
    sequence: BigInt(later.length + released.length + promoted.length),
    audit: later.length + released.length + promoted.length,
    folders: later,
    released: [...released, ...promoted],
    promoted,
  };

  await t.test(
    "056 and 057 are recorded with their checksums and 001-055 are unchanged",
    async () => {
      const rows = (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
      assert.deepEqual(rows.slice(0, 55), priorChecks);
      const expected = [];
      for (const [version, file] of [
        [56, SLOT_FILE],
        [57, KIND_FILE],
      ])
        expected.push({
          version,
          name: file,
          checksum: sha(
            (await readFile(new URL(file, migrationsDirectory))).toString(),
          ),
        });
      // Later migrations (058 onward) may follow; this test owns 056 and 057.
      assert.deepEqual(rows.slice(55, 57), expected);
    },
  );

  const productsOf = async (rootId) =>
    (
      await db.query(
        "SELECT id,name,slot,access_mode,personal_owner_id,version::text AS version FROM folders WHERE parent_id=$1 AND slot='public-products'",
        [rootId],
      )
    ).rows;
  let created = null;

  await t.test(
    "the Public root gains exactly one Products folder, owned as provisioning would own it",
    async () => {
      const rows = await productsOf(publicRoot.id);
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
          name: "Products",
          slot: "public-products",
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
            details: { slot: "public-products", from: "migration-056" },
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
          "Product",
          "public-products",
          "23514",
          "folders_slot_name",
        ],
        // The Projects slot keeps its own fixed name.
        [
          publicRoot.id,
          "Products",
          "public-projects",
          "23514",
          "folders_slot_name",
        ],
        // One per root (the slot's unique index).
        [publicRoot.id, "Products", "public-products", "23505"],
        // Never in a Personal area.
        [bobRoot.id, "Products", "public-products", "23514"],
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
    "every kind check takes exactly its new values and still refuses an unknown value",
    async () => {
      // 057 adds exactly its values to each check, measured on a scratch
      // database stopped right after it; the upgraded database then ends
      // with the checks a scratch database has after the full migration.
      const reference = await fullReference();
      for (const [table, column, constraint, prior, added] of KIND_CHECKS) {
        assert.deepEqual(
          reference.through.checks[constraint],
          sorted([...prior, ...added]),
          `${constraint} right after ${KIND_FILE}`,
        );
        for (const kind of current(reference.through.checks[constraint]))
          assert.ok(reference.full.checks[constraint].includes(kind), kind);
        assert.deepEqual(
          sorted(await acceptedValues(db, table, column, constraint, PROBED)),
          reference.full.checks[constraint],
          constraint,
        );
      }
    },
  );

  await t.test(
    "the replaced functions keep their triggers, owner and privileges",
    async () => {
      const reference = await fullReference();
      assert.deepEqual(await functionsTable(), priorFunctions);
      assert.deepEqual(await sourceTriggers(), priorSourceTriggers);
      const refresh = (
        await db.query(
          "SELECT tgrelid::regclass::text AS on_table,pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgname='refresh_reference_edges' ORDER BY 1",
        )
      ).rows;
      assert.deepEqual(
        refresh.map((r) => r.on_table),
        ["documents", "publication_dependencies", "revision_dependencies"],
      );
      // Both dependency triggers fire for exactly the reference-index kinds.
      for (const { on_table, def } of refresh.slice(1)) {
        assert.match(def, /DEFERRABLE INITIALLY DEFERRED/, on_table);
        for (const kind of [...EDGES, ...NEW_PINS])
          assert.ok(quotedKinds(def).includes(kind), `${on_table} ${kind}`);
        assert.deepEqual(
          quotedKinds(def),
          reference.full.triggers[on_table],
          on_table,
        );
      }
      // The documents trigger is untouched: no kind filter.
      assert.deepEqual(quotedKinds(refresh[0].def), []);
      const edgesOf = (
        await db.query(
          "SELECT pg_get_functiondef('public.reference_edges_of(uuid)'::regprocedure) AS def",
        )
      ).rows[0].def;
      const lists = [...edgesOf.matchAll(/p\.kind IN \(([^)]*)\)/g)].map((m) =>
        sorted([...m[1].matchAll(/'([a-z-]+)'/g)].map((v) => v[1])),
      );
      assert.equal(lists.length, 2);
      for (const list of lists)
        for (const kind of [...EDGES, ...NEW_PINS])
          assert.ok(list.includes(kind), kind);
      assert.deepEqual(lists, reference.full.edgesOf);
    },
  );

  // Fixtures at schema 57: a Presentation in Bob's root and two product
  // folders below it, each with its one product file; product A's head pins
  // the Presentation (its defaults.presentation) and product B (a child).
  const folderBelow = (folderName) =>
    fixture(async (tx) =>
      tx.folders.create({
        parentId: bobRoot.id,
        name: folderName,
        accessMode: "inherited",
        ownerIds: [bob.id],
        audit: audit(bob, "fixture.folder", {}),
      }),
    );
  const folderA = await folderBelow("Product A");
  const folderB = await folderBelow("Product B");
  const stored = (tx, folderId, title, kind, text) =>
    tx.documents.createWithRevision({
      folderId,
      ownerId: bob.id,
      title,
      kind,
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(text),
        actorId: bob.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: audit(bob, "products-migration.fixture", {}),
    });
  const [deck, productB] = await store.transaction(async (tx) => [
    await stored(tx, bobRoot.id, "Deck", "story", "title: Deck\n"),
    await stored(tx, folderB.id, "Product B", "product", "name: Product B\n"),
  ]);
  const headOf = async (documentId) =>
    (
      await db.query(
        "SELECT r.id,r.content_hash FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows[0];
  const deckHead = await headOf(deck.id);
  const productBHead = await headOf(productB.id);
  const notesHead = await headOf(notes.id);
  const PIN_INSERT =
    "INSERT INTO revision_dependencies(revision_id,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning) VALUES($1,$2,$3,$4,$5,$6,'yaml-bytes')";
  const productA = await store.transaction(async (tx) => {
    const made = await stored(
      tx,
      folderA.id,
      "Product A",
      "product",
      `name: Product A\ndefaults:\n  presentation: ws/${deck.id}\nchildren:\n  - ws/${productB.id}\n`,
    );
    const head = (
      await tx.query("SELECT head_revision_id FROM documents WHERE id=$1", [
        made.id,
      ])
    ).rows[0].head_revision_id;
    for (const [kind, documentId, pinned] of [
      ["story", deck.id, deckHead],
      ["product", productB.id, productBHead],
    ])
      await tx.query(PIN_INSERT, [
        head,
        `ws/${documentId}`,
        kind,
        documentId,
        pinned.id,
        pinned.content_hash,
      ]);
    return made;
  });
  const productAHead = await headOf(productA.id);

  await t.test("one live product file per folder is an index", async () => {
    assert.deepEqual(
      (
        await db.query(
          "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='documents_one_product_per_folder'",
        )
      ).rows,
      [
        {
          indexdef:
            "CREATE UNIQUE INDEX documents_one_product_per_folder ON public.documents USING btree (folder_id) WHERE ((kind = 'product'::text) AND (deleted_at IS NULL))",
        },
      ],
    );
    const insertDocument = async (folderId, kind) => {
      await db.query("BEGIN");
      try {
        await db.query(
          "INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id) VALUES(gen_random_uuid(),$1,$2,'Second',$3,'shared',gen_random_uuid())",
          [folderId, bob.id, kind],
        );
        return null;
      } catch (error) {
        return [error.code, error.constraint];
      } finally {
        await db.query("ROLLBACK");
      }
    };
    // A second live product file in product A's folder is refused at once.
    assert.deepEqual(await insertDocument(folderA.id, "product"), [
      "23505",
      "documents_one_product_per_folder",
    ]);
    // A product file elsewhere, and other kinds beside a product, are not.
    assert.equal(await insertDocument(bobRoot.id, "product"), null);
    assert.equal(await insertDocument(folderA.id, "project"), null);
    assert.equal(await insertDocument(folderA.id, "doc"), null);
  });

  await t.test(
    "a presentation or product pin passes the exact-source trigger only for a document of that kind",
    async () => {
      const mismatch = "dependency exact source mismatch";
      const insert = async (kind, documentId, pinned, hash) => {
        await db.query("BEGIN");
        try {
          await db.query(PIN_INSERT, [
            productAHead.id,
            `ws/${randomUUID()}`,
            kind,
            documentId,
            pinned.id,
            hash ?? pinned.content_hash,
          ]);
          return null;
        } catch (error) {
          return error.message;
        } finally {
          await db.query("ROLLBACK");
        }
      };
      // A pin of either kind naming a document of another kind.
      for (const [kind, documentId, pinned] of [
        ["story", productB.id, productBHead],
        ["story", notes.id, notesHead],
        ["product", deck.id, deckHead],
        ["product", notes.id, notesHead],
        // The existing kinds still refuse the new documents.
        ["doc", deck.id, deckHead],
        ["diagram", productB.id, productBHead],
        ["project", productB.id, productBHead],
      ])
        assert.equal(
          await insert(kind, documentId, pinned),
          mismatch,
          `${kind} -> ${documentId}`,
        );
      // A matching kind with the wrong hash.
      const wrong = `sha256:${"0".repeat(64)}`;
      assert.equal(await insert("story", deck.id, deckHead, wrong), mismatch);
      assert.equal(
        await insert("product", productB.id, productBHead, wrong),
        mismatch,
      );
      // An exact pin of either kind passes this check; the sealed revision
      // refuses it next.
      for (const [kind, documentId, pinned] of [
        ["story", deck.id, deckHead],
        ["product", productB.id, productBHead],
      ])
        assert.equal(
          await insert(kind, documentId, pinned),
          "revision manifest sealed",
          kind,
        );
      // Product A's own pins went through the same trigger when it was saved.
      assert.deepEqual(
        (
          await db.query(
            "SELECT reference,kind,document_id,dependency_revision_id,hash_meaning FROM revision_dependencies WHERE revision_id=$1 ORDER BY kind",
            [productAHead.id],
          )
        ).rows,
        [
          // ORDER BY kind: "product" sorts before "story".
          {
            reference: `ws/${productB.id}`,
            kind: "product",
            document_id: productB.id,
            dependency_revision_id: productBHead.id,
            hash_meaning: "yaml-bytes",
          },
          {
            reference: `ws/${deck.id}`,
            kind: "story",
            document_id: deck.id,
            dependency_revision_id: deckHead.id,
            hash_meaning: "yaml-bytes",
          },
        ],
      );
    },
  );

  await t.test("the reference index records both new pin kinds", async () => {
    // ORDER BY kind: "product" sorts before "story".
    const expected = [
      {
        role: "head",
        target_document_id: productB.id,
        kind: "product",
        revision_id: productAHead.id,
        publication_id: null,
      },
      {
        role: "head",
        target_document_id: deck.id,
        kind: "story",
        revision_id: productAHead.id,
        publication_id: null,
      },
    ];
    assert.deepEqual(
      (
        await db.query(
          "SELECT role,target_document_id,kind,revision_id,publication_id FROM reference_edges WHERE source_document_id=$1 ORDER BY kind",
          [productA.id],
        )
      ).rows,
      expected,
    );
    assert.deepEqual(
      (
        await db.query(
          "SELECT role,target_document_id,kind,revision_id,publication_id FROM public.reference_edges_of($1) ORDER BY kind",
          [productA.id],
        )
      ).rows,
      expected,
    );
  });

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url, ssl: false }),
      NO_MIGRATION,
    );
    assert.equal((await productsOf(publicRoot.id)).length, 1);
  });
});

test("migration 056 creates nothing where no Public area exists", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const { url, db, cleanup } = await freshDatabase(
    admin,
    "atlas_products_empty",
  );
  t.after(async () => {
    await cleanup();
    await admin.end();
  });
  const position = await migrateBefore(url, SLOT_FILE);
  const state = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM event_outbox) AS events,(SELECT epoch::text FROM policy_state WHERE singleton) AS epoch",
      )
    ).rows[0];
  const before = await state();
  assert.deepEqual(
    await migrateManaged({ connectionString: url, ssl: false }),
    migratedFrom(position),
  );
  assert.deepEqual(await state(), before);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM folders WHERE slot='public-products'",
      )
    ).rows[0].n,
    0,
  );
});
