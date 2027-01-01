import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  FOLDER_REQUEST_REASONS,
  HISTORY_OF_ANOTHER,
  HISTORY_REASONS,
  correctHistory,
  historyRounds,
  namedByHistory,
  planFolderRequests,
  planConversions,
  planRestoreHistory,
  readRestoreHistory,
  reportHistory,
  reportHistoryOfAnother,
  sameHistory,
  untilHistorySettles,
} from "../../server/managed/restore-history.mjs";
import {
  namedDesign,
  planDesignDefaults,
  withReturningDesign,
} from "../../server/managed/restore-designs.mjs";
import { restoreUnits } from "../../server/managed/restore-order.mjs";
import { formatRestoreReport, parseRestoreArgs } from "../restore-managed.mjs";

// DG-572 part C3b: reading and planning what was published, proposed and approved.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = (value) =>
  `sha256:${createHash("sha256").update(value).digest("hex")}`;
const at = (minute) =>
  new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString();
const ANN = id(901),
  BEN = id(902),
  GONE = id(909),
  DOC = id(1),
  FOLDER = id(800);

const version = (n, documentId, minute, over = {}) => ({
  revisionId: id(n),
  documentId,
  kind: "theme",
  actorId: ANN,
  contentHash: sha(`text ${n}`),
  byteLength: 6,
  createdAt: at(minute),
  summary: "",
  savedAs: "manual",
  schemaVersion: "1",
  rendererVersion: "r",
  valid: true,
  diagnostics: [],
  reviewTargetId: DOC,
  reviewBasePublicationId: null,
  dependencies: [],
  overrideBases: [],
  catalog: null,
  images: [],
  blocks: [],
  ...over,
});
const proposal = (n, over = {}) => ({
  proposalId: id(n),
  status: "approved",
  targetDocumentId: DOC,
  targetFolderId: null,
  submittedDocumentId: DOC,
  submittedRevisionId: id(n),
  submittedCopyOf: null,
  expectedPublicationId: null,
  resealedRevisionId: null,
  redrawDesign: null,
  approvedRevisionId: null,
  createdDocumentId: null,
  createdRevisionId: null,
  authorId: ANN,
  createdAt: at(0),
  displayStatus: "recorded",
  title: "Blue",
  kind: "theme",
  summary: "",
  comment: "",
  decision: { actorId: BEN, decidedAt: at(1), comment: "Good" },
  reviewedStories: [],
  packageMembers: [],
  ...over,
});
const publication = (n, number, over = {}) => ({
  publicationId: id(n),
  number,
  proposalId: id(n),
  revisionDocumentId: DOC,
  revisionId: id(n),
  authorId: ANN,
  approverId: BEN,
  rendererVersion: "r",
  createdAt: at(1),
  displayStatus: "recorded",
  sourceReviewedProposalId: id(n),
  storyTemplate: null,
  theme: null,
  documentDesign: null,
  designPackage: null,
  packageMembers: [],
  ...over,
});

/** The backup's record of one or more documents, in memory. */
function section(records, { scope, stored = [], extra = [] } = {}) {
  const contents = new Map(),
    files = [];
  const put = (kind, name, value) => {
    const f = { path: `review-history/${name}.json`, kind };
    contents.set(f.path, value);
    files.push(f);
  };
  for (const r of records) put("document", r.documentId, r);
  for (const e of extra) put(e.kind, e.name ?? e.kind, e.value);
  return {
    section: {
      scope: {
        revisions: scope ?? "published-proposed-or-pinned-by-one-of-them",
      },
      files,
      storedFiles: stored.map(([directory, bytes]) => ({
        path: `review-history/${directory}/${sha(bytes).slice(7)}`,
        contentHash: sha(bytes),
        byteLength: bytes.length,
      })),
    },
    readRecord: async (f) => contents.get(f.path),
    read: async (f) =>
      Buffer.from(stored.find(([, b]) => sha(b) === f.contentHash)[1]),
  };
}
const record = (over = {}) => ({
  documentId: DOC,
  publications: [],
  proposals: [],
  revisions: [],
  ...over,
});
const fresh = (over = {}) => ({
  visibility: "shared",
  authorId: ANN,
  atOriginalFolder: true,
  headRevisionId: id(999),
  contentHash: sha("head"),
  copiedFrom: null,
  publishedAs: null,
  basePublicationId: null,
  memberOfPackage: null,
  packageDraftMembers: [],
  ...over,
});
const server = (over = {}) => ({
  people: new Set([ANN, BEN]),
  documents: new Set(),
  trashed: new Set(),
  folders: new Set(),
  publications: new Map(),
  revisions: new Map(),
  proposals: new Map(),
  pictures: () => true,
  ...over,
});
const plan = async (records, { documents, here, ...options } = {}) => {
  const history = await readRestoreHistory(section(records, options));
  return planRestoreHistory({
    history,
    fresh: new Map(documents ?? [[DOC, fresh()]]),
    here: server(here),
  });
};
const named = (steps) =>
  steps.map((s) => `${s.kind} ${Number(s.id.slice(-12))}`);

/**
 * `count` releases of one document: the first from itself, each later one from a copy its
 * author made of the release before and has since deleted.
 */
function releases(count, kind = "theme") {
  const out = record();
  for (let i = 0; i < count; i++) {
    const n = 100 + i,
      copy = i ? id(300 + i) : DOC,
      before = i ? id(n - 1) : null;
    out.revisions.push(
      version(n, copy, i * 3, { kind, reviewBasePublicationId: before }),
    );
    out.proposals.push(
      proposal(n, {
        kind,
        submittedDocumentId: copy,
        submittedCopyOf: i
          ? {
              documentId: DOC,
              publicationId: before,
              revisionId: id(n - 1),
            }
          : null,
        expectedPublicationId: before,
        createdAt: at(i * 3 + 1),
        decision: { actorId: BEN, decidedAt: at(i * 3 + 2), comment: "" },
      }),
    );
    out.publications.push(
      publication(n, i + 1, {
        revisionDocumentId: copy,
        createdAt: at(i * 3 + 2),
      }),
    );
  }
  return out;
}

test("a backup that does not record all a restore needs has no history to restore", async () => {
  const none = async () => assert.fail("nothing is read");
  assert.equal(
    await readRestoreHistory({ section: null, readRecord: none, read: none }),
    null,
  );
  assert.equal(
    await readRestoreHistory({
      ...section([releases(1)], { scope: "published-or-proposed" }),
      readRecord: none,
    }),
    null,
  );
});

test("the record is read strictly: shapes, repeats and files that are not listed", async () => {
  const text = "name: Blue\n";
  const r = releases(1);
  r.revisions[0].contentHash = sha(text);
  const history = await readRestoreHistory(
    section([r], { stored: [["revisions", text]] }),
  );
  const only = history.revisions.get(id(100));
  assert.equal((await history.sourceText(only)).toString(), text);
  assert.equal(await history.manifest(only), null);
  assert.throws(
    () => history.image({ contentHash: sha("x"), contentType: "image/png" }),
    { code: "backup-manifest-invalid" },
  );
  for (const broken of [
    record({ proposals: [proposal(5), proposal(5)] }),
    record({ proposals: [proposal(5, { status: "maybe" })] }),
    record({ publications: [publication(5, 1, { approverId: "Ben" })] }),
    record({ revisions: [version(5, DOC, 0, { contentHash: "sha256:1" })] }),
  ])
    await assert.rejects(readRestoreHistory(section([broken])), {
      code: "backup-manifest-invalid",
    });
});

test("a proposal keeps the design its Public copy is redrawn with; an older backup asks for none", async () => {
  const { redrawDesign: _none, ...older } = proposal(6);
  const { proposals } = await readRestoreHistory(
    section([
      record({
        proposals: [proposal(5, { redrawDesign: "corporate" }), older],
      }),
    ]),
  );
  assert.equal(proposals.get(id(5)).redrawDesign, "corporate");
  assert.equal(proposals.get(id(6)).redrawDesign, null);
  for (const redrawDesign of ["Not a name", "follow", 7])
    await assert.rejects(
      readRestoreHistory(
        section([record({ proposals: [proposal(5, { redrawDesign })] })]),
      ),
      { code: "backup-manifest-invalid" },
    );
});

test("a version's catalog parts come back with who supplied them", async () => {
  const entry = JSON.stringify({ name: "Server" });
  const source = {
    role: "entry",
    vendor: null,
    documentId: id(50),
    revisionId: id(51),
    contentHash: sha("part"),
    sourcePublicationId: id(52),
    sourceTargetDocumentId: id(50),
  };
  const registration = sha("registration");
  const r = record({
    revisions: [
      version(5, DOC, 0, {
        catalog: {
          registration,
          parts: [
            {
              reference: "server",
              requestedReferences: ["server"],
              metadataHash: sha(entry),
              byteLength: entry.length,
              adapterVersion: "1",
              iconIndexHash: null,
              provenance: "hosted",
              sources: [
                source,
                {
                  ...source,
                  sourcePublicationId: null,
                  sourceTargetDocumentId: null,
                },
              ],
            },
          ],
        },
      }),
    ],
  });
  const read = (registrations) =>
    readRestoreHistory(
      section([r], {
        stored: [["catalog-parts", entry]],
        extra: [{ kind: "catalog-registrations", value: { registrations } }],
      }),
    );
  const history = await read({ [registration]: { icons: [] } });
  const manifest = await history.manifest(history.revisions.get(id(5)));
  assert.deepEqual(manifest.registrationSnapshot, { icons: [] });
  assert.deepEqual(manifest.catalogSnapshots[0].catalogEntry, {
    name: "Server",
  });
  assert.deepEqual(
    manifest.catalogSnapshots[0].sources.map((s) => s.authority),
    [
      {
        type: "publication",
        publicationId: id(52),
        targetDocumentId: id(50),
      },
      { type: "direct" },
    ],
  );
  // Without the registration the version cannot be written as it was.
  const without = await read({});
  assert.equal(without.hasRegistration(without.revisions.get(id(5))), false);
});

test("releases come back in their order, each after its text, proposal and approval", async () => {
  const p = await plan([releases(3)]);
  const steps = named(p.steps);
  const place = (s) => {
    assert.ok(steps.includes(s), s);
    return steps.indexOf(s);
  };
  for (const n of [100, 101, 102]) {
    assert.ok(place(`version ${n}`) < place(`proposal ${n}`));
    assert.ok(place(`proposal ${n}`) < place(`decision ${n}`));
    assert.ok(place(`decision ${n}`) < place(`publication ${n}`));
  }
  // A copy is made of a release that is there.
  assert.ok(place("publication 100") < place("origin 301"));
  assert.ok(place("origin 301") < place("version 101"));
  // The copies the approvals name, which the backup holds only as texts, come back to their
  // author beside the document.
  assert.deepEqual(
    p.standIns.map((d) => [d.documentId, d.ofDocumentId, d.authorId]),
    [
      [id(301), DOC, ANN],
      [id(302), DOC, ANN],
    ],
  );
  const d = p.documents.get(DOC);
  assert.equal(d.publicationId, id(102));
  assert.equal(d.publications, 3);
  assert.equal(d.proposals, 3);
  assert.equal(d.openProposals, 0);
  assert.deepEqual(d.leftOut, { publications: {}, proposals: {} });
  // C3c: the threads made while reviewing these proposals come back with them.
  assert.deepEqual(d.threadProposals, [id(100), id(101), id(102)]);
  assert.equal(p.documents.get(id(301)).head.targetId, DOC);
  assert.deepEqual(p.wanted, []);
});

test("a long chain of releases is planned whole", async () => {
  const p = await plan([releases(60)]);
  assert.equal(p.documents.get(DOC).publications, 60);
  assert.equal(p.standIns.length, 59);
});

test(
  "a release copy that cannot come back is decided once, returns as a draft beside its release, and the restore ends",
  { timeout: 5_000 },
  async () => {
    // DG-572: the copies are in the restore but refused (their author has no Personal area here).
    // Left out of the history, each is planned as a draft beside its release, so it has history again;
    // that is no new change, or the restore decides for ever.
    const history = await readRestoreHistory(section([releases(3)]));
    const copies = [id(301), id(302)];
    const runs = [DOC, ...copies].map((documentId) => ({
      local: {
        sourceDocumentId: documentId,
        originalVisibility: documentId === DOC ? "shared" : "private",
        authorId: ANN,
        originalFolderId: FOLDER,
      },
      report:
        documentId === DOC
          ? {
              action: "create",
              visibility: "shared",
              authorId: ANN,
              folderId: FOLDER,
            }
          : { action: "rejected", reason: "personal-area-missing" },
      another: false,
      atOriginalFolder: true,
      history: null,
    }));
    let rounds = 0;
    const p = await untilHistorySettles(() => {
      rounds++;
      const plan = planRestoreHistory({
        history,
        fresh: new Map(
          runs
            .filter((r) => !r.another)
            .map((r) => [
              r.local.sourceDocumentId,
              fresh({ visibility: r.local.originalVisibility }),
            ]),
        ),
        here: server(),
      });
      for (const run of runs)
        run.history = plan.documents.get(run.local.sourceDocumentId) ?? null;
      return correctHistory(runs) ? undefined : plan;
    }, historyRounds(runs));
    assert.equal(rounds, 2);
    assert.deepEqual(
      runs.map((r) => r.another),
      [false, true, true],
    );
    assert.equal(p.documents.get(DOC).publications, 3);
    assert.deepEqual(
      p.standIns.map((d) => d.documentId),
      copies,
    );
    // A mark that changes again is a fault: the restore stops with a code, not for ever.
    let tries = 0;
    await assert.rejects(
      untilHistorySettles(() => {
        tries++;
        return undefined;
      }, 3),
      { name: "StoreError", code: "restore-history-unsettled" },
    );
    assert.equal(tries, 3);
    assert.equal(historyRounds(runs), 8);
  },
);

test("one release that cannot stand leaves out every release, with the reason", async () => {
  const r = releases(3);
  r.publications[1].approverId = GONE;
  const p = await plan([r]);
  assert.deepEqual(p.standIns, []);
  const d = p.documents.get(DOC);
  assert.equal(d.publicationId, null);
  assert.equal(d.publications, 0);
  assert.equal(d.proposals, 0);
  assert.deepEqual(d.leftOut, {
    publications: { [HISTORY_REASONS.person]: 3 },
    proposals: { [HISTORY_REASONS.person]: 3 },
  });
  assert.ok(!p.steps.some((s) => ["proposal", "publication"].includes(s.kind)));
  // C3c: so their comment threads stay out, unless the proposal is here for this document.
  assert.deepEqual(d.threadProposals, []);
  const here = (targetDocumentId) => ({
    proposals: new Map([[id(101), { status: "approved", targetDocumentId }]]),
  });
  assert.deepEqual(
    (await plan([r], { here: here(DOC) })).documents.get(DOC).threadProposals,
    [id(101)],
  );
  assert.deepEqual(
    (await plan([r], { here: here(id(77)) })).documents.get(DOC)
      .threadProposals,
    [],
  );
});

test("a release whose record is incomplete is never made up", async () => {
  for (const over of [
    { displayStatus: "unavailable" },
    { sourceReviewedProposalId: null },
    { number: 4 },
  ]) {
    const r = releases(1);
    Object.assign(r.publications[0], over);
    const d = (await plan([r])).documents.get(DOC);
    assert.deepEqual(d.leftOut.publications, {
      [HISTORY_REASONS.incomplete]: 1,
    });
  }
});

test("an open proposal comes back open, and only to the reviewers it was shown to", async () => {
  const draft = id(400);
  const r = releases(1);
  r.revisions.push(
    version(200, draft, 10, { reviewBasePublicationId: id(100) }),
  );
  r.proposals.push(
    proposal(200, {
      status: "submitted",
      submittedDocumentId: draft,
      expectedPublicationId: id(100),
      decision: null,
      createdAt: at(11),
    }),
  );
  const copy = fresh({
    visibility: "private",
    copiedFrom: {
      documentId: DOC,
      publicationId: id(100),
      revisionId: id(100),
    },
  });
  const at_ = (atOriginalFolder) =>
    plan([r], {
      documents: [
        [DOC, fresh({ atOriginalFolder })],
        [draft, copy],
      ],
    });
  const there = await at_(true);
  assert.equal(there.documents.get(DOC).openProposals, 1);
  assert.ok(named(there.steps).includes("proposal 200"));
  // Open: no decision is written for it.
  assert.ok(!named(there.steps).includes("decision 200"));
  const elsewhere = await at_(false);
  assert.equal(elsewhere.documents.get(DOC).openProposals, 0);
  assert.equal(elsewhere.documents.get(DOC).publications, 1);
  assert.deepEqual(elsewhere.documents.get(DOC).leftOut.proposals, {
    [HISTORY_REASONS.folder]: 1,
  });
});

test("a proposal whose draft is gone comes back only once it was approved", async () => {
  const r = record({
    revisions: [version(200, id(400), 0)],
    proposals: [
      proposal(200, { status: "rejected", submittedDocumentId: id(400) }),
    ],
  });
  const p = await plan([r]);
  assert.deepEqual(p.standIns, []);
  assert.deepEqual(p.documents.get(DOC).leftOut.proposals, {
    [HISTORY_REASONS.missing]: 1,
  });
});

test("a draft for a folder waits for that folder", async () => {
  const draft = fresh({ visibility: "private" });
  const r = record({
    revisions: [version(200, DOC, 0)],
    proposals: [
      proposal(200, {
        status: "submitted",
        targetDocumentId: null,
        targetFolderId: FOLDER,
        decision: null,
      }),
    ],
  });
  const p = (folders) =>
    plan([r], {
      documents: [[DOC, draft]],
      here: { folders: new Set(folders) },
    });
  assert.equal((await p([FOLDER])).documents.get(DOC).openProposals, 1);
  assert.deepEqual((await p([])).documents.get(DOC).leftOut.proposals, {
    [HISTORY_REASONS.folder]: 1,
  });
});

test("a private document's first version decides who reads it, so it must be its author's", async () => {
  const r = record({
    revisions: [version(200, DOC, 0, { actorId: BEN }), version(201, DOC, 5)],
  });
  const p = (over) => plan([r], { documents: [[DOC, fresh(over)]] });
  assert.deepEqual(
    (await p({ visibility: "private" })).documents.get(DOC).revisionIds,
    [],
  );
  assert.deepEqual((await p({})).documents.get(DOC).revisionIds, [
    id(200),
    id(201),
  ]);
});

test("the newest version stays as it was when it is itself in the history", async () => {
  const r = releases(1);
  const head = (over = {}) =>
    plan([r], {
      documents: [
        [
          DOC,
          fresh({
            headRevisionId: id(100),
            contentHash: sha("text 100"),
            ...over,
          }),
        ],
      ],
    }).then((p) => p.documents.get(DOC).head.kept);
  assert.equal(await head(), true);
  assert.equal(await head({ contentHash: sha("other") }), false);
  assert.equal(await head({ headRevisionId: id(101) }), false);
  // It would be reviewed against something else than the record says.
  assert.equal(await head({ basePublicationId: id(100) }), false);
});

test("history that needs another document says which, and takes it along", async () => {
  const THEME = id(2);
  const r = releases(1, "story");
  r.publications[0].theme = {
    documentId: THEME,
    publicationId: id(500),
    name: "Blue",
    version: 1,
    pinned: true,
    createdAt: at(0),
  };
  const theme = {
    ...record(),
    documentId: THEME,
    revisions: [version(500, THEME, 0, { reviewTargetId: THEME })],
    proposals: [
      proposal(500, { targetDocumentId: THEME, submittedDocumentId: THEME }),
    ],
    publications: [publication(500, 1, { revisionDocumentId: THEME })],
  };
  const alone = await plan([r, theme]);
  assert.deepEqual(alone.wanted, [THEME]);
  assert.deepEqual(alone.documents.get(DOC).leftOut.publications, {
    [HISTORY_REASONS.missing]: 1,
  });
  const both = await plan([r, theme], {
    documents: [
      [DOC, fresh()],
      [THEME, fresh()],
    ],
  });
  assert.deepEqual(both.wanted, []);
  assert.equal(both.documents.get(DOC).publications, 1);
  assert.deepEqual([...both.edges.get(DOC)], [THEME]);
  assert.deepEqual([...both.edges.get(THEME)], []);
  const steps = named(both.steps);
  assert.ok(
    steps.indexOf("publication 500") < steps.indexOf("publication 100"),
  );
  // The theme is live here with that version: nothing more is needed.
  const live = await plan([r], {
    here: {
      documents: new Set([THEME]),
      publications: new Map([[id(500), { documentId: THEME }]]),
    },
  });
  assert.equal(live.documents.get(DOC).publications, 1);
});

test("everything the history names is asked for in one read", async () => {
  const history = await readRestoreHistory(section([releases(2)]));
  const asked = namedByHistory(history, new Map([[DOC, fresh()]]));
  assert.deepEqual([...asked.people].sort(), [ANN, BEN]);
  assert.deepEqual([...asked.documents].sort(), [DOC, id(301)]);
  assert.deepEqual([...asked.publications].sort(), [id(100), id(101)]);
  assert.deepEqual([...asked.revisions].sort(), [id(100), id(101)]);
});

test("the design a text names, and the errors that only say it is missing", () => {
  assert.deepEqual(namedDesign("doc", "---\ndesign: Letter\n---\n\n# A\n"), {
    kind: "document-design",
    name: "Letter",
  });
  assert.equal(namedDesign("doc", "# A\n"), null);
  assert.equal(namedDesign("diagram", "nodes: []\n"), null);
  const design = { kind: "document-design", name: "Letter" };
  const missing = { code: "not-in-enum", path: "design", severity: "error" },
    other = { code: "not-in-enum", path: "lang", severity: "error" };
  const check = (issues) =>
    withReturningDesign(design, {
      valid: false,
      issues,
      diagnostics: [
        ...issues.map(({ code, severity }) => ({ code, severity })),
        { code: "note", severity: "info" },
      ],
    });
  assert.deepEqual(check([missing]), {
    valid: true,
    diagnostics: [{ code: "note", severity: "info" }],
  });
  assert.equal(check([missing, other]).valid, false);
  assert.equal(check([other]).diagnostics.length, 2);
  const story = { kind: "story-template", name: "Blue" };
  const says = (message) =>
    withReturningDesign(story, {
      valid: false,
      issues: [{ code: "L-001", severity: "error", message }],
      diagnostics: [{ code: "L-001", severity: "error" }],
    }).valid;
  assert.equal(
    says("Template Blue does not exist or has no publication."),
    true,
  );
  assert.equal(
    says("Template Red does not exist or has no publication."),
    false,
  );
});

test("what a document's history needs is written before it", () => {
  const item = (needs = [], over = {}) => ({
    refs: [],
    parent: null,
    exists: false,
    needs,
    ...over,
  });
  assert.deepEqual(restoreUnits([item([1]), item()]), [[1], [0]]);
  assert.deepEqual(restoreUnits([item([1]), item([0])]), [[0, 1]]);
});

test("the report names what comes back, what does not and what it needs", async () => {
  const r = releases(2);
  const p = await plan([r]);
  const history = reportHistory({
    id: DOC,
    history: p.documents.get(DOC),
    details: { packageDraftMembers: [], publishedAs: null, copiedFrom: null },
    standIns: p.standIns,
  });
  assert.deepEqual(history, {
    versions: 1,
    publications: 2,
    proposals: 2,
    draftsBeside: 1,
  });
  assert.equal(sameHistory(history, { ...history }), true);
  assert.equal(sameHistory(history, { ...history, publications: 1 }), false);
  const backup = await readRestoreHistory(section([r]));
  assert.deepEqual(reportHistoryOfAnother(backup, DOC), {
    publicationsLeftOut: { [HISTORY_OF_ANOTHER]: 2 },
    proposalsLeftOut: { [HISTORY_OF_ANOTHER]: 2 },
  });
  const report = {
    mode: "preview",
    planDigest: sha("plan"),
    manifestHash: sha("manifest"),
    scope: { notRestored: [] },
    backupEmpty: [],
    backupUnknown: [],
    summary: { create: 1 },
    items: [
      {
        path: "team/Blue.yaml",
        sourceDocumentId: DOC,
        action: "create",
        title: "Blue",
        history: {
          ...history,
          openProposals: 1,
          proposalsLeftOut: { [HISTORY_REASONS.person]: 4 },
          linksLeftOut: ["theme-package"],
        },
      },
      {
        path: "personal/Blue copy.yaml",
        sourceDocumentId: id(301),
        action: "rejected",
        reason: "folder-missing",
        title: "Blue copy",
        history: {
          backBeside: { documentId: DOC, reason: "release-needs-its-text" },
        },
      },
    ],
    historyNeeds: [id(2)],
  };
  const text = formatRestoreReport(report);
  assert.match(text, /2 published versions, 2 proposals, 1 of them open/);
  assert.match(text, /1 drafts back beside it, private to their authors/);
  // DG-572: a copy its release brings back says, per copy, where it went and why.
  assert.match(
    text,
    new RegExp(
      `back beside document ${DOC}, private to its author: release needs its text`,
    ),
  );
  assert.match(
    text,
    /4 proposals left out: names a person this server does not know/,
  );
  assert.match(text, /not linked to its theme package/);
  assert.match(text, new RegExp(`use --all: ${id(2)}`));
  assert.doesNotMatch(text, /left out, as asked/);
  assert.match(
    formatRestoreReport({ ...report, historySkipped: true }),
    /Published versions and proposals were left out, as asked\./,
  );
  // The job's log names documents by id only.
  assert.doesNotMatch(formatRestoreReport(report, { titles: false }), /Blue/);
});

test("the history can be left out on request", () => {
  const argv = ["--backup", "b", "--actor", ANN, "--all"];
  assert.equal(parseRestoreArgs(argv).skipReviewHistory, false);
  assert.equal(
    parseRestoreArgs([...argv, "--skip-review-history"]).skipReviewHistory,
    true,
  );
});

// DG-572 part C3c: folder publication requests.
const SOURCE = id(810),
  PUBLIC = id(811),
  DESTINATION = id(812);
const folderRequest = (n, over = {}) => ({
  folderPublicationId: id(n),
  mode: "request",
  status: "approved",
  requesterId: ANN,
  sourceFolderId: SOURCE,
  destinationFolderId: DESTINATION,
  publicFolderId: PUBLIC,
  summary: "For everyone",
  createdAt: at(n % 60),
  namedAudience: false,
  decision: { actorId: BEN, decidedAt: at((n % 60) + 1), comment: "Fine" },
  publishedCount: 1,
  foldersDone: 1,
  batchCount: 1,
  failure: null,
  stopped: null,
  folders: [
    {
      sourceFolderId: SOURCE,
      publicFolderId: PUBLIC,
      publicParentId: DESTINATION,
      action: "create",
      name: "Team",
      depth: 0,
    },
  ],
  items: [
    {
      position: 0,
      sourceDocumentId: DOC,
      sourceRevisionId: id(100),
      sourceFolderId: SOURCE,
      publicDocumentId: id(2),
      action: "create",
      kind: "theme",
      title: "Blue",
      contentHash: sha("blue"),
    },
  ],
  ...over,
});
const requestFile = (r, revisions = [version(100, DOC, 0)]) => ({
  kind: "folder-request",
  name: `folder-requests/${r.folderPublicationId}`,
  value: {
    format: "atlas-backup-folder-request",
    formatVersion: 1,
    ...r,
    revisions,
  },
});
const requestsHere = (over = {}) => ({
  requests: new Set(),
  folders: new Set([SOURCE, PUBLIC, DESTINATION]),
  open: new Set(),
  revisions: new Map([[id(100), { documentId: DOC }]]),
  people: new Set([ANN, BEN]),
  ...over,
});

test("a folder request is read with the versions it snapshot", async () => {
  const older = folderRequest(20);
  delete older.namedAudience;
  const history = await readRestoreHistory(
    section([], {
      extra: [requestFile(folderRequest(10)), requestFile(older, [])],
    }),
  );
  assert.deepEqual([...history.requests.keys()], [id(10), id(20)]);
  assert.deepEqual(history.requests.get(id(10)), folderRequest(10));
  // A backup of before it said whether a request was for named people.
  assert.equal(history.requests.get(id(20)).namedAudience, null);
  // Its versions are versions of their documents, as any other the history names.
  assert.deepEqual(
    history.ofDocument.revisions.get(DOC).map((r) => r.revisionId),
    [id(100)],
  );
  for (const broken of [
    [requestFile(folderRequest(10)), requestFile(folderRequest(10))],
    [requestFile(folderRequest(10, { status: "maybe" }))],
    [requestFile(folderRequest(10, { mode: "later" }))],
    [requestFile(folderRequest(10, { namedAudience: "no" }))],
    [requestFile(folderRequest(10, { items: [{ position: 0 }] }))],
  ])
    await assert.rejects(readRestoreHistory(section([], { extra: broken })), {
      code: "backup-manifest-invalid",
    });
});

test("a folder request comes back only when all it names is here, and never for named people", () => {
  const plan = (requests, here, written) =>
    planFolderRequests({
      requests: new Map(requests.map((r) => [r.folderPublicationId, r])),
      here: requestsHere(here),
      written,
    });
  const ids = (p) =>
    p.restore.map((r) => Number(r.folderPublicationId.slice(-12)));
  const all = [
    folderRequest(1),
    folderRequest(2, { status: "rejected" }),
    folderRequest(3, {
      status: "withdrawn",
      decision: { actorId: ANN, decidedAt: at(5), comment: "" },
    }),
    folderRequest(4, {
      status: "stopped",
      stopped: { actorId: ANN, stoppedAt: at(9) },
    }),
    folderRequest(5, {
      status: "submitted",
      decision: null,
      publishedCount: 0,
      foldersDone: 0,
      batchCount: 0,
    }),
  ];
  assert.deepEqual(ids(plan(all)), [1, 2, 3, 4, 5]);
  assert.deepEqual(plan(all).leftOut, {});
  // One already on the server is left alone.
  const kept = plan(all, { requests: new Set([id(2)]) });
  assert.deepEqual([ids(kept), kept.alreadyHere], [[1, 3, 4, 5], 1]);
  const reasonOf = (r, here, written) => {
    const p = plan([r], here, written);
    assert.equal(p.restore.length, 0);
    return Object.keys(p.leftOut);
  };
  assert.deepEqual(reasonOf(folderRequest(1, { namedAudience: true })), [
    "readers-not-in-backup",
  ]);
  assert.deepEqual(reasonOf(folderRequest(1, { namedAudience: null })), [
    "readers-not-in-backup",
  ]);
  assert.deepEqual(reasonOf(folderRequest(1, { status: "publishing" })), [
    "publishing-in-progress",
  ]);
  assert.deepEqual(reasonOf(folderRequest(1), { folders: new Set() }), [
    "folders-missing",
  ]);
  // A decided request needs one of its folders; an open one its source and destination.
  assert.equal(
    plan([folderRequest(1)], { folders: new Set([PUBLIC]) }).restore.length,
    1,
  );
  assert.deepEqual(reasonOf(all[4], { folders: new Set([SOURCE, PUBLIC]) }), [
    "folders-missing",
  ]);
  assert.deepEqual(reasonOf(folderRequest(1), { people: new Set([ANN]) }), [
    "person-missing",
  ]);
  assert.deepEqual(reasonOf(all[3], { people: new Set([BEN]) }), [
    "person-missing",
  ]);
  assert.deepEqual(reasonOf(folderRequest(1), { revisions: new Map() }), [
    "item-source-missing",
  ]);
  // A version of another document is not the one the request snapshot.
  assert.deepEqual(
    reasonOf(folderRequest(1), {
      revisions: new Map([[id(100), { documentId: id(3) }]]),
    }),
    ["item-source-missing"],
  );
  // A version this restore writes under its own id is enough.
  assert.equal(
    plan(
      [folderRequest(1)],
      { revisions: new Map() },
      new Map([[id(100), DOC]]),
    ).restore.length,
    1,
  );
  // An open request comes back open, unless its folder has one already.
  assert.deepEqual(reasonOf(all[4], { open: new Set([SOURCE]) }), [
    "open-request-exists",
  ]);
  const twoOpen = plan([
    { ...all[4], folderPublicationId: id(7), createdAt: at(30) },
    all[4],
  ]);
  assert.deepEqual(
    [ids(twoOpen), twoOpen.leftOut],
    [[5], { "open-request-exists": 1 }],
  );
  assert.deepEqual([...FOLDER_REQUEST_REASONS].sort(), [
    "folders-missing",
    "item-source-missing",
    "open-request-exists",
    "person-missing",
    "publishing-in-progress",
    "readers-not-in-backup",
  ]);
});

test("the report says what became of the folder requests", () => {
  const report = {
    mode: "preview",
    planDigest: sha("plan"),
    manifestHash: sha("manifest"),
    scope: { notRestored: ["grants"] },
    backupEmpty: [],
    backupUnknown: [],
    summary: {},
    items: [],
    folderRequests: {
      restore: 3,
      alreadyHere: 1,
      leftOut: { "readers-not-in-backup": 2 },
    },
  };
  assert.match(
    formatRestoreReport(report),
    /Folder publication requests: 3 will come back; 1 are here already; 2 were for named people, whom the backup does not name\./,
  );
  assert.match(
    formatRestoreReport({
      ...report,
      mode: "apply",
      results: {},
      folderRequests: { restored: 2, alreadyHere: 0, leftOut: {}, failed: 1 },
    }),
    /Folder publication requests: 2 came back; 1 failed; a rerun tries them again\./,
  );
  assert.doesNotMatch(
    formatRestoreReport({ ...report, folderRequests: undefined }),
    /Folder publication requests/,
  );
});

// DG-572 C6a: the backup's design default choices come back under their own ids and times.
test("design defaults: own ids and times, chooser or operator, and which default is current", () => {
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const [themeA, themeB, story, gone, written] = [11, 12, 13, 14, 15].map(id);
  const [ann, ghost, operator] = [21, 22, 23].map(id);
  const choice = (n, kind, documentId, actorId, createdAt) => ({
    id: id(n),
    kind,
    documentId,
    actorId,
    createdAt,
  });
  const choices = [
    choice(1, "theme", themeA, ann, "2026-11-01T08:00:00.000Z"),
    choice(2, "theme", themeB, ghost, "2026-11-02T08:00:00.000Z"),
    choice(3, "story-template", story, ann, "2026-11-01T09:00:00.000Z"),
    choice(4, "document-design", gone, ann, "2026-11-01T10:00:00.000Z"),
    choice(5, "document-design", themeA, ann, "2026-11-01T11:00:00.000Z"),
    choice(6, "story-template", written, ann, "2026-11-03T08:00:00.000Z"),
  ];
  const documents = new Map([
    [themeA, { kind: "theme", live: true }],
    [themeB, { kind: "theme", live: true }],
    [story, { kind: "story-template", live: true }],
  ]);
  const seeded = (kind, documentId) => ({
    id: id(90),
    documentId,
    createdAt: "2026-12-19T08:00:00.000Z",
    kind,
  });
  const [designFolder, otherFolder] = [31, 32].map(id);
  const plan = (over = {}, folderId = designFolder) =>
    planDesignDefaults({
      choices,
      here: {
        ids: new Set(),
        documents,
        designFolders: new Set([designFolder]),
        current: new Map(),
        chosen: new Map(),
        ...over,
      },
      written: new Map([[written, { kind: "story-template", folderId }]]),
      people: new Set([ann, operator]),
      operatorId: operator,
    });

  // An empty server: every usable choice comes back as it was, oldest first.
  const empty = plan();
  assert.deepEqual(
    empty.restore.map((r) => [r.id, r.actorId]),
    [
      [id(1), ann],
      [id(3), ann],
      [id(2), operator],
      [id(6), ann],
    ],
  );
  assert.equal(empty.restore[2].createdAt, "2026-11-02T08:00:00.000Z");
  // A design that is not here, or not of the kind the choice is for, is left out.
  assert.deepEqual(empty.leftOut, { "design-missing": 2 });
  assert.equal(empty.actorsReplaced, 1);
  assert.deepEqual(empty.madeCurrent, []);
  assert.deepEqual(empty.keptCurrent, []);

  // A fresh server: only the release's first defaults stand above the backup's choices.
  const fresh = plan({
    current: new Map([
      ["theme", seeded("theme", id(80))],
      ["story-template", seeded("story-template", id(81))],
    ]),
  });
  assert.deepEqual(fresh.madeCurrent, [
    { kind: "theme", documentId: themeB, actorId: operator },
    { kind: "story-template", documentId: written, actorId: ann },
  ]);
  assert.equal(fresh.actorsReplaced, 2);

  // DG-682: a design that comes back outside the Design area brings its choice back, but is not
  // the default, so the release's first default stays.
  const outside = plan(
    {
      current: new Map([["story-template", seeded("story-template", id(81))]]),
    },
    otherFolder,
  );
  assert.ok(outside.restore.some((r) => r.documentId === written));
  assert.deepEqual(outside.madeCurrent, []);
  assert.deepEqual(outside.keptCurrent, []);

  // A default a person chose here after the backup stays current.
  const later = plan({
    current: new Map([["theme", seeded("theme", id(80))]]),
    chosen: new Map([
      ["theme", { id: id(91), createdAt: "2026-12-01T08:00:00.000Z" }],
    ]),
  });
  assert.deepEqual(later.madeCurrent, []);
  assert.deepEqual(later.keptCurrent, ["theme"]);

  // A person's choice older than the backup's: the backup's comes back as the newest row.
  const older = plan({
    current: new Map([
      [
        "theme",
        {
          id: id(92),
          documentId: id(80),
          createdAt: "2026-10-01T08:00:00.000Z",
        },
      ],
    ]),
    chosen: new Map([
      ["theme", { id: id(92), createdAt: "2026-10-01T08:00:00.000Z" }],
    ]),
  });
  assert.deepEqual(older.madeCurrent, []);
  assert.deepEqual(older.keptCurrent, []);

  // A rerun: every choice is here, and the backup's choices are current.
  const again = plan({
    ids: new Set(choices.map((c) => c.id)),
    current: new Map([
      ["theme", { ...seeded("theme", themeB), id: id(93) }],
      ["story-template", { ...seeded("story-template", written), id: id(94) }],
    ]),
    chosen: new Map([
      ["theme", { id: id(93), createdAt: "2026-12-19T08:00:00.000Z" }],
    ]),
  });
  assert.equal(again.alreadyHere, 6);
  assert.deepEqual(again.restore, []);
  assert.deepEqual(again.madeCurrent, []);
  assert.deepEqual(again.keptCurrent, []);
});

test("the report says what became of the design defaults", () => {
  const report = {
    mode: "preview",
    planDigest: sha("plan"),
    manifestHash: sha("manifest"),
    scope: { notRestored: ["grants"] },
    backupEmpty: [],
    backupUnknown: [],
    summary: {},
    items: [],
    designDefaults: {
      restore: 4,
      alreadyHere: 1,
      leftOut: { "design-missing": 2 },
      actorsReplaced: 1,
      madeCurrent: ["theme", "story-template"],
      keptCurrent: ["document-design"],
    },
  };
  assert.match(
    formatRestoreReport(report),
    /Default designs: 4 earlier choices will come back; 1 are here already; 2 name a design that is neither here nor restored; 1 were made by a person this server does not know, so they name you instead; the default theme, story design will be the backup's again; the default document design chosen here later stays\./,
  );
  assert.match(
    formatRestoreReport({
      ...report,
      mode: "apply",
      results: {},
      designDefaults: { failed: true, code: "unavailable" },
    }),
    /Default designs: not restored \(unavailable\); a rerun tries them again\./,
  );
  assert.doesNotMatch(
    formatRestoreReport({ ...report, designDefaults: undefined }),
    /Default designs/,
  );
});

// DG-572 part C6b: the records of the conversion of older charts (DG-557).
test("a version says what the conversion of older charts made it from; an older backup does not say", async () => {
  const history = await readRestoreHistory(
    section([
      record({
        revisions: [
          version(5, DOC, 0),
          version(6, DOC, 1, { converted: { authoredRevisionId: id(5) } }),
          version(7, DOC, 2, { converted: { authoredRevisionId: null } }),
          version(8, DOC, 3, { converted: null }),
        ],
      }),
    ]),
  );
  assert.deepEqual(
    [5, 6, 7, 8].map((n) => history.revisions.get(id(n)).converted),
    [null, { authoredRevisionId: id(5) }, { authoredRevisionId: null }, null],
  );
  for (const converted of [{ authoredRevisionId: "five" }, {}, "yes"])
    await assert.rejects(
      readRestoreHistory(
        section([record({ revisions: [version(6, DOC, 1, { converted })] })]),
      ),
      { code: "backup-manifest-invalid" },
    );
});

const CHART = id(50),
  WRITTEN_IN = id(51);
/** A chart the conversion made from document WRITTEN_IN, restored under its own id. */
const convertedChart = (over = {}) => ({
  documentId: CHART,
  kind: "chart",
  create: true,
  keepsId: true,
  backedHeadRevisionId: id(60),
  writtenHeadRevisionId: id(70),
  keptHead: false,
  versions: [],
  headConversion: { authoredRevisionId: null },
  convertedFrom: {
    documentId: WRITTEN_IN,
    sourceRevisionId: id(61),
    chartRevisionId: id(60),
    blockId: null,
    sourceName: "sales",
    sourceTitle: null,
    sourceHash: sha("chart"),
    occurrence: 0,
    changedFromPublication: false,
    createdAt: at(5),
  },
  ...over,
});
const sourceHere = (documentId, revisionId) =>
  documentId === WRITTEN_IN && revisionId === id(61);

test("a chart that never changed: the version the restore writes counts as the conversion's", () => {
  const planned = planConversions({
    documents: [convertedChart()],
    sourceHere,
  });
  assert.deepEqual(planned.revisions, [
    { revisionId: id(70), documentId: CHART, authoredRevisionId: null },
  ]);
  assert.equal(planned.charts.length, 1);
  assert.equal(planned.charts[0].chartId, CHART);
  assert.equal(planned.charts[0].chartRevisionId, id(70));
  assert.equal(planned.charts[0].sourceRevisionId, id(61));
  assert.equal(planned.charts[0].createdAt, at(5));
  assert.equal(planned.leftOut.size, 0);
});

test("a converted document's versions count as the conversion's only with the version a person saved", () => {
  const document = {
    ...convertedChart(),
    documentId: DOC,
    kind: "doc",
    convertedFrom: null,
    headConversion: { authoredRevisionId: id(5) },
    backedHeadRevisionId: id(6),
    writtenHeadRevisionId: id(6),
    keptHead: true,
    versions: [
      { revisionId: id(4), converted: null },
      { revisionId: id(5), converted: null },
      { revisionId: id(6), converted: { authoredRevisionId: id(5) } },
    ],
  };
  // The newest version is kept as it was: its own record, not the details', names it once.
  assert.deepEqual(
    planConversions({ documents: [document], sourceHere }).revisions,
    [{ revisionId: id(6), documentId: DOC, authoredRevisionId: id(5) }],
  );
  // The restore adds a version on top: it stands for the backed one.
  const added = { ...document, keptHead: false, writtenHeadRevisionId: id(9) };
  added.versions = document.versions.slice(0, 2);
  assert.deepEqual(
    planConversions({ documents: [added], sourceHere }).revisions,
    [{ revisionId: id(9), documentId: DOC, authoredRevisionId: id(5) }],
  );
  // Without the version a person saved, it reads as their edit, and is counted.
  const alone = { ...added, versions: [] };
  const planned = planConversions({ documents: [alone], sourceHere });
  assert.deepEqual(planned.revisions, []);
  assert.deepEqual([...planned.leftOut], [[DOC, 1]]);
});

test("a chart record needs its first version and the version it was written in", () => {
  // Changed since: its first version came back in the history.
  const changed = convertedChart({
    headConversion: null,
    versions: [{ revisionId: id(60), converted: { authoredRevisionId: null } }],
    backedHeadRevisionId: id(62),
  });
  const planned = planConversions({ documents: [changed], sourceHere });
  assert.deepEqual(
    planned.revisions.map((r) => r.revisionId),
    [id(60)],
  );
  assert.equal(planned.charts[0].chartRevisionId, id(60));
  // Changed since, but its first version did not come back.
  const lost = convertedChart({
    headConversion: null,
    backedHeadRevisionId: id(62),
  });
  assert.deepEqual(
    [...planConversions({ documents: [lost], sourceHere }).leftOut],
    [[CHART, 1]],
  );
  // The version it was written in is not on this server.
  const nowhere = planConversions({
    documents: [convertedChart()],
    sourceHere: () => false,
  });
  assert.equal(nowhere.revisions.length, 1);
  assert.equal(nowhere.charts.length, 0);
  assert.deepEqual([...nowhere.leftOut], [[CHART, 1]]);
});

test("a live document keeps its records; one under a new id starts without them", () => {
  const appended = planConversions({
    documents: [convertedChart({ create: false, keepsId: false })],
    sourceHere,
  });
  assert.deepEqual(appended, {
    revisions: [],
    charts: [],
    leftOut: new Map(),
  });
  const renamed = planConversions({
    documents: [convertedChart({ keepsId: false })],
    sourceHere,
  });
  assert.deepEqual(renamed.revisions, []);
  assert.deepEqual(renamed.charts, []);
  assert.deepEqual([...renamed.leftOut], [[CHART, 2]]);
  // An older backup records none: nothing to write, nothing left out.
  const older = planConversions({
    documents: [convertedChart({ headConversion: null, convertedFrom: null })],
    sourceHere,
  });
  assert.deepEqual(older, { revisions: [], charts: [], leftOut: new Map() });
});

test("the report counts the chart conversion records left out", () => {
  const report = {
    mode: "apply",
    planDigest: sha("plan"),
    manifestHash: sha("manifest"),
    scope: { notRestored: [] },
    backupEmpty: [],
    backupUnknown: [],
    summary: { created: 1 },
    items: [
      {
        path: "team/Sales.yaml",
        sourceDocumentId: CHART,
        action: "create",
        result: "created",
        title: "Sales",
        conversionsLeftOut: 2,
      },
    ],
  };
  assert.match(
    formatRestoreReport(report),
    /Sales.*2 chart conversion records left out/,
  );
  delete report.items[0].conversionsLeftOut;
  assert.doesNotMatch(formatRestoreReport(report), /conversion/);
});
