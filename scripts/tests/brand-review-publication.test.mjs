/**
 * DG-610: the Public brand check of the publications that follow no submission's check
 * (docs/managed-platform-contract.md, "Brand mode and Public"): a save in Public published at
 * once, the one-time Public catch-up, a Personal part copied or updated along, a server
 * publication, a proposal's approval. Real services over a transaction double
 * (brand-public-fixtures.mjs) whose rows are the policy facts themselves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { proposalAdapter } from "../../server/managed/routes/proposals.mjs";
import {
  approvalError,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";
import {
  requireBrandLine,
  requireColoursGone,
} from "../../server/managed/brand-mode.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { PLAIN_DOCUMENT_DESIGN } from "../../src/themes/corporate/document-designs.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  TENANT,
  Unfaked,
  answers,
  brandWorld,
  bytes,
  designReads,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";

const PUBLIC = idOf("public-team"),
  PERSONAL = idOf("alice-projects"),
  TEAM_LOOK = randomUUID();
const ON = "---\ntitle: A\n---\n# A\n",
  OFF = "---\ntitle: A\nbrand: off\n---\n# A\n",
  OFF_COLOURED = "brand: off\nnodes:\n  - id: a\n    fill: '#ff0000'\n";
// A document's own colours do not count; a diagram's fills and a story's body do.
const kindOf = (text) =>
  /^nodes:/m.test(text) ? "diagram" : /style="/.test(text) ? "story" : "doc";
const PROFILE = {
  content: { version: 1, readVersions: ["1"] },
  catalog: {
    version: 1,
    adapterVersion: "atlas-catalog-v1",
    iconIndexHash: `sha256:${"a".repeat(64)}`,
    iconNames: ["aws/example"],
  },
};
const state = () => ({
  now: NOW,
  readBudget: { ...FACTS_READ_BUDGET, metadataBytes: "16000000" },
});

/** The official designs of a world: the design documents of its facts, `defaults` as chosen. */
const officialRecords = (facts, { defaults = {} }) => ({
  packageProposal: async () => null,
  packagePublications: async () => [],
  packageMemberships: async () =>
    new Map(
      Object.values(facts().documents)
        .filter((d) => d.packageId)
        .map((d) => [d.id, { packageDocumentId: d.packageId, kind: d.kind }]),
    ),
  designPublications: async () =>
    Object.values(facts().documents)
      .filter((d) => d.kind === "document-design")
      .map((d) => ({
        publicationId: d.publicationId,
        number: 1,
        documentId: d.id,
        kind: d.kind,
        revisionId: d.headRevisionId,
        createdAt: new Date(NOW).toISOString(),
        current: true,
      })),
  revisionTexts: async (ids) =>
    new Map(ids.map((id) => [id, facts().revisions[id].yaml])),
  approvedRecords: async () => new Map(),
  defaults: async () => ({
    theme: null,
    "story-template": null,
    "document-design": defaults.document?.id ?? null,
  }),
});

/**
 * A world whose documents, revisions, publications and proposals are rows of the facts.
 * `add(facts, row)` fills it; a proposal inserted by the services joins the facts too.
 */
function rowsWorld(fill, options = {}) {
  let facts;
  const getter = (name) => async (id) => facts[name][id] ?? null;
  const w = brandWorld({
    ...options,
    edit(f) {
      facts = f;
      const like = {
        document: Object.values(f.documents)[0],
        revision: f.revisions[idOf("k1")],
      };
      fill({
        facts: f,
        /** A Markdown document with one revision `text`, by its owner. */
        document({ ownerId, folderId, text, uses = [], ...rest }) {
          const id = randomUUID(),
            revisionId = randomUUID();
          f.documents[id] = {
            ...like.document,
            id,
            kind: kindOf(text),
            title: "A",
            ownerId,
            authorId: ownerId,
            folderId,
            headRevisionId: revisionId,
            publicationId: null,
            publishedAs: null,
            parentDocumentId: null,
            lineage: null,
            catalogSource: null,
            version: "1",
            ...rest,
          };
          f.revisions[revisionId] = {
            ...like.revision,
            id: revisionId,
            documentId: id,
            actorId: ownerId,
            reviewTargetId: id,
            reviewBasePublicationId: null,
            yaml: text,
            sourceBytes: bytes(text),
            diagnostics: [],
            manifest: { version: 1 },
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
            dependencies: uses.map((d) => ({
              documentId: d.id,
              revisionId: d.headRevisionId,
              reference: `ws/${d.id}`,
              kind: "doc",
              hashMeaning: "yaml-bytes",
              contentHash: f.revisions[d.headRevisionId].contentHash,
              authority: { type: "direct" },
            })),
          };
          return f.documents[id];
        },
        proposal(row) {
          const id = randomUUID();
          f.proposals[id] = {
            id,
            tenantId: TENANT,
            targetDocumentId: null,
            targetFolderId: null,
            status: "submitted",
            expectedPublicationId: null,
            createdDocumentId: null,
            createdRevisionId: null,
            version: "1",
            displayMetadata: { status: "recorded", title: "A" },
            ...row,
          };
          return f.proposals[id];
        },
      });
    },
    members: {
      documents: {
        get: getter("documents"),
        ownedChartIds: async () => [],
        ownedTables: async () => [],
        append: async ({ documentId, revision }) => {
          const d = facts.documents[documentId],
            id = randomUUID();
          facts.revisions[id] = {
            ...facts.revisions[d.headRevisionId],
            ...revision,
            id,
            manifest: { version: 1 },
            yaml: Buffer.from(revision.sourceBytes).toString("utf8"),
          };
          d.headRevisionId = id;
          return { ...d };
        },
        ...(options.created
          ? {
              createWithRevision: async (row) => {
                options.created(row);
                throw new Unfaked("documents.createWithRevision");
              },
            }
          : {}),
        unpublishedPublic: async () => options.pending?.(facts) ?? [],
      },
      revisions: { get: getter("revisions") },
      overrideBases: { list: async () => [] },
      tags: { copyDocumentTags: async () => {} },
      publications: { get: getter("publications") },
      folderPublications: {
        area: async (id) => ({
          personalOwnerId: id === PERSONAL ? "alice" : null,
        }),
        copiesOf: async () => [],
        revisionProposed: async () => false,
        // No document here has a table of its own.
        holdingTables: async () => new Set(),
      },
      proposals: {
        insert: async (row) => {
          options.inserted?.(row);
          const id = randomUUID();
          facts.proposals[id] = {
            targetDocumentId: null,
            targetFolderId: null,
            createdDocumentId: null,
            createdRevisionId: null,
            displayMetadata: { status: "recorded", title: row.submittedTitle },
            ...row,
            id,
            status: "submitted",
            version: "1",
          };
          return facts.proposals[id];
        },
        lastReceived: async () => randomUUID(),
      },
      designRecords: officialRecords(() => facts, options),
      ...options.members,
    },
  });
  return { ...w, review: createReviewServices(w.config) };
}
const refusalOf = (documentId, over = {}) => ({
  documentId,
  designSystem: null,
  setting: "offBrandPublic",
  // Only an asset with a Public copy of its own, and an official default to draw it with.
  redraw: false,
  colourValues: [],
  ...over,
});
function assertRefused(w, error, expected) {
  assert.ok(
    error instanceof StoreError,
    `${error?.stack ?? String(error)}\n${w.calls.join(", ")}`,
  );
  assert.equal(error.code, "invalid-input", error.stack);
  assert.equal(error.rule, "off-brand-public");
  assert.deepEqual(error.brandRefusal, expected);
  // Nothing is decided, created or published.
  for (const write of [
    "publications.nextNumber",
    "proposals.decide",
    "publications.insert",
    "documents.createWithRevision",
  ])
    assert.ok(!w.calls.includes(write), w.calls.join(", "));
}
/** The run got past the check to the write `write`. */
function assertWent(w, error, write) {
  assert.equal(error?.brandRefusal, undefined, error?.stack);
  assert.ok(w.calls.includes(write), `${error?.stack}\n${w.calls.join(", ")}`);
}

function headWorld(text, options) {
  let head;
  const w = rowsWorld(({ document }) => {
    head = document({ ownerId: "dana", folderId: PUBLIC, text });
  }, options);
  return {
    ...w,
    head,
    publish: () =>
      w.review.publishPublicHead({
        actor: w.actor,
        documentId: head.id,
        requestId: randomUUID(),
      }),
  };
}

test("a save in Public published at once: an off-brand head is refused and stays a draft", async () => {
  const w = headWorld(OFF_COLOURED);
  const { error } = await outcome(w.publish);
  assertRefused(
    w,
    error,
    refusalOf(w.head.id, { redraw: false, colourValues: ["#ff0000"] }),
  );
});

test("a save in Public published at once: an on-brand head, or the setting on, is published as before", async () => {
  for (const [text, settings] of [
    [ON, {}],
    [OFF, { offBrandPublic: true }],
  ]) {
    const w = headWorld(text, { settings });
    const { error } = await outcome(w.publish);
    assertWent(w, error, "publications.nextNumber");
  }
});

test("a save in Public published at once: a head that names a design of a folder's system is refused unless the setting allows it", async () => {
  const team = { [TEAM_LOOK]: { folderId: idOf("team"), title: "Team look" } },
    designs = [
      { kind: "document-design", name: "teamlook", packageId: TEAM_LOOK },
    ],
    text = "---\ntitle: A\ndesign: teamlook\n---\n# A\n",
    world = (settings) =>
      headWorld(text, {
        settings,
        packages: team,
        members: {
          designRecords: {
            packageProposal: async () => null,
            ...designReads(designs),
          },
        },
      });
  const w = world({}),
    { error } = await outcome(w.publish);
  assert.equal(error?.rule, "folder-design-system-public", error?.stack);
  assert.deepEqual(
    error.brandRefusal,
    refusalOf(w.head.id, { setting: "folderSystemsPublic" }),
  );
  assert.ok(!w.calls.includes("publications.nextNumber"));
  const allowed = world({ folderSystemsPublic: true });
  assertWent(
    allowed,
    (await outcome(allowed.publish)).error,
    "publications.nextNumber",
  );
});

test("a person who may not publish there is told so, never the brand rule", async () => {
  const w = headWorld(OFF, { who: "bob" });
  const { error } = await outcome(w.publish);
  assert.ok(error instanceof StoreError, error?.stack);
  assert.equal(error.brandRefusal, undefined);
  assert.notEqual(error.code, "invalid-input");
  // A defect is a StoreError too, once it has passed the store.
  assert.notEqual(error.code, "store-unavailable", error.cause?.stack);
});

test("the Public catch-up leaves an off-brand head a draft, with its refusal", async () => {
  let head;
  const w = rowsWorld(
    ({ document }) => {
      head = document({ ownerId: idOf("erin"), folderId: PUBLIC, text: OFF });
    },
    {
      who: idOf("erin"),
      pending: () => [{ id: head.id, uses: [] }],
      members: {
        subjects: {
          get: async (id) => ({
            id,
            tenantId: TENANT,
            objectId: idOf("entra-erin"),
            atlasAdministrator: true,
          }),
        },
      },
    },
  );
  // Evidence that outlasts the run, as the policy facts hold it too.
  const evidence = { expiresAt: NOW + 1e9, writableUntil: NOW + 1e9 };
  Object.assign(w.facts.subjects[w.actor.id], evidence);
  const tried = [];
  const done = await w.review.publishUnpublishedPublic({
    tried: (report) => tried.push(report.error),
    actor: { ...w.actor, ...evidence },
    requestId: randomUUID(),
  });
  assert.equal(done.skipped, null);
  assert.equal(done.published, 0);
  assert.equal(done.stuck.length, 1, tried[0]?.stack);
  assertRefused(w, done.stuck[0].error, refusalOf(head.id));
});

/**
 * A table in Public whose parent, a `kind` that is published, is `text`. `save` asks what a save of
 * the table asks inside its own transaction.
 */
function savedTableWorld(kind, text) {
  let table;
  const refusals = [];
  const w = rowsWorld(
    ({ facts, document }) => {
      const parent = document({
        ownerId: "dana",
        folderId: PUBLIC,
        text,
        kind,
        publicationId: randomUUID(),
      });
      facts.publications[parent.publicationId] = {
        id: parent.publicationId,
        documentId: parent.id,
        revisionId: parent.headRevisionId,
      };
      table = document({
        ownerId: "dana",
        folderId: PUBLIC,
        text: "table: 1\n",
        kind: "table",
        parentDocumentId: parent.id,
      });
    },
    { members: { attempt: (run) => run(), afterCommit: () => {} } },
  );
  return {
    ...w,
    refusals,
    save: () =>
      w.review.publishSavedOwned(w.tx, {
        actor: w.actor,
        documentId: table.id,
        requestId: randomUUID(),
        refused: (error) => refusals.push(error),
      }),
  };
}

test("DG-593: a saved table of a chart publishes nothing, before any lock; one of a document goes on", async () => {
  const chart = savedTableWorld("chart", CHART_STARTERS["chart-only"]);
  assert.deepEqual(await outcome(chart.save), { value: null });
  assert.deepEqual(chart.refusals, []);
  // Nothing but the two documents was asked for: no lock, no policy, no write.
  assert.deepEqual(
    chart.calls.filter((call) => call !== "documents.get"),
    [],
  );

  // The same world around a document: its table is locked and on its way to Public.
  const doc = savedTableWorld("doc", ON);
  await outcome(doc.save);
  assert.ok(doc.calls.includes("documents.lockIds"), doc.calls.join(", "));
  assert.ok(doc.calls.includes("proposals.insert"), doc.calls.join(", "));
});

/** Alice's Personal document, using her Personal part `text`, proposed into a Public folder. */
function alongWorld(text, { who = "dana", settings } = {}) {
  let part, whole, proposal;
  const w = rowsWorld(
    ({ document, proposal: propose }) => {
      part = document({ ownerId: "alice", folderId: PERSONAL, text });
      whole = document({
        ownerId: "alice",
        folderId: PERSONAL,
        text: `${ON}\n[Part](ws/${part.id})\n`,
        uses: [part],
      });
      proposal = propose({
        targetFolderId: PUBLIC,
        submittedDocumentId: whole.id,
        submittedRevisionId: whole.headRevisionId,
        authorId: "alice",
      });
    },
    { who, settings },
  );
  return {
    ...w,
    part,
    whole,
    approve: () =>
      w.review.approve({
        actor: w.actor,
        proposalId: proposal.id,
        input: {
          submittedRevisionId: whole.headRevisionId,
          expectedPublicationId: null,
          comment: "",
        },
        ifMatch: aggregateEtag({
          tenantId: TENANT,
          kind: "proposal",
          id: proposal.id,
          version: "1",
        }),
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      }),
  };
}

test("a Personal part copied along is refused; the approver is told of the document they approve, not of the part", async () => {
  const w = alongWorld(OFF_COLOURED);
  const { error } = await outcome(w.approve);
  assertRefused(w, error, refusalOf(w.whole.id, { redraw: false }));
  assert.ok(!JSON.stringify(error.brandRefusal).includes(w.part.id));
});

test("an on-brand Personal part is copied along as before", async () => {
  const w = alongWorld(ON);
  const { error } = await outcome(w.approve);
  assertWent(w, error, "documents.createWithRevision");
});

/** Alice's Personal document, published earlier as a Public document, with a newer head. */
function updatedWorld(text, who) {
  let original, copy;
  const w = rowsWorld(
    ({ facts, document, proposal }) => {
      copy = document({ ownerId: "alice", folderId: PUBLIC, text: ON });
      const publicationId = randomUUID();
      copy.publicationId = publicationId;
      const approved = proposal({
        targetDocumentId: copy.id,
        submittedDocumentId: copy.id,
        submittedRevisionId: copy.headRevisionId,
        authorId: "alice",
        status: "approved",
      });
      facts.publications[publicationId] = {
        ...Object.values(facts.publications)[0],
        id: publicationId,
        proposalId: approved.id,
        documentId: copy.id,
        revisionDocumentId: copy.id,
        revisionId: copy.headRevisionId,
        authorId: "alice",
      };
      original = document({
        ownerId: "alice",
        folderId: PERSONAL,
        text,
        publishedAs: copy.id,
      });
      copy.kind = original.kind;
      Object.assign(facts.revisions[original.headRevisionId], {
        reviewTargetId: copy.id,
        reviewBasePublicationId: publicationId,
      });
    },
    { who },
  );
  return {
    ...w,
    copy,
    original,
    twin: () =>
      w.review.twinPublication(w.tx, w.actor, state(), {
        documentId: original.id,
        authorId: "alice",
        requestId: randomUUID(),
        changes: { catalog: false },
        profile: PROFILE,
      }),
  };
}

test("a Personal part updated along into its Public document is refused, named as that document", async () => {
  // Its author learns what the text holds; another approver does not.
  for (const [who, over] of [
    ["alice", { redraw: false, colourValues: ["#ff0000"] }],
    ["dana", { redraw: false }],
  ]) {
    const w = updatedWorld(OFF_COLOURED, who);
    const { error } = await outcome(w.twin);
    assertRefused(w, error, refusalOf(w.copy.id, over));
    assert.ok(!JSON.stringify(error.brandRefusal).includes(w.original.id));
  }
});

/** Alice's own Personal document `text`, proposed into a Public folder Dana manages. */
function proposedWorld(text) {
  let whole, proposal;
  const w = rowsWorld(
    ({ document, proposal: propose }) => {
      whole = document({ ownerId: "alice", folderId: PERSONAL, text });
      proposal = propose({
        targetFolderId: PUBLIC,
        submittedDocumentId: whole.id,
        submittedRevisionId: whole.headRevisionId,
        authorId: "alice",
      });
    },
    { who: "dana" },
  );
  return {
    ...w,
    whole,
    proposal,
    input: {
      submittedRevisionId: whole.headRevisionId,
      expectedPublicationId: null,
      comment: "",
    },
    ifMatch: aggregateEtag({
      tenantId: TENANT,
      kind: "proposal",
      id: proposal.id,
      version: "1",
    }),
  };
}

/** The production server (its dispatch, mounted routes and error answers) over `w`'s services. */
async function served(t, w) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-brand-refusal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const unused = async () => assert.fail("not read by an approval");
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      identity: {
        origin: "https://atlas.example.test",
        authenticateUnsafe(input) {
          return unsafeThenAuthenticate(this, input);
        },
        assertUnsafe: async () => true,
        authenticate: async () => w.actor,
      },
      proposals: proposalAdapter({
        reviewServices: w.review,
        readServices: Object.fromEntries(
          [
            "review",
            "publication",
            "publishedDocument",
            "publicationSnapshot",
            "scan",
            "search",
          ].map((name) => [name, unused]),
        ),
        pagination: { begin: unused, page: unused },
        tenantId: TENANT,
      }),
    },
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return `http://127.0.0.1:${server.address().port}`;
}

test("over HTTP and over MCP the refusal carries its five fields", async (t) => {
  const w = proposedWorld(
    '---\ntitle: A\nbrand: off\n---\n<b style="color: #FF0000; background: tomato">A</b>\n',
  );
  const expected = refusalOf(w.whole.id, {
    redraw: false,
    colourValues: ["#FF0000", "tomato"],
  });
  const origin = await served(t, w);
  const response = await fetch(
    `${origin}/api/v1/proposals/${w.proposal.id}/approve`,
    {
      method: "POST",
      headers: {
        Cookie: `__Host-atlas_session=${"S".repeat(43)}`,
        Origin: "https://atlas.example.test",
        "X-CSRF-Token": "C".repeat(43),
        "Content-Type": "application/json",
        "If-Match": w.ifMatch,
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify(w.input),
    },
  );
  const http = await response.json();
  assert.equal(response.status, 400, JSON.stringify(http));
  assert.equal(http.code, "invalid-request");
  assert.equal(http.rule, "off-brand-public");
  assert.deepEqual(http.brandRefusal, expected);

  // The same refusal as a tool's catch hands it on.
  const { error } = await outcome(() =>
    w.review.approve({
      actor: w.actor,
      proposalId: w.proposal.id,
      input: w.input,
      ifMatch: w.ifMatch,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    }),
  );
  assertRefused(w, error, expected);
  const tool = toolError(error, {
    mapError: approvalError,
    requestId: "r-1",
  });
  const mcp = JSON.parse(tool.content[0].text);
  assert.equal(tool.isError, true);
  assert.equal(mcp.code, "invalid-request");
  assert.equal(mcp.rule, "off-brand-public");
  assert.deepEqual(mcp.brandRefusal, expected);
});

/** The document design `name`, published in Public (or in `folderId`). */
function publishedDesign({ facts, document, proposal }, name, over = {}) {
  const d = document({
    ownerId: "alice",
    folderId: PUBLIC,
    kind: "document-design",
    text: JSON.stringify({ ...PLAIN_DOCUMENT_DESIGN, design: name }),
    ...over,
  });
  return publishHead({ facts, proposal }, d);
}
/** Publishes the head of `d`, on top of its current publication. */
function publishHead({ facts, proposal }, d) {
  const expectedPublicationId = d.publicationId;
  facts.revisions[d.headRevisionId].reviewBasePublicationId =
    expectedPublicationId;
  d.publicationId = randomUUID();
  const approved = proposal({
    targetDocumentId: d.id,
    submittedDocumentId: d.id,
    submittedRevisionId: d.headRevisionId,
    authorId: d.ownerId,
    expectedPublicationId,
    status: "approved",
  });
  facts.publications[d.publicationId] = {
    ...Object.values(facts.publications)[0],
    id: d.publicationId,
    proposalId: approved.id,
    documentId: d.id,
    revisionDocumentId: d.id,
    revisionId: d.headRevisionId,
    authorId: d.ownerId,
  };
  return d;
}

/**
 * Alice's Personal document `text` and the official default `plain`; `who` acts. With
 * `redrawDesign` it is proposed into a Public folder already. `created` is what an approval
 * creates in Public, `inserted` the proposals a submission stores.
 */
function redrawWorld(
  text,
  {
    who = "alice",
    redrawDesign,
    design,
    settings,
    official = "plain",
    kind = kindOf(text),
    members,
    proposed = {},
    teamDesign = false,
  } = {},
) {
  let whole, proposal;
  const created = [],
    inserted = [],
    defaults = {};
  const w = rowsWorld(
    (rows) => {
      if (official !== null)
        defaults.document = publishedDesign(rows, official, design);
      if (teamDesign)
        publishedDesign(rows, "teamlook", {
          folderId: idOf("team"),
          packageId: TEAM_LOOK,
        });
      whole = rows.document({
        ownerId: "alice",
        folderId: PERSONAL,
        kind,
        text,
      });
      if (redrawDesign !== undefined)
        proposal = rows.proposal({
          targetFolderId: PUBLIC,
          submittedDocumentId: whole.id,
          submittedRevisionId: whole.headRevisionId,
          authorId: "alice",
          ...(redrawDesign === null ? {} : { redrawDesign }),
          ...proposed,
        });
    },
    {
      who,
      settings,
      packages: {
        [TEAM_LOOK]: { folderId: idOf("team"), title: "Team look" },
      },
      defaults,
      created: (row) => created.push(row),
      inserted: (row) => inserted.push(row),
      members,
    },
  );
  return {
    ...w,
    whole,
    proposal,
    defaults,
    created,
    inserted,
    submit: (redraw, over = {}) =>
      outcome(() =>
        w.review.submit({
          actor: w.actor,
          requestId: randomUUID(),
          input: {
            targetFolderId: PUBLIC,
            submittedDocumentId: whole.id,
            submittedRevisionId: whole.headRevisionId,
            expectedPublicationId: null,
            summary: "",
            ...(redraw === undefined ? {} : { redraw }),
          },
          ...over,
        }),
      ),
    approve: (publishedTextDigest) =>
      outcome(() =>
        w.review.approve({
          actor: w.actor,
          proposalId: proposal.id,
          input: {
            submittedRevisionId: whole.headRevisionId,
            expectedPublicationId: null,
            comment: "",
            ...(publishedTextDigest === undefined
              ? {}
              : { publishedTextDigest }),
          },
          ifMatch: aggregateEtag({
            tenantId: TENANT,
            kind: "proposal",
            id: proposal.id,
            version: "1",
          }),
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
      ),
    merge: () =>
      outcome(() =>
        w.review.mergePreview({ actor: w.actor, proposalId: proposal.id }),
      ),
  };
}
const OFF_DOC = "---\ntitle: A\nbrand: off # for now\n---\n# A\n\nSome text.\n",
  REDRAWN_DOC =
    "---\ntitle: A\ndesign: plain\n# for now\n---\n# A\n\nSome text.\n";
/** SHA-256 of `text`, as the contract defines ProposalMerge.publishedTextDigest. */
const digestOf = (text) =>
  createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
/** Every stored revision as text, its bytes too. */
const storedRevisions = (facts) => JSON.stringify(facts.revisions);
/** `text` without the heading ids a publication gives its Markdown. */
const withoutHeadingIds = (text) => text.replace(/ \{#s-[a-z0-9]{3,8}\}/g, "");

test("a refused submission says whether the Public copy can be redrawn", async () => {
  const offered = redrawWorld(OFF_DOC),
    refused = await offered.submit();
  assertRefused(
    offered,
    refused.error,
    refusalOf(offered.whole.id, { redraw: true }),
  );
  assert.equal(offered.inserted.length, 0);
  // No default, a default Alice may not read, a front matter that cannot be changed in place.
  for (const w of [
    redrawWorld(OFF_DOC, { official: null }),
    redrawWorld(OFF_DOC, {
      design: { ownerId: "dana", folderId: idOf("restricted") },
    }),
    redrawWorld('---\n"br\\x61nd": off\n---\n# A\n'),
  ]) {
    const { error } = await w.submit();
    assertRefused(w, error, refusalOf(w.whole.id));
    // Asked for all the same, it is the same refusal and nothing is stored.
    const asked = await w.submit(true);
    assertRefused(w, asked.error, refusalOf(w.whole.id));
    assert.equal(w.inserted.length, 0);
  }
});

test("a submission that asks for the redraw stores the official design, and only then", async () => {
  const w = redrawWorld(OFF_DOC),
    before = storedRevisions(w.facts);
  const { error } = await w.submit(true);
  assert.equal(error?.brandRefusal, undefined, error?.stack);
  assert.equal(w.inserted.length, 1, error?.stack);
  assert.equal(w.inserted[0].redrawDesign, "plain");
  // What is proposed is the author's own revision, as it was.
  assert.equal(w.inserted[0].submittedRevisionId, w.whole.headRevisionId);
  assert.equal(storedRevisions(w.facts), before);

  const no = await redrawWorld(OFF_DOC).submit(false);
  assert.equal(no.error.rule, "off-brand-public");
  // What the settings let through is proposed as it is.
  for (const [text, settings] of [
    [ON, {}],
    [OFF_DOC, { offBrandPublic: true }],
  ]) {
    const plain = redrawWorld(text, { settings });
    const { error } = await plain.submit(true);
    assert.equal(plain.inserted.length, 1, error?.stack);
    assert.ok(!Object.hasOwn(plain.inserted[0], "redrawDesign"));
  }
});

test("colour values refuse the redraw although it was asked for", async () => {
  const w = redrawWorld(OFF_COLOURED),
    { error } = await w.submit(true);
  assertRefused(w, error, refusalOf(w.whole.id, { colourValues: ["#ff0000"] }));
});

test("the approval publishes the redrawn text; the author's version stays", async () => {
  const w = redrawWorld(OFF_DOC, { who: "dana", redrawDesign: "plain" }),
    before = storedRevisions(w.facts),
    shown = (await w.merge()).value.value.publishedTextDigest;
  assert.equal(shown, digestOf(REDRAWN_DOC));
  const { error } = await w.approve(shown);
  assert.equal(error?.brandRefusal, undefined, error?.stack);
  assert.equal(w.created.length, 1, `${error?.stack}\n${w.calls.join(", ")}`);
  assert.equal(
    withoutHeadingIds(
      Buffer.from(w.created[0].revision.sourceBytes).toString("utf8"),
    ),
    REDRAWN_DOC,
  );
  assert.equal(storedRevisions(w.facts), before);
  // The same proposal without the redraw is refused, and says that there could be one.
  const without = redrawWorld(OFF_DOC, { who: "dana", redrawDesign: null }),
    refused = await without.approve();
  assertRefused(
    without,
    refused.error,
    refusalOf(without.whole.id, { redraw: true }),
  );
});

test("a text that names a folder system's design is refused at the submission and at the approval, and its redraw is published in the official design", async () => {
  const text =
      "---\ntitle: A\ndesign: teamlook\ndesign-version: 1.0.0\npackage-version: 1.0.0\n---\n# A\n\nSome text.\n",
    options = { teamDesign: true },
    expected = (w) =>
      refusalOf(w.whole.id, { setting: "folderSystemsPublic", redraw: true });
  const w = redrawWorld(text, options),
    refused = await w.submit();
  assert.equal(
    refused.error?.rule,
    "folder-design-system-public",
    refused.error?.stack,
  );
  assert.deepEqual(refused.error.brandRefusal, expected(w));
  assert.equal(w.inserted.length, 0);
  await w.submit(true);
  assert.equal(w.inserted[0]?.redrawDesign, "plain");
  // Allowed when it was proposed, switched off since.
  const late = redrawWorld(text, {
      ...options,
      who: "dana",
      redrawDesign: null,
    }),
    { error } = await late.approve();
  assert.equal(error?.rule, "folder-design-system-public", error?.stack);
  assert.deepEqual(error.brandRefusal, expected(late));
  assert.equal(late.created.length, 0);
  const redrawn = redrawWorld(text, {
      ...options,
      who: "dana",
      redrawDesign: "plain",
    }),
    shown = (await redrawn.merge()).value.value.publishedTextDigest,
    published = await redrawn.approve(shown);
  assert.equal(
    redrawn.created.length,
    1,
    `${published.error?.stack}\n${redrawn.calls.join(", ")}`,
  );
  assert.equal(
    withoutHeadingIds(
      Buffer.from(redrawn.created[0].revision.sourceBytes).toString("utf8"),
    ),
    "---\ntitle: A\ndesign: plain\n---\n# A\n\nSome text.\n",
  );
});

test("a redraw the approver cannot be given is a conflict that writes nothing", async () => {
  for (const [name, options] of [
    ["another default", { official: "whitepaper" }],
    ["no default", { official: null }],
    [
      "one the approver may not read",
      { design: { folderId: PERSONAL, visibility: "private" } },
    ],
  ]) {
    const w = redrawWorld(OFF_DOC, {
      who: "dana",
      redrawDesign: "plain",
      ...options,
    });
    // The digest is the right one, so that only the redraw itself can be the refusal.
    const { error } = await w.approve(digestOf(REDRAWN_DOC));
    assert.ok(error instanceof StoreError, `${name}: ${error?.stack}`);
    assert.equal(error.code, "conflict", `${name}: ${error.stack}`);
    assert.equal(w.created.length, 0, name);
    assert.ok(!w.calls.includes("proposals.decide"), name);
    const { value, error: preview } = await w.merge();
    assert.equal(preview, undefined, `${name}: ${preview?.stack}`);
    assert.deepEqual(
      value.value.redraw,
      {
        design: "plain",
        status: "unavailable",
        yaml: null,
        exactYamlDiff: null,
      },
      name,
    );
    assert.equal(value.value.publishedTextDigest, null, name);
  }
});

test("the approver reads what the approval publishes, and how it differs", async () => {
  const w = redrawWorld(OFF_DOC, { who: "dana", redrawDesign: "plain" }),
    { value, error } = await w.merge();
  assert.equal(error, undefined, error?.stack);
  const { redraw } = value.value;
  assert.equal(redraw.design, "plain");
  assert.equal(redraw.status, "ready");
  assert.equal(redraw.yaml, REDRAWN_DOC);
  assert.match(redraw.exactYamlDiff, /^-brand: off # for now$/m);
  assert.match(redraw.exactYamlDiff, /^\+design: plain$/m);
  // A proposal that asked for none names none.
  const plain = await redrawWorld(OFF_DOC, {
    who: "dana",
    redrawDesign: null,
  }).merge();
  assert.ok(!Object.hasOwn(plain.value.value, "redraw"));
  assert.equal(plain.value.value.publishedTextDigest, null);
});

test("a document proposed onto itself is never redrawn", async () => {
  // Published at once: the document that is refused is the one that would be redrawn.
  const defaults = {};
  let head;
  const w = rowsWorld(
    (rows) => {
      defaults.document = publishedDesign(rows, "plain");
      head = rows.document({
        ownerId: "dana",
        folderId: PUBLIC,
        text: OFF_DOC,
      });
    },
    { defaults },
  );
  const { error } = await outcome(() =>
    w.review.publishPublicHead({
      actor: w.actor,
      documentId: head.id,
      requestId: randomUUID(),
    }),
  );
  assertRefused(w, error, refusalOf(head.id));
});

/** `error` is the approval's `conflict`, and `w` wrote nothing. */
function assertConflict(w, error, name) {
  assert.ok(error instanceof StoreError, `${name}: ${error?.stack}`);
  assert.equal(error.code, "conflict", `${name}: ${error.stack}`);
  for (const write of [
    "proposals.decide",
    "proposals.insert",
    "publications.nextNumber",
    "documents.createWithRevision",
    "documents.append",
  ])
    assert.ok(!w.calls.includes(write), `${name}: ${w.calls.join(", ")}`);
}

test("a redraw is approved only with the digest of the redrawn text", async () => {
  for (const [name, sent] of [
    ["none", undefined],
    ["another text", digestOf("another")],
    ["the submitted text", digestOf(OFF_DOC)],
  ]) {
    const w = redrawWorld(OFF_DOC, { who: "dana", redrawDesign: "plain" });
    const { error } = await w.approve(sent);
    assertConflict(w, error, name);
    assert.equal(w.created.length, 0, name);
  }
});

test("without a redraw the digest is optional, and compared with the submitted text when sent", async () => {
  for (const sent of [undefined, digestOf(ON)]) {
    const w = redrawWorld(ON, { who: "dana", redrawDesign: null });
    const { error } = await w.approve(sent);
    assertWent(w, error, "documents.createWithRevision");
  }
  const w = redrawWorld(ON, { who: "dana", redrawDesign: null });
  const { error } = await w.approve(digestOf(OFF));
  assertConflict(w, error, "another text");
});

test("a kind whose text is never answered a digest refuses one, a package included", async () => {
  const text = "title: A\n",
    lockedPackage = {
      designRecords: {
        packageProposal: async () => true,
        lockPackages: async () => {},
        proposalMembers: async () => [],
      },
    };
  for (const [kind, over] of [
    ["table", {}],
    ["whiteboard", {}],
    ["document-design", {}],
    [
      "design-package",
      {
        members: lockedPackage,
        proposed: { targetFolderId: idOf("team"), memberFolderIds: [] },
      },
    ],
  ]) {
    const world = () =>
      redrawWorld(text, { who: "dana", redrawDesign: null, kind, ...over });
    const w = world(),
      { error } = await w.approve(digestOf(text));
    assertConflict(w, error, kind);
    // Without one the approval is not a conflict: it goes on to what it asks of this kind.
    const without = await world().approve();
    assert.ok(without.error, `${kind}: the double publishes nothing`);
    for (const code of ["conflict", "not-found", "forbidden"])
      assert.notEqual(without.error.code, code, `${kind}: without`);
  }
});

const DOC = (head, three) =>
  `---\ntitle: A\n${head}---\n# A\n\nOne.\n\nTwo.\n\nThree${three}.\n`;
/**
 * Alice's suggestion `text` for the Public document that was `base` then and has been
 * published again since (`publish`). `saved` is each merged text an approval came to save: the
 * content services' prepared save is a double, which stops the run there.
 */
function staleWorld(text, { redrawDesign, base = DOC("", "") } = {}) {
  let target, proposal, rows;
  const defaults = {},
    saved = [];
  const w = rowsWorld(
    (given) => {
      rows = given;
      defaults.document = publishedDesign(rows, "plain");
      target = publishHead(
        rows,
        rows.document({
          ownerId: "dana",
          folderId: PUBLIC,
          visibility: "shared",
          text: base,
        }),
      );
      // Her private copy, made from the publication she saw.
      const lineage = {
          sourceDocumentId: target.id,
          sourcePublicationId: target.publicationId,
          sourceRevisionId: target.headRevisionId,
        },
        own = rows.document({
          ownerId: "alice",
          folderId: PERSONAL,
          visibility: "private",
          lineage,
          text,
        });
      Object.assign(rows.facts.revisions[own.headRevisionId], {
        lineage,
        reviewTargetId: target.id,
        reviewBasePublicationId: target.publicationId,
      });
      proposal = rows.proposal({
        targetDocumentId: target.id,
        submittedDocumentId: own.id,
        submittedRevisionId: own.headRevisionId,
        expectedPublicationId: target.publicationId,
        authorId: "alice",
        ...(redrawDesign ? { redrawDesign } : {}),
      });
    },
    { defaults },
  );
  w.config.contentServices = {
    preparedCommands: {
      prepareSave: async ({ input }) => ({ text: input.yaml }),
      requiresPolicyMutation: () => false,
      execute: async (tx, { prepared }) => {
        saved.push(prepared.text);
        throw new Unfaked("prepared save");
      },
    },
  };
  return {
    ...w,
    saved,
    /** Publishes `next` as the target's current text. */
    publish(next) {
      const id = randomUUID();
      w.facts.revisions[id] = {
        ...w.facts.revisions[target.headRevisionId],
        id,
        yaml: next,
        sourceBytes: bytes(next),
      };
      target.headRevisionId = id;
      target.version = String(Number(target.version) + 1);
      publishHead(rows, target);
    },
    merge: async () =>
      (
        await w.review.mergePreview({
          actor: w.actor,
          proposalId: proposal.id,
        })
      ).value,
    approve: (publishedTextDigest) =>
      outcome(() =>
        w.review.approve({
          actor: w.actor,
          proposalId: proposal.id,
          input: {
            submittedRevisionId: proposal.submittedRevisionId,
            expectedPublicationId: proposal.expectedPublicationId,
            comment: "",
            ...(publishedTextDigest === undefined
              ? {}
              : { publishedTextDigest }),
          },
          ifMatch: aggregateEtag({
            tenantId: TENANT,
            kind: "proposal",
            id: proposal.id,
            version: "1",
          }),
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
      ),
  };
}

test("a publication between the read and the approval of a stale suggestion is a conflict", async () => {
  for (const [name, text, options, head] of [
    [
      "redrawn",
      DOC("brand: off\n", "").replace("One", "One, changed"),
      { redrawDesign: "plain" },
      "design: plain\n",
    ],
    ["as submitted", DOC("", "").replace("One", "One, changed"), {}, ""],
  ]) {
    const w = staleWorld(text, options),
      merged = (three) => DOC(head, three).replace("One", "One, changed");
    w.publish(DOC("", ", second"));
    const shown = await w.merge();
    assert.equal(shown.status, "merged", name);
    assert.equal(shown.yaml, merged(", second"), name);
    assert.equal(shown.publishedTextDigest, digestOf(merged(", second")), name);
    w.publish(DOC("", ", third"));
    w.calls.length = 0;
    const { error } = await w.approve(shown.publishedTextDigest);
    assertConflict(w, error, name);
    assert.deepEqual(w.saved, [], name);
    // Read again, it goes on to save the very text that was shown.
    const again = await w.merge();
    const { error: went } = await w.approve(again.publishedTextDigest);
    assert.ok(went instanceof Unfaked, `${name}: ${went?.stack}`);
    assert.deepEqual(w.saved, [merged(", third")], name);
    assert.equal(digestOf(w.saved[0]), again.publishedTextDigest, name);
  }
});

test("a stale suggestion without a digest is approved as before, a stale redraw is not", async () => {
  const plain = staleWorld(DOC("", "").replace("One", "One, changed"));
  plain.publish(DOC("", ", second"));
  const { error } = await plain.approve();
  assert.ok(error instanceof Unfaked, error?.stack);
  assert.equal(plain.saved.length, 1);
  const redrawn = staleWorld(DOC("brand: off\n", ""), {
    redrawDesign: "plain",
  });
  redrawn.publish(DOC("", ", second"));
  const refused = await redrawn.approve();
  assertConflict(redrawn, refused.error, "redrawn");
  assert.deepEqual(redrawn.saved, []);
});

test("a merged text with colours left tells the approver what its author does; a malformed line is a merge conflict", async () => {
  // Each side alone is right. The save of the merge is refused by the content services' own
  // brand rules (brand-save.test.mjs proves that they refuse these texts).
  const diagram = (brand, fill, title = "Plan") =>
    `diagram: "1"\n${brand}title: ${title}\nnodes:\n  - id: a\n    fill: "${fill}"\n`;
  const story = (brand, style) =>
    `---\n${brand}title: Deck\n---\n\n# One\n\n<span${style}>Live</span>\n`;
  for (const [rule, base, current, submitted, kind = "diagram"] of [
    [
      "brand-colours-left",
      story("brand: off\n", ""),
      story("brand: off\n", ' style="color: #ff6600"'),
      story("", ""),
      "story",
    ],
    [
      "brand-colours-left",
      diagram("brand: off\n", "accent"),
      diagram("brand: off\n", "#ff6600"),
      diagram("", "accent"),
    ],
    [
      "brand-line-invalid",
      diagram("", "accent"),
      diagram("brand: nope\n", "accent"),
      diagram("", "accent", "Plan B"),
    ],
  ]) {
    const w = staleWorld(submitted, { base });
    w.publish(current);
    let refusal;
    const prepared = w.config.contentServices.preparedCommands;
    prepared.prepareSave = async ({ input }) => {
      try {
        requireColoursGone(kind, current, input.yaml);
        requireBrandLine(kind, input.yaml);
      } catch (error) {
        refusal = error;
        throw error;
      }
      return { text: input.yaml };
    };
    const { error } = await w.approve();
    assert.equal(refusal?.rule, rule);
    if (rule === "brand-line-invalid")
      assert.equal(error?.code, "merge-conflict", error?.stack);
    else {
      assert.equal(error?.code, "invalid-input", error?.stack);
      const http = approvalError(error),
        tool = answers(error)[1];
      assert.deepEqual([http.status, http.rule], [400, rule]);
      for (const body of [answers(error)[0], tool]) {
        assert.equal(body.rule, rule);
        assert.match(body.error, /author removes the custom colours, or keeps/);
        // The approver may not have read the merged text: none of its colours is told.
        assert.doesNotMatch(
          JSON.stringify(body),
          /ff6600|brandColours|merged"/,
        );
      }
      assert.match(tool.hint, /Do not retry/);
      assert.match(
        tool.error,
        /^This suggestion puts the diagram or story back/,
      );
      assert.match(tool.hint, /a story: a class of the design/);
    }
    assert.deepEqual(w.saved, []);
    // Another refusal of the save stays what it is.
    prepared.prepareSave = async () => {
      throw Object.assign(new StoreError("invalid-input"), { rule: "other" });
    };
    assert.equal((await w.approve()).error?.code, "invalid-input");
  }
});

const PLAIN_DIAGRAM = (brand, title) =>
  `diagram: "1"\n${brand}title: ${title}\nnodes:\n  - id: a\n`;
for (const [kind, base, current, submitted] of [
  [
    "diagram",
    PLAIN_DIAGRAM("", "Plan"),
    PLAIN_DIAGRAM("brand: nope\n", "Plan"),
    PLAIN_DIAGRAM("", "Plan B"),
  ],
  ["doc", DOC("", ""), DOC("brand: nope\n", ""), DOC("", ", hers")],
])
  test(`a merge that ends with a malformed brand line has the 409 answers of a merge conflict, and writes nothing: ${kind}`, async () => {
    const w = staleWorld(submitted, { base });
    w.publish(current);
    let merged, refusal;
    w.config.contentServices.preparedCommands.prepareSave = async ({
      input,
    }) => {
      merged = input.yaml;
      // The content services' own rule for a shared save.
      try {
        requireBrandLine(kind, input.yaml);
      } catch (error) {
        refusal = error;
        throw error;
      }
      return { text: input.yaml };
    };
    const { error } = await w.approve();
    // Both changes merged cleanly: the line alone is what stops it.
    assert.match(merged, /^brand: nope$/m);
    assert.match(merged, /Plan B|, hers/);
    assert.equal(refusal?.rule, "brand-line-invalid");
    assert.equal(approvalError(error).status, 409);
    // `proposal_approve` maps its errors with `writeError`.
    for (const body of answers(error, writeError)) {
      assert.equal(body.code, "merge-conflict");
      // The approver may not have read the merged text: nothing of its line is told.
      assert.doesNotMatch(JSON.stringify(body), /nope/);
    }
    assert.deepEqual(w.saved, []);
    for (const write of [
      "proposals.decide",
      "publications.nextNumber",
      "documents.append",
    ])
      assert.ok(!w.calls.includes(write), w.calls.join(", "));
  });

test("a stale suggestion that cannot be merged is answered no digest, ready redraw or not", async () => {
  for (const [name, text, options] of [
    ["redrawn", DOC("brand: off\n", ", mine"), { redrawDesign: "plain" }],
    ["as submitted", DOC("", ", mine"), {}],
  ]) {
    const w = staleWorld(text, options);
    w.publish(DOC("", ", second"));
    const shown = await w.merge();
    assert.equal(shown.status, "conflicts", name);
    assert.equal(shown.publishedTextDigest, null, name);
    if (options.redrawDesign) assert.equal(shown.redraw.status, "ready");
  }
});

test("a merge whose submitted text itself can no longer be redrawn is answered no digest", async () => {
  // The design that cannot be changed in place is gone from the published text, so the merge can
  // be redrawn; the approval redraws the submission as well, and that still has it.
  const held = (brand, one) =>
      DOC(`design: team#1\nsubtitle: B\nlang: en\n${brand}`, "").replace(
        "One",
        one,
      ),
    w = staleWorld(held("brand: off\n", "One, changed"), {
      redrawDesign: "plain",
      base: held("", "One"),
    });
  w.publish(DOC("subtitle: B\nlang: en\n", ""));
  const shown = await w.merge();
  assert.equal(shown.status, "merged");
  assert.ok(!shown.yaml.includes("team#1"));
  assert.equal(shown.redraw.status, "unavailable");
  assert.equal(shown.publishedTextDigest, null);
  const { error } = await w.approve(digestOf(shown.yaml));
  assertConflict(w, error, "approval");
  assert.deepEqual(w.saved, []);
});
