import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createRenderGrants } from "../../server/managed/render-grant.mjs";
import { planRenderPages } from "../../server/managed/render-jobs.mjs";
import { createStoryExports } from "../../server/managed/story-exports.mjs";
import { createExportRecords } from "../../server/managed/export-records.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createAdminServices } from "../../server/managed/admin-services.mjs";
import { createMarkdownImportServices } from "../../server/managed/markdown-import-services.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import {
  createInbox,
  createNotifier,
} from "../../server/managed/notification-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createStoryResolution } from "../../server/managed/story-resolution.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { exportRecordsAdapter } from "../../server/managed/routes/export-records.mjs";
import { storyExportError } from "../../server/managed/routes/story-exports.mjs";
import { storyManifestAdapter } from "../../server/managed/routes/story-manifest.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { zipOf } from "../tests/helpers/markdown-import-zip.mjs";
import { findStarterContent } from "./helpers/active-pack.mjs";

/**
 * DG-64 acceptance ("Permission changes during long-running jobs are respected at
 * execution/delivery") on PostgreSQL. Each job is started by a person who may use it, paused
 * between its phases by a hook in the job's own seam, and the person then loses access: a real
 * folder grant removal (`folders.setGrants` by the folder's owner) or a real suspension
 * (`admin.suspend` by an administrator). The job then finishes, and must deliver nothing to that
 * person.
 *
 * - Story PDF (story-exports.mjs `pdf`): the render service is a fake that reads as the grant's
 *   person (the real grant verify and the real manifest read the print page makes) and pauses
 *   after it drew. Losing the story's folder, the folder of a part the PDF drew, or being
 *   suspended leaves no export record and no file; a control keeps access and gets both.
 * - Story PDF with placed charts (DG-575, story-placed-assets.mjs): the fake also makes the print
 *   page's reads of what the slides place, under the job's own grant. A published story draws the
 *   published chart only; a person who may not read the chart gets neither it nor its ids; a
 *   chart's folder lost while drawing, or between the reread and the record, leaves no file.
 * - Markdown import (markdown-import-services.mjs `apply`): paused after the document's create
 *   was prepared, before its write transaction. Losing the folder grant fails the item and
 *   writes no document and no receipt; suspension refuses the import; a control creates it.
 * - Comment notification (comment-services.mjs and notification-services.mjs): the note the
 *   comment service hands its notifier after commit is held, and delivered by the real notifier
 *   after the change. A mentioned person who lost the folder sees no listed or counted entry (also
 *   when the entry was delivered before the loss); a suspended person gets no entry at all; a
 *   control sees theirs.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = "https://atlas.example.test";
const HOST = new URL(ORIGIN).host;
const keys = [{ id: "k1", key: Buffer.alloc(32, 7) }];
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
// The pack's corporate story design, else the core test fixture of one: never skipped.
const FIXTURE_TEMPLATE = fileURLToPath(
  new URL(
    "../../tests/fixtures/design/corporate.story-template.yaml",
    import.meta.url,
  ),
);
const CORPORATE_TEMPLATE =
  findStarterContent("templates/corporate.story-template.yaml") ??
  (existsSync(FIXTURE_TEMPLATE) ? FIXTURE_TEMPLATE : null);
const fixture = (file) =>
  readFileSync(
    new URL(`../../tests/fixtures/stories/${file}`, import.meta.url),
    "utf8",
  );
const diagram = `diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n`;

test("long-running jobs respect a permission change between start and delivery, on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_job_permission_${randomUUID().replaceAll("-", "")}`;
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

  // People with real browser sessions; the directory knows each of them.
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
    // The last checked sign-in, as the identity layer stores it.
    await db.query(
      `UPDATE sessions SET eligibility_checked_at=clock_timestamp(),
              eligibility_identity_version='1', eligibility_group_ids=$2
        WHERE id=$1`,
      [session.id, JSON.stringify(groupIds)],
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
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices({ ...settings, ...compatibility });
  const adminServices = createAdminServices({ ...settings, directory });

  // Pat and Dave own every folder; Gail is an administrator through the group.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    gail = await employee("Gail", [adminGroup]);

  const userGrant = (actor, role) => ({
    principal: { type: "user", objectId: actor.objectId, tenantId },
    role,
  });
  const owners = [pat, dave].map((o) => ({
    type: "user",
    objectId: o.objectId,
    tenantId,
  }));
  const folderEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });
  /** A top-level restricted folder Pat and Dave own, with `people` as `[actor, role]`. */
  const restricted = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [pat.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: pat.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [pat, "folder-owner"],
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
  /** The folder's people as `[actor, role]`, kept in step with `withdraw`. */
  const members = new Map();
  const folderWith = async (folderName, people) => {
    const f = await restricted(folderName, people);
    members.set(f.id, [...people]);
    return f;
  };
  /** Pat removes `person`'s grant of `folder` through the folder service, as the UI does. */
  async function withdraw(folder, person) {
    const kept = members.get(folder.id).filter(([who]) => who !== person);
    members.set(folder.id, kept);
    await folders.setGrants({
      actor: pat,
      folderId: folder.id,
      input: {
        accessMode: "restricted",
        owners,
        grants: [
          userGrant(pat, "folder-owner"),
          userGrant(dave, "folder-owner"),
          ...kept.map(([who, role]) => userGrant(who, role)),
        ],
        acknowledgeLockout: true,
      },
      ifMatch: await folderEtag(folder.id),
      requestId: randomUUID(),
    });
    const left = await db.query(
      "SELECT 1 FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
      [folder.id, person.objectId],
    );
    assert.equal(left.rowCount, 0, "the grant is gone");
  }
  /** Gail suspends `person` through the administration service. */
  async function suspend(person) {
    const current = await adminServices.getUser({
      actor: gail,
      subjectId: person.id,
    });
    await adminServices.suspend({
      actor: gail,
      subjectId: person.id,
      input: { reason: "Job permission test" },
      ifMatch: current.etag,
      requestId: randomUUID(),
    });
    const { rows } = await db.query(
      "SELECT suspended_at FROM subjects WHERE id=$1",
      [person.id],
    );
    assert.notEqual(rows[0].suspended_at, null, "suspended");
  }
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  /** Publishes `documentId`'s head in place: Pat proposes, Dave approves. */
  const publish = async (documentId) => {
    const d = await record(documentId);
    const proposal = await review.submit({
      actor: pat,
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
    return published;
  };

  await t.test("story PDF", async (t) => {
    assert.ok(
      CORPORATE_TEMPLATE,
      "a corporate story template: the pack's or tests/fixtures/design/corporate.story-template.yaml",
    );
    // Carol keeps access (the control); Gus loses the story's folder, Lee the library's
    // folder (a part the PDF draws), Sid is suspended. Each reads Team and Library. DG-440:
    // Ria loses the library's folder after the post-drawing reread, before the record.
    const carol = await employee("Carol"),
      gus = await employee("Gus"),
      lee = await employee("Lee"),
      sid = await employee("Sid"),
      ria = await employee("Ria");
    const readers = [carol, gus, lee, sid, ria].map((who) => [who, "reader"]);
    const team = await folderWith("Team", readers),
      library = await folderWith("Library", readers),
      brand = await folderWith("Brand", []);
    const template = (
      await content.createTemplate({
        actor: pat,
        folderId: brand.id,
        title: "Corporate",
        manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
        requestId: randomUUID(),
      })
    ).value;
    await publish(template.id);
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
    const story = async (folderId, title, text) => {
      const created = await store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId,
          ownerId: pat.id,
          title,
          kind: "story",
          visibility: "shared",
          revision: {
            sourceBytes: Buffer.from(text),
            actorId: pat.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: pat.id,
            action: "job-permission.fixture",
            requestId: randomUUID(),
          },
        }),
      );
      return created.document?.id ?? created.id;
    };
    const libraryStory = await story(
      library.id,
      "Library",
      valid(fixture("linked-section-library.md")),
    );
    const libraryPublication = await publish(libraryStory);
    const storyId = await story(
      team.id,
      "Quarterly review",
      valid(`---
kind: customer-pitch
template: corporate
title: Quarterly review
story:
  sections:
    - link: ws/${libraryStory}#se-gov
      id: in-1
      title: "Part 1"
      exits: {}
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, in-1]
---

--- {#s-open}
# Opening
`),
    );
    const storyPublication = await publish(storyId);

    // The render service: a fake that, like the real one, reads AS the grant's person (the
    // grant verified against the manifest read the print page makes), draws the pages that
    // person may read, and then runs `afterDraw` before it answers (the pause).
    const grants = createRenderGrants({
      keys,
      tenantId,
      origin: ORIGIN,
      store,
    });
    const manifests = storyManifestAdapter({
      resolution: createStoryResolution({ ...settings }),
    });
    const PDF = Buffer.from("%PDF-1.7\n% fake render\n");
    let afterDraw = null;
    const jobs = [];
    const verifyGrant = (grant, documentId) =>
      grants.verify({
        grant,
        method: "GET",
        target: `/api/v1/stories/${documentId}/manifest?view=publication-live`,
        host: HOST,
      });
    const renderService = {
      async run(job) {
        const page = /^\/#story\/([0-9a-f-]{36})&print-pdf&render$/.exec(
          job.pageUrl,
        );
        assert.ok(page, job.pageUrl);
        const { actor } = await verifyGrant(job.grant, page[1]);
        const manifest = await manifests.manifest({
          actor,
          documentId: page[1],
          view: "publication-live",
        });
        const plan = planRenderPages(manifest, { scenes: null });
        jobs.push({ job, actor, plan });
        const hook = afterDraw;
        afterDraw = null;
        if (hook) await hook(job);
        return { pdf: PDF, pageCount: plan.length };
      },
    };
    const exportRecords = createExportRecords({
      ...settings,
      ...compatibility,
    });
    const placedReferences = createDocumentResolution({
      ...settings,
      ...compatibility,
    });
    const storyExports = createStoryExports({
      manifests,
      references: placedReferences,
      renderGrants: grants,
      renderService,
      records: exportRecordsAdapter({ records: exportRecords }),
    });
    assert.equal(storyExports.configured, true);
    // DG-440: the same exports, with `beforeRecord` run once the post-drawing reread passed and
    // before the record's transaction starts (a grant change committing in that window).
    let beforeRecord = null;
    const windowExports = createStoryExports({
      manifests,
      references: placedReferences,
      renderGrants: grants,
      renderService,
      records: exportRecordsAdapter({
        records: {
          record: (input) => exportRecords.record(input),
          async recordStoryPdf(input) {
            const hook = beforeRecord;
            beforeRecord = null;
            if (hook) await hook();
            return exportRecords.recordStoryPdf(input);
          },
        },
      }),
    });
    const exportsOf = async (person) =>
      (
        await db.query(
          "SELECT id, document_id, publication_id FROM exports WHERE subject_id=$1",
          [person.id],
        )
      ).rows;
    const exportAuditOf = async (person) =>
      (
        await db.query(
          "SELECT id FROM audit WHERE actor_id=$1 AND action='export.record'",
          [person.id],
        )
      ).rows;
    const pdf = (actor) =>
      storyExports.pdf({ actor, storyId, requestId: randomUUID() });
    /** The PDF of `actor` with `change` run after the drawing and before the answer. */
    async function pausedPdf(actor, change, { grantEnds = false } = {}) {
      let ran = false;
      afterDraw = async (job) => {
        await change();
        ran = true;
        // A suspension also ends the render grant; a folder change does not
        // (the grant names the person, and the print page reads as them).
        if (grantEnds) await assert.rejects(verifyGrant(job.grant, storyId));
      };
      const outcome = await pdf(actor).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      assert.equal(ran, true, "the job paused between drawing and delivery");
      return outcome;
    }

    await t.test(
      "control: access kept, the PDF and its record are delivered",
      async () => {
        let ran = false;
        afterDraw = async () => {
          ran = true;
        };
        const result = await pdf(carol);
        assert.equal(ran, true);
        assert.deepEqual(result.pdf, PDF);
        assert.equal(result.pageCount, 3);
        const drawn = jobs.at(-1);
        assert.equal(drawn.actor.id, carol.id, "drawn as the requester");
        assert.deepEqual(
          drawn.plan.map((p) => [p.key, p.page]),
          [
            ["s-open", "slide"],
            ["in-1/s-why", "slide"],
            ["in-1/s-how", "slide"],
          ],
        );
        const rows = await exportsOf(carol);
        assert.deepEqual(rows, [
          {
            id: result.record.id,
            document_id: storyId,
            publication_id: storyPublication.publicationId,
          },
        ]);
        assert.equal((await exportAuditOf(carol)).length, 1);
      },
    );

    await t.test(
      "the story's folder grant removed while drawing: no file, no record",
      async () => {
        const { value, error } = await pausedPdf(gus, () =>
          withdraw(team, gus),
        );
        assert.equal(value, undefined, "no PDF is delivered");
        assert.equal(
          publicError(storyExportError(error)).status,
          404,
          String(error?.stack),
        );
        assert.equal(publicError(storyExportError(error)).code, "not-found");
        assert.deepEqual(await exportsOf(gus), []);
        assert.deepEqual(await exportAuditOf(gus), []);
      },
    );

    await t.test(
      "a drawn part's folder grant removed while drawing: no file, no record",
      async () => {
        const { value, error } = await pausedPdf(lee, () =>
          withdraw(library, lee),
        );
        assert.equal(
          value,
          undefined,
          "no PDF with the library's pages is delivered",
        );
        assert.equal(
          publicError(storyExportError(error)).status,
          409,
          String(error?.stack),
        );
        assert.equal(
          publicError(storyExportError(error)).code,
          "export-parts-changed",
        );
        assert.deepEqual(await exportsOf(lee), []);
        assert.deepEqual(await exportAuditOf(lee), []);
        // Drawn again now, the unreadable library include is one placeholder page and the
        // record says so.
        const again = await pdf(lee);
        assert.equal(again.pageCount, 2);
        assert.deepEqual(
          jobs.at(-1).plan.map((p) => p.page),
          ["slide", "placeholder"],
        );
        const parts = (
          await db.query(
            "SELECT status, document_id FROM export_parts WHERE export_id=$1 ORDER BY ordinal",
            [again.record.id],
          )
        ).rows;
        assert.equal(parts[0].document_id, storyId);
        for (const part of parts.slice(1)) {
          assert.notEqual(part.document_id, libraryStory);
          assert.notEqual(part.status, "published");
        }
        assert.ok(libraryPublication.publicationId);
      },
    );

    await t.test(
      "the requester suspended while drawing: no file, no record",
      async () => {
        const { value, error } = await pausedPdf(sid, () => suspend(sid), {
          grantEnds: true,
        });
        assert.equal(value, undefined, "no PDF is delivered");
        assert.equal(publicError(error).status, 401, String(error?.stack));
        assert.deepEqual(await exportsOf(sid), []);
        assert.deepEqual(await exportAuditOf(sid), []);
      },
    );

    /** Ria's PDF with `change` run after the reread, before the record's transaction. */
    async function windowPdf(change) {
      let ran = false;
      const drawn = jobs.length;
      beforeRecord = async () => {
        assert.equal(jobs.length, drawn + 1, "the PDF was drawn first");
        await change();
        ran = true;
      };
      const outcome = await windowExports
        .pdf({ actor: ria, storyId, requestId: randomUUID() })
        .then(
          (value) => ({ value }),
          (error) => ({ error }),
        );
      assert.equal(
        ran,
        true,
        "the change ran between the reread and the record",
      );
      return outcome;
    }

    await t.test(
      "DG-440 control: nothing changes after the reread, the PDF and its record are delivered",
      async () => {
        const { value, error } = await windowPdf(async () => {});
        assert.equal(error, undefined, String(error?.stack));
        assert.deepEqual(value.pdf, PDF);
        assert.equal(value.pageCount, 3);
        assert.deepEqual(await exportsOf(ria), [
          {
            id: value.record.id,
            document_id: storyId,
            publication_id: storyPublication.publicationId,
          },
        ]);
        assert.equal((await exportAuditOf(ria)).length, 1);
      },
    );

    await t.test(
      "DG-440: a drawn part's folder grant removed after the reread: the record's transaction refuses, no file, no record",
      async () => {
        const before = await exportsOf(ria),
          audited = await exportAuditOf(ria);
        assert.equal(before.length, 1);
        const { value, error } = await windowPdf(() => withdraw(library, ria));
        assert.equal(
          value,
          undefined,
          "no PDF with the library's pages is delivered",
        );
        assert.equal(
          publicError(storyExportError(error)).status,
          409,
          String(error?.stack),
        );
        assert.equal(
          publicError(storyExportError(error)).code,
          "export-parts-changed",
        );
        assert.deepEqual(await exportsOf(ria), before);
        assert.deepEqual(await exportAuditOf(ria), audited);
      },
    );

    await t.test(
      "DG-440 control: a draft's record decides its own draft parts as the author, on real facts",
      async () => {
        // Pat owns Team: the story's head draft is theirs to read, and its own slides are
        // draft parts the record's transaction decides with document.read and authoring.
        const manifest = await manifests.manifest({
          actor: pat,
          documentId: storyId,
          view: "revision-live",
        });
        const plan = planRenderPages(manifest, { scenes: null });
        assert.ok(
          plan.some(
            (page) =>
              page.page !== "placeholder" &&
              page.entry.documentId === storyId &&
              !page.entry.publicationId,
          ),
          "the draft draws a part of its own",
        );
        const before = (await exportsOf(pat)).map((row) => row.id);
        const record = await exportRecords.recordStoryPdf({
          actor: pat,
          storyId,
          manifest,
          plan,
          requestId: randomUUID(),
          route: "rt-main",
          revisionId: manifest.revisionId,
        });
        assert.equal(record.view, "revision");
        assert.ok(record.parts.some((part) => part.status === "draft"));
        assert.deepEqual(
          (await exportsOf(pat)).map((row) => row.id).sort(),
          [...before, record.id].sort(),
        );
      },
    );

    await t.test("DG-575: charts placed on a slide", async (t) => {
      // Cora keeps access; Nils never reads the charts; Lena loses them while the PDF is drawn,
      // Rosa between the reread and the record.
      const cora = await employee("Cora"),
        nils = await employee("Nils"),
        lena = await employee("Lena"),
        rosa = await employee("Rosa");
      const asReader = (who) => [who, "reader"];
      const placing = await folderWith(
          "Placing",
          [cora, nils, lena, rosa].map(asReader),
        ),
        charts = await folderWith("Charts", [cora, lena, rosa].map(asReader));
      const chart = async (title) =>
        (
          await content.create({
            actor: pat,
            input: {
              folderId: charts.id,
              title,
              kind: "chart",
              yaml: CHART_STARTERS["chart-only"],
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value.id;
      /** The next revision through the save path, which pins what the text places. */
      const save = async (documentId, yaml) => {
        const d = await record(documentId);
        await content.save({
          actor: pat,
          documentId,
          input: {
            expectedRevisionId: d.headRevisionId,
            yaml,
            schemaVersion: "1",
            summary: "Next version",
            reviewBasePublicationId: d.publicationId ?? null,
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: d.id,
            version: d.version,
          }),
          requestId: randomUUID(),
        });
        return record(documentId);
      };
      const placingText = (drawn, offRoute) => `---
kind: customer-pitch
template: corporate
customer: Fixture
title: Placed charts
story:
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, s-chart]
    - title: Other
      id: rt-other
      stops: [s-open, s-off]
---

--- {#s-open layout=cover}
# Placed charts

--- {#s-chart layout=title-content}
# Delivery this year
::chart-asset{ref=ws/${drawn} caption="Delivery"}

--- {#s-off layout=title-content}
# Another route
::chart-asset{ref=ws/${offRoute} caption="Elsewhere"}
`;
      const placedStory = async (drawn, offRoute) => {
        const text = placingText(drawn, offRoute);
        const id = await story(placing.id, "Placed charts", text);
        await save(id, text);
        return id;
      };

      const drawnChart = await chart("Delivery"),
        otherChart = await chart("Elsewhere");
      const published = await publish(drawnChart),
        otherPublished = await publish(otherChart);
      const placedId = await placedStory(drawnChart, otherChart);
      const placedPublication = await publish(placedId);
      // Pat, who may edit the chart, has saved a newer draft of it.
      const newer = await save(
        drawnChart,
        CHART_STARTERS["chart-only"].replace(
          "Share of orders delivered on time",
          "Revised share of orders on time",
        ),
      );
      assert.notEqual(newer.headRevisionId, published.headRevisionId);
      assert.equal(newer.publicationId, published.publicationId);

      const admitted = (grant, target) =>
        grants.verify({ grant, method: "GET", target, host: HOST }).then(
          ({ actor }) => actor,
          () => null,
        );
      const publicationPath = (id) => `/api/v1/publications/${id}`;
      /** What the last placed PDF's page could read; `change` runs once it has drawn. */
      let placedJob = null,
        afterPlaced = null;
      const placedService = {
        async run(job) {
          const draft = job.pageUrl.endsWith("&render&draft");
          const root = draft
            ? `/api/v1/documents/${draftStory.id}/revisions/${draftStory.headRevisionId}`
            : publicationPath(placedPublication.publicationId);
          const actor = await admitted(
            job.grant,
            `${root}/references?view=live`,
          );
          assert.ok(actor, "the page reads what the story's slides place");
          const { embeds } = draft
            ? await placedReferences.revisionReferences({
                actor,
                documentId: draftStory.id,
                revisionId: draftStory.headRevisionId,
              })
            : await placedReferences.publicationReferences({
                actor,
                publicationId: placedPublication.publicationId,
              });
          placedJob = { grant: job.grant, actor, embeds, reads: {} };
          for (const [name, target] of Object.entries(probes))
            placedJob.reads[name] = Boolean(await admitted(job.grant, target));
          const hook = afterPlaced;
          afterPlaced = null;
          if (hook) await hook();
          return { pdf: PDF, pageCount: 2 };
        },
      };
      let draftStory = null;
      const chartRevision = (d) =>
        `/api/v1/documents/${drawnChart}/revisions/${d.headRevisionId}`;
      const probes = {
        chart: `${publicationPath(published.publicationId)}/snapshot`,
        chartReferences: `${publicationPath(published.publicationId)}/references?view=live`,
        approvedView: `${publicationPath(placedPublication.publicationId)}/references?view=approved`,
        newerDraft: chartRevision(newer),
        publishedRevision: chartRevision(published),
        otherRoute: `${publicationPath(otherPublished.publicationId)}/snapshot`,
      };
      const nothing = Object.fromEntries(
        Object.keys(probes).map((name) => [name, false]),
      );
      const placedExports = (recordStoryPdf) =>
        createStoryExports({
          manifests,
          references: placedReferences,
          renderGrants: grants,
          renderService: placedService,
          records: exportRecordsAdapter({
            records: {
              record: (input) => exportRecords.record(input),
              recordStoryPdf,
            },
          }),
        });
      const exporter = placedExports((input) =>
        exportRecords.recordStoryPdf(input),
      );
      const placedPdf = (actor, extra = {}) =>
        exporter.pdf({
          actor,
          storyId: placedId,
          requestId: randomUUID(),
          ...extra,
        });
      const partsOf = async (exportId) =>
        (
          await db.query(
            `SELECT depth, name, status, document_id, revision_id, publication_id
               FROM export_parts WHERE export_id=$1 ORDER BY ordinal`,
            [exportId],
          )
        ).rows;
      const chartPart = {
        depth: 1,
        name: "chart-asset",
        status: "published",
        document_id: drawnChart,
        revision_id: published.headRevisionId,
        publication_id: published.publicationId,
      };
      const withheld = {
        depth: 1,
        name: "chart-asset",
        status: "restricted",
        document_id: null,
        revision_id: null,
        publication_id: null,
      };
      const refusedAsChanged = async ({ value, error }, person) => {
        assert.equal(value, undefined, "no PDF with the chart is delivered");
        const answer = publicError(storyExportError(error));
        assert.equal(answer.status, 409, String(error?.stack));
        assert.equal(answer.code, "export-parts-changed");
        assert.deepEqual(await exportsOf(person), []);
        assert.deepEqual(await exportAuditOf(person), []);
      };
      const settled = (promise) =>
        promise.then(
          (value) => ({ value }),
          (error) => ({ error }),
        );

      for (const [who, person] of [
        ["a reader", cora],
        ["a person who could edit the chart's newer draft", pat],
      ])
        await t.test(
          `${who}: the published story draws and records the published chart, and reads nothing else`,
          async () => {
            const result = await placedPdf(person);
            assert.deepEqual(placedJob.reads, { ...nothing, chart: true });
            assert.equal(placedJob.actor.id, person.id);
            assert.deepEqual(
              placedJob.embeds.map((e) => [e.status, e.target?.revisionId]),
              [
                ["published", published.headRevisionId],
                ["published", otherPublished.headRevisionId],
              ],
            );
            const parts = await partsOf(result.record.id);
            assert.deepEqual(
              parts.map((p) => p.depth),
              [0, 0, 1],
              "the slide that is not drawn records nothing",
            );
            assert.deepEqual(parts[2], chartPart);
            assert.equal(
              await admitted(placedJob.grant, probes.chart),
              null,
              "the grant ended with its job",
            );
          },
        );

      await t.test(
        "a person who may not read the chart: the PDF is made without it, and neither grant nor record names it",
        async () => {
          const result = await placedPdf(nils);
          assert.deepEqual(placedJob.reads, nothing);
          assert.deepEqual(
            placedJob.embeds.map((e) => [e.status, e.target]),
            [
              ["restricted", undefined],
              ["restricted", undefined],
            ],
          );
          assert.deepEqual((await partsOf(result.record.id))[2], withheld);
        },
      );

      await t.test(
        "the chart's folder grant removed while drawing: no file, no record",
        async () => {
          let ran = false;
          afterPlaced = async () => {
            await withdraw(charts, lena);
            ran = true;
          };
          const outcome = await settled(placedPdf(lena));
          assert.equal(ran, true);
          assert.equal(placedJob.reads.chart, true, "readable when drawn");
          await refusedAsChanged(outcome, lena);
          // Asked again, the chart is withheld and the PDF is made.
          const again = await placedPdf(lena);
          assert.deepEqual((await partsOf(again.record.id))[2], withheld);
        },
      );

      await t.test(
        "the chart's folder grant removed after the reread: the record's transaction refuses",
        async () => {
          let ran = false;
          const late = placedExports(async (input) => {
            await withdraw(charts, rosa);
            ran = true;
            return exportRecords.recordStoryPdf(input);
          });
          const outcome = await settled(
            late.pdf({
              actor: rosa,
              storyId: placedId,
              requestId: randomUUID(),
            }),
          );
          assert.equal(ran, true, "the reread passed");
          await refusedAsChanged(outcome, rosa);
        },
      );

      await t.test(
        "a draft story's PDF draws a chart that was never published, as its one draft revision",
        async () => {
          const draftChart = await chart("Not published");
          const draftHead = await record(draftChart);
          draftStory = await record(await placedStory(draftChart, otherChart));
          const draftPath = `/api/v1/documents/${draftChart}/revisions/${draftHead.headRevisionId}`;
          probes.draftChart = draftPath;
          probes.draftChartReferences = `${draftPath}/references?view=live`;
          const result = await exporter.pdf({
            actor: pat,
            storyId: draftStory.id,
            revisionId: draftStory.headRevisionId,
            requestId: randomUUID(),
          });
          assert.deepEqual(placedJob.reads, {
            ...nothing,
            draftChart: true,
            draftChartReferences: false,
          });
          assert.deepEqual((await partsOf(result.record.id))[2], {
            depth: 1,
            name: "chart-asset",
            status: "draft",
            document_id: draftChart,
            revision_id: draftHead.headRevisionId,
            publication_id: null,
          });
          delete probes.draftChart;
          delete probes.draftChartReferences;
        },
      );

      await t.test(
        "a chart in the Trash is in no PDF, also for a person who could read it",
        async () => {
          const d = await record(drawnChart);
          await createDeletionServices(settings).deleteDocument({
            actor: pat,
            documentId: drawnChart,
            ifMatch: aggregateEtag({
              tenantId,
              kind: "document",
              id: d.id,
              version: d.version,
            }),
            requestId: randomUUID(),
          });
          const result = await placedPdf(cora);
          assert.deepEqual(placedJob.reads, nothing);
          assert.deepEqual((await partsOf(result.record.id))[2], withheld);
        },
      );
    });
  });

  await t.test("Markdown import", async (t) => {
    // Each importer contributes to a folder of their own; the pause runs after the document's
    // create was prepared (read and inspected as the importer), before its write transaction.
    let afterPrepare = null,
      prepared = 0;
    const hooked = {
      ...content,
      preparedCommands: {
        ...content.preparedCommands,
        async prepareCreate(...args) {
          const handle = await content.preparedCommands.prepareCreate(...args);
          prepared += 1;
          const hook = afterPrepare;
          afterPrepare = null;
          if (hook) await hook();
          return handle;
        },
      },
    };
    const imports = createMarkdownImportServices({
      ...settings,
      ...compatibility,
      contentServices: hooked,
      folderServices: folders,
    });
    const bytes = zipOf([
      { name: "notes.md", data: Buffer.from("# Notes\n\nPlain text.\n") },
    ]);
    const documentsIn = async (folder) =>
      (
        await db.query(
          "SELECT id, owner_id FROM documents WHERE folder_id=$1 AND kind='doc'",
          [folder.id],
        )
      ).rows;
    const receiptsOf = async (person) =>
      (
        await db.query(
          "SELECT action FROM audit WHERE actor_id=$1 AND action NOT LIKE 'admin.%'",
          [person.id],
        )
      ).rows.map((r) => r.action);
    /** Preview, then apply with `change` run inside the apply, after prepare. */
    async function pausedImport(actor, folder, change) {
      const preview = await imports.preview({
        actor,
        folderId: folder.id,
        bytes,
        requestId: randomUUID(),
      });
      // A valid shared document: its create is prepared (a draft would not be).
      assert.deepEqual(
        preview.items.map((i) => [i.path, i.action, i.needsFixing === true]),
        [["notes.md", "create", false]],
        JSON.stringify(preview),
      );
      const before = prepared;
      afterPrepare = change;
      const outcome = await imports
        .apply({
          actor,
          folderId: folder.id,
          bytes,
          requestId: randomUUID(),
          expectedPlanDigest: preview.planDigest,
        })
        .then(
          (value) => ({ value }),
          (error) => ({ error }),
        );
      assert.equal(prepared, before + 1, "the create was prepared once");
      assert.equal(afterPrepare, null, "the pause ran");
      return outcome;
    }

    await t.test("control: access kept, the document is created", async () => {
      const ivy = await employee("Ivy");
      const shelf = await folderWith("Shelf", [[ivy, "contributor"]]);
      const { value, error } = await pausedImport(ivy, shelf, async () => {});
      assert.equal(error, undefined, String(error?.stack));
      assert.deepEqual(
        value.results.map((r) => [r.path, r.result]),
        [["notes.md", "created"]],
      );
      const docs = await documentsIn(shelf);
      assert.equal(docs.length, 1);
      assert.equal(docs[0].owner_id, ivy.id);
      assert.ok((await receiptsOf(ivy)).length >= 2, "create and receipt");
    });

    await t.test(
      "folder grant removed after prepare: the item fails, nothing is written",
      async () => {
        const jon = await employee("Jon");
        const shelf = await folderWith("Shelf J", [[jon, "contributor"]]);
        const { value, error } = await pausedImport(jon, shelf, () =>
          withdraw(shelf, jon),
        );
        assert.equal(error, undefined, String(error?.stack));
        assert.deepEqual(
          value.results.map((r) => [r.path, r.result, r.documentId]),
          [["notes.md", "failed", undefined]],
        );
        assert.deepEqual(await documentsIn(shelf), []);
        assert.deepEqual(await receiptsOf(jon), []);
      },
    );

    await t.test(
      "importer suspended after prepare: the import is refused, nothing is written",
      async () => {
        const kim = await employee("Kim");
        const shelf = await folderWith("Shelf K", [[kim, "contributor"]]);
        const { value, error } = await pausedImport(kim, shelf, () =>
          suspend(kim),
        );
        assert.equal(value, undefined);
        assert.equal(publicError(error).status, 401, String(error?.stack));
        assert.deepEqual(await documentsIn(shelf), []);
        assert.deepEqual(await receiptsOf(kim), []);
      },
    );
  });

  await t.test("comment notification", async (t) => {
    // Eve (the control), Fay (loses the folder), Hal (suspended) and Ola (loses the folder after
    // her entry was delivered) read Desk; Bea writes the comments.
    const bea = await employee("Bea"),
      eve = await employee("Eve"),
      fay = await employee("Fay"),
      hal = await employee("Hal"),
      ola = await employee("Ola");
    const desk = await folderWith(
      "Desk",
      [bea, eve, fay, hal, ola].map((who) => [who, "reader"]),
    );
    const notifier = createNotifier({ store, tenantId, administratorEvidence });
    /** The notes the comment service handed over after commit, held until released. */
    const held = [];
    const comments = createCommentServices({
      ...settings,
      ...compatibility,
      notifier: {
        async deliver(note) {
          held.push(note);
          return 0;
        },
      },
    });
    const inbox = createInbox({ ...settings, ...compatibility });
    const doc = (
      await content.create({
        actor: pat,
        input: {
          folderId: desk.id,
          title: "Shop",
          kind: "diagram",
          yaml: diagram,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
    await publish(doc.id);
    const entriesOf = async (person) =>
      (
        await db.query(
          "SELECT event, thread_id FROM notification_entries WHERE recipient_id=$1",
          [person.id],
        )
      ).rows;
    /** Bea's thread mentioning `person`; its note is held, not yet delivered. */
    async function mention(person) {
      const count = held.length;
      const { thread } = await comments.createThread({
        actor: bea,
        documentId: doc.id,
        requestId: randomUUID(),
        anchor: { kind: "element", elementId: "a" },
        body: "Have a look.",
        mentions: [person.id],
      });
      assert.equal(held.length, count + 1, "one note handed over");
      const note = held.at(-1);
      assert.equal(note.event, "comment-new");
      assert.equal(note.threadId, thread.id);
      assert.deepEqual(note.mentions, [person.id]);
      return { thread, note };
    }
    const listed = async (person) =>
      (await inbox.list({ actor: person, position: null, limit: 50 })).items;

    await t.test(
      "control: access kept, the mention is delivered and listed",
      async () => {
        const { thread, note } = await mention(eve);
        assert.ok((await notifier.deliver(note)) >= 1);
        assert.deepEqual(await entriesOf(eve), [
          { event: "comment-mention", thread_id: thread.id },
        ]);
        const items = await listed(eve);
        assert.equal(items.length, 1);
        assert.equal(items[0].event, "comment-mention");
        assert.deepEqual(await inbox.unread({ actor: eve }), {
          unread: 1,
          more: false,
        });
      },
    );

    await t.test(
      "folder grant removed before delivery: the entry is written but withheld at read, nothing listed or counted",
      async () => {
        const { thread, note } = await mention(fay);
        await withdraw(desk, fay);
        await notifier.deliver(note);
        // Delivery does not check folder access: her one entry is stored, and the inbox
        // withholds it when she reads.
        assert.deepEqual(await entriesOf(fay), [
          { event: "comment-mention", thread_id: thread.id },
        ]);
        assert.deepEqual(await listed(fay), []);
        assert.deepEqual(await inbox.unread({ actor: fay }), {
          unread: 0,
          more: false,
        });
        // The owners still hear of it: the delivery itself went through.
        assert.ok(
          (
            await db.query(
              "SELECT 1 FROM notification_entries WHERE recipient_id=$1 AND thread_id=$2",
              [pat.id, note.threadId],
            )
          ).rowCount === 1,
        );
      },
    );

    await t.test(
      "folder grant removed after delivery: the entry is withheld from then on",
      async () => {
        const { note } = await mention(ola);
        assert.ok((await notifier.deliver(note)) >= 1);
        assert.equal((await listed(ola)).length, 1, "listed while she reads");
        await withdraw(desk, ola);
        assert.deepEqual(await listed(ola), []);
        assert.deepEqual(await inbox.unread({ actor: ola }), {
          unread: 0,
          more: false,
        });
      },
    );

    await t.test(
      "recipient suspended before delivery: no entry is written",
      async () => {
        const { note } = await mention(hal);
        await suspend(hal);
        await notifier.deliver(note);
        assert.deepEqual(await entriesOf(hal), []);
        await assert.rejects(
          inbox.list({ actor: hal, position: null, limit: 50 }),
          (error) => publicError(error).status === 401,
        );
      },
    );
  });
});
