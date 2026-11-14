import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createInbox } from "../../server/managed/notification-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import { STORY_WRONG_KIND } from "../../server/managed/story-references.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";

// The `corporate` story template the stories name: the active pack's starter
// template (null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);

/**
 * DG-288 part b on PostgreSQL: a story save records the items its `story:` envelope names (a
 * shared section's source story, an asset scene's diagram or document) as follow-mode pins, so
 * they reach `reference_edges` like a Markdown document's references (story-references.mjs,
 * source-selection.mjs `storyReferences`). From there the existing machinery applies: a
 * republish of the source writes `part-republished` for each linking story's owner, listed only
 * for an owner who may read the source (RS-26 study 3: withheld, not counted, for one who may
 * not); a trashed source writes `part-withdrawn`; approval refuses a story whose shared section
 * is a draft with the draft-part code `dependency-unpublished` (criterion 8); and the DG-132
 * move lockout counts a story that links the moved source. Every revision after a story's first
 * is appended through the content save path, every publication through the review service and
 * the trash through the deletion service; no stored revision is ever edited. The stories are
 * the RS-26 study 1 library fixture and a host written here, both valid against the published
 * `corporate` template.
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
const STORIES = new URL("../../tests/fixtures/stories/", import.meta.url);
const fixture = (file) => readFileSync(new URL(file, STORIES), "utf8");
const rejectsWith = async (promise, codes) => {
  let caught;
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    caught = error;
    return true;
  });
  return caught;
};

test("a story save records its references, which notify, refuse a draft and count for a move on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_references_${randomUUID().replaceAll("-", "")}`;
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
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  for (const actor of [alice, bob, erin])
    await personalFolders(folders, { actor, requestId: "p" });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const deletion = createDeletionServices(settings);
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const inbox = createInbox({ ...settings, administratorEvidence, directory });

  /** A top-level restricted folder Alice and Dave own, with further grants. */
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
  // Dave co-owns every folder and approves. Team: Bob and Erin write their stories there,
  // Carol reads. Library: Alice's sources; Bob co-authors, Carol and Erin read (Erin until her
  // grant is revoked). Wide: the Library's people again. Secret: the owners only. Brand: the
  // template, readable by everyone who saves a story.
  const team = await folder("Team", [
      [bob, "contributor"],
      [erin, "contributor"],
      [carol, "reader"],
    ]),
    library = await folder("Library", [
      [bob, "contributor"],
      [carol, "reader"],
      [erin, "reader"],
    ]),
    wide = await folder("Wide", [
      [bob, "contributor"],
      [carol, "reader"],
      [erin, "reader"],
    ]),
    secret = await folder("Secret", []),
    brand = await folder("Brand", [
      [bob, "reader"],
      [erin, "reader"],
    ]);

  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const etagOf = (d) =>
    aggregateEtag({ tenantId, kind: "document", id: d.id, version: d.version });
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  /**
   * Appends `text` as `documentId`'s next revision through the save path, based on its
   * current publication as the editor sends it, so the revision may be proposed in place.
   */
  const save = async (actor, documentId, text) => {
    const d = await record(documentId);
    await content.save({
      actor,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml: text,
        schemaVersion: "1",
        summary: "Next version",
        reviewBasePublicationId: d.publicationId ?? null,
      },
      ifMatch: etagOf(d),
      requestId: randomUUID(),
    });
    return (await record(documentId)).headRevisionId;
  };
  /** `author` proposes `documentId`'s head in place; `approver` approves it. */
  const approveHead = async (author, documentId, approver = dave) => {
    const d = await record(documentId);
    const proposal = await review.submit({
      actor: author,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: d.publicationId ?? null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return review.approve({
      actor: approver,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: d.publicationId ?? null,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: approver, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  };
  /** Publishes `documentId`'s head in place: Alice proposes, Dave approves. */
  const publish = async (documentId) => {
    await approveHead(alice, documentId);
    const published = await record(documentId);
    assert.ok(published.publicationId, "published");
    return published;
  };
  const create = async (folderId, title, kind, yaml) =>
    (
      await content.create({
        actor: alice,
        input: {
          folderId,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;

  // The `corporate` template the stories name, published, so a story save compiles clean.
  const template = (
    await content.createTemplate({
      actor: alice,
      folderId: brand.id,
      title: "Corporate",
      manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
      requestId: randomUUID(),
    })
  ).value;
  await publish(template.id);

  /** A story made valid for `corporate`: the customer field and a body line per slide. */
  const valid = (text) =>
    text
      .replace(
        "template: corporate\n",
        "template: corporate\ncustomer: Fixture\n",
      )
      .replace(
        /^(--- \{#([\w-]+)\}\n# .*)$/gm,
        (_, heading, id) => `${heading}\n\nThe ${id} slide.`,
      );
  /** The first revision of a story (no create service for the kind until DG-227). */
  const story = async (folderId, title, text, owner = alice) => {
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: owner.id,
        title,
        kind: "story",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: owner.id,
          valid: true,
          schemaVersion: "1",
          // The renderer a save writes: approval refuses any other (review-preparation).
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.id,
          action: "story-references.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created.document?.id ?? created.id;
  };
  /** A host story: a diagram scene, a document excerpt scene and a shared section of `lib`. */
  const hostText = ({ lib, diagram, doc }) =>
    valid(`---
kind: customer-pitch
template: corporate
title: Host
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/${diagram}
      fallback: "The architecture as a picture"
    - type: document-excerpt
      id: sc-notes
      title: "The notes"
      ref: ws/${doc}
      fallback: "The notes as text"
    - type: slide
      id: s-close
  sections:
    - link: ws/${lib}#se-gov
      id: in-gov
      title: "Governance"
      exits:
        done: s-close
        deep: s-close
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, sc-arch, sc-notes, in-gov, s-close]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
`);

  // Alice's published sources in the Library: the library story, a diagram and a document.
  const libraryText = valid(fixture("linked-section-library.md"));
  const lib = await story(library.id, "Governance library", libraryText);
  const libPublication = (await publish(lib)).publicationId;
  const diagram = await create(
    library.id,
    "Platform diagram",
    "diagram",
    'diagram: "1"\ntitle: Platform diagram\nnodes:\n  - id: a\n  - id: b\n',
  );
  const diagramPublication = (await publish(diagram)).publicationId;
  const doc = await create(
    library.id,
    "Platform notes",
    "doc",
    "# Platform notes {#s-notes}\n\nThe notes.\n",
  );
  const docPublication = (await publish(doc)).publicationId;
  const sources = { lib, diagram, doc };

  // Bob's and Erin's stories in Team, each first written without references, then saved
  // through the save path with the host text by their owners.
  const bobsHost = await story(team.id, "Bob's host", libraryText, bob);
  const erinsHost = await story(team.id, "Erin's host", libraryText, erin);
  const edgesOf = (documentId) =>
    query(
      `SELECT target_document_id, kind, role, revision_id, publication_id
         FROM public.reference_edges WHERE source_document_id=$1
        ORDER BY kind, target_document_id`,
      [documentId],
    );

  await t.test(
    "saving a story records its shared section and asset scene references",
    async () => {
      assert.deepEqual(
        await edgesOf(bobsHost),
        [],
        "a story's first revision written without the save path pins nothing",
      );
      const head = await save(bob, bobsHost, hostText(sources));
      const rev = await query(
        "SELECT valid FROM public.revisions WHERE id=$1",
        [head],
      );
      assert.equal(rev[0].valid, true);
      assert.deepEqual(
        await edgesOf(bobsHost),
        [
          { target: diagram, kind: "diagram" },
          { target: doc, kind: "doc" },
          { target: lib, kind: "story" },
        ]
          .map(({ target, kind }) => ({
            target_document_id: target,
            kind,
            role: "head",
            revision_id: head,
            publication_id: null,
          }))
          .sort((x, y) =>
            x.kind === y.kind
              ? x.target_document_id < y.target_document_id
                ? -1
                : 1
              : x.kind < y.kind
                ? -1
                : 1,
          ),
      );
      // Each is pinned with publication authority: the readable publication comes first.
      assert.deepEqual(
        await query(
          `SELECT reference, kind, document_id, source_publication_id
             FROM public.revision_dependencies WHERE revision_id=$1
            ORDER BY reference`,
          [head],
        ),
        [
          [lib, "story", libPublication],
          [diagram, "diagram", diagramPublication],
          [doc, "doc", docPublication],
        ]
          .map(([id, kind, publicationId]) => ({
            reference: `ws/${id}`,
            kind,
            document_id: id,
            source_publication_id: publicationId,
          }))
          .sort((x, y) => (x.reference < y.reference ? -1 : 1)),
      );
      await save(erin, erinsHost, hostText(sources));
      assert.equal((await edgesOf(erinsHost)).length, 3);
    },
  );

  await t.test(
    "the move lockout counts a story that links the moved source",
    async () => {
      const preview = (destinationFolderId) =>
        moves.preview({
          actor: alice,
          kind: "document",
          resourceId: lib,
          destinationFolderId,
          requestId: randomUUID(),
        });
      // Into Secret, Bob, Carol and Erin would lose the library their Team stories link.
      assert.equal((await preview(secret.id)).locksOutDiagramUsers, true);
      // Into Wide, everyone who reads the library now still does.
      assert.equal((await preview(wide.id)).locksOutDiagramUsers, false);
    },
  );

  await t.test(
    "a shared story naming a wrong-kind item and a private draft its saver cannot read is refused and records no edge",
    async () => {
      // Alice's private draft in her own Personal area, which Bob may not read.
      const alicePersonal = (
        await personalFolders(folders, { actor: alice, requestId: "p" })
      ).children;
      const privateDoc = await create(
        alicePersonal["personal-documents"].id,
        "Private notes",
        "doc",
        "# Private notes {#s-private}\n\nNot shared.\n",
      );
      const privateRecord = await record(privateDoc);
      // Never published; Bob holds no grant on Alice's Personal area, so the save path cannot
      // read it (the ref-missing diagnostic below), whatever its document visibility says.
      assert.equal(privateRecord.publicationId, null);
      const wrongHost = await story(team.id, "Wrong host", libraryText, bob);
      const before = (await record(wrongHost)).headRevisionId;
      // The diagram scene names a document (wrong kind); the excerpt names the private draft.
      const refused = await rejectsWith(
        save(bob, wrongHost, hostText({ lib, diagram: doc, doc: privateDoc })),
        ["invalid-content"],
      );
      assert.deepEqual(
        refused.diagnostics.map((d) => [
          d.stage,
          d.severity,
          d.code,
          d.message,
        ]),
        [
          // DG-331: each names its scene, the reference and the finder call.
          [
            "dependency",
            "error",
            "ref-invalid",
            `The diagram scene "sc-arch" (ref="ws/${doc}"): ${STORY_WRONG_KIND.diagram} To find one you may use, use find with kind=diagram.`,
          ],
          [
            "dependency",
            "error",
            "ref-missing",
            `The document excerpt scene "sc-notes" (ref="ws/${privateDoc}"): ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=include.`,
          ],
        ],
      );
      assert.equal((await record(wrongHost)).headRevisionId, before);
      assert.deepEqual(await edgesOf(wrongHost), []);
      assert.deepEqual(
        await query(
          "SELECT count(*)::int AS n FROM public.revision_dependencies WHERE revision_id=$1",
          [before],
        ),
        [{ n: 0 }],
      );
    },
  );

  // Erin may no longer read the Library (and so the library story); her story keeps its pin.
  await store.transaction(
    (tx) =>
      tx.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [library.id, erin.objectId],
      ),
    { policyMutation: true },
  );
  const partEntries = async (actor, event) =>
    (await inbox.list({ actor })).items.filter(
      (e) => e.event === event && e.part?.documentId === lib,
    );
  const writtenFor = async (actor, event) =>
    (
      await query(
        `SELECT count(*)::int AS n FROM public.notification_entries
          WHERE recipient_id=$1 AND part_document_id=$2 AND event=$3`,
        [actor.id, lib, event],
      )
    )[0].n;

  await t.test(
    "a republished source notifies each linking story's owner who may read it, and is withheld from one who may not (criterion 7, study 3)",
    async () => {
      await save(alice, lib, `${libraryText}\n`);
      const republished = (await publish(lib)).publicationId;
      assert.notEqual(republished, libPublication);
      const [entry, ...more] = await partEntries(bob, "part-republished");
      assert.deepEqual(more, []);
      assert.deepEqual(entry.document, {
        documentId: bobsHost,
        title: "Bob's host",
      });
      assert.deepEqual(entry.part, {
        documentId: lib,
        kind: "story",
        title: "Governance library",
        publicationId: republished,
        publicationNumber: 2,
      });
      assert.ok((await inbox.unread({ actor: bob })).unread >= 1);
      // Erin's entry is written (her story links the source) but withheld: not listed, not
      // counted, no placeholder.
      assert.equal(await writtenFor(erin, "part-republished"), 1);
      assert.deepEqual(await partEntries(erin, "part-republished"), []);
      assert.deepEqual((await inbox.list({ actor: erin })).items, []);
      assert.deepEqual(await inbox.unread({ actor: erin }), {
        unread: 0,
        more: false,
      });
    },
  );

  await t.test(
    "approval of a story whose shared section is a draft is refused with the draft-part code (criterion 8)",
    async () => {
      const draftLib = await story(library.id, "Draft library", libraryText);
      const draftHost = await story(team.id, "Draft host", libraryText, bob);
      const head = await save(
        bob,
        draftHost,
        hostText({ ...sources, lib: draftLib }),
      );
      assert.deepEqual(
        await query(
          `SELECT kind, source_publication_id FROM public.revision_dependencies
            WHERE revision_id=$1 AND document_id=$2`,
          [head, draftLib],
        ),
        [{ kind: "story", source_publication_id: null }],
        "the draft section is pinned directly",
      );
      await rejectsWith(approveHead(bob, draftHost), [
        "dependency-unpublished",
      ]);
      assert.equal((await record(draftHost)).publicationId, null);
    },
  );

  await t.test(
    "a trashed source gives each linking story's owner part-withdrawn, withheld from one who may not read it",
    async () => {
      await deletion.deleteDocument({
        actor: alice,
        documentId: lib,
        ifMatch: etagOf(await record(lib)),
        requestId: randomUUID(),
      });
      const [entry, ...more] = await partEntries(bob, "part-withdrawn");
      assert.deepEqual(more, []);
      assert.deepEqual(entry.document, {
        documentId: bobsHost,
        title: "Bob's host",
      });
      assert.equal(entry.part.kind, "story");
      assert.equal(entry.part.title, "Governance library");
      // The entry names the publication current when the source went to the trash.
      assert.equal(entry.part.publicationNumber, 2);
      assert.equal(await writtenFor(erin, "part-withdrawn"), 1);
      assert.deepEqual(await partEntries(erin, "part-withdrawn"), []);
    },
  );

  await t.test(
    "inline story parts are pinned with envelope targets and resolved through authorized reference reads",
    async () => {
      const inlineSources = await folder("Inline sources", [
        [bob, "contributor"],
      ]);
      const inlineHosts = await folder("Inline hosts", [
        [bob, "contributor"],
        [carol, "reader"],
      ]);
      const first = await create(
        inlineSources.id,
        "First inline diagram",
        "diagram",
        'diagram: "1"\ntitle: First\nnodes:\n  - id: a\n',
      );
      const second = await create(
        inlineSources.id,
        "Second inline diagram",
        "diagram",
        'diagram: "1"\ntitle: Second\nnodes:\n  - id: a\n',
      );
      await publish(first);
      await publish(second);
      const text = `---
kind: customer-pitch
template: corporate
customer: Fixture
title: Inline parts
story:
  scenes:
    - type: slide
      id: s-inline
    - type: diagram
      id: sc-native
      ref: ws/${first}
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-inline, sc-native]
---

--- {#s-inline layout=title-2-content}
# Inline parts
## Two references
::slot{name=left}
::story{#e-til ref=ws/${first} step=all mode=stepping lens=visual caption="Walkthrough"}
::slot{name=right}
::diagram{#e-paths ref=ws/${second} lens=visual mode=figure}
::notes
::diagram{ref=ws/${randomUUID()}}
::
`;
      // The fixture helper deliberately inserts a legacy unpinned revision; the next
      // save goes through the real content service and must derive both body pins.
      const host = await story(inlineHosts.id, "Inline host", text, bob);
      const historical = (await record(host)).headRevisionId;
      const resolution = createDocumentResolution({
        ...settings,
        administratorEvidence,
        ...compatibility,
      });
      const read = (revisionId, view = "live", actor = bob) =>
        resolution.revisionReferences({
          actor,
          documentId: host,
          revisionId,
          view,
        });
      assert.deepEqual(
        (await read(historical, "pinned")).embeds.map((e) => e.status),
        ["restricted", "restricted"],
        "old unpinned revisions remain unpinned",
      );
      const head = await save(bob, host, text);
      const pins = await query(
        "SELECT document_id FROM public.revision_dependencies WHERE revision_id=$1 ORDER BY document_id",
        [head],
      );
      assert.deepEqual(
        pins.map((p) => p.document_id),
        [first, second].sort(),
        "body and envelope union has exactly two pins, including one duplicate target",
      );
      for (const view of ["live", "pinned"]) {
        const resolved = await read(head, view);
        assert.deepEqual(
          resolved.embeds.map((e) => [e.name, e.status, e.target.documentId]),
          [
            ["story", "published", first],
            ["diagram", "published", second],
          ],
        );
      }
      await approveHead(bob, host);
      const publicationId = (await record(host)).publicationId;
      const approved = await resolution.publicationReferences({
        actor: bob,
        publicationId,
        view: "approved",
      });
      assert.deepEqual(
        approved.embeds.map((e) => e.target.documentId),
        [first, second],
      );
      const restricted = await resolution.publicationReferences({
        actor: carol,
        publicationId,
        view: "live",
      });
      assert.deepEqual(
        restricted.embeds.map((e) => e.status),
        ["restricted", "restricted"],
      );
      for (const e of restricted.embeds)
        assert.deepEqual(Object.keys(e).sort(), [
          "directive",
          "name",
          "reference",
          "status",
        ]);
      await rejectsWith(
        resolution.publicationReferences({ actor: erin, publicationId }),
        ["not-found"],
      );
      await rejectsWith(
        resolution.revisionReferences({
          actor: bob,
          documentId: first,
          revisionId: (await record(first)).headRevisionId,
        }),
        ["not-found"],
      );
      assert.deepEqual(
        (await read(historical, "pinned")).embeds.map((e) => e.status),
        ["restricted", "restricted"],
        "saving does not rewrite old references",
      );

      // 99 distinct envelope targets plus one body-only target must share one budget.
      const extra = [];
      for (let i = 0; i < 98; i++)
        extra.push(
          await create(
            inlineSources.id,
            `Budget ${i}`,
            "diagram",
            'diagram: "1"\ntitle: Budget\nnodes: []\n',
          ),
        );
      const envelope = [first, ...extra];
      const nativeScenes = envelope
        .map(
          (id, i) =>
            `    - type: diagram\n      id: sc-budget-${i}\n      ref: ws/${id}`,
        )
        .join("\n");
      const stops = ["s-inline", ...envelope.map((_, i) => `sc-budget-${i}`)];
      const hundred = text.replace(
        /story:\n[\s\S]*?\n---/,
        `story:\n  scenes:\n    - type: slide\n      id: s-inline\n${nativeScenes}\n  routes:\n    - id: rt-main\n      title: Main\n      default: true\n      stops: [${stops.join(", ")}]\n---`,
      );
      const rejected = await rejectsWith(save(bob, host, hundred), [
        "invalid-content",
      ]);
      assert.ok(
        rejected.diagnostics.some((d) => d.code === "out-of-range"),
        "one combined 99-target budget",
      );
      const ninetyNine = hundred.replace(`ref=ws/${second}`, `ref=ws/${first}`);
      const boundedHead = await save(bob, host, ninetyNine);
      assert.equal(
        (
          await query(
            "SELECT document_id FROM public.revision_dependencies WHERE revision_id=$1",
            [boundedHead],
          )
        ).length,
        99,
        "duplicate body targets do not consume another slot",
      );
    },
  );
});
