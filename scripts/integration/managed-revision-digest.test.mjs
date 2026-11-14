import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import {
  createManagedReadServices,
  ManagedReadError,
} from "../../server/managed/read-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { ProjectionValidationError } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-212 on PostgreSQL: every revision records its kind (edit, autosave,
 * restore; import and mcp are asserted in the import and MCP suites) and the
 * one-time backfill rule; the history.digest hook stores a digest in the
 * saving transaction; the history pages 120 revisions by position without
 * gaps or repeats and filters published and comment-resolving revisions;
 * summary edits are append-only and allowed for the author and an owner,
 * 403 for another contributor and 404 for a Reader; the history compare
 * labels structured changes, carries hunks and visual marks and lists the
 * threads resolved between two revisions.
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
const refused = (code) => (error) => {
  assert.equal(error?.name, "StoreError", String(error));
  assert.equal(error.code, code);
  return true;
};
// Node `a` references a release catalog entry (resolvable without seeding).
const S3 = "catalog/aws/storage/simple-storage-service";
const RDS = "catalog/aws/databases/rds";
const diagram = ({ nodes, flow, direction = "LR", ref = S3 }) =>
  `diagram: "1"\ntitle: Shop\ndirection: ${direction}\nnodes:\n${nodes
    .map(
      ([id, title]) =>
        `  - id: ${id}\n    title: ${title}\n${id === "a" ? `    ref: ${ref}\n` : ""}`,
    )
    .join("")}flows:\n  - a -> b: ${flow}\n`;
const BASE = diagram({
  nodes: [
    ["a", "Alpha"],
    ["b", "Beta"],
  ],
  flow: "calls",
});

test("history timeline on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_history_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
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
    return actor;
  }
  // Pat and Dave own the folder, Ann edits it, Eve and Bea read it, Out has
  // no access at all.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    ann = await employee("Ann"),
    eve = await employee("Eve"),
    bea = await employee("Bea"),
    out = await employee("Out");
  // Gail administers Atlas (the administrator group); she suspends Eve
  // through the administration service at the end.
  const adminGroup = randomUUID();
  const gail = await employee("Gail", [adminGroup]);
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const history = createHistoryServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
    contentServices: content,
  });
  const comments = createCommentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });

  const desk = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.id, dave.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      for (const [actor, role] of [
        [pat, "folder-owner"],
        [dave, "folder-owner"],
        [ann, "contributor"],
        [eve, "reader"],
        [bea, "reader"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: actor.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const save = async (actor, id, text, summary = "Save", extra = {}) =>
    content.save({
      actor,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary,
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id,
        version: (await row(id)).version,
      }),
      requestId: randomUUID(),
      ...extra,
    });
  async function publish(documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: pat,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }
  const kindOf = async (id) =>
    (await db.query("SELECT revision_kind FROM revisions WHERE id=$1", [id]))
      .rows[0].revision_kind;
  const digestOf = async (id) =>
    (
      await db.query(
        "SELECT digest FROM revision_digests WHERE revision_id=$1",
        [id],
      )
    ).rows[0]?.digest ?? null;
  const create = async (actor, title, kind, text) =>
    (
      await content.create({
        actor,
        input: {
          folderId: desk.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;

  // Kinds: a create and a named save are edits, the browser's autosave
  // summary an autosave, a restore a restore, a trusted MCP save mcp.
  const shop = await create(pat, "Shop", "diagram", BASE);
  const first = (await row(shop.id)).head_revision_id;
  assert.equal(await kindOf(first), "edit");
  const grown = diagram({
    nodes: [
      ["a", "Alpha"],
      ["b", "Beta"],
      ["c", "Gamma"],
      ["d", "Delta"],
    ],
    flow: "invokes",
  });
  const second = (await save(ann, shop.id, grown, "Two more")).value.id;
  assert.equal(await kindOf(second), "edit");
  const autosaved = (
    await save(
      ann,
      shop.id,
      grown.replace("Gamma", "Gamma2"),
      "Edited in Atlas",
    )
  ).value.id;
  assert.equal(await kindOf(autosaved), "autosave");
  const viaMcp = (
    await save(pat, shop.id, grown, "From a client", { revisionKind: "mcp" })
  ).value.id;
  assert.equal(await kindOf(viaMcp), "mcp");
  await assert.rejects(
    save(pat, shop.id, grown, "x", { revisionKind: "restore" }),
    refused("invalid-input"),
  );
  const restored = (
    await history.restore({
      actor: pat,
      documentId: shop.id,
      input: {
        revisionId: first,
        expectedRevisionId: (await row(shop.id)).head_revision_id,
        summary: "Back to the start",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: shop.id,
        version: (await row(shop.id)).version,
      }),
      requestId: randomUUID(),
    })
  ).value.id;
  assert.equal(await kindOf(restored), "restore");

  // A first revision is compared with an empty text: everything is added.
  const firstDigest = await digestOf(first);
  assert.deepEqual(
    [firstDigest.added, firstDigest.changed, firstDigest.removed],
    [5, 0, 0],
  );
  assert.deepEqual(
    firstDigest.items.map((i) => [i.change, i.id, i.name]),
    [
      ["added", "a", "Alpha"],
      ["added", "b", "Beta"],
      ["added", "a->b", "calls"],
      ["added", null, "direction"],
      ["added", null, "title"],
    ],
  );
  // The digest: two nodes added and one flow renamed, with their names.
  const grownDigest = await digestOf(second);
  assert.deepEqual(
    [grownDigest.added, grownDigest.changed, grownDigest.removed],
    [2, 1, 0],
  );
  assert.deepEqual(
    grownDigest.items.map((i) => [i.change, i.id, i.name]),
    [
      ["added", "c", "Gamma"],
      ["added", "d", "Delta"],
      ["changed", "a->b", "invokes"],
    ],
  );
  // A document edit adding a paragraph under Overview names that heading.
  const notes = await create(
    pat,
    "Notes",
    "doc",
    "# Notes\n\n## Overview\n\nFirst.\n\n## Risks\n\nNone.\n",
  );
  const noted = (
    await save(
      pat,
      notes.id,
      "# Notes\n\n## Overview\n\nFirst.\n\nA new paragraph.\n\n## Risks\n\nNone.\n",
    )
  ).value.id;
  const notedDigest = await digestOf(noted);
  assert.deepEqual(
    [notedDigest.added, notedDigest.changed, notedDigest.removed],
    [1, 0, 0],
  );
  assert.deepEqual(notedDigest.headings, ["Overview"]);
  assert.equal(notedDigest.items[0].heading, "Overview");
  // Dialect ids have no length bound: a first revision of 50 nodes with
  // 1,500-character ids saves, and its digest fits the column (ids clipped).
  const longIds = await create(
    pat,
    "Long ids",
    "diagram",
    `diagram: "1"\ntitle: Long\nnodes:\n${Array.from(
      { length: 50 },
      (_, i) => `  - id: n${i}${"x".repeat(1500)}\n    title: N${i}\n`,
    ).join("")}`,
  );
  const longDigest = await digestOf((await row(longIds.id)).head_revision_id);
  assert.equal(longDigest.added, 51);
  assert.equal(longDigest.truncated, true);
  assert.ok(longDigest.items.every((i) => (i.id ?? "").length <= 120));
  // Digests are sealed with their revision.
  await assert.rejects(
    db.query("UPDATE revision_digests SET digest='{}' WHERE revision_id=$1", [
      noted,
    ]),
  );

  // The backfill rule of migration 042, on these rows, rolled back: a
  // restore by provenance, the autosave text an autosave, the rest edits.
  const backfill = /UPDATE public\.revisions[\s\S]*?;/.exec(
    readFileSync(
      new URL(
        "../../server/managed/migrations/042-revision-kind-digest.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  )[0];
  await db.query("BEGIN");
  try {
    await db.query(
      "ALTER TABLE public.revisions DISABLE TRIGGER immutable_record",
    );
    await db.query("UPDATE public.revisions SET revision_kind='edit'");
    await db.query(backfill);
    const kinds = Object.fromEntries(
      (
        await db.query(
          "SELECT id,revision_kind FROM revisions WHERE document_id=$1",
          [shop.id],
        )
      ).rows.map((r) => [r.id, r.revision_kind]),
    );
    assert.deepEqual(
      [first, second, autosaved, viaMcp, restored].map((id) => kinds[id]),
      ["edit", "edit", "autosave", "edit", "restore"],
    );
  } finally {
    await db.query("ROLLBACK");
  }
  assert.equal(await kindOf(restored), "restore");

  // Summary edits: the author and an owner may, another contributor is 403,
  // a Reader the history's 404. The revision itself never changes.
  const edit = (actor, revisionId, summary) =>
    history.editSummary({
      actor,
      documentId: shop.id,
      revisionId,
      input: { summary },
      requestId: randomUUID(),
    });
  const own = await edit(ann, second, "Added Gamma and Delta");
  assert.equal(own.summary, "Added Gamma and Delta");
  assert.equal(own.summaryEdited, true);
  assert.equal(own.kind, "edit");
  const byOwner = await edit(pat, second, "Owner wording");
  assert.equal(byOwner.summary, "Owner wording");
  await assert.rejects(edit(ann, first, "Not mine"), refused("forbidden"));
  await assert.rejects(edit(eve, second, "Reader"), refused("not-found"));
  await assert.rejects(
    history.editSummary({
      actor: pat,
      documentId: shop.id,
      revisionId: second,
      input: { summary: "x", extra: true },
      requestId: randomUUID(),
    }),
  );
  assert.equal(
    (await db.query("SELECT summary FROM revisions WHERE id=$1", [second]))
      .rows[0].summary,
    "Two more",
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM audit WHERE action='revision.summary.edit' AND resource_id=$1",
        [shop.id],
      )
    ).rows[0].n,
    2,
  );
  await assert.rejects(
    db.query("UPDATE revision_summary_edits SET summary='y'"),
  );

  // DG-213: every history entry names its author (as comment search names
  // comment authors) and says whether the caller may edit its summary; the
  // flag is the edit route's own rule, so for the document owner, another
  // folder owner and a contributor it matches what the route then does. A
  // Reader can list neither the history nor edit (404 both).
  const probe = await create(pat, "Summary probe", "diagram", BASE);
  const byPat = (await row(probe.id)).head_revision_id;
  const byAnn = (await save(ann, probe.id, grown, "Ann's save")).value.id;
  const byDave = (await save(dave, probe.id, BASE, "Dave's save")).value.id;
  const names = { [pat.id]: "Pat", [ann.id]: "Ann", [dave.id]: "Dave" };
  const editable = {
    [pat.id]: [byPat, byAnn, byDave],
    [dave.id]: [byPat, byAnn, byDave],
    [ann.id]: [byAnn],
  };
  for (const actor of [pat, dave, ann]) {
    const page = await history.list({
      actor,
      documentId: probe.id,
      limit: 100,
    });
    assert.equal(page.items.length, 3);
    for (const entry of page.items) {
      assert.deepEqual(
        { id: entry.author.id, displayName: entry.author.displayName },
        { id: entry.actorId, displayName: names[entry.actorId] },
      );
      assert.ok("markerColor" in entry.author);
      const routeAllows = await history
        .editSummary({
          actor,
          documentId: probe.id,
          revisionId: entry.id,
          input: { summary: entry.summary },
          requestId: randomUUID(),
        })
        .then(
          (edited) => {
            assert.equal(edited.canEditSummary, true);
            assert.equal(edited.author.id, entry.actorId);
            return true;
          },
          (error) => {
            assert.equal(error.code, "forbidden");
            return false;
          },
        );
      assert.equal(
        entry.canEditSummary,
        routeAllows,
        `${names[actor.id]} on ${names[entry.actorId]}'s revision`,
      );
      assert.equal(entry.canEditSummary, editable[actor.id].includes(entry.id));
    }
  }
  await assert.rejects(
    history.list({ actor: eve, documentId: probe.id, limit: 100 }),
    refused("not-found"),
  );
  await assert.rejects(edit(eve, byPat, "Reader"), refused("not-found"));

  // Compare: a reference, a flow label and a setting change, hunks and
  // visual marks.
  const tuned = (
    await save(
      pat,
      shop.id,
      diagram({
        nodes: [
          ["a", "Alpha"],
          ["b", "Beta"],
        ],
        flow: "talks to",
        direction: "TB",
        ref: RDS,
      }),
    )
  ).value.id;
  // A thread on the draft, resolved after this save: it resolves at `tuned`.
  const thread = await comments.createThread({
    actor: pat,
    documentId: shop.id,
    requestId: randomUUID(),
    anchor: { kind: "element", elementId: "a" },
    body: "Check the label",
  });
  await comments.updateThread({
    actor: pat,
    threadId: thread.thread.id,
    requestId: randomUUID(),
    status: "resolved",
  });
  assert.equal(
    (
      await db.query(
        "SELECT resolved_revision_id FROM comment_threads WHERE id=$1",
        [thread.thread.id],
      )
    ).rows[0].resolved_revision_id,
    tuned,
  );
  const compared = await history.compareHistory({
    actor: pat,
    documentId: shop.id,
    fromRevisionId: first,
    toRevisionId: tuned,
  });
  assert.deepEqual(
    compared.structured.map((s) => s.label),
    [
      `Node Alpha: reference "${S3}" → "${RDS}"`,
      'Flow a -> b: label "calls" → "talks to"',
      'Setting direction: "LR" → "TB"',
    ],
  );
  assert.ok(compared.hunks.length >= 1);
  assert.ok(compared.hunks[0].lines.includes("-direction: LR"));
  assert.ok(compared.hunks[0].lines.includes("+direction: TB"));
  assert.ok(compared.hunks[0].lines.includes(`-    ref: ${S3}`));
  assert.ok(compared.hunks[0].lines.includes(`+    ref: ${RDS}`));
  assert.deepEqual(compared.visual.marks, [
    { elementId: "a", change: "changed", side: "after" },
    { elementId: "a->b", change: "changed", side: "after" },
  ]);
  assert.deepEqual(
    compared.resolvedThreads.map((r) => [r.id, r.revisionId]),
    [[thread.thread.id, tuned]],
  );
  assert.equal(compared.summary.resolvedThreads, 1);
  // A range that ends before the resolving revision lists none.
  assert.deepEqual(
    (
      await history.compareHistory({
        actor: pat,
        documentId: shop.id,
        fromRevisionId: first,
        toRevisionId: second,
      })
    ).resolvedThreads,
    [],
  );
  // Both revisions must belong to the document: a revision of another
  // document is refused.
  await assert.rejects(
    history.compareHistory({
      actor: pat,
      documentId: shop.id,
      fromRevisionId: noted,
      toRevisionId: tuned,
    }),
    refused("not-found"),
  );
  // A Reader cannot compare the history.
  await assert.rejects(
    history.compareHistory({
      actor: eve,
      documentId: shop.id,
      fromRevisionId: first,
      toRevisionId: tuned,
    }),
    refused("not-found"),
  );

  // Filters: comments lists only the revision that resolved a thread;
  // published only the published revision.
  const list = (actor, documentId, extra = {}) =>
    history.list({ actor, documentId, limit: 100, ...extra });
  assert.deepEqual(
    (await list(pat, shop.id, { filter: "comments" })).items.map((i) => i.id),
    [tuned],
  );
  const tunedEntry = (await list(pat, shop.id)).items.find(
    (i) => i.id === tuned,
  );
  assert.equal(tunedEntry.resolvedThreadCount, 1);
  assert.equal(
    (await list(pat, shop.id)).items.find((i) => i.id === second).summary,
    "Owner wording",
  );
  await publish(shop.id);
  const published = (await list(pat, shop.id, { filter: "published" })).items;
  assert.deepEqual(
    published.map((i) => i.id),
    [(await row(shop.id)).head_revision_id],
  );
  assert.equal(published[0].publications[0].number, 1);
  assert.deepEqual(
    (await list(ann, shop.id, { filter: "mine" })).items
      .map((i) => i.id)
      .sort(),
    [second, autosaved].sort(),
  );
  assert.deepEqual(
    (await list(pat, shop.id, { q: "owner WORD" })).items.map((i) => i.id),
    [second],
  );
  assert.deepEqual(
    (await list(pat, shop.id, { q: "%" })).items.map((i) => i.id),
    [],
  );
  await assert.rejects(list(eve, shop.id), refused("not-found"));

  // DG-337: GET revisions/{rid} reads the revision and its author in one
  // transaction. The answer is the two separate reads' answer, key order
  // included; a refusal of the revision stays the history service's
  // StoreError (MCP's storeCode reads only that class), a failure of the
  // author projection the read services' ManagedReadError.
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });
  const apart = async (actor, documentId, revisionId) => {
    const revision = await history.revision({ actor, documentId, revisionId });
    const [author] = await reads.revisionAuthors({
      actor,
      documentId,
      revisionIds: [revisionId],
    });
    return { ...revision, author };
  };
  const together = await history.revisionWithAuthor({
    actor: pat,
    documentId: shop.id,
    revisionId: second,
  });
  assert.equal(together.author.displayName, "Ann");
  assert.equal(
    JSON.stringify(together),
    JSON.stringify(await apart(pat, shop.id, second)),
  );
  const sameRefusal = async (actor, documentId, revisionId, name, code) => {
    let before;
    await assert.rejects(
      history.revision({ actor, documentId, revisionId }),
      (error) => ((before = error), true),
    );
    assert.equal(before.name, name, String(before));
    assert.equal(before.code, code);
    await assert.rejects(
      history.revisionWithAuthor({ actor, documentId, revisionId }),
      (error) => {
        assert.equal(error.constructor, before.constructor, String(error));
        assert.equal(error.name, name);
        assert.equal(error.code, code);
        return true;
      },
    );
  };
  // Not a revision ID; a revision of another document; an unknown
  // document; a Reader of the folder; someone without access; another
  // tenant's actor.
  await sameRefusal(pat, shop.id, "nope", "StoreError", "invalid-input");
  await sameRefusal(pat, shop.id, noted, "StoreError", "not-found");
  await sameRefusal(pat, randomUUID(), second, "StoreError", "not-found");
  await sameRefusal(eve, shop.id, second, "StoreError", "not-found");
  await sameRefusal(out, shop.id, second, "StoreError", "not-found");
  await sameRefusal(
    { ...pat, tenantId: randomUUID() },
    shop.id,
    second,
    "StoreError",
    "authentication-required",
  );
  // The author's subject read failing: over the metadata budget is the read
  // services' capacity refusal, anything else their unavailable refusal
  // (with the failure as its cause), exactly as revisionAuthors refuses.
  let authorRead = null;
  const authorFailing = {
    ...store,
    read: (fn) =>
      store.read((tx) => {
        const models = tx.readModels;
        tx.readModels = {
          ...models,
          withMetadataBudget(v) {
            const r = models.withMetadataBudget(v);
            // Only the author projection's own subject read, never the
            // session recheck's (another subject) or a facts load's.
            if (v.repeatable || authorRead === null) return r;
            return {
              ...r,
              subjects: {
                ...r.subjects,
                get: async (input) =>
                  input.id === ann.id
                    ? authorRead(input)
                    : r.subjects.get(input),
              },
            };
          },
        };
        return fn(tx);
      }),
  };
  const failingHistory = createHistoryServices({
    ...settings,
    store: authorFailing,
    administratorEvidence,
    ...compatibility,
    contentServices: content,
  });
  const failingReads = createManagedReadServices({
    ...settings,
    store: authorFailing,
    administratorEvidence,
  });
  for (const [failure, code] of [
    [
      async () => {
        throw new StoreError("read-budget-exceeded");
      },
      "capacity-exceeded",
    ],
    [async () => null, "unavailable"],
    // An author projection past its bytes (a display name of megabytes) is
    // capacity in both, not the store's unavailable.
    [
      async () => {
        throw new ProjectionValidationError("SubjectDisplay.utf8-bytes");
      },
      "capacity-exceeded",
    ],
  ]) {
    authorRead = failure;
    const input = { actor: pat, documentId: shop.id };
    let before;
    await assert.rejects(
      failingReads.revisionAuthors({ ...input, revisionIds: [second] }),
      (error) => ((before = error), true),
    );
    assert.ok(before instanceof ManagedReadError, String(before));
    assert.equal(before.code, code);
    await assert.rejects(
      failingHistory.revisionWithAuthor({ ...input, revisionId: second }),
      (error) => {
        assert.ok(error instanceof ManagedReadError, String(error));
        assert.equal(error.name, "ManagedReadError");
        assert.equal(error.code, code);
        assert.equal(
          error.cause?.constructor,
          before.cause?.constructor,
          "same cause",
        );
        return true;
      },
    );
  }
  authorRead = null;
  // The revision part refuses first, as before: a Reader's refusal is still
  // the history service's, even with the author read failing.
  authorRead = async () => {
    throw new StoreError("read-budget-exceeded");
  };
  await assert.rejects(
    failingHistory.revisionWithAuthor({
      actor: eve,
      documentId: shop.id,
      revisionId: second,
    }),
    refused("not-found"),
  );
  authorRead = null;

  // Paging: 120 revisions in three pages of 40, newest first, no gaps or
  // repeats.
  const pages = await create(pat, "Pages", "diagram", BASE);
  for (let i = 1; i < 120; i++)
    await save(
      pat,
      pages.id,
      diagram({
        nodes: [
          ["a", "Alpha"],
          ["b", `Beta ${i}`],
        ],
        flow: "calls",
      }),
      `Save ${i}`,
    );
  const seen = [];
  let position = null;
  let rounds = 0;
  for (;;) {
    const page = await history.list({
      actor: pat,
      documentId: pages.id,
      position,
      limit: 40,
    });
    rounds += 1;
    seen.push(...page.items.map((i) => i.id));
    if (page.exhausted) break;
    position = page.nextPosition;
  }
  const expected = (
    await db.query(
      "SELECT id FROM revisions WHERE document_id=$1 ORDER BY created_at DESC,id DESC",
      [pages.id],
    )
  ).rows.map((r) => r.id);
  assert.equal(expected.length, 120);
  assert.equal(rounds, 3);
  assert.deepEqual(seen, expected);
  assert.equal(new Set(seen).size, 120);
});

test("before migration 042: saves, restores and history work without kinds or digests", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_history_old_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(join(tmpdir(), "atlas-history-041-"));
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });
  // The database stops at schema 41.
  const position = MIGRATION_FILES.indexOf("042-revision-kind-digest.sql");
  assert.equal(position, 41);
  const BEFORE = MIGRATION_FILES.slice(0, position);
  const migrations = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrations)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(BEFORE),
  );

  const now = Date.now();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({
      tenantId,
      objectId: randomUUID(),
      displayName: "Pat",
    }),
  );
  const session = await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: sha(opaque()),
      csrfHash: sha(opaque()),
      absoluteExpiresAt: new Date(now + 3600000),
      idleExpiresAt: new Date(now + 3600000),
    }),
  );
  const pat = {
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
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: randomUUID(),
    }),
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices(settings);
  const history = createHistoryServices({
    ...settings,
    contentServices: content,
  });
  const desk = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      await tx.grants.add({
        folderId: f.id,
        tenantId,
        principalType: "user",
        objectId: pat.objectId,
        role: "folder-owner",
      });
      return f;
    },
    { policyMutation: true },
  );
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });

  // Create, save (also as an autosave and as MCP) and restore all work.
  const shop = (
    await content.create({
      actor: pat,
      input: {
        folderId: desk.id,
        title: "Shop",
        kind: "diagram",
        yaml: BASE,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const first = (await row(shop.id)).head_revision_id;
  const grown = diagram({
    nodes: [
      ["a", "Alpha"],
      ["b", "Beta"],
      ["c", "Gamma"],
    ],
    flow: "invokes",
  });
  const save = async (text, summary, extra = {}) =>
    (
      await content.save({
        actor: pat,
        input: {
          expectedRevisionId: (await row(shop.id)).head_revision_id,
          yaml: text,
          schemaVersion: "1",
          summary,
          reviewBasePublicationId: null,
        },
        documentId: shop.id,
        ifMatch: await etag(shop.id),
        requestId: randomUUID(),
        ...extra,
      })
    ).value.id;
  const second = await save(grown, "Grown");
  const autosaved = await save(BASE, "Edited in Atlas");
  const viaMcp = await save(grown, "From a client", { revisionKind: "mcp" });
  const restored = (
    await history.restore({
      actor: pat,
      documentId: shop.id,
      input: {
        revisionId: first,
        expectedRevisionId: (await row(shop.id)).head_revision_id,
        summary: "Back to the start",
      },
      ifMatch: await etag(shop.id),
      requestId: randomUUID(),
    })
  ).value.id;
  assert.equal((await row(shop.id)).head_revision_id, restored);

  // The history reads every kind as edit, with no digest, no summary edit
  // and no thread counts; the comments filter finds nothing.
  const page = await history.list({
    actor: pat,
    documentId: shop.id,
    limit: 100,
  });
  assert.deepEqual(
    page.items.map((i) => [i.id, i.kind, i.digest, i.summaryEdited]),
    [restored, viaMcp, autosaved, second, first].map((id) => [
      id,
      "edit",
      null,
      false,
    ]),
  );
  assert.equal(
    (
      await history.list({
        actor: pat,
        documentId: shop.id,
        limit: 100,
        q: "grown",
      })
    ).items[0].id,
    second,
  );
  assert.deepEqual(
    (
      await history.list({
        actor: pat,
        documentId: shop.id,
        limit: 100,
        filter: "comments",
      })
    ).items,
    [],
  );
  const compared = await history.compareHistory({
    actor: pat,
    documentId: shop.id,
    fromRevisionId: first,
    toRevisionId: second,
  });
  assert.ok(compared.structured.length > 0);
  assert.deepEqual(compared.resolvedThreads, []);
  // A summary edit has nowhere to go: refused, nothing written.
  await assert.rejects(
    history.editSummary({
      actor: pat,
      documentId: shop.id,
      revisionId: second,
      input: { summary: "Reworded" },
      requestId: randomUUID(),
    }),
    refused("store-unavailable"),
  );

  // Migration 042 then backfills the kinds of these rows.
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(position),
  );
  const kinds = Object.fromEntries(
    (
      await db.query(
        "SELECT id,revision_kind FROM revisions WHERE document_id=$1",
        [shop.id],
      )
    ).rows.map((r) => [r.id, r.revision_kind]),
  );
  assert.deepEqual(
    [first, second, autosaved, viaMcp, restored].map((id) => kinds[id]),
    ["edit", "edit", "autosave", "edit", "restore"],
  );
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM revision_digests")).rows[0]
      .n,
    0,
  );
});
