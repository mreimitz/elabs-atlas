import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  CONVERSION_AUDIT_ACTION,
  CONVERSION_MESSAGE,
  createChartConversionPort,
  runChartFormulaConversion,
} from "../../server/managed/chart-formula-conversion.mjs";
import { storedFormulaFor } from "../../src/spec/chart-formula.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";

/**
 * DG-596 M4: the chart formula conversion job on PostgreSQL. Charts saved through the hosted
 * server with formulas in the chart language of DG-559, one of them approved and published: the
 * dry run writes nothing; a person who is no Atlas administrator cannot run it; the run writes
 * exactly one revision on each changed chart's head (the message, the previous head as its parent
 * and with its author, the review target and base append derives for a save without one, one audit row
 * naming the administrator), the chart in the Trash too, which stays there, and a Personal chart
 * a folder proposal into Public linked to its public copy (reviewed against the copy's current
 * publication from now on); never a
 * publication or a published revision; a chart without formulas gets nothing, nor does one whose
 * values the new form would change (`values-differ`: it keeps its old formula); a second run
 * writes nothing at all; and the author can still propose a converted chart.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-chart-formula-conversion
 */
const chart = (title, columns, rows) => `chart: 1
title: ${title}
form: line
data:
  columns:
    - { key: m, label: Month, type: text }
${columns.map((c) => `    - ${c}`).join("\n")}
  rows:
${rows.map((r) => `    - ${r}`).join("\n")}
encoding:
  x: m
  y: c
parts:
  - { id: p1, kind: chart }
`;
const PUBLISHED = chart(
  "Margin",
  [
    "{ key: a, label: Revenue, type: number }",
    "{ key: b, label: Cost, type: number }",
    "{ key: c, label: Margin, type: number, formula: a - b }",
  ],
  ["[Jan, 5, 2]", "[Feb, 7, 1]"],
);
const WITH_EMPTY = chart(
  "Growth",
  [
    "{ key: a, label: Revenue, type: number }",
    '{ key: c, label: Growth, type: number, formula: "a - previous(a)" }',
  ],
  ["[Jan, 5]", "[Feb, ~]", "[Mar, 9]"],
);
/** `total(a, g)` over groups "X" and "x": two groups in the old language, one in the new. */
const DIFFERS = chart(
  "Ratio",
  [
    "{ key: a, label: Revenue, type: number }",
    "{ key: g, label: Region, type: text }",
    '{ key: c, label: Ratio, type: number, formula: "total(a, g)" }',
  ],
  ["[Jan, 1, X]", "[Feb, 2, x]"],
);
/** A chart in the Trash: converted all the same (restoring it must not bring the old language back). */
const TRASHED = chart(
  "Doubled",
  [
    "{ key: a, label: Revenue, type: number }",
    "{ key: c, label: Doubled, type: number, formula: a * 2 }",
  ],
  ["[Jan, 5]", "[Feb, 7]"],
);
/** A Personal chart a folder proposal published as a copy in Brand (`published_as`). */
const LINKED = chart(
  "Spread",
  [
    "{ key: a, label: Revenue, type: number }",
    "{ key: b, label: Cost, type: number }",
    "{ key: c, label: Spread, type: number, formula: a + b }",
  ],
  ["[Jan, 5, 2]", "[Feb, 7, 1]"],
);
const PLAIN = chart(
  "Plain",
  [
    "{ key: a, label: Revenue, type: number }",
    "{ key: c, label: Cost, type: number }",
  ],
  ["[Jan, 5, 1]"],
);

test("DG-596 M4: the conversion writes one head revision per changed chart, never a published one, and once", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand, db, store } = w;
  for (const text of [PUBLISHED, WITH_EMPTY, PLAIN, DIFFERS, TRASHED, LINKED])
    assert.deepEqual(loadChart(text).diagnostics, [], text);

  const create = async (title, yaml, folderId = brand.id) => {
    const response = await w.post(author, "/api/v1/documents", {
      folderId,
      title,
      kind: "chart",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  const published = await create("Margin", PUBLISHED);
  const growth = await create("Growth", WITH_EMPTY);
  const plain = await create("Plain", PLAIN);
  const differs = await create("Ratio", DIFFERS);
  const approved = await w.publish(published);
  assert.equal(approved.status, 201, approved.body);
  const trashed = await create("Doubled", TRASHED);
  const current = await w.get(author, `/api/v1/documents/${trashed}`);
  assert.equal(current.status, 200, current.body);
  const removed = await call(w.port, `/api/v1/documents/${trashed}`, {
    method: "DELETE",
    headers: w.headers(author, { "If-Match": current.headers.etag }),
  });
  assert.equal(removed.status, 204, removed.body);
  // A folder proposal of the author's Personal chart into Public's assets folder: its approval
  // creates the public copy and links the Personal chart to it (`published_as`) without writing
  // a revision there. Erin, an administrator, provisions Public and owns it; the author is a
  // contributor of its assets folder.
  const erin = await w.employee("Erin", [w.adminGroup]);
  const publicArea = await createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
    directory: w.directory,
  }).ensurePublicArea({ actor: erin.actor, requestId: randomUUID() });
  const assets = publicArea.children["public-assets"].id;
  await store.transaction(
    (tx) =>
      tx.grants.add({
        folderId: assets,
        tenantId,
        principalType: "user",
        objectId: author.actor.objectId,
        role: "contributor",
      }),
    { policyMutation: true },
  );
  const area = await w.get(author, "/api/v1/personal");
  assert.equal(area.status, 200, area.body);
  const linked = await create("Spread", LINKED, area.json.root.id);
  const linkedHead = (
    await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [
      linked,
    ])
  ).rows[0].head_revision_id;
  const folderProposal = await w.post(author, "/api/v1/proposals", {
    targetFolderId: assets,
    submittedDocumentId: linked,
    submittedRevisionId: linkedHead,
    expectedPublicationId: null,
    summary: "Share the spread.",
  });
  assert.equal(folderProposal.status, 201, folderProposal.body);
  const linkedApproved = await w.approve(erin, {
    id: folderProposal.json.id,
    expectedPublicationId: null,
    submittedRevisionId: linkedHead,
  });
  assert.equal(linkedApproved.status, 201, linkedApproved.body);
  const mine = [published, growth, plain, differs, trashed, linked];
  const changed = [published, growth, trashed, linked];

  const snapshot = async () => {
    const revisions = await db.query(
      "SELECT r.id,r.document_id,r.parent_revision_id,r.actor_id,r.review_target_id,r.review_base_publication_id,r.summary,r.revision_kind,convert_from(r.source_bytes,'UTF8') AS text FROM revisions r JOIN documents d ON d.id=r.document_id WHERE d.kind='chart' ORDER BY r.document_id,r.created_at,r.id",
    );
    const heads = await db.query(
      "SELECT id,head_revision_id,version::text AS version,deleted_at IS NOT NULL AS deleted,published_as FROM documents WHERE id = ANY($1::uuid[])",
      [mine],
    );
    const publications = await db.query(
      "SELECT p.id,p.document_id,p.revision_id FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind='chart' ORDER BY p.id",
    );
    const audits = await db.query(
      "SELECT actor_id,resource_id FROM audit WHERE action=$1 ORDER BY resource_id",
      [CONVERSION_AUDIT_ACTION],
    );
    return {
      revisions: revisions.rows,
      heads: Object.fromEntries(heads.rows.map((row) => [row.id, row])),
      publications: publications.rows,
      audits: audits.rows,
    };
  };
  const before = await snapshot();
  const publication = before.publications.find(
    (row) => row.document_id === published,
  );
  assert.ok(publication, "the approved chart is published");
  assert.equal(
    publication.revision_id,
    before.heads[published].head_revision_id,
  );

  const port = createChartConversionPort(store);
  const convert = (options) => runChartFormulaConversion({ port, ...options });
  const outcome = (report, id) =>
    report.converted.some((entry) => entry.id === id)
      ? "converted"
      : report.failed.some((entry) => entry.id === id)
        ? "failed"
        : "skipped";

  // The dry run: the same work, nothing written.
  const proof = await convert({ runId: "proof" });
  assert.equal(proof.mode, "dry-run");
  assert.deepEqual(
    mine.map((id) => outcome(proof, id)),
    ["converted", "converted", "skipped", "failed", "converted", "converted"],
    JSON.stringify(proof.failed),
  );
  assert.deepEqual(await snapshot(), before);

  // Writing needs an active Atlas administrator.
  await assert.rejects(
    convert({ apply: true, actorId: author.actor.id, runId: "author" }),
    (error) => error.code === "administrator-required",
  );
  assert.deepEqual(await snapshot(), before);
  // The owner becomes an Atlas administrator the way setup grants one: version, grant history
  // and audit row in one transaction (the database refuses anything less).
  await store.transaction(
    async (tx) => {
      const locked = await tx.administration.lock({
        tenantId,
        id: owner.actor.id,
      });
      const change = await tx.administration.grant({
        tenantId,
        id: owner.actor.id,
        expectedVersion: locked.adminVersion,
        grantedBy: owner.actor.id,
        via: "operator",
      });
      await tx.audit.append({
        actorId: owner.actor.id,
        action: "administrator.grant",
        resourceId: owner.actor.id,
        resourceVersion: change.version,
        requestId: randomUUID(),
        details: { grantId: change.grantId, authority: "fixture" },
      });
    },
    { policyMutation: true },
  );

  const report = await convert({
    apply: true,
    actorId: owner.actor.id,
    runId: "run-1",
  });
  assert.equal(report.mode, "apply");
  assert.deepEqual(
    mine.map((id) => outcome(report, id)),
    ["converted", "converted", "skipped", "failed", "converted", "converted"],
    JSON.stringify(report.failed),
  );
  assert.deepEqual(
    report.wrapped.filter((entry) => mine.includes(entry.id)).map((e) => e.id),
    [growth],
  );
  assert.deepEqual(
    report.failed.find((entry) => entry.id === differs).reason,
    "values-differ",
  );
  const after = await snapshot();

  // Exactly one new revision on each converted chart, on its head, nothing else.
  const added = after.revisions.filter(
    (row) => !before.revisions.some((old) => old.id === row.id),
  );
  const convertedIds = report.converted.map((entry) => entry.id);
  assert.equal(added.length, convertedIds.length);
  assert.equal(before.heads[trashed].deleted, true);
  // The linked chart's head is still reviewed against itself, its next save against the copy.
  assert.notEqual(before.heads[linked].published_as, null);
  assert.equal(
    before.revisions.find(
      (row) => row.id === before.heads[linked].head_revision_id,
    ).review_target_id,
    linked,
  );
  for (const id of changed) {
    const mineAdded = added.filter((row) => row.document_id === id);
    assert.equal(mineAdded.length, 1, id);
    const [revision] = mineAdded;
    assert.equal(
      revision.parent_revision_id,
      before.heads[id].head_revision_id,
    );
    assert.equal(after.heads[id].head_revision_id, revision.id);
    assert.equal(
      Number(after.heads[id].version),
      Number(before.heads[id].version) + 1,
    );
    assert.equal(revision.summary, CONVERSION_MESSAGE);
    // A format move, not an edit: the old head's author; the review target and base the
    // author's own next save would get (a linked chart: its public copy).
    const old = before.revisions.find(
      (row) => row.id === before.heads[id].head_revision_id,
    );
    assert.equal(old.actor_id, author.actor.id);
    assert.equal(revision.actor_id, old.actor_id);
    assert.equal(
      revision.review_target_id,
      before.heads[id].published_as ?? id,
    );
    if (id !== linked)
      assert.equal(
        revision.review_base_publication_id,
        old.review_base_publication_id,
      );
    else
      assert.equal(
        revision.review_base_publication_id,
        (
          await db.query("SELECT publication_id FROM documents WHERE id=$1", [
            before.heads[linked].published_as,
          ])
        ).rows[0].publication_id,
      );
    assert.equal(revision.revision_kind, "edit");
    assert.equal(
      report.converted.find((entry) => entry.id === id).revisionId,
      revision.id,
    );
  }
  const formulaOf = (id) =>
    parseYaml(added.find((row) => row.document_id === id).text).data.columns.at(
      -1,
    ).formula;
  // No empty cell in the published chart: the plain conversion. An empty in the growth chart:
  // the form the editor stores for an old formula, wrapped.
  const margin = "{a} - {b}";
  assert.equal(formulaOf(published), margin);
  assert.equal(formulaOf(growth), storedFormulaFor("a - previous(a)"));
  assert.equal(formulaOf(trashed), "{a} * 2");
  // The chart in the Trash is still there.
  assert.equal(after.heads[trashed].deleted, true);
  // Only the formula changed in the text.
  assert.equal(
    added.find((row) => row.document_id === published).text,
    PUBLISHED.replace(
      "formula: a - b }",
      `formula: ${JSON.stringify(margin)} }`,
    ),
  );
  // A chart without formulas, and one whose values the new form would change, get nothing.
  assert.deepEqual(after.heads[plain], before.heads[plain]);
  assert.deepEqual(after.heads[differs], before.heads[differs]);
  assert.equal(added.filter((row) => row.document_id === differs).length, 0);
  // Earlier revisions and every publication are as they were.
  for (const old of before.revisions)
    assert.deepEqual(
      after.revisions.find((row) => row.id === old.id),
      old,
    );
  assert.deepEqual(after.publications, before.publications);
  // One audit row per written revision, by the administrator who ran the conversion.
  assert.deepEqual(
    after.audits.filter((row) => mine.includes(row.resource_id)),
    [...changed]
      .sort()
      .map((id) => ({ actor_id: owner.actor.id, resource_id: id })),
  );

  // A second run writes nothing at all: every chart is new now, had nothing to convert, or was refused.
  const again = await convert({
    apply: true,
    actorId: owner.actor.id,
    runId: "run-2",
  });
  assert.equal(again.counts.converted, 0, JSON.stringify(again.converted));
  // The chart the proof refused is refused again, and still not written.
  assert.deepEqual(
    again.failed.map((entry) => [entry.id, entry.reason]),
    [[differs, "values-differ"]],
  );
  assert.equal(again.skipped["already-new"] >= 4, true);
  assert.deepEqual(await snapshot(), after);

  // The author can still propose a converted chart: the proposal names the author's own revision
  // (migration 004's trigger checks the revision's actor against the proposal's author).
  const proposal = await w.post(author, "/api/v1/proposals", {
    targetDocumentId: growth,
    submittedDocumentId: growth,
    submittedRevisionId: after.heads[growth].head_revision_id,
    expectedPublicationId: null,
    summary: "Formulas in the new language.",
  });
  assert.equal(proposal.status, 201, proposal.body);
});
