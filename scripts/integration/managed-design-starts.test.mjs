import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import YAML from "yaml";
import { designPackagesWaiting } from "../../server/managed/design-package-backfill.mjs";
import { packageWorld, themeText } from "./design-packages-fixture.mjs";
import { call } from "./template-versions-fixture.mjs";

/**
 * DG-548 on PostgreSQL: a theme package or a story design that does not exist yet is started,
 * empty or as a copy, proposed into the Design area and approved.
 *
 * - S1: an empty package is four private drafts; one approval publishes all of it or nothing, and
 *   its next version is an ordinary package version.
 * - S2: an empty story design is published on its own and content uses it.
 * - S3: a copy as next version stays the same package.
 * - S4: a copy under a new name is a package of its own; the original does not change.
 * - S5: who may not change every section a start needs gets nothing.
 */
function refused(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.equal(response.json.code, code, response.body);
  return response;
}
const KINDS = ["theme", "story-template", "document-design"];
const SECTION = {
  "design-package": "design-themes",
  theme: "design-themes",
  "story-template": "design-stories",
  "document-design": "design-documents",
};

async function startsWorld(t) {
  const d = await packageWorld(t);
  const { w } = d;
  const start = (who, input) => w.post(who, "/api/v1/design-drafts", input);
  /** The drafts inside package draft `id`: `{ [kind]: [{ id, title, text }] }`. */
  const members = async (id) => {
    const { rows } = await w.db.query(
      "SELECT d.id,d.kind,d.title,d.owner_id,d.published_as,convert_from(r.source_bytes,'UTF8') AS text FROM design_package_draft_members m JOIN documents d ON d.id=m.member_draft_document_id JOIN revisions r ON r.id=d.head_revision_id WHERE m.package_draft_document_id=$1 ORDER BY d.title",
      [id],
    );
    return Object.fromEntries(
      KINDS.map((kind) => [kind, rows.filter((row) => row.kind === kind)]),
    );
  };
  /** Draft `id` proposed into the Design section of its kind, as a new document. */
  const proposeNew = async (who, id) => {
    const draft = await w.record(id);
    return w.post(who, "/api/v1/proposals", {
      targetFolderId: d.sections[SECTION[draft.kind]].id,
      submittedDocumentId: id,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: null,
      summary: "A new design",
    });
  };
  const bump = async (who, id) => {
    const response = await w.get(who, `/api/v1/design-drafts/${id}/package`);
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  /** Every published package: `{ [name]: { id, folder_id, version, members } }`. */
  const packages = async () => {
    const { rows } = await w.db.query(
      "SELECT d.id,d.folder_id,d.title,p.number,convert_from(r.source_bytes,'UTF8') AS text,(SELECT count(*)::int FROM design_package_members m WHERE m.publication_id=p.id) AS members FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='design-package'",
    );
    return Object.fromEntries(
      rows.map((row) => {
        const manifest = YAML.parse(row.text);
        return [manifest.package, { ...row, version: manifest.version }];
      }),
    );
  };
  return { ...d, start, members, proposeNew, bump, packages };
}

test("S1, S5: an empty package is private drafts, then one approval publishes all of it", async (t) => {
  const d = await startsWorld(t);
  const { w, erin, paula, theo, dora, nick } = d;
  const newPackage = { name: "autumn", label: "Autumn" };

  // S5: Theo and Dora own one section each, Nick none.
  const before = await d.written();
  for (const who of [theo, dora, nick])
    refused(await d.start(who, { newPackage }), 404, "not-found");
  assert.deepEqual(await d.written(), before);

  const draft = await d.draftOf(paula, { newPackage });
  assert.equal(draft.kind, "design-package");
  assert.equal(draft.lineage, null);
  const drafts = await d.members(draft.documentId);
  for (const kind of KINDS) {
    assert.equal(drafts[kind].length, 1, kind);
    assert.equal(drafts[kind][0].owner_id, paula.actor.id);
    assert.equal(drafts[kind][0].published_as, null);
    assert.equal(YAML.parse(drafts[kind][0].text).version, "1.0.0");
    // Private to its author: not even an administrator reads it.
    for (const who of [erin, theo, nick])
      refused(
        await w.get(who, `/api/v1/documents/${drafts[kind][0].id}`),
        404,
        "not-found",
      );
  }
  for (const kind of ["story-template", "document-design"])
    assert.equal(YAML.parse(drafts[kind][0].text).theme, "autumn");
  assert.deepEqual(await d.packages(), {}, "nothing is published");

  // The name is taken from now on, for the package and for each design in it.
  for (const input of [
    { newPackage },
    { newStoryDesign: newPackage },
    { newTheme: newPackage },
  ]) {
    const response = refused(await d.start(erin, input), 409, "conflict");
    assert.match(response.body, /another name/i);
  }

  // The dry run of a package that was never published.
  const { packageId, bump } = await d.bump(paula, draft.documentId);
  assert.equal(packageId, null);
  assert.equal(bump.ok, true, JSON.stringify(bump.problems));
  assert.equal(bump.packageId, null);
  assert.equal(bump.expectedPublicationId, null);
  assert.equal(bump.currentVersion, null);
  assert.deepEqual(
    bump.members.map((m) => [m.kind, m.change, m.proposedVersion]),
    KINDS.map((kind) => [kind, "added", "1.0.0"]),
  );

  // A design of the package draft is not proposed alone.
  const alone = refused(
    await d.proposeNew(paula, drafts.theme[0].id),
    409,
    "conflict",
  );
  assert.match(alone.body, /package/);

  const submitted = await d.proposeNew(paula, draft.documentId);
  assert.equal(submitted.status, 201, submitted.body);
  const p = submitted.json;
  const read = await d.proposalAs(erin, p);
  assert.deepEqual(
    read.packageMembers?.map((m) => [m.change, m.expectedPublicationId]),
    KINDS.map(() => ["added", null]),
  );

  // Who owns Themes alone does not review the other sections' designs.
  const proposed = await d.written();
  for (const who of [theo, dora, nick])
    refused(await d.approveAs(who, p, erin), 404, "not-found");
  assert.deepEqual(await d.written(), proposed);

  // All or nothing: the last design, then the package itself, cannot be written.
  for (const failing of ["document-design", "design-package"]) {
    await w.db.query(
      `CREATE FUNCTION fail_start_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF (SELECT kind FROM documents WHERE id=NEW.document_id)='${failing}' THEN RAISE EXCEPTION 'start test'; END IF; RETURN NEW; END $$`,
    );
    await w.db.query(
      "CREATE TRIGGER fail_start_test BEFORE INSERT ON publications FOR EACH ROW EXECUTE FUNCTION fail_start_test()",
    );
    const failed = await w.approve(erin, p);
    await w.db.query("DROP TRIGGER fail_start_test ON publications");
    await w.db.query("DROP FUNCTION fail_start_test()");
    assert.ok(failed.status >= 400, failed.body);
    assert.deepEqual(await d.written(), proposed);
  }

  // The same approve command sent twice publishes once.
  const current = await w.get(erin, `/api/v1/proposals/${p.id}`);
  const headers = w.headers(erin, {
    "Content-Type": "application/json",
    "If-Match": current.headers.etag,
    "Idempotency-Key": randomUUID(),
  });
  const approve = () =>
    call(w.port, `/api/v1/proposals/${p.id}/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        expectedPublicationId: null,
        submittedRevisionId: p.submittedRevisionId,
        comment: "Approved.",
      }),
    });
  const approved = d.published(await approve());
  const after = await d.written();
  assert.equal(after.publications, proposed.publications + 4);
  const again = await approve();
  assert.equal(again.json.id, approved.id, again.body);
  assert.deepEqual(await d.written(), after);

  const { autumn } = await d.packages();
  assert.equal(autumn.id, approved.documentId);
  assert.equal(autumn.version, "1.0.0");
  assert.equal(autumn.members, 3);
  assert.equal(autumn.folder_id, d.sections["design-themes"].id);
  const { rows: published } = await w.db.query(
    "SELECT d.id,d.kind,d.folder_id FROM design_package_memberships m JOIN documents d ON d.id=m.member_document_id WHERE m.package_document_id=$1",
    [autumn.id],
  );
  assert.equal(published.length, 3);
  for (const row of published)
    assert.equal(row.folder_id, d.sections[SECTION[row.kind]].id, row.kind);
  for (const kind of KINDS)
    assert.ok((await d.members(draft.documentId))[kind][0].published_as);
  assert.equal(
    await w.store.read((tx) => designPackagesWaiting(tx)),
    true,
    "the corporate designs still wait for their package; autumn does not",
  );

  // The reviewer saw one proposal; those that published the designs are not listed.
  const submittedRevisions = [];
  for (const id of [draft.documentId, ...KINDS.map((k) => drafts[k][0].id)])
    submittedRevisions.push((await w.record(id)).headRevisionId);
  for (const [view, who] of [
    ["mine", paula],
    ["reviewable", erin],
  ]) {
    const page = await w.get(
      who,
      `/api/v1/proposals?view=${view}&status=approved&limit=100`,
    );
    assert.equal(page.status, 200, page.body);
    assert.deepEqual(
      page.json.items
        .filter((item) => submittedRevisions.includes(item.submittedRevisionId))
        .map((item) => item.id),
      [p.id],
      view,
    );
  }

  // Its next version is an ordinary package version.
  const theme = published.find((row) => row.kind === "theme");
  const next = await d.draftOf(paula, {
    sourcePublicationId: (await w.record(theme.id)).publicationId,
  });
  assert.ok(next.packageDraftId);
  assert.notEqual(next.packageDraftId, draft.documentId);
  const source = await d.revisionText(
    (await w.record(next.documentId)).headRevisionId,
  );
  const changed = YAML.parse(source);
  changed.version = "1.0.1";
  changed.description = "Clearer words.";
  await d.saveDraft(paula, next.documentId, YAML.stringify(changed));
  await d.setVersion(paula, next.packageDraftId, "1.0.1");
  const second = await d.submit(paula, autumn.id, next.packageDraftId);
  assert.equal(second.status, 201, second.body);
  d.published(await w.approve(erin, second.json));
  assert.equal((await d.packages()).autumn.version, "1.0.1");
});

test("S2: an empty story design is published on its own and a story uses it", async (t) => {
  const d = await startsWorld(t);
  const { w, erin, paula, theo } = d;
  const newStoryDesign = { name: "pitch", label: "Pitch" };
  refused(await d.start(theo, { newStoryDesign }), 404, "not-found");
  const draft = await d.draftOf(paula, { newStoryDesign });
  assert.equal(draft.kind, "story-template");
  assert.equal(draft.packageDraftId ?? null, null);
  const submitted = await d.proposeNew(paula, draft.documentId);
  assert.equal(submitted.status, 201, submitted.body);
  d.published(await w.approve(erin, submitted.json));
  const story = await d.story("A pitch", { template: "pitch" });
  assert.deepEqual((await d.versions(story)).slice(0, 2), [null, "1.0.0"]);
});

test("S3, S4: a copy is the same package's next version, or a package of its own", async (t) => {
  const d = await startsWorld(t);
  const { w, erin, paula, theo } = d;
  const story = await d.story("On corporate");
  await d.backfill();
  const corporate = await d.packageRecord();
  const currents = async () =>
    Promise.all(
      Object.values(d.ids).map(
        async (id) => (await w.record(id)).publicationId,
      ),
    );
  const before = await currents();
  const drawn = await d.versions(story);

  // S4: every design of the package, under the new name, without a link to the original.
  const asNew = { name: "winter", label: "Winter" };
  refused(
    await d.start(theo, { packageId: corporate.id, asNew }),
    404,
    "not-found",
  );
  refused(
    await d.start(paula, {
      packageId: corporate.id,
      asNew: { name: "corporate", label: "Corporate" },
    }),
    409,
    "conflict",
  );
  const copy = await d.draftOf(paula, { packageId: corporate.id, asNew });
  assert.equal(copy.lineage, null);
  const members = await d.members(copy.documentId);
  assert.deepEqual(
    KINDS.map((kind) => members[kind].length),
    [1, 2, 2],
  );
  for (const m of [...members["story-template"], ...members["document-design"]])
    assert.equal(YAML.parse(m.text).theme, "winter");
  const { bump } = await d.bump(paula, copy.documentId);
  assert.equal(bump.ok, true, JSON.stringify(bump.problems));
  const submitted = await d.proposeNew(paula, copy.documentId);
  assert.equal(submitted.status, 201, submitted.body);
  d.published(await w.approve(erin, submitted.json));
  const both = await d.packages();
  assert.deepEqual(Object.keys(both).sort(), ["corporate", "winter"]);
  assert.equal(both.winter.members, 5);
  assert.notEqual(both.winter.id, corporate.id);
  assert.equal(
    (await w.record(corporate.id)).publicationId,
    corporate.publicationId,
  );
  assert.deepEqual(await currents(), before, "the original did not move");
  assert.deepEqual(await d.versions(story), drawn);
  const name = YAML.parse(members["story-template"][0].text).template;
  assert.deepEqual(
    await d.versions(await d.story("On winter", { template: name })),
    ["1.0.0", "1.0.0", "1.0.0"],
  );

  // S3: without a new name the copy is the next version of the same package.
  const opened = await d.draftOf(paula, {
    sourcePublicationId: (await w.record(d.ids.theme)).publicationId,
  });
  await d.saveDraft(paula, opened.documentId, themeText("1.4.1", "#008A3F"));
  await d.setVersion(paula, opened.packageDraftId, "1.0.1");
  const next = await d.submit(paula, corporate.id, opened.packageDraftId);
  assert.equal(next.status, 201, next.body);
  d.published(await w.approve(erin, next.json));
  const last = await d.packages();
  assert.equal(last.corporate.id, corporate.id);
  assert.equal(last.corporate.version, "1.0.1");
  assert.equal(last.winter.version, "1.0.0");
});

test("a new package whose name or design is gone by the approval publishes nothing", async (t) => {
  const d = await startsWorld(t);
  const { w, erin, paula } = d;
  const draft = await d.draftOf(paula, {
    newPackage: { name: "spring", label: "Spring" },
  });
  const members = await d.members(draft.documentId);
  const submitted = await d.proposeNew(paula, draft.documentId);
  assert.equal(submitted.status, 201, submitted.body);

  // Someone else's theme took the name between submit and approval.
  const other = await d.draftOf(erin, {
    newTheme: { name: "other", label: "Other" },
  });
  const text = await d.revisionText(
    (await w.record(other.documentId)).headRevisionId,
  );
  await d.saveDraft(
    erin,
    other.documentId,
    text.replace(/^theme: other$/m, "theme: spring"),
  );
  const theirs = await d.proposeNew(erin, other.documentId);
  assert.equal(theirs.status, 201, theirs.body);
  d.published(await w.approve(paula, theirs.json));
  const before = await d.written();
  const late = await w.approve(erin, submitted.json);
  assert.ok([409, 422].includes(late.status), late.body);
  assert.deepEqual(await d.written(), before);
  assert.equal((await w.record(members.theme[0].id)).publishedAs ?? null, null);
});
