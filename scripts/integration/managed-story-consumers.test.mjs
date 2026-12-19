import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createInbox } from "../../server/managed/notification-services.mjs";
import { createStoryResolution } from "../../server/managed/story-resolution.mjs";
import { createStoryConsumers } from "../../server/managed/story-consumers.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { STORY_SECTION_MISSING } from "../../server/managed/story-references.mjs";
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
 * DG-294 (RS-26 study 3, S22) on PostgreSQL: the consumers of a story's reusable sections, read
 * from `reference_edges` (story-consumers.mjs). A compatible republish writes one
 * `part-republished` entry per consuming story however many instances it holds, with no Apply
 * action, and the next session resolves the new publication (criterion 7). An approval whose
 * section interface would break a live consumer is refused `section-interface-refused`,
 * naming only the consumers the approver may read and counting the rest; the draft and the
 * proposal are kept; an alias for the removed exit makes the next approval pass, and a new
 * story identity passes and leaves consumers on the old one (criterion 8). A trashed source is
 * a three-key `withdrawn` placeholder for every instance with nothing of it in the manifest,
 * and `part-withdrawn` for the owner (criterion 9). "Used by" lists only consumers the caller
 * may read and counts the rest, for a person who may author the source (criterion 10). A
 * section whose scene the consumer may not read resolves that scene to a placeholder and
 * names it nowhere in the consumer's inbox (criterion 11). A session started before a republish
 * still reads the publication it named (criterion 7). A copied section's diagram scene follows
 * the diagram's next publication, while the library story's do not reach it (criterion 12).
 * DG-613 (milestone 3): a stop that links a scene or a whole route of another story saves without
 * the missing-section warning, gets the same one `part-republished` per consuming story, and
 * when the source removes that scene or route the approval passes (no one shared it, owner
 * decision C) and the consumer's next session resolves the instance as `missing`, the state
 * that offers the shared section's recovery choices. Every revision after a story's
 * first is appended through the content save path and every publication through the review
 * service.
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
const PLACEHOLDER_KEYS = ["fallback", "id", "status"];

test("story section consumers: republish, approval compatibility, withdrawal, Used by and restriction on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_consumers_${randomUUID().replaceAll("-", "")}`;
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
    erin = await employee("Erin"),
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
  const resolution = createStoryResolution({
    ...settings,
    administratorEvidence,
  });
  const consumers = createStoryConsumers({
    ...settings,
    administratorEvidence,
  });
  const inbox = createInbox({ ...settings, administratorEvidence, directory });
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
    loadEngine: () => {
      throw new Error("a story read must never load the content engine");
    },
  });

  /** A top-level restricted folder `owners` (Alice and Dave) own, with further grants. */
  const folder = (folderName, people, owners = [alice, dave]) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: owners.map((owner) => owner.id),
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          ...owners.map((owner) => [owner, "folder-owner"]),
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
  // Dave co-owns every folder but Hidden and approves. Team: Bob and Erin write their stories
  // there, Carol reads. Library: Alice's sources; Bob, Carol and Erin read (so a session follows
  // its publications, never its drafts). Hidden:
  // Alice only (a consumer the approver may not read). Secret: Alice and Dave only. Brand: the
  // template, readable by everyone who saves a story. Frank has no grant anywhere.
  const team = await folder("Team", [
      [bob, "contributor"],
      [erin, "contributor"],
      [carol, "reader"],
    ]),
    library = await folder("Library", [
      [bob, "reader"],
      [carol, "reader"],
      [erin, "reader"],
    ]),
    hidden = await folder("Hidden", [], [alice]),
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
  /**
   * A host story linking `se-gov` of `lib`: `in-first` maps `first`, `in-recap` maps
   * `recap` (exit name to the host scene).
   */
  const hostText = (
    lib,
    { first = { done: "s-close" }, recap = { deep: "s-close" } } = {},
  ) => {
    const exits = (map) =>
      `{ ${Object.entries(map)
        .map(([exit, to]) => `${exit}: ${to}`)
        .join(", ")} }`;
    return valid(`---
kind: customer-pitch
template: corporate
title: Host
story:
  sections:
    - link: ws/${lib}#se-gov
      id: in-first
      title: "Governance (first pass)"
      exits: ${exits(first)}
    - link: ws/${lib}#se-gov
      id: in-recap
      title: "Governance (recap)"
      exits: ${exits(recap)}
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, in-first, s-close, in-recap]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
`);
  };
  /** `author` proposes `documentId`'s head in place: the proposal and its approval call. */
  const propose = async (author, documentId) => {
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
    const approve = async (approver = dave) =>
      review.approve({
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
    return { proposal, approve };
  };
  const manifest = (actor, documentId, view = "revision-live") =>
    resolution.manifest({ actor, documentId, view });
  const section = (m, id) => m.sections.find((s) => s.id === id);
  const edgesOf = (documentId) =>
    query(
      `SELECT target_document_id, kind, role FROM public.reference_edges
        WHERE source_document_id=$1 AND kind='story' ORDER BY role, target_document_id`,
      [documentId],
    );
  const partEntries = async (actor, event, partId) =>
    (await inbox.list({ actor })).items.filter(
      (e) => e.event === event && e.part?.documentId === partId,
    );
  const writtenFor = async (actor, event, partId) =>
    (
      await query(
        `SELECT count(*)::int AS n FROM public.notification_entries
          WHERE recipient_id=$1 AND part_document_id=$2 AND event=$3`,
        [actor.id, partId, event],
      )
    )[0].n;
  const ACTION_KEY = /action|apply/i;

  // Alice's published library story; three consumers, each saved through the save path so its
  // links reach the reverse index: Bob's and Erin's in Team, Alice's own in Hidden (which Dave,
  // the approver, may not read). Bob's and Alice's map `done`; Erin's maps only `deep`.
  const libraryText = valid(fixture("linked-section-library.md"));
  const lib = await story(library.id, "Governance library", libraryText);
  const firstPublication = await publish(lib);
  const bobsHost = await story(team.id, "Bob's host", libraryText, bob);
  const erinsHost = await story(team.id, "Erin's host", libraryText, erin);
  const hiddenHost = await story(hidden.id, "Hidden host", libraryText);
  await save(bob, bobsHost, hostText(lib));
  await save(erin, erinsHost, hostText(lib, { first: { deep: "s-close" } }));
  await save(alice, hiddenHost, hostText(lib));
  for (const host of [bobsHost, erinsHost, hiddenHost])
    assert.deepEqual(await edgesOf(host), [
      { target_document_id: lib, kind: "story", role: "head" },
    ]);

  await t.test(
    "a compatible republish gives one part-republished per consuming story, never per instance, with no Apply action; the next session resolves it (criterion 7)",
    async () => {
      const before = section(await manifest(bob, bobsHost), "in-first");
      assert.equal(before.status, "ok");
      assert.equal(before.publicationId, firstPublication.publicationId);
      await save(
        alice,
        lib,
        valid(fixture("compat/linked-section-library-v2-additive.md")),
      );
      await (await propose(alice, lib)).approve();
      const republished = (await record(lib)).publicationId;
      assert.notEqual(republished, firstPublication.publicationId);
      // Two instances in Bob's story, one entry; the same for Erin.
      assert.equal(await writtenFor(bob, "part-republished", lib), 1);
      assert.equal(await writtenFor(erin, "part-republished", lib), 1);
      const [entry, ...more] = await partEntries(bob, "part-republished", lib);
      assert.deepEqual(more, []);
      assert.deepEqual(entry.document, {
        documentId: bobsHost,
        title: "Bob's host",
      });
      assert.deepEqual(Object.keys(entry.part).sort(), [
        "documentId",
        "kind",
        "publicationId",
        "publicationNumber",
        "title",
      ]);
      assert.equal(entry.part.publicationId, republished);
      assert.ok(
        !Object.keys(entry).some((key) => ACTION_KEY.test(key)),
        `no Apply action: ${Object.keys(entry)}`,
      );
      // The next session resolves the new publication for both instances (S14).
      const after = await manifest(bob, bobsHost);
      for (const id of ["in-first", "in-recap"]) {
        assert.equal(section(after, id).status, "ok");
        assert.equal(section(after, id).publicationId, republished);
      }
      assert.notEqual(section(after, "in-first").revisionId, before.revisionId);
      // A session started before the republish keeps its revisions: the publication its
      // manifest named still reads, with the text it had then (S14).
      const kept = await reads.publicationSnapshot({
        actor: bob,
        publicationId: before.publicationId,
      });
      assert.equal(kept.snapshot.root.yaml, libraryText);
    },
  );

  await t.test(
    "removing a referenced exit is refused at approval naming only consumers the approver may read; the draft and proposal are kept (criterion 8)",
    async () => {
      const current = await record(lib);
      const draft = await save(
        alice,
        lib,
        valid(fixture("compat/linked-section-library-v2-exit-removed.md")),
      );
      const { proposal, approve } = await propose(alice, lib);
      let refusal;
      await assert.rejects(approve(), (error) => {
        refusal = error;
        return error.code === "section-interface-refused";
      });
      assert.deepEqual(refusal.problems, [
        { code: "exit-removed", section: "se-gov", name: "done" },
      ]);
      // Bob's and Hidden's map `done`; Dave may read Bob's only; Erin's maps `deep` only.
      assert.deepEqual(refusal.consumers, ["Bob's host"]);
      assert.equal(refusal.others, 1);
      const { status, code, message } = publicError(writeError(refusal));
      assert.equal(status, 422);
      assert.equal(code, "validation-failed");
      assert.match(message, /exit done of section se-gov is removed/);
      assert.ok(message.includes(`"Bob's host", 1 other story`), message);
      assert.doesNotMatch(message, /Hidden host|Erin's host/);
      const kept = await record(lib);
      assert.equal(kept.headRevisionId, draft);
      assert.equal(kept.publicationId, current.publicationId);
      assert.deepEqual(
        await query("SELECT status FROM public.proposals WHERE id=$1", [
          proposal.id,
        ]),
        [{ status: "submitted" }],
      );
      // Consumers are unchanged: still on the publication they had.
      assert.equal(
        section(await manifest(bob, bobsHost), "in-first").publicationId,
        current.publicationId,
      );
    },
  );

  await t.test(
    "an alias for the renamed exit makes the same change pass, and the consumer's done maps through it (criterion 8)",
    async () => {
      await save(
        alice,
        lib,
        valid(fixture("compat/linked-section-library-v2-alias.md")),
      );
      await (await propose(alice, lib)).approve();
      const published = (await record(lib)).publicationId;
      const m = await manifest(bob, bobsHost);
      const first = section(m, "in-first");
      assert.equal(first.status, "ok");
      assert.equal(first.publicationId, published);
      assert.ok(first.complete, "the host's done is the completion");
      assert.ok(
        !m.diagnostics.some((d) => d.code === "L-316" && d.key === "in-first"),
      );
    },
  );

  await t.test(
    "publishing the breaking change under a new identity passes and leaves consumers on the old one (criterion 8)",
    async () => {
      const removed = valid(
        fixture("compat/linked-section-library-v2-exit-removed.md"),
      );
      const next = await story(library.id, "Governance library v2", removed);
      const published = await publish(next);
      assert.ok(published.publicationId);
      for (const host of [bobsHost, erinsHost, hiddenHost])
        assert.deepEqual(await edgesOf(host), [
          { target_document_id: lib, kind: "story", role: "head" },
        ]);
      const m = await manifest(bob, bobsHost);
      assert.equal(section(m, "in-first").documentId, lib);
    },
  );

  await t.test(
    "Used by lists only the consumers the caller may read and counts the rest; only an author of the source may ask (criterion 10)",
    async () => {
      // Dave may author the source but not read Hidden; Alice may read every consumer.
      const daves = await consumers.consumers({ actor: dave, documentId: lib });
      assert.deepEqual(daves, {
        items: [
          {
            documentId: bobsHost,
            title: "Bob's host",
            instanceCount: 2,
            exits: ["deep", "done"],
            sections: [
              {
                sectionId: "se-gov",
                instanceCount: 2,
                exits: ["deep", "done"],
              },
            ],
          },
          {
            documentId: erinsHost,
            title: "Erin's host",
            instanceCount: 2,
            exits: ["deep"],
            sections: [
              { sectionId: "se-gov", instanceCount: 2, exits: ["deep"] },
            ],
          },
        ],
        unreadable: 1,
        capped: false,
      });
      const davesText = JSON.stringify(daves);
      assert.ok(!davesText.includes("Hidden host"));
      assert.ok(!davesText.includes(hiddenHost));
      const alices = await consumers.consumers({
        actor: alice,
        documentId: lib,
      });
      assert.deepEqual(
        alices.items.map((item) => item.title),
        ["Bob's host", "Erin's host", "Hidden host"],
      );
      assert.equal(alices.unreadable, 0);
      // Bob and Carol read the source only through its publication: 403. Frank may not read it: 404,
      // as for an unknown id or a document of another kind.
      for (const actor of [bob, carol])
        await assert.rejects(consumers.consumers({ actor, documentId: lib }), {
          code: "forbidden",
        });
      for (const documentId of [lib, randomUUID()])
        await assert.rejects(
          consumers.consumers({ actor: frank, documentId }),
          {
            code: "not-found",
          },
        );
      await assert.rejects(
        consumers.consumers({ actor: alice, documentId: template.id }),
        { code: "not-found" },
      );
    },
  );

  await t.test(
    "a section scene the consumer may not read is a placeholder with nothing of it, and never named in the consumer's inbox (criterion 11)",
    async () => {
      const diagramYaml = (title) =>
        `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
      const secretDiagram = await create(
        secret.id,
        "Secret architecture",
        "diagram",
        diagramYaml("Secret architecture"),
      );
      await publish(secretDiagram);
      const restrictedText = valid(`---
kind: customer-pitch
template: corporate
title: Restricted library
story:
  scenes:
    - type: slide
      id: s-why
    - type: diagram
      id: sc-secret
      title: "The secret architecture"
      ref: ws/${secretDiagram}
      fallback: "An architecture picture"
  sections:
    - title: Governance
      id: se-gov
      scenes: [s-why, sc-secret]
      exits: [done]
  routes:
    - title: All
      id: rt-lib
      default: true
      stops: [se-gov]
---

--- {#s-why}
# Why governance
`);
      const restricted = await story(
        library.id,
        "Restricted library",
        libraryText,
      );
      await save(alice, restricted, restrictedText);
      await publish(restricted);
      const host = await story(
        team.id,
        "Bob's restricted host",
        libraryText,
        bob,
      );
      await save(bob, host, hostText(restricted, { recap: {} }));
      const m = await manifest(bob, host);
      assert.equal(section(m, "in-first").status, "ok");
      const secretScenes = m.scenes.filter((s) => s.id.endsWith("sc-secret"));
      assert.equal(secretScenes.length, 2, "one scene per instance");
      for (const scene of secretScenes) {
        assert.deepEqual(Object.keys(scene).sort(), PLACEHOLDER_KEYS);
        assert.equal(scene.status, "restricted");
      }
      const text = JSON.stringify(m);
      for (const leak of [
        "Secret architecture",
        "The secret architecture",
        secretDiagram,
      ])
        assert.ok(!text.includes(leak), leak);
      // The diagram republishes: Bob's story does not link it, so his inbox names it nowhere.
      await save(alice, secretDiagram, diagramYaml("Secret architecture 2"));
      await publish(secretDiagram);
      assert.equal(await writtenFor(bob, "part-republished", secretDiagram), 0);
      const inboxText = JSON.stringify(
        (await inbox.list({ actor: bob })).items,
      );
      for (const leak of ["Secret architecture", secretDiagram])
        assert.ok(!inboxText.includes(leak), leak);
    },
  );

  await t.test(
    "a copied section stays linked to the diagram it shows and follows its next publication; the source story's updates stop reaching it (criterion 12)",
    async () => {
      const diagramYaml = (title) =>
        `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
      const diagram = await create(
        library.id,
        "Platform architecture",
        "diagram",
        diagramYaml("Platform architecture"),
      );
      const firstDiagram = await publish(diagram);
      const atDiagram = (text) =>
        text.replaceAll("ws/diagrams/architecture.yaml", `ws/${diagram}`);
      const libraryOfDiagram = valid(
        atDiagram(fixture("reuse-diagram-library.md")),
      );
      const archLibrary = await story(
        library.id,
        "Architecture library",
        libraryText,
      );
      await save(alice, archLibrary, libraryOfDiagram);
      await publish(archLibrary);
      // The edit fixtures name the library `diaglib`; here it is the stored story.
      const hosted = (file) =>
        valid(
          atDiagram(fixture(`edits/${file}`)).replaceAll(
            "diaglib#se-arch",
            `ws/${archLibrary}#se-arch`,
          ),
        );
      const host = await story(
        team.id,
        "Bob's architecture host",
        libraryText,
        bob,
      );
      await save(bob, host, hosted("section-arch-linked.md"));
      assert.deepEqual(await edgesOf(host), [
        { target_document_id: archLibrary, kind: "story", role: "head" },
      ]);
      // Make a copy: the host no longer links the library story.
      await save(bob, host, hosted("section-arch-copied.md"));
      assert.deepEqual(await edgesOf(host), []);
      const copied = (m) => m.scenes.find((s) => s.id === "sc-host-arch");
      const first = copied(await manifest(bob, host));
      assert.equal(first.status, "ok");
      assert.equal(first.documentId, diagram);
      assert.equal(first.publicationId, firstDiagram.publicationId);
      // The diagram republishes: the copy's next session shows the new publication.
      await save(alice, diagram, diagramYaml("Platform architecture 2"));
      const nextDiagram = (await publish(diagram)).publicationId;
      assert.notEqual(nextDiagram, firstDiagram.publicationId);
      const live = copied(await manifest(bob, host));
      assert.equal(live.status, "ok");
      assert.equal(live.publicationId, nextDiagram);
      // The library story republishes: it reaches the copy no more, so Bob hears nothing.
      await save(
        alice,
        archLibrary,
        libraryOfDiagram.replace(
          "# Why the architecture matters",
          "# Why the architecture matters now",
        ),
      );
      await publish(archLibrary);
      assert.equal(await writtenFor(bob, "part-republished", archLibrary), 0);
    },
  );

  await t.test(
    "a trashed source is a withdrawn placeholder for every instance with nothing cached, and part-withdrawn for its consumers (criterion 9)",
    async () => {
      await deletion.deleteDocument({
        actor: alice,
        documentId: lib,
        ifMatch: etagOf(await record(lib)),
        requestId: randomUUID(),
      });
      const m = await manifest(bob, bobsHost);
      for (const id of ["in-first", "in-recap"]) {
        const s = section(m, id);
        assert.deepEqual(Object.keys(s).sort(), PLACEHOLDER_KEYS);
        assert.equal(s.status, "withdrawn");
      }
      const text = JSON.stringify(m);
      for (const leak of [
        "Governance library",
        "Why governance",
        "Who decides",
        lib,
      ])
        assert.ok(!text.includes(leak), leak);
      assert.equal(await writtenFor(bob, "part-withdrawn", lib), 1);
      const [entry, ...more] = await partEntries(bob, "part-withdrawn", lib);
      assert.deepEqual(more, []);
      assert.deepEqual(entry.document, {
        documentId: bobsHost,
        title: "Bob's host",
      });
      // The Trash is Atlas's only withdrawal: even a session that named the source's first
      // publication reads nothing of it any more.
      await assert.rejects(
        reads.publicationSnapshot({
          actor: bob,
          publicationId: firstPublication.publicationId,
        }),
        { code: "not-found" },
      );
      // Used by of a source in the Trash is not-found, as an unknown id.
      await assert.rejects(
        consumers.consumers({ actor: alice, documentId: lib }),
        { code: "not-found" },
      );
    },
  );

  await t.test(
    "DG-613: a linked scene or route of another story flows into each consumer with one part-republished per consuming story; removing it passes approval and leaves the consumer an instance resolving as missing",
    async () => {
      /** The source: route `route` over s-a and s-b, and a closing scene s-c while `closing`. */
      const tourText = ({ route = "rt-tour", closing = true } = {}) =>
        valid(`---
kind: customer-pitch
template: corporate
title: Tour
story:
  routes:
    - title: Tour
      id: ${route}
      default: true
      stops: [s-a, s-b]
---

--- {#s-a}
# Arrive

--- {#s-b}
# Browse
${closing ? "\n--- {#s-c}\n# Closing words\n" : ""}`);
      const tour = await story(library.id, "Product tour", tourText());
      const first = await publish(tour);
      const tourHostText = (links) =>
        valid(`---
kind: customer-pitch
template: corporate
title: Tour host
story:
  sections:
${links.map(([id, target]) => `    - link: ws/${tour}#${target}\n      id: ${id}\n      exits: { done: s-close }`).join("\n")}
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, ${links.map(([id]) => id).join(", ")}, s-close]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
`);
      const bobsTour = await story(
        team.id,
        "Bob's tour host",
        libraryText,
        bob,
      );
      const erinsTour = await story(
        team.id,
        "Erin's tour host",
        libraryText,
        erin,
      );
      const bobsHead = await save(
        bob,
        bobsTour,
        tourHostText([
          ["in-route", "rt-tour"],
          ["in-scene", "s-c"],
          ["in-nothing", "s-gone"],
        ]),
      );
      await save(erin, erinsTour, tourHostText([["in-scene", "s-c"]]));
      for (const host of [bobsTour, erinsTour])
        assert.deepEqual(await edgesOf(host), [
          { target_document_id: tour, kind: "story", role: "head" },
        ]);
      // The save warns once, for the id the source lacks; a scene and a route are linkable.
      const [{ diagnostics }] = await query(
        "SELECT diagnostics FROM public.revisions WHERE id=$1",
        [bobsHead],
      );
      assert.deepEqual(
        diagnostics
          .filter((d) => d.code === "ref-missing")
          .map((d) => [d.severity, d.message]),
        [["warning", STORY_SECTION_MISSING]],
      );
      const before = await manifest(bob, bobsTour);
      for (const id of ["in-route", "in-scene"]) {
        assert.equal(section(before, id).status, "ok", id);
        assert.equal(section(before, id).publicationId, first.publicationId);
      }
      assert.equal(section(before, "in-nothing").status, "missing");

      // A change in the source flows in: one entry per consuming story, Bob's two links included.
      await save(
        alice,
        tour,
        tourText().replace("# Closing words", "# Last words"),
      );
      await (await propose(alice, tour)).approve();
      const second = (await record(tour)).publicationId;
      assert.notEqual(second, first.publicationId);
      assert.equal(await writtenFor(bob, "part-republished", tour), 1);
      assert.equal(await writtenFor(erin, "part-republished", tour), 1);
      const [entry, ...more] = await partEntries(bob, "part-republished", tour);
      assert.deepEqual(more, []);
      assert.deepEqual(entry.document, {
        documentId: bobsTour,
        title: "Bob's tour host",
      });
      assert.equal(entry.part.kind, "story");
      assert.equal(entry.part.publicationId, second);
      const after = await manifest(bob, bobsTour);
      for (const id of ["in-route", "in-scene"]) {
        assert.equal(section(after, id).status, "ok", id);
        assert.equal(section(after, id).publicationId, second);
      }
      // Used by names both consuming stories and the scene and route each links.
      const used = await consumers.consumers({
        actor: alice,
        documentId: tour,
      });
      assert.deepEqual(
        used.items.map((item) => [
          item.title,
          item.sections.map((s) => s.sectionId),
        ]),
        [
          ["Bob's tour host", ["rt-tour", "s-c", "s-gone"]],
          ["Erin's tour host", ["s-c"]],
        ],
      );

      // The source drops the scene and the route. Nobody shared them, so the approval passes;
      // each consumer hears of it once more and its instances resolve as missing.
      await save(alice, tour, tourText({ route: "rt-short", closing: false }));
      await (await propose(alice, tour)).approve();
      const third = (await record(tour)).publicationId;
      assert.notEqual(third, second);
      assert.equal(await writtenFor(bob, "part-republished", tour), 2);
      assert.equal(await writtenFor(erin, "part-republished", tour), 2);
      const gone = await manifest(bob, bobsTour);
      for (const id of ["in-route", "in-scene"]) {
        assert.equal(section(gone, id).status, "missing", id);
        assert.deepEqual(
          Object.keys(section(gone, id)).sort(),
          PLACEHOLDER_KEYS,
        );
      }
      assert.equal(
        section(await manifest(erin, erinsTour), "in-scene").status,
        "missing",
      );
    },
  );
});
