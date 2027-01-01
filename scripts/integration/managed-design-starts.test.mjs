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
 * - DG-552: whoever decides on a new package sees every design in it first, and no one else does.
 * - DG-551: an open package draft takes a further new design, or stays as it was.
 * - DG-629: a copy records the publication each of its drafts came from; a copy of a copied
 *   package, or of a copied single design, keeps the first source.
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
  /**
   * DG-629: the recorded sources of package draft `id` and its member drafts:
   * `[{ document_id, draft_kind, source_publication_id, source_document_id, source_kind }]`.
   */
  const copySources = async (id) =>
    (
      await w.db.query(
        "SELECT s.document_id,d.kind AS draft_kind,s.source_publication_id,p.document_id AS source_document_id,sd.kind AS source_kind FROM design_copy_sources s JOIN documents d ON d.id=s.document_id JOIN publications p ON p.id=s.source_publication_id JOIN documents sd ON sd.id=p.document_id WHERE s.document_id=$1 OR s.document_id IN (SELECT member_draft_document_id FROM design_package_draft_members WHERE package_draft_document_id=$1) ORDER BY d.kind,s.document_id",
        [id],
      )
    ).rows;
  return { ...d, start, members, proposeNew, bump, packages, copySources };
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

  // DG-552: nobody published the package yet, so its draft keeps what it is tried out on.
  for (const who of [erin, paula]) await w.grant(w.brand, who, "reader");
  const tried = await d.story("Tried on");
  const set = await d.putSamples(paula, drafts.theme[0].id, [tried]);
  assert.equal(set.status, 200, set.body);
  assert.deepEqual(await d.sampleSets(), { [draft.documentId]: [tried] });
  const own = await d.draftPreview(paula, draft.documentId);
  assert.deepEqual(own.package, {
    name: "autumn",
    version: "1.0.0",
    previousVersion: null,
    step: null,
  });
  assert.equal(own.advice.ok, true, own.advice.problems.join(" "));
  assert.equal(own.maySetSamples, true);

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

  // DG-552: the approver sees what is in the package, not only its name and version.
  const previewPath = `/api/v1/proposals/${p.id}/design-preview`;
  const preview = await d.preview(erin, p);
  assert.equal(preview.proposalId, p.id);
  assert.deepEqual(preview.package, {
    name: "autumn",
    version: "1.0.0",
    previousVersion: null,
    step: null,
  });
  assert.equal(preview.omitted, 0);
  assert.deepEqual(
    preview.chosenSamples.map((s) => s.documentId),
    [tried],
  );
  assert.deepEqual(
    preview.designs.map((one) => [
      one.kind,
      one.name,
      one.change,
      one.version,
      one.previousVersion,
    ]),
    KINDS.map((kind) => [kind, "autumn", "added", "1.0.0", null]),
  );
  for (const one of preview.designs) {
    assert.deepEqual(one.manifest, YAML.parse(drafts[one.kind][0].text));
    // The new theme is nowhere published, and its designs are drawn in it all the same.
    const { theme } = preview.themes.find((entry) => entry.id === one.theme);
    assert.ok(theme.effective.light.tokens);
    assert.equal(one.contract === null, one.kind !== "story-template");
  }
  assert.equal(preview.themes.length >= 1, true);
  assert.ok(!JSON.stringify(preview).includes("proposed:"), "no stand-in id");
  assert.deepEqual(
    await d.preview(paula, p),
    preview,
    "its author sees it too",
  );
  for (const who of [theo, dora, nick])
    refused(await w.get(who, previewPath), 404, "not-found");
  assert.deepEqual(await d.written(), proposed, "a preview writes nothing");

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

  // Decided: the designs are in the Design area now, and there is nothing left to preview.
  // Whoever may read the proposal is told so (409 `conflict`, as the Preview tab reads it).
  refused(await w.get(erin, previewPath), 409, "conflict");

  const { autumn } = await d.packages();
  assert.equal(autumn.id, approved.documentId);
  // Its samples came along; the draft is history now.
  assert.deepEqual(await d.sampleSets(), { [autumn.id]: [tried] });
  refused(
    await w.get(paula, `/api/v1/design-drafts/${draft.documentId}/preview`),
    409,
    "conflict",
  );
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
  const pitch = d.published(await w.approve(erin, submitted.json));
  const story = await d.story("A pitch", { template: "pitch" });
  assert.deepEqual((await d.versions(story)).slice(0, 2), [null, "1.0.0"]);

  // DG-552: an owner of Story designs chooses what the published design is tried out on, from
  // the draft of its next version; the choice belongs to the published design.
  const next = await d.draftOf(paula, { sourcePublicationId: pitch.id });
  await w.grant(w.brand, paula, "reader");
  assert.equal(
    (await d.draftPreview(paula, next.documentId)).maySetSamples,
    true,
  );
  const set = await d.putSamples(paula, next.documentId, [story]);
  assert.equal(set.status, 200, set.body);
  assert.deepEqual(await d.sampleSets(), { [pitch.documentId]: [story] });

  // Paula owns Story designs no more: she still reads the design, the set is not hers to change.
  await d.setOwners("design-stories", [erin]);
  assert.equal(
    (await d.draftPreview(paula, next.documentId)).maySetSamples,
    false,
  );
  refused(await d.putSamples(paula, next.documentId, []), 403, "forbidden");
  assert.deepEqual(await d.sampleSets(), { [pitch.documentId]: [story] });
});

test("DG-629: a copy as a new design records its source; a copy of that copy keeps the first", async (t) => {
  const d = await startsWorld(t);
  const { w, erin, paula } = d;
  const house = (await w.record(d.ids.house)).publicationId;
  const copy = await d.draftOf(paula, {
    sourcePublicationId: house,
    asNew: { name: "harbour", label: "Harbour" },
  });
  assert.equal(copy.kind, "story-template");
  assert.equal(copy.packageDraftId ?? null, null);
  assert.equal(copy.copiedFromPublicationId, house);
  const sources = await d.copySources(copy.documentId);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].draft_kind, "story-template");
  assert.equal(sources[0].source_publication_id, house);
  assert.equal(sources[0].source_document_id, d.ids.house);
  const read = await w.get(paula, `/api/v1/documents/${copy.documentId}`);
  assert.equal(read.status, 200, read.body);
  assert.equal(read.json.copiedFromPublicationId, house);

  // Published as a design of its own, then copied again: the source is still the house design.
  const submitted = await d.proposeNew(paula, copy.documentId);
  assert.equal(submitted.status, 201, submitted.body);
  d.published(await w.approve(erin, submitted.json));
  const { rows } = await w.db.query(
    "SELECT published_as FROM documents WHERE id=$1",
    [copy.documentId],
  );
  const harbour = rows[0]?.published_as;
  assert.ok(harbour, "the copy was published as a document of its own");
  const harbourPublication = (await w.record(harbour)).publicationId;
  assert.ok(harbourPublication);
  assert.notEqual(harbourPublication, house);
  const again = await d.draftOf(paula, {
    sourcePublicationId: harbourPublication,
    asNew: { name: "pier", label: "Pier" },
  });
  assert.equal(again.copiedFromPublicationId, house);
  const first = await d.copySources(again.documentId);
  assert.equal(first.length, 1);
  assert.equal(first[0].source_publication_id, house);
  assert.equal(first[0].source_document_id, d.ids.house);
  assert.equal(
    (await w.record(d.ids.house)).publicationId,
    house,
    "the original did not move",
  );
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
  // DG-629: the copy names its source, and every draft it made records its own.
  assert.equal(copy.copiedFromPublicationId, corporate.publicationId);
  const sources = await d.copySources(copy.documentId);
  assert.equal(sources.length, 6, "the package and its five designs");
  for (const row of sources) {
    assert.equal(row.draft_kind, row.source_kind);
    assert.notEqual(row.source_document_id, row.document_id);
    if (row.draft_kind === "design-package")
      assert.equal(row.source_document_id, corporate.id);
  }
  const copiedTheme = sources.find((row) => row.draft_kind === "theme");
  assert.equal(
    copiedTheme.source_publication_id,
    (await w.record(d.ids.theme)).publicationId,
  );
  const read = await w.get(
    paula,
    `/api/v1/documents/${copiedTheme.document_id}`,
  );
  assert.equal(read.status, 200, read.body);
  assert.equal(
    read.json.copiedFromPublicationId,
    copiedTheme.source_publication_id,
  );
  // A document that was never copied answers no source.
  const plain = await w.get(paula, `/api/v1/documents/${d.ids.theme}`);
  assert.equal(plain.status, 200, plain.body);
  assert.equal("copiedFromPublicationId" in plain.json, false);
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
  // DG-629: a copy of the copy keeps the first source, for the package and each design.
  const again = await d.draftOf(paula, {
    packageId: both.winter.id,
    asNew: { name: "frost", label: "Frost" },
  });
  assert.equal(again.copiedFromPublicationId, corporate.publicationId);
  const first = await d.copySources(again.documentId);
  assert.equal(first.length, 6);
  assert.deepEqual(
    first.map((row) => row.source_publication_id).sort(),
    sources.map((row) => row.source_publication_id).sort(),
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

test("DG-551: an open package draft takes a further new design on the package's theme", async (t) => {
  const d = await startsWorld(t);
  const { w, erin, paula, theo, nick } = d;
  const textOf = async (id) =>
    d.revisionText((await w.record(id)).headRevisionId);
  const memberTexts = async (id) =>
    Object.values(await d.members(id))
      .flat()
      .map((m) => YAML.parse(m.text));

  // Into a package that was never published.
  const fresh = await d.draftOf(paula, {
    newPackage: { name: "autumn", label: "Autumn" },
  });
  const started = `# Kept note\n${await textOf(fresh.documentId)}`;
  await d.saveDraft(paula, fresh.documentId, started);
  const pitch = await d.draftOf(paula, {
    newStoryDesign: { name: "pitch", label: "Pitch" },
    packageDraftId: fresh.documentId,
  });
  assert.equal(pitch.kind, "story-template");
  assert.equal(pitch.packageDraftId, fresh.documentId);
  const report = await d.draftOf(paula, {
    newDocumentDesign: { name: "report", label: "Report", family: "basic" },
    packageDraftId: fresh.documentId,
  });
  assert.equal(report.kind, "document-design");
  const text = await textOf(fresh.documentId);
  assert.match(text, /^# Kept note$/m);
  const manifest = YAML.parse(text);
  assert.deepEqual(manifest["story-designs"], {
    autumn: "1.0.0",
    pitch: "1.0.0",
  });
  assert.deepEqual(manifest["document-designs"], {
    autumn: "1.0.0",
    report: "1.0.0",
  });
  for (const design of await memberTexts(fresh.documentId))
    if (["pitch", "report"].includes(design.template ?? design.design)) {
      assert.equal(design.theme, "autumn");
      assert.equal(design.version, "1.0.0");
    }
  const { bump } = await d.bump(paula, fresh.documentId);
  assert.equal(bump.ok, true, JSON.stringify(bump.problems));
  assert.equal(bump.members.length, 5);

  // Whatever is refused leaves the package draft and the designs as they were.
  const free = { name: "late", label: "Late" };
  const before = await d.written();
  const into = (who, packageDraftId, newStoryDesign = free) =>
    d.start(who, { newStoryDesign, packageDraftId });
  for (const who of [erin, theo, nick])
    refused(await into(who, fresh.documentId), 404, "not-found");
  refused(await into(paula, pitch.documentId), 404, "not-found");
  refused(await into(paula, randomUUID()), 404, "not-found");
  refused(
    await into(paula, fresh.documentId, { name: "pitch", label: "Pitch" }),
    409,
    "conflict",
  );
  assert.equal(
    (
      await d.start(paula, {
        newTheme: free,
        packageDraftId: fresh.documentId,
      })
    ).status,
    400,
    "a package has exactly one theme",
  );
  assert.deepEqual(await d.written(), before);

  const submitted = await d.proposeNew(paula, fresh.documentId);
  assert.equal(submitted.status, 201, submitted.body);
  d.published(await w.approve(erin, submitted.json));
  const { autumn } = await d.packages();
  assert.equal(autumn.members, 5);
  // Approved, it is a draft no more: the next version starts from the published package.
  refused(await into(paula, fresh.documentId), 404, "not-found");

  // Into the next version of a published package; the version stays the person's to raise.
  const theirs = await d.draftOf(erin, { packageId: autumn.id });
  const next = await d.draftOf(paula, { packageId: autumn.id });
  // A draft of a published package may be saved with errors; it takes a design once they are fixed.
  const sound = await textOf(next.documentId);
  await d.saveDraft(paula, next.documentId, sound.replace(/^theme: .*$/m, ""));
  const broken = await d.written();
  const errors = refused(
    await into(paula, next.documentId),
    422,
    "validation-failed",
  );
  assert.match(
    errors.json.error,
    /^The design was not added to the theme package\. .*has errors/,
  );
  assert.deepEqual(await d.written(), broken);
  await d.saveDraft(paula, next.documentId, sound);
  await d.draftOf(paula, {
    newStoryDesign: { name: "board", label: "Board" },
    packageDraftId: next.documentId,
  });
  const small = (await d.bump(paula, next.documentId)).bump;
  assert.equal(small.ok, false);
  assert.deepEqual(
    small.members.filter((m) => m.change !== "unchanged").map((m) => m.name),
    ["board"],
  );
  await d.setVersion(paula, next.documentId, "1.1.0");
  const second = await d.submit(paula, autumn.id, next.documentId);
  assert.equal(second.status, 201, second.body);
  d.published(await w.approve(erin, second.json));
  const last = (await d.packages()).autumn;
  assert.equal(last.version, "1.1.0");
  assert.equal(last.members, 6);
  assert.deepEqual(
    (await d.versions(await d.story("On board", { template: "board" }))).length,
    3,
  );

  // A draft behind the published package takes no new design.
  const behind = await d.written();
  const late = refused(
    await into(erin, theirs.documentId),
    422,
    "validation-failed",
  );
  assert.match(late.body, /newer version/);
  assert.deepEqual(await d.written(), behind);
});
