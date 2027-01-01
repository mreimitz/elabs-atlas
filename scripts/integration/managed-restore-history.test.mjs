import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  cp,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import pg from "pg";
import { join } from "node:path";
import "../register-css-test-loader.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { clearDesignResolutionCache } from "../../server/managed/design-resolution.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { templateWorld } from "./template-versions-fixture.mjs";
import {
  packageWorld,
  releaseStored,
  themeText,
} from "./design-packages-fixture.mjs";
import { restoreTools } from "./helpers/restore-world.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { BACKUP_MANIFEST_NAME } from "../../server/managed/backup-export-services.mjs";

/**
 * DG-572 C3b on PostgreSQL: what was published, proposed and approved comes back with the
 * documents it belongs to. Each test builds its content through the real services, takes the
 * nightly backup, loses every document, restores with the CLI as the production role, and compares
 * the stored records and what each person may read with what they were.
 */

/** The nightly backup and the restore CLI over the database of a `templateWorld`. */
async function tools(t, w) {
  const temp = await realpath(
    await mkdtemp(join(tmpdir(), "atlas-restore-history-")),
  );
  t.after(() => rm(temp, { recursive: true, force: true }));
  const url = new URL(process.env.ATLAS_DB_TEST_URL);
  url.pathname = `/${w.db.database}`;
  const made = await restoreTools({
    databaseUrl: url.href,
    client: w.db,
    temp,
    tenantId,
    members: randomUUID(),
    settings: {
      store: w.store,
      tenantId,
      clock: Date.now,
      contentCompatibility: createContentCompatibility(),
      catalogCompatibility: createCatalogCompatibility(),
      administratorEvidence: w.administratorEvidence,
    },
  });
  // Runs after the world's own hook, which drops the database the role has rights in.
  t.after(made.close);
  return made;
}

const TABLES = [
  "publications",
  "proposals",
  "proposal_display_metadata",
  "publication_display_metadata",
  "review_approval_receipts",
  "template_review_stories",
  "publication_dependencies",
  "publication_manifest_seals",
  "story_publication_templates",
  "content_theme_publications",
  "document_publication_designs",
  "content_package_publications",
  "design_package_members",
  "design_package_memberships",
  "design_package_draft_members",
  "design_package_proposal_members",
  "copy_origins",
];
/** Which transaction wrote a row, and when a seal was set, are the restore's own. */
const OWN = new Set(["creation_xid", "approval_xid", "sealed_at"]);
const plain = (rows) =>
  rows
    .map((row) =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries(row)
            .filter(([key]) => !OWN.has(key))
            .sort(([a], [b]) => a.localeCompare(b)),
        ),
      ),
    )
    .sort();

/** The stored history, and each live document as it is read. */
async function stored(db) {
  const out = {};
  for (const table of TABLES)
    out[table] = plain((await db.query(`SELECT * FROM ${table}`)).rows);
  // A version between two releases was never shown, so only the named ones come back.
  out.revisions = plain(
    (
      await db.query(
        `SELECT r.id,r.document_id,r.actor_id,r.content_hash,r.schema_version,r.renderer_version,r.summary,r.valid,r.diagnostics,r.review_target_id,r.review_base_publication_id,r.revision_kind,r.created_at,
           (SELECT json_agg(to_json(d) ORDER BY d.kind,d.reference) FROM revision_dependencies d WHERE d.revision_id=r.id) AS dependencies
         FROM revisions r WHERE r.id IN (SELECT revision_id FROM publications UNION SELECT submitted_revision_id FROM proposals UNION SELECT resealed_revision_id FROM proposals UNION SELECT approved_revision_id FROM proposals)`,
      )
    ).rows,
  );
  out.documents = plain(
    (
      await db.query(
        `SELECT d.id,d.publication_id,d.published_as,d.kind,d.visibility,d.owner_id,d.folder_id,d.title,r.content_hash,
           (SELECT f.actor_id FROM revisions f WHERE f.document_id=d.id AND f.parent_revision_id IS NULL) AS author_id
         FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.deleted_at IS NULL`,
      )
    ).rows,
  );
  out.trashed = plain(
    (
      await db.query(
        "SELECT id,kind,visibility FROM documents WHERE deleted_at IS NOT NULL",
      )
    ).rows,
  );
  return out;
}

/**
 * Response fields that say when or how often a row was written, not what it says. A
 * snapshot id is a fresh random token on every read (`server/managed/snapshot-assembly.mjs`,
 * lines 19, 136 and 148), so two reads of the same content never share one.
 */
const VOLATILE = new Set([
  "version",
  "updatedAt",
  "requestId",
  "etag",
  "snapshotId",
]);
const steady = (value) =>
  Array.isArray(value)
    ? value.map(steady)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => !VOLATILE.has(key))
            .map(([key, v]) => [key, steady(v)]),
        )
      : value;

/** Who reads which document, published text and proposal, and what the last two say. */
async function seen(w, people) {
  const ids = async (table) =>
    (await w.db.query(`SELECT id FROM ${table} ORDER BY id`)).rows.map(
      (r) => r.id,
    );
  const out = {};
  const note = async (name, who, path, body) => {
    const { status, json } = await w.get(who, path);
    out[`${name} ${path}`] = body && status === 200 ? steady(json) : status;
  };
  const [documents, proposals] = [
    await ids("documents"),
    await ids("proposals"),
  ];
  for (const [name, who] of Object.entries(people)) {
    for (const id of documents) {
      await note(name, who, `/api/v1/documents/${id}`, false);
      await note(name, who, `/api/v1/documents/${id}/published`, true);
    }
    for (const id of proposals)
      await note(name, who, `/api/v1/proposals/${id}`, true);
  }
  return out;
}

const rowsOf = (report) =>
  report.items.map((i) => ({
    title: i.title ?? i.sourceDocumentId,
    action: i.action,
    reason: i.reason,
    result: i.result,
    code: i.code,
  }));
/** The Personal area of `who`, made if it is not there yet. */
const personalArea = async (w, who) =>
  (
    await createFolderServices({
      store: w.store,
      tenantId,
      clock: Date.now,
      administratorEvidence: w.administratorEvidence,
      directory: w.directory,
    }).ensurePersonalArea({ actor: who.actor, requestId: randomUUID() })
  ).value.id;
/**
 * That `who` sees nothing of `id`, a private release copy in `folderId`, while its author `author`
 * reads it: the folder's listing and its drafts list answer without it (or are refused, for a
 * folder `who` may not open), and a direct read is refused (DG-572). The copy's head is the
 * revision an approved proposal submitted, so it is an archived design draft: its author opens it
 * by id, and nobody's search lists it, its author's included (DG-570).
 */
async function onlyItsAuthorSees(w, { id, folderId, author, who }) {
  const { title } = (
    await w.db.query("SELECT title FROM documents WHERE id=$1", [id])
  ).rows[0];
  const search = `/api/v1/search?query=${encodeURIComponent(title)}&limit=50`;
  const names = async (person, path) => {
    const { status, json } = await w.get(person, path);
    if (person !== author && path !== search && [403, 404].includes(status))
      return false;
    assert.equal(status, 200, path);
    return JSON.stringify(json).includes(id);
  };
  assert.equal(
    (await w.get(author, `/api/v1/documents/${id}`)).status,
    200,
    "its author reads it",
  );
  assert.equal(
    await names(author, search),
    false,
    "an archived design draft is not in its author's search either",
  );
  for (const path of [
    `/api/v1/folders/${folderId}`,
    `/api/v1/documents?view=shared-drafts&folderId=${folderId}&limit=100`,
    search,
  ])
    assert.equal(await names(who, path), false, `${path} names it`);
  assert.ok(
    [403, 404].includes((await w.get(who, `/api/v1/documents/${id}`)).status),
    "a direct read is refused",
  );
}

const allIds = async (db) =>
  (await db.query("SELECT id FROM documents")).rows.map(({ id }) => ({ id }));

/**
 * Backs up, loses every document, restores `--all` and checks that the records, the people's
 * reading and a second run are as they should be. Returns the preview, the applied report and the
 * backup's folder.
 */
async function roundTrip(w, t, { operator, people, argv = [] }) {
  const { exportBackup, cli, lose } = await tools(t, w);
  const before = await stored(w.db);
  const read = await seen(w, people);
  const backup = await exportBackup("backup");
  const missing = new Set(await lose(await allIds(w.db)));
  clearDesignResolutionCache();
  assert.equal((await allIds(w.db)).length, 0, "every document is lost");
  const all = ["--all", ...argv];
  const preview = await cli(operator.actor, all, backup);
  assert.deepEqual(
    rowsOf(preview).filter((r) => r.action !== "create"),
    [],
    "all is planned to come back",
  );
  assert.equal((await allIds(w.db)).length, 0, "a preview writes nothing");
  const applied = await cli(
    operator.actor,
    [...all, "--apply", "--expect-plan", preview.planDigest],
    backup,
  );
  assert.deepEqual(
    rowsOf(applied).filter((r) => r.result !== "created"),
    [],
    "all came back",
  );
  const after = await stored(w.db);
  for (const name of Object.keys(before))
    assert.deepEqual(after[name], before[name], name);
  assert.deepEqual(await seen(w, people), read, "each person reads the same");
  const again = await cli(operator.actor, all, backup);
  assert.deepEqual(
    rowsOf(again).filter((r) => r.action !== "skip-identical"),
    [],
    "a second run has nothing to do",
  );
  return { preview, applied, backup, missing, cli, lose };
}

const drawing = (title, node = "a") =>
  `diagram: "1"\ntitle: ${title}\nkind: architecture\nnodes:\n  - id: ${node}\n`;

test("releases, approvals and proposals come back as they were, and nobody reads more", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand } = w;
  const ada = await w.employee("Ada", [w.adminGroup]),
    reader = await w.employee("Reader");
  await w.grant(brand, ada, "contributor");
  await w.grant(brand, reader, "reader");
  const folders = createFolderServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    directory: w.directory,
  });
  const publicAssets = (
    await folders.ensurePublicArea({
      actor: ada.actor,
      requestId: randomUUID(),
    })
  ).children["public-assets"].id;
  const own = (
    await folders.ensurePersonalArea({
      actor: author.actor,
      requestId: randomUUID(),
    })
  ).value.id;
  const draw = async (who, folderId, title) =>
    (
      await w.content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: drawing(title),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  const ok = (response) => {
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  const decide = async (who, proposal, decision) => {
    const open = await w.review.proposal({
      actor: who.actor,
      proposalId: proposal.id,
    });
    await w.review.decide({
      actor: who.actor,
      proposalId: proposal.id,
      input: { decision, comment: `Decided: ${decision}.` },
      ifMatch: open.etag,
      requestId: randomUUID(),
    });
  };
  /** A private copy of `id`'s newest release with a text of its own, proposed for it. */
  const proposeCopy = async (who, id, node) => {
    const target = await w.record(id);
    const { documentId } = (
      await w.content.copy({
        actor: who.actor,
        input: { sourcePublicationId: target.publicationId },
        requestId: randomUUID(),
      })
    ).value;
    const copy = await w.record(documentId);
    await w.content.save({
      actor: who.actor,
      documentId,
      input: {
        expectedRevisionId: copy.headRevisionId,
        yaml: drawing(target.title, node),
        schemaVersion: "1",
        summary: "From a copy",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: copy.version,
      }),
      requestId: randomUUID(),
    });
    const proposal = await w.review.submit({
      actor: who.actor,
      input: {
        targetDocumentId: id,
        submittedDocumentId: documentId,
        submittedRevisionId: (await w.record(documentId)).headRevisionId,
        expectedPublicationId: target.publicationId,
        summary: "From a copy",
      },
      requestId: randomUUID(),
    });
    return { documentId, proposal };
  };

  // Two releases, a rejected, a withdrawn and an open proposal, and a later unpublished save.
  const flow = await draw(author, brand.id, "Flow");
  ok(await w.publish(flow));
  ok(await w.publish(flow, drawing("Flow", "b")));
  await w.save(author, flow, drawing("Flow", "c"));
  await decide(owner, await w.propose(author, flow), "reject");
  await w.save(author, flow, drawing("Flow", "d"));
  await decide(author, await w.propose(author, flow), "withdraw");
  const asked = await w.propose(author, flow);
  await w.save(author, flow, drawing("Flow", "e"));
  // DG-572 C3c: a comment thread made while reviewing the open proposal, and one on the text.
  const thread = async (proposalId, body) => {
    const id = randomUUID();
    await w.db.query(
      `INSERT INTO comment_threads(id,document_id,proposal_id,anchor,anchor_label,revision_id,mode,created_by,created_at,status)
       SELECT $1,d.id,$3,$4,'a',d.head_revision_id,'comment',$5,now(),'open' FROM documents d WHERE d.id=$2`,
      [
        id,
        flow,
        proposalId,
        { kind: "element", elementId: "a" },
        author.actor.id,
      ],
    );
    await w.db.query(
      "INSERT INTO comment_entries(id,thread_id,author_id,body,mentions,created_at) VALUES($1,$2,$3,$4,'{}'::uuid[],now())",
      [randomUUID(), id, author.actor.id, body],
    );
    return id;
  };
  const onProposal = await thread(asked.id, "On the proposal"),
    onText = await thread(null, "On the text");
  const threads = async () =>
    (
      await w.db.query(
        `SELECT t.id,t.document_id,t.proposal_id,t.anchor,t.created_by,t.status,
           (SELECT json_agg(json_build_object('author',e.author_id,'body',e.body)) FROM comment_entries e WHERE e.thread_id=t.id) AS entries
         FROM comment_threads t ORDER BY t.id`,
      )
    ).rows;
  const threadsBefore = await threads();
  assert.deepEqual(
    threadsBefore.map((r) => [r.id, r.proposal_id]).sort(),
    [
      [onProposal, asked.id],
      [onText, null],
    ].sort(),
  );
  // Its newest version is its release.
  const still = await draw(author, brand.id, "Still");
  ok(await w.publish(still));
  // A release from another person's private copy, and an open one. An approved copy is never in
  // the Trash: the release holds its text (migration 005), and a copy in the Trash is never
  // approved. It comes back as it was, beside its release.
  const joint = await draw(author, brand.id, "Joint");
  ok(await w.publish(joint));
  const approved = await proposeCopy(ada, joint, "f");
  ok(await w.approve(owner, approved.proposal));
  const open = await proposeCopy(ada, joint, "g");
  // Never published.
  const draft = await draw(author, brand.id, "Only a draft");
  // From a Personal area into Public: approved, rejected and open.
  const share = async (title) => {
    const id = await draw(author, own, title);
    const proposal = await w.review.submit({
      actor: author.actor,
      input: {
        targetFolderId: publicAssets,
        submittedDocumentId: id,
        submittedRevisionId: (await w.record(id)).headRevisionId,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return { id, proposal };
  };
  const shared = await share("Shared"),
    refused = await share("Refused");
  ok(await w.approve(ada, shared.proposal));
  await decide(ada, refused.proposal, "reject");
  // DG-610: an open proposal whose stored redraw comes back with it. The service stores a redraw
  // only for a text a brand rule refuses, so a trigger of this test sets it on a plain one;
  // `stored` compares every column of a proposal, before and after.
  let redrawn;
  try {
    await w.db
      .query(`CREATE FUNCTION zz_fixture_redraw() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN NEW.redraw_design:='corporate'; RETURN NEW; END $$`);
    await w.db.query(
      "CREATE TRIGGER zz_fixture_redraw BEFORE INSERT ON proposals FOR EACH ROW EXECUTE FUNCTION zz_fixture_redraw()",
    );
    redrawn = await share("Asked for");
  } finally {
    // With its trigger.
    await w.db.query("DROP FUNCTION IF EXISTS zz_fixture_redraw() CASCADE");
  }
  const redraws = async () =>
    (
      await w.db.query(
        "SELECT id,redraw_design FROM proposals WHERE redraw_design IS NOT NULL",
      )
    ).rows;
  const redrawsBefore = [
    { id: redrawn.proposal.id, redraw_design: "corporate" },
  ];
  assert.deepEqual(await redraws(), redrawsBefore);

  const people = { owner, author, stranger, ada, reader };
  const { preview, applied, backup, cli, lose } = await roundTrip(w, t, {
    operator: ada,
    people,
  });
  const historyOf = (report, id) =>
    report.items.find((i) => i.sourceDocumentId === id).history;
  assert.deepEqual(historyOf(preview, flow), {
    versions: 4,
    publications: 2,
    proposals: 5,
    openProposals: 1,
  });
  assert.equal(historyOf(applied, still).keepsNewestVersion, true);
  // The thread made while reviewing the proposal comes back with it, as it was.
  assert.deepEqual(await threads(), threadsBefore);
  assert.deepEqual(await redraws(), redrawsBefore);
  const detailsOf = (report, id) =>
    report.items.find((i) => i.sourceDocumentId === id).details;
  assert.equal(detailsOf(applied, flow).comments, 2);
  assert.equal(detailsOf(applied, flow).commentsLeftOut ?? 0, 0);
  // Ada's copy comes back by itself, so no draft comes back beside the release: the report leaves
  // a count of none out.
  assert.equal(historyOf(applied, joint).draftsBeside, undefined);
  assert.equal(historyOf(applied, draft), undefined);
  // The text on top of the releases says what it is; the one that is a release gets none.
  const summaries = async (id) =>
    (
      await w.db.query(
        "SELECT r.summary FROM revisions r JOIN documents d ON d.head_revision_id=r.id WHERE d.id=$1",
        [id],
      )
    ).rows[0].summary;
  assert.equal(await summaries(flow), "Restored from a backup");
  assert.notEqual(await summaries(still), "Restored from a backup");
  // A restore approves nothing: the open proposal is decided here, by a person.
  ok(await w.approve(owner, open.proposal));

  // Without the history, on request: the texts alone, none of them published.
  await lose(await allIds(w.db));
  const texts = [
    "--all",
    "--skip-review-history",
    "--fallback-folder",
    brand.id,
  ];
  const bare = await cli(ada.actor, texts, backup);
  await cli(
    ada.actor,
    [...texts, "--apply", "--expect-plan", bare.planDigest],
    backup,
  );
  const { rows: counts } = await w.db.query(
    "SELECT (SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM proposals) AS proposals,(SELECT count(*)::int FROM documents WHERE publication_id IS NOT NULL) AS published,(SELECT count(*)::int FROM documents) AS documents",
  );
  assert.deepEqual(counts[0], {
    publications: 0,
    proposals: 0,
    published: 0,
    documents: bare.items.filter((i) => i.action === "create").length,
  });
  assert.equal(
    (await w.get(stranger, `/api/v1/documents/${flow}`)).status,
    404,
  );
  // Without its proposal, the thread made while reviewing it stays out and is counted.
  assert.deepEqual(
    (await threads()).map((r) => [r.id, r.proposal_id]),
    [[onText, null]],
  );
  assert.equal(detailsOf(bare, flow).comments, 1);
  assert.equal(detailsOf(bare, flow).commentsLeftOut, 1);

  // A backup an older release made names no creation dates: each document is dated to the
  // restore. The round trip above showed that a newer one keeps them.
  const older = `${backup}-older`;
  await cp(backup, older, { recursive: true });
  const path = join(older, BACKUP_MANIFEST_NAME),
    manifest = JSON.parse(await readFile(path, "utf8"));
  assert.ok(
    manifest.items.length &&
      manifest.items.every((i) => typeof i.createdAt === "string"),
    "a backup names when each document was made",
  );
  for (const item of manifest.items) delete item.createdAt;
  await writeFile(path, JSON.stringify(manifest));
  await lose(await allIds(w.db));
  const dated = async () =>
    (await w.db.query("SELECT created_at FROM documents")).rows.map(
      (r) => r.created_at,
    );
  const {
    rows: [{ now: started }],
  } = await w.db.query("SELECT clock_timestamp() AS now");
  const poorer = await cli(ada.actor, ["--all"], older);
  await cli(
    ada.actor,
    ["--all", "--apply", "--expect-plan", poorer.planDigest],
    older,
  );
  const dates = await dated();
  assert.ok(dates.length, "the older backup restores");
  for (const date of dates)
    assert.ok(date >= started, "a document of an older backup is dated now");
});

test("a design with more than 33 releases comes back with its whole chain and what uses it", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, theo, dora, nick, ids } = d;
  await w.grant(w.brand, erin, "contributor");
  const texts = Array.from({ length: 35 }, (_, i) =>
    themeText(`1.5.${i}`, i % 2 ? "#007a38" : "#009845"),
  );
  await releaseStored(w.store, paula.actor, ids.theme, texts, {
    draftFolderId: await personalArea(w, paula),
  });
  const story = await d.story("On the theme"),
    paper = await d.paper("A paper");
  const drawn = [await d.versions(story), await d.versions(paper)];
  const { applied } = await roundTrip(w, t, {
    operator: erin,
    people: { owner: w.owner, author: w.author, paula, theo, dora, nick },
  });
  assert.equal(
    applied.items.find((i) => i.sourceDocumentId === ids.theme).history
      .publications,
    36,
  );
  assert.deepEqual([await d.versions(story), await d.versions(paper)], drawn);
  // It is released again as before.
  const next = await d.draftOf(paula, {
    sourcePublicationId: (await w.record(ids.theme)).publicationId,
  });
  await d.saveDraft(paula, next.documentId, themeText("1.6.0"));
  const submitted = await d.submit(paula, ids.theme, next.documentId);
  assert.equal(submitted.status, 201, submitted.body);
  d.published(await w.approve(paula, submitted.json));
  assert.equal(await d.currentVersion(ids.theme), "1.6.0");
});

test("a theme package comes back with its versions, its drafts and the one never published", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, theo, dora, nick, sections } = d;
  await w.grant(w.brand, erin, "contributor");
  const story = await d.story("On the package");
  await d.backfill();
  const released = await d.propose(
    paula,
    { theme: themeText("1.5.0", "#007a38") },
    "1.1.0",
  );
  d.published(await w.approve(erin, released.p));
  const open = await d.propose(
    paula,
    { theme: themeText("1.6.0", "#006a30") },
    "1.2.0",
  );
  // A package that was never published, proposed as a new document.
  const fresh = await d.draftOf(paula, {
    newPackage: { name: "autumn", label: "Autumn" },
  });
  const proposed = await w.post(paula, "/api/v1/proposals", {
    targetFolderId: sections["design-themes"].id,
    submittedDocumentId: fresh.documentId,
    submittedRevisionId: (await w.record(fresh.documentId)).headRevisionId,
    expectedPublicationId: null,
    summary: "A new package",
  });
  assert.equal(proposed.status, 201, proposed.body);
  const drawn = await d.versions(story),
    packages = await d.packageVersions();
  // The members to lose: roundTrip compares these rows, and the story reads its design through
  // the package, so neither comparison may pass on nothing.
  const members = (
    await w.db.query(
      "SELECT (SELECT count(*)::int FROM design_package_members) AS members,(SELECT count(*)::int FROM design_package_memberships) AS memberships",
    )
  ).rows[0];
  assert.ok(members.members > 0 && members.memberships > 0, "members exist");
  assert.ok(drawn[0], "the story reads its design through the package");
  await roundTrip(w, t, {
    operator: erin,
    people: {
      owner: w.owner,
      author: w.author,
      erin,
      paula,
      theo,
      dora,
      nick,
    },
  });
  assert.deepEqual(await d.versions(story), drawn);
  assert.deepEqual(await d.packageVersions(), packages);
  // Both open proposals are still approved by a person, each as a whole.
  d.published(await w.approve(erin, open.p));
  assert.deepEqual(await d.packageVersions(), [...packages, "1.2.0"]);
  d.published(await w.approve(erin, proposed.json));
});

test(
  "a release copy that cannot come back returns live and private beside its release, and the restore ends",
  { timeout: 300_000 },
  async (t) => {
    const d = await packageWorld(t);
    const { w, erin, paula, theo, ids, sections } = d;
    await w.grant(w.brand, erin, "contributor");
    const area = await personalArea(w, paula);
    await releaseStored(
      w.store,
      paula.actor,
      ids.theme,
      [themeText("1.5.0", "#007a38"), themeText("1.5.1", "#009845")],
      { draftFolderId: area },
    );
    const copies = (
      await w.db.query(
        "SELECT revision_document_id AS id FROM publications WHERE document_id=$1 AND revision_document_id<>$1",
        [ids.theme],
      )
    ).rows.map(({ id }) => id);
    assert.ok(copies.length >= 2, "the releases were made from copies");
    const releases = async () =>
      (
        await w.db.query(
          "SELECT count(*)::int AS n FROM publications WHERE document_id=$1",
          [ids.theme],
        )
      ).rows[0].n;
    const released = await releases();
    const { exportBackup, cli, lose } = await tools(t, w);
    const backup = await exportBackup("backup");
    await lose(await allIds(w.db));
    clearDesignResolutionCache();
    // The server was set up again: Paula is known, but has no Personal area yet, so her copies
    // have nowhere to go. Their releases still need them (DG-572: this decided for ever).
    await w.db.query("BEGIN");
    await w.db.query("SET LOCAL session_replication_role = replica");
    await w.db.query("DELETE FROM folders WHERE id=$1", [area]);
    await w.db.query("COMMIT");

    const preview = await cli(erin.actor, ["--all"], backup);
    const row = (report, id) =>
      report.items.find((i) => i.sourceDocumentId === id);
    for (const id of copies)
      assert.deepEqual(
        [row(preview, id).action, row(preview, id).reason],
        ["rejected", "personal-area-missing"],
      );
    assert.equal(row(preview, ids.theme).action, "create");
    const applied = await cli(
      erin.actor,
      ["--all", "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    assert.equal(
      row(applied, ids.theme).result,
      "created",
      JSON.stringify(row(applied, ids.theme)),
    );
    assert.equal(row(applied, ids.theme).history.publications, released);
    assert.equal(row(applied, ids.theme).history.draftsBeside, copies.length);
    assert.equal(await releases(), released);
    // Correct: each copy comes back live and private to Paula beside the design, because its
    // release holds its text and migration 005 forbids trashing such a copy.
    const themes = sections["design-themes"].id;
    assert.equal(
      (
        await w.db.query("SELECT folder_id AS f FROM documents WHERE id=$1", [
          ids.theme,
        ])
      ).rows[0].f,
      themes,
    );
    for (const id of copies) {
      assert.deepEqual(row(applied, id).history.backBeside, {
        documentId: ids.theme,
        reason: "release-needs-its-text",
      });
      assert.deepEqual(
        (
          await w.db.query(
            'SELECT folder_id AS "folderId",deleted_at IS NOT NULL AS trashed,visibility,owner_id AS "ownerId" FROM documents WHERE id=$1',
            [id],
          )
        ).rows[0],
        {
          folderId: themes,
          trashed: false,
          visibility: "private",
          ownerId: paula.actor.id,
        },
      );
      // Theo adds designs to the section too, and sees nothing of Paula's copy.
      await onlyItsAuthorSees(w, {
        id,
        folderId: themes,
        author: paula,
        who: theo,
      });
    }
  },
);

test(
  "a release copy its author moved into the Design section returns beside its release, or where its author reads it",
  { timeout: 300_000 },
  async (t) => {
    // Paula may add designs to the section, so she may move her own private copy there; nobody
    // else reads it there (a private document is its author's alone). A restore writes no draft
    // into a curated area, so the copy has a place of its own only when the operator names a
    // fallback folder; without one, its release brings it back beside the design all the same.
    // Paula cannot read the fallback folder and a restore grants nobody a folder, so with one
    // her copy goes to the top of her Personal area, or, with no area, is refused (DG-572).
    for (const mode of ["no-fallback", "fallback", "fallback-no-area"]) {
      const fallback = mode !== "no-fallback";
      const d = await packageWorld(t);
      const { w, erin, paula, theo, ids, sections } = d;
      await w.grant(w.brand, erin, "contributor");
      const area = await personalArea(w, paula);
      await releaseStored(
        w.store,
        paula.actor,
        ids.theme,
        [themeText("1.5.0", "#007a38"), themeText("1.5.1", "#009845")],
        { draftFolderId: area },
      );
      const copyOf = async (n) =>
        (
          await w.db.query(
            "SELECT revision_document_id AS id FROM publications WHERE document_id=$1 AND revision_document_id<>$1 ORDER BY number",
            [ids.theme],
          )
        ).rows.map(({ id }) => id)[n];
      const [moved, stays] = [await copyOf(0), await copyOf(1)];
      const themes = sections["design-themes"].id;
      const moves = createMoveServices({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      });
      const preview = await moves.preview({
        actor: paula.actor,
        kind: "document",
        resourceId: moved,
        destinationFolderId: themes,
        requestId: randomUUID(),
      });
      await moves.commit({
        actor: paula.actor,
        kind: "document",
        resourceId: moved,
        ifMatch: preview.sourceEtag,
        requestId: randomUUID(),
        input: {
          previewId: preview.id,
          destinationFolderId: preview.destinationFolderId,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: false,
        },
      });
      const placeOf = async (id) =>
        (
          await w.db.query(
            'SELECT folder_id AS "folderId",deleted_at IS NOT NULL AS trashed,visibility,owner_id AS "ownerId" FROM documents WHERE id=$1',
            [id],
          )
        ).rows[0];
      assert.equal(
        (await placeOf(moved)).folderId,
        themes,
        "the move was made",
      );
      const releases = async () =>
        (
          await w.db.query(
            "SELECT array_agg(revision_document_id::text||':'||revision_id::text ORDER BY number) AS r FROM publications WHERE document_id=$1",
            [ids.theme],
          )
        ).rows[0].r;
      const released = await releases();
      const grantsOfPaula = async () =>
        (
          await w.db.query(
            "SELECT g.folder_id::text||':'||g.role AS g FROM folder_grants g JOIN subjects s ON s.object_id=g.object_id AND s.tenant_id=g.tenant_id WHERE g.principal_type='user' AND s.id=$1 ORDER BY 1",
            [paula.actor.id],
          )
        ).rows.map(({ g }) => g);
      const grantedBefore = await grantsOfPaula();
      const { exportBackup, cli, lose } = await tools(t, w);
      const backup = await exportBackup(`backup-${mode}`);
      await lose(await allIds(w.db));
      clearDesignResolutionCache();
      // The server was set up again and Paula has not signed in yet: no Personal area.
      if (mode === "fallback-no-area") {
        await w.db.query("BEGIN");
        await w.db.query("SET LOCAL session_replication_role = replica");
        await w.db.query("DELETE FROM folders WHERE id=$1", [area]);
        await w.db.query("COMMIT");
      }

      const flags = [
        "--all",
        ...(fallback ? ["--fallback-folder", w.brand.id] : []),
      ];
      const planned = await cli(erin.actor, flags, backup);
      const row = (report, id) =>
        report.items.find((i) => i.sourceDocumentId === id);
      const applied = await cli(
        erin.actor,
        [...flags, "--apply", "--expect-plan", planned.planDigest],
        backup,
      );
      assert.equal(
        row(applied, ids.theme).result,
        "created",
        JSON.stringify(row(applied, ids.theme)),
      );
      assert.deepEqual(await releases(), released, "every release is kept");
      const beside = (id) => {
        assert.deepEqual(row(applied, id).history.backBeside, {
          documentId: ids.theme,
          reason: "release-needs-its-text",
        });
      };
      const privateTo = async (id, folderId) =>
        assert.deepEqual(await placeOf(id), {
          folderId,
          trashed: false,
          visibility: "private",
          ownerId: paula.actor.id,
        });
      assert.equal((await placeOf(ids.theme)).folderId, themes);
      if (mode === "fallback") {
        // Correct: Paula reads no part of the fallback folder, so her copy goes to the top of her
        // Personal area, live and still private, where she opens it directly; nobody is granted
        // a folder and nothing goes to the Trash.
        assert.deepEqual(
          [row(applied, stays).result, (await placeOf(stays)).folderId],
          ["created", area],
          "the copy in her Personal area comes back there",
        );
        assert.equal(row(applied, moved).result, "created");
        assert.equal(
          (await w.get(paula, `/api/v1/documents/${moved}`)).status,
          200,
          "Paula opens her copy directly",
        );
        assert.equal(row(applied, moved).folderSource, "personal-area");
        await privateTo(moved, area);
        assert.deepEqual(
          await grantsOfPaula(),
          grantedBefore,
          "Paula is granted nothing",
        );
        assert.equal(row(applied, ids.theme).history.draftsBeside, undefined);
        assert.equal(row(applied, moved).history?.backBeside, undefined);
        // Another contributor of the fallback folder sees nothing of it.
        await onlyItsAuthorSees(w, {
          id: moved,
          folderId: area,
          author: paula,
          who: w.author,
        });
      } else if (mode === "fallback-no-area") {
        // Correct: no folder Paula reads takes her copies, so both are refused, each with its
        // reason, and their release brings them back beside the design, private to her.
        assert.deepEqual(
          [row(applied, moved).action, row(applied, moved).reason],
          ["rejected", "fallback-unreadable-by-author"],
        );
        assert.deepEqual(
          [row(applied, stays).action, row(applied, stays).reason],
          ["rejected", "personal-area-missing"],
        );
        for (const id of [moved, stays]) {
          beside(id);
          await privateTo(id, themes);
        }
        assert.equal(row(applied, ids.theme).history.draftsBeside, 2);
        await onlyItsAuthorSees(w, {
          id: moved,
          folderId: themes,
          author: paula,
          who: theo,
        });
      } else {
        // Correct: no folder takes the copy (a restore writes no draft into a curated area), but
        // its release needs its text, so it comes back live and private to Paula beside the
        // design; migration 005 forbids trashing a copy whose text a release holds.
        assert.deepEqual(
          [row(applied, stays).result, (await placeOf(stays)).folderId],
          ["created", area],
          "the copy in her Personal area comes back there",
        );
        assert.deepEqual(
          [row(applied, moved).action, row(applied, moved).reason],
          ["rejected", "folder-missing"],
        );
        beside(moved);
        await privateTo(moved, themes);
        assert.equal(row(applied, ids.theme).history.draftsBeside, 1);
        await onlyItsAuthorSees(w, {
          id: moved,
          folderId: themes,
          author: paula,
          who: theo,
        });
      }
    }
  },
);

test("a forged restore mark turns no check off: only the transaction's own restore record does", async (t) => {
  const w = await templateWorld(t);
  const { runtimeUrl } = await tools(t, w);
  const own = await personalArea(w, w.author);
  const draw = async (title) =>
    (
      await w.content.create({
        actor: w.author.actor,
        input: {
          folderId: own,
          title,
          kind: "diagram",
          yaml: drawing(title),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  const linked = await draw("Linked"),
    elsewhere = await draw("Elsewhere");
  // The production role, which may append any audit row it likes.
  const rt = new pg.Client({ connectionString: runtimeUrl });
  await rt.connect();
  const audit = (action, version = null) =>
    rt
      .query(
        "INSERT INTO public.audit(id,actor_id,action,resource_id,resource_version,request_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
        [
          randomUUID(),
          w.author.actor.id,
          action,
          linked,
          version,
          randomUUID(),
        ],
      )
      .then(({ rows }) => rows[0].id);
  // A link to a release only an approval writes, as a save writes a change (the next version, with
  // its audit row): the ordinary check refuses it.
  const link = async () => {
    const { rows } = await rt.query(
      "UPDATE public.documents SET published_as=$2, version=version+1 WHERE id=$1 RETURNING version",
      [linked, elsewhere],
    );
    await audit("document.update", rows[0].version);
  };
  const mark = (value) =>
    rt.query("SELECT set_config('atlas.restore_run',$1,true)", [value]);
  // Each case on its own, so that one honoured forgery does not hide another.
  const refused = (name, prepare) =>
    t.test(name, async () => {
      await rt.query("BEGIN");
      try {
        await mark(await prepare());
        assert.equal(
          (
            await rt.query(
              "SELECT public.atlas_restoring_history() AS honoured",
            )
          ).rows[0].honoured,
          false,
          `${name}: the mark is not honoured`,
        );
        await assert.rejects(
          link(),
          /publication link written once by approval/,
          name,
        );
      } finally {
        await rt.query("ROLLBACK");
      }
    });
  try {
    // A real restore record of an earlier transaction, committed.
    await rt.query("BEGIN");
    const earlier = await audit("operator.restore.history");
    await rt.query("COMMIT");
    await refused("a random id with no record", () => randomUUID());
    await refused("a record of this transaction with another action", () =>
      audit("document.update"),
    );
    await refused("a restore record of an earlier transaction", () => earlier);
    await refused("not an id at all", () => "not-a-uuid'; SELECT 1 --");
    // The same change with this transaction's own restore record is accepted.
    await rt.query("BEGIN");
    try {
      await mark(await audit("operator.restore.history"));
      await link();
      await rt.query("SET CONSTRAINTS ALL IMMEDIATE");
      assert.equal(
        (
          await rt.query(
            "SELECT published_as FROM public.documents WHERE id=$1",
            [linked],
          )
        ).rows[0].published_as,
        elsewhere,
      );
    } finally {
      await rt.query("ROLLBACK");
    }
  } finally {
    // Before the world's hooks drop the role and the database.
    await rt.end();
  }
});
