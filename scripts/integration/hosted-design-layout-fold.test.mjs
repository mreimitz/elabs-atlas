// DG-328 deliverable F (owner decision 2026-11-19, "Carry them over") on PostgreSQL: the page
// layouts a tenant moved with DG-178 (hosted_design_layouts, migration 035, frozen by 082) are
// copied once into its stored document designs by the starter run's layout fold
// (server/managed/design-fold.mjs `foldDesignLayouts`).
//
// - A moved layout becomes the published document design's art zones through a reviewed
//   revision (saved, submitted and approved by the content and review services, audited), and
//   the zones are exactly the frozen placements (scripts/tests/design-layout-fold.test.mjs proves
//   those zones draw where the frozen layout drew); a layout restored to the release's is a
//   marker alone.
// - Once per design: a second run writes nothing; the frozen rows are only read; the design
//   state stops listing a folded layout, and the starter check stops waiting for it.
// - A tenant with no layout rows gets no revision and no marker.
// - A person's own published art zones are kept; a picture hung off the page folds exactly
//   (owner decision 2026-11-19, "Keep exact position").
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import YAML from "yaml";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { MIGRATION_FILES } from "./migration-expectations.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { createDesignChangeOperations } from "../../server/managed/design-change-services.mjs";
import {
  DESIGN_LAYOUT_FOLD_AUDIT_ACTION,
  DESIGN_LAYOUT_FOLD_SUMMARY,
  artZoneEntries,
  foldDesignArtwork,
  foldDesignLayouts,
  layoutZones,
} from "../../server/managed/design-fold.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  readStarterDesigns,
  seedStarterDesigns,
  starterDesignsWaiting,
} from "../../server/managed/starter-seed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const repoRoot = new URL("../../", import.meta.url);

/** A whitepaper layout an administrator moved: the cover streak by hand, the chapter art. */
const MOVED = [
  {
    on: "cover",
    art: "design/streak-light",
    at: "right-middle",
    size: 0.7,
    bleed: true,
    x: 0.62,
    y: 0.44,
  },
  {
    on: "chapter",
    art: "design/data-lines",
    at: "top-right",
    size: 0.4,
    bleed: false,
    every: 3,
  },
];

/**
 * A database migrated to just before 082 with `layouts` (`[designId, placements]`, oldest first)
 * written as DG-178 did, then fully migrated; the release designs seeded and published by
 * `first`, an administrator, and the (empty) DG-323 artwork fold done.
 */
async function tenantWithLayouts(t, layouts) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_layout_fold_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefix = await mkdtemp(join(tmpdir(), "atlas-layout-fold-"));
  const freeze = MIGRATION_FILES.indexOf("082-design-fold-freeze.sql");
  assert.ok(freeze > 0);
  for (const file of MIGRATION_FILES.slice(0, freeze))
    await writeFile(
      join(prefix, file),
      await readFile(
        new URL(`../../server/managed/migrations/${file}`, import.meta.url),
      ),
    );
  await migrateManaged({
    connectionString: url.href,
    ssl: false,
    directory: prefix,
  });
  const before = new pg.Client({ connectionString: url.href });
  await before.connect();
  const formerAdmin = randomUUID();
  await before.query(
    "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Former admin')",
    [formerAdmin, tenantId, randomUUID()],
  );
  for (const [designId, placements] of layouts)
    await before.query(
      "INSERT INTO hosted_design_layouts(id,tenant_id,design_id,placements,undoes,actor_id) VALUES($1,$2,$3,$4::jsonb,NULL,$5)",
      [
        randomUUID(),
        tenantId,
        designId,
        placements === null ? null : JSON.stringify(placements),
        formerAdmin,
      ],
    );
  await before.end();
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-layout-fold-out-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefix, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  });
  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({
      tenantId,
      objectId: randomUUID(),
      displayName: "Fay First",
    }),
  );
  const session = await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      csrfHash: createHash("sha256").update(randomUUID()).digest("hex"),
      absoluteExpiresAt: new Date(now + 3600000),
      idleExpiresAt: new Date(now + 3600000),
    }),
  );
  const first = {
    ...subject,
    eligible: true,
    complete: true,
    groupIds: [adminGroup],
    verifiedAt: now - 1,
    expiresAt: now + 600000,
    writableUntil: now + 600000,
    identityVersion: "1",
    sessionId: session.id,
    sessionVersion: String(session.version),
  };
  evidence.set(subject.objectId, {
    ...first,
    sessionId: undefined,
    sessionVersion: undefined,
  });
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
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot.pathname, outDir: out });
  const designs = await readStarterDesigns(out);
  // The shipped story design is starter content, published before the designs as the starter
  // run does, so the seed records all three first defaults and the starter check
  // (`starterDesignsWaiting`) waits only for the folds.
  const seedSettings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
  };
  const publicArea = await createFolderServices({
    ...seedSettings,
    directory,
  }).ensurePublicArea({ actor: first, requestId: randomUUID() });
  const storyDesign = (
    await createContentServices(seedSettings).createTemplate({
      actor: first,
      folderId: publicArea.children["public-templates"].id,
      title: "corporate",
      manifest: await readFile(
        join(out, "templates/corporate.story-template.yaml"),
        "utf8",
      ),
      requestId: randomUUID(),
    })
  ).value;
  const storyReview = createReviewServices(seedSettings);
  const storyProposal = await storyReview.submit({
    actor: first,
    input: {
      targetDocumentId: storyDesign.id,
      submittedDocumentId: storyDesign.id,
      submittedRevisionId: storyDesign.headRevisionId,
      expectedPublicationId: null,
      summary: "The shipped story design.",
    },
    requestId: randomUUID(),
  });
  await storyReview.approve({
    actor: first,
    proposalId: storyProposal.id,
    input: {
      expectedPublicationId: null,
      submittedRevisionId: storyDesign.headRevisionId,
      comment: "Approved.",
    },
    ifMatch: (
      await storyReview.proposal({ actor: first, proposalId: storyProposal.id })
    ).etag,
    idempotencyKey: randomUUID(),
    requestId: randomUUID(),
  });
  const seeded = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: first,
    designs,
  });
  assert.equal(seeded.themesPublished, true);
  assert.deepEqual(seeded.defaults, {
    theme: "recorded",
    "document-design": "recorded",
    "story-template": "recorded",
  });
  // The artwork fold (DG-323) has nothing to fold here; it runs first, as the starter run does.
  assert.equal(
    (
      await foldDesignArtwork({
        store,
        tenantId,
        administratorEvidence,
        actor: first,
      })
    ).result,
    "nothing",
  );
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const fold = (logger) =>
    foldDesignLayouts({
      store,
      tenantId,
      administratorEvidence,
      actor: first,
      ...(logger ? { logger } : {}),
    });
  /** The stored document design `design`: its document and current publication's text. */
  const designDoc = async (design) => {
    const { rows } = await db.query(
      "SELECT d.id,d.publication_id,d.head_revision_id,p.revision_id,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN folders f ON f.id=d.folder_id AND f.slot='design-documents' JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='document-design' AND d.deleted_at IS NULL",
    );
    return rows.find((row) => YAML.parse(row.text).design === design);
  };
  /** Counts of what a fold may write, and of the frozen rows it only reads. */
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM revisions r JOIN documents d ON d.id=r.document_id WHERE d.kind='document-design')::int AS revisions,(SELECT count(*) FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind='document-design')::int AS publications,(SELECT count(*) FROM proposals WHERE id IN (SELECT proposal_id FROM proposal_display_metadata WHERE submission_summary=$1))::int AS proposals,(SELECT count(*) FROM audit WHERE action=$2)::int AS audits,(SELECT count(*) FROM design_layout_folds)::int AS markers,(SELECT count(*) FROM hosted_design_layouts)::int AS frozen",
        [DESIGN_LAYOUT_FOLD_SUMMARY, DESIGN_LAYOUT_FOLD_AUDIT_ACTION],
      )
    ).rows[0];
  const markers = async () =>
    (
      await db.query(
        "SELECT design_id,outcome,document_id,publication_id,actor_id FROM design_layout_folds WHERE tenant_id=$1 ORDER BY design_id",
        [tenantId],
      )
    ).rows;
  const operations = createDesignChangeOperations({
    store,
    tenantId,
    context: createServiceContext(settings),
  });
  const designState = async () =>
    (await operations.readDesign({ actor: first })).state;
  const waiting = () =>
    store.read((tx) => starterDesignsWaiting(tx, { tenantId, designs }));
  return {
    store,
    db,
    first,
    settings,
    fold,
    designDoc,
    counts,
    markers,
    designState,
    waiting,
  };
}

test("DG-328 F: a moved page layout folds once into the published document design through review, audited", async (t) => {
  const h = await tenantWithLayouts(t, [
    ["whitepaper", [MOVED[1]]],
    ["whitepaper", MOVED],
    ["plain", [MOVED[1]]],
    ["plain", null],
  ]);
  const whitepaper = await h.designDoc("whitepaper");
  const plain = await h.designDoc("plain");
  const start = await h.counts();
  assert.equal(start.frozen, 4);
  assert.equal(start.markers, 0);
  // Before the fold: the frozen layouts are listed (the paged view draws them) and the starter
  // check waits for the fold.
  assert.deepEqual(
    (await h.designState()).layouts.whitepaper.placements,
    MOVED,
  );
  assert.equal(await h.waiting(), true);
  const generation = await h.store.read((tx) =>
    tx.designChanges.generation({ tenantId }),
  );

  const events = [];
  const folded = await h.fold((event) => events.push(event));
  assert.deepEqual(folded.results, { plain: "nothing", whitepaper: "folded" });
  assert.deepEqual(
    events.map(({ design, result }) => [design, result]).sort(),
    [
      ["plain", "nothing"],
      ["whitepaper", "folded"],
    ],
  );

  // The published whitepaper's art zones are exactly the latest frozen placements.
  const after = await h.designDoc("whitepaper");
  assert.equal(after.id, whitepaper.id);
  assert.notEqual(after.publication_id, whitepaper.publication_id);
  const manifest = YAML.parse(after.text);
  assert.deepEqual(
    artZoneEntries(manifest).map(([, zone]) => zone),
    layoutZones(MOVED),
  );
  assert.deepEqual(
    manifest.zones["cover-logo"],
    YAML.parse(whitepaper.text).zones["cover-logo"],
  );
  assert.equal(manifest.version, "1.1.0");
  // Plain was restored to the release's layout: its design is untouched.
  assert.equal(
    (await h.designDoc("plain")).publication_id,
    plain.publication_id,
  );

  // Through review: the fold's proposal, approved, by the administrator, audited.
  const { rows: proposals } = await h.db.query(
    "SELECT p.status,p.author_id,p.decision_actor_id,p.submitted_revision_id FROM proposals p JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE m.submission_summary=$1",
    [DESIGN_LAYOUT_FOLD_SUMMARY],
  );
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].status, "approved");
  assert.equal(proposals[0].author_id, h.first.id);
  assert.equal(proposals[0].submitted_revision_id, after.revision_id);
  const { rows: audits } = await h.db.query(
    "SELECT actor_id,resource_id,details FROM audit WHERE action=$1 ORDER BY details->>'designId'",
    [DESIGN_LAYOUT_FOLD_AUDIT_ACTION],
  );
  assert.deepEqual(
    audits.map((row) => [
      row.actor_id,
      row.resource_id,
      row.details.designId,
      row.details.outcome,
    ]),
    [
      [h.first.id, tenantId, "plain", "nothing"],
      [h.first.id, tenantId, "whitepaper", "folded"],
    ],
  );
  assert.deepEqual(await h.markers(), [
    {
      design_id: "plain",
      outcome: "nothing",
      document_id: plain.id,
      publication_id: null,
      actor_id: h.first.id,
    },
    {
      design_id: "whitepaper",
      outcome: "folded",
      document_id: whitepaper.id,
      publication_id: after.publication_id,
      actor_id: h.first.id,
    },
  ]);
  const end = await h.counts();
  assert.equal(end.frozen, start.frozen, "the frozen rows are only read");
  assert.equal(end.publications, start.publications + 1);
  assert.equal(end.proposals, 1);
  assert.equal(end.audits, 2);

  // From the markers on: no layout listed, the generation moved, the starter check done.
  assert.deepEqual((await h.designState()).layouts, {});
  assert.notEqual(
    await h.store.read((tx) => tx.designChanges.generation({ tenantId })),
    generation,
  );
  assert.equal(await h.waiting(), false);

  // A second run changes nothing.
  assert.deepEqual((await h.fold()).results, {});
  assert.deepEqual(await h.counts(), end);
  // The markers are permanent.
  await assert.rejects(h.db.query("DELETE FROM design_layout_folds"));
});

test("DG-328 F: a tenant with no layout rows gets no revision and no marker", async (t) => {
  const h = await tenantWithLayouts(t, []);
  const start = await h.counts();
  assert.equal(await h.waiting(), false);
  assert.deepEqual((await h.fold()).results, {});
  assert.deepEqual(await h.counts(), start);
  assert.deepEqual(await h.markers(), []);
});

test("DG-328 F: a person's published art zones are kept; a picture hung off the page folds exactly", async (t) => {
  const offPage = [
    {
      on: "cover",
      art: "design/streak-light",
      at: "left-middle",
      size: 0.8,
      bleed: true,
      x: 0.1,
      y: 0.5,
    },
  ];
  const h = await tenantWithLayouts(t, [
    ["whitepaper", MOVED],
    ["plain", offPage],
  ]);
  // An administrator published their own whitepaper art zones in Design before the fold.
  const whitepaper = await h.designDoc("whitepaper");
  const own = YAML.parse(whitepaper.text);
  own.zones["cover-art"] = { ...own.zones["cover-art"], size: 0.6 };
  own.version = "1.0.1";
  const content = createContentServices(h.settings);
  const review = createReviewServices(h.settings);
  const head = await h.store.read((tx) => tx.documents.get(whitepaper.id));
  await content.save({
    actor: h.first,
    documentId: whitepaper.id,
    input: {
      expectedRevisionId: head.headRevisionId,
      yaml: YAML.stringify(own),
      schemaVersion: "1",
      summary: "A smaller streak.",
      reviewBasePublicationId: head.publicationId,
    },
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: whitepaper.id,
      version: head.version,
    }),
    requestId: randomUUID(),
  });
  const saved = await h.store.read((tx) => tx.documents.get(whitepaper.id));
  const proposal = await review.submit({
    actor: h.first,
    input: {
      targetDocumentId: whitepaper.id,
      submittedDocumentId: whitepaper.id,
      submittedRevisionId: saved.headRevisionId,
      expectedPublicationId: head.publicationId,
      summary: "A smaller streak.",
    },
    requestId: randomUUID(),
  });
  const open = await review.proposal({
    actor: h.first,
    proposalId: proposal.id,
  });
  await review.approve({
    actor: h.first,
    proposalId: proposal.id,
    input: {
      expectedPublicationId: head.publicationId,
      submittedRevisionId: saved.headRevisionId,
      comment: "Reviewed.",
    },
    ifMatch: open.etag,
    idempotencyKey: randomUUID(),
    requestId: randomUUID(),
  });
  const theirs = await h.designDoc("whitepaper");
  const start = await h.counts();

  assert.equal(await h.waiting(), true, "both layouts still unfolded");

  assert.deepEqual((await h.fold()).results, {
    plain: "folded",
    whitepaper: "kept",
  });
  assert.equal(
    (await h.designDoc("whitepaper")).publication_id,
    theirs.publication_id,
    "the person's zones stay",
  );
  assert.deepEqual(
    (await h.markers()).map((row) => [row.design_id, row.outcome]),
    [
      ["plain", "folded"],
      ["whitepaper", "kept"],
    ],
  );
  // Plain's picture, hung off the page's left edge, is a zone whose rect starts left of it
  // (owner decision 2026-11-19, "Keep exact position").
  const plain = YAML.parse((await h.designDoc("plain")).text);
  assert.deepEqual(
    artZoneEntries(plain).map(([, zone]) => zone),
    layoutZones(offPage),
  );
  assert.equal(artZoneEntries(plain)[0][1].rect.x, -0.3);
  const end = await h.counts();
  assert.equal(end.revisions, start.revisions + 1);
  assert.equal(end.publications, start.publications + 1);
  assert.equal(end.frozen, start.frozen, "the frozen rows are only read");
  // Both are settled: no frozen layout is listed, and the starter check no longer waits.
  assert.deepEqual((await h.designState()).layouts, {});
  assert.equal(await h.waiting(), false);
});
