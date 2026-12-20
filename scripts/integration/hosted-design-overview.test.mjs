import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { parseDocument } from "yaml";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import {
  FACTS_READ_BUDGET,
  createGroupAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  requestCost,
  withRequestCost,
} from "../../server/managed/request-cost.mjs";
import {
  STARTER_DESIGN_GROUPS,
  readStarterDesigns,
  seedStarterDesigns,
} from "../../server/managed/starter-seed.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-625: the Design overview's one read on PostgreSQL. With
 * `include: "designs"` the Design area read answers each section's published
 * designs with their text, so the overview waits on one request whatever the
 * number of designs: a section past its limit answers its first designs,
 * complete, as the page shows no more. On the walk's fixture (the starter designs, with and
 * without the tenant's defaults recorded) that read takes at most 100
 * statements, and publishing more designs adds none. Who
 * sees which design is unchanged: for an administrator, a reader and the
 * owner of a closed folder, the read answers exactly the designs and texts
 * the page's earlier chain (each section's library list, then each design's
 * published read) answers them, also after a design leaves its section for a
 * folder the reader is not admitted to.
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
/** Each Design section's slot and the design kind the overview shows there. */
const SECTION_KINDS = [
  ["design-themes", "theme"],
  ["design-stories", "story-template"],
  ["design-documents", "document-design"],
];
/** The walk's fixture: the overview's reads together, down from about 230. */
const STATEMENT_BUDGET = 100;

/** A starter design under another name (`<name>-copy-<n>`), the same text. */
function copyOf(file, copy) {
  const key = STARTER_DESIGN_GROUPS.find(
    (group) => group.kind === file.kind,
  )?.nameKey;
  assert.ok(key && file.name, `${file.path}: a starter design with a name`);
  const text = parseDocument(file.yaml);
  const renamed = `${file.name}-copy-${copy}`;
  text.set(key, renamed);
  return {
    ...file,
    path: file.path.replace(/(\.ya?ml)$/, `-copy-${copy}$1`),
    name: renamed,
    title: `${file.title} (copy ${copy})`,
    yaml: String(text),
  };
}

test("Design overview (DG-625): one read answers the designs, in bounded statements, to exactly whom the published read does", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_design_overview_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  const starter = await mkdtemp(join(tmpdir(), "atlas-design-overview-"));
  t.after(() => rm(starter, { recursive: true, force: true }));

  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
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
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  const dave = await employee("Dave", [adminGroup]),
    alice = await employee("Alice"),
    carol = await employee("Carol");
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });

  const staged = join(starter, "starter-content");
  await stageStarterContent({
    from: fileURLToPath(new URL("../../", import.meta.url)),
    outDir: staged,
  });
  const designs = await readStarterDesigns(staged);
  /**
   * Publishes `files` (or finds them published). The seed seeds nothing once
   * the tenant's defaults are recorded, so the copies go in before the
   * defaults do, and every file must come back as an item: a seed that did
   * nothing fails here, not as a short count later.
   */
  const seed = async (files, { defaults = false } = {}) => {
    const seeded = await seedStarterDesigns({
      store,
      tenantId,
      directory,
      administratorEvidence,
      actor: dave,
      designs: { ...designs, files },
      defaults,
    });
    const results = new Map(
      seeded.items.map((item) => [item.path, item.result]),
    );
    for (const file of files)
      assert.ok(
        results.get(file.path) === "published" ||
          results.get(file.path) === "existing",
        `${file.path}: ${results.get(file.path) ?? "not seeded"}`,
      );
    return seeded;
  };
  await seed(designs.files);

  /** The one read, with its statements. */
  const overview = (actor) =>
    withRequestCost(async () => {
      const page = await reads.designArea({
        actor,
        position: null,
        limit: 100,
        include: "designs",
      });
      return { page, statements: requestCost().dbStatements };
    });
  /** What the page's earlier chain answers: per section, `[id, source]` in list order. */
  const chain = async (actor, page) => {
    const out = {};
    for (const [slot, kind] of SECTION_KINDS) {
      const folder = page.items.find((item) => item.slot === slot);
      if (!folder) continue;
      const listed = await reads.scan({
        actor,
        collection: "library",
        filters: { folderId: folder.id },
        position: null,
        limit: 100,
      });
      assert.equal(listed.exhausted, true, `${slot} fits on one page`);
      out[folder.id] = await Promise.all(
        listed.items
          .filter((document) => document.kind === kind)
          .map(async (document) => [
            document.id,
            (await reads.publishedDocument({ actor, documentId: document.id }))
              .snapshot.root.yaml,
          ]),
      );
    }
    return out;
  };
  /** What the one read answers, in the same shape; every section complete. */
  const answered = (page) => {
    const out = {};
    for (const section of page.designs) {
      assert.equal(section.complete, true, `${section.folderId} complete`);
      out[section.folderId] = section.items.map(({ document, source }) => [
        document.id,
        source,
      ]);
    }
    return out;
  };

  // Without the argument the read answers no designs, as before.
  const plain = await reads.designArea({
    actor: alice,
    position: null,
    limit: 100,
  });
  assert.equal(plain.designs, undefined);
  await assert.rejects(
    reads.designArea({
      actor: alice,
      position: null,
      limit: 100,
      include: "everything",
    }),
    { code: "invalid-input" },
  );

  // The walk's fixture: one read, every section, at most 100 statements.
  const first = await overview(alice);
  assert.equal(first.page.designs.length, SECTION_KINDS.length);
  const before = answered(first.page);
  const counted = Object.values(before).reduce((n, s) => n + s.length, 0);
  assert.ok(counted > 0, `${counted} starter designs`);
  assert.ok(
    first.statements <= STATEMENT_BUDGET,
    `${first.statements} statements on the starter designs`,
  );

  // Who sees what is unchanged, for each kind of reader.
  for (const actor of [dave, alice, carol])
    assert.deepEqual(
      answered((await overview(actor)).page),
      await chain(actor, first.page),
      actor.displayName,
    );

  // Two more copies of every design: the same one read, no more statements.
  await seed([
    ...designs.files,
    ...designs.files.map((file) => copyOf(file, 1)),
    ...designs.files.map((file) => copyOf(file, 2)),
  ]);
  const more = await overview(alice);
  const after = answered(more.page);
  assert.equal(
    Object.values(after).reduce((n, s) => n + s.length, 0),
    counted * 3,
  );
  assert.equal(
    more.statements,
    first.statements,
    `${first.statements} statements for ${counted} designs, ${more.statements} for ${counted * 3}`,
  );

  // A section past the limit answers its first designs, complete: the
  // overview needs no other read for it, however many it holds. The limit
  // is the read budget's candidates (100 in production), here 3, below the
  // copies' count, so the starter copies stand in for a section of 101.
  const NARROW = 3;
  const narrow = createManagedReadServices({
    ...settings,
    administratorEvidence,
    readBudget: { ...FACTS_READ_BUDGET, candidates: NARROW },
  });
  const past = Object.entries(after).filter(([, s]) => s.length > NARROW);
  assert.ok(past.length > 0, `a section with more than ${NARROW} designs`);
  for (const actor of [dave, alice])
    assert.deepEqual(
      answered(
        await narrow.designArea({
          actor,
          position: null,
          limit: NARROW,
          include: "designs",
        }),
      ),
      Object.fromEntries(
        Object.entries(answered((await overview(actor)).page)).map(
          ([id, s]) => [id, s.slice(0, NARROW)],
        ),
      ),
      `${actor.displayName}: the first ${NARROW} of each section, complete`,
    );

  // With the tenant's theme and document defaults recorded: the same
  // designs, still within the budget.
  const all = [
    ...designs.files,
    ...designs.files.map((file) => copyOf(file, 1)),
    ...designs.files.map((file) => copyOf(file, 2)),
  ];
  const withDefaults = await seed(all, { defaults: true });
  // The story design default waits: story designs come with the starter
  // run's templates group, which this test does not deliver.
  assert.deepEqual(withDefaults.defaults, {
    theme: "recorded",
    "document-design": "recorded",
    "story-template": "waiting",
  });
  const defaulted = await overview(alice);
  assert.deepEqual(answered(defaulted.page), after);
  assert.ok(
    defaulted.statements <= STATEMENT_BUDGET,
    `${defaulted.statements} statements with the defaults recorded`,
  );

  // A design moved into a folder only Carol is admitted to leaves Alice's
  // answer and the chain's alike; Carol, the administrator and the chain
  // still agree.
  const closed = (
    await folders.create({
      actor: dave,
      input: {
        parentId: null,
        name: "Carol's closed folder",
        accessMode: "restricted",
        owners: [{ type: "user", tenantId, objectId: carol.objectId }],
        grants: [
          {
            principal: { type: "user", tenantId, objectId: carol.objectId },
            role: "folder-owner",
          },
        ],
      },
      requestId: randomUUID(),
    })
  ).value;
  const [movedId] = after[more.page.designs[0].folderId].at(-1);
  await store.transaction(
    async (tx) => {
      const { version } = await tx.documents.get(movedId);
      await tx.documents.move({
        id: movedId,
        expectedVersion: version,
        folderId: closed.id,
        audit: { actorId: dave.id, action: "fixture", requestId: "m" },
      });
    },
    { policyMutation: true },
  );
  await assert.rejects(
    reads.publishedDocument({ actor: alice, documentId: movedId }),
  );
  for (const actor of [dave, alice, carol]) {
    const mine = answered((await overview(actor)).page);
    assert.ok(
      Object.values(mine).every((s) => s.every(([id]) => id !== movedId)),
      `${actor.displayName}: a design outside the sections is not listed`,
    );
    assert.deepEqual(mine, await chain(actor, first.page), actor.displayName);
  }
});
