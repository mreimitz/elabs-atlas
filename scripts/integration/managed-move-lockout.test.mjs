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
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  LOCKOUT_WARNING,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-132 (owner decisions 2026-10-27) on PostgreSQL: a move, or a narrower
 * folder access list, that would leave people unable to open diagrams using
 * a moved diagram or component is told as one boolean
 * (`locksOutDiagramUsers`), refused without `acknowledgeLockout`, and made
 * with it. The answer and the refusal never say which diagrams, whose, or
 * how many, also to a mover who cannot read those diagrams. DG-269: a
 * Markdown document that embeds a moved part, or shows a moved Image asset,
 * counts like a diagram that pins it.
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
const MOVE_PREVIEW_KEYS = [
  "blockedRestrictedHistory",
  "broadensAccess",
  "destinationEtag",
  "destinationFolderId",
  "expiresAt",
  "id",
  "locksOutDiagramUsers",
  "sourceEtag",
  "sourceId",
];

test("moves and narrower access that lock people out of diagrams need an acknowledgement on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_lockout_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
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
  // Alice authors the diagrams and components; Bob reads them; Mallory
  // moves parts of her own that Alice's diagrams use, and cannot read those
  // diagrams.
  const alice = await employee("Alice Diagrammer"),
    bob = await employee("Bob Reader"),
    mallory = await employee("Mallory Mover");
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
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const deletion = createDeletionServices({
    ...settings,
    administratorEvidence,
  });

  const grant = (tx, folderId, actor, role) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType: "user",
      objectId: actor.objectId,
      role,
    });
  /** A folder `owners` own, with further `[actor, role]` grants. */
  const folder = (folderName, owners, people, parentId = null) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          parentId,
          ownerIds: owners.map((o) => o.id),
          accessMode: parentId ? "inherited" : "restricted",
          audit: { actorId: owners[0].id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          ...owners.map((o) => [o, "folder-owner"]),
          ...people,
        ])
          await grant(tx, f.id, actor, role);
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
  const folderEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });
  const create = async (actor, folderId, title, kind, text, extra = {}) =>
    (
      await content.create({
        actor,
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
  async function publish(author, approver, documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: author,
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
      actor: approver,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: approver, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }
  /** A published component `owner` makes in `folderId` (two owners approve). */
  async function component(owner, coOwner, folderId, title) {
    const part = await create(
      owner,
      folderId,
      title,
      "component",
      `diagram: "1"\ntitle: ${title}\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`,
    );
    return { ...part, publicationId: await publish(owner, coOwner, part.id) };
  }
  /** A diagram Alice makes in `folderId` whose head pins `part`'s publication. */
  const diagram = (folderId, title, part) =>
    create(
      alice,
      folderId,
      title,
      "diagram",
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n    ref: ws/components/part\n`,
      {
        dependencySelections: [
          {
            kind: "diagram",
            reference: "ws/components/part",
            source: { type: "publication", publicationId: part.publicationId },
          },
        ],
      },
    );
  const previewMove = (actor, kind, resourceId, destinationFolderId) =>
    moves.preview({
      actor,
      kind,
      resourceId,
      destinationFolderId,
      requestId: randomUUID(),
    });
  const commitMove = (actor, kind, resourceId, preview, extra = {}) =>
    moves.commit({
      actor,
      kind,
      resourceId,
      input: {
        previewId: preview.id,
        destinationFolderId: preview.destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: false,
        ...extra,
      },
      ifMatch: preview.sourceEtag,
      requestId: randomUUID(),
    });
  const userGrant = (actor, role) => ({
    principal: { type: "user", objectId: actor.objectId, tenantId },
    role,
  });
  const owner = (actor) => ({
    type: "user",
    objectId: actor.objectId,
    tenantId,
  });
  /** A refusal carries its code only: no ids, titles, people or counts. */
  async function assertRefused(promise, secrets) {
    const error = await promise.then(
      () => assert.fail("expected the lockout refusal"),
      (e) => e,
    );
    assert.ok(error instanceof StoreError, String(error?.stack ?? error));
    assert.equal(error.code, "lockout-unacknowledged");
    assert.deepEqual(Object.keys(error).sort(), ["code", "name"]);
    assert.equal(error.cause, undefined);
    const transport = writeError(error);
    assert.equal(transport.status, 409);
    assert.equal(transport.code, "conflict");
    assert.equal(transport.message, LOCKOUT_WARNING);
    // The whole public envelope: the fixed sentence, nothing else.
    const envelope = publicError(transport);
    assert.deepEqual(envelope, {
      status: 409,
      code: "conflict",
      message: LOCKOUT_WARNING,
    });
    const body = JSON.stringify(envelope);
    for (const secret of secrets)
      assert.ok(!body.includes(secret), `the refusal names ${secret}`);
  }

  // Parts and Atelier: Alice and Mallory own (a second owner approves
  // publications), Bob reads; Atelier's diagram "Secret Map" pins Part.
  // Vault: Alice alone. Open: like Parts, without a component.
  const parts = await folder("Parts", [alice, mallory], [[bob, "reader"]]),
    atelier = await folder("Atelier", [alice, mallory], [[bob, "reader"]]),
    vault = await folder("Vault", [alice], []),
    open = await folder("Open", [alice, mallory], [[bob, "reader"]]);
  const part = await component(alice, mallory, parts.id, "Part");
  const map = await diagram(atelier.id, "Secret Map", part);

  await t.test(
    "a move that leaves a reader unable to read the part: true, refused without the acknowledgement, made with it",
    async () => {
      const away = await previewMove(alice, "document", part.id, vault.id);
      validateManagedModel("MovePreview", away);
      assert.deepEqual(Object.keys(away).sort(), MOVE_PREVIEW_KEYS);
      assert.equal(away.locksOutDiagramUsers, true);
      const stays = await previewMove(alice, "document", part.id, open.id);
      assert.equal(stays.locksOutDiagramUsers, false);
      await assertRefused(commitMove(alice, "document", part.id, away), [
        map.id,
        "Secret Map",
        "Alice",
        "Bob",
      ]);
      await assertRefused(
        commitMove(alice, "document", part.id, away, {
          acknowledgeLockout: false,
        }),
        [map.id],
      );
      const moved = await commitMove(alice, "document", part.id, away, {
        acknowledgeLockout: true,
      });
      assert.equal(moved.value.folderId, vault.id);
      // Back where Bob reads it: nobody loses anything, no acknowledgement.
      const back = await previewMove(alice, "document", part.id, parts.id);
      assert.equal(back.locksOutDiagramUsers, false);
      // (Bob and Mallory see it again: that widening is acknowledged.)
      await commitMove(alice, "document", part.id, back, {
        acknowledgeExposure: true,
      });
      // A move with no lockout needs no acknowledgement.
      const across = await previewMove(alice, "document", part.id, open.id);
      await commitMove(alice, "document", part.id, across);
      const home = await previewMove(alice, "document", part.id, parts.id);
      await commitMove(alice, "document", part.id, home);
    },
  );

  await t.test(
    "the commit decides again: a lockout that appears after a preview is refused",
    async () => {
      const late = await component(alice, mallory, parts.id, "Late part");
      const preview = await previewMove(alice, "document", late.id, vault.id);
      assert.equal(preview.locksOutDiagramUsers, false);
      await diagram(atelier.id, "Late Map", late);
      await assertRefused(commitMove(alice, "document", late.id, preview), [
        "Late Map",
      ]);
    },
  );

  await t.test(
    "a folder move whose parts lose a reader is a lockout too",
    async () => {
      const shelf = await folder("Shelf", [alice, mallory], [], parts.id);
      const shelved = await component(alice, mallory, shelf.id, "Shelved");
      await diagram(atelier.id, "Shelf Map", shelved);
      const preview = await previewMove(alice, "folder", shelf.id, vault.id);
      assert.equal(preview.locksOutDiagramUsers, true);
      await assertRefused(commitMove(alice, "folder", shelf.id, preview), [
        "Shelf Map",
        shelf.id,
      ]);
      const into = await previewMove(alice, "folder", shelf.id, open.id);
      assert.equal(into.locksOutDiagramUsers, false);
    },
  );

  await t.test(
    "a diagram that uses the part through another component counts",
    async () => {
      const deep = await component(alice, mallory, parts.id, "Deep part");
      const middle = await create(
        alice,
        parts.id,
        "Middle",
        "component",
        `diagram: "1"\ntitle: Middle\ncomponent:\n  description: ""\nnodes:\n  - id: m\n    ref: ws/components/deep\n`,
        {
          dependencySelections: [
            {
              kind: "diagram",
              reference: "ws/components/deep",
              source: {
                type: "publication",
                publicationId: deep.publicationId,
              },
            },
          ],
        },
      );
      const middlePublication = await publish(alice, mallory, middle.id);
      await diagram(atelier.id, "Chain Map", {
        publicationId: middlePublication,
      });
      // Middle stays in Parts (Bob reads it); only the deep part moves.
      const preview = await previewMove(alice, "document", deep.id, vault.id);
      assert.equal(preview.locksOutDiagramUsers, true);
    },
  );

  await t.test(
    "a reader who may read the part only through a dropped group is warned about (warn when unsure)",
    async () => {
      // Owner decision 2026-10-27: Bob reads Team parts only through the
      // team group; Desk, where his diagram lives, names Bob directly. A move
      // that drops the group warns, although the server cannot tell whether
      // Bob is in it.
      const team = randomUUID();
      const withTeam = async (folderName) => {
        const f = await folder(folderName, [alice, mallory], []);
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "group",
              objectId: team,
              role: "reader",
            }),
          { policyMutation: true },
        );
        return f;
      };
      const teamParts = await withTeam("Team parts"),
        teamRoom = await withTeam("Team room"),
        desk = await folder("Desk", [alice, mallory], [[bob, "reader"]]),
        // Alice and Mallory own every folder here: only Bob can lose the part.
        locker = await folder("Locker", [alice, mallory], []);
      const teamPart = await component(
        alice,
        mallory,
        teamParts.id,
        "Team part",
      );
      await diagram(desk.id, "Desk Map", teamPart);
      const away = await previewMove(alice, "document", teamPart.id, locker.id);
      assert.equal(away.locksOutDiagramUsers, true);
      await assertRefused(commitMove(alice, "document", teamPart.id, away), [
        "Desk Map",
        "Bob",
        team,
      ]);
      // The group still reads the destination: nothing rests on a dropped group.
      const kept = await previewMove(
        alice,
        "document",
        teamPart.id,
        teamRoom.id,
      );
      assert.equal(kept.locksOutDiagramUsers, false);
    },
  );

  await t.test(
    "narrower folder access: true, refused without the acknowledgement, saved with it",
    async () => {
      const bin = await folder("Bin", [alice, mallory], [[bob, "reader"]]);
      const binned = await component(alice, mallory, bin.id, "Binned");
      const binMap = await diagram(atelier.id, "Bin Map", binned);
      const without = {
        accessMode: "restricted",
        grants: [
          userGrant(alice, "folder-owner"),
          userGrant(mallory, "folder-owner"),
        ],
        owners: [owner(alice), owner(mallory)],
      };
      const withBob = {
        ...without,
        grants: [...without.grants, userGrant(bob, "reader")],
      };
      const narrowing = await folders.previewGrants({
        actor: alice,
        folderId: bin.id,
        input: without,
      });
      assert.deepEqual(narrowing, { value: { locksOutDiagramUsers: true } });
      const keeping = await folders.previewGrants({
        actor: alice,
        folderId: bin.id,
        input: withBob,
      });
      assert.deepEqual(keeping, { value: { locksOutDiagramUsers: false } });
      await assertRefused(
        folders.setGrants({
          actor: alice,
          folderId: bin.id,
          input: without,
          ifMatch: await folderEtag(bin.id),
          requestId: randomUUID(),
        }),
        [binMap.id, "Bin Map", "Bob"],
      );
      // Refused means unchanged: Bob still reads the folder.
      const kept = await db.query(
        "SELECT 1 FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [bin.id, bob.objectId],
      );
      assert.equal(kept.rowCount, 1);
      await folders.setGrants({
        actor: alice,
        folderId: bin.id,
        input: { ...without, acknowledgeLockout: true },
        ifMatch: await folderEtag(bin.id),
        requestId: randomUUID(),
      });
      // Giving Bob his access back narrows nothing.
      const widening = await folders.previewGrants({
        actor: alice,
        folderId: bin.id,
        input: withBob,
      });
      assert.equal(widening.value.locksOutDiagramUsers, false);
      await folders.setGrants({
        actor: alice,
        folderId: bin.id,
        input: withBob,
        ifMatch: await folderEtag(bin.id),
        requestId: randomUUID(),
      });
      // Someone who does not manage the folder learns nothing: not-found.
      await assert.rejects(
        folders.previewGrants({ actor: bob, folderId: bin.id, input: without }),
        (e) => e instanceof StoreError && e.code === "not-found",
      );
    },
  );

  await t.test(
    "a mover who cannot read the affected diagrams learns yes or no only",
    async () => {
      // Mallory's Workshop (Alice co-owns it to approve publications),
      // Drawer and Shelf open (Alice co-owns it too); Alice's Studio diagrams (Bob reads them) use
      // Mallory's parts. Mallory cannot read Studio.
      const workshop = await folder(
          "Workshop",
          [mallory, alice],
          [[bob, "reader"]],
        ),
        drawer = await folder("Drawer", [mallory], []),
        shelfOpen = await folder(
          "Shelf open",
          [mallory, alice],
          [[bob, "reader"]],
        ),
        studio = await folder("Studio", [alice], [[bob, "reader"]]);
      const one = await component(mallory, alice, workshop.id, "One");
      const many = await component(mallory, alice, workshop.id, "Many");
      const unused = await component(mallory, alice, workshop.id, "Unused");
      const secret = await diagram(studio.id, "Private Plan", one);
      const secrets = [secret.id, "Private Plan", studio.id, "Alice", "Bob"];
      for (const n of [1, 2, 3])
        secrets.push(
          (await diagram(studio.id, `Private Plan ${n}`, many)).id,
          `Private Plan ${n}`,
        );
      const volatile = ({ locksOutDiagramUsers, ...rest }) => {
        void rest;
        return { locksOutDiagramUsers };
      };
      const oneAway = await previewMove(mallory, "document", one.id, drawer.id),
        manyAway = await previewMove(mallory, "document", many.id, drawer.id),
        unusedAway = await previewMove(
          mallory,
          "document",
          unused.id,
          drawer.id,
        ),
        oneStays = await previewMove(mallory, "document", one.id, shelfOpen.id);
      for (const preview of [oneAway, manyAway, unusedAway, oneStays]) {
        validateManagedModel("MovePreview", preview);
        assert.deepEqual(Object.keys(preview).sort(), MOVE_PREVIEW_KEYS);
        for (const value of Object.values(preview))
          assert.ok(
            typeof value === "boolean" || typeof value === "string",
            "no counts or lists",
          );
        const text = JSON.stringify(preview);
        for (const s of secrets)
          assert.ok(!text.includes(s), `the preview names ${s}`);
      }
      // One diagram or three: the same answer; none: the same shape.
      assert.deepEqual(volatile(oneAway), { locksOutDiagramUsers: true });
      assert.deepEqual(volatile(manyAway), volatile(oneAway));
      assert.deepEqual(volatile(unusedAway), { locksOutDiagramUsers: false });
      assert.deepEqual(volatile(oneStays), { locksOutDiagramUsers: false });
      for (const p of [oneAway, manyAway])
        assert.deepEqual(
          [p.broadensAccess, p.blockedRestrictedHistory],
          [unusedAway.broadensAccess, unusedAway.blockedRestrictedHistory],
        );
      await assertRefused(
        commitMove(mallory, "document", one.id, oneAway),
        secrets,
      );
      await assertRefused(
        commitMove(mallory, "document", many.id, manyAway),
        secrets,
      );
      // The same narrowing as a folder access change: one boolean, one refusal.
      const narrowed = {
        accessMode: "restricted",
        grants: [
          userGrant(mallory, "folder-owner"),
          userGrant(alice, "folder-owner"),
        ],
        owners: [owner(mallory), owner(alice)],
      };
      const preview = await folders.previewGrants({
        actor: mallory,
        folderId: workshop.id,
        input: narrowed,
      });
      assert.deepEqual(Object.keys(preview.value), ["locksOutDiagramUsers"]);
      assert.equal(preview.value.locksOutDiagramUsers, true);
      await assertRefused(
        folders.setGrants({
          actor: mallory,
          folderId: workshop.id,
          input: narrowed,
          ifMatch: await folderEtag(workshop.id),
          requestId: randomUUID(),
        }),
        secrets,
      );
    },
  );
  /** A Markdown document Alice makes in `folderId`; its references pin as she saves it. */
  const markdown = (folderId, title, text) =>
    create(alice, folderId, title, "doc", text);
  /** An Image asset `actor` makes in `folderId`, over an image object as the upload path stores it. */
  async function image(actor, folderId, title) {
    const objectId = randomUUID(),
      objectKey = `image/${randomUUID()}`,
      bytes = randomBytes(64),
      hash = `sha256:${sha(bytes)}`;
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
      [objectId, objectKey, hash, bytes.length],
    );
    await db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
      objectKey,
      bytes,
    ]);
    return (
      await content.createImage({
        actor,
        folderId,
        title,
        descriptor: `asset: ${hash}\ntitle: ${title}\nalt: Boxes and arrows\ncaption: ""\n`,
        assetId: objectId,
        requestId: randomUUID(),
      })
    ).value;
  }

  await t.test(
    "a document that embeds the part counts (DG-269): true, refused without the acknowledgement; once trashed, false",
    async () => {
      const embedded = await component(alice, mallory, parts.id, "Embedded");
      const guide = await markdown(
        atelier.id,
        "Secret Guide",
        `# Guide\n\n::diagram{ref=ws/${embedded.id}}\n`,
      );
      const away = await previewMove(alice, "document", embedded.id, vault.id);
      assert.deepEqual(Object.keys(away).sort(), MOVE_PREVIEW_KEYS);
      assert.equal(away.locksOutDiagramUsers, true);
      // Bob still reads Open: nobody loses the part.
      const stays = await previewMove(alice, "document", embedded.id, open.id);
      assert.equal(stays.locksOutDiagramUsers, false);
      await assertRefused(commitMove(alice, "document", embedded.id, away), [
        guide.id,
        "Secret Guide",
        "Alice",
        "Bob",
      ]);
      // A trashed document has no readers to lock out.
      await deletion.deleteDocument({
        actor: alice,
        documentId: guide.id,
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: guide.id,
          version: (await row(guide.id)).version,
        }),
        requestId: randomUUID(),
      });
      const trashed = await previewMove(
        alice,
        "document",
        embedded.id,
        vault.id,
      );
      assert.equal(trashed.locksOutDiagramUsers, false);
    },
  );

  await t.test(
    "a document whose Markdown image moves away counts (DG-269), as a move and as narrower access",
    async () => {
      const easel = await folder("Easel", [alice, mallory], [[bob, "reader"]]);
      const picture = await image(alice, easel.id, "Picture");
      const unused = await image(alice, easel.id, "Unused picture");
      const notes = await markdown(
        atelier.id,
        "Secret Notes",
        `# Notes\n\n![picture](ws/${picture.id})\n`,
      );
      const secrets = [notes.id, "Secret Notes", "Alice", "Bob"];
      const away = await previewMove(alice, "document", picture.id, vault.id);
      assert.deepEqual(Object.keys(away).sort(), MOVE_PREVIEW_KEYS);
      assert.equal(away.locksOutDiagramUsers, true);
      assert.equal(
        (await previewMove(alice, "document", picture.id, open.id))
          .locksOutDiagramUsers,
        false,
      );
      // No document uses it: no lockout.
      assert.equal(
        (await previewMove(alice, "document", unused.id, vault.id))
          .locksOutDiagramUsers,
        false,
      );
      await assertRefused(
        commitMove(alice, "document", picture.id, away),
        secrets,
      );
      const without = {
        accessMode: "restricted",
        grants: [
          userGrant(alice, "folder-owner"),
          userGrant(mallory, "folder-owner"),
        ],
        owners: [owner(alice), owner(mallory)],
      };
      const narrowing = await folders.previewGrants({
        actor: alice,
        folderId: easel.id,
        input: without,
      });
      assert.deepEqual(narrowing, { value: { locksOutDiagramUsers: true } });
      await assertRefused(
        folders.setGrants({
          actor: alice,
          folderId: easel.id,
          input: without,
          ifMatch: await folderEtag(easel.id),
          requestId: randomUUID(),
        }),
        secrets,
      );
    },
  );
});
