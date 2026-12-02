import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createUsedIn } from "../../server/managed/used-in-services.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  usedInAdapter,
  usedInRoutes,
} from "../../server/managed/routes/used-in.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-143 step 2 on PostgreSQL: GET /api/v1/documents/{documentId}/used-in
 * lists, for one caller, the documents whose head revision (`latest`) or
 * current publication (`published`) pins a document, read from
 * reference_edges. Sources the caller may not read and trashed sources are
 * absent; an unknown and an unreadable target are the same 404; cursor
 * pages walk every entry once and bind the caller and policy.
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

test("Used in lists the readable documents that pin a document on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_used_in_${randomUUID().replaceAll("-", "")}`;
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
  const evidence = new Map();
  async function employee(displayName) {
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
      groupIds: [],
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
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    dave = await employee("Dave"),
    eve = await employee("Eve"),
    frank = await employee("Frank");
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
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const deletion = createDeletionServices(settings);
  const usedIn = createUsedIn({ ...settings, administratorEvidence });

  /** A top-level restricted folder Alice and Dave own, with further grants. */
  const grant = (tx, folderId, actor, role) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType: "user",
      objectId: actor.objectId,
      role,
    });
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [alice.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [alice, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
          await grant(tx, f.id, actor, role);
        return f;
      },
      { policyMutation: true },
    );
  // Parts: everyone but Eve reads publications. Atelier: Bob co-authors,
  // Frank reads publications only. Bureau: Carol reads publications only.
  // Alice's Personal Diagrams: Bob co-authors. Eve reads nothing.
  const parts = await folder("Parts", [
      [bob, "reader"],
      [carol, "reader"],
      [frank, "reader"],
    ]),
    atelier = await folder("Atelier", [
      [bob, "contributor"],
      [frank, "reader"],
    ]),
    bureau = await folder("Bureau", [[carol, "reader"]]);

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version,deleted_at FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (folderId, title, kind, text, extra = {}) =>
    (
      await content.create({
        actor: alice,
        input: {
          folderId,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
          ...extra,
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (id, text) =>
    content.save({
      actor: alice,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  /** Publishes `documentId`'s head in place (Dave approves); its publication id. */
  async function publish(documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: alice,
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
  const edges = async (target) =>
    (
      await db.query(
        "SELECT source_document_id AS s, role FROM reference_edges WHERE target_document_id=$1",
        [target],
      )
    ).rows
      .map((r) => `${r.s}:${r.role}`)
      .sort();

  // The target: a published component in Parts.
  const part = await create(
    parts.id,
    "Part",
    "component",
    `diagram: "1"\ntitle: Part\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`,
  );
  const partPublication = await publish(part.id);
  const partPin = (reference) => ({
    kind: "diagram",
    reference,
    source: { type: "publication", publicationId: partPublication },
  });
  // Atelier "atlas Map": a diagram whose head (never published) pins Part.
  const map = await create(
    atelier.id,
    "atlas Map",
    "diagram",
    `diagram: "1"\ntitle: atlas Map\nnodes:\n  - id: a\n    ref: ws/components/part\n`,
    { dependencySelections: [partPin("ws/components/part")] },
  );
  // Atelier "Both": a document whose head and publication both pin Part.
  const both = await create(
    atelier.id,
    "Both",
    "doc",
    `# Both\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  const bothPublication = await publish(both.id);
  // Bureau "Notes": its publication pins Part; its later head does not.
  const notes = await create(
    bureau.id,
    "Notes",
    "doc",
    `# Notes\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  await publish(notes.id);
  await save(notes.id, "# Notes\n\nNo part any more.\n");
  // Atelier "Gone": pins Part, then trashed; its edges stay in the index.
  const gone = await create(
    atelier.id,
    "Gone",
    "doc",
    `# Gone\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  await deletion.deleteDocument({
    actor: alice,
    documentId: gone.id,
    ifMatch: await etagOf(gone.id),
    requestId: randomUUID(),
  });
  assert.ok((await row(gone.id)).deleted_at);
  // Bureau "Draft note": published pinning Part, then a later head (never
  // published) that still pins it.
  const draft = await create(
    bureau.id,
    "Draft note",
    "doc",
    `# Draft note\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  await publish(draft.id);
  await save(
    draft.id,
    `# Draft note\n\n::diagram{ref=ws/${part.id}}\n\nMore.\n`,
  );
  // Bureau "Leaflet": published pinning Part, then renamed "Zeppelin"; the
  // rename writes no revision, so its head is still the published revision.
  const leaflet = await create(
    bureau.id,
    "Leaflet",
    "doc",
    `# Leaflet\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  await publish(leaflet.id);
  await content.rename({
    actor: alice,
    documentId: leaflet.id,
    input: { title: "Zeppelin" },
    ifMatch: await etagOf(leaflet.id),
    requestId: randomUUID(),
  });
  // Alice's Personal Diagrams, where Bob co-authors: "Pocket", a shared
  // document pinning Part, and "Both (copy)", Alice's private copy of Both's
  // publication, whose head keeps that pin.
  const personal = (
    await personalFolders(folders, { actor: alice, requestId: randomUUID() })
  ).children["personal-diagrams"].id;
  await store.transaction((tx) => grant(tx, personal, bob, "contributor"), {
    policyMutation: true,
  });
  const pocket = await create(
    personal,
    "Pocket",
    "doc",
    `# Pocket\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  const copy = {
    id: (
      await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: bothPublication,
          destinationFolderId: personal,
        },
        destinationFolderId: personal,
        requestId: randomUUID(),
      })
    ).value.documentId,
  };
  assert.deepEqual(
    await edges(part.id),
    [
      `${map.id}:head`,
      `${both.id}:head`,
      `${both.id}:publication`,
      `${notes.id}:publication`,
      `${gone.id}:head`,
      `${draft.id}:head`,
      `${draft.id}:publication`,
      `${leaflet.id}:head`,
      `${leaflet.id}:publication`,
      `${pocket.id}:head`,
      `${copy.id}:head`,
    ].sort(),
    "the fixture's reverse index",
  );

  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "t", key: Buffer.alloc(32, 7) }] }),
  );
  const routes = compileRoutes([usedInRoutes]);
  const adapter = usedInAdapter({ usedIn, pagination, tenantId });
  /** One GET through the mounted route: `{ status, body }` or the public error. */
  async function get(actor, target, slot = adapter) {
    const path = target.split("?")[0];
    const route = routes(path, "GET");
    assert.ok(route, path);
    const req = {
      method: "GET",
      url: target,
      headersDistinct: { cookie: [`__Host-atlas_session=${"S".repeat(43)}`] },
    };
    const res = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
      },
      end(body) {
        this.body = body;
      },
    };
    try {
      await route.handler({
        req,
        res,
        dependencies: {
          identity: { authenticate: async () => actor },
          usedIn: slot,
        },
      });
      return { status: res.status, body: JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }
  const at = (id, query = "") =>
    `/api/v1/documents/${id}/used-in${query ? `?${query}` : ""}`;
  /** Every page of `id` for `actor`, following nextCursor until null. */
  async function walk(actor, id, limit, slot = adapter) {
    const pages = [];
    let cursor = null;
    do {
      const query = [
        ...(cursor ? [`cursor=${encodeURIComponent(cursor)}`] : []),
        ...(limit ? [`limit=${limit}`] : []),
      ].join("&");
      const page = await get(actor, at(id, query), slot);
      assert.equal(page.status, 200, JSON.stringify(page));
      validateManagedModel("DocumentUsedIn", page.body);
      pages.push(page.body);
      cursor = page.body.nextCursor;
      assert.ok(pages.length < 20, "the walk ends");
    } while (cursor !== null);
    return pages;
  }
  const entry = (doc, kind, title, latest, published) => ({
    documentId: doc.id,
    kind,
    title,
    latest,
    published,
  });
  const MAP = entry(map, "diagram", "atlas Map", true, false),
    BOTH = entry(both, "doc", "Both", true, true),
    NOTES_OWNER = entry(notes, "doc", "Notes", false, true),
    NOTES_READER = entry(notes, "doc", "Notes", false, true),
    COPY = entry(copy, "doc", "Both (copy)", true, false),
    DRAFT_OWNER = entry(draft, "doc", "Draft note", true, true),
    DRAFT_READER = entry(draft, "doc", "Draft note", false, true),
    POCKET = entry(pocket, "doc", "Pocket", true, false),
    // Ordered by the live title "Zeppelin" (known limitation).
    LEAFLET_OWNER = entry(leaflet, "doc", "Zeppelin", true, true),
    LEAFLET_READER = entry(leaflet, "doc", "Leaflet", false, true),
    BOTH_READER = entry(both, "doc", "Both", false, true);
  const ALICE = [
    MAP,
    BOTH,
    COPY,
    DRAFT_OWNER,
    NOTES_OWNER,
    POCKET,
    LEAFLET_OWNER,
  ];

  await t.test(
    "the owner sees every live user with its flags, in lower(title) order",
    async () => {
      const page = await get(alice, at(part.id));
      assert.equal(page.status, 200);
      assert.deepEqual(page.body, { items: ALICE, nextCursor: null });
    },
  );

  await t.test(
    "a viewer sees only the sources they may read, nothing about the others",
    async () => {
      // Carol reads Part's publication and Bureau's publications only: Notes
      // is listed through its publication; Atelier's sources are absent.
      assert.deepEqual((await get(carol, at(part.id))).body, {
        items: [DRAFT_READER, NOTES_READER, LEAFLET_READER],
        nextCursor: null,
      });
      // Bob co-authors Atelier and Alice's Personal Diagrams and reads
      // nothing in Bureau. Alice's private copy there is hers alone: no
      // entry, so no latest either.
      assert.deepEqual((await get(bob, at(part.id))).body, {
        items: [MAP, BOTH, POCKET],
        nextCursor: null,
      });
    },
  );

  await t.test(
    "latest needs the authoring rule; a reader sees the publication's title",
    async () => {
      // Frank reads Atelier: Both's head is its published revision, yet a
      // reader gets only `published`; the draft Map is absent.
      assert.deepEqual((await get(frank, at(part.id))).body, {
        items: [BOTH_READER],
        nextCursor: null,
      });
      // Carol reads Bureau: Draft note's newer head is not hers, and the
      // renamed Leaflet shows its publication's title, never "Zeppelin".
      const carolItems = (await get(carol, at(part.id))).body.items;
      assert.deepEqual(
        carolItems.find((i) => i.documentId === draft.id),
        DRAFT_READER,
      );
      assert.deepEqual(
        carolItems.find((i) => i.documentId === leaflet.id),
        LEAFLET_READER,
      );
      assert.ok(!JSON.stringify(carolItems).includes("Zeppelin"));
    },
  );

  await t.test(
    "an unknown, an unreadable and a trashed target are the same 404",
    async () => {
      const unknown = await get(eve, at(randomUUID()));
      assert.equal(unknown.status, 404);
      assert.deepEqual(await get(eve, at(part.id)), unknown);
      assert.deepEqual(await get(alice, at(gone.id)), unknown);
      // Carol reads Atelier's nothing, so a draft there is unreadable too.
      assert.deepEqual(await get(carol, at(map.id)), unknown);
      // Frank reads Atelier, but Map is only a draft: the authoring branch
      // refuses him; Alice, who may author it, reads it.
      assert.deepEqual(await get(frank, at(map.id)), unknown);
      assert.equal((await get(alice, at(map.id))).status, 200);
    },
  );

  await t.test("limit 1 walks every entry exactly once", async () => {
    const pages = await walk(alice, part.id, 1);
    const seen = pages.flatMap((p) => p.items);
    assert.deepEqual(seen, ALICE);
    for (const p of pages) assert.ok(p.items.length <= 1);
  });

  await t.test(
    "a bounded page may be empty while a continuation remains",
    async () => {
      const bounded = usedInAdapter({
        usedIn: createUsedIn({
          ...settings,
          administratorEvidence,
          pageCandidates: 1,
        }),
        pagination,
        tenantId,
      });
      const pages = await walk(carol, part.id, 0, bounded);
      assert.deepEqual(
        pages.flatMap((p) => p.items),
        [DRAFT_READER, NOTES_READER, LEAFLET_READER],
      );
      assert.ok(
        pages.some((p) => p.items.length === 0 && p.nextCursor !== null),
        JSON.stringify(pages),
      );
    },
  );

  await t.test(
    "a read-budget stop mid-page continues after the last examined source",
    async () => {
      const base = createServiceContext({ ...settings, administratorEvidence });
      let folderLoads = 0,
        failAt = 0;
      const budgeted = usedInAdapter({
        usedIn: createUsedIn({
          context: {
            ...base,
            // Each source's first load is its folder pre-check.
            load(tx, actor, state, action, ...rest) {
              if (
                action === "folder.read" &&
                failAt &&
                ++folderLoads === failAt
              )
                throw new StoreError("read-budget-exceeded");
              return base.load(tx, actor, state, action, ...rest);
            },
          },
        }),
        pagination,
        tenantId,
      });
      failAt = 3;
      const first = await get(alice, at(part.id), budgeted);
      assert.equal(first.status, 200);
      assert.deepEqual(first.body.items, [MAP, BOTH]);
      assert.ok(first.body.nextCursor);
      failAt = 0;
      const cursor = encodeURIComponent(first.body.nextCursor);
      const rest = await get(alice, at(part.id, `cursor=${cursor}`), budgeted);
      assert.deepEqual(rest.body, { items: ALICE.slice(2), nextCursor: null });
      // A stop before any source was examined cannot progress: 429.
      folderLoads = 0;
      failAt = 1;
      const stuck = await get(alice, at(part.id), budgeted);
      assert.deepEqual(
        { status: stuck.status, code: stuck.code },
        { status: 429, code: "capacity-exceeded" },
      );
    },
  );

  await t.test(
    "a cursor is the caller's, for one target, under one policy",
    async () => {
      const first = await get(alice, at(part.id, "limit=1"));
      assert.equal(first.status, 200);
      const cursor = encodeURIComponent(first.body.nextCursor);
      assert.equal(
        (await get(alice, at(part.id, `cursor=${cursor}&limit=1`))).status,
        200,
      );
      const invalid = {
        status: 400,
        code: "invalid-cursor",
      };
      const bad = async (actor, target) => {
        const r = await get(actor, target);
        assert.deepEqual({ status: r.status, code: r.code }, invalid, target);
      };
      await bad(bob, at(part.id, `cursor=${cursor}&limit=1`));
      await bad(alice, at(map.id, `cursor=${cursor}&limit=1`));
      await bad(alice, at(part.id, `cursor=${cursor}&limit=2`));
      await bad(alice, at(part.id, "cursor=not-a-cursor"));
      // A policy change (Eve gains Bureau) makes the old cursor stale.
      await store.transaction((tx) => grant(tx, bureau.id, eve, "reader"), {
        policyMutation: true,
      });
      await bad(alice, at(part.id, `cursor=${cursor}&limit=1`));
    },
  );

  await t.test(
    "a legacy title over 512 characters is listed shortened and pages in order (DG-525)",
    async () => {
      // The two share their first 512 characters, so they tie on the order key
      // and the id decides; a page of 1 crosses between them.
      const pocketTitle = `Pocket ${"p".repeat(600)}`,
        copyTitle = `Pocket ${"p".repeat(600)}x`;
      // Written directly, as Atlas wrote titles before it capped them: the
      // version advances and the audit row is in the same transaction.
      const legacyTitle = (id, title, actorId) =>
        store.transaction(async (tx) => {
          const { rows } = await tx.query(
            "UPDATE documents SET title=$2,version=version+1 WHERE id=$1 RETURNING version",
            [id, title],
          );
          await tx.audit.append({
            actorId,
            action: "legacy-title.fixture",
            requestId: randomUUID(),
            resourceId: id,
            resourceVersion: String(rows[0].version),
          });
        });
      await legacyTitle(pocket.id, pocketTitle, alice.id);
      await legacyTitle(copy.id, copyTitle, alice.id);
      const shown = `Pocket ${"p".repeat(504)}…`;
      assert.equal([...shown].length, 512);
      const tied = [
        entry(pocket, "doc", shown, true, false),
        entry(copy, "doc", shown, true, false),
      ].sort((a, b) => (a.documentId < b.documentId ? -1 : 1));
      const expected = [
        MAP,
        BOTH,
        DRAFT_OWNER,
        NOTES_OWNER,
        ...tied,
        LEAFLET_OWNER,
      ];
      assert.deepEqual((await get(alice, at(part.id))).body, {
        items: expected,
        nextCursor: null,
      });
      const pages = await walk(alice, part.id, 1);
      assert.deepEqual(
        pages.flatMap((p) => p.items),
        expected,
        "no duplicate and no gap across the tie",
      );
    },
  );

  await t.test("only cursor and limit are accepted", async () => {
    for (const query of [
      "view=live",
      "limit=0",
      "limit=101",
      "limit=x",
      "limit=1&limit=2",
    ]) {
      const r = await get(alice, at(part.id, query));
      assert.deepEqual(
        { status: r.status, code: r.code },
        { status: 400, code: "invalid-request" },
        query,
      );
    }
  });
});
