/**
 * DG-593: an approval refuses, as a whole, to publish a part along that would reach Public without
 * a table: a chart that has or reads one, a document that shows such a chart of its own, and (where
 * the part is copied) a document with its own tables. The three ways a part goes along
 * (review-services.mjs): its first Public copy (`publicTwin`), its newer head into the Public
 * document it was published as (`updatedAlong`), and a draft in Public (`publishHeadIn`). Real
 * services over a transaction double (brand-public-fixtures.mjs); the same on PostgreSQL is in
 * scripts/integration/managed-owned-tables-in-charts.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test <this file>
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { hashBytes } from "../../server/managed/repositories/common.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { approvalError } from "../../server/managed/routes/domain.mjs";
import {
  OWNED_CHART_REFUSALS,
  ownedChartMessage,
} from "../../server/managed/owned-charts.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  TENANT,
  answers,
  brandWorld,
  bytes,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";

const PUBLIC = idOf("public-team"),
  PERSONAL = idOf("alice-projects"),
  LIBRARY_TABLE = randomUUID();
/** A chart with its rows in its text, and the same chart reading them from a table. */
const INLINE = CHART_STARTERS["chart-only"],
  LINKED = INLINE.replace(
    /^data:\n( {2}columns:\n(?: {4}- .*\n)+) {2}rows:\n(?: {4}- .*\n)+/m,
    (_, columns) =>
      `data:\n  table:\n    ref: ws/${LIBRARY_TABLE}\n${columns.replace(/^/gm, "  ").trimEnd()}\n`,
  );
const SMALL_BOARD = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** A whiteboard that places `asset`. */
const boardText = (asset) =>
  SMALL_BOARD.replace(
    "\nareas:\n",
    () =>
      `\n  - { id: p-chart, type: placement, asset: ${asset}, resolution: live, box: { x: 40, y: 600, w: 300, h: 200 } }\nareas:\n`,
  );
test("the linked chart text reads a table", () => {
  assert.equal(
    loadChartDefinition(LINKED).chart.rowsFrom.ref,
    `ws/${LIBRARY_TABLE}`,
  );
});

/**
 * A main document that names one part, over facts that are the rows too. `way` is how the part
 * goes along: `first` (Alice's Personal part, never published), `again` (the same, published
 * before, with a newer head) or `head` (a draft in Public, the main document beside it).
 * `chart` gives the part a chart of its own: `{ text, later, table, published }`, where the part's
 * text shows revision `text`, `later` is a text saved afterwards, `table` a table the chart has
 * and `published` that the chart is public as it is.
 * `readable`: Alice shares the folder of her part with Dana. `ownTable`: the part has a table of its
 * own. `isChart`: the part itself is a library chart with this text. `received`: the Public document
 * already holds the part's head. `isBoard`: the part is a whiteboard that places its chart; the
 * world's `saveChart` is a later save of that chart.
 */
function world(
  way,
  {
    who = "dana",
    chart = null,
    ownTable = false,
    isChart = null,
    received = false,
    readable = false,
    isBoard = false,
  } = {},
) {
  // The order things were made in, for `atProposal`.
  const made = [];
  const inPublic = way === "head",
    folderId = inPublic ? PUBLIC : PERSONAL,
    owner = inPublic ? "dana" : "alice",
    tables = new Set(),
    hooks = {
      locked: () => {},
      proposed: () => {},
      create() {
        throw new Error("No document is created here.");
      },
    };
  let facts, like, part, own, copy, earlier, whole, proposal;
  const revision = (documentId, text, pins = [], over = {}) => {
    const id = randomUUID();
    made.push(id);
    facts.revisions[id] = {
      ...like.revision,
      id,
      documentId,
      actorId: owner,
      reviewTargetId: documentId,
      reviewBasePublicationId: null,
      yaml: text,
      sourceBytes: bytes(text),
      diagnostics: [],
      manifest: { version: 1 },
      schemaVersion: "1",
      rendererVersion: CONTENT_RENDERER,
      dependencies: pins.map(([d, revisionId = d.headRevisionId]) => ({
        documentId: d.id,
        revisionId,
        reference: `ws/${d.id}`,
        kind: d.kind,
        hashMeaning: "yaml-bytes",
        contentHash: facts.revisions[revisionId].contentHash,
        authority: { type: "direct" },
      })),
      ...over,
    };
    return id;
  };
  const document = (over) => {
    const id = randomUUID();
    facts.documents[id] = {
      ...like.document,
      id,
      kind: "doc",
      title: "A",
      ownerId: owner,
      authorId: owner,
      folderId,
      headRevisionId: null,
      publicationId: null,
      publishedAs: null,
      parentDocumentId: null,
      lineage: null,
      catalogSource: null,
      version: "1",
      ...over,
    };
    return facts.documents[id];
  };
  const propose = (over) => {
    const id = randomUUID();
    made.push(id);
    return (facts.proposals[id] = {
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
      authorId: owner,
      ...over,
    });
  };
  /** Publishes the head of `d` as it is. */
  const publish = (d) => {
    const id = randomUUID(),
      approved = propose({
        targetDocumentId: d.id,
        submittedDocumentId: d.id,
        submittedRevisionId: d.headRevisionId,
        status: "approved",
      });
    facts.publications[id] = {
      ...Object.values(facts.publications)[0],
      id,
      proposalId: approved.id,
      documentId: d.id,
      revisionDocumentId: d.id,
      revisionId: d.headRevisionId,
      authorId: owner,
    };
    d.publicationId = id;
    return id;
  };
  const row = (name) => async (id) => facts[name][id] ?? null;
  const members = {
    documents: {
      lockIds: async (ids) => hooks.locked(ids),
      get: row("documents"),
      ownedChartIds: async (id) =>
        Object.values(facts.documents)
          .filter((d) => d.kind === "chart" && d.parentDocumentId === id)
          .map((d) => d.id),
      ownedTables: async () => [],
      createWithRevision: async (values) => hooks.create(values),
    },
    revisions: {
      get: row("revisions"),
      atProposal: async (documentId, proposalId) =>
        made
          .slice(0, made.indexOf(proposalId))
          .findLast((id) => facts.revisions[id]?.documentId === documentId) ??
        null,
      refuseRetiredWhiteboardIds: async () => {},
    },
    dependencies: {
      listMany: async (ids) =>
        new Map(ids.map((id) => [id, facts.revisions[id].dependencies])),
    },
    catalogs: {
      manifests: async (ids) =>
        new Map(ids.map((id) => [id, { catalogSnapshots: [] }])),
    },
    overrideBases: { list: async () => [] },
    tags: { copyDocumentTags: async () => {} },
    publications: { get: row("publications") },
    folderPublications: {
      area: async (id) => ({
        personalOwnerId: id === PERSONAL ? "alice" : null,
      }),
      copiesOf: async () => [],
      holdingTables: async (ids) => new Set(ids.filter((id) => tables.has(id))),
      sourceBytes: async (ids) =>
        new Map(ids.map((id) => [id, facts.revisions[id]])),
    },
    proposals: {
      insert: async (values) => {
        const row = propose({
          ...values,
          displayMetadata: {
            status: "recorded",
            title: values.submittedTitle,
          },
        });
        hooks.proposed(row);
        return row;
      },
      lastReceived: async () => (received ? part.headRevisionId : earlier),
    },
  };
  const w = brandWorld({
    who,
    edit(f) {
      facts = f;
      like = {
        document: Object.values(f.documents)[0],
        revision: f.revisions[idOf("k1")],
      };
      if (readable)
        facts.grants[PERSONAL].push({
          ...facts.grants[PUBLIC].find(({ role }) => role === "folder-owner"),
          role: "reader",
        });
      part = document({
        kind: isBoard ? "whiteboard" : isChart ? "chart" : "doc",
      });
      let base = null;
      if (way === "again") {
        copy = document({ folderId: PUBLIC });
        copy.headRevisionId = revision(copy.id, "# Part\n");
        base = publish(copy);
        earlier = revision(part.id, "# Part\n");
        part.publishedAs = copy.id;
      }
      const pins = [];
      if (chart) {
        own = document({ kind: "chart", parentDocumentId: part.id });
        const shown = revision(own.id, chart.text);
        own.headRevisionId = chart.later
          ? revision(own.id, chart.later)
          : shown;
        if (chart.published) publish(own);
        if (chart.table) tables.add(own.id);
        if (!isBoard) pins.push([own, shown]);
      }
      part.headRevisionId = revision(
        part.id,
        isBoard
          ? boardText(own.id)
          : (isChart ?? `# Part\n${own ? `\n![Chart](ws/${own.id})\n` : ""}`),
        pins,
        copy ? { reviewTargetId: copy.id, reviewBasePublicationId: base } : {},
      );
      if (ownTable) tables.add(part.id);
      whole = document({});
      whole.headRevisionId = revision(
        whole.id,
        `# Whole\n\n[Part](ws/${part.id})\n`,
        [[part]],
      );
      if (!inPublic)
        proposal = propose({
          targetFolderId: PUBLIC,
          submittedDocumentId: whole.id,
          submittedRevisionId: whole.headRevisionId,
        });
    },
    members,
  });
  const review = createReviewServices({
    ...w.config,
    loadEngine: () => import("../../src/spec/dialect/ws-refs.ts"),
  });
  return {
    ...w,
    members,
    part,
    own,
    tables,
    hooks,
    saveChart(text) {
      own.headRevisionId = revision(own.id, text);
    },
    run: () =>
      outcome(() =>
        inPublic
          ? review.publishPublicHead({
              actor: w.actor,
              documentId: whole.id,
              requestId: randomUUID(),
            })
          : review.approve({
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
      ),
    /** The folder publication's question for this part. */
    twin: () =>
      outcome(() =>
        review.twinPublication(
          w.tx,
          w.actor,
          {
            now: NOW,
            readBudget: { ...FACTS_READ_BUDGET, metadataBytes: "16000000" },
          },
          {
            documentId: part.id,
            authorId: "alice",
            requestId: randomUUID(),
            changes: { catalog: false },
            profile: {
              content: { version: 1, readVersions: ["1"] },
              catalog: {
                version: 1,
                adapterVersion: "atlas-catalog-v1",
                iconIndexHash: `sha256:${"a".repeat(64)}`,
                iconNames: ["aws/example"],
              },
            },
          },
        ),
      ),
  };
}

/**
 * A later batch of a folder publication of Alice's, continued by Dana: one new document that names
 * the Public draft `w.part` of a `head` world. `failures` holds what the batch recorded.
 */
function laterBatch(w) {
  const { facts } = w,
    id = randomUUID(),
    at = new Date(NOW).toISOString(),
    text = `See [Part](ws/${w.part.id}).\n`,
    source = {
      ...w.part,
      id: randomUUID(),
      ownerId: "alice",
      authorId: "alice",
      folderId: PERSONAL,
      publicationId: null,
    },
    draft = facts.revisions[w.part.headRevisionId],
    r = {
      ...draft,
      id: randomUUID(),
      documentId: source.id,
      reviewTargetId: source.id,
      actorId: "alice",
      yaml: text,
      sourceBytes: bytes(text),
      valid: true,
      assetIds: [],
      dependencies: [
        {
          documentId: w.part.id,
          revisionId: draft.id,
          reference: `ws/${w.part.id}`,
          kind: "doc",
          hashMeaning: "yaml-bytes",
          contentHash: draft.contentHash,
          authority: { type: "direct" },
        },
      ],
    },
    failures = [],
    pub = {
      id,
      tenantId: TENANT,
      mode: "request",
      status: "publishing",
      version: "4",
      requesterId: "alice",
      sourceFolderId: PERSONAL,
      destinationFolderId: PUBLIC,
      publicFolderId: PUBLIC,
      summary: "",
      createdAt: at,
      decisionActorId: "dana",
      decisionAt: at,
      decisionComment: "",
      folders: [
        {
          sourceFolderId: PERSONAL,
          publicFolderId: PUBLIC,
          publicParentId: idOf("public-diagrams"),
          name: "Set",
          action: "existing",
          depth: 0,
        },
      ],
      foldersDone: 1,
      items: [
        {
          position: 0,
          sourceDocumentId: source.id,
          sourceRevisionId: r.id,
          sourceFolderId: PERSONAL,
          publicDocumentId: randomUUID(),
          action: "create",
          kind: "doc",
          title: "New",
          contentHash: hashBytes(r.sourceBytes),
        },
      ],
      publishedCount: 0,
      batchCount: 1,
    };
  source.headRevisionId = r.id;
  facts.documents[source.id] = source;
  facts.revisions[r.id] = r;
  const services = createFolderPublicationServices({
    ...w.config,
    loadEngine: () => import("../../src/spec/dialect/ws-refs.ts"),
  });
  Object.assign(w.members.folderPublications, {
    get: async () => pub,
    chartCopies: async () => [],
    hiddenBoundary: async () => null,
    foldersPresent: async () => [
      { id: PUBLIC, parentId: idOf("public-diagrams") },
    ],
    pinStatus: async (pins) =>
      pins.map((pin) => ({
        deleted: false,
        visibility: "shared",
        published: false,
        kind: "doc",
        folderId: facts.documents[pin.documentId].folderId,
      })),
    recordFailure: async ({ code, position, at: failedAt }) => {
      failures.push(code);
      Object.assign(pub, {
        failureCode: code,
        failurePosition: position,
        failureAt: failedAt,
        // The answer names people by UUID, which the people of this world have not.
        requesterId: randomUUID(),
        decisionActorId: randomUUID(),
      });
    },
  });
  w.hooks.create = ({ revision, id: madeId, folderId, ownerId }) => {
    const headRevisionId = randomUUID();
    facts.documents[madeId] = {
      ...source,
      id: madeId,
      folderId,
      ownerId,
      headRevisionId,
    };
    facts.revisions[headRevisionId] = {
      ...r,
      sourceBytes: revision.sourceBytes,
      // The store adds what the hash of a pin means.
      dependencies: revision.dependencies.map((pin) => ({
        ...pin,
        hashMeaning: "yaml-bytes",
      })),
      id: headRevisionId,
      documentId: madeId,
      reviewTargetId: madeId,
    };
    return { headRevisionId };
  };
  return {
    failures,
    run: () =>
      outcome(() =>
        services.continue({
          actor: w.actor,
          folderPublicationId: id,
          input: {},
          requestId: randomUUID(),
        }),
      ),
  };
}

const WRITES = [
  "publications.nextNumber",
  "publications.insert",
  "proposals.decide",
  "documents.append",
  "documents.createWithRevision",
];
/** Refused before anything was published, and named to a client only when `named`. */
function assertRefused(w, error, { named = false } = {}) {
  assert.ok(
    error instanceof StoreError,
    `${error?.stack}\n${w.calls.join(", ")}`,
  );
  assert.equal(
    error.code,
    "dependency-unpublished",
    `${error.stack}\n${error.cause?.stack}`,
  );
  assert.equal(error.followed, undefined);
  assert.equal(error.reference, named ? `ws/${w.part.id}` : undefined);
  for (const write of WRITES)
    assert.ok(!w.calls.includes(write), w.calls.join(", "));
  for (const body of answers(error, approvalError)) {
    assert.equal(body.code, "conflict");
    assert.equal(JSON.stringify(body).includes(w.part.id), named);
    if (w.own) assert.ok(!JSON.stringify(body).includes(w.own.id));
  }
}
/** The run got past the question to its first write of a publication. */
function assertWent(w, error) {
  assert.notEqual(error?.code, "dependency-unpublished", error?.stack);
  assert.ok(
    WRITES.some((write) => w.calls.includes(write)),
    `${error?.stack}\n${w.calls.join(", ")}`,
  );
}

const WAYS = [
  ["first", "a first Public copy"],
  ["again", "a newer head of a published part"],
  ["head", "a draft in Public"],
];
for (const [way, name] of WAYS) {
  // Dana reads the draft in the Public folder she manages, never Alice's Personal part.
  const named = way === "head";

  test(`${name}: a part whose chart has or reads a table refuses the approval`, async () => {
    for (const chart of [
      { text: INLINE, table: true },
      { text: LINKED },
      { text: LINKED, table: true },
    ]) {
      const w = world(way, { chart });
      const { error } = await w.run();
      assertRefused(w, error, { named });
      if (way === "first") assert.ok(!w.calls.includes("proposals.insert"));
    }
  });

  test(`${name}: a part without a table goes as before`, async () => {
    for (const chart of [null, { text: INLINE }]) {
      const w = world(way, { chart });
      const { error } = await w.run();
      assertWent(w, error);
    }
  });

  test(`${name}: a table that arrives just before the locks is seen`, async () => {
    const w = world(way, { chart: { text: INLINE } });
    w.hooks.locked = (ids) => {
      if (ids.includes(w.own.id)) w.tables.add(w.own.id);
    };
    const { error } = await w.run();
    assertRefused(w, error, { named });
  });
}

test("a copied part with a table of its own refuses the approval; a draft in Public with one is not refused", async () => {
  for (const way of ["first", "again"]) {
    const w = world(way, { ownTable: true });
    const { error } = await w.run();
    assertRefused(w, error);
  }
  const w = world("head", { ownTable: true });
  const { error } = await w.run();
  assertWent(w, error);
});

test("the revision that would go is asked about, not a later save of the chart", async () => {
  for (const way of ["first", "again"]) {
    const later = world(way, { chart: { text: INLINE, later: LINKED } });
    assertWent(later, (await later.run()).error);
    const before = world(way, { chart: { text: LINKED, later: INLINE } });
    assertRefused(before, (await before.run()).error);
  }
  // A draft in Public is published with its charts as last saved.
  const w = world("head", { chart: { text: INLINE, later: LINKED } });
  assertRefused(w, (await w.run()).error, { named: true });
});

test("a board's chart is asked about as it is published: a revision that lands after the request row is not", async () => {
  // The formula job saves a chart without its board's lock (chart-formula-conversion.mjs).
  const late = (shown, later) => {
    const w = world("head", { isBoard: true, chart: { text: shown } });
    w.hooks.proposed = ({ submittedDocumentId }) => {
      if (submittedDocumentId === w.part.id) w.saveChart(later);
    };
    return w;
  };
  const reads = late(LINKED, INLINE);
  assertRefused(reads, (await reads.run()).error, { named: true });
  const plain = late(INLINE, LINKED);
  assertWent(plain, (await plain.run()).error);
});

test("a broken chart a board shows refuses the approval: named to who may read it, neutral otherwise", async () => {
  const run = async (edit, options = {}) => {
    const w = world("head", {
      isBoard: true,
      chart: { text: INLINE },
      ...options,
    });
    edit(w);
    return { w, error: (await w.run()).error };
  };
  const refused = ({ w, error }, sentence) => {
    assert.equal(error?.code, "owned-chart-refused", error?.stack);
    for (const write of ["publications.insert", "proposals.decide"])
      assert.ok(!w.calls.includes(write), w.calls.join(", "));
    for (const body of answers(error, approvalError)) {
      assert.equal(body.code, "conflict");
      assert.equal(body.error, sentence);
    }
  };
  const errors = (w) => {
    w.own.title = "Sales";
    w.facts.revisions[w.own.headRevisionId].valid = false;
  };
  refused(
    await run(errors),
    "This board shows its own chart “Sales”, which has errors. Correct the chart, or take it off the board, then send the board for review again.",
  );
  refused(
    await run((w) => {
      w.own.title = "Sales";
      Object.assign(w.facts.revisions[w.own.headRevisionId], {
        sourceBytes: bytes(`a: ${"[".repeat(300)}${"]".repeat(300)}\n`),
      });
    }),
    "This board shows its own chart “Sales”, which is too large. Make the chart smaller, or take it off the board, then send the board for review again.",
  );
  // `history.read` opens nothing in the Trash, for anyone: no title, and no reason.
  const trashed = await run((w) => {
    w.own.title = "Sales";
    w.own.deletedAt = new Date(NOW).toISOString();
  });
  refused(trashed, OWNED_CHART_REFUSALS["board-chart"]);
  assert.equal(trashed.error.title, undefined);
  assert.equal(trashed.error.reason, undefined);
  // The same broken chart, no longer on the board, is nobody's business here.
  const off = await run((w) => {
    errors(w);
    w.facts.revisions[w.part.headRevisionId].yaml = SMALL_BOARD;
    w.facts.revisions[w.part.headRevisionId].sourceBytes = bytes(SMALL_BOARD);
  });
  assertWent(off.w, off.error);
});

test("the sentence about a board's chart tells a reason only with the title", () => {
  const say = (given) =>
    ownedChartMessage({ refusal: "board-chart", ...given });
  const neutral = OWNED_CHART_REFUSALS["board-chart"];
  assert.equal(say({}), neutral);
  assert.equal(say({ reason: "trashed" }), neutral);
  assert.equal(say({ title: "  ", reason: "invalid" }), neutral);
  assert.equal(say({ title: "a\nb", reason: "invalid" }), neutral);
  assert.match(
    say({ title: "Sales", reason: "trashed" }),
    /“Sales”, which is in the Trash\. Restore the chart,/,
  );
  assert.match(say({ title: "Sales" }), /“Sales”, which cannot be published\./);
  assert.match(
    ownedChartMessage({
      refusal: "board-library-chart",
      title: "Sales",
      reason: "trashed",
    }),
    /^This board shows the library chart “Sales”, which is in the Trash\./,
  );
  assert.equal(
    ownedChartMessage({ refusal: "board-library-chart" }),
    OWNED_CHART_REFUSALS["board-library-chart"],
  );
  // Another refusal never takes a title, and an unknown one has no sentence.
  assert.equal(
    ownedChartMessage({ refusal: "moved-since", title: "Sales" }),
    OWNED_CHART_REFUSALS["moved-since"],
  );
  assert.equal(ownedChartMessage({ refusal: "toString" }), null);
  assert.equal(ownedChartMessage({}), null);
});

test("a library chart drafted in Public is refused when it has or reads a table", async () => {
  const reads = world("head", { isChart: LINKED });
  assertRefused(reads, (await reads.run()).error, { named: true });
  const has = world("head", { isChart: INLINE, ownTable: true });
  assertRefused(has, (await has.run()).error, { named: true });
  const plain = world("head", { isChart: INLINE });
  assertWent(plain, (await plain.run()).error);
});

test("nothing is asked where nothing new would go", async () => {
  // The Public document already holds this head: it was published by itself.
  const held = world("again", {
    chart: { text: LINKED, table: true },
    ownTable: true,
    received: true,
  });
  assertWent(held, (await held.run()).error);
  // The chart is public as it is; only the text around it is new.
  const shown = world("head", { chart: { text: LINKED, published: true } });
  assertWent(shown, (await shown.run()).error);
});

test("for a folder publication the refusal is a plain conflict, which a batch records", async () => {
  for (const given of [
    { chart: { text: LINKED } },
    { chart: { text: INLINE, table: true } },
    { ownTable: true },
  ]) {
    const w = world("again", given);
    const { error } = await w.twin();
    assert.equal(error?.code, "conflict", error?.stack);
    assert.equal(error.reference, undefined);
    for (const write of WRITES)
      assert.ok(!w.calls.includes(write), w.calls.join(", "));
  }
  const w = world("again", { chart: { text: INLINE } });
  assertWent(w, (await w.twin()).error);
});

test("a later folder batch whose document names such a draft in Public records the conflict", async () => {
  for (const chart of [{ text: LINKED }, { text: INLINE, table: true }]) {
    const w = world("head", { chart }),
      batch = laterBatch(w),
      { value, error } = await batch.run();
    assert.equal(
      error,
      undefined,
      `${error?.stack}\n${JSON.stringify(error?.cause)}\n${w.calls.join(", ")}`,
    );
    assert.deepEqual(batch.failures, ["conflict"]);
    assert.equal(value.value.progress.failure.code, "conflict");
    assert.ok(!w.calls.includes("publications.nextNumber"), w.calls.join(", "));
  }
  // Without a table the batch gets to the first publication of the draft and its chart.
  const w = world("head", { chart: { text: INLINE } });
  const { error } = await laterBatch(w).run();
  assert.ok(
    w.calls.includes("publications.nextNumber"),
    `${error?.stack}\n${w.calls.join(", ")}`,
  );
});

test("an approver who may read the part is told which one it is", async () => {
  for (const way of ["first", "again"]) {
    const w = world(way, { ownTable: true, readable: true });
    assertRefused(w, (await w.run()).error, { named: true });
  }
});
