import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createEventServices } from "../../server/managed/event-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  readStarterDesigns,
  seedStarterDesigns,
} from "../../server/managed/starter-seed.mjs";
import {
  DESIGN_DEFAULT_AUDIT_ACTION,
  createDesignDefaultServices,
} from "../../server/managed/design-default-services.mjs";
import {
  loadVisitedIndex,
  resolveSubject,
} from "../../server/managed/design-resolution.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-325: "Set as default" on PostgreSQL. On a tenant whose release designs are seeded (theme
 * corporate, document designs plain and whitepaper, plain the default), an administrator makes
 * whitepaper the default document design: one appended design_defaults row and one audit, the
 * Design area's `defaults` and theme resolution follow it, and naming it again writes nothing.
 * A design owner of the Document designs section and a reader are refused (not-found) and write
 * nothing; a name no published design has, also a draft's, is `design-not-published`. So is a
 * published design of any kind outside the Design area; one anywhere below a section is chosen.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const HOUR_MS = 60 * 60 * 1000;

test("DG-325: an administrator sets a design default; owners and readers cannot", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_design_defaults_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-design-defaults-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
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
  const erin = await employee("Erin", [adminGroup]),
    bob = await employee("Bob"),
    chris = await employee("Chris");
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
  const content = createContentServices({ ...settings, administratorEvidence });
  const reads = createManagedReadServices(settings);
  const history = createHistoryServices(settings);
  const defaults = createDesignDefaultServices({
    ...settings,
    administratorEvidence,
  });
  const requestId = () => `design-defaults-test-${randomUUID()}`;

  // The release designs, seeded as the starter run does.
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: erin,
    designs,
  });
  const published = Object.fromEntries(
    (
      await db.query(
        "SELECT d.id,d.title,d.folder_id FROM documents d WHERE d.kind='document-design' AND d.publication_id IS NOT NULL",
      )
    ).rows.map((row) => [row.title, row]),
  );
  const documentsSection = published.Plain.folder_id;

  // Bob is a named design owner of the Document designs section.
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.objectId,
  });
  await folders.setGrants({
    actor: erin,
    folderId: documentsSection,
    input: {
      accessMode: "inherited",
      owners: [selection(erin), selection(bob)],
      grants: [erin, bob].map((who) => ({
        principal: selection(who),
        role: "folder-owner",
      })),
    },
    ifMatch: (await reads.folder({ actor: erin, folderId: documentsSection }))
      .etag,
    requestId: requestId(),
  });
  // A draft document design named brochure, never published.
  await content.createDesign({
    actor: bob,
    folderId: documentsSection,
    kind: "document-design",
    title: "Brochure",
    manifest: designs.files[2].yaml.replace(
      /^design: whitepaper$/m,
      "design: brochure",
    ),
    requestId: requestId(),
  });

  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM design_defaults)::int AS defaults,(SELECT count(*) FROM audit WHERE action=$1)::int AS audits",
        [DESIGN_DEFAULT_AUDIT_ACTION],
      )
    ).rows[0];
  const set = (who, input) =>
    defaults.setDefault({ actor: who, input, requestId: requestId() });
  const area = async (who) =>
    (await reads.designArea({ actor: who, position: null, limit: 50 }))
      .defaults;
  const documentDefault = async () =>
    store.read(async (tx) => {
      const loaded = await loadVisitedIndex(tx, {
        readable: async () => true,
        tenantId,
        subjects: [{ kind: "doc", data: {} }],
      });
      return {
        name: loaded.defaults.documentDesign,
        resolved: await resolveSubject(
          { kind: "doc", data: {}, records: null },
          loaded,
          {
            view: "live",
          },
        ),
      };
    });

  // DG-339: the design.changed notices committed after `from`, by document.
  const outboxHead = async () =>
    (
      await db.query(
        "SELECT coalesce(max(sequence),0)::text AS s FROM event_outbox",
      )
    ).rows[0].s;
  const designNotices = async (from) =>
    (
      await db.query(
        "SELECT resource_id FROM event_outbox WHERE type='design.changed' AND sequence>$1 ORDER BY sequence",
        [from],
      )
    ).rows.map((r) => r.resource_id);
  const noticesFrom = await outboxHead();

  const before = await counts();
  assert.equal((await area(chris))["document-design"], published.Plain.id);
  assert.equal((await documentDefault()).name, "plain");

  // A section owner and a reader are refused, as for every administration action, and write
  // nothing.
  for (const who of [bob, chris])
    await assert.rejects(
      set(who, { kind: "document-design", name: "whitepaper" }),
      { code: "not-found" },
    );
  assert.deepEqual(await counts(), before);

  // A name without a published design of that kind is refused: a draft's, an unknown one, and
  // a published design of another kind.
  for (const input of [
    { kind: "document-design", name: "brochure" },
    { kind: "document-design", name: "nothing-here" },
    { kind: "theme", name: "whitepaper" },
  ])
    await assert.rejects(set(erin, input), { code: "design-not-published" });
  // Malformed requests never reach the store.
  for (const input of [
    { kind: "diagram", name: "whitepaper" },
    { kind: "document-design", name: "Whitepaper" },
    { kind: "document-design", name: "whitepaper", extra: true },
  ])
    await assert.rejects(set(erin, input), { code: "invalid-input" });
  assert.deepEqual(await counts(), before);
  assert.deepEqual(
    await designNotices(noticesFrom),
    [],
    "refusals say nothing",
  );

  // The administrator makes whitepaper the default: one row, one audit, and the area and
  // resolution follow it.
  const changed = await set(erin, {
    kind: "document-design",
    name: "whitepaper",
  });
  assert.equal(changed["document-design"], published.Whitepaper.id);
  assert.deepEqual(await counts(), {
    defaults: before.defaults + 1,
    audits: before.audits + 1,
  });
  assert.deepEqual(await area(chris), changed);
  const followed = await documentDefault();
  assert.equal(followed.name, "whitepaper");
  assert.ok(followed.resolved.defaults.includes("document-design"));
  const row = (
    await db.query(
      "SELECT kind,document_id,actor_id FROM design_defaults ORDER BY created_at DESC,id DESC LIMIT 1",
    )
  ).rows[0];
  assert.deepEqual(row, {
    kind: "document-design",
    document_id: published.Whitepaper.id,
    actor_id: erin.id,
  });

  assert.deepEqual(
    await designNotices(noticesFrom),
    [published.Whitepaper.id],
    "a new default names the design it chose",
  );

  // Naming the current default again changes nothing.
  assert.deepEqual(
    await set(erin, { kind: "document-design", name: "whitepaper" }),
    changed,
  );
  assert.deepEqual(await designNotices(noticesFrom), [published.Whitepaper.id]);
  assert.deepEqual(await counts(), {
    defaults: before.defaults + 1,
    audits: before.audits + 1,
  });
  // And back to plain: append-only, the newest row wins.
  await set(erin, { kind: "document-design", name: "plain" });
  assert.equal((await area(bob))["document-design"], published.Plain.id);
  assert.equal((await documentDefault()).name, "plain");

  // DG-339 carry-over: trashing the default design hands the default to the
  // newest earlier one whose document is live (whitepaper), and restoring it
  // hands it back, without a new design_defaults row. Each tells the readers
  // once, naming the design that is now the default.
  const deletion = createDeletionServices({
    ...settings,
    administratorEvidence,
  });
  const version = async (id) =>
    (await db.query("SELECT version FROM documents WHERE id=$1", [id])).rows[0]
      .version;
  const defaultsBefore = (await counts()).defaults;
  let trashMark = await outboxHead();
  await deletion.deleteDocument({
    actor: erin,
    documentId: published.Plain.id,
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: published.Plain.id,
      version: await version(published.Plain.id),
    }),
    requestId: requestId(),
  });
  assert.equal((await area(chris))["document-design"], published.Whitepaper.id);
  assert.equal((await documentDefault()).name, "whitepaper");
  assert.deepEqual(
    await designNotices(trashMark),
    [published.Whitepaper.id],
    "trashing the default names the design that took over",
  );
  trashMark = await outboxHead();
  await deletion.restoreDeleted({
    actor: erin,
    documentId: published.Plain.id,
    input: {},
    ifMatch: (
      await deletion.deletedDocument({
        actor: erin,
        documentId: published.Plain.id,
      })
    ).etag,
    requestId: requestId(),
  });
  assert.equal((await area(chris))["document-design"], published.Plain.id);
  assert.equal((await documentDefault()).name, "plain");
  assert.deepEqual(
    await designNotices(trashMark),
    [published.Plain.id],
    "restoring the default names it again",
  );
  // Trashing and restoring a design that is not the default says nothing.
  trashMark = await outboxHead();
  await deletion.deleteDocument({
    actor: erin,
    documentId: published.Whitepaper.id,
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: published.Whitepaper.id,
      version: await version(published.Whitepaper.id),
    }),
    requestId: requestId(),
  });
  await deletion.restoreDeleted({
    actor: erin,
    documentId: published.Whitepaper.id,
    input: {},
    ifMatch: (
      await deletion.deletedDocument({
        actor: erin,
        documentId: published.Whitepaper.id,
      })
    ).etag,
    requestId: requestId(),
  });
  assert.deepEqual(await designNotices(trashMark), []);
  assert.equal((await documentDefault()).name, "plain");
  assert.equal((await counts()).defaults, defaultsBefore);

  const review = createReviewServices({ ...settings, administratorEvidence });
  const events = createEventServices({ ...settings, administratorEvidence });
  async function publish(doc) {
    const proposal = await review.submit({
      actor: erin,
      input: {
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: doc.headRevisionId,
        expectedPublicationId: null,
        summary: "Test.",
      },
      requestId: requestId(),
    });
    const current = await review.proposal({
      actor: erin,
      proposalId: proposal.id,
    });
    const mark = await outboxHead();
    await review.approve({
      actor: erin,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: doc.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: current.etag,
      idempotencyKey: randomUUID(),
      requestId: requestId(),
    });
    // DG-339: publishing a design commits no design.changed notice; only a
    // new default does. An in-place approval commits only the
    // publication.created for the design (no document.changed either), and
    // that notice reaches the publication's readers (owner decision
    // 2026-11-12): Chris, who holds no grant in the Design area, reads it.
    assert.deepEqual(await designNotices(mark), []);
    assert.deepEqual(
      (
        await db.query(
          "SELECT type FROM event_outbox WHERE resource_id=$1 AND sequence>$2 AND type IN ('publication.created','document.changed') ORDER BY sequence",
          [doc.id, mark],
        )
      ).rows.map((r) => r.type),
      ["publication.created"],
    );
    assert.deepEqual(
      (
        await events.listVisible({ actor: chris, after: mark, limit: 100 })
      ).items
        .filter((e) => e.resourceId === doc.id)
        .map((e) => e.type),
      ["publication.created"],
      "a reader of the design's publication is told it was published",
    );
    return doc.id;
  }
  const themesSection = (
    await db.query("SELECT id FROM folders WHERE slot='design-themes'")
  ).rows[0].id;
  const storiesSection = (
    await db.query("SELECT id FROM folders WHERE slot='design-stories'")
  ).rows[0].id;
  const manifestNamed = {
    theme: (designName) => {
      const manifest = designs.files
        .find((file) => file.kind === "theme")
        .yaml.replace(/^theme: \S+$/m, `theme: ${designName}`);
      assert.match(manifest, new RegExp(`^theme: ${designName}$`, "m"));
      return manifest;
    },
    "document-design": (designName) =>
      designs.files[2].yaml.replace(
        /^design: whitepaper$/m,
        `design: ${designName}`,
      ),
  };
  const publishedDesign = async (kind, folderId, designName) =>
    publish(
      (
        await content.createDesign({
          actor: erin,
          folderId,
          kind,
          title: designName,
          manifest: manifestNamed[kind](designName),
          requestId: requestId(),
        })
      ).value,
    );

  // A published theme or document design outside the Design area is no default, and refusing it
  // writes nothing. The placement rules keep these kinds out of Public, so the test moves it
  // there through the repository, the way older data could have left it.
  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: requestId(),
  });
  const outside = publicArea.children["public-templates"].id;
  for (const [kind, section, designName] of [
    ["theme", themesSection, "elsewhere-theme"],
    ["document-design", documentsSection, "elsewhere-design"],
  ]) {
    const id = await publishedDesign(kind, section, designName);
    await store.transaction(
      async (tx) => {
        const { version } = await tx.documents.get(id);
        await tx.documents.move({
          id,
          expectedVersion: version,
          folderId: outside,
          audit: { actorId: erin.id, action: "fixture", requestId: "m" },
        });
      },
      { policyMutation: true },
    );
    const unchanged = await counts();
    await assert.rejects(set(erin, { kind, name: designName }), {
      code: "design-not-published",
    });
    assert.deepEqual(await counts(), unchanged);
  }

  // A design directly in a section, or in a folder any depth below it, can be the default.
  const inDocuments = (
    await folders.create({
      actor: erin,
      input: {
        parentId: documentsSection,
        name: "Campaigns",
        accessMode: "inherited",
        owners: [selection(erin)],
        grants: [{ principal: selection(erin), role: "folder-owner" }],
      },
      requestId: requestId(),
    })
  ).value.id;
  const nested = (
    await folders.create({
      actor: erin,
      input: {
        parentId: inDocuments,
        name: "2026",
        accessMode: "inherited",
        owners: [selection(erin)],
        grants: [{ principal: selection(erin), role: "folder-owner" }],
      },
      requestId: requestId(),
    })
  ).value.id;
  for (const [kind, folderId, designName] of [
    ["theme", themesSection, "second-theme"],
    ["document-design", nested, "nested-design"],
  ]) {
    const id = await publishedDesign(kind, folderId, designName);
    const prior = await counts();
    assert.equal((await set(erin, { kind, name: designName }))[kind], id);
    assert.equal((await area(chris))[kind], id);
    assert.deepEqual(await counts(), {
      defaults: prior.defaults + 1,
      audits: prior.audits + 1,
    });
  }

  // A story design follows the same rule. One left in Public templates by an earlier release is
  // no default; one in Story designs is. The test moves the stray there through the repository,
  // as for the other kinds above.
  assert.equal((await area(chris))["story-template"], null);
  const storyManifest = await readFile(
    join(out, "templates/corporate.story-template.yaml"),
    "utf8",
  );
  const publishedStory = async (designName) =>
    publish(
      (
        await content.createTemplate({
          actor: erin,
          folderId: storiesSection,
          title: designName,
          manifest: storyManifest.replace(
            /^template: corporate$/m,
            `template: ${designName}`,
          ),
          requestId: requestId(),
        })
      ).value,
    );
  const strayStory = await publishedStory("elsewhere-story");
  await store.transaction(
    async (tx) => {
      const { version } = await tx.documents.get(strayStory);
      await tx.documents.move({
        id: strayStory,
        expectedVersion: version,
        folderId: outside,
        audit: { actorId: erin.id, action: "fixture", requestId: "m" },
      });
    },
    { policyMutation: true },
  );
  const beforeStray = await counts();
  await assert.rejects(
    set(erin, { kind: "story-template", name: "elsewhere-story" }),
    { code: "design-not-published" },
  );
  assert.deepEqual(await counts(), beforeStray);
  assert.equal((await area(chris))["story-template"], null);

  // DG-329: a story naming no design, through the real store path. This is the case whose fault
  // only a real save shows: remove the line `defaulted: p.presentationTemplate.defaulted,` from
  // `inspect` in server/managed/source-selection.mjs and the save below that follows the default
  // is refused with `invalid-content`, so this test fails there.
  const storyHome = (
    await folders.ensurePersonalRoot({ actor: erin, requestId: requestId() })
  ).value.id;
  const storyWith = (front) =>
    [
      "---",
      "kind: customer-pitch",
      ...front,
      "title: A story",
      "customer: Example",
      "---",
      "",
      "--- {#s-a layout=section}",
      "# A story",
      "",
    ].join("\n");
  const saveStory = (yaml) =>
    content.createStory({
      actor: erin,
      input: { folderId: storyHome, title: `Story ${randomUUID()}`, yaml },
      requestId: requestId(),
    });
  const namingNone = storyWith([]);
  const storyCount = async () =>
    (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
  const beforeNoDefault = await storyCount();
  await assert.rejects(saveStory(namingNone), { code: "invalid-content" });
  assert.equal(await storyCount(), beforeNoDefault);
  const story = await publishedStory("corporate");
  assert.equal(
    (await set(erin, { kind: "story-template", name: "corporate" }))[
      "story-template"
    ],
    story,
  );
  assert.equal((await area(chris))["story-template"], story);

  // With a default the same text saves, compiled against it, and its text still names none: the
  // default is not written into the story, so a later default change is followed.
  const followsDefault = (await saveStory(namingNone)).value;
  const followsHead = await history.revision({
    actor: erin,
    documentId: followsDefault.id,
    revisionId: followsDefault.headRevisionId,
  });
  assert.equal(followsHead.yaml, namingNone);
  assert.doesNotMatch(followsHead.yaml, /^template:/m);
  // It really is compiled against the default, not waved through: a layout the default does not
  // have is refused.
  await assert.rejects(
    saveStory(namingNone.replace("layout=section", "layout=no-such-layout")),
    { code: "invalid-content" },
  );
  // A story naming the design behaves as before; one naming a design that does not exist is
  // refused, not moved onto the default.
  const namesIt = (await saveStory(storyWith(["template: corporate"]))).value;
  assert.equal(namesIt.kind, "story");
  await assert.rejects(saveStory(storyWith(["template: no-such-design"])), {
    code: "invalid-content",
  });

  // The current default of its kind cannot leave the Design area, through the real move services
  // (preview, then commit) by a section owner to their own Personal area.
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const previewMove = (actor, kind, resourceId, destinationFolderId) =>
    moves.preview({
      actor,
      kind,
      resourceId,
      destinationFolderId,
      requestId: requestId(),
    });
  const commitMove = (
    actor,
    kind,
    resourceId,
    preview,
    acknowledgeExposure = false,
  ) =>
    moves.commit({
      actor,
      kind,
      resourceId,
      ifMatch: preview.sourceEtag,
      requestId: requestId(),
      input: {
        previewId: preview.id,
        destinationFolderId: preview.destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure,
      },
    });
  const move = async (actor, kind, resourceId, destinationFolderId) =>
    commitMove(
      actor,
      kind,
      resourceId,
      await previewMove(actor, kind, resourceId, destinationFolderId),
    );
  const homeOf = async (who) =>
    (await folders.ensurePersonalRoot({ actor: who, requestId: requestId() }))
      .value.id;
  const placeOf = async (id) =>
    (
      await db.query("SELECT folder_id,version FROM documents WHERE id=$1", [
        id,
      ])
    ).rows[0];
  const bobsHome = await homeOf(bob);
  const inUse = { code: "design-default-in-use" };

  const current = await publishedDesign(
    "document-design",
    documentsSection,
    "move-current",
  );
  const free = await publishedDesign(
    "document-design",
    documentsSection,
    "move-free",
  );
  const next = await publishedDesign(
    "document-design",
    documentsSection,
    "move-next",
  );
  await set(erin, { kind: "document-design", name: "move-current" });

  // Refused, and nothing moves.
  const atStart = await placeOf(current);
  await assert.rejects(previewMove(bob, "document", current, bobsHome), inUse);
  assert.deepEqual(await placeOf(current), atStart);

  // A move inside the area is allowed, and the default stays. Erin opened the area, so her grant
  // on the section names no design owner; on Campaigns she is a co-owner in her own right, and
  // stays one without being an administrator. She gains that by the move, so Bob is asked.
  const inside = await previewMove(bob, "document", current, inDocuments);
  assert.equal(inside.broadensAccess, true);
  assert.equal(inside.blockedRestrictedHistory, false);
  assert.ok(!Object.hasOwn(inside, "opensDrafts"), "it has no draft");
  await assert.rejects(commitMove(bob, "document", current, inside), {
    code: "conflict",
  });
  assert.deepEqual(await placeOf(current), atStart);
  await commitMove(bob, "document", current, inside, true);
  assert.equal((await placeOf(current)).folder_id, inDocuments);
  assert.equal((await area(chris))["document-design"], current);

  // The same move of a design with a version another person has not published is refused, also
  // when Bob accepts that somebody gains access: nothing moves. Erin can move it herself, for she
  // owns both places as the administrator she is.
  const unpublished = (
    await content.createDesign({
      actor: erin,
      folderId: documentsSection,
      kind: "document-design",
      title: "move-unpublished",
      manifest: manifestNamed["document-design"]("move-unpublished"),
      requestId: requestId(),
    })
  ).value.id;
  const unmoved = await placeOf(unpublished);
  const blocked = await previewMove(bob, "document", unpublished, inDocuments);
  assert.equal(blocked.blockedRestrictedHistory, true);
  for (const acknowledged of [false, true])
    await assert.rejects(
      commitMove(bob, "document", unpublished, blocked, acknowledged),
      { code: "conflict" },
    );
  assert.deepEqual(await placeOf(unpublished), unmoved);
  await move(erin, "document", unpublished, inDocuments);
  assert.equal((await placeOf(unpublished)).folder_id, inDocuments);
  await move(erin, "document", unpublished, documentsSection);

  // A folder holding the default is refused the same way.
  await assert.rejects(
    previewMove(bob, "folder", inDocuments, bobsHome),
    inUse,
  );
  assert.equal((await placeOf(current)).folder_id, inDocuments);

  // So is a folder holding it further down, and the subfolder itself.
  await move(bob, "document", current, nested);
  await assert.rejects(
    previewMove(bob, "folder", inDocuments, bobsHome),
    inUse,
  );
  await assert.rejects(previewMove(bob, "folder", nested, bobsHome), inUse);
  assert.equal((await placeOf(current)).folder_id, nested);
  assert.equal((await area(chris))["document-design"], current);
  await move(bob, "document", current, inDocuments);

  // A design that is not the default moves freely.
  await move(bob, "document", free, bobsHome);
  assert.equal((await placeOf(free)).folder_id, bobsHome);

  // The commit checks again: a design that became the default after its preview stays.
  const stale = await previewMove(bob, "document", next, bobsHome);
  await set(erin, { kind: "document-design", name: "move-next" });
  const beforeCommit = await placeOf(next);
  await assert.rejects(commitMove(bob, "document", next, stale), inUse);
  assert.deepEqual(await placeOf(next), beforeCommit);

  // Once another design is the default, the old one moves freely.
  await move(bob, "document", current, bobsHome);
  assert.equal((await placeOf(current)).folder_id, bobsHome);
  assert.equal((await area(chris))["document-design"], next);

  // Themes and story designs fall under the same rule, also for an administrator.
  const erinsHome = await homeOf(erin);
  const areaTheme = await publishedDesign(
    "theme",
    themesSection,
    "move-current-theme",
  );
  await set(erin, { kind: "theme", name: "move-current-theme" });
  await assert.rejects(
    previewMove(erin, "document", areaTheme, erinsHome),
    inUse,
  );
  const areaStory = await publish(
    (
      await content.createTemplate({
        actor: erin,
        folderId: storiesSection,
        title: "move-current-story",
        manifest: (
          await readFile(
            join(out, "templates/corporate.story-template.yaml"),
            "utf8",
          )
        ).replace(/^template: corporate$/m, "template: move-current-story"),
        requestId: requestId(),
      })
    ).value,
  );
  await set(erin, { kind: "story-template", name: "move-current-story" });
  assert.equal((await area(chris))["story-template"], areaStory);
  await assert.rejects(
    previewMove(erin, "document", areaStory, erinsHome),
    inUse,
  );

  // A design in the Trash is no default, so its folder may leave the area with it (DG-673). Its
  // `design_defaults` row is still the newest, so restoring it out there must not make it the
  // default again: the default is a design of the Design area.
  const standing = (await area(chris))["document-design"];
  const campaign = (
    await folders.create({
      actor: erin,
      input: {
        parentId: documentsSection,
        name: "Leaves with its Trash",
        accessMode: "inherited",
        owners: [selection(erin)],
        grants: [{ principal: selection(erin), role: "folder-owner" }],
      },
      requestId: requestId(),
    })
  ).value.id;
  const former = await publishedDesign(
    "document-design",
    campaign,
    "trashed-former",
  );
  await set(erin, { kind: "document-design", name: "trashed-former" });
  await deletion.deleteDocument({
    actor: erin,
    documentId: former,
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: former,
      version: await version(former),
    }),
    requestId: requestId(),
  });
  assert.equal((await area(erin))["document-design"], standing);
  await move(erin, "folder", campaign, erinsHome);
  await deletion.restoreDeleted({
    actor: erin,
    documentId: former,
    input: {},
    ifMatch: (
      await deletion.deletedDocument({ actor: erin, documentId: former })
    ).etag,
    requestId: requestId(),
  });
  assert.equal((await placeOf(former)).folder_id, campaign);
  assert.equal(
    (await area(erin))["document-design"],
    standing,
    "a design restored outside the Design area is not the default",
  );

  // DG-682: the same rule from every side. Into the area a design meets more readers, which the
  // mover acknowledges.
  const moveIn = async (actor, kind, resourceId, destinationFolderId) =>
    commitMove(
      actor,
      kind,
      resourceId,
      await previewMove(actor, kind, resourceId, destinationFolderId),
      true,
    );
  const trash = async (documentId) =>
    deletion.deleteDocument({
      actor: erin,
      documentId,
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: await version(documentId),
      }),
      requestId: requestId(),
    });
  const restore = async (documentId) =>
    deletion.restoreDeleted({
      actor: erin,
      documentId,
      input: {},
      ifMatch: (await deletion.deletedDocument({ actor: erin, documentId }))
        .etag,
      requestId: requestId(),
    });
  const newFolder = async (parentId, name) =>
    (
      await folders.create({
        actor: erin,
        input: {
          parentId,
          name,
          accessMode: "inherited",
          owners: [selection(erin)],
          grants: [{ principal: selection(erin), role: "folder-owner" }],
        },
        requestId: requestId(),
      })
    ).value.id;
  // Straight through the repository: data as an earlier release could leave it, and no notice.
  const putInto = (id, folderId) =>
    store.transaction(
      async (tx) => {
        const { version: expectedVersion } = await tx.documents.get(id);
        await tx.documents.move({
          id,
          expectedVersion,
          folderId,
          audit: { actorId: erin.id, action: "fixture", requestId: "m" },
        });
      },
      { policyMutation: true },
    );
  let mark = await outboxHead();
  /** Who is the default, for a reader, for content and in the notices since the last look. */
  const defaultIs = async (documentId, notices, why) => {
    assert.equal((await area(chris))["document-design"], documentId, why);
    assert.equal(
      (await store.read((tx) => tx.designRecords.defaults(tenantId)))[
        "document-design"
      ],
      documentId,
      why,
    );
    assert.deepEqual(await designNotices(mark), notices, why);
    mark = await outboxHead();
  };
  const rowsBefore = (await counts()).defaults;

  // Its folder moved back: the design counts again, without a new row.
  await moveIn(erin, "folder", campaign, documentsSection);
  await defaultIs(former, [former], "a folder brings the default back");
  assert.equal((await documentDefault()).name, "trashed-former");
  assert.equal((await counts()).defaults, rowsBefore);

  // An old default moved out and the current one trashed: the newest earlier default inside the
  // area applies, not the one outside.
  const earlier = await publishedDesign(
    "document-design",
    documentsSection,
    "earlier-inside",
  );
  for (const name of ["earlier-inside", "trashed-former", "move-next"])
    await set(erin, { kind: "document-design", name });
  mark = await outboxHead();
  await move(erin, "folder", campaign, erinsHome);
  await defaultIs(next, [], "a move of a design that is no default");
  await trash(next);
  await defaultIs(earlier, [earlier], "the newest earlier default inside");
  assert.equal((await documentDefault()).name, "earlier-inside");

  // Moving an older default into the area changes nothing and says nothing.
  await moveIn(bob, "document", current, documentsSection);
  await defaultIs(earlier, [], "an older default moved in");

  // Data already in that state: the newest default lies outside, put there by no move of today.
  await putInto(earlier, erinsHome);
  await defaultIs(current, [], "the state an earlier release left");
  // One design moved back counts again; then the folder with a newer choice.
  await moveIn(erin, "document", earlier, documentsSection);
  await defaultIs(earlier, [earlier], "the design moved back");
  await moveIn(erin, "folder", campaign, documentsSection);
  await defaultIs(former, [former], "the folder moved back");
  // A folder moved inside the area changes nothing.
  const wrapper = await newFolder(documentsSection, "Wrapper");
  await move(erin, "folder", campaign, wrapper);
  await defaultIs(former, [], "a move inside the area");

  // A folder in the Trash takes the default with it, and its restore brings it back: the folder
  // is in its place before the default is read.
  const trashFolder = async (folderId) =>
    folders.deleteFolder({
      actor: erin,
      folderId,
      ifMatch: (await reads.folder({ actor: erin, folderId })).etag,
      requestId: requestId(),
    });
  const restoreFolder = async (folderId) =>
    deletion.restoreDeletedFolder({
      actor: erin,
      folderId,
      input: {},
      ifMatch: (await deletion.deletedFolder({ actor: erin, folderId })).etag,
      requestId: requestId(),
    });
  await trashFolder(campaign);
  await defaultIs(earlier, [earlier], "the folder went to the Trash");
  await restoreFolder(campaign);
  await defaultIs(former, [former], "the folder came back");
  // Restored after the folder above it left the area, it does not count.
  await trashFolder(campaign);
  await defaultIs(earlier, [earlier], "the folder went to the Trash again");
  await move(erin, "folder", wrapper, erinsHome);
  await restoreFolder(campaign);
  assert.equal((await placeOf(former)).folder_id, campaign);
  await defaultIs(earlier, [], "the folder came back outside the area");

  // The trashed design comes back inside: it is the newest choice that counts.
  await restore(next);
  await defaultIs(next, [next], "restored inside the area");

  // With no default left inside the area there is none, as if none was ever set, and nobody is
  // told; a story that names no design is refused as before the first default.
  for (const id of [story, areaStory]) await putInto(id, erinsHome);
  assert.equal((await area(erin))["story-template"], null);
  await assert.rejects(saveStory(namingNone), { code: "invalid-content" });
  assert.deepEqual(await designNotices(mark), []);
  await moveIn(erin, "document", areaStory, storiesSection);
  assert.equal((await area(chris))["story-template"], areaStory);
  assert.deepEqual(await designNotices(mark), [areaStory]);
});
