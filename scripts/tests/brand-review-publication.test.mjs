/**
 * DG-610: the Public brand check of the publications that follow no submission's check
 * (docs/managed-platform-contract.md, "Brand mode and Public"): a save in Public published at
 * once, the one-time Public catch-up, a Personal part copied or updated along, a server
 * publication, a proposal's approval. Real services over a transaction double
 * (brand-public-fixtures.mjs) whose rows are the policy facts themselves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { proposalAdapter } from "../../server/managed/routes/proposals.mjs";
import { approvalError } from "../../server/managed/routes/domain.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  TENANT,
  brandWorld,
  bytes,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";

const PUBLIC = idOf("public-team"),
  PERSONAL = idOf("alice-projects");
const ON = "---\ntitle: A\n---\n# A\n",
  OFF = "---\ntitle: A\nbrand: off\n---\n# A\n",
  OFF_COLOURED =
    '---\ntitle: A\nbrand: off\n---\n<b style="color:#ff0000">A</b>\n';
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
            kind: "doc",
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
      },
      proposals: {
        insert: async (row) => {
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
      ...options.members,
    },
  });
  return { ...w, review: createReviewServices(w.config) };
}
const refusalOf = (documentId, over = {}) => ({
  documentId,
  designSystem: null,
  setting: "offBrandPublic",
  redraw: true,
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
