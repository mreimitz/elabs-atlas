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
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { expandIncludes } from "../../server/managed/document-includes.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  referenceRoutes,
  referencesAdapter,
} from "../../server/managed/routes/references.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-142 step 3 on PostgreSQL: the resolved target of an `::include` of a
 * document the reader may read (published, draft or withdrawn) carries the
 * included document's `owner` and, with a publication, its
 * `publicationNumber`, in the publication approved and live views and the
 * revision live and pinned views. No other directive's target carries
 * either, and a restricted part (unknown, unreadable, or a trashed part whose
 * pin the reader could not read) stays exactly
 * `{ directive, name, reference, status }`. An ownership change shows on the
 * next read.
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
const TARGET_KEYS = [
  "documentId",
  "kind",
  "title",
  "revisionId",
  "publicationId",
];
const restricted = (directive, name, reference) => ({
  directive,
  name,
  reference,
  status: "restricted",
});
const ownerOf = (actor) => ({ id: actor.id, displayName: actor.displayName });
/** Every target in the tree that carries `owner` or `publicationNumber`. */
function provenanced(embeds, found = []) {
  for (const e of embeds) {
    if (e.target && ("owner" in e.target || "publicationNumber" in e.target))
      found.push(e);
    provenanced(e.embeds ?? [], found);
  }
  return found;
}

test("a readable document include carries its owner and publication number, nothing else does (DG-142)", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_includes_${randomUUID().replaceAll("-", "")}`;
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
    erin = await employee("Erin");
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
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const deletion = createDeletionServices(settings);
  const resolution = createDocumentResolution({
    ...settings,
    administratorEvidence,
  });

  const alicePersonal = Object.fromEntries(
    Object.entries(
      (await personalFolders(folders, { actor: alice, requestId: "p" }))
        .children,
    ).map(([slot, f]) => [slot, f.id]),
  )["personal-diagrams"];
  /** A top-level restricted folder Alice owns, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [
            alice.id,
            ...people
              .filter(([, role]) => role === "folder-owner")
              .map(([actor]) => actor.id),
          ],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [[alice, "folder-owner"], ...people])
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
  // Team: Dave co-owns and approves, Bob co-authors, Carol reads
  // publications. Secret: Alice and Dave own it, Erin reads it; Bob and
  // Carol have nothing there.
  const team = await folder("Team", [
      [dave, "folder-owner"],
      [bob, "contributor"],
      [carol, "reader"],
    ]),
    secret = await folder("Secret", [
      [dave, "folder-owner"],
      [erin, "reader"],
    ]);

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version,owner_id FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const publicationRow = async (id) => {
    const p = (
      await db.query(
        "SELECT id,revision_id,number FROM publications WHERE id=$1",
        [id],
      )
    ).rows[0];
    return { ...p, number: Number(p.number) };
  };
  const create = async (actor, folderId, title, kind, text) =>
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
        },
        requestId: randomUUID(),
      })
    ).value;
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const save = async (actor, id, text, extra = {}) => {
    await content.save({
      actor,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...extra,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  /** Publishes `documentId`'s head in place (Dave approves); the publication row. */
  async function publish(documentId, expectedPublicationId = null) {
    const head = (await row(documentId)).head_revision_id;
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
    return publicationRow((await row(documentId)).publication_id);
  }
  const trash = async (id) =>
    deletion.deleteDocument({
      actor: alice,
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  /** Alice, a folder owner, hands `documentId` to `owner`. */
  const setOwner = async (documentId, owner) =>
    folders.setDocumentOwner({
      actor: alice,
      documentId,
      input: {
        owner: { type: "user", tenantId, objectId: owner.objectId },
      },
      ifMatch: await etagOf(documentId),
      requestId: randomUUID(),
    });
  const diagramText = (title) =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
  const include = (id) => `::include{ref=ws/${id}}`;
  const docText = (...lines) => `# Doc\n\n${lines.join("\n\n")}\n`;
  const revisionView = (actor, documentId, revisionId, view) =>
    resolution.revisionReferences({ actor, documentId, revisionId, view });
  const publicationView = (actor, publicationId, view) =>
    resolution.publicationReferences({ actor, publicationId, view });
  const routes = compileRoutes([referenceRoutes]);
  const adapter = referencesAdapter({ resolution });
  /** One GET through the mounted route: `{ status, body }` or the public error. */
  async function get(actor, target) {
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
          references: adapter,
        },
      });
      return { status: res.status, body: JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }

  // Parts. Team: a published chapter (republished after the handbook is
  // approved), a published chapter that will be trashed, an unpublished
  // chapter, a published diagram. Secret: a published chapter Erin owns
  // that will be trashed.
  const chapter = await create(
    alice,
    team.id,
    "Chapter",
    "doc",
    docText("Chapter text."),
  );
  const chapterFirst = await publish(chapter.id);
  const secretChapter = await create(
    alice,
    secret.id,
    "Secret Chapter",
    "doc",
    docText("Hidden text."),
  );
  const secretFirst = await publish(secretChapter.id);
  await setOwner(secretChapter.id, erin);
  assert.equal((await row(secretChapter.id)).owner_id, erin.id);
  const doomed = await create(
    alice,
    team.id,
    "Doomed Chapter",
    "doc",
    docText("Old text."),
  );
  const doomedFirst = await publish(doomed.id);
  const draftChapter = await create(
    alice,
    team.id,
    "Draft Chapter",
    "doc",
    docText("Work in progress."),
  );
  const topology = await create(
    alice,
    team.id,
    "Topology",
    "diagram",
    diagramText("Topology"),
  );
  const topologyPublication = await publish(topology.id);
  const topologyRef = `ws/${topology.id}`;

  // The handbook: an include of each document, and every other directive
  // naming the diagram. Directive 6 (a catalog/ reference) is not listed.
  const handbook = await create(
    alice,
    team.id,
    "Handbook",
    "doc",
    docText(
      include(chapter.id),
      include(secretChapter.id),
      `::diagram{ref=${topologyRef}}`,
      `::story{ref=${topologyRef}}`,
      `::element{ref=${topologyRef} node=a}`,
      `::include{ref=${topologyRef} part=documentation}`,
      "::catalog{ref=catalog/aws/s3}",
      include(doomed.id),
    ),
  );
  const handbookPublication = await publish(handbook.id);
  // The chapter moves on: saved against its publication and approved again.
  await save(alice, chapter.id, docText("Chapter text, revised."), {
    reviewBasePublicationId: chapterFirst.id,
  });
  const chapterSecond = await publish(chapter.id, chapterFirst.id);
  assert.deepEqual(
    [chapterFirst.number, chapterSecond.number, secretFirst.number],
    [1, 2, 1],
  );

  const topologyTarget = {
    documentId: topology.id,
    kind: "diagram",
    title: "Topology",
    revisionId: topologyPublication.revision_id,
    publicationId: topologyPublication.id,
  };
  const chapterTarget = (publication, extra = {}) => ({
    documentId: chapter.id,
    kind: "doc",
    title: "Chapter",
    revisionId: publication.revision_id,
    publicationId: publication.id,
    ...extra,
    owner: ownerOf(alice),
    publicationNumber: publication.number,
  });
  /** Nothing of the Secret chapter beyond its reference as written. */
  const assertNothingSecret = (body) => {
    const json = JSON.stringify(body);
    for (const value of [
      "Secret Chapter",
      "Hidden text",
      "Erin",
      erin.id,
      secretFirst.id,
      secretFirst.revision_id,
      secret.id,
    ])
      assert.ok(!json.includes(value), value);
  };
  /** The diagram's four directives: the target exactly as before DG-142. */
  const assertOtherDirectivesBare = (embeds, extra = {}) => {
    const others = embeds.filter((e) => e.reference === topologyRef);
    assert.deepEqual(
      others.map((e) => e.name),
      ["diagram", "story", "element", "include"],
    );
    for (const e of others) {
      assert.equal(e.status, "published");
      assert.deepEqual(e.target, { ...topologyTarget, ...extra });
      assert.deepEqual(Object.keys(e.target), [
        ...TARGET_KEYS,
        ...Object.keys(extra),
      ]);
    }
    assert.ok(!embeds.some((e) => e.name === "catalog"));
  };

  await t.test(
    "publication approved: the sealed chapter with its owner and number; other directives and a restricted part carry neither",
    async () => {
      const approved = await publicationView(
        carol,
        handbookPublication.id,
        "approved",
      );
      assert.deepEqual(
        approved.embeds.map((e) => [e.name, e.status]),
        [
          ["include", "published"],
          ["include", "restricted"],
          ["diagram", "published"],
          ["story", "published"],
          ["element", "published"],
          ["include", "published"],
          ["include", "published"],
        ],
      );
      assert.deepEqual(approved.embeds[0], {
        directive: 0,
        name: "include",
        reference: `ws/${chapter.id}`,
        status: "published",
        target: chapterTarget(chapterFirst),
        embeds: [],
        images: [],
      });
      assert.deepEqual(
        approved.embeds[1],
        restricted(1, "include", `ws/${secretChapter.id}`),
      );
      assertOtherDirectivesBare(approved.embeds);
      assert.deepEqual(approved.embeds[6].target, {
        documentId: doomed.id,
        kind: "doc",
        title: "Doomed Chapter",
        revisionId: doomedFirst.revision_id,
        publicationId: doomedFirst.id,
        owner: ownerOf(alice),
        publicationNumber: 1,
      });
      // Only the two readable document includes carry provenance.
      assert.deepEqual(
        provenanced(approved.embeds).map((e) => e.directive),
        [0, 7],
      );
      assertNothingSecret(approved);
      // The mounted route answers the same body, validated by the contract.
      const routed = await get(
        carol,
        `/api/v1/publications/${handbookPublication.id}/references?view=approved`,
      );
      assert.equal(routed.status, 200);
      assert.deepEqual(routed.body, approved);
    },
  );

  await t.test(
    "publication live: the chapter's current publication and its number, flagged; the diagram's target unchanged",
    async () => {
      const live = await publicationView(carol, handbookPublication.id, "live");
      assert.equal(live.changedSinceApproval, 1);
      assert.deepEqual(
        live.embeds[0].target,
        chapterTarget(chapterSecond, { changedSinceApproval: true }),
      );
      assert.deepEqual(Object.keys(live.embeds[0].target), [
        ...TARGET_KEYS,
        "changedSinceApproval",
        "owner",
        "publicationNumber",
      ]);
      assert.deepEqual(
        live.embeds[1],
        restricted(1, "include", `ws/${secretChapter.id}`),
      );
      assertOtherDirectivesBare(live.embeds, { changedSinceApproval: false });
      assertNothingSecret(live);
    },
  );

  await t.test(
    "revision views: live shows the current number, pinned the pinned one; an author's draft has an owner and no number",
    async () => {
      const head = handbook.headRevisionId;
      const live = await revisionView(bob, handbook.id, head, "live");
      assert.deepEqual(live.embeds[0].target, chapterTarget(chapterSecond));
      assert.deepEqual(
        live.embeds[1],
        restricted(1, "include", `ws/${secretChapter.id}`),
      );
      assertOtherDirectivesBare(live.embeds);
      assertNothingSecret(live);
      const pinned = await revisionView(bob, handbook.id, head, "pinned");
      assert.deepEqual(pinned.embeds[0].target, chapterTarget(chapterFirst));
      assertOtherDirectivesBare(pinned.embeds);

      const notes = await create(
        alice,
        team.id,
        "Notes",
        "doc",
        docText(include(draftChapter.id), include(chapter.id)),
      );
      const forBob = await revisionView(bob, notes.id, notes.headRevisionId);
      assert.deepEqual(forBob.embeds[0], {
        directive: 0,
        name: "include",
        reference: `ws/${draftChapter.id}`,
        status: "draft",
        target: {
          documentId: draftChapter.id,
          kind: "doc",
          title: "Draft Chapter",
          revisionId: draftChapter.headRevisionId,
          publicationId: null,
          owner: ownerOf(alice),
        },
        embeds: [],
        images: [],
      });
      assert.deepEqual(forBob.embeds[1].target, chapterTarget(chapterSecond));
      const routed = await get(
        bob,
        `/api/v1/documents/${notes.id}/revisions/${notes.headRevisionId}/references`,
      );
      assert.equal(routed.status, 200);
      assert.deepEqual(routed.body, forBob);
    },
  );

  await t.test(
    "a nested include: the readable chapter carries its owner and number, the secret one is exactly the restricted entry",
    async () => {
      // A readable team document that includes one chapter Bob may read and
      // one he may not, itself included by another.
      const middle = await create(
        alice,
        team.id,
        "Middle",
        "doc",
        docText(include(chapter.id), include(secretChapter.id)),
      );
      const outer = await create(
        alice,
        team.id,
        "Outer",
        "doc",
        docText(include(middle.id)),
      );
      const forBob = await revisionView(bob, outer.id, outer.headRevisionId);
      assert.deepEqual(forBob.embeds, [
        {
          directive: 0,
          name: "include",
          reference: `ws/${middle.id}`,
          status: "draft",
          target: {
            documentId: middle.id,
            kind: "doc",
            title: "Middle",
            revisionId: middle.headRevisionId,
            publicationId: null,
            owner: ownerOf(alice),
          },
          embeds: [
            {
              directive: 0,
              name: "include",
              reference: `ws/${chapter.id}`,
              status: "published",
              target: chapterTarget(chapterSecond),
              embeds: [],
              images: [],
            },
            restricted(1, "include", `ws/${secretChapter.id}`),
          ],
          images: [],
        },
      ]);
      assert.deepEqual(Object.keys(forBob.embeds[0].embeds[1]), [
        "directive",
        "name",
        "reference",
        "status",
      ]);
      assertNothingSecret(forBob);
      const routed = await get(
        bob,
        `/api/v1/documents/${outer.id}/revisions/${outer.headRevisionId}/references`,
      );
      assert.equal(routed.status, 200);
      assert.deepEqual(routed.body, forBob);
    },
  );

  await t.test(
    "an unknown part and a wrong-kind directive are exactly the restricted entry",
    async () => {
      // A private copy keeps an invalid draft, so it may name an unknown id.
      const copy = (
        await content.copy({
          actor: alice,
          input: {
            sourcePublicationId: chapterFirst.id,
            destinationFolderId: alicePersonal,
          },
          destinationFolderId: alicePersonal,
          requestId: randomUUID(),
        })
      ).value.documentId;
      const unknown = randomUUID();
      const revision = await save(
        alice,
        copy,
        docText(include(unknown), `::diagram{ref=ws/${chapter.id}}`),
      );
      const view = await revisionView(alice, copy, revision);
      assert.deepEqual(view.embeds, [
        restricted(0, "include", `ws/${unknown}`),
        restricted(1, "diagram", `ws/${chapter.id}`),
      ]);
    },
  );

  await t.test(
    "withdrawn: shown as withdrawn it carries the owner and number; shown as restricted it carries nothing",
    async () => {
      await trash(doomed.id);
      await trash(secretChapter.id);
      const forCarol = await publicationView(
        carol,
        handbookPublication.id,
        "approved",
      );
      assert.equal(forCarol.embeds[6].status, "withdrawn");
      assert.deepEqual(forCarol.embeds[6].target, {
        documentId: doomed.id,
        kind: "doc",
        title: "Doomed Chapter",
        revisionId: doomedFirst.revision_id,
        publicationId: doomedFirst.id,
        owner: ownerOf(alice),
        publicationNumber: 1,
      });
      // Carol could not read the Secret chapter's pin: bare.
      assert.deepEqual(
        forCarol.embeds[1],
        restricted(1, "include", `ws/${secretChapter.id}`),
      );
      assertNothingSecret(forCarol);
      const live = await revisionView(
        bob,
        handbook.id,
        handbook.headRevisionId,
      );
      assert.equal(live.embeds[6].status, "withdrawn");
      assert.deepEqual(live.embeds[6].target.owner, ownerOf(alice));
      assert.deepEqual(
        live.embeds[1],
        restricted(1, "include", `ws/${secretChapter.id}`),
      );
      // Alice could read the pin: withdrawn, with Erin as the owner.
      const forAlice = await publicationView(
        alice,
        handbookPublication.id,
        "approved",
      );
      assert.equal(forAlice.embeds[1].status, "withdrawn");
      assert.deepEqual(forAlice.embeds[1].target, {
        documentId: secretChapter.id,
        kind: "doc",
        title: "Secret Chapter",
        revisionId: secretFirst.revision_id,
        publicationId: secretFirst.id,
        owner: ownerOf(erin),
        publicationNumber: 1,
      });
    },
  );

  await t.test(
    "after an ownership change the next read shows the new owner",
    async () => {
      await setOwner(chapter.id, bob);
      const live = await publicationView(carol, handbookPublication.id, "live");
      assert.deepEqual(live.embeds[0].target.owner, ownerOf(bob));
      assert.equal(live.embeds[0].target.publicationNumber, 2);
      const approved = await publicationView(
        carol,
        handbookPublication.id,
        "approved",
      );
      assert.deepEqual(approved.embeds[0].target.owner, ownerOf(bob));
      assert.equal(approved.embeds[0].target.publicationNumber, 1);
      const pinned = await revisionView(
        bob,
        handbook.id,
        handbook.headRevisionId,
        "pinned",
      );
      assert.deepEqual(pinned.embeds[0].target.owner, ownerOf(bob));
    },
  );

  await t.test(
    "DG-146: a part include expands to that part, a whole bundle to every part in reading order, a missing part to its note",
    async () => {
      const partInclude = (id, path) => `::include{ref=ws/${id} part=${path}}`;
      const part = (path, heading, line) => [
        `::part{path="${path}"}`,
        "---",
        "type: Research Note",
        `title: ${heading}`,
        "description: One note.",
        "tags: [a]",
        "status: draft",
        "---",
        `# ${heading}`,
        "",
        line,
        "",
      ];
      // Written out of reading order: notes/a/c comes after notes/b.
      const bundleText = [
        "---",
        "kind: research",
        "type: Research Topic",
        "title: Bundle",
        "description: One line",
        "tags: [okf]",
        "status: active",
        "---",
        "# Topic",
        "",
        "Topic text.",
        "",
        ...part("notes/a", "A", "A text."),
        ...part("notes/b", "B", "B text."),
        ...part("notes/a/c", "C", "C text."),
      ].join("\n");
      const bundle = await create(alice, team.id, "Bundle", "doc", bundleText);
      const hostText = docText(
        partInclude(bundle.id, "notes/b"),
        include(bundle.id),
        partInclude(bundle.id, "notes/gone"),
      );
      const host = await create(alice, team.id, "Bundle host", "doc", hostText);
      const view = await revisionView(alice, host.id, host.headRevisionId);
      const reads = [];
      const expanded = await expandIncludes({
        text: hostText,
        embeds: view.embeds,
        documentId: host.id,
        readPart: async ({ revisionId }) => {
          reads.push(revisionId);
          const found = (
            await db.query("SELECT source_bytes FROM revisions WHERE id=$1", [
              revisionId,
            ])
          ).rows[0];
          return found ? found.source_bytes.toString("utf8") : null;
        },
      });
      const { markdown, placeholders, sources } = expanded;
      // Never a marker or a part's front matter.
      assert.ok(!markdown.includes("::part"), markdown);
      assert.ok(!markdown.includes("Research Note"), markdown);
      assert.ok(!markdown.includes("::include"), markdown);
      // The part include is notes/b's body only; the whole include is the
      // topic, then A, C, B in reading order.
      assert.deepEqual(
        sources.map((s) => [s.documentId, s.part ?? null]),
        [
          [bundle.id, "notes/b"],
          [bundle.id, null],
        ],
      );
      const [partSource, wholeSource] = sources;
      const partText = markdown.slice(partSource.start, partSource.end);
      assert.ok(partText.includes("B text."), partText);
      for (const other of ["Topic text.", "A text.", "C text."])
        assert.ok(!partText.includes(other), other);
      const wholeText = markdown.slice(wholeSource.start, wholeSource.end);
      const at = ["Topic text.", "A text.", "C text.", "B text."].map((line) =>
        wholeText.indexOf(line),
      );
      assert.ok(
        at.every((offset, i) => offset >= 0 && (i === 0 || offset > at[i - 1])),
        JSON.stringify(at),
      );
      // The missing part is a note, not text.
      assert.deepEqual(
        placeholders.map((p) => [p.status, p.path]),
        [["missing-part", [2]]],
      );
      // Each include read the bundle's head revision.
      assert.ok(reads.length > 0);
      assert.ok(
        reads.every((id) => id === bundle.headRevisionId),
        reads,
      );
    },
  );
});
