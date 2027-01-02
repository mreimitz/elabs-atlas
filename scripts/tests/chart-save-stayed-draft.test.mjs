/**
 * DG-593: a chart that has or reads a table is never published, so its save in Public stays a
 * draft, and the answer says so (`stayedDraft`). The content services, the review services and
 * what composition puts between them run for real, over the approval's chart world.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  INLINE,
  LINKED,
  PERSONAL,
  PUBLIC,
  world,
} from "./approval-chart-fixtures.mjs";
import { TENANT, outcome } from "./brand-public-fixtures.mjs";
import { configInput } from "./helpers/identity-harness.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  chartReading,
  savesTableCharts,
} from "./helpers/table-chart-saves.mjs";

const SAYS = {
  reason: "reads-table",
  message:
    "Saved as a draft. Saving does not publish a chart that has or reads a table yet.",
};
/** A pie of a negative amount: another reason a chart is not published (chart-checks.mjs). */
const PIE = JSON.stringify({
  chart: 1,
  title: "Sales",
  form: "pie",
  data: {
    columns: [
      { key: "k", label: "Name", type: "text" },
      { key: "v", label: "Value", type: "number" },
    ],
    rows: [
      ["Alpha", 3],
      ["Beta", -5],
    ],
  },
  encoding: { x: "k", y: "v" },
  text: {
    headline: { text: "Beta leads" },
    source: { text: "Source: sample data." },
  },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
});

/** The answer; a refusal, or what the world does not fake, fails the test by its own name. */
async function done(run) {
  const { value, error } = await outcome(run);
  if (error)
    throw error.code === "store-unavailable" ? (error.cause ?? error) : error;
  return value;
}

/**
 * The world's services as the server wires them. Dana saves in Public, where she may publish.
 * `publishes`: what publishing the chart does instead of running; the real way that succeeds is
 * proven over the database (managed-owned-charts, managed-public-auto-publish).
 * `asToday`: a save checks a chart as it does today (helpers/table-chart-saves.mjs).
 */
async function serving(t, w, { publishes, asToday = false } = {}) {
  // Dana's ID as an answer shows it, a UUID; the world's facts call her "dana".
  const DANA = randomUUID();
  const { facts, actor } = w,
    after = [],
    logged = [];
  Object.assign(w.tx.documents, {
    hasChartTable: async (id) => w.tables.has(id),
    publishedInPair: async () => false,
    publishedAsBase: async () => null,
    lockMany: async (ids) => ids.map((id) => facts.documents[id]),
    leaveParent: async ({ id }) => {
      const d = facts.documents[id];
      Object.assign(d, {
        parentDocumentId: null,
        version: String(Number(d.version) + 1),
      });
      return { ...d, ownerId: DANA };
    },
  });
  /** A stored revision of Dana's, with every column an answer shows. */
  const stored = (
    documentId,
    text,
    { dependencies: pins = [], reviewBasePublicationId = null } = {},
  ) =>
    w.revision(documentId, text, [], {
      dependencies: pins,
      reviewBasePublicationId,
      valid: true,
      actorId: DANA,
      parentRevisionId: null,
      restoredFromRevisionId: null,
      createdAt: new Date(NOW).toISOString(),
      summary: "",
      lineage: null,
      contentHash: `sha256:${createHash("sha256").update(text).digest("hex")}`,
    });
  const { readModels } = w.tx,
    budgeted = readModels.withMetadataBudget;
  readModels.subjects = {
    get: async ({ id }) => ({ id, displayName: "Dana" }),
  };
  readModels.withMetadataBudget = (...args) =>
    Object.assign(budgeted(...args), {
      documents: {
        getProjectionRecord: async ({ id }) => facts.documents[id] ?? null,
      },
      catalogs: { readRegistrationSlots: async () => ({ slots: [] }) },
    });
  w.tx.assetUploads = {
    listUsable: async () => [],
    byteLengths: async () => ({}),
  };
  w.hooks.append = ({ documentId, revision }) => {
    const text = Buffer.from(revision.sourceBytes).toString("utf8"),
      d = facts.documents[documentId];
    // The pins of a document are read by the database, so here it keeps those it had.
    d.headRevisionId = stored(documentId, text, {
      ...revision,
      dependencies: facts.revisions[d.headRevisionId].dependencies,
    });
    d.version = String(Number(d.version) + 1);
    return d;
  };
  w.hooks.create = ({ revision, ...made }) => {
    const d = w.document({ ...made, authorId: made.ownerId });
    d.headRevisionId = stored(
      d.id,
      Buffer.from(revision.sourceBytes).toString("utf8"),
    );
    Object.assign(d, { deletedAt: null, ownerId: DANA });
    facts.subjects[DANA] = { ...facts.subjects.dana, id: DANA };
    return d;
  };
  const transaction = w.config.store.transaction,
    store = {
      ready: async () => true,
      close: async () => {},
      read: w.config.store.read,
      async transaction(work, options) {
        const mine = after.length,
          value = await transaction(work, options);
        for (const then of after.splice(mine)) await then();
        return value;
      },
    };
  // What a publication writes before the chart's own check refuses it.
  w.tx.publications.nextNumber = async () => "2";
  w.tx.proposals.decide = async ({ id }) => facts.proposals[id];
  const { query } = w.tx;
  Object.assign(w.tx, {
    // The writer looks for the fixed copy of the rows a chart reads; a save has none.
    query: async (sql, values) =>
      /FROM table_stores s\s+WHERE s\.proposal_id=/.test(sql)
        ? { rows: [] }
        : query(sql, values),
    async attempt(work) {
      const before = structuredClone(facts.proposals);
      try {
        return await work();
      } catch (error) {
        facts.proposals = before;
        throw error;
      }
    },
    afterCommit: (then) => void after.push(then),
  });
  let publishing;
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys: `k1:${"A".repeat(43)}` },
    logger: (entry) => logged.push(entry),
    seams: {
      store,
      createContentServices(config) {
        publishing = config;
        return createContentServices(config);
      },
      createReviewServices: (config) => ({
        ...createReviewServices(config),
        publishSavedOwned: publishes ?? w.review.publishSavedOwned,
        publishPublicHead: publishes ?? w.review.publishPublicHead,
      }),
    },
  });
  t.after(() => composed.close());
  const checks = createContentCompatibility({
    loadEngine: () => import("../../src/spec/dialect/ws-refs.ts"),
  });
  const content = createContentServices({
    ...w.config,
    store,
    contentCompatibility: asToday ? checks : savesTableCharts(checks),
    publishPublic: publishing.publishPublic,
    publishSavedOwned: publishing.publishSavedOwned,
  });
  const at = (d) => ({
    actor,
    documentId: d.id,
    requestId: randomUUID(),
    ifMatch: aggregateEtag({
      tenantId: TENANT,
      kind: "document",
      id: d.id,
      version: d.version,
    }),
  });
  return {
    logged: () =>
      logged.filter((e) => e.event === "public-auto-publish-failed"),
    save: (d, yaml) =>
      content.save({
        ...at(d),
        input: {
          expectedRevisionId: d.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "",
          reviewBasePublicationId: d.publicationId,
        },
      }),
    restore: (d, revisionId) =>
      content.restoreRevision({
        ...at(d),
        input: {
          expectedRevisionId: d.headRevisionId,
          revisionId,
          summary: "",
        },
      }),
    create: (yaml) =>
      content.create({
        actor,
        requestId: randomUUID(),
        input: {
          folderId: PUBLIC,
          title: "New",
          kind: "chart",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
      }),
    toLibrary: (d) => content.moveToLibrary({ ...at(d), input: {} }),
  };
}

/** The code of each refused publication, from the log: an unfaked member has another one. */
const codes = (s) => s.logged().map(({ code }) => code);
const LATER = `${LINKED}# Later\n`;
/** Dana's published document that shows one chart of its own, published with it. */
function shown() {
  const w = world("head", { isChart: INLINE, shows: [{ text: INLINE }] });
  w.publish(w.part);
  w.publish(w.charts[0].d);
  w.publish(w.whole);
  return { w, chart: w.charts[0].d };
}

test("today a save refuses such a chart before anything is stored", async (t) => {
  const w = world("head", { isChart: INLINE }),
    s = await serving(t, w, { asToday: true }),
    head = w.part.headRevisionId;
  const { error } = await outcome(() => s.save(w.part, LINKED));
  assert.equal(error?.code, "invalid-content");
  assert.equal(w.part.headRevisionId, head);
});

test("a library chart that reads a table says on its save and restore that it stayed a draft", async (t) => {
  const w = world("head", { isChart: INLINE }),
    s = await serving(t, w);
  const saved = await done(() => s.save(w.part, LINKED));
  assert.deepEqual(saved.value.stayedDraft, SAYS);
  assert.equal(saved.value.id, w.part.headRevisionId);
  // Again with only its text beside the data changed, and the older version brought back.
  const again = await done(() => s.save(w.part, LATER));
  assert.deepEqual(again.value.stayedDraft, SAYS);
  const back = await done(() => s.restore(w.part, saved.value.id));
  assert.deepEqual(back.value.stayedDraft, SAYS);
  assert.equal(w.part.publicationId, null);
  // One line in the log for each, as before.
  assert.deepEqual(
    s.logged().map(({ documentId }) => documentId),
    [w.part.id, w.part.id, w.part.id],
  );
});

test("a chart created in Public on a table says so on the document it answers", async (t) => {
  const s = await serving(t, world("head", { isChart: INLINE }));
  const made = await done(() => s.create(LINKED));
  assert.deepEqual(made.value.stayedDraft, SAYS);
  assert.equal(made.value.publicationId, null);
});

test("a chart of a published document says so too, and the document stays as published", async (t) => {
  const { w, chart } = shown(),
    s = await serving(t, w),
    before = [chart.publicationId, w.whole.publicationId];
  const saved = await done(() => s.save(chart, LINKED));
  assert.deepEqual(saved.value.stayedDraft, SAYS);
  const again = await done(() => s.save(chart, LATER));
  assert.deepEqual(again.value.stayedDraft, SAYS);
  const back = await done(() => s.restore(chart, saved.value.id));
  assert.deepEqual(back.value.stayedDraft, SAYS);
  assert.deepEqual([chart.publicationId, w.whole.publicationId], before);
  assert.deepEqual(codes(s), Array(3).fill("chart-checks-refused"));
});

test("a chart moved to the library in Public says so, whether it reads a table or has one", async (t) => {
  for (const has of [false, true]) {
    const w = world("head", {
      isChart: INLINE,
      shows: [{ text: has ? INLINE : LINKED }],
    });
    const chart = w.charts[0].d;
    if (has) w.tables.add(chart.id);
    const s = await serving(t, w);
    const moved = await done(() => s.toLibrary(chart));
    assert.equal(chart.parentDocumentId, null);
    assert.deepEqual(moved.value.stayedDraft, SAYS, `has a table: ${has}`);
    assert.equal(moved.value.publicationId, null);
  }
});

test("a chart that was published says nothing", async (t) => {
  const w = world("head", { isChart: INLINE }),
    own = shown(),
    publicationId = randomUUID(),
    publishes = async () => ({ publicationId, version: "9" }),
    s = await serving(t, w, { publishes }),
    o = await serving(t, own.w, { publishes });
  const answers = [
    await done(() => s.save(w.part, `${INLINE}# Later\n`)),
    await done(() => o.save(own.chart, `${INLINE}# Later\n`)),
    await done(() => s.create(INLINE)),
  ];
  for (const { value } of answers) assert.ok(!("stayedDraft" in value));
  assert.equal(answers[2].value.publicationId, publicationId);
  assert.deepEqual([...s.logged(), ...o.logged()], []);
});

test("another refusal is answered as before: a draft, and nothing about it", async (t) => {
  // A blocking check of a chart, in the library and in a document.
  const w = world("head", { isChart: INLINE }),
    own = shown();
  for (const [x, chart] of [
    [await serving(t, w), w.part],
    [await serving(t, own.w), own.chart],
  ]) {
    const saved = await done(() => x.save(chart, PIE));
    assert.ok(!("stayedDraft" in saved.value));
    assert.deepEqual(codes(x), ["chart-checks-refused"]);
  }
  // The code a table gives is also that of any unpublished part, and a reference goes with it.
  for (const code of ["dependency-unpublished", "forbidden", "conflict"]) {
    const other = world("head", { isChart: INLINE }),
      x = await serving(t, other, {
        async publishes() {
          throw Object.assign(new StoreError(code), {
            reference: `ws/${other.part.id}`,
          });
        },
      });
    const saved = await done(() => x.save(other.part, LINKED));
    assert.ok(!("stayedDraft" in saved.value), code);
    assert.deepEqual(codes(x), [code]);
  }
});

test("a document that shows such a chart says nothing of it", async (t) => {
  const w = world("head", { isChart: LINKED }),
    s = await serving(t, w);
  const saved = await done(() =>
    s.save(w.whole, `# Whole\n\nMore.\n\n[Part](ws/${w.part.id})\n`),
  );
  assert.ok(!("stayedDraft" in saved.value));
  assert.equal(w.whole.publicationId, null);
  assert.deepEqual(codes(s), ["dependency-unpublished"]);
});

// Case 50. Goes red when the refusal's own sentence, title or reference goes into the answer.
test("whoever cannot open the table learns nothing of it from the answer", async (t) => {
  const SECRET = "Umbrafinch ledger",
    { w, chart } = shown(),
    table = w.document({
      kind: "table",
      title: SECRET,
      folderId: PERSONAL,
      ownerId: "alice",
      authorId: "alice",
    });
  table.headRevisionId = w.revision(
    table.id,
    `table: 1\ntitle: ${SECRET}\none: item\ncolumns:\n  - { key: name, label: ${SECRET} column, type: text }\n`,
  );
  const s = await serving(t, w),
    text = chartReading(table.id);
  for (const d of [chart, w.part]) {
    const { value } = await done(() => s.save(d, text));
    assert.deepEqual(value.stayedDraft, SAYS);
    // The text is the saver's own; nothing else in the answer names the table.
    const { yaml, ...rest } = value;
    assert.equal(yaml, text);
    assert.doesNotMatch(
      JSON.stringify(rest),
      new RegExp(`${SECRET}|${table.id}|rows-not-loaded`),
    );
  }
});
