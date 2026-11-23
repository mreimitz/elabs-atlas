import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-208 on PostgreSQL: comments on a Markdown document. Text, block, chart
 * and embed threads are refused unless their target is in the revision the
 * person sees; every save re-anchors them in the saving transaction (plan §8
 * criterion 2): editing another sentence keeps a text anchor, deleting the
 * quoted sentence turns it into a block anchor that keeps the old quote,
 * deleting the block (its heading id) orphans it and lists it as orphaned, a
 * chart part or figure gone from its block orphans its thread, and "Restore
 * as new draft" of an older revision restores them without manual steps.
 * Adding, replying to and resolving comments leaves every revision's
 * Markdown byte-identical and writes no revision. A draft-access re-attach
 * of a publication thread to a document anchor keeps the reader copy where
 * it is (the allow-list: only element and story anchors move it).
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
const refused = (code) => (error) => {
  assert.equal(error?.name, "StoreError", String(error));
  assert.equal(error.code, code);
  return true;
};

test("document comments on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_comments_${randomUUID().replaceAll("-", "")}`;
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
    return {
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
  }
  // Pat and Dave own the folder; Eve reads it.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve");
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const comments = createCommentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const desk = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.id, dave.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      for (const [actor, role] of [
        [pat, "folder-owner"],
        [dave, "folder-owner"],
        [eve, "reader"],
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
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (title, kind, text) =>
    (
      await content.create({
        actor: pat,
        input: {
          folderId: desk.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (id, text) =>
    content.save({
      actor: pat,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  const restore = async (id, revisionId) =>
    content.restoreRevision({
      actor: pat,
      documentId: id,
      input: {
        revisionId,
        expectedRevisionId: (await row(id)).head_revision_id,
        summary: "Restore",
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  async function publish(documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: pat,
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
    return (await row(documentId)).publication_id;
  }

  const figure = await create(
    "Flow",
    "diagram",
    'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n',
  );
  // Published first, so the document's pin of it has publication authority
  // and the document can be published.
  await publish(figure.id);
  const FIGURE = `ws/${figure.id}`;
  const MARKDOWN = [
    "# Overview {#intro}",
    "",
    "Atlas keeps *every* diagram as YAML. It renders them in two lenses.",
    "",
    "## Numbers {#data}",
    "",
    ':::chart{type=bar title="Sales"}',
    "Region,Sales,Cost",
    "North,10,4",
    "South,7,3",
    ":::",
    "",
    `::diagram{ref=${FIGURE}}`,
    "",
  ].join("\n");
  const doc = await create("Review", "doc", MARKDOWN);
  const r1 = doc.headRevisionId;
  const v1 = await publish(doc.id);

  const thread = (actor, anchor, body = "Check this.") =>
    comments.createThread({
      actor,
      documentId: doc.id,
      requestId: randomUUID(),
      anchor,
      body,
    });
  const stored = async (id) =>
    (
      await db.query(
        "SELECT anchor, orphaned, orphaned_revision_id, published_anchor FROM comment_threads WHERE id=$1",
        [id],
      )
    ).rows[0];
  const hashes = async () =>
    (
      await db.query(
        "SELECT id, md5(source_bytes) AS h FROM revisions WHERE document_id=$1 ORDER BY id",
        [doc.id],
      )
    ).rows;

  // Anchors are refused unless their target is in the revision.
  for (const anchor of [
    { kind: "text", blockId: "intro", quote: "three lenses" },
    { kind: "text", blockId: "gone", quote: "two lenses" },
    { kind: "block", blockId: "gone" },
    { kind: "chart", blockId: "data", series: "Margin" },
    { kind: "chart", blockId: "intro", series: "Sales" },
    { kind: "embed", blockId: "intro", ref: FIGURE },
  ])
    await assert.rejects(thread(pat, anchor), refused("invalid-input"));

  // Adding, replying to and resolving comments leaves the Markdown exactly
  // as it was and writes no revision.
  const before = await hashes();
  const lenses = (
    await thread(pat, { kind: "text", blockId: "intro", quote: "two lenses" })
  ).thread;
  const keeps = (
    await thread(pat, {
      kind: "text",
      blockId: "intro",
      quote: "Atlas keeps every diagram as YAML.",
    })
  ).thread;
  const bar = (
    await thread(pat, {
      kind: "chart",
      blockId: "data",
      series: "Cost",
      category: "North",
    })
  ).thread;
  const placement = (
    await thread(pat, { kind: "embed", blockId: "data", ref: FIGURE })
  ).thread;
  const section = (await thread(pat, { kind: "block", blockId: "data" }))
    .thread;
  // Eve reads the publication and comments on it.
  const eves = (
    await thread(eve, { kind: "text", blockId: "intro", quote: "two lenses" })
  ).thread;
  assert.equal(eves.publicationId, v1);
  await comments.reply({
    actor: eve,
    threadId: eves.id,
    requestId: randomUUID(),
    body: "Agreed.",
  });
  const resolved = (
    await thread(pat, { kind: "block", blockId: "intro" }, "Done soon.")
  ).thread;
  await comments.updateThread({
    actor: pat,
    threadId: resolved.id,
    requestId: randomUUID(),
    status: "resolved",
  });
  assert.deepEqual(await hashes(), before, "the Markdown is byte-identical");
  assert.equal((await row(doc.id)).head_revision_id, r1, "no revision written");

  // Editing another sentence of the block keeps the text anchor; the edited
  // sentence's own thread falls back to its block and keeps its quote.
  await save(
    doc.id,
    MARKDOWN.replace(
      "Atlas keeps *every* diagram",
      "Atlas stores each diagram",
    ),
  );
  assert.deepEqual((await stored(lenses.id)).anchor, {
    kind: "text",
    blockId: "intro",
    quote: "two lenses",
  });
  assert.deepEqual((await stored(keeps.id)).anchor, {
    kind: "block",
    blockId: "intro",
    quote: "Atlas keeps every diagram as YAML.",
  });
  assert.equal((await stored(keeps.id)).orphaned, false);

  // Deleting the quoted sentence: a block anchor showing the old quote.
  await save(doc.id, MARKDOWN.replace(" It renders them in two lenses.", ""));
  const fellBack = await comments.getThread({
    actor: pat,
    threadId: lenses.id,
  });
  assert.deepEqual(fellBack.thread.anchor, {
    kind: "block",
    blockId: "intro",
    quote: "two lenses",
  });
  assert.equal(fellBack.thread.orphaned, false);
  // The reader copy is the publication's: Eve still sees her text anchor.
  assert.deepEqual(
    (await comments.getThread({ actor: eve, threadId: eves.id })).thread.anchor,
    { kind: "text", blockId: "intro", quote: "two lenses" },
  );

  // Deleting the block (its heading id) orphans its threads at that
  // revision; a chart series and a figure gone from their block orphan
  // theirs; the plain block thread stays. The panel lists them as orphaned.
  // The heading takes another id: sent without one, a save gives it its
  // lost id back (DG-317), and the block would stay.
  await save(
    doc.id,
    MARKDOWN.replace("# Overview {#intro}", "# Overview {#overview}")
      .replace("Region,Sales,Cost", "Region,Sales,Margin")
      .replace(`::diagram{ref=${FIGURE}}`, ""),
  );
  const r4 = (await row(doc.id)).head_revision_id;
  for (const id of [lenses.id, keeps.id, bar.id, placement.id])
    assert.deepEqual(
      {
        orphaned: (await stored(id)).orphaned,
        at: (await stored(id)).orphaned_revision_id,
      },
      { orphaned: true, at: r4 },
      id,
    );
  assert.equal((await stored(section.id)).orphaned, false);
  // A resolved thread is left as it is.
  assert.equal((await stored(resolved.id)).orphaned, false);
  const listed = await comments.listThreads({
    actor: pat,
    documentId: doc.id,
    status: "all",
  });
  assert.deepEqual(
    listed.threads
      .filter((x) => x.orphaned)
      .map((x) => x.id)
      .sort(),
    [lenses.id, keeps.id, bar.id, placement.id, eves.id].sort(),
  );

  // Restore as new draft of the first revision re-anchors without manual
  // steps: every orphaned thread is back on its target.
  await restore(doc.id, r1);
  const r5 = (await row(doc.id)).head_revision_id;
  assert.notEqual(r5, r1, "a restore appends a revision");
  for (const id of [lenses.id, keeps.id, bar.id, placement.id, eves.id])
    assert.deepEqual(
      {
        orphaned: (await stored(id)).orphaned,
        at: (await stored(id)).orphaned_revision_id,
      },
      { orphaned: false, at: null },
      id,
    );
  assert.deepEqual((await stored(bar.id)).anchor, {
    kind: "chart",
    blockId: "data",
    series: "Cost",
    category: "North",
  });
  // Eve's draft anchor fell back with the others; the reader copy did not.
  assert.deepEqual((await stored(eves.id)).anchor, {
    kind: "block",
    blockId: "intro",
    quote: "two lenses",
  });

  // A draft-access re-attach of Eve's publication thread to a block the
  // publication has keeps the reader copy where it was: only element and
  // story anchors move it.
  const moved = await comments.updateThread({
    actor: pat,
    threadId: eves.id,
    requestId: randomUUID(),
    anchor: { kind: "block", blockId: "data" },
    anchorLabel: "Draft wording",
  });
  assert.deepEqual(moved.thread.anchor, { kind: "block", blockId: "data" });
  const eveSees = (await comments.getThread({ actor: eve, threadId: eves.id }))
    .thread;
  assert.deepEqual(
    { anchor: eveSees.anchor, label: eveSees.anchorLabel },
    {
      anchor: { kind: "text", blockId: "intro", quote: "two lenses" },
      label: "",
    },
  );
  assert.deepEqual((await stored(eves.id)).published_anchor, {
    kind: "text",
    blockId: "intro",
    quote: "two lenses",
  });

  // Owner decisions 2026-10-27. (5) The text before the first heading is
  // the `_opening` block: commentable while the Markdown stays byte-identical.
  // (1) A reader comments in View mode exactly as on a diagram: on the
  // publication's text only, replies, resolves their own thread and nobody
  // else's; a document that was never published is not there for them.
  const OPENING = [
    "Read this first: the plan in short.",
    "",
    "# Plan {#plan}",
    "",
    "Ship it in two steps.",
    "",
  ].join("\n");
  const intro = await create("Opening", "doc", OPENING);
  const v2 = await publish(intro.id);
  const on = (actor, anchor, body = "About the opening.") =>
    comments.createThread({
      actor,
      documentId: intro.id,
      requestId: randomUUID(),
      anchor,
      body,
    });
  const introHashes = async () =>
    (
      await db.query(
        "SELECT id, md5(source_bytes) AS h FROM revisions WHERE document_id=$1 ORDER BY id",
        [intro.id],
      )
    ).rows;
  const introBefore = await introHashes();
  const openingText = {
    kind: "text",
    blockId: "_opening",
    quote: "the plan in short",
  };
  const pats = (await on(pat, openingText)).thread;
  assert.deepEqual(pats.anchor, openingText);
  const patsBlock = (await on(pat, { kind: "block", blockId: "_opening" }))
    .thread;
  const evesOpening = (await on(eve, openingText, "Shorter, please.")).thread;
  assert.equal(evesOpening.publicationId, v2);
  assert.deepEqual(evesOpening.anchor, openingText);
  // The opening ends at the first heading; an id that is no heading's or the
  // opening's is refused.
  for (const anchor of [
    { kind: "text", blockId: "_opening", quote: "two steps" },
    { kind: "text", blockId: "_plan", quote: "two steps" },
    { kind: "text", blockId: "plan", quote: "Read this first" },
  ])
    await assert.rejects(on(eve, anchor), refused("invalid-input"));
  assert.deepEqual(await introHashes(), introBefore, "no Markdown changed");
  assert.equal((await row(intro.id)).head_revision_id, intro.headRevisionId);

  // A draft sentence is not the reader's to comment on; the publication's is.
  await save(
    intro.id,
    OPENING.replace("two steps.", "two steps. Then a third."),
  );
  const draftOnly = { kind: "text", blockId: "plan", quote: "a third" };
  await assert.rejects(on(eve, draftOnly), refused("invalid-input"));
  assert.equal((await on(pat, draftOnly)).thread.publicationId, null);
  assert.equal(
    (await on(eve, { kind: "text", blockId: "plan", quote: "two steps" }))
      .thread.publicationId,
    v2,
  );
  // Reply, resolve: the reader's own thread yes, another reader's no.
  const rae = await employee("Rae");
  await store.transaction(
    (tx) =>
      tx.grants.add({
        folderId: desk.id,
        tenantId,
        principalType: "user",
        objectId: rae.objectId,
        role: "reader",
      }),
    { policyMutation: true },
  );
  const raes = (await on(rae, openingText, "Who reads this?")).thread;
  await comments.reply({
    actor: eve,
    threadId: raes.id,
    requestId: randomUUID(),
    body: "Everyone.",
  });
  await assert.rejects(
    comments.updateThread({
      actor: eve,
      threadId: raes.id,
      requestId: randomUUID(),
      status: "resolved",
    }),
    refused("forbidden"),
  );
  assert.equal(
    (
      await comments.updateThread({
        actor: eve,
        threadId: evesOpening.id,
        requestId: randomUUID(),
        status: "resolved",
      })
    ).thread.status,
    "resolved",
  );
  // The reader sees the publication's threads and none of the draft's.
  const eveList = await comments.listThreads({
    actor: eve,
    documentId: intro.id,
    status: "all",
  });
  assert.ok(eveList.threads.every((x) => x.publicationId === v2));
  assert.ok(eveList.threads.some((x) => x.id === raes.id));
  assert.ok(!eveList.threads.some((x) => x.id === pats.id));
  // Never published: not there for the reader, as with a diagram.
  const unpublished = await create("Draft", "doc", OPENING);
  await assert.rejects(
    comments.createThread({
      actor: eve,
      documentId: unpublished.id,
      requestId: randomUUID(),
      anchor: openingText,
      body: "Hi",
    }),
    refused("not-found"),
  );

  // A save re-anchors the opening like any block: an edit elsewhere keeps the
  // passage, removing the opening orphans its threads, a restore brings them
  // back.
  await save(intro.id, OPENING.replace("two steps.", "three steps."));
  assert.deepEqual((await stored(pats.id)).anchor, openingText);
  await save(
    intro.id,
    OPENING.replace("Read this first: the plan in short.\n\n", ""),
  );
  assert.equal((await stored(pats.id)).orphaned, true);
  assert.equal((await stored(patsBlock.id)).orphaned, true);
  await restore(intro.id, intro.headRevisionId);
  assert.deepEqual(
    {
      orphaned: (await stored(pats.id)).orphaned,
      anchor: (await stored(pats.id)).anchor,
    },
    { orphaned: false, anchor: openingText },
  );
  assert.equal((await stored(patsBlock.id)).orphaned, false);

  // DG-268 (owner decision 2026-11-02): with two charts in one section a
  // comment stays on its own chart, named by the chart's id (its hidden
  // name), through a reorder, a retitle, a chart inserted before it and a
  // move to another section. A comment by place on a chart without an id
  // takes the id once the editor gives it one. A reader's copy names a chart
  // only where the publication has it.
  const chartBlock = (id, title) =>
    [
      `:::chart{${id ? `id="${id}" ` : ""}type=bar title="${title}"}`,
      "Region,Sales,Cost",
      "North,10,4",
      ":::",
      "",
    ].join("\n");
  const twoCharts = (data, notes = []) =>
    [
      "# Numbers {#data}",
      "",
      ...data,
      "## Notes {#notes}",
      "",
      "Text.",
      "",
      ...notes,
    ].join("\n");
  const twin = await create(
    "Two charts",
    "doc",
    twoCharts([chartBlock("chart-aa", "Sales"), chartBlock(null, "Plan")]),
  );
  await publish(twin.id);
  const onTwin = (actor, anchor) =>
    comments.createThread({
      actor,
      documentId: twin.id,
      requestId: randomUUID(),
      anchor,
      body: "This chart.",
    });
  const chartAnchor = (rest, blockId = "data") => ({
    kind: "chart",
    blockId,
    ...rest,
  });
  for (const anchor of [
    chartAnchor({ chartId: "chart-zz" }),
    chartAnchor({ chartId: "chart-aa" }, "notes"),
    chartAnchor({ chartIndex: 3 }),
    chartAnchor({ chartId: "chart-aa", chartIndex: 1 }),
    chartAnchor({ chartId: "Chart AA" }),
  ])
    await assert.rejects(onTwin(pat, anchor), refused("invalid-input"));
  const named = (await onTwin(pat, chartAnchor({ chartId: "chart-aa" })))
    .thread;
  const placed = (
    await onTwin(pat, chartAnchor({ chartIndex: 2, series: "Cost" }))
  ).thread;
  const readers = (await onTwin(eve, chartAnchor({ chartId: "chart-aa" })))
    .thread;
  // The editor names the second chart the next time it is edited.
  await save(
    twin.id,
    twoCharts([
      chartBlock("chart-aa", "Sales"),
      chartBlock("chart-bb", "Plan"),
    ]),
  );
  assert.deepEqual(
    (await stored(placed.id)).anchor,
    chartAnchor({ series: "Cost", chartId: "chart-bb" }),
  );
  // Reordered, retitled, and a new chart first: each comment on its chart.
  await save(
    twin.id,
    twoCharts([
      chartBlock("chart-cc", "New"),
      chartBlock("chart-bb", "Plan 2027"),
      chartBlock("chart-aa", "Revenue"),
    ]),
  );
  for (const [id, anchor] of [
    [named.id, chartAnchor({ chartId: "chart-aa" })],
    [placed.id, chartAnchor({ series: "Cost", chartId: "chart-bb" })],
  ])
    assert.deepEqual(
      {
        anchor: (await stored(id)).anchor,
        orphaned: (await stored(id)).orphaned,
      },
      { anchor, orphaned: false },
      id,
    );
  // Moved to the notes: the comment follows; the reader's copy stays on the
  // publication's chart until a publication has it there.
  await save(
    twin.id,
    twoCharts(
      [chartBlock("chart-cc", "New"), chartBlock("chart-bb", "Plan 2027")],
      [chartBlock("chart-aa", "Revenue")],
    ),
  );
  assert.deepEqual(
    (await stored(named.id)).anchor,
    chartAnchor({ chartId: "chart-aa" }, "notes"),
  );
  assert.deepEqual(
    (await comments.getThread({ actor: eve, threadId: readers.id })).thread
      .anchor,
    chartAnchor({ chartId: "chart-aa" }),
  );
  await publish(twin.id);
  assert.deepEqual(
    (await comments.getThread({ actor: eve, threadId: readers.id })).thread
      .anchor,
    chartAnchor({ chartId: "chart-aa" }, "notes"),
  );
  // Deleted: orphaned; back: restored on it.
  await save(
    twin.id,
    twoCharts([chartBlock("chart-cc", "New"), chartBlock("chart-bb", "Plan")]),
  );
  assert.equal((await stored(named.id)).orphaned, true);
  assert.equal((await stored(placed.id)).orphaned, false);
  await save(
    twin.id,
    twoCharts(
      [chartBlock("chart-cc", "New"), chartBlock("chart-bb", "Plan")],
      [chartBlock("chart-aa", "Revenue")],
    ),
  );
  assert.deepEqual(
    {
      anchor: (await stored(named.id)).anchor,
      orphaned: (await stored(named.id)).orphaned,
    },
    { anchor: chartAnchor({ chartId: "chart-aa" }, "notes"), orphaned: false },
  );
});
