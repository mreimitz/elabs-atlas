import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import YAML from "yaml";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { designPackagesWaiting } from "../../server/managed/design-package-backfill.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { DESIGN_NAME_LOCK_CLASS } from "../../server/managed/repositories/design-records.mjs";
import {
  appendStored,
  BRIEF,
  NOTES,
  packageWorld,
  paperText,
  publishStored,
  stored,
  THEME,
  themeText,
} from "./design-packages-fixture.mjs";
import { NAME } from "./template-versions-fixture.mjs";

/**
 * DG-547 (RS-41 theme package build plan 2026-12-06, sections 4 and 8) on PostgreSQL: a theme
 * package is drafted, proposed, reviewed and approved as one version.
 *
 * - P1 and P4: five changed designs in one proposal, one impact report and one approval; live
 *   views follow, as-approved views do not; a failure in the middle publishes nothing.
 * - A member published by someone else after the submit: nothing is published.
 * - P2: one changed document design still needs a package version.
 * - P3 and the member version rule (lead decision 2026-12-07): members keep their own numbers.
 * - A theme major reaches content only through a package major (lead decision 2026-12-07).
 * - Drafts, refusals, many releases in a row and the story panel.
 * - The package lock: two backfills at once, an approval beside a server version, and a backfill
 *   that stopped part way.
 *
 * Every publication a test writes itself is written as its revision's author
 * (check_publication_content).
 */
const worded = (m) => {
  m.description = "Clearer words.";
};
const ACCENT = "#008A3F";

/** A refusal that also names a rule, or carries sentences (`assertError` allows neither). */
function refused(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.equal(response.json.code, code, response.body);
  return response;
}

/**
 * The tenant's package lock (design-records.mjs `lockPackages`) held from outside the store, so
 * a test decides the order in which waiting transactions get it. `waiting(n)` resolves once `n`
 * transactions wait for it; both stay well inside the store's lock timeout (2 s).
 */
async function holdPackages(db) {
  const key = [DESIGN_NAME_LOCK_CLASS, `design-package:${tenantId}`];
  await db.query("SELECT pg_advisory_lock($1::int,hashtext($2))", key);
  // (A failed test leaves it to the end of the client's session.)
  const release = () =>
    db.query("SELECT pg_advisory_unlock($1::int,hashtext($2))", key);
  const waiting = async (count) => {
    for (let i = 0; i < 70; i++) {
      const { rows } = await db.query(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND classid=$1::oid AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
        [DESIGN_NAME_LOCK_CLASS],
      );
      if (rows[0].n >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail(`${count} transactions never waited for the package lock`);
  };
  return { release, waiting };
}

test("P1, P4: five designs, one proposal, one impact report, one approval", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, theo, ids } = d;
  await w.grant(w.brand, erin, "reader");
  // Approved before any package existed: only the older records.
  const legacyStory = await d.story("Legacy story");
  const legacyPaper = await d.paper("Legacy paper");
  await d.backfill();
  assert.deepEqual(await d.packageVersions(), ["1.0.0"]);
  // Approved on package 1.0.0.
  const story = await d.story("Story");
  const notes = await d.story("Notes", { template: NOTES });
  const brief = await d.paper("Brief", BRIEF);
  const pinned = await d.story("Pinned", { pin: "package-version: 1.0.0\n" });
  const content = { legacyStory, legacyPaper, story, notes, brief, pinned };
  const seen = async (view) => {
    const out = {};
    for (const [key, id] of Object.entries(content))
      out[key] = await d.versions(id, view);
    return out;
  };
  // Read now, so every cache is warm when the approval has to clear it.
  const liveBefore = await seen("live");
  const approvedBefore = await seen("as-approved");
  assert.deepEqual(liveBefore, {
    legacyStory: ["1.0.0", "2.1.0", "1.4.0"],
    legacyPaper: ["1.0.0", "1.2.0", "1.4.0"],
    story: ["1.0.0", "2.1.0", "1.4.0"],
    notes: ["1.0.0", "1.0.0", "1.4.0"],
    brief: ["1.0.0", "1.0.0", "1.4.0"],
    pinned: ["1.0.0", "2.1.0", "1.4.0"],
  });

  const { packageId, draftId, members, p } = await d.propose(
    paula,
    {
      theme: themeText("1.4.0", ACCENT),
      house: d.houseText("2.1.0", worded),
      notes: d.notesText("1.0.0", worded),
      whitepaper: paperText("1.2.0", { label: "Paper" }),
      brief: d.briefText("1.0.0", { label: "Short paper" }),
    },
    "1.1.0",
  );
  // The server wrote the member versions before the snapshot; the answer names that revision.
  assert.equal(
    p.submittedRevisionId,
    (await w.record(draftId)).headRevisionId,
    "the proposal is the draft's newest revision",
  );
  const proposedText = YAML.parse(await d.revisionText(p.submittedRevisionId));
  assert.equal(proposedText.version, "1.1.0");
  assert.equal(proposedText["theme-version"], "1.4.1");
  assert.deepEqual(proposedText["story-designs"], {
    [NAME]: "2.1.1",
    [NOTES]: "1.0.1",
  });
  assert.deepEqual(proposedText["document-designs"], {
    whitepaper: "1.2.1",
    [BRIEF]: "1.0.1",
  });
  const proposal = await d.proposalAs(erin, p);
  assert.equal(proposal.packageMembers.length, 5);
  assert.equal(proposal.packageMembers[0].kind, "theme");
  const steps = (rows) =>
    Object.fromEntries(
      rows.map((m) => [m.name, [m.currentVersion, m.proposedVersion]]),
    );
  const expectedSteps = {
    corporate: ["1.4.0", "1.4.1"],
    [NAME]: ["2.1.0", "2.1.1"],
    [NOTES]: ["1.0.0", "1.0.1"],
    whitepaper: ["1.2.0", "1.2.1"],
    [BRIEF]: ["1.0.0", "1.0.1"],
  };
  assert.deepEqual(steps(proposal.packageMembers), expectedSteps);
  for (const m of proposal.packageMembers) {
    assert.equal(m.change, "changed");
    // DG-326: a member is named by its document's title, as the Design area names it.
    assert.ok(m.title, `${m.name}: a title`);
    assert.equal(
      m.title,
      (await w.record(m.documentId)).title,
      `${m.name}: its document's title`,
    );
    assert.equal(
      YAML.parse(await d.revisionText(m.submittedRevisionId)).version,
      m.proposedVersion,
      `${m.name}: the reviewers read the bytes that are published`,
    );
  }
  assert.equal(
    (await w.record(members.house)).headRevisionId,
    proposal.packageMembers.find((m) => m.name === NAME).submittedRevisionId,
  );

  // One report: each document once at the top, and by changed design below.
  const report = await d.impact(erin, p);
  assert.equal(report.kind, "design-package");
  assert.deepEqual(
    [report.currentVersion, report.proposedVersion, report.step],
    ["1.0.0", "1.1.0", "minor"],
  );
  assert.deepEqual(steps(report.members), expectedSteps);
  assert.equal(report.members[0].kind, "theme");
  // DG-326: the report names each design as the proposal's rows do, by its document's title.
  assert.deepEqual(
    Object.fromEntries(report.members.map((m) => [m.name, m.title])),
    Object.fromEntries(proposal.packageMembers.map((m) => [m.name, m.title])),
  );
  const { stories, documents } = report.followers;
  assert.deepEqual([stories.count, stories.stays, stories.pinned], [3, 0, 1]);
  assert.deepEqual(
    [documents.count, documents.stays, documents.pinned],
    [2, 0, 0],
  );
  const followers = (name) =>
    report.members.find((m) => m.name === name).followers;
  assert.equal(followers(NAME).stories.count, 2);
  assert.equal(followers(NOTES).stories.count, 1);
  assert.equal(followers("whitepaper").documents.count, 1);
  assert.equal(followers(BRIEF).documents.count, 1);
  assert.equal(report.staysOnOldMajor.total, 0);

  // Who owns Themes alone may not approve the other sections' designs.
  const before = await d.written();
  refused(await d.approveAs(theo, p, erin), 404, "not-found");
  assert.deepEqual(await d.written(), before);

  // All or nothing: the database refuses the last member, then the package version itself.
  for (const failing of [ids.brief, packageId]) {
    await w.db.query(
      `CREATE FUNCTION fail_package_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.document_id='${failing}' THEN RAISE EXCEPTION 'package test'; END IF; RETURN NEW; END $$`,
    );
    await w.db.query(
      "CREATE TRIGGER fail_package_test BEFORE INSERT ON publications FOR EACH ROW EXECUTE FUNCTION fail_package_test()",
    );
    const failed = await w.approve(erin, p);
    await w.db.query("DROP TRIGGER fail_package_test ON publications");
    await w.db.query("DROP FUNCTION fail_package_test()");
    assert.ok(failed.status >= 400, failed.body);
    assert.deepEqual(await d.written(), before);
    assert.deepEqual(await seen("live"), liveBefore);
  }

  const approved = d.published(await w.approve(erin, p));
  assert.equal(approved.documentId, packageId);
  assert.deepEqual(await d.packageVersions(), ["1.0.0", "1.1.0"]);
  assert.equal(await d.currentVersion(ids.theme), "1.4.1");
  assert.equal(await d.currentVersion(ids.house), "2.1.1");
  assert.equal(await d.currentVersion(ids.notes), "1.0.1");
  assert.equal(await d.currentVersion(ids.whitepaper), "1.2.1");
  assert.equal(await d.currentVersion(ids.brief), "1.0.1");
  assert.equal((await d.written()).publications, before.publications + 6);
  assert.equal(
    await w.store.read((tx) => designPackagesWaiting(tx)),
    false,
    "nothing is left for the backfill",
  );

  // P4: what follows changes at once, what was approved does not, and a pin holds.
  assert.deepEqual(await seen("live"), {
    legacyStory: ["1.1.0", "2.1.1", "1.4.1"],
    legacyPaper: ["1.1.0", "1.2.1", "1.4.1"],
    story: ["1.1.0", "2.1.1", "1.4.1"],
    notes: ["1.1.0", "1.0.1", "1.4.1"],
    brief: ["1.1.0", "1.0.1", "1.4.1"],
    pinned: ["1.0.0", "2.1.0", "1.4.0"],
  });
  assert.deepEqual(await seen("as-approved"), approvedBefore);

  // A later approval records the package version and, beside it, the older records.
  const later = await d.story("Later");
  const { publicationId } = await w.record(later);
  const row = async (sql) => (await w.db.query(sql, [publicationId])).rows;
  assert.deepEqual(
    await row(
      "SELECT name,version,pinned FROM content_package_publications WHERE publication_id=$1",
    ),
    [{ name: "corporate", version: "1.1.0", pinned: false }],
  );
  assert.deepEqual(
    await row(
      "SELECT theme_version AS version FROM content_theme_publications WHERE publication_id=$1",
    ),
    [{ version: "1.4.1" }],
  );
  assert.deepEqual(
    (
      await w.store.read((tx) =>
        tx.designRecords.approvedRecords([publicationId]),
      )
    ).get(publicationId).template.version,
    "2.1.1",
  );

  // The lists name what was proposed and decided: the package, not the five
  // internal proposals its approval published the designs with.
  for (const view of ["mine", "reviewable"]) {
    const page = await w.get(
      view === "mine" ? paula : erin,
      `/api/v1/proposals?view=${view}&status=approved&limit=100`,
    );
    assert.equal(page.status, 200, page.body);
    const submitted = new Set();
    for (const id of Object.values(members))
      submitted.add((await w.record(id)).headRevisionId);
    assert.deepEqual(
      page.json.items.filter((one) => submitted.has(one.submittedRevisionId)),
      [],
      `${view}: no internal proposal`,
    );
    if (view === "mine")
      assert.ok(page.json.items.some((one) => one.id === p.id));
  }

  // The reads name the release: a package its designs, a design its package.
  const release = await w.get(erin, `/api/v1/publications/${approved.id}`);
  assert.equal(release.status, 200, release.body);
  assert.equal(release.json.members.length, 5);
  assert.ok(release.json.members.every((m) => m.changed));
  const member = await w.get(
    erin,
    `/api/v1/publications/${(await w.record(ids.house)).publicationId}`,
  );
  assert.equal(member.status, 200, member.body);
  assert.deepEqual(
    [member.json.package.name, member.json.package.version],
    ["corporate", "1.1.0"],
  );
  const area = await w.get(erin, "/api/v1/design-area");
  assert.equal(area.status, 200, area.body);
  assert.deepEqual(
    area.json.packages.map((one) => [
      one.name,
      one.version,
      one.members.length,
    ]),
    [["corporate", "1.1.0", 5]],
  );
});

test("a member published after the submit: the approval publishes nothing", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  await d.backfill();
  const alone = async (id, source) =>
    w.store.transaction(async (tx) => {
      await appendStored(tx, paula.actor, id, source);
      await publishStored(tx, paula.actor, id);
    });
  const conflict = async (p) => {
    const before = await d.written();
    refused(await w.approve(erin, p), 409, "conflict");
    assert.deepEqual(await d.written(), before);
  };

  // A design the proposal changes.
  const changed = await d.propose(
    paula,
    {
      theme: themeText("1.4.0", ACCENT),
      whitepaper: paperText("1.2.0", { label: "Paper" }),
    },
    "1.1.0",
  );
  await alone(ids.whitepaper, paperText("1.3.0", { label: "Other paper" }));
  await conflict(changed.p);
  assert.equal(await d.currentVersion(ids.theme), "1.4.0");
  assert.equal(await d.currentVersion(ids.whitepaper), "1.3.0");

  // The next delivery gives the design published alone its package version.
  assert.equal((await d.backfill()).published, 1);
  const [, next] = await d.packageTexts();
  assert.equal(YAML.parse(next)["document-designs"].whitepaper, "1.3.0");
  // The proposal's package version is now stale as well: refused, never merged.
  await conflict(changed.p);

  // A design the proposal does not change: the version the reviewers read it at is gone.
  const other = await d.propose(
    erin,
    { theme: themeText("1.4.0", ACCENT) },
    "2.0.0",
  );
  await alone(ids.brief, d.briefText("1.1.0", { label: "Other brief" }));
  await conflict(other.p);
  assert.equal(await d.currentVersion(ids.theme), "1.4.0");
});

test("P2: one changed document design needs a package version, and its report lists its documents", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  await w.grant(w.brand, erin, "reader");
  await d.backfill();
  const story = await d.story("Story");
  const paper = await d.paper("Paper");
  const brief = await d.paper("Brief", BRIEF);

  const draft = await d.packageDraft(paula, {
    whitepaper: paperText("1.2.0", { label: "Paper" }),
  });
  const before = await d.written();
  const same = refused(
    await d.submit(paula, draft.packageId, draft.draftId),
    422,
    "validation-failed",
  );
  assert.match(
    same.json.error,
    /Version 1\.0\.0 of the theme package must be greater than 1\.0\.0\. Set the package version to 1\.0\.1\./,
  );
  assert.deepEqual(await d.written(), before, "a refusal steps no version");

  await d.setVersion(paula, draft.draftId, "1.0.1");
  const submitted = await d.submit(paula, draft.packageId, draft.draftId);
  const p = d.published(submitted);
  const report = await d.impact(erin, p);
  assert.deepEqual(
    report.members.map((m) => [m.name, m.currentVersion, m.proposedVersion]),
    [["whitepaper", "1.2.0", "1.2.1"]],
  );
  assert.deepEqual(
    report.contrastDrops,
    [],
    "a document design drops no contrast",
  );
  assert.equal(report.followers.documents.count, 1);
  assert.deepEqual(
    report.followers.documents.samples.map((s) => s.documentId),
    [paper],
  );
  assert.equal(report.followers.stories?.count ?? 0, 0);

  d.published(await w.approve(paula, p));
  assert.deepEqual(await d.packageVersions(), ["1.0.0", "1.0.1"]);
  assert.equal(await d.currentVersion(ids.whitepaper), "1.2.1");
  assert.equal(await d.currentVersion(ids.theme), "1.4.0");
  assert.deepEqual(await d.versions(paper), ["1.0.1", "1.2.1", "1.4.0"]);
  assert.deepEqual(await d.versions(story), ["1.0.1", "2.1.0", "1.4.0"]);
  assert.deepEqual(await d.versions(brief), ["1.0.1", "1.0.0", "1.4.0"]);
});

test("DG-608 C7: a theme draft inside a package draft counts what the package proposal's report counts", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula } = d;
  await w.grant(w.brand, erin, "reader");
  await d.backfill();
  await d.story("Story");
  await d.story("Notes", { template: NOTES });
  await d.paper("Paper");
  await d.story("Pinned", { pin: "package-version: 1.0.0\n" });
  const impactOf = async (who, documentId) => {
    const response = await w.get(
      who,
      `/api/v1/design-drafts/${documentId}/impact`,
    );
    assert.equal(response.status, 200, response.body);
    return validateManagedModel("DesignDraftImpact", response.json);
  };

  const draft = await d.packageDraft(
    paula,
    { theme: themeText("1.4.0", ACCENT) },
    "1.1.0",
  );
  // The member draft speaks for its package: the same counts as the package draft's own.
  const member = await impactOf(paula, draft.members.theme);
  const whole = await impactOf(paula, draft.draftId);
  assert.equal(member.documentId, draft.members.theme);
  assert.deepEqual(
    { ...member, documentId: null },
    { ...whole, documentId: null },
  );
  assert.equal(member.published, true);
  assert.equal(member.valid, true);
  assert.ok(member.follows >= 3, "the three package followers count");
  assert.equal(member.pinned, 1, "the pinned story counts as pinned");

  // The proposal's report counts the same documents, summed over its kinds.
  const submitted = await d.submit(paula, draft.packageId, draft.draftId);
  const report = await d.impact(erin, d.published(submitted));
  const sum = { follows: 0, stays: 0, pinned: 0, complete: true };
  for (const group of Object.values(report.followers)) {
    sum.follows += group.count;
    sum.stays += group.stays;
    sum.pinned += group.pinned;
    sum.complete &&= group.complete;
  }
  assert.deepEqual(
    [member.follows, member.stays, member.pinned, member.complete],
    [sum.follows, sum.stays, sum.pinned, sum.complete],
  );
});

test("DG-552: a package's preview draws its other designs in the new theme, on documents the reader may read", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, theo, dora, nick, ids } = d;
  await w.grant(w.brand, erin, "reader");
  await d.backfill();
  const story = await d.story("Story");
  const paper = await d.paper("Paper");
  const live = async () => [await d.view(story), await d.view(paper)];
  const before = await live();

  // A changed theme restyles the designs that stay as they are.
  const { p } = await d.propose(
    paula,
    { theme: themeText("1.4.1", "#123456") },
    "1.0.1",
  );
  const written = await d.written();
  const preview = await d.preview(erin, p);
  assert.deepEqual(
    [preview.package.previousVersion, preview.package.version],
    ["1.0.0", "1.0.1"],
  );
  assert.deepEqual(
    preview.designs.map((one) => [one.name, one.change]).sort(),
    [
      ["brief", "unchanged"],
      ["corporate", "changed"],
      ["house-brand", "unchanged"],
      ["house-notes", "unchanged"],
      ["whitepaper", "unchanged"],
    ],
  );
  const themeOf = (one) =>
    preview.themes.find((entry) => entry.id === one.theme).theme.effective;
  for (const one of preview.designs)
    assert.equal(
      themeOf(one).light.roles["brand.accent"],
      "#123456",
      `${one.name} takes the proposed theme`,
    );
  const design = (name) => preview.designs.find((one) => one.name === name);
  assert.equal(design("corporate").previousVersion, "1.4.0");
  assert.deepEqual(
    design("house-brand").samples.map((s) => [s.documentId, s.follows]),
    [[story, true]],
  );
  // A design nobody uses yet is drawn on a document of its kind.
  assert.deepEqual(
    design("house-notes").samples.map((s) => [s.documentId, s.follows]),
    [[story, false]],
  );
  assert.deepEqual(
    design("whitepaper").samples.map((s) => [s.documentId, s.follows]),
    [[paper, true]],
  );
  // Paula owns the sections and does not read the Brand folder: no title reaches her.
  const own = await d.preview(paula, p);
  assert.deepEqual(
    own.designs.flatMap((one) => one.samples),
    [],
  );
  // Only who may read the proposal may read its preview: Theo owns the one section it changes,
  // Dora and Nick do not.
  assert.deepEqual(
    (await d.preview(theo, p)).designs.flatMap((one) => one.samples),
    [],
  );
  for (const who of [dora, nick])
    refused(
      await w.get(who, `/api/v1/proposals/${p.id}/design-preview`),
      404,
      "not-found",
    );
  // What is published is drawn as before, and nothing was written.
  assert.deepEqual(await live(), before);
  assert.deepEqual(await d.written(), written);
  assert.equal(await d.currentVersion(ids.theme), "1.4.0");
});

test("DG-552: an owner tries a draft on the documents they chose, and it says which version it needs", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, theo, nick } = d;
  await w.grant(w.brand, erin, "reader");
  await w.grant(w.brand, paula, "reader");
  await d.backfill();
  const first = await d.story("First story");
  const second = await d.story("Second story");
  const paper = await d.paper("Paper");
  const live = async () => [await d.view(first), await d.view(paper)];
  const before = await live();

  // P3's breaking change, submitted as a patch.
  const draft = await d.packageDraft(
    paula,
    {
      theme: themeText("1.4.1", "#123456"),
      house: d.houseText("2.1.0", w.withoutSection),
    },
    "1.0.1",
  );
  const { packageId, draftId, members } = draft;
  const written = await d.written();
  const open = await d.draftPreview(paula, draftId);
  assert.equal(open.documentId, draftId);
  assert.deepEqual(open.package, {
    name: "corporate",
    version: "1.0.1",
    previousVersion: "1.0.0",
    step: "patch",
  });
  assert.deepEqual(
    [open.advice.ok, open.advice.required, open.advice.suggestedVersion],
    [false, "major", "2.0.0"],
  );
  assert.match(open.advice.problems.join(" "), /needs a major release/);
  assert.equal(open.maySetSamples, true);
  assert.deepEqual(open.chosenSamples, []);
  const samples = (body, name) =>
    body.designs
      .find((one) => one.name === name)
      .samples.map((s) => s.documentId);
  assert.deepEqual(samples(open, "house-brand").sort(), [first, second].sort());
  for (const one of open.designs)
    assert.equal(
      open.themes.find((entry) => entry.id === one.theme).theme.effective.light
        .roles["brand.accent"],
      "#123456",
      one.name,
    );
  // The draft of one design answers for the package it is in.
  assert.deepEqual(await d.draftPreview(paula, members.house), {
    ...open,
    documentId: members.house,
  });

  // The choice, from a member's draft: it belongs to the published package.
  const put = await d.putSamples(paula, members.house, [first, paper]);
  assert.equal(put.status, 200, put.body);
  const chosen = [
    { documentId: first, kind: "story", title: "First story", readable: true },
    { documentId: paper, kind: "doc", title: "Paper", readable: true },
  ];
  assert.deepEqual(validateManagedModel("DesignSamples", put.json), {
    documentId: members.house,
    chosenSamples: chosen,
  });
  assert.deepEqual(await d.sampleSets(), { [packageId]: [first, paper] });
  const tried = await d.draftPreview(paula, draftId);
  assert.deepEqual(tried.chosenSamples, chosen);
  assert.deepEqual(samples(tried, "house-brand"), [first]);
  assert.deepEqual(samples(tried, "whitepaper"), [paper]);

  // The same list again is no second record.
  const audits = async () =>
    (
      await w.db.query(
        "SELECT resource_id AS id FROM audit WHERE action='design.samples.set'",
      )
    ).rows.map((row) => row.id);
  assert.equal(
    (await d.putSamples(paula, draftId, [first, paper])).status,
    200,
  );
  assert.deepEqual(await audits(), [packageId]);

  // Who may not open the draft learns nothing, and an unreadable document never joins.
  for (const who of [erin, nick]) {
    refused(
      await w.get(who, `/api/v1/design-drafts/${draftId}/preview`),
      404,
      "not-found",
    );
    refused(await d.putSamples(who, draftId, []), 404, "not-found");
  }
  refused(
    await w.get(paula, `/api/v1/design-drafts/${first}/preview`),
    404,
    "not-found",
  );

  // Theo owns Themes and does not read the Brand folder: the set is there, its titles are not.
  const his = await d.packageDraft(theo, {
    theme: themeText("1.4.1", "#654321"),
  });
  const blind = await d.draftPreview(theo, his.draftId);
  const unread = [first, paper].map((documentId) => ({
    documentId,
    readable: false,
  }));
  assert.deepEqual(blind.chosenSamples, unread);
  assert.deepEqual(
    blind.designs.flatMap((one) => one.samples),
    [],
  );
  assert.doesNotMatch(JSON.stringify(blind), /First story|Paper"/);
  refused(
    await d.putSamples(theo, his.draftId, [second]),
    422,
    "validation-failed",
  );
  // What is in the set may stay, in another order, and he still sees only ids.
  const turned = await d.putSamples(theo, his.draftId, [paper, first]);
  assert.equal(turned.status, 200, turned.body);
  assert.deepEqual(turned.json.chosenSamples, [...unread].reverse());
  for (const bad of [[first, first], Array(13).fill(first), ["x"], "x"])
    assert.ok((await d.putSamples(paula, draftId, bad)).status >= 400);
  assert.deepEqual(await d.sampleSets(), { [packageId]: [paper, first] });

  // Theo owns no section any more: his draft stays his, the set is not his to change.
  assert.equal(blind.maySetSamples, true);
  await d.setOwners("design-themes", [erin, paula]);
  assert.equal((await d.draftPreview(theo, his.draftId)).maySetSamples, false);
  refused(await d.putSamples(theo, his.draftId, []), 403, "forbidden");
  assert.deepEqual(await d.sampleSets(), { [packageId]: [paper, first] });

  // Nothing published, proposed or saved changed while trying.
  const now = await d.written();
  assert.equal(now.publications, written.publications);
  assert.equal(now.proposals, written.proposals);
  assert.deepEqual(await live(), before);

  // The approver sees the same documents, in the preview and in the report.
  await d.setVersion(paula, draftId, "2.0.0");
  assert.equal((await d.draftPreview(paula, draftId)).advice.ok, true);
  const p = d.published(await d.submit(paula, packageId, draftId));
  const seen = await d.preview(erin, p);
  assert.deepEqual(samples(seen, "house-brand"), [first]);
  assert.deepEqual(
    seen.chosenSamples.map((s) => s.documentId),
    [paper, first],
  );
  assert.deepEqual(
    (await d.impact(erin, p)).followers.stories.samples.map(
      (s) => s.documentId,
    ),
    [first],
  );
});

test("members keep their own numbers: a person sets only the package's", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  await d.backfill();
  const story = await d.story("Story");

  // A patched design at 2.1.0 in a package at 1.0.0; the theme draft differs in its number only.
  const patch = await d.propose(
    paula,
    { theme: themeText("1.9.0"), house: d.houseText("2.1.0", worded) },
    "1.0.1",
  );
  assert.deepEqual(
    (await d.proposalAs(paula, patch.p)).packageMembers.map((m) => [
      m.name,
      m.proposedVersion,
    ]),
    [[NAME, "2.1.1"]],
    "a design whose only change is its number is left out",
  );
  d.published(await w.approve(erin, patch.p));
  assert.equal(await d.currentVersion(ids.house), "2.1.1");
  assert.equal(await d.currentVersion(ids.theme), "1.4.0");
  assert.deepEqual(await d.versions(story), ["1.0.1", "2.1.1", "1.4.0"]);
  assert.deepEqual(await d.versions(story, "as-approved"), [
    "1.0.0",
    "2.1.0",
    "1.4.0",
  ]);

  // A number the author set that passes is kept.
  const kept = await d.propose(
    paula,
    {
      house: d.houseText("2.4.0", (m) => {
        m.description = "Better words.";
      }),
    },
    "1.0.2",
  );
  d.published(await w.approve(erin, kept.p));
  assert.equal(await d.currentVersion(ids.house), "2.4.0");
});

test("P3: a removed layout needs a major package, at submit and at approval", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  await d.backfill();
  const story = await d.story("Story");
  const draft = await d.packageDraft(paula, {
    house: d.houseText("2.1.0", w.withoutSection),
  });
  for (const version of ["1.0.1", "1.1.0"]) {
    await d.setVersion(paula, draft.draftId, version);
    const small = refused(
      await d.submit(paula, draft.packageId, draft.draftId),
      422,
      "validation-failed",
    );
    assert.match(small.json.error, /needs a major release/);
    assert.match(small.json.error, /Set the package version to 2\.0\.0\./);
  }
  const bump = await w.dependencies.design.packageBump({
    actor: paula.actor,
    documentId: draft.members.house,
    text: d.houseText("2.1.0", w.withoutSection),
  });
  assert.deepEqual(
    [bump.ok, bump.required, bump.suggestedVersion],
    [false, "major", "2.0.0"],
  );
  // The browser's read of the same answer, on the saved text, from either draft.
  for (const documentId of [draft.draftId, draft.members.house]) {
    const path = `/api/v1/design-drafts/${documentId}/package`;
    const read = await w.get(paula, path);
    assert.equal(read.status, 200, read.body);
    assert.deepEqual(
      [read.json.documentId, read.json.packageId],
      [documentId, draft.packageId],
    );
    assert.deepEqual(read.json.bump, bump);
    refused(await w.get(d.nick, path), 404, "not-found");
  }

  // A proposal that got past the submit's check (as written by older or other code), with its
  // member already at a number that passes: the approval checks the package's number again.
  await d.saveDraft(
    paula,
    draft.members.house,
    d.houseText("3.0.0", w.withoutSection),
  );
  const head = await w.record(draft.draftId);
  const source = (await d.revisionText(head.headRevisionId)).replace(
    `${NAME}: 2.1.0`,
    `${NAME}: 3.0.0`,
  );
  assert.equal(YAML.parse(source)["story-designs"][NAME], "3.0.0");
  await d.saveDraft(paula, draft.draftId, source);
  const input = await d.proposalInput(draft.packageId, draft.draftId);
  const member = await w.record(draft.members.house);
  const audit = {
    actorId: paula.actor.id,
    action: "design-packages.fixture",
    requestId: randomUUID(),
  };
  const target = await w.record(draft.packageId);
  const forced = await w.store.transaction(async (tx) => {
    const proposal = await tx.proposals.insert({
      tenantId,
      targetDocumentId: input.targetDocumentId,
      submittedDocumentId: input.submittedDocumentId,
      submittedRevisionId: input.submittedRevisionId,
      expectedPublicationId: input.expectedPublicationId,
      authorId: paula.actor.id,
      submittedTitle: target.title,
      submittedKind: "design-package",
      submissionSummary: "Forced",
      audit,
    });
    await tx.designRecords.insertProposalMembers({
      proposalId: proposal.id,
      rows: [
        {
          memberDocumentId: ids.house,
          submittedDocumentId: draft.members.house,
          submittedRevisionId: member.headRevisionId,
          expectedPublicationId: (await tx.documents.get(ids.house))
            .publicationId,
        },
      ],
    });
    return proposal;
  });
  const before = await d.written();
  const late = refused(
    await w.approve(erin, {
      id: forced.id,
      expectedPublicationId: input.expectedPublicationId,
      submittedRevisionId: input.submittedRevisionId,
    }),
    422,
    "validation-failed",
  );
  assert.match(late.json.error, /needs a major release/);
  assert.deepEqual(await d.written(), before);

  await d.saveDraft(
    paula,
    draft.members.house,
    d.houseText("2.1.0", w.withoutSection),
  );
  await d.setVersion(paula, draft.draftId, "2.0.0");
  const p = d.published(await d.submit(paula, draft.packageId, draft.draftId));
  d.published(await w.approve(erin, p));
  assert.deepEqual(await d.packageVersions(), ["1.0.0", "2.0.0"]);
  assert.equal(await d.currentVersion(ids.house), "3.0.0");
  assert.deepEqual(await d.versions(story), ["1.0.0", "2.1.0", "1.4.0"]);
});

test("a theme major reaches content through a package major, and approved content when it moves", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  await w.grant(w.brand, erin, "reader");
  const legacy = await d.story("Legacy");
  await d.backfill();
  const recorded = await d.story("Recorded");
  const old = ["1.0.0", "2.1.0", "1.4.0"];
  const { p } = await d.propose(
    paula,
    { theme: themeText("2.0.0", ACCENT) },
    "2.0.0",
  );
  const report = await d.impact(erin, p);
  assert.deepEqual(
    report.staysOnOldMajor.items.map((s) => s.documentId).sort(),
    [legacy, recorded].sort(),
    "content on the unchanged design, held back by the package's major",
  );
  const approvedBefore = [
    await d.view(legacy, "as-approved"),
    await d.view(recorded, "as-approved"),
  ];
  d.published(await w.approve(erin, p));
  assert.equal(await d.currentVersion(ids.theme), "2.0.0");
  assert.equal(await d.currentVersion(ids.house), "2.1.0", "no new design");

  const fresh = await d.story("Fresh");
  assert.deepEqual(await d.versions(fresh), ["2.0.0", "2.1.0", "2.0.0"]);
  for (const id of [legacy, recorded]) {
    assert.deepEqual(await d.versions(id), old);
    assert.equal((await d.view(id)).package.heldBack, "2.0.0");
  }
  for (const [at, id] of [legacy, recorded].entries()) {
    const now = await d.view(id, "as-approved");
    assert.deepEqual(now.effective, approvedBefore[at].effective);
    assert.deepEqual(await d.versions(id, "as-approved"), [
      approvedBefore[at].package?.version ?? null,
      "2.1.0",
      "1.4.0",
    ]);
  }

  // An approval keeps the major the content is on (DG-321); it moves when its text names the
  // new version, and from then on it follows that major without the pin.
  const again = async (pin, title) => {
    await w.save(w.author, recorded, d.storyText(title, { pin }));
    d.published(await w.approve(w.owner, await w.propose(w.author, recorded)));
  };
  await again("", "Approved again");
  assert.deepEqual(await d.versions(recorded), old);
  await again("package-version: 2.0.0\n", "On the new version");
  assert.deepEqual(await d.versions(recorded), ["2.0.0", "2.1.0", "2.0.0"]);
  await again("", "Following again");
  assert.deepEqual(await d.versions(recorded), ["2.0.0", "2.1.0", "2.0.0"]);
  const patch = await d.propose(
    paula,
    { house: d.houseText("2.1.0", worded) },
    "2.0.1",
  );
  d.published(await w.approve(erin, patch.p));
  assert.deepEqual(await d.versions(recorded), ["2.0.1", "2.1.1", "2.0.0"]);
  assert.deepEqual(await d.versions(legacy), old);
});

test("DG-326: a document approved on package 1.x reads that record after package 2.0.0", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula } = d;
  await w.grant(w.brand, erin, "reader");
  await d.backfill();
  const paper = await d.paper("Approved");
  const story = await d.story("Story");
  const { p } = await d.propose(
    paula,
    { theme: themeText("2.0.0", ACCENT) },
    "2.0.0",
  );
  d.published(await w.approve(erin, p));
  const fresh = await d.paper("Fresh");

  // Both reads of a document's publication name the design and package version its approval
  // recorded: the old major for the paper approved before 2.0.0, the new one after it.
  const record = async (id) => {
    const published = await w.get(erin, `/api/v1/documents/${id}/published`);
    assert.equal(published.status, 200, published.body);
    validateManagedModel("PublishedDocument", published.json);
    const read = await w.get(
      erin,
      `/api/v1/publications/${published.json.publication.id}`,
    );
    assert.equal(read.status, 200, read.body);
    validateManagedModel("PublicPublication", read.json);
    assert.deepEqual(read.json.approved, published.json.publication.approved);
    return read.json.approved;
  };
  const approved = await record(paper);
  assert.deepEqual(approved.package, { name: "corporate", version: "1.0.0" });
  assert.equal(approved.design.name, "whitepaper");
  assert.deepEqual((await record(fresh)).package, {
    name: "corporate",
    version: "2.0.0",
  });
  // Only a document carries the record.
  const storyRead = await w.get(erin, `/api/v1/documents/${story}/published`);
  assert.equal(storyRead.status, 200, storyRead.body);
  assert.equal("approved" in storyRead.json.publication, false);
});

test("drafts and refusals: one package draft, no member alone, a new snapshot per proposal", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, theo, nick, ids } = d;
  await d.backfill();
  const packageId = (await d.packageRecord()).id;
  refused(
    await w.post(nick, "/api/v1/design-drafts", { packageId }),
    404,
    "not-found",
  );

  const draft = await d.packageDraft(paula, {
    house: d.houseText("2.1.0", worded),
  });
  // The same person gets the same drafts; another person gets their own.
  assert.equal(
    (await d.draftOf(paula, { packageId })).documentId,
    draft.draftId,
  );
  const reopened = await d.draftOf(paula, {
    sourcePublicationId: (await w.record(ids.house)).publicationId,
  });
  assert.equal(reopened.documentId, draft.members.house);
  assert.notEqual(
    (await d.draftOf(theo, { packageId })).documentId,
    draft.draftId,
  );

  // A packaged design is proposed with its package, whoever asks.
  const before = await d.written();
  for (const who of [paula, erin]) {
    const submittedId =
      who === paula
        ? draft.members.house
        : (await d.packageDraft(erin, { house: d.houseText("2.1.0", worded) }))
            .members.house;
    const alone = refused(
      await d.submit(who, ids.house, submittedId),
      409,
      "conflict",
    );
    assert.equal(alone.json.rule, "design-package-member");
  }
  assert.equal((await d.written()).proposals, before.proposals);

  // A member saved after a submit gives the next submit its own revision and snapshot.
  await d.setVersion(paula, draft.draftId, "1.0.1");
  const first = d.published(await d.submit(paula, packageId, draft.draftId));
  await d.saveDraft(
    paula,
    draft.members.house,
    d.houseText("2.1.1", (m) => {
      m.description = "Other words.";
    }),
  );
  const second = d.published(await d.submit(paula, packageId, draft.draftId));
  assert.notEqual(second.submittedRevisionId, first.submittedRevisionId);
  const memberOf = async (p) =>
    (await d.proposalAs(paula, p)).packageMembers[0].submittedRevisionId;
  assert.notEqual(await memberOf(first), await memberOf(second));
  assert.match(await d.revisionText(await memberOf(first)), /Clearer words\./);

  // The first one approved makes the other stale: refused, not merged.
  d.published(await w.approve(erin, first));
  const after = await d.written();
  refused(await w.approve(erin, second), 409, "conflict");
  assert.deepEqual(await d.written(), after);
  // A draft that began on the version before starts again: it names the version it began on.
  refused(
    await d.submit(
      paula,
      packageId,
      draft.draftId,
      first.expectedPublicationId,
    ),
    409,
    "conflict",
  );
  assert.notEqual(
    (await d.draftOf(paula, { packageId })).documentId,
    draft.draftId,
  );
});

test("DG-326: a package draft from an earlier version is reviewed against the current one and must pass it", async (t) => {
  const d = await packageWorld(t);
  const { w, paula } = d;
  await d.backfill();
  const { id: packageId, publicationId: first } = await d.packageRecord();
  d.published(
    await w.approve(
      paula,
      (await d.propose(paula, { house: d.houseText("2.1.0", worded) }, "1.1.0"))
        .p,
    ),
  );
  const current = await w.record(packageId);
  assert.notEqual(current.publicationId, first);
  assert.deepEqual(await d.packageVersions(), ["1.0.0", "1.1.0"]);
  const [earlier, latest] = (await d.packageTexts()).map((text) =>
    YAML.parse(text),
  );
  const house = await d.currentVersion(d.ids.house);
  assert.equal(latest["story-designs"][NAME], house);
  assert.notEqual(earlier["story-designs"][NAME], house);

  const draft = await d.draftOf(paula, { sourcePublicationId: first });
  assert.equal(draft.sourceVersion, "1.0.0");
  assert.equal(draft.currentVersion, "1.1.0");
  assert.equal(draft.basePublicationId, current.publicationId);
  assert.equal(draft.lineage.sourcePublicationId, first);
  const source = YAML.parse(
    await d.revisionText((await w.record(draft.documentId)).headRevisionId),
  );
  assert.equal(source.version, "1.0.0");
  assert.deepEqual(source["story-designs"], earlier["story-designs"]);

  // Its designs are always the current ones, so as it was opened it adds nothing to 1.1.0.
  const before = await d.written();
  const same = refused(
    await d.submit(paula, packageId, draft.documentId),
    422,
    "validation-failed",
  );
  assert.match(
    same.json.error,
    /Nothing in this theme package differs from version 1\.1\.0/,
  );
  assert.deepEqual(await d.written(), before);

  // Changed but left on the earlier version, the submit is refused and writes nothing.
  const described = (version) =>
    YAML.stringify({ ...source, version, description: "Started from 1.0.0." });
  await d.saveDraft(paula, draft.documentId, described("1.0.0"));
  const saved = await d.written();
  const behind = refused(
    await d.submit(paula, packageId, draft.documentId),
    422,
    "validation-failed",
  );
  assert.match(behind.json.error, /must be greater than 1\.1\.0/);
  assert.deepEqual(await d.written(), saved);

  // Undo, design by design: a design's draft from its earlier publication joins this package
  // draft with that version's text; every design left alone stays at its current publication.
  const [houseFirst] = (
    await w.db.query(
      "SELECT id FROM publications WHERE document_id=$1 ORDER BY number",
      [d.ids.house],
    )
  ).rows.map((row) => row.id);
  const houseEarlier = await d.revisionText(
    (
      await w.db.query("SELECT revision_id FROM publications WHERE id=$1", [
        houseFirst,
      ])
    ).rows[0].revision_id,
  );
  const member = await d.draftOf(paula, { sourcePublicationId: houseFirst });
  assert.equal(member.packageDraftId, draft.documentId, "one package draft");
  assert.equal(member.lineage.sourcePublicationId, houseFirst);
  assert.equal(
    await d.revisionText((await w.record(member.documentId)).headRevisionId),
    houseEarlier,
  );

  // Above the current version, it is approved.
  await d.saveDraft(paula, draft.documentId, described("1.2.0"));
  const p = d.published(await d.submit(paula, packageId, draft.documentId));
  assert.equal(p.expectedPublicationId, current.publicationId);
  d.published(await w.approve(paula, p));
  assert.deepEqual(await d.packageVersions(), ["1.0.0", "1.1.0", "1.2.0"]);
  const published = YAML.parse((await d.packageTexts()).at(-1));
  assert.equal(published.description, "Started from 1.0.0.");
  const { version: _a, ...restored } = YAML.parse(houseEarlier);
  const now = await d.currentVersion(d.ids.house);
  assert.notEqual(now, house, "the restored design takes a new version");
  assert.equal(published["story-designs"][NAME], now);
  const { version: _b, ...houseNow } = YAML.parse(
    await d.revisionText(
      (
        await w.db.query(
          "SELECT p.revision_id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
          [d.ids.house],
        )
      ).rows[0].revision_id,
    ),
  );
  assert.deepEqual(houseNow, restored, "the design is 1.0.0's again");
  // The designs nobody touched are the current ones, not 1.0.0's.
  assert.deepEqual(
    { ...published["story-designs"], [NAME]: null },
    { ...latest["story-designs"], [NAME]: null },
  );
  assert.deepEqual(published["document-designs"], latest["document-designs"]);
  assert.equal(published["theme-version"], latest["theme-version"]);
});

test("DG-326: a package proposal lists the contrast pairs its theme takes below their threshold", async (t) => {
  const d = await packageWorld(t);
  const { paula } = d;
  await d.backfill();
  const { p } = await d.propose(
    paula,
    {
      theme: YAML.stringify({
        ...THEME,
        version: "1.5.0",
        artwork: {},
        brand: { ...THEME.brand, ink: "#DDDDDD" },
      }),
    },
    "1.1.0",
  );
  const report = await d.impact(paula, p);
  assert.deepEqual(
    report.members.map((m) => m.kind),
    ["theme"],
  );
  const drop = report.contrastDrops.find(
    (entry) => entry.role === "brand.ink" && entry.scheme === "light",
  );
  assert.ok(drop, JSON.stringify(report.contrastDrops));
  assert.equal(drop.on, "brand.surface");
  assert.ok(drop.currentRatio >= drop.threshold);
  assert.ok(drop.proposedRatio < drop.threshold);
});

test("an edited draft of a design the package leaves out refuses the submit until it is deleted", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  await d.backfill();
  const deletion = createDeletionServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const trash = async (documentId) =>
    deletion.deleteDocument({
      actor: paula.actor,
      documentId,
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: (await w.record(documentId)).version,
      }),
      requestId: randomUUID(),
    });
  const change = async (draftId, edit) => {
    const { headRevisionId } = await w.record(draftId);
    const manifest = YAML.parse(await d.revisionText(headRevisionId));
    edit(manifest);
    await d.saveDraft(paula, draftId, YAML.stringify(manifest));
  };
  const refusal = `The draft of the story design ${NAME} has changes, but the theme package does not include it. Add it to the package, or delete that draft.`;
  const refusedThenSubmitted = async ({ packageId, draftId }, memberId) => {
    const before = await d.written();
    const response = refused(
      await d.submit(paula, packageId, draftId),
      422,
      "validation-failed",
    );
    assert.ok(response.body.includes(refusal), response.body);
    assert.deepEqual(await d.written(), before);
    await trash(memberId);
    return d.published(await d.submit(paula, packageId, draftId));
  };

  // The design is taken out of the package text after its draft was edited.
  const draft = await d.packageDraft(paula, {
    theme: themeText("1.4.0", ACCENT),
    house: d.houseText("2.1.0", worded),
  });
  await change(draft.draftId, (m) => {
    m.version = "2.0.0";
    delete m["story-designs"][NAME];
  });
  const first = await refusedThenSubmitted(draft, draft.members.house);
  d.published(await w.approve(erin, first));
  assert.equal(await d.currentVersion(ids.house), "2.1.0");

  // A design an earlier version removed still opens inside the package.
  const later = await d.packageDraft(paula, {
    house: d.houseText("2.1.0", worded),
  });
  await change(later.draftId, (m) => {
    m.version = "2.0.1";
    m.label = "Corporate look";
  });
  const second = await refusedThenSubmitted(later, later.members.house);
  d.published(await w.approve(erin, second));
  assert.deepEqual(await d.packageVersions(), ["1.0.0", "2.0.0", "2.0.1"]);
});

/** `fn`'s result with the number of permission loads (facts.mjs `load`) its requests made. */
async function withLoads(store, fn) {
  const { read, transaction } = store;
  let loads = 0;
  const counting = (open) => (work, options) =>
    open.call(
      store,
      (tx) => {
        const models = tx.readModels;
        const { withMetadataBudget } = models;
        models.withMetadataBudget = function (budget) {
          // Each load opens its repeatable reads once; a submit and a contract have no other.
          if (budget.repeatable) loads++;
          return withMetadataBudget.call(this, budget);
        };
        return work(tx);
      },
      options,
    );
  store.read = counting(read);
  store.transaction = counting(transaction);
  try {
    return { result: await fn(), loads };
  } finally {
    Object.assign(store, { read, transaction });
  }
}

test("a package is released eight times in a row, each with a theme change from a new draft", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, nick, ids } = d;
  await d.backfill();
  await w.grant(w.brand, nick, "reader");
  // Each draft copies the version before it, so every release makes the copy history of the
  // package and of its theme one level deeper. The depth limit holds for each read of it: summed
  // over a request's reads it refused the third release (429).
  const drafts = new Set();
  const submitLoads = [];
  const contractLoads = [];
  for (let round = 1; round <= 8; round++) {
    const color = `#0080${(16 + round).toString(16)}`;
    const draft = await d.packageDraft(
      paula,
      { theme: themeText("1.4.0", color) },
      `1.${round}.0`,
    );
    drafts.add(draft.draftId).add(draft.members.theme);
    const { result: submitted, loads } = await withLoads(w.store, () =>
      d.submit(paula, draft.packageId, draft.draftId),
    );
    assert.equal(
      submitted.status,
      201,
      `release ${round}, submit: ${submitted.body}`,
    );
    submitLoads.push(loads);
    const approved = await w.approve(erin, submitted.json);
    assert.equal(
      approved.status,
      201,
      `release ${round}, approve: ${approved.body}`,
    );
    // What a reader's story needs to show its slides.
    const { result: contract, loads: read } = await withLoads(w.store, () =>
      w.get(nick, `/api/v1/story-contract?template=${NAME}`),
    );
    assert.equal(
      contract.status,
      200,
      `release ${round}, contract: ${contract.body}`,
    );
    assert.equal(
      contract.json.theme.effective.light.roles["brand.accent"],
      color,
    );
    contractLoads.push(read);
  }
  assert.equal(drafts.size, 16, "a new package and theme draft each time");
  // Each load reads one version's whole history, so deciding every version refused a story's
  // readers after eighteen releases (429). Only the versions an answer rests on are decided, and
  // which documents a submit locks is found without deciding anything.
  for (const [what, loads] of Object.entries({
    submit: submitLoads,
    contract: contractLoads,
  })) {
    assert.ok(loads[0] > 0);
    assert.ok(
      Math.max(...loads.slice(2)) <= loads[1],
      `permission loads per ${what}: ${loads.join(", ")}`,
    );
  }
  assert.equal((await d.packageVersions()).at(-1), "1.8.0");
  const { revisionId } = (
    await w.db.query(
      'SELECT p.revision_id AS "revisionId" FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1',
      [ids.theme],
    )
  ).rows[0];
  assert.match(await d.revisionText(revisionId), /#008018/);
});

test("a design's own proposal from before its package is refused at approval", async (t) => {
  const d = await packageWorld(t);
  const { w, paula, ids } = d;
  // Open when the server is upgraded: proposed alone, as every design was until then.
  await w.save(
    paula,
    ids.whitepaper,
    paperText("1.2.1", { label: "Proposed before" }),
  );
  const p = await w.propose(paula, ids.whitepaper);
  await d.backfill();
  const before = await d.written();
  const alone = refused(await w.approve(paula, p), 409, "conflict");
  assert.equal(alone.json.rule, "design-package-member");
  assert.deepEqual(await d.written(), before);
  assert.equal(await d.currentVersion(ids.whitepaper), "1.2.0");
  assert.deepEqual(await d.packageVersions(), ["1.0.0"]);
});

test("the story panel reads a design through its package, a package pin included", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula } = d;
  await d.backfill();
  const following = await d.story("Following");
  const pinned = await d.story("Pinned", { pin: "package-version: 1.0.0\n" });
  const { p } = await d.propose(
    paula,
    { house: d.houseText("2.1.0", worded) },
    "1.0.1",
  );
  d.published(await w.approve(erin, p));
  const panel = async (id) => {
    const response = await w.get(w.author, `/api/v1/stories/${id}/template`);
    assert.equal(response.status, 200, response.body);
    const { mode, resolved, latest } = response.json;
    return [mode, resolved.version, latest.version];
  };
  assert.deepEqual(await panel(following), ["latest", "2.1.1", "2.1.1"]);
  assert.deepEqual(await panel(pinned), ["pinned", "2.1.0", "2.1.1"]);
});

test("a whiteboard that places a theme package saves and lists it", async (t) => {
  const d = await packageWorld(t);
  const { w } = d;
  await d.backfill();
  const { id: target } = await d.packageRecord();
  const response = await w.post(w.author, "/api/v1/documents", {
    folderId: w.brand.id,
    title: "Board",
    kind: "whiteboard",
    yaml: `title: Board\nwhiteboard: 1\nobjects:\n  - { id: p1, type: placement, asset: ${target}, resolution: live, box: { x: 0, y: 0, w: 300, h: 200 } }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(response.status, 201, response.body);
  const { rows } = await w.db.query(
    "SELECT source_object_id AS object, target_document_id AS target, kind FROM reference_edges WHERE source_document_id=$1",
    [response.json.id],
  );
  assert.deepEqual(rows, [{ object: "p1", target, kind: "design-package" }]);
});

test("two backfills at once make one package per name", async (t) => {
  const d = await packageWorld(t);
  const lock = await holdPackages(d.w.db);
  const both = Promise.allSettled([d.backfill(), d.backfill()]);
  await lock.waiting(2);
  await lock.release();
  for (const result of await both)
    assert.equal(result.status, "fulfilled", String(result.reason));
  const packages = async () =>
    (
      await d.w.db.query(
        "SELECT count(*)::int AS n FROM documents WHERE kind='design-package'",
      )
    ).rows[0].n;
  assert.equal(await packages(), 1);
  assert.deepEqual(await d.packageVersions(), ["1.0.0"]);
  const skipped = d.logged.filter((e) =>
    JSON.stringify(e).includes("design-package-not-added"),
  );
  assert.ok(skipped.length <= 1, JSON.stringify(d.logged));
  assert.equal((await d.backfill()).published, 0);
  assert.equal(await d.w.store.read((tx) => designPackagesWaiting(tx)), false);
  assert.equal(await packages(), 1);
});

test("a backfill refused at create continues with the package that exists", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, sections } = d;
  // A package document another pass made, not published yet.
  const source = YAML.stringify({
    package: "corporate",
    label: "Corporate",
    version: "1.0.0",
    theme: "corporate",
    "theme-version": "1.4.0",
    "story-designs": { [NAME]: "2.1.0", [NOTES]: "1.0.0" },
    "document-designs": { [BRIEF]: "1.0.0", whitepaper: "1.2.0" },
  });
  const lock = await holdPackages(w.db);
  const pass = d.backfill();
  pass.catch(() => {});
  await lock.waiting(1);
  const existing = await w.store.transaction((tx) =>
    stored(
      tx,
      erin.actor,
      sections["design-themes"].id,
      "design-package",
      "corporate package",
      source,
    ),
  );
  await lock.release();
  const result = await pass;
  assert.deepEqual(
    [result.published, result.complete],
    [1, true],
    JSON.stringify(d.logged),
  );
  assert.equal((await d.packageRecord()).id, existing.id);
  assert.equal(
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM documents WHERE kind='design-package'",
      )
    ).rows[0].n,
    1,
  );
  assert.deepEqual(await d.packageVersions(), ["1.0.0"]);
});

test("a package approval and a server version at once both finish, in either order", async (t) => {
  for (const serverFirst of [true, false]) {
    const d = await packageWorld(t);
    const { w, erin, paula } = d;
    await d.backfill();
    const { packageId, p } = await d.propose(
      paula,
      { house: d.houseText("2.1.0", worded) },
      "1.0.1",
    );
    const [text] = await d.packageTexts();
    const version = () =>
      w.review.publishPackageVersion({
        actor: erin.actor,
        documentId: packageId,
        text: YAML.stringify({
          ...YAML.parse(text),
          version: "1.0.1",
          label: "Renamed",
        }),
        details: { reason: "design-package-backfill" },
        requestId: randomUUID(),
      });
    const lock = await holdPackages(w.db);
    const settle = (promise) =>
      promise.then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    const started = {};
    const start = {
      server: () => (started.server = settle(version())),
      approval: () => (started.approval = settle(w.approve(erin, p))),
    };
    const order = serverFirst ? ["server", "approval"] : ["approval", "server"];
    start[order[0]]();
    await lock.waiting(1);
    start[order[1]]();
    await lock.waiting(2);
    await lock.release();
    const [server, approval] = [await started.server, await started.approval];
    assert.ok(approval.value, String(approval.error));
    if (serverFirst) {
      assert.ok(server.value?.publicationId, String(server.error));
      refused(approval.value, 409, "conflict");
      assert.equal(await d.currentVersion(d.ids.house), "2.1.0");
    } else {
      d.published(approval.value);
      assert.equal(server.error?.code, "template-version-refused");
      assert.equal(await d.currentVersion(d.ids.house), "2.1.1");
    }
    assert.deepEqual(await d.packageVersions(), ["1.0.0", "1.0.1"]);
  }
});

test("a backfill that stopped part way goes on at the next delivery", async (t) => {
  const d = await packageWorld(t);
  const { w, paula, ids } = d;
  // Before any package: two more house versions, with a story pinning each older one.
  const first = await d.story("On 2.1.0", { pin: "template-version: 2.1.0\n" });
  const publishHouse = async (version, description) => {
    await w.save(
      paula,
      ids.house,
      d.houseText(version, (m) => {
        m.description = description;
      }),
    );
    d.published(await w.approve(paula, await w.propose(paula, ids.house)));
  };
  await publishHouse("2.2.0", "Second.");
  const second = await d.story("On 2.2.0", {
    pin: "template-version: 2.2.0\n",
  });
  await publishHouse("2.3.0", "Third.");
  const following = await d.story("Following");
  const drawn = async () => {
    const out = [];
    for (const id of [first, second, following])
      for (const view of ["live", "as-approved"]) {
        const [, design, theme] = await d.versions(id, view);
        out.push([design, theme, (await d.view(id, view)).effective]);
      }
    return out;
  };
  const before = await drawn();

  const part = await d.backfill({ maxVersions: 1 });
  assert.deepEqual([part.published, part.complete], [1, false]);
  assert.deepEqual(await d.packageVersions(), ["1.0.0-pinned.1"]);
  assert.equal(await w.store.read((tx) => designPackagesWaiting(tx)), true);
  assert.deepEqual(await drawn(), before, "half a history changes no view");

  const rest = await d.backfill();
  assert.deepEqual([rest.published, rest.complete], [2, true]);
  assert.deepEqual(await d.packageVersions(), [
    "1.0.0-pinned.1",
    "1.0.0-pinned.2",
    "1.0.0",
  ]);
  assert.equal(await w.store.read((tx) => designPackagesWaiting(tx)), false);
  assert.deepEqual(await drawn(), before);
  assert.deepEqual(await d.versions(following), ["1.0.0", "2.3.0", "1.4.0"]);
});
