import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createDesignDefaultServices } from "../../server/managed/design-default-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { everyoneSignedIn } from "../../server/managed/policy.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  DESIGN_DEFAULT_SEED_AUDIT_ACTION,
  readStarterDesigns,
  seedStarterContent,
  seedStarterDesigns,
} from "../../server/managed/starter-seed.mjs";
import {
  loadVisitedIndex,
  resolveSubject,
} from "../../server/managed/design-resolution.mjs";
import {
  backfillDesignPackages,
  designPackagesWaiting,
} from "../../server/managed/design-package-backfill.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { starterContentFile } from "./helpers/active-pack.mjs";

/**
 * DG-323 A2: the release seed of the shipped designs on PostgreSQL. On a fresh tenant whose
 * corporate story design is published, the seed publishes the corporate theme in Design ›
 * Themes and the document designs plain and whitepaper in Design › Document designs, and
 * writes one design default per kind (theme corporate, document design plain, story design
 * corporate), audited. A second run adds nothing. A story that names no story design
 * resolves through the defaults to the corporate theme. A document save checks its front
 * matter's `design` against the published names: an unknown name is refused, whitepaper and a
 * design the tenant published itself are accepted.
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

/**
 * A fresh tenant database with Erin, an administrator, and the services the seed acts through;
 * `publish(doc)` submits and approves a document as Erin, `employee(name)` signs in someone
 * who is no administrator.
 */
async function tenant(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_design_seed_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-design-seed-"));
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
      tx.subjects.upsert({
        tenantId,
        objectId: randomUUID(),
        displayName,
      }),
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
  const erin = await employee("Erin", [adminGroup]);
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
  const review = createReviewServices({ ...settings, administratorEvidence });
  const reads = createManagedReadServices(settings);
  const requestId = () => `design-seed-test-${randomUUID()}`;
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
    return (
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
      })
    ).value.id;
  }

  return {
    store,
    db,
    dir,
    erin,
    directory,
    administratorEvidence,
    folders,
    content,
    review,
    reads,
    employee,
    requestId,
    publish,
  };
}

/** The administrator of `tenant()` moves the document into the folder through the move services. */
async function moveInto(
  { store, administratorEvidence, erin, requestId },
  documentId,
  destinationFolderId,
) {
  const moves = createMoveServices({ store, tenantId, administratorEvidence });
  const source = { actor: erin, kind: "document", resourceId: documentId };
  const preview = await moves.preview({
    ...source,
    destinationFolderId,
    requestId: requestId(),
  });
  await moves.commit({
    ...source,
    ifMatch: preview.sourceEtag,
    requestId: requestId(),
    input: {
      previewId: preview.id,
      destinationFolderId,
      expectedDestinationEtag: preview.destinationEtag,
      acknowledgeExposure: true,
    },
  });
}

/** The theme record a publication sealed at its approval, or undefined. */
const themeRecord = async (db, publicationId) =>
  (
    await db.query(
      "SELECT theme_name,theme_version,theme_document_id,theme_publication_id,pinned FROM content_theme_publications WHERE publication_id=$1",
      [publicationId],
    )
  ).rows[0];

test("DG-323: the release seeds the corporate theme, both document designs and the first defaults once", async (t) => {
  const {
    store,
    db,
    dir,
    erin,
    directory,
    administratorEvidence,
    folders,
    content,
    requestId,
    publish,
  } = await tenant(t);
  // The release content, staged by the managed build; the corporate story design is
  // published first, in Design › Story designs, where the starter run puts it.
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  assert.equal(designs.files.length, 3);
  const designArea = await folders.ensureDesignArea({
    actor: erin,
    requestId: requestId(),
  });
  const storyDesign = (
    await content.createTemplate({
      actor: erin,
      folderId: designArea.children["design-stories"].id,
      title: "corporate",
      manifest: await readFile(
        join(out, "templates/corporate.story-template.yaml"),
        "utf8",
      ),
      requestId: requestId(),
    })
  ).value;
  const storyPublication = await publish(storyDesign);
  // Published before the theme exists, the story design seals no theme record: the reason the
  // initial starter run publishes the designs first (the next test).
  assert.equal(await themeRecord(db, storyPublication), undefined);

  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM documents WHERE kind IN ('theme','document-design'))::int AS documents,(SELECT count(*) FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind IN ('theme','document-design'))::int AS publications,(SELECT count(*) FROM design_defaults)::int AS defaults,(SELECT count(*) FROM audit WHERE action=$1)::int AS audits",
        [DESIGN_DEFAULT_SEED_AUDIT_ACTION],
      )
    ).rows[0];
  assert.deepEqual(await counts(), {
    documents: 0,
    publications: 0,
    defaults: 0,
    audits: 0,
  });

  const seed = () =>
    seedStarterDesigns({
      store,
      tenantId,
      directory,
      administratorEvidence,
      actor: erin,
      designs,
    });
  const first = await seed();
  assert.deepEqual(
    first.items.map((i) => [i.path, i.result]),
    [
      ["designs/themes/corporate.yaml", "published"],
      ["designs/document-designs/plain.yaml", "published"],
      ["designs/document-designs/whitepaper.yaml", "published"],
    ],
  );
  assert.deepEqual(first.defaults, {
    theme: "recorded",
    "document-design": "recorded",
    "story-template": "recorded",
  });
  assert.equal(first.themesPublished, true);
  // The three published designs, each in its Design section, at their shipped versions.
  const published = (
    await db.query(
      "SELECT d.id,d.kind,d.title,f.slot,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN folders f ON f.id=d.folder_id JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind IN ('theme','document-design') ORDER BY d.created_at,d.id",
    )
  ).rows;
  assert.deepEqual(
    published.map((row) => [row.kind, row.title, row.slot]),
    [
      ["theme", "Corporate", "design-themes"],
      ["document-design", "Plain", "design-documents"],
      ["document-design", "Whitepaper", "design-documents"],
    ],
  );
  for (const [i, row] of published.entries())
    assert.equal(row.text, designs.files[i].yaml);
  // One default per kind, naming the seeded theme, plain and the corporate story design.
  const defaults = (
    await db.query(
      "SELECT kind,document_id,actor_id FROM design_defaults ORDER BY kind",
    )
  ).rows;
  assert.deepEqual(
    defaults.map((row) => [row.kind, row.document_id, row.actor_id]),
    [
      ["document-design", published[1].id, erin.id],
      ["story-template", storyDesign.id, erin.id],
      ["theme", published[0].id, erin.id],
    ],
  );
  const after = await counts();
  assert.deepEqual(after, {
    documents: 3,
    publications: 3,
    defaults: 3,
    audits: 3,
  });

  // A second run (a later start) adds nothing.
  const second = await seed();
  assert.deepEqual(second, { items: [], defaults: {}, themesPublished: true });
  assert.deepEqual(await counts(), after);

  // A story that names no story design resolves through the defaults to the corporate theme.
  const resolution = await store.read(async (tx) => {
    const loaded = await loadVisitedIndex(tx, {
      readable: async () => true,
      tenantId,
      subjects: [{ kind: "story", data: {} }],
    });
    return resolveSubject({ kind: "story", data: {}, records: null }, loaded, {
      view: "live",
    });
  });
  assert.equal(resolution.theme.name, "corporate");
  assert.equal(resolution.theme.version, "1.0.0");
  assert.ok(resolution.defaults.includes("story-template"));

  // A document save checks its front matter's design against the published names.
  // Markdown document templates live in Public › Templates (DG-140).
  const examples = (
    await folders.ensurePublicArea({ actor: erin, requestId: requestId() })
  ).children["public-templates"].id;
  const doc = (design) =>
    content.create({
      actor: erin,
      input: {
        folderId: examples,
        title: `Notes ${design}`,
        kind: "doc",
        yaml: `---\ntitle: Notes\ndesign: ${design}\n---\n\n# Notes\n`,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: requestId(),
    });
  await assert.rejects(doc("brochure"), { code: "invalid-content" });
  assert.ok((await doc("whitepaper")).value.id);
  // A document design the tenant publishes itself is accepted once published (the release's
  // names alone would refuse it).
  const brochure = (
    await content.createDesign({
      actor: erin,
      folderId: (
        await db.query("SELECT folder_id FROM documents WHERE id=$1", [
          published[1].id,
        ])
      ).rows[0].folder_id,
      kind: "document-design",
      title: "Brochure",
      manifest: designs.files[2].yaml.replace(
        /^design: whitepaper$/m,
        "design: brochure",
      ),
      requestId: requestId(),
    })
  ).value;
  await assert.rejects(doc("brochure"), { code: "invalid-content" });
  await publish(brochure);
  assert.ok((await doc("brochure")).value.id);

  // DG-547: the seeded designs wait for their theme package; the backfill makes the corporate
  // package in Design › Themes, every seeded design and the corporate story design in it, and
  // the story that names no design still resolves to the same theme. A second pass adds nothing.
  assert.equal(await store.read((tx) => designPackagesWaiting(tx)), true);
  const backfill = () =>
    backfillDesignPackages({
      store,
      tenantId,
      directory,
      administratorEvidence,
      actor: erin,
    });
  const packaged = await backfill();
  assert.equal(packaged.complete, true);
  assert.ok(packaged.published >= 1);
  const packages = (
    await db.query(
      "SELECT d.title,f.slot,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN folders f ON f.id=d.folder_id JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='design-package'",
    )
  ).rows;
  assert.deepEqual(
    packages.map((row) => [row.title, row.slot]),
    [["corporate package", "design-themes"]],
  );
  assert.match(packages[0].text, /^version: 1\.0\.0$/m);
  assert.deepEqual(
    (
      await db.query(
        "SELECT kind,name FROM design_package_memberships ORDER BY kind,name",
      )
    ).rows.map((row) => `${row.kind}:${row.name}`),
    [
      "document-design:brochure",
      "document-design:plain",
      "document-design:whitepaper",
      "story-template:corporate",
      "theme:corporate",
    ],
  );
  assert.equal(await store.read((tx) => designPackagesWaiting(tx)), false);
  assert.equal((await backfill()).published, 0);
  const packagedResolution = await store.read(async (tx) => {
    const loaded = await loadVisitedIndex(tx, {
      readable: async () => true,
      tenantId,
      subjects: [{ kind: "story", data: {} }],
    });
    return resolveSubject({ kind: "story", data: {}, records: null }, loaded, {
      view: "live",
    });
  });
  assert.deepEqual(packagedResolution.theme, resolution.theme);
  assert.deepEqual(packagedResolution.effective, resolution.effective);
  assert.equal(packagedResolution.design?.version, resolution.design?.version);
});

// DG-682: a default counts only in the Design area, so the seed records none that lies elsewhere,
// whoever published it there: it is `waiting`, and recorded once a design of the name counts.
test("DG-682: the release records no first default for a story design outside the Design area", async (t) => {
  const s = await tenant(t);
  const { store, db, dir, erin, directory, administratorEvidence } = s;
  const { folders, content, requestId, publish } = s;
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  const manifest = await readFile(
    join(out, "templates/corporate.story-template.yaml"),
    "utf8",
  );
  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: requestId(),
  });
  const outside = (
    await content.createTemplate({
      actor: erin,
      folderId: publicArea.children["public-templates"].id,
      title: "corporate",
      manifest,
      requestId: requestId(),
    })
  ).value;
  await publish(outside);
  // The starter found that design by its title and recorded it as delivered: not its own.
  await db.query(
    "INSERT INTO starter_deliveries(tenant_id,item_key,state,outcome,document_id,delivered_at) VALUES($1,'templates/corporate.story-template.yaml','delivered','existing',$2,clock_timestamp())",
    [tenantId, outside.id],
  );
  const seed = () =>
    seedStarterDesigns({
      store,
      tenantId,
      directory,
      administratorEvidence,
      actor: erin,
      designs,
    });
  const rows = async () =>
    (
      await db.query(
        "SELECT (SELECT array_agg(document_id) FROM design_defaults WHERE kind='story-template') AS documents,(SELECT count(*)::int FROM audit WHERE action=$1 AND details->>'kind'='story-template') AS audits",
        [DESIGN_DEFAULT_SEED_AUDIT_ACTION],
      )
    ).rows[0];
  const counting = () =>
    store.read(
      async (tx) =>
        (await tx.designRecords.defaults(tenantId))["story-template"],
    );
  assert.deepEqual((await seed()).defaults, {
    theme: "recorded",
    "document-design": "recorded",
    "story-template": "waiting",
  });
  assert.deepEqual(await rows(), { documents: null, audits: 0 });
  assert.equal(await counting(), null);
  // The next start tries again and still records nothing.
  assert.deepEqual((await seed()).defaults, { "story-template": "waiting" });
  assert.deepEqual(await rows(), { documents: null, audits: 0 });

  // Once an administrator moves it into the area it counts, and the next start records it. (A
  // second live design of the name cannot be published beside it: the approval refuses the name.)
  const designArea = await folders.ensureDesignArea({
    actor: erin,
    requestId: requestId(),
  });
  await moveInto(s, outside.id, designArea.children["design-stories"].id);
  assert.deepEqual(await rows(), { documents: null, audits: 0 });
  assert.deepEqual((await seed()).defaults, { "story-template": "recorded" });
  assert.deepEqual(await rows(), { documents: [outside.id], audits: 1 });
  assert.equal(await counting(), outside.id);
  assert.deepEqual((await seed()).defaults, {});
});

// DG-682: the starter's own story design, still in Public › Templates from before DG-323, counts
// there until its move, so the seed records it where it lies. A guard for the exception inside the
// insert: it passed before the rule above too, and fails when the insert asks for the area alone.
test("DG-682: the release records the starter's own story design while it awaits its move", async (t) => {
  const s = await tenant(t);
  const out = join(s.dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const publicArea = await s.folders.ensurePublicArea({
    actor: s.erin,
    requestId: s.requestId(),
  });
  const own = (
    await s.content.createTemplate({
      actor: s.erin,
      folderId: publicArea.children["public-templates"].id,
      title: "corporate",
      manifest: await readFile(
        join(out, "templates/corporate.story-template.yaml"),
        "utf8",
      ),
      requestId: s.requestId(),
    })
  ).value;
  await s.publish(own);
  await s.db.query(
    "INSERT INTO starter_deliveries(tenant_id,item_key,state,outcome,document_id,delivered_at) VALUES($1,'templates/corporate.story-template.yaml','delivered','published',$2,clock_timestamp())",
    [tenantId, own.id],
  );
  const seeded = await seedStarterDesigns({
    store: s.store,
    tenantId,
    directory: s.directory,
    administratorEvidence: s.administratorEvidence,
    actor: s.erin,
    designs: await readStarterDesigns(out),
  });
  assert.equal(seeded.defaults["story-template"], "recorded");
  const defaults = await s.store.read((tx) =>
    tx.designRecords.defaults(tenantId),
  );
  assert.equal(defaults["story-template"], own.id);
});

// DG-682, the known limit: an installation whose recorded default is a design outside the Design
// area. The seed leaves the kind alone, a story naming no design is refused, and an administrator
// repairs it by moving that design into Design or by choosing one that lies there.
test("DG-682: a recorded default outside the Design area applies to nobody until an administrator moves it in or chooses another", async (t) => {
  const s = await tenant(t);
  const out = join(s.dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  const manifest = await readFile(
    join(out, "templates/corporate.story-template.yaml"),
    "utf8",
  );
  const create = async (folderId, title) => {
    const doc = (
      await s.content.createTemplate({
        actor: s.erin,
        folderId,
        title,
        manifest: manifest.replace(
          /^template: corporate$/m,
          `template: ${title}`,
        ),
        requestId: s.requestId(),
      })
    ).value;
    await s.publish(doc);
    return doc.id;
  };
  const templates = (
    await s.folders.ensurePublicArea({
      actor: s.erin,
      requestId: s.requestId(),
    })
  ).children["public-templates"].id;
  const stories = (
    await s.folders.ensureDesignArea({
      actor: s.erin,
      requestId: s.requestId(),
    })
  ).children["design-stories"].id;
  const home = (
    await s.folders.ensurePersonalRoot({
      actor: s.erin,
      requestId: s.requestId(),
    })
  ).value.id;
  const outside = await create(templates, "corporate");
  // As an earlier release recorded it.
  await s.store.transaction((tx) =>
    tx.designRecords.insertDefault({
      tenantId,
      kind: "story-template",
      documentId: outside,
      actorId: s.erin.id,
      requestId: s.requestId(),
    }),
  );
  const seeded = await seedStarterDesigns({
    store: s.store,
    tenantId,
    directory: s.directory,
    administratorEvidence: s.administratorEvidence,
    actor: s.erin,
    designs,
  });
  assert.deepEqual(seeded.defaults, {
    theme: "recorded",
    "document-design": "recorded",
  });
  const counting = () =>
    s.store.read(
      async (tx) =>
        (await tx.designRecords.defaults(tenantId))["story-template"],
    );
  const withoutEffect = () =>
    s.store.read((tx) => tx.designRecords.defaultKindsWithoutEffect(tenantId));
  const save = () =>
    s.content.createStory({
      actor: s.erin,
      input: {
        folderId: home,
        title: `Story ${randomUUID()}`,
        yaml: "---\nkind: customer-pitch\ntitle: A story\ncustomer: Example\n---\n\n--- {#s-a layout=section}\n# A story\n",
      },
      requestId: s.requestId(),
    });
  assert.equal(await counting(), null);
  assert.deepEqual(await withoutEffect(), ["story-template"]);
  await assert.rejects(save(), { code: "invalid-content" });

  // First repair: an administrator moves the design into Design › Story designs.
  await moveInto(s, outside, stories);
  assert.equal(await counting(), outside);
  assert.deepEqual(await withoutEffect(), []);
  assert.equal((await save()).value.kind, "story");

  // Second repair, from the same start: an administrator chooses a design that lies in Design. A
  // move refuses to take the default out, so the test puts it back through the repository.
  await s.store.transaction(
    async (tx) => {
      const { version } = await tx.documents.get(outside);
      await tx.documents.move({
        id: outside,
        expectedVersion: version,
        folderId: templates,
        audit: { actorId: s.erin.id, action: "fixture", requestId: "m" },
      });
    },
    { policyMutation: true },
  );
  assert.equal(await counting(), null);
  await assert.rejects(save(), { code: "invalid-content" });
  const chosen = await create(stories, "house");
  assert.equal(await counting(), null);
  await createDesignDefaultServices({
    store: s.store,
    tenantId,
    administratorEvidence: s.administratorEvidence,
  }).setDefault({
    actor: s.erin,
    input: { kind: "story-template", name: "house" },
    requestId: s.requestId(),
  });
  assert.equal(await counting(), chosen);
  assert.deepEqual(await withoutEffect(), []);
  assert.equal((await save()).value.kind, "story");
});

// DG-323 A2, fresh-tenant order: the initial starter run publishes the shipped theme and document
// designs before the templates group, so the corporate story design, which names theme
// corporate, seals the corporate theme record at its approval. This run has no completion marker,
// so it records no default (a completed run does: managed-starter-content); the deliver-side seed,
// the fallback for an upgraded tenant or a restart, writes them over the published designs.
test("DG-323: a fresh tenant's starter run publishes the theme before the story design that names it", async (t) => {
  const { store, db, dir, erin, directory, administratorEvidence } =
    await tenant(t);
  // The release's designs and the corporate story design, from the managed build's staging.
  const full = join(dir, "staged");
  await stageStarterContent({ from: repoRoot, outDir: full });
  const root = join(dir, "starter-content");
  await mkdir(join(root, "templates"), { recursive: true });
  await cp(join(full, "designs"), join(root, "designs"), { recursive: true });
  const storyPath = "templates/corporate.story-template.yaml";
  await cp(join(full, storyPath), join(root, storyPath));
  const logs = [];
  const summary = await seedStarterContent({
    store,
    tenantId,
    directory,
    administratorEvidence,
    signIn: async () => ({ actor: async () => erin, signOut: async () => {} }),
    root,
    logger: (entry) => logs.push(entry),
    run: {
      folders: async () => ({}),
      recordFolder: async () => true,
      heartbeat: async () => {},
    },
  });
  assert.deepEqual(
    summary.items.map((i) => [i.path, i.result]),
    [[storyPath, "published"]],
  );
  // The designs were published in the run, before the story design; no default yet.
  const seeded = logs.filter((e) => e.event === "starter-designs-seeded");
  assert.equal(seeded.length, 1);
  assert.deepEqual(
    seeded[0].items.map((i) => [i.path, i.result]),
    [
      ["designs/themes/corporate.yaml", "published"],
      ["designs/document-designs/plain.yaml", "published"],
      ["designs/document-designs/whitepaper.yaml", "published"],
    ],
  );
  assert.deepEqual(seeded[0].defaults, {});
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM design_defaults")).rows[0]
      .n,
    0,
  );
  const theme = (
    await db.query(
      "SELECT id,publication_id FROM documents WHERE kind='theme' AND deleted_at IS NULL",
    )
  ).rows;
  assert.equal(theme.length, 1);
  const story = (
    await db.query(
      "SELECT d.id,d.publication_id,f.slot,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN folders f ON f.id=d.folder_id JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='story-template' AND d.deleted_at IS NULL",
    )
  ).rows;
  assert.equal(story.length, 1);
  assert.ok(story[0].publication_id, "the story design is published");
  // DG-323: seeded into Design › Story designs at its shipped patch, naming theme corporate.
  assert.equal(story[0].slot, "design-stories");
  const shipped = await readFile(
    starterContentFile("templates/corporate.story-template.yaml"),
    "utf8",
  );
  assert.equal(
    story[0].text.match(/^version: (\S+)$/m)?.[1],
    shipped.match(/^version: (\S+)$/m)?.[1],
  );
  assert.match(story[0].text, /^theme: corporate$/m);
  // The story design's publication sealed the corporate theme it reached at approval.
  assert.deepEqual(await themeRecord(db, story[0].publication_id), {
    theme_name: "corporate",
    theme_version: "1.0.0",
    theme_document_id: theme[0].id,
    theme_publication_id: theme[0].publication_id,
    pinned: false,
  });

  // The fallback delivery writes the defaults over the published designs.
  const designs = await readStarterDesigns(root);
  const delivered = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: erin,
    designs,
  });
  assert.deepEqual(
    delivered.items.map((i) => i.result),
    ["existing", "existing", "existing"],
  );
  assert.deepEqual(delivered.defaults, {
    theme: "recorded",
    "document-design": "recorded",
    "story-template": "recorded",
  });
  assert.equal(delivered.themesPublished, true);
  assert.deepEqual(
    (
      await db.query(
        "SELECT kind,document_id FROM design_defaults ORDER BY kind",
      )
    ).rows.map((row) => [row.kind, row.document_id]),
    [
      [
        "document-design",
        (
          await db.query(
            "SELECT d.id FROM documents d WHERE d.kind='document-design' AND d.title='Plain'",
          )
        ).rows[0].id,
      ],
      ["story-template", story[0].id],
      ["theme", theme[0].id],
    ],
  );
});

// DG-323 carry-over 1: when the initial starter run cannot publish the shipped theme (here its
// shipped text is invalid), the story design that names it is held, not published: its theme
// record would be sealed without the theme. It is not recorded as delivered, so a later start's
// delivery adds it once the theme is published.
test("DG-323: a fresh tenant's starter run holds the story design whose shipped theme it could not publish", async (t) => {
  const { store, db, dir, erin, directory, administratorEvidence } =
    await tenant(t);
  const full = join(dir, "staged");
  await stageStarterContent({ from: repoRoot, outDir: full });
  const root = join(dir, "starter-content");
  await mkdir(join(root, "templates"), { recursive: true });
  await cp(join(full, "designs"), join(root, "designs"), { recursive: true });
  // The theme keeps its name but its version is not a version: the create refuses it.
  await writeFile(
    join(root, "designs/themes/corporate.yaml"),
    "theme: corporate\nversion: not-a-version\nextends: base\n",
  );
  const storyPath = "templates/corporate.story-template.yaml";
  await cp(join(full, storyPath), join(root, storyPath));
  const delivered = [];
  const summary = await seedStarterContent({
    store,
    tenantId,
    directory,
    administratorEvidence,
    signIn: async () => ({ actor: async () => erin, signOut: async () => {} }),
    root,
    run: {
      folders: async () => ({}),
      recordFolder: async () => true,
      heartbeat: async () => {},
      delivered: async (key) => {
        delivered.push(key);
      },
    },
  });
  assert.deepEqual(
    summary.items.map((i) => [i.path, i.result]),
    [[storyPath, "held"]],
  );
  assert.deepEqual(delivered, []);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM documents WHERE kind IN ('theme','story-template') AND deleted_at IS NULL",
      )
    ).rows[0].n,
    0,
  );
});

// A seed interrupted after its create left a draft. A proposal's revision must be its proposer's
// own, so another administrator saves the same text again and submits that; refused, the next
// start would log `invalid` again and the default would never be written.
test("DG-323: a seed interrupted before its approval is finished by another administrator, not refused at every start", async (t) => {
  const {
    store,
    db,
    dir,
    erin,
    directory,
    administratorEvidence,
    folders,
    content,
    employee,
    requestId,
  } = await tenant(t);
  const nia = await employee("Nia", erin.groupIds);
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  const fileAt = (path) => designs.files.find((file) => file.path === path);
  const theme = fileAt("designs/themes/corporate.yaml");
  const plain = fileAt("designs/document-designs/plain.yaml");
  const whitepaper = fileAt("designs/document-designs/whitepaper.yaml");
  const area = await folders.ensureDesignArea({
    actor: erin,
    requestId: requestId(),
  });
  const draft = async (actor, file, manifest = file.yaml) =>
    (
      await content.createDesign({
        actor,
        folderId: area.children[file.slot].id,
        kind: file.kind,
        title: file.title,
        manifest,
        requestId: requestId(),
      })
    ).value;
  const erinsTheme = await draft(erin, theme);
  const niasPlain = await draft(nia, plain);
  const edited = `${whitepaper.yaml}# Edited by a person.\n`;
  const editedWhitepaper = await draft(erin, whitepaper, edited);

  const seeded = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: nia,
    designs,
  });
  assert.deepEqual(
    seeded.items.map((item) => [item.path, item.result]),
    [
      [theme.path, "published"],
      [plain.path, "published"],
      // A draft whose text differs still waits for the person editing it.
      [whitepaper.path, "edited"],
    ],
  );
  assert.equal(seeded.themesPublished, true);
  assert.equal(seeded.defaults.theme, "recorded");
  assert.equal(seeded.defaults["document-design"], "recorded");

  const revisions = async (documentId) =>
    (
      await db.query(
        "SELECT actor_id,convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
        [documentId],
      )
    ).rows;
  const live = async (documentId) =>
    (
      await db.query(
        "SELECT r.id AS revision_id,r.actor_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id LEFT JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows[0];
  const defaultOf = async (kind) =>
    (
      await db.query(
        "SELECT document_id FROM design_defaults WHERE tenant_id=$1 AND kind=$2",
        [tenantId, kind],
      )
    ).rows[0]?.document_id;

  // Another administrator's draft: the same text saved again, that revision published.
  assert.deepEqual(await revisions(erinsTheme.id), [
    { actor_id: erin.id, text: theme.yaml },
    { actor_id: nia.id, text: theme.yaml },
  ]);
  const themeLive = await live(erinsTheme.id);
  assert.equal(themeLive.actor_id, nia.id);
  assert.notEqual(themeLive.revision_id, erinsTheme.headRevisionId);
  assert.equal(await defaultOf("theme"), erinsTheme.id);
  // Their own draft: nothing is written twice.
  assert.deepEqual(await revisions(niasPlain.id), [
    { actor_id: nia.id, text: plain.yaml },
  ]);
  assert.equal(
    (await live(niasPlain.id)).revision_id,
    niasPlain.headRevisionId,
  );
  assert.equal(await defaultOf("document-design"), niasPlain.id);
  // The edited draft is untouched.
  assert.deepEqual(await revisions(editedWhitepaper.id), [
    { actor_id: erin.id, text: edited },
  ]);
  assert.equal((await live(editedWhitepaper.id)).revision_id, null);
  // The one document of each file: the drafts themselves, none created beside them.
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM documents WHERE kind IN ('theme','document-design')",
      )
    ).rows[0].n,
    3,
  );
});

// DG-323: a new story design is proposed into Design › Story designs. The review the server runs
// for any folder proposal applies; the other two sections refuse the kind on the same path.
test("DG-323: a story design is proposed into Design > Story designs, and refused by Themes and Document designs", async (t) => {
  const { db, dir, erin, folders, content, review, requestId } =
    await tenant(t);
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const manifest = (
    await readFile(join(out, "templates/corporate.story-template.yaml"), "utf8")
  ).replace(/^template: corporate$/m, "template: seasonal");
  const personal = await folders.ensurePersonalRoot({
    actor: erin,
    requestId: requestId(),
  });
  const design = (
    await folders.ensureDesignArea({ actor: erin, requestId: requestId() })
  ).children;
  const draft = (
    await content.createTemplate({
      actor: erin,
      folderId: personal.value.id,
      title: "seasonal",
      manifest,
      requestId: requestId(),
    })
  ).value;
  const propose = (targetFolderId) =>
    review.submit({
      actor: erin,
      input: {
        targetFolderId,
        submittedDocumentId: draft.id,
        submittedRevisionId: draft.headRevisionId,
        expectedPublicationId: null,
        summary: "A new story design.",
      },
      requestId: requestId(),
    });
  for (const slot of ["design-themes", "design-documents"])
    await assert.rejects(
      propose(design[slot].id),
      (error) => error?.code === "invalid-input",
      slot,
    );
  const proposal = await propose(design["design-stories"].id);
  const current = await review.proposal({
    actor: erin,
    proposalId: proposal.id,
  });
  await review.approve({
    actor: erin,
    proposalId: proposal.id,
    input: {
      expectedPublicationId: null,
      submittedRevisionId: draft.headRevisionId,
      comment: "Approved.",
    },
    ifMatch: current.etag,
    idempotencyKey: randomUUID(),
    requestId: requestId(),
  });
  const { rows } = await db.query(
    "SELECT d.kind,f.slot FROM documents d JOIN folders f ON f.id=d.folder_id WHERE d.id=(SELECT created_document_id FROM proposals WHERE id=$1)",
    [proposal.id],
  );
  assert.deepEqual(rows, [{ kind: "story-template", slot: "design-stories" }]);
});

// DG-323: who reviews a proposal into Design › Story designs (`reviewer` over `folderRole` in
// policy.mjs). A signed-in person reads the section and approves nothing; a co-owner of the
// section and a co-owner of the whole Design area approve; a co-owner of another section owns
// nothing here.
test("DG-323: a proposal into Design > Story designs is approved only by its section's owner or a whole-area owner", async (t) => {
  const {
    db,
    dir,
    erin,
    folders,
    content,
    review,
    reads,
    employee,
    requestId,
  } = await tenant(t);
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const shipped = await readFile(
    join(out, "templates/corporate.story-template.yaml"),
    "utf8",
  );
  const personal = await folders.ensurePersonalRoot({
    actor: erin,
    requestId: requestId(),
  });
  const area = await folders.ensureDesignArea({
    actor: erin,
    requestId: requestId(),
  });
  const rootId = area.value.id;
  const stories = area.children["design-stories"].id;
  const themes = area.children["design-themes"].id;

  const nobody = await employee("Nora Nobody");
  const sectionOwner = await employee("Sam Section");
  const themesOwner = await employee("Theo Themes");
  const areaOwner = await employee("Ada Area");
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.objectId,
  });
  const ownerGrant = (who) => ({
    principal: selection(who),
    role: "folder-owner",
  });
  const setOwners = async (folderId, accessMode, owners, extra = []) =>
    folders.setGrants({
      actor: erin,
      folderId,
      input: {
        accessMode,
        owners: owners.map(selection),
        grants: [...owners.map(ownerGrant), ...extra],
      },
      ifMatch: (await reads.folder({ actor: erin, folderId })).etag,
      requestId: requestId(),
    });
  await setOwners(stories, "inherited", [erin, sectionOwner]);
  await setOwners(themes, "inherited", [erin, themesOwner]);

  /** A new story design from Erin, proposed into Story designs. */
  const proposeDesign = async (designName) => {
    const draft = (
      await content.createTemplate({
        actor: erin,
        folderId: personal.value.id,
        title: designName,
        manifest: shipped.replace(
          /^template: corporate$/m,
          `template: ${designName}`,
        ),
        requestId: requestId(),
      })
    ).value;
    const proposal = await review.submit({
      actor: erin,
      input: {
        targetFolderId: stories,
        submittedDocumentId: draft.id,
        submittedRevisionId: draft.headRevisionId,
        expectedPublicationId: null,
        summary: "A new story design.",
      },
      requestId: requestId(),
    });
    return { draft, proposal };
  };
  const approveAs = async (actor, { draft, proposal }) => {
    const current = await review.proposal({
      actor: erin,
      proposalId: proposal.id,
    });
    return review.approve({
      actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: draft.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: current.etag,
      idempotencyKey: randomUUID(),
      requestId: requestId(),
    });
  };
  const status = async ({ proposal }) =>
    (await db.query("SELECT status FROM proposals WHERE id=$1", [proposal.id]))
      .rows[0].status;
  const approver = async ({ proposal }) =>
    (
      await db.query(
        "SELECT approver_id FROM publications WHERE proposal_id=$1",
        [proposal.id],
      )
    ).rows.map((row) => row.approver_id);
  const createdIn = async ({ proposal }) =>
    (
      await db.query(
        "SELECT f.slot FROM documents d JOIN folders f ON f.id=d.folder_id WHERE d.id=(SELECT created_document_id FROM proposals WHERE id=$1)",
        [proposal.id],
      )
    ).rows.map((row) => row.slot);

  // A refused approval answers `not-found`, whatever the reason (requireDecision). Each refused
  // person differs from the one who approves below only by the grant under test.
  const first = await proposeDesign("seasonal");
  await assert.rejects(approveAs(nobody, first), { code: "not-found" });
  await assert.rejects(approveAs(themesOwner, first), { code: "not-found" });
  assert.equal(
    await status(first),
    "submitted",
    "the refusals changed nothing",
  );
  await approveAs(sectionOwner, first);
  assert.equal(await status(first), "approved");
  assert.deepEqual(await createdIn(first), ["design-stories"]);
  assert.deepEqual(await approver(first), [sectionOwner.id]);

  // The whole area's owner is no co-owner of the section, and approves through the root's grant.
  const second = await proposeDesign("autumnal");
  await assert.rejects(approveAs(areaOwner, second), { code: "not-found" });
  await setOwners(
    rootId,
    "restricted",
    [erin, areaOwner],
    [{ principal: everyoneSignedIn(tenantId), role: "reader" }],
  );
  await approveAs(areaOwner, second);
  assert.equal(await status(second), "approved");
  assert.deepEqual(await createdIn(second), ["design-stories"]);
  assert.deepEqual(await approver(second), [areaOwner.id]);
});

// A seed stopped between its submit and approval: the next one approves that proposal, by
// whichever administrator resumes, and saves and proposes nothing beside it.
test("DG-323: a design seed interrupted between its submit and approval has that proposal approved, no stray one open", async (t) => {
  const {
    store,
    db,
    dir,
    erin,
    directory,
    administratorEvidence,
    folders,
    content,
    review,
    employee,
    requestId,
  } = await tenant(t);
  const nia = await employee("Nia", erin.groupIds);
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  const theme = designs.files.find(
    (file) => file.path === "designs/themes/corporate.yaml",
  );
  const area = await folders.ensureDesignArea({
    actor: erin,
    requestId: requestId(),
  });
  const doc = (
    await content.createDesign({
      actor: erin,
      folderId: area.children[theme.slot].id,
      kind: theme.kind,
      title: theme.title,
      manifest: theme.yaml,
      requestId: requestId(),
    })
  ).value;
  const proposal = await review.submit({
    actor: erin,
    input: {
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: null,
      summary: "Atlas starter content.",
    },
    requestId: requestId(),
  });
  const seeded = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: nia,
    designs,
  });
  assert.equal(seeded.themesPublished, true);
  assert.deepEqual(
    (
      await db.query(
        "SELECT id,status,author_id,decision_actor_id,submitted_revision_id FROM proposals WHERE target_document_id=$1 ORDER BY created_at,id",
        [doc.id],
      )
    ).rows,
    [
      {
        id: proposal.id,
        status: "approved",
        author_id: erin.id,
        decision_actor_id: nia.id,
        submitted_revision_id: doc.headRevisionId,
      },
    ],
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
        [doc.id],
      )
    ).rows[0].n,
    1,
  );
});

// Ruling on the fold, applied to a release design: a reviewer's decision against its seed proposal
// stands, for another administrator too. The design waits, and nothing is saved or proposed.
test("DG-323: a design seed proposal a reviewer rejected is not proposed again at the next start", async (t) => {
  const {
    store,
    db,
    dir,
    erin,
    directory,
    administratorEvidence,
    folders,
    content,
    review,
    employee,
    requestId,
  } = await tenant(t);
  const nia = await employee("Nia", erin.groupIds);
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  const theme = designs.files.find(
    (file) => file.path === "designs/themes/corporate.yaml",
  );
  const area = await folders.ensureDesignArea({
    actor: erin,
    requestId: requestId(),
  });
  const doc = (
    await content.createDesign({
      actor: erin,
      folderId: area.children[theme.slot].id,
      kind: theme.kind,
      title: theme.title,
      manifest: theme.yaml,
      requestId: requestId(),
    })
  ).value;
  const proposal = await review.submit({
    actor: erin,
    input: {
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: null,
      summary: "Atlas starter content.",
    },
    requestId: requestId(),
  });
  await review.decide({
    actor: nia,
    proposalId: proposal.id,
    input: { decision: "reject", comment: "Not this." },
    ifMatch: (await review.proposal({ actor: nia, proposalId: proposal.id }))
      .etag,
    requestId: requestId(),
  });
  const logs = [];
  const seeded = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: nia,
    designs,
    logger: (line) => logs.push(line),
  });
  assert.equal(seeded.themesPublished, false);
  assert.equal(
    seeded.items.find((item) => item.path === theme.path).result,
    "decided",
  );
  assert.deepEqual(
    logs.filter(
      (line) =>
        line.event === "starter-design-not-added" && line.path === theme.path,
    ),
    [
      {
        event: "starter-design-not-added",
        path: theme.path,
        result: "decided",
        code: null,
      },
    ],
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT id,status FROM proposals WHERE target_document_id=$1 ORDER BY created_at",
        [doc.id],
      )
    ).rows,
    [{ id: proposal.id, status: "rejected" }],
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT actor_id FROM revisions WHERE document_id=$1 ORDER BY created_at",
        [doc.id],
      )
    ).rows,
    [{ actor_id: erin.id }],
  );
  assert.equal(
    (
      await db.query("SELECT publication_id FROM documents WHERE id=$1", [
        doc.id,
      ])
    ).rows[0].publication_id,
    null,
  );
});

// A person saves between the seed's read and its save: that design waits for the next start, and
// the rest of the start's seed goes on instead of the whole run aborting.
test("DG-323: a person saving during the design seed's save fails that design alone, and the next start leaves their draft", async (t) => {
  const {
    store,
    db,
    dir,
    erin,
    directory,
    administratorEvidence,
    folders,
    content,
    employee,
    requestId,
  } = await tenant(t);
  const nia = await employee("Nia", erin.groupIds);
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  const designs = await readStarterDesigns(out);
  const theme = designs.files.find(
    (file) => file.path === "designs/themes/corporate.yaml",
  );
  const area = await folders.ensureDesignArea({
    actor: erin,
    requestId: requestId(),
  });
  const doc = (
    await content.createDesign({
      actor: erin,
      folderId: area.children[theme.slot].id,
      kind: theme.kind,
      title: theme.title,
      manifest: theme.yaml,
      requestId: requestId(),
    })
  ).value;
  const edited = `${theme.yaml}# Edited by a person.\n`;
  // The seed's read of the head that its save then relies on.
  let raced = false;
  const racing = {
    ready: () => store.ready(),
    transaction: (fn, options) => store.transaction(fn, options),
    read: async (fn) => {
      const answer = await store.read(fn);
      if (!raced && answer?.headActorId === erin.id) {
        raced = true;
        await content.save({
          actor: erin,
          documentId: doc.id,
          input: {
            expectedRevisionId: doc.headRevisionId,
            yaml: edited,
            schemaVersion: "1",
            summary: "A person's edit.",
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: doc.id,
            version: answer.doc.version,
          }),
          requestId: requestId(),
        });
      }
      return answer;
    },
  };
  const logs = [];
  const seeded = await seedStarterDesigns({
    store: racing,
    tenantId,
    directory,
    administratorEvidence,
    actor: nia,
    designs,
    logger: (entry) => logs.push(entry),
  });
  assert.equal(raced, true);
  const resultOf = (summary) =>
    summary.items.find((item) => item.path === theme.path)?.result;
  assert.equal(resultOf(seeded), "failed");
  assert.deepEqual(
    logs
      .filter((entry) => entry.path === theme.path)
      .map(({ event, code }) => [event, code]),
    [["starter-design-not-added", "precondition-failed"]],
  );
  // The other designs of this start were still seeded.
  assert.ok(seeded.items.some((item) => item.result === "published"));
  // The person's draft stays theirs at the next start.
  const again = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: nia,
    designs,
  });
  assert.equal(resultOf(again), "edited");
  assert.deepEqual(
    (
      await db.query(
        "SELECT actor_id,convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
        [doc.id],
      )
    ).rows.map((row) => [row.actor_id, row.text]),
    [
      [erin.id, theme.yaml],
      [erin.id, edited],
    ],
  );
});
