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
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { STORY_SELF_MESSAGE } from "../../server/managed/story-references.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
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
 * DG-294 P2 (save side) on PostgreSQL: the section instance tree at save and approval, over the
 * linked sources' current publications as the saver (or approver) reads them
 * (source-selection.mjs `storySections`). An empty required input keeps the draft with an L-502
 * warning and refuses the approval (`story-sections-refused`, criterion 4); nesting past the
 * budget and a direct or indirect link cycle refuse a shared save, the cycle with its path for
 * an author who reads every link and as "a cycle through a part you cannot read" for anyone
 * else; a self-link is reported once (criterion 6); a reader cannot save a consumer or a source
 * (criterion 13). Every revision after a story's first goes through the save path and every
 * publication through the review service.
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

test("shared sections are checked at save and approval: inputs, depth, cycles and who may save, on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_sections_${randomUUID().replaceAll("-", "")}`;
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
          action: "story-sections.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created.document?.id ?? created.id;
  };

  /** A story whose owned section `sectionId` holds scene `sceneId`, then one shared section. */
  const loop = (title, sectionId, sceneId, link = null, linkId = "in-link") =>
    valid(`---
kind: customer-pitch
template: corporate
title: "${title}"
story:
  sections:
    - title: "${title}"
      id: ${sectionId}
      scenes: [${sceneId}${link ? `, ${linkId}` : ""}]
      exits: [done]
${
  link
    ? `    - link: ${link}
      id: ${linkId}
      title: "Linked ${title}"
      exits: {}
`
    : ""
}  routes:
    - title: "All"
      id: rt-all
      default: true
      stops: [${sectionId}]
---

--- {#${sceneId}}
# ${title}
`);
  const revision = (id) => store.read((tx) => tx.revisions.get(id));
  const refusal = async (promise, codes = ["invalid-content"]) =>
    (await rejectsWith(promise, codes)).diagnostics ?? [];
  const messages = (diagnostics, code) =>
    diagnostics.filter((d) => d.code === code).map((d) => d.message);

  // Criterion 4: Alice's brief section (required text input `customer`) is published in the
  // Library; Bob's host in Team instantiates it without the input.
  const brief = await story(
    library.id,
    "Brief",
    valid(fixture("sections/brief.md")),
  );
  await publish(brief);
  const incomplete =
    "Section instance in-acme is incomplete: input customer (“Customer name”) is required and empty.";
  const host = await story(
    team.id,
    "Host",
    loop("Host", "se-host", "s-host"),
    bob,
  );
  const hostText = valid(`---
kind: customer-pitch
template: corporate
title: "Brief host"
story:
  sections:
    - link: ws/${brief}#se-brief
      id: in-acme
      title: "Acme brief"
      exits:
        done: s-close
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, in-acme, s-close]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
`);
  await t.test(
    "a draft with an empty required input saves, marked incomplete; its approval is refused naming the field",
    async () => {
      const saved = await revision(await save(bob, host, hostText));
      assert.equal(saved.valid, true);
      assert.deepEqual(
        saved.diagnostics
          .filter((d) => d.code === "L-502")
          .map((d) => [d.severity, d.message]),
        [["warning", incomplete]],
      );
      const refused = await rejectsWith(approveHead(bob, host), [
        "story-sections-refused",
      ]);
      assert.deepEqual(refused.diagnostics, [
        {
          stage: "story",
          code: "L-502",
          severity: "error",
          path: "",
          message: incomplete,
          // The refusal's own words; the compiler's sentence stays for an MCP client.
          sentence: "“Acme brief” needs a value for Customer name.",
        },
      ]);
      assert.equal((await record(host)).publicationId, null);
    },
  );

  // Criterion 6, depth: four published Library stories, each linking the next one's section.
  const d4 = await story(library.id, "Depth 4", loop("Depth 4", "se-4", "s-4"));
  await publish(d4);
  let next = d4;
  for (const n of [3, 2, 1]) {
    const id = await story(
      library.id,
      `Depth ${n}`,
      loop(
        `Depth ${n}`,
        `se-${n}`,
        `s-${n}`,
        `ws/${next}#se-${n + 1}`,
        `in-${n + 1}`,
      ),
    );
    await publish(id);
    next = id;
  }
  await t.test(
    "nesting past the budget refuses a shared save with the budget message",
    async () => {
      const diagnostics = await refusal(
        save(
          bob,
          host,
          loop("Host", "se-host", "s-host", `ws/${next}#se-1`, "in-1"),
        ),
      );
      assert.deepEqual(messages(diagnostics, "L-314"), [
        "Section instance in-1/in-2/in-3/in-4 is nested 4 levels deep; shared sections nest at most 3 levels.",
      ]);
    },
  );

  // Criterion 6, cycles: Bob's loop story H (Team, published) is linked by Alice's S in Secret,
  // which Bob may not read.
  const h = await story(team.id, "H", loop("H", "se-h", "s-h"), bob);
  await approveHead(bob, h);
  const s = await story(
    secret.id,
    "S",
    loop("S", "se-s", "s-s", `ws/${h}#se-h`, "in-h"),
  );
  await publish(s);
  const closing = loop("H", "se-h", "s-h", `ws/${s}#se-s`, "in-s");
  await t.test(
    "a cycle through a part the saver cannot read names none of it",
    async () => {
      const diagnostics = await refusal(save(bob, h, closing));
      assert.deepEqual(messages(diagnostics, "L-312"), [
        "Section instance in-s forms a cycle through a part you cannot read.",
      ]);
    },
  );
  await t.test(
    "an indirect cycle the saver may read in full is refused with its path",
    async () => {
      const diagnostics = await refusal(save(alice, h, closing));
      assert.deepEqual(messages(diagnostics, "L-312"), [
        `Section instance in-s/in-h links ws/${h}, which is already on its link path: ws/${h} → ws/${s} → ws/${h}.`,
      ]);
    },
  );
  await t.test("a direct self-link is reported once", async () => {
    const diagnostics = await refusal(
      save(bob, h, loop("H", "se-h", "s-h", `ws/${h}#se-h`, "in-self")),
    );
    assert.deepEqual(messages(diagnostics, "L-312"), []);
    assert.equal(
      diagnostics.filter((d) => d.message === STORY_SELF_MESSAGE).length,
      1,
    );
  });

  // Criterion 13: Carol reads Team and the Library and edits neither. A save she may not make is
  // 404 not-found, whatever its content, as for any reader (managed-component-source: "a reader
  // of the consumer folder cannot save at all"), and nothing is written.
  await t.test(
    "a reader can neither insert a section into a consumer nor change a source",
    async () => {
      for (const [documentId, text] of [
        [host, hostText],
        [brief, valid(fixture("sections/brief.md"))],
      ]) {
        const before = await record(documentId);
        const refused = await rejectsWith(save(carol, documentId, text), [
          "not-found",
        ]);
        const answer = publicError(writeError(refused));
        assert.equal(answer.status, 404);
        assert.equal(answer.code, "not-found");
        const after = await record(documentId);
        assert.equal(after.headRevisionId, before.headRevisionId);
        assert.equal(after.publicationId, before.publicationId);
      }
      // Nor can she publish the source's boundary: proposing its current head, a revision she
      // did not write, is refused invalid-input (review-services.mjs submitFacts) and the
      // source keeps its publication.
      const source = await record(brief);
      await rejectsWith(
        review.submit({
          actor: carol,
          input: {
            targetDocumentId: brief,
            submittedDocumentId: brief,
            submittedRevisionId: source.headRevisionId,
            expectedPublicationId: source.publicationId ?? null,
            summary: "Share it.",
          },
          requestId: randomUUID(),
        }),
        ["invalid-input"],
      );
      const kept = await record(brief);
      assert.equal(kept.publicationId, source.publicationId);
      assert.equal(kept.headRevisionId, source.headRevisionId);
    },
  );
});
