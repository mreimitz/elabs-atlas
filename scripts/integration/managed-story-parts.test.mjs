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
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";

// The `corporate` story template the stories name: the active pack's starter
// template (null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);

/**
 * DG-224 (amendment 2026-10-31, S23) on PostgreSQL: story parts in a Markdown document over real
 * assets (no seeded fixture ids). Alice's published story in the Library has two diagram
 * scenes: one of a published diagram in the Library, one of a published diagram in Secret,
 * which Bob may not read. Bob's document in Team embeds `::section` of the story (no section:
 * its default route) and `::scene` of the secret scene. Read through the document resolver
 * (`revisionReferences`, `publicationReferences`), as the references route does:
 *
 * - acceptance addition 2: Bob sees the secret scene as the DG-288 placeholder (its key,
 *   `restricted` and the story author's fallback), with no title, type or id of the diagram,
 *   in the section's thumbnails and as the one scene;
 * - Alice, who may read both diagrams, sees the same scene with its title and target;
 * - the route off the default one is not shown; every answer is a valid `DocumentReferences`;
 * - milestone 5: once Alice trashes both diagrams, the open one is the `withdrawn` placeholder
 *   for Bob (he could read it before), with no title or target; the secret one stays
 *   `restricted` for him (a trash never tells him it exists) and is `withdrawn` for Alice.
 *
 * Criterion 5, the references stage (RS-18 template contract section 8) over real stories, through
 * the real save and approval:
 *
 * - a story embedding a slide of a draft-only story saves with an L-301 warning; its approval is
 *   refused (`dependency-unpublished`, naming the draft) until that story is published (D11);
 * - a circular slide embed (A embeds B's slide, B embeds A's) refuses the second save (L-302);
 * - a story embedding a slide of a trashed published story saves with an L-303 warning;
 * - a story embedding a story its saver may not read saves with the same L-301 warning as one
 *   embedding an id that does not exist, and the stored revision holds no title of it.
 *
 * Every revision after a document's first is appended through the save path, every
 * publication through the review service; no stored revision is edited.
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

test("a document's story parts show each reader only the scenes they may read on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_parts_${randomUUID().replaceAll("-", "")}`;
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
    dave = await employee("Dave");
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
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  for (const actor of [alice, bob])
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
  const resolution = createDocumentResolution({
    ...settings,
    administratorEvidence,
  });
  const deletion = createDeletionServices(settings);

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
  // Library: Alice's story and its open diagram, which Bob reads. Secret: the owners only.
  // Team: Bob's document. Brand: the template.
  const library = await folder("Library", [[bob, "reader"]]),
    secret = await folder("Secret", []),
    team = await folder("Team", [[bob, "contributor"]]),
    brand = await folder("Brand", [[bob, "reader"]]);

  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const etagOf = (d) =>
    aggregateEtag({ tenantId, kind: "document", id: d.id, version: d.version });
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
  /** `author` proposes `documentId`'s head in place; Dave approves it. */
  const publish = async (documentId, author = alice) => {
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
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: d.publicationId ?? null,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const published = await record(documentId);
    assert.ok(published.publicationId, "published");
    return published.publicationId;
  };
  const create = async (actor, folderId, title, kind, yaml) =>
    (
      await content.create({
        actor,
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

  // The `corporate` template the story names, published, so its save compiles clean.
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

  // The real assets: two published diagrams, one Bob may read and one he may not.
  const diagramText = (title) =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
  const openDiagram = await create(
    alice,
    library.id,
    "Open platform",
    "diagram",
    diagramText("Open platform"),
  );
  const openPublication = await publish(openDiagram);
  const secretDiagram = await create(
    alice,
    secret.id,
    "Secret platform",
    "diagram",
    diagramText("Secret platform"),
  );
  await publish(secretDiagram);

  const SECRET_TITLE = "The confidential architecture";
  const SECRET_FALLBACK = "A picture of the architecture, shown on request";
  const storyText = `---
kind: customer-pitch
template: corporate
customer: Fixture
title: Platform tour
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-open
      title: "The open architecture"
      ref: ws/${openDiagram}
      fallback: "The open architecture as a picture"
    - type: diagram
      id: sc-secret
      title: "${SECRET_TITLE}"
      ref: ws/${secretDiagram}
      explanation: "Only the platform team reads this one."
      fallback: "${SECRET_FALLBACK}"
    - type: slide
      id: s-extra
    - type: slide
      id: s-close
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, sc-open, sc-secret, s-close]
    - title: Long
      id: rt-long
      stops: [s-open, sc-open, sc-secret, s-extra, s-close]
---

--- {#s-open}
# Opening

The s-open slide.

--- {#s-extra}
# Extra

The s-extra slide.

--- {#s-close}
# Close

The s-close slide.
`;
  // The story's first revision is written directly (no create service for the kind until
  // DG-227); Alice then saves its text through the save path, which pins both diagrams.
  const storyId = await store.transaction(async (tx) => {
    const created = await tx.documents.createWithRevision({
      folderId: library.id,
      ownerId: alice.id,
      title: "Platform tour",
      kind: "story",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(
          storyText.replace(/^story:[\s\S]*?^---$/m, "---"),
        ),
        actorId: alice.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: alice.id,
        action: "story-parts.fixture",
        requestId: randomUUID(),
      },
    });
    return created.document?.id ?? created.id;
  });
  await save(alice, storyId, storyText);
  const storyPublication = await publish(storyId);

  const docText = `# Tour

::section{ref=ws/${storyId}}

::scene{ref=ws/${storyId} scene=sc-secret}

::scene{ref=ws/${storyId} scene=sc-open}
`;
  const bobsDoc = await create(bob, team.id, "Bob's tour", "doc", docText);
  const bobsRevision = (await record(bobsDoc)).headRevisionId;

  const references = (actor) =>
    resolution.revisionReferences({
      actor,
      documentId: bobsDoc,
      revisionId: bobsRevision,
      view: "live",
    });
  const keys = (embed) => embed.scenes.map((s) => [s.id, s.status]);
  const placeholder = {
    id: "sc-secret",
    status: "restricted",
    fallback: SECRET_FALLBACK,
  };

  await t.test(
    "Bob sees the secret scene as the bare placeholder, in the section and as the one scene (acceptance addition 2)",
    async () => {
      const model = await references(bob);
      assert.deepEqual(
        validateManagedModel("DocumentReferences", model),
        model,
      );
      const [section, secretScene, openScene] = model.embeds;
      assert.deepEqual(
        [section, secretScene, openScene].map((e) => [
          e.name,
          e.status,
          e.target.kind,
          e.target.documentId,
          e.target.publicationId,
        ]),
        [
          ["section", "published", "story", storyId, storyPublication],
          ["scene", "published", "story", storyId, storyPublication],
          ["scene", "published", "story", storyId, storyPublication],
        ],
      );
      // The default route only: s-extra is on the other route.
      assert.deepEqual(keys(section), [
        ["s-open", "ok"],
        ["sc-open", "ok"],
        ["sc-secret", "restricted"],
        ["s-close", "ok"],
      ]);
      assert.deepEqual(section.scenes[2], placeholder);
      assert.deepEqual(secretScene.scenes, [placeholder]);
      // The open diagram is a real asset: its scene names it and its publication.
      assert.deepEqual(
        {
          ...openScene.scenes[0],
          revisionId: typeof openScene.scenes[0].revisionId,
        },
        {
          id: "sc-open",
          status: "ok",
          type: "diagram",
          title: "The open architecture",
          documentId: openDiagram,
          revisionId: "string",
          publicationId: openPublication,
          revisionKind: "publication",
        },
      );
      const json = JSON.stringify(model);
      for (const leak of [
        SECRET_TITLE,
        secretDiagram,
        "Secret platform",
        "Only the platform team",
      ])
        assert.ok(!json.includes(leak), leak);
    },
  );

  await t.test(
    "Alice, who may read the secret diagram, sees the same scene with its title",
    async () => {
      const model = await references(alice);
      validateManagedModel("DocumentReferences", model);
      const [section, secretScene] = model.embeds;
      assert.deepEqual(keys(section), [
        ["s-open", "ok"],
        ["sc-open", "ok"],
        ["sc-secret", "ok"],
        ["s-close", "ok"],
      ]);
      assert.equal(secretScene.scenes[0].title, SECRET_TITLE);
      assert.equal(secretScene.scenes[0].documentId, secretDiagram);
    },
  );

  await t.test(
    "the published document reads the same for Bob through its publication",
    async () => {
      const published = await publish(bobsDoc, bob);
      const model = await resolution.publicationReferences({
        actor: bob,
        publicationId: published,
        view: "live",
      });
      validateManagedModel("DocumentReferences", model);
      assert.deepEqual(model.embeds[0].scenes[2], placeholder);
      assert.deepEqual(model.embeds[1].scenes, [placeholder]);
      assert.ok(!JSON.stringify(model).includes(SECRET_TITLE));
    },
  );

  await t.test(
    "a trashed diagram is the withdrawn placeholder, and a restricted one stays restricted (milestone 5)",
    async () => {
      for (const documentId of [openDiagram, secretDiagram])
        await deletion.deleteDocument({
          actor: alice,
          documentId,
          ifMatch: etagOf(await record(documentId)),
          requestId: randomUUID(),
        });
      const OPEN_FALLBACK = "The open architecture as a picture";
      const model = await references(bob);
      assert.deepEqual(
        validateManagedModel("DocumentReferences", model),
        model,
      );
      const [section, secretScene, openScene] = model.embeds;
      assert.deepEqual(keys(section), [
        ["s-open", "ok"],
        ["sc-open", "withdrawn"],
        ["sc-secret", "restricted"],
        ["s-close", "ok"],
      ]);
      const withdrawn = {
        id: "sc-open",
        status: "withdrawn",
        fallback: OPEN_FALLBACK,
      };
      assert.deepEqual(section.scenes[1], withdrawn);
      assert.deepEqual(openScene.scenes, [withdrawn]);
      assert.deepEqual(section.scenes[2], placeholder);
      assert.deepEqual(secretScene.scenes, [placeholder]);
      const json = JSON.stringify(model);
      for (const leak of [
        '"title":"The open architecture"',
        openDiagram,
        openPublication,
        "Open platform",
        SECRET_TITLE,
        secretDiagram,
        "Secret platform",
      ])
        assert.ok(!json.includes(leak), leak);
      // Alice could read the secret diagram: for her it is withdrawn, not restricted.
      const own = await references(alice);
      validateManagedModel("DocumentReferences", own);
      assert.deepEqual(keys(own.embeds[0]), [
        ["s-open", "ok"],
        ["sc-open", "withdrawn"],
        ["sc-secret", "withdrawn"],
        ["s-close", "ok"],
      ]);
      assert.deepEqual(own.embeds[1].scenes, [
        { id: "sc-secret", status: "withdrawn", fallback: SECRET_FALLBACK },
      ]);
      assert.ok(!JSON.stringify(own).includes(SECRET_TITLE));
    },
  );

  // Criterion 5: slide-body embeds between real stories (RS-18 template contract section 8).
  /** A story source whose slides are `[id, embed lines]`, each with text of its own. */
  const slidesStory = (title, slides) =>
    `---\nkind: customer-pitch\ntemplate: corporate\ncustomer: Fixture\ntitle: ${title}\n---\n` +
    slides
      .map(
        ([id, embeds]) =>
          `\n--- {#${id}}\n# ${title}\n\nThe ${id} slide.\n${embeds.map((line) => `\n${line}\n`).join("")}`,
      )
      .join("");
  /**
   * A shared story of `actor` in `folderId`: its first revision written directly (no create
   * service for the kind until DG-227), `text` then saved through the save path.
   */
  const newStory = async (actor, folderId, title, text) => {
    const id = await store.transaction(async (tx) => {
      const created = await tx.documents.createWithRevision({
        folderId,
        ownerId: actor.id,
        title,
        kind: "story",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(slidesStory(title, [["s-first", []]])),
          actorId: actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: actor.id,
          action: "story-parts.fixture",
          requestId: randomUUID(),
        },
      });
      return created.document?.id ?? created.id;
    });
    await save(actor, id, text);
    return id;
  };
  /** The references-stage diagnostics stored on `documentId`'s head revision, and its validity. */
  const headFindings = async (documentId) => {
    const { headRevisionId } = await record(documentId);
    const revision = await store.read((tx) => tx.revisions.get(headRevisionId));
    return {
      valid: revision.valid,
      references: revision.diagnostics.filter((d) => d.stage === "references"),
    };
  };
  /**
   * The stored finding for the one embed of `text`: its scoped message, and since DG-225 the
   * offsets of the embed's `::slide{ref=…}` line in the saved text (the compiler places a
   * reference at its line's first column, so the range runs to the line's end).
   */
  const finding = (code, severity, text) => {
    const start = text.indexOf("::slide{ref=");
    assert.ok(start !== -1 && text.indexOf("::slide{ref=", start + 1) === -1);
    return {
      severity,
      message:
        severity === "error"
          ? "The selected content failed validation."
          : "The selected content has a validation warning.",
      stage: "references",
      code,
      range: [start, text.indexOf("\n", start)],
    };
  };
  const rejectsWith = async (promise, code) => {
    let caught;
    await assert.rejects(promise, (error) => {
      assert.equal(error.code, code, `${error.name}:${error.code}`);
      caught = error;
      return true;
    });
    return caught;
  };

  await t.test(
    "a slide of a draft-only story is an L-301 warning on save and refuses the approval until it is published",
    async () => {
      const draftStory = await newStory(
        alice,
        library.id,
        "Draft deck",
        slidesStory("Draft deck", [["s-d1", []]]),
      );
      assert.equal((await record(draftStory)).publicationId ?? null, null);
      const embeddingText = slidesStory("Embedding deck", [
        ["s-e1", [`::slide{ref=ws/${draftStory} n=1}`]],
      ]);
      const embedding = await newStory(
        alice,
        library.id,
        "Embedding deck",
        embeddingText,
      );
      assert.deepEqual(await headFindings(embedding), {
        valid: true,
        references: [finding("L-301", "warning", embeddingText)],
      });

      const d = await record(embedding);
      const proposal = await review.submit({
        actor: alice,
        input: {
          targetDocumentId: embedding,
          submittedDocumentId: embedding,
          submittedRevisionId: d.headRevisionId,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      const approve = async () =>
        review.approve({
          actor: dave,
          proposalId: proposal.id,
          input: {
            expectedPublicationId: null,
            submittedRevisionId: d.headRevisionId,
            comment: "Approved.",
          },
          ifMatch: (
            await review.proposal({ actor: dave, proposalId: proposal.id })
          ).etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        });
      const refused = await rejectsWith(approve(), "dependency-unpublished");
      assert.equal(refused.reference, `ws/${draftStory}`);
      const answer = publicError(writeError(refused));
      assert.equal(answer.status, 409);
      assert.match(answer.message, new RegExp(`ws/${draftStory}`));
      assert.equal((await record(embedding)).publicationId ?? null, null);

      // Once the embedded story is published, the same proposal is approved.
      await publish(draftStory);
      await approve();
      assert.ok((await record(embedding)).publicationId, "published");
    },
  );

  await t.test(
    "a circular slide embed refuses the second save with L-302",
    async () => {
      const first = await newStory(
        alice,
        library.id,
        "Deck A",
        slidesStory("Deck A", [["s-a1", []]]),
      );
      const secondText = slidesStory("Deck B", [
        ["s-b1", [`::slide{ref=ws/${first} n=1}`]],
      ]);
      const second = await newStory(alice, library.id, "Deck B", secondText);
      // B embeds a draft: a warning only, the save went through.
      assert.deepEqual(await headFindings(second), {
        valid: true,
        references: [finding("L-301", "warning", secondText)],
      });
      const before = (await record(first)).headRevisionId;
      await rejectsWith(
        save(
          alice,
          first,
          slidesStory("Deck A", [["s-a1", [`::slide{ref=ws/${second} n=1}`]]]),
        ),
        "invalid-content",
      );
      assert.equal((await record(first)).headRevisionId, before);
      // Embedding B's slide from another slide of A's that B does not embed is no cycle.
      const firstText = slidesStory("Deck A", [
        ["s-a1", []],
        ["s-a2", [`::slide{ref=ws/${second} n=1}`]],
      ]);
      await save(alice, first, firstText);
      // B is still a draft (its approval waits on A): a warning, no L-302.
      assert.deepEqual(await headFindings(first), {
        valid: true,
        references: [finding("L-301", "warning", firstText)],
      });
    },
  );

  await t.test(
    "a slide of a trashed published story is an L-303 warning on save",
    async () => {
      const gone = await newStory(
        alice,
        library.id,
        "Old deck",
        slidesStory("Old deck", [["s-o1", []]]),
      );
      await publish(gone);
      await deletion.deleteDocument({
        actor: alice,
        documentId: gone,
        ifMatch: etagOf(await record(gone)),
        requestId: randomUUID(),
      });
      const reuseText = slidesStory("Reuse deck", [
        ["s-r1", [`::slide{ref=ws/${gone} n=1}`]],
      ]);
      const embedding = await newStory(
        alice,
        library.id,
        "Reuse deck",
        reuseText,
      );
      assert.deepEqual(await headFindings(embedding), {
        valid: true,
        references: [finding("L-303", "warning", reuseText)],
      });
    },
  );

  await t.test(
    "a story its saver may not read is the same L-301 warning as an unknown one, with no title kept",
    async () => {
      const HIDDEN_TITLE = "The hidden roadmap deck";
      const hidden = await newStory(
        alice,
        secret.id,
        HIDDEN_TITLE,
        slidesStory(HIDDEN_TITLE, [["s-h1", []]]),
      );
      await publish(hidden);
      const unreadableText = slidesStory("Bob's deck", [
        ["s-x1", [`::slide{ref=ws/${hidden} n=1}`]],
      ]);
      const unreadable = await newStory(
        bob,
        team.id,
        "Bob's deck",
        unreadableText,
      );
      const unknownText = slidesStory("Bob's other deck", [
        ["s-x1", [`::slide{ref=ws/${randomUUID()} n=1}`]],
      ]);
      const unknown = await newStory(
        bob,
        team.id,
        "Bob's other deck",
        unknownText,
      );
      const seen = await headFindings(unreadable);
      assert.deepEqual(seen, {
        valid: true,
        references: [finding("L-301", "warning", unreadableText)],
      });
      // The same finding as for an unknown story: only the place differs, as the titles do.
      const unknownSeen = await headFindings(unknown);
      assert.deepEqual(unknownSeen, {
        valid: true,
        references: [finding("L-301", "warning", unknownText)],
      });
      const placeless = ({ valid, references }) => ({
        valid,
        references: references.map(({ range: _range, ...rest }) => rest),
      });
      assert.deepEqual(placeless(unknownSeen), placeless(seen));
      const { headRevisionId } = await record(unreadable);
      const stored = await store.read((tx) => tx.revisions.get(headRevisionId));
      assert.ok(!JSON.stringify(stored.diagnostics).includes(HIDDEN_TITLE));
      // Alice, who may read it, embeds the same published story with no finding.
      const own = await newStory(
        alice,
        team.id,
        "Alice's deck",
        slidesStory("Alice's deck", [
          ["s-y1", [`::slide{ref=ws/${hidden} n=1}`]],
        ]),
      );
      assert.deepEqual(await headFindings(own), {
        valid: true,
        references: [],
      });
    },
  );
});
