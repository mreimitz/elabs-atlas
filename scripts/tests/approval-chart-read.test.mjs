/**
 * DG-557: the charts an approval publishes, read before it is made, and the fingerprint an
 * approval takes back (server/managed/approval-chart-read.mjs, review-services.mjs
 * `proposalCharts`, `requireShownCharts`; folder-publication-services.mjs `itemCharts`). Real
 * services over a transaction double; that what is shown is what is published is proved on
 * PostgreSQL in scripts/integration/managed-owned-charts.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test <this file>
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  CHART_READ_LIMITS,
  chartLook,
  chartPage,
  chartsAlong,
  pinnedCharts,
  placedCharts,
  publishedChartsDigest,
} from "../../server/managed/approval-chart-read.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import { factFailure } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { createSourceSelection } from "../../server/managed/source-selection.mjs";
import { hashBytes } from "../../server/managed/repositories/common.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { approvalError } from "../../server/managed/routes/domain.mjs";
import { TENANT, answers, outcome } from "./brand-public-fixtures.mjs";
import {
  INLINE,
  LINKED,
  PERSONAL,
  PUBLIC,
  SMALL_BOARD,
  boardBatch,
  boardText,
  laterBatch,
  world,
} from "./approval-chart-fixtures.mjs";

const LATER = `${INLINE.trimEnd()}\n# Later\n`;
const WRITES = [
  "publications.nextNumber",
  "publications.insert",
  "proposals.decide",
  "proposals.insert",
  "documents.append",
  "documents.createWithRevision",
];
const wrote = (w) => WRITES.filter((write) => w.calls.includes(write));
const value = ({ value: answered, error }) => {
  assert.equal(error, undefined, error?.stack);
  return answered;
};
const bare = (state, position = 0) => ({ position, state, readsTable: false });
/** A whiteboard that places each of `ids`. */
const placing = (ids) =>
  SMALL_BOARD.replace(
    "\nareas:\n",
    () =>
      `\n${ids
        .map(
          (id, n) =>
            `  - { id: p-chart-${n}, type: placement, asset: ${id}, resolution: live, box: { x: ${40 + n * 320}, y: 600, w: 300, h: 200 } }`,
        )
        .join("\n")}\nareas:\n`,
  );

// --- The answer and its fingerprint ---------------------------------------------------------

/** `count` places over texts of their own, and the store that has them. */
function shelf(count, text = (n) => `${INLINE}# ${n}\n`) {
  const texts = new Map(),
    places = Array.from({ length: count }, (_, n) => {
      texts.set(`r${n}`, text(n));
      return {
        documentId: `chart-${String(n).padStart(4, "0")}`,
        state: "published-with-this",
        revisionId: `r${n}`,
        contentHash: `h${n}`,
        publicationId: null,
      };
    });
  return {
    places,
    tx: {
      revisions: {
        get: async (id) => ({ sourceBytes: Buffer.from(texts.get(id)) }),
      },
    },
  };
}

test("past 60 charts a place is not loaded, and the next part goes on from there", async () => {
  const { places, tx } = shelf(130);
  const seen = [];
  let from = 0,
    parts = 0;
  do {
    const part = await chartPage(tx, places, { from });
    assert.equal(part.total, 130);
    assert.equal(part.charts.length, 130 - from);
    const loaded = part.charts.filter((c) => c.yaml !== undefined);
    assert.ok(loaded.length <= CHART_READ_LIMITS.charts);
    seen.push(...loaded.map((c) => c.position));
    for (const c of part.charts.slice(loaded.length))
      assert.deepEqual(c, bare("not-loaded", c.position));
    from = part.next;
    parts++;
  } while (from !== null);
  assert.equal(parts, 3);
  assert.deepEqual(
    seen,
    Array.from({ length: 130 }, (_, n) => n),
  );
  // Nothing is left to load behind the last chart, so nothing is "not loaded" there.
  assert.equal(
    (await chartPage(tx, places, { from: 70 })).charts.at(-1).state,
    "published-with-this",
  );
});

test("past 2 MB a place is not loaded, and one larger chart still comes alone", async () => {
  const big = shelf(3, (n) => `# ${n}${"x".repeat(CHART_READ_LIMITS.bytes)}\n`);
  for (const from of [0, 1]) {
    const part = await chartPage(big.tx, big.places, { from });
    assert.equal(part.charts[0].state, "published-with-this");
    assert.equal(part.next, from + 1);
  }
  assert.equal((await chartPage(big.tx, big.places, { from: 2 })).next, null);
});

test("a place without a text keeps its state and costs nothing", async () => {
  const { places, tx } = shelf(61);
  places[3] = {
    documentId: "x",
    state: "cannot-be-shown",
    revisionId: null,
    contentHash: null,
    publicationId: null,
  };
  const part = await chartPage(tx, places);
  assert.deepEqual(part.charts[3], bare("cannot-be-shown", 3));
  assert.equal(part.next, null);
});

test("a chart that reads a table says so, and its rows are not in the answer", async () => {
  const { places, tx } = shelf(2, (n) => (n ? LINKED : INLINE));
  const { charts } = await chartPage(tx, places);
  assert.deepEqual(
    charts.map((c) => c.readsTable),
    [false, true],
  );
  assert.deepEqual(Object.keys(charts[1]).sort(), [
    "contentHash",
    "documentId",
    "position",
    "readsTable",
    "revisionId",
    "state",
    "yaml",
  ]);
  assert.equal(charts[1].yaml, LINKED);
  assert.doesNotMatch(charts[1].yaml, /^\s*rows:/m);
});

test("the fingerprint covers every chart, past the limits too, and no order", () => {
  const { places } = shelf(130),
    digest = publishedChartsDigest(places);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(publishedChartsDigest([...places].reverse()), digest);
  for (const change of [
    { revisionId: "other" },
    { contentHash: "other" },
    { state: "already-published" },
  ])
    assert.notEqual(
      publishedChartsDigest(
        places.map((p, n) => (n === 129 ? { ...p, ...change } : p)),
      ),
      digest,
      JSON.stringify(change),
    );
  assert.notEqual(publishedChartsDigest(places.slice(0, 129)), digest);
});

test("the author sees only chart revisions they may read; the approver sees what is published", async () => {
  const id = randomUUID(),
    r = { id: "head", documentId: id, contentHash: "h" };
  const see = async (asApprover, readable) => {
    const asked = [];
    const places = await pinnedCharts(
      {},
      {
        reader: {
          row: async () => ({ id, kind: "chart", headRevisionId: "head" }),
          publication: async () => false,
          revision: async (...given) => {
            asked.push(given);
            return readable;
          },
        },
        look: chartLook({ asApprover }),
        text: `![A](ws/${id})`,
        pins: [{ documentId: id, reference: `ws/${id}` }],
        plan: { own: new Map([[id, { r }]]), pins: new Map() },
      },
    );
    return { places, asked };
  };
  const hidden = await see(true, false);
  // Asked about that revision, not about the chart.
  assert.deepEqual(hidden.asked, [[id, "head"]]);
  assert.equal(hidden.places[0].state, "cannot-be-shown");
  assert.equal(hidden.places[0].revisionId, null);
  assert.equal((await see(true, true)).places[0].state, "published-with-this");
  assert.equal((await see(false, false)).places[0].revisionId, "head");
});

// --- The read over the services -------------------------------------------------------------

test("a document's own charts are the revisions it was submitted with, in the order of its text", async () => {
  const w = world("first", {
    shows: [{ text: INLINE, later: LATER }, { text: LINKED }],
  });
  const answer = value(await w.read());
  assert.deepEqual(
    answer.charts.map(({ position, state, documentId, revisionId, yaml }) => [
      position,
      state,
      documentId,
      revisionId,
      yaml,
    ]),
    w.charts.map(({ d, shown }, n) => [
      n,
      "published-with-this",
      d.id,
      shown,
      n ? LINKED : INLINE,
    ]),
  );
  assert.deepEqual(
    answer.charts.map((c) => c.readsTable),
    [false, true],
  );
  assert.deepEqual(
    [answer.total, answer.next, answer.alongCharts],
    [2, null, 0],
  );
  assert.match(answer.publishedChartsDigest, /^[a-f0-9]{64}$/);
  // Reading locks and writes nothing.
  assert.deepEqual(wrote(w), []);
  assert.ok(!w.calls.includes("documents.lockIds"), w.calls.join(", "));
  const second = value(await w.read({ from: 1 }));
  assert.deepEqual(
    second.charts.map((c) => c.position),
    [1],
  );
  assert.equal(second.publishedChartsDigest, answer.publishedChartsDigest);
});

test("a chart published along is shown as it goes; the charts of a part that is no chart are counted", async () => {
  const library = world("first", { isChart: INLINE, drafted: true });
  const shown = value(await library.read());
  assert.deepEqual(
    shown.charts.map((c) => [c.state, c.documentId, c.revisionId, c.yaml]),
    [
      [
        "published-with-this",
        library.part.id,
        library.part.headRevisionId,
        INLINE,
      ],
    ],
  );
  assert.equal(shown.alongCharts, 0);
  const inside = world("first", { chart: { text: INLINE } });
  const counted = value(await inside.read());
  assert.deepEqual(counted.charts, []);
  assert.equal(counted.alongCharts, 1);
  assert.ok(!JSON.stringify(counted).includes(inside.own.id));
  // And it is in the fingerprint: without the chart there is another one.
  const none = value(await world("first").read());
  assert.equal(none.alongCharts, 0);
  assert.notEqual(none.publishedChartsDigest, counted.publishedChartsDigest);
});

test("whoever may not ask, and whatever is not open, is the same not-found", async () => {
  const refused = async (who, edit = () => {}, over) => {
    const w = world("first", { who, shows: [{ text: INLINE }] });
    edit(w);
    const { error } = await w.read(over);
    assert.equal(error?.code, "not-found", `${who} ${error?.stack}`);
    return answers(error).map(({ requestId: _, ...body }) => body);
  };
  const unknown = await refused("dana", undefined, {
    proposalId: randomUUID(),
  });
  const status = (to) => (w) => (w.proposal.status = to);
  for (const [who, edit] of [
    ["bob"],
    [
      "dana",
      // Approved, with the Public document its approval made.
      (w) => {
        const made = { ...w.whole, id: randomUUID(), folderId: PUBLIC };
        w.facts.documents[made.id] = made;
        w.whole.publishedAs = made.id;
        Object.assign(w.proposal, {
          status: "approved",
          createdDocumentId: made.id,
        });
      },
    ],
    ["dana", status("rejected")],
    ["dana", status("withdrawn")],
    ["dana", status("changes-requested")],
    ["alice", status("changes-requested")],
    // Dana was a reviewer when she read it last.
    [
      "dana",
      (w) => {
        const now = (objectId) =>
          objectId === w.actor.objectId ? "entra-restricted-owner" : objectId;
        for (const grants of Object.values(w.facts.grants))
          for (const { principal } of grants)
            principal.objectId = now(principal.objectId);
        for (const folder of Object.values(w.facts.folders))
          folder.ownerIds = folder.ownerIds.map((id) =>
            id === w.actor.id ? "restricted-owner" : id,
          );
      },
    ],
  ])
    assert.deepEqual(await refused(who, edit), unknown, who);
  for (const over of [{ from: -1 }, { from: 1.5 }, { chartId: randomUUID() }]) {
    const { error } = await world("first").read(over);
    assert.equal(error?.code, "invalid-input", JSON.stringify(over));
  }
});

test("the author reads the charts and gets no fingerprint", async () => {
  const w = world("first", { who: "alice", shows: [{ text: INLINE }] });
  const answer = value(await w.read());
  assert.equal(answer.charts[0].state, "published-with-this");
  assert.equal(answer.charts[0].yaml, INLINE);
  assert.equal(answer.publishedChartsDigest, null);
});

/**
 * A Public document with its own chart, both published, and Alice's proposal from her copy of it,
 * which adds `added(w)` at its end, or is `changed(text)`. The approver's save of a merged text is
 * the content services' own, over the same rows. `publishAgain` publishes the chart as LATER and
 * the document with it, so that the proposal is older than what it changes; `edit(text)` is the
 * document's new text. `warnings` is what a save of the merged text finds in its references.
 */
function suggestion({
  who = "dana",
  front = "",
  added = () => "By Alice.",
  changed = (text, w) => `${text}\n${added(w)}\n`,
} = {}) {
  const w = world("head", { who, shows: [{ text: INLINE }] }),
    { facts, whole, tx } = w,
    [{ d: chart }] = w.charts;
  const contentCompatibility = createContentCompatibility({
    loadEngine: () => assert.fail("A document needs no engine."),
  });
  // What a save reads and no approval does.
  for (const [id, subject] of Object.entries(facts.subjects))
    subject.displayName = id;
  Object.assign(w.members.documents, { publishedAsBase: async () => null });
  tx.documents.publishedAsBase = w.members.documents.publishedAsBase;
  tx.assetUploads = {
    listUsable: async () => [],
    linkedInDocument: async () => [],
    filedInMedia: async () => [],
    byteLengths: async () => ({}),
  };
  tx.documentBlocks = { pinned: async () => [], heads: async () => [] };
  const review = createReviewServices({
    ...w.config,
    contentServices: createContentServices({
      ...w.config,
      contentCompatibility,
    }),
    loadEngine: () => import("../../src/spec/dialect/ws-refs.ts"),
  });
  // As a save pins it: by the chart block.
  const text = `${front}# Whole\n\n::chart-asset{ref=ws/${chart.id}}\n`;
  w.publish(chart);
  whole.headRevisionId = w.revision(whole.id, text, [[chart]]);
  w.publish(whole);
  const base = facts.revisions[whole.headRevisionId],
    lineage = {
      sourceDocumentId: whole.id,
      sourcePublicationId: whole.publicationId,
      sourceRevisionId: base.id,
    },
    copy = w.document({
      ownerId: "alice",
      authorId: "alice",
      folderId: PERSONAL,
      visibility: "private",
      lineage,
    });
  copy.headRevisionId = w.revision(copy.id, changed(text, w), [], {
    actorId: "alice",
    lineage,
    reviewTargetId: whole.id,
    reviewBasePublicationId: whole.publicationId,
    dependencies: base.dependencies.map((pin) => ({
      ...pin,
      authority: {
        type: "publication",
        publicationId: facts.documents[pin.documentId].publicationId,
        targetDocumentId: pin.documentId,
      },
    })),
  });
  const proposal = {
    ...facts.proposals[facts.publications[whole.publicationId].proposalId],
    id: randomUUID(),
    status: "submitted",
    authorId: "alice",
    targetDocumentId: whole.id,
    submittedDocumentId: copy.id,
    submittedRevisionId: copy.headRevisionId,
    expectedPublicationId: whole.publicationId,
  };
  facts.proposals[proposal.id] = proposal;
  return {
    ...w,
    chart,
    read: () =>
      review.proposalCharts({ actor: w.actor, proposalId: proposal.id }),
    publishAgain(edit = (now) => now) {
      chart.headRevisionId = w.revision(chart.id, LATER);
      w.publish(chart);
      whole.headRevisionId = w.revision(whole.id, edit(text), [[chart]]);
      whole.version = "2";
      w.publish(whole);
    },
    async warnings() {
      const context = createServiceContext(w.config),
        sources = createSourceSelection({
          ...w.config,
          context,
          contentCompatibility,
        }),
        { value: merge } = await review.mergePreview({
          actor: w.actor,
          proposalId: proposal.id,
        });
      assert.equal(merge.status, "merged");
      const head = facts.revisions[whole.headRevisionId],
        captured = await sources.capture(tx, {
          actor: w.actor,
          state: await context.authenticate(tx, w.actor),
          completion: { kind: "doc", yamlText: merge.yaml },
          inherited: { f: facts, r: head },
          references: {
            documentId: whole.id,
            folderId: whole.folderId,
            excludePrivate: true,
            parentPins: head.dependencies,
            parentOverrides: [],
            restoredOverrides: [],
            blockTargets: [],
          },
          candidate: null,
        });
      return captured.referenceDiagnostics.map((d) => [
        d.code,
        d.severity,
        d.message,
      ]);
    },
    approve: () =>
      outcome(() =>
        review.approve({
          actor: w.actor,
          proposalId: proposal.id,
          input: {
            submittedRevisionId: proposal.submittedRevisionId,
            expectedPublicationId: proposal.expectedPublicationId,
            comment: "",
          },
          ifMatch: aggregateEtag({
            tenantId: TENANT,
            kind: "proposal",
            id: proposal.id,
            version: proposal.version,
          }),
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
      ),
  };
}
/** An include of the world's part, published as it is, with the number a stored publication has. */
const included = ({ facts, part, publish }, more = "") => {
  publish(part);
  facts.publications[part.publicationId].number = "1";
  return `::include{ref=ws/${part.id}${more}}`;
};
/** What `answer` shows of `w`'s chart. */
const showsChart = (w, answer, state, yaml) =>
  assert.deepEqual(
    answer.charts.map((c) => [c.state, c.documentId, c.yaml]),
    [[state, w.chart.id, yaml]],
  );

test("a suggestion older than the chart's publication is read as it merges: with the newer chart", async () => {
  const w = suggestion();
  const before = await w.read();
  assert.equal(before.charts[0].yaml, INLINE);
  w.publishAgain();
  const after = await w.read();
  showsChart(w, after, "already-published", LATER);
  assert.equal(after.charts[0].revisionId, w.chart.headRevisionId);
  assert.match(after.publishedChartsDigest, /^[a-f0-9]{64}$/);
  assert.notEqual(after.publishedChartsDigest, before.publishedChartsDigest);
  assert.deepEqual(wrote(w), []);
});

test("a merged text that is no valid content for the approver has no fingerprint, as its approval is refused", async () => {
  const unknown = randomUUID(),
    fields = ["a", "b", "c", "d", "e"].map((name) => `${name}: 1\n`).join("");
  for (const [given, edit] of [
    // Alice names a document nobody can read, which no save in Public takes.
    [{ added: () => `::include{ref=ws/${unknown}}` }],
    // Each text is valid, and together they name one field twice.
    [
      {
        front: `---\n${fields}---\n`,
        changed: (text) => text.replace("e: 1\n", "e: 1\nowner: Alice\n"),
      },
      (text) => text.replace("a: 1\n", "a: 1\nowner: Dana\n"),
    ],
  ]) {
    const w = suggestion(given);
    w.publishAgain(edit);
    const answer = await w.read();
    assert.equal(answer.publishedChartsDigest, null);
    // The charts are those of the submitted text, and nothing says why.
    assert.equal(answer.total, 1);
    assert.ok(!JSON.stringify(answer).includes(unknown));
    const { error } = await w.approve();
    assert.equal(error?.code, "merge-conflict", error?.stack);
    assert.deepEqual(wrote(w), []);
  }
});

test("a merged text whose save only warns keeps its fingerprint", async () => {
  // A part of a document that is there, and has no such section.
  const w = suggestion({
    added: (world) => included(world, " section=s-gone"),
  });
  w.publishAgain();
  assert.deepEqual(await w.warnings(), [
    ["ref-missing", "warning", REFERENCE_MESSAGES.sectionMissing],
  ]);
  const answer = await w.read();
  showsChart(w, answer, "already-published", LATER);
  assert.match(answer.publishedChartsDigest, /^[a-f0-9]{64}$/);
});

test("who may review a document and not change it has no fingerprint for a merge, as their approval is refused", async () => {
  // Carol reads Public as everybody does, and the document was handed over to her.
  const w = suggestion({ who: "carol" });
  // A document's own chart has the document's owner.
  for (const d of [w.whole, w.chart]) d.ownerId = w.actor.id;
  // Nothing to merge: her approval saves nothing, and she gets the fingerprint.
  assert.match((await w.read()).publishedChartsDigest, /^[a-f0-9]{64}$/);
  w.publishAgain();
  const answer = await w.read();
  assert.equal(answer.publishedChartsDigest, null);
  assert.equal(answer.total, 1);
  const { error } = await w.approve();
  assert.equal(error?.code, "conflict", error?.stack);
  assert.deepEqual(wrote(w), []);
});

test("a merge that cannot be looked at is an error, never a missing fingerprint", async () => {
  // Every save of a document asks for the pictures it may link, and no read of charts does.
  const asked = (w) =>
      w.calls.filter((call) => call === "assetUploads.listUsable").length,
    unavailable = (who) => {
      const w = suggestion({ who });
      w.publishAgain();
      w.tx.assetUploads.listUsable = async () => {
        throw new StoreError("store-unavailable");
      };
      return w;
    };
  // Alice does not review: the same merge is read for her, and no save of it is asked about.
  const author = unavailable("alice"),
    answer = await author.read();
  showsChart(author, answer, "already-published", LATER);
  assert.equal(answer.publishedChartsDigest, null);
  assert.equal(asked(author), 0);
  // Dana does, and the check of her save is what fails.
  const w = unavailable("dana");
  const { error } = await outcome(w.read);
  assert.equal(error?.code, "store-unavailable", error?.stack);
  assert.equal(asked(w), 1);
});

test("facts a reviewer's save cannot get are an error, never a missing fingerprint", async () => {
  const nameless = (who) => {
    const w = suggestion({ who, added: included });
    w.publishAgain();
    // The save resolves the include, and its document's owner has no name there.
    delete w.facts.subjects[w.part.ownerId].displayName;
    return w;
  };
  // Alice does not review: the same merge is read for her, so no read of it needs the name.
  const author = nameless("alice"),
    answer = await author.read();
  showsChart(author, answer, "already-published", LATER);
  assert.equal(answer.publishedChartsDigest, null);
  const { error } = await outcome(nameless("dana").read);
  assert.equal(error?.code, "policy-unavailable", error?.stack);
});

test("facts the read of a merge cannot get are an error, never the submitted charts", async () => {
  // Before any save is asked about, so for the author too.
  for (const who of ["alice", "dana"]) {
    const w = suggestion({ who }),
      loader = w.config.factsLoader,
      load = loader.load;
    w.publishAgain();
    // The document itself, as the merge is read against it.
    loader.load = async (tx, asked) =>
      asked.action === "document.read" && asked.resource.id === w.whole.id
        ? factFailure()
        : load(tx, asked);
    const { error } = await outcome(w.read);
    assert.equal(error?.code, "policy-unavailable", error?.stack);
    assert.ok(!w.calls.includes("assetUploads.listUsable"));
  }
});

test("a whiteboard: its own charts, a broken one, and what its readers will not see", async () => {
  const unknown = randomUUID();
  let foreign;
  const w = world("first", {
    isChart: INLINE,
    shows: [{ text: INLINE }, { text: INLINE, invalid: true }],
    board: ({ charts, part }) => {
      foreign = part.id;
      return placing([charts[0].id, charts[1].id, part.id, unknown]);
    },
  });
  const { charts, total } = value(await w.read());
  assert.equal(total, 4);
  assert.equal(charts[0].state, "published-with-this");
  assert.equal(charts[0].revisionId, w.charts[0].shown);
  assert.deepEqual(charts[1], bare("cannot-be-shown", 1));
  // Somebody's unpublished library chart, and no document at all: no difference.
  assert.deepEqual(charts[2], bare("not-published", 2));
  assert.deepEqual(charts[3], bare("not-published", 3));
  const sent = JSON.stringify(charts);
  for (const id of [w.charts[1].d.id, foreign, unknown])
    assert.ok(!sent.includes(id));
  // The approval refuses that broken chart, called directly.
  const { error } = await w.run();
  assert.equal(error?.code, "owned-chart-refused", error?.stack);
  assert.deepEqual(wrote(w), []);
});

test("the author is not told how many charts a draft has that they may not read", async () => {
  const along = async (who, drafted, isBoard = false) =>
    value(
      await world("first", {
        who,
        drafted,
        isBoard,
        chart: { text: INLINE },
      }).read(),
    ).alongCharts;
  for (const isBoard of [false, true]) {
    // Dana's draft in Public: Alice names it and may not read it.
    assert.equal(await along("alice", true, isBoard), 0);
    assert.equal(await along("dana", true, isBoard), 1);
    // Her own part, which she may.
    assert.equal(await along("alice", false, isBoard), isBoard ? 0 : 1);
  }
});

test("what becomes of a chart the reader may not read does not change its state", async () => {
  const state = async (given, edit = () => {}) => {
    const w = world("first", { isChart: INLINE, ...given });
    edit(w);
    return value(await w.read()).charts;
  };
  const broken = (w) =>
    Object.assign(w.facts.revisions[w.part.headRevisionId], { valid: false });
  for (const edit of [
    undefined,
    (w) => (w.part.deletedAt = new Date().toISOString()),
    broken,
  ])
    assert.deepEqual(await state({}, edit), [bare("not-published")]);
  // Alice shares it: whoever reads it is told that it is broken.
  assert.deepEqual(await state({ readable: true }), [bare("not-published")]);
  assert.deepEqual(await state({ readable: true }, broken), [
    bare("cannot-be-shown"),
  ]);
});

test("a document published in place: its own chart in the Trash cannot be shown, and of another's nothing is told", async () => {
  const state = async (edit = () => {}) => {
    const w = world("head", { shows: [{ text: INLINE }] }),
      [{ d: chart, shown }] = w.charts,
      id = randomUUID();
    w.facts.proposals[id] = {
      ...Object.values(w.facts.proposals)[0],
      id,
      targetDocumentId: w.whole.id,
      targetFolderId: null,
      status: "submitted",
      submittedDocumentId: w.whole.id,
      submittedRevisionId: w.whole.headRevisionId,
      expectedPublicationId: null,
      createdDocumentId: null,
      createdRevisionId: null,
      version: "1",
      displayMetadata: { status: "recorded", title: "A" },
      authorId: "dana",
    };
    edit(w, chart, shown);
    const { charts } = await w.review.proposalCharts({
      actor: w.actor,
      proposalId: id,
    });
    return charts.map((c) => c.state);
  };
  const trashed = (chart) => (chart.deletedAt = new Date().toISOString());
  assert.deepEqual(await state(), ["published-with-this"]);
  assert.deepEqual(await state((w, chart) => trashed(chart)), [
    "cannot-be-shown",
  ]);
  // A chart of the library, and one of a document that is not published here.
  for (const parent of [null, randomUUID()])
    assert.deepEqual(
      await state((w, chart) => {
        chart.parentDocumentId = parent;
        trashed(chart);
      }),
      ["not-published"],
    );
  // The chart of a part that is published along, which pins it as well.
  assert.deepEqual(
    await state((w, chart, shown) => {
      const { revisions } = w.facts;
      chart.parentDocumentId = w.part.id;
      revisions[w.part.headRevisionId].dependencies.push(
        revisions[w.whole.headRevisionId].dependencies.find(
          (pin) => pin.revisionId === shown,
        ),
      );
      trashed(chart);
    }),
    ["not-published"],
  );
});

test("a chart whose Public copy moved away since refuses the approval and is not shown as it was", async () => {
  const id = randomUUID(),
    row = { id, kind: "chart", headRevisionId: "head" },
    reader = {
      row: async () => row,
      publication: async () => true,
      revision: async () => true,
    },
    look = chartLook();
  look.chart({ chartId: id, r: null, reason: "moved-since" });
  const pin = {
    documentId: id,
    reference: `ws/${id}`,
    revisionId: "head",
    contentHash: "h",
    authority: { type: "publication", publicationId: "p" },
  };
  const nothing = {
    documentId: id,
    state: "cannot-be-shown",
    revisionId: null,
    contentHash: null,
    publicationId: null,
  };
  assert.deepEqual(
    await pinnedCharts(
      {},
      {
        reader,
        look,
        text: `![A](ws/${id})`,
        pins: [pin],
        plan: { own: new Map(), pins: new Map() },
      },
    ),
    [nothing],
  );
  assert.deepEqual(
    await placedCharts(
      {},
      { reader, look, text: boardText(id), own: new Set([id]) },
    ),
    [nothing],
  );
});

test("a part that changes while it is looked at is left out, and the rest is answered", async () => {
  // Each change lands between the read that takes the part along and the next one of it.
  const huge = `${INLINE}# ${"x".repeat(3 * 1024 * 1024)}\n`;
  for (const [given, change] of [
    [{}, (w) => (w.part.deletedAt = new Date().toISOString())],
    [{ drafted: true, isChart: INLINE }, (w) => w.savePart(huge)],
  ]) {
    const w = world("first", { shows: [{ text: INLINE }], ...given }),
      { area, get } = {
        ...w.members.folderPublications,
        ...w.members.revisions,
      };
    let changed = false;
    const once = () => {
      if (changed) return;
      changed = true;
      change(w);
    };
    if (given.drafted)
      w.members.revisions.get = async (id) => {
        const r = await get(id);
        if (id === w.part.headRevisionId) once();
        return r;
      };
    else
      w.members.folderPublications.area = async (id) => {
        once();
        return area(id);
      };
    const answer = value(await w.read());
    assert.equal(changed, true);
    const [own] = answer.charts.filter(
      (c) => c.documentId === w.charts[0].d.id,
    );
    assert.equal(own.state, "published-with-this");
    assert.ok(!answer.charts.some((c) => c.documentId === w.part.id));
  }
});

// --- The fingerprint at the approval --------------------------------------------------------

test("an approval goes on with the fingerprint of what it publishes, and without one", async () => {
  for (const given of [
    { isChart: INLINE, drafted: true },
    { shows: [{ text: INLINE }] },
    { chart: { text: INLINE } },
  ]) {
    const w = world("first", given);
    const { publishedChartsDigest: digest } = value(await w.read());
    assert.deepEqual(wrote(w), []);
    for (const input of [{}, { publishedChartsDigest: digest }]) {
      const again = world("first", given);
      // The same rows under the same IDs.
      const { error } = await (Object.keys(input).length ? w : again).run(
        input,
      );
      assert.notEqual(error?.code, "conflict", error?.stack);
      assert.notDeepEqual(
        wrote(Object.keys(input).length ? w : again),
        [],
        error?.stack,
      );
    }
  }
});

test("a chart that changed since it was shown is a conflict before anything is written", async () => {
  for (const [given, change] of [
    [{ isChart: INLINE, drafted: true }, (w) => w.savePart(LATER)],
    [{ chart: { text: INLINE } }, (w) => w.hide()],
  ]) {
    const w = world("first", given);
    w.hide = () => {
      w.own.deletedAt = new Date().toISOString();
    };
    const { publishedChartsDigest: digest } = value(await w.read());
    change(w);
    const { error } = await w.run({ publishedChartsDigest: digest });
    assert.equal(error?.code, "conflict", error?.stack);
    assert.deepEqual(wrote(w), []);
    for (const body of answers(error, approvalError))
      assert.equal(body.code, "conflict");
  }
  const w = world("first", { shows: [{ text: INLINE }] });
  const { error } = await w.run({ publishedChartsDigest: "0".repeat(64) });
  assert.equal(error?.code, "conflict");
  assert.deepEqual(wrote(w), []);
});

test("a chart that changes just before it is locked is seen", async () => {
  // The chart of a board that goes along: nothing pins it, so only the comparison locks it. The
  // approval's first lock, which has the submitted document too, takes everything in this world.
  const w = world("first", {
    isBoard: true,
    drafted: true,
    chart: { text: INLINE },
  });
  const { publishedChartsDigest: digest } = value(await w.read());
  let saved = false;
  w.hooks.locked = (ids) => {
    if (saved || ids.includes(w.whole.id) || !ids.includes(w.own.id)) return;
    saved = true;
    w.saveChart(LATER);
  };
  const { error } = await w.run({ publishedChartsDigest: digest });
  assert.equal(saved, true);
  assert.equal(error?.code, "conflict", error?.stack);
  assert.deepEqual(wrote(w), []);
});

// --- A linked chart: what the readers' live view draws ---------------------------------------

/** `deps`, each pinned as the publication its document has now. */
const asPublished = (facts, deps) =>
  deps.map((pin) => ({
    ...pin,
    authority: {
      type: "publication",
      publicationId: facts.documents[pin.documentId].publicationId,
      targetDocumentId: pin.documentId,
    },
  }));
/**
 * A `first` world whose proposed document shows a published library chart of Dana's in Public,
 * pinned as that publication. `republish` publishes the chart as `text`. `drawn` is what
 * `w.actor` is answered for that chart by the references read of a Public document with the same
 * text and pins: the readers' own live view.
 */
function linking({ who = "dana", drafted = false, way = "first" } = {}) {
  const w = world(way, { who, drafted }),
    { facts, whole } = w,
    inPublic = { ownerId: "dana", authorId: "dana", folderId: PUBLIC },
    chart = w.document({ ...inPublic, kind: "chart" }),
    save = (text) => {
      chart.headRevisionId = w.revision(chart.id, text, [], {
        contentHash: hashBytes(Buffer.from(text)),
      });
    },
    republish = (text) => {
      save(text);
      return w.publish(chart);
    };
  const pinned = republish(INLINE),
    text = `# Whole\n\n::chart-asset{ref=ws/${chart.id}}\n`,
    shows = (d) => {
      d.headRevisionId = w.revision(d.id, text, [[chart]]);
      const r = facts.revisions[d.headRevisionId];
      r.dependencies = asPublished(facts, r.dependencies);
    };
  shows(whole);
  w.proposal.submittedRevisionId = whole.headRevisionId;
  const page = w.document(inPublic);
  shows(page);
  w.publish(page);
  const resolution = createDocumentResolution(w.config);
  return {
    ...w,
    chart,
    pinned,
    save,
    republish,
    /** Whether `w.actor` may read publication `id`, as every read of its content asks. */
    async opens(id) {
      const context = createServiceContext(w.config),
        resource = { kind: "publication", id },
        { error } = await outcome(async () => {
          const state = await context.authenticate(w.tx, w.actor),
            read = [w.actor, state.now, "publication.read", resource];
          context.decide(
            await context.load(
              w.tx,
              w.actor,
              state,
              "publication.read",
              resource,
            ),
            ...read,
          );
        });
      if (error) assert.equal(error.code, "not-found", error.stack);
      return !error;
    },
    async drawn() {
      const { embeds } = await resolution.publicationReferences({
        actor: w.actor,
        publicationId: page.publicationId,
      });
      assert.equal(embeds.length, 1);
      return embeds[0];
    },
  };
}

test("a linked chart published again after it was shown is a conflict before anything is written", async () => {
  const w = linking();
  const before = value(await w.read());
  assert.equal(before.charts[0].yaml, INLINE);
  w.republish(LATER);
  const { error } = await w.run({
    publishedChartsDigest: before.publishedChartsDigest,
  });
  assert.equal(error?.code, "conflict", error?.stack);
  assert.deepEqual(wrote(w), []);
  // Looked at again, it is another chart with another fingerprint, and that one goes on.
  const again = value(await w.read());
  assert.equal(again.charts[0].yaml, LATER);
  assert.notEqual(again.publishedChartsDigest, before.publishedChartsDigest);
  const { error: later } = await w.run({
    publishedChartsDigest: again.publishedChartsDigest,
  });
  assert.notEqual(later?.code, "conflict", later?.stack);
  assert.ok(wrote(w).length > 0, later?.stack);
});

test("a linked chart published again just before the comparison locks it is seen", async () => {
  const w = linking();
  const { publishedChartsDigest: digest } = value(await w.read());
  let published = false;
  w.hooks.locked = (ids) => {
    // The comparison locks the charts alone, the approval's first lock the document too.
    if (published || ids.includes(w.whole.id) || !ids.includes(w.chart.id))
      return;
    published = true;
    w.republish(LATER);
  };
  const { error } = await w.run({ publishedChartsDigest: digest });
  assert.equal(published, true);
  assert.equal(error?.code, "conflict", error?.stack);
  assert.deepEqual(wrote(w), []);
});

test("a linked chart published again before the review is shown as its readers will get it", async () => {
  const w = linking();
  const current = w.republish(LATER);
  assert.notEqual(current, w.pinned);
  const {
    charts: [chart],
  } = value(await w.read());
  assert.equal(chart.state, "already-published");
  assert.equal(chart.documentId, w.chart.id);
  assert.equal(chart.revisionId, w.chart.headRevisionId);
  assert.equal(
    chart.contentHash,
    w.facts.revisions[w.chart.headRevisionId].contentHash,
  );
  assert.equal(chart.yaml, LATER);
});

test("a linked chart nobody changed has the same fingerprint twice, and the approval goes on", async () => {
  const w = linking();
  const first = value(await w.read()),
    second = value(await w.read());
  assert.equal(first.charts[0].state, "already-published");
  assert.match(first.publishedChartsDigest, /^[a-f0-9]{64}$/);
  assert.equal(second.publishedChartsDigest, first.publishedChartsDigest);
  const { error } = await w.run({
    publishedChartsDigest: second.publishedChartsDigest,
  });
  assert.notEqual(error?.code, "conflict", error?.stack);
  assert.ok(wrote(w).length > 0, error?.stack);
});

test("a linked chart is shown to the reviewer exactly as the readers' live view answers", async () => {
  const shownAs = {
    published: "already-published",
    // Readers are told its status and drawn a placeholder: its text is refused to them.
    withdrawn: "cannot-be-shown",
    restricted: "cannot-be-shown",
  };
  for (const [name, edit, status, text] of [
    ["published again", () => {}, "published", LATER],
    [
      "in the Trash",
      (w) => (w.chart.deletedAt = new Date().toISOString()),
      "withdrawn",
      null,
    ],
    [
      "no longer published",
      (w) => (w.chart.publicationId = null),
      "restricted",
      null,
    ],
    [
      "moved out of Public",
      (w) => (w.chart.folderId = PERSONAL),
      "restricted",
      null,
    ],
  ]) {
    const w = linking();
    w.republish(LATER);
    edit(w);
    const drawn = await w.drawn(),
      [chart] = value(await w.read()).charts;
    assert.equal(drawn.status, status, name);
    assert.equal(chart.state, shownAs[status], name);
    // The references say what stands there; its content is a read of its own.
    if (drawn.target)
      assert.equal(
        await w.opens(drawn.target.publicationId),
        chart.state === "already-published",
        name,
      );
    assert.equal(drawn.target == null, status === "restricted", name);
    // What may not be shown names nothing: no ID, no title, no text.
    if (text === null) {
      assert.deepEqual(chart, bare("cannot-be-shown"), name);
      continue;
    }
    assert.equal(chart.revisionId, drawn.target.revisionId, name);
    assert.equal(chart.yaml, text, name);
  }
});

test("a linked chart whose new publication the reviewer may not open does not stop the approval", async () => {
  const w = linking();
  w.republish(LATER);
  w.chart.folderId = PERSONAL;
  const answer = value(await w.read());
  assert.deepEqual(answer.charts, [bare("cannot-be-shown")]);
  const { error } = await w.run({
    publishedChartsDigest: answer.publishedChartsDigest,
  });
  assert.notEqual(error?.code, "conflict", error?.stack);
  assert.ok(wrote(w).length > 0, error?.stack);
});

test("a linked chart this approval publishes again, with a part that pins its draft, is shown as the new version", async () => {
  const w = linking({ drafted: true }),
    { facts, whole, part, chart } = w,
    published = chart.headRevisionId;
  w.save(LATER);
  // The part is a draft in Public that shows the chart's newer draft: both go along.
  part.headRevisionId = w.revision(
    part.id,
    `# Part\n\n![Chart](ws/${chart.id})\n`,
    [[chart]],
  );
  whole.headRevisionId = w.revision(
    whole.id,
    `# Whole\n\n::chart-asset{ref=ws/${chart.id}}\n\n[Part](ws/${part.id})\n`,
    [[chart, published], [part]],
  );
  const r = facts.revisions[whole.headRevisionId];
  r.dependencies = [
    ...asPublished(facts, r.dependencies.slice(0, 1)),
    ...r.dependencies.slice(1),
  ];
  w.proposal.submittedRevisionId = whole.headRevisionId;
  const answer = value(await w.read()),
    { contentHash } = facts.revisions[chart.headRevisionId];
  assert.equal(answer.total, 1);
  assert.equal(answer.alongCharts, 0);
  const [shown] = answer.charts;
  assert.equal(shown.state, "published-with-this");
  assert.equal(shown.documentId, chart.id);
  assert.equal(shown.revisionId, chart.headRevisionId);
  assert.equal(shown.yaml, LATER);
  assert.equal(
    answer.publishedChartsDigest,
    publishedChartsDigest([
      {
        documentId: chart.id,
        revisionId: chart.headRevisionId,
        contentHash,
        state: "published-with-this",
      },
    ]),
  );
  const { error } = await w.run({
    publishedChartsDigest: answer.publishedChartsDigest,
  });
  assert.notEqual(error?.code, "conflict", error?.stack);
  assert.ok(wrote(w).length > 0, error?.stack);
});

/**
 * Alice's guide P0 is public as P. P's own chart C got its first revision from P0's chart C0, which
 * has a newer text now, and P0 shows that one. The proposed document links P0 and, with `shows`,
 * places C, pinned as published: approving it updates P along and gives C the text of C0. `save`
 * saves C0, and P0 with it, once more. With `draft`, C is pinned as a draft, before or after the
 * link to P0 (`last`); pins are read in the order of their references.
 */
function delivering({ who, shows = true, draft = false, last = false } = {}) {
  const w = linking({ who, way: "again" }),
    { facts, whole, part: guide, chart } = w,
    page = facts.documents[guide.publishedAs],
    { folderId, ownerId, authorId } = guide;
  // No chart here was made by the conversion.
  w.tx.chartConversions = { chart: async () => null };
  Object.assign(chart, {
    parentDocumentId: page.id,
    ownerId: page.ownerId,
    authorId: page.authorId,
  });
  const source = w.document({
      kind: "chart",
      parentDocumentId: guide.id,
      publishedAs: chart.id,
      folderId,
      ownerId,
      authorId,
    }),
    save = (text) => {
      source.headRevisionId = w.revision(source.id, text, [], {
        contentHash: hashBytes(Buffer.from(text)),
      });
      guide.headRevisionId = w.revision(
        guide.id,
        `# Part\n\n![Chart](ws/${source.id})\n`,
        [[source]],
        {
          reviewTargetId: page.id,
          reviewBasePublicationId: page.publicationId,
        },
      );
    };
  save(LATER);
  // The link comes first: the place is where the text names C.
  whole.headRevisionId = w.revision(
    whole.id,
    `# Whole\n\n[Part](ws/${guide.id})\n${shows ? `\n::chart-asset{ref=ws/${chart.id}}\n` : ""}`,
    shows ? (last ? [[guide], [chart]] : [[chart], [guide]]) : [[guide]],
  );
  if (shows && !draft) {
    const r = facts.revisions[whole.headRevisionId];
    r.dependencies = [
      ...asPublished(facts, r.dependencies.slice(0, 1)),
      ...r.dependencies.slice(1),
    ];
  }
  w.proposal.submittedRevisionId = whole.headRevisionId;
  return { ...w, source, save };
}
/** The fingerprint of one chart `documentId` that is published as the head of `source`. */
const digestOf = ({ facts }, documentId, source) =>
  publishedChartsDigest([
    {
      documentId,
      revisionId: source.headRevisionId,
      contentHash: facts.revisions[source.headRevisionId].contentHash,
      state: "published-with-this",
    },
  ]);

test("a linked chart this approval publishes again from the chart of a copy is shown once, as the new version", async () => {
  const w = delivering(),
    { chart, source } = w,
    answer = value(await w.read());
  assert.deepEqual(
    [answer.total, answer.charts.length, answer.alongCharts],
    [1, 1, 0],
  );
  const [shown] = answer.charts;
  assert.equal(shown.state, "published-with-this");
  // The page finds its place by the ID the text names.
  assert.equal(shown.documentId, chart.id);
  assert.equal(shown.revisionId, source.headRevisionId);
  assert.equal(shown.yaml, LATER);
  assert.equal(
    answer.publishedChartsDigest,
    digestOf(w, chart.id, source),
    "the fingerprint holds that one chart once",
  );
  // The chart of the copy changes after it was shown.
  w.save(`${LATER}# Later still\n`);
  const { error } = await w.run({
    publishedChartsDigest: answer.publishedChartsDigest,
  });
  assert.equal(error?.code, "conflict", error?.stack);
  assert.deepEqual(wrote(w), []);
  const again = value(await w.read());
  assert.equal(again.charts[0].yaml, `${LATER}# Later still\n`);
  assert.equal(again.publishedChartsDigest, digestOf(w, chart.id, source));
  assert.notEqual(again.publishedChartsDigest, answer.publishedChartsDigest);
  const { error: later } = await w.run({
    publishedChartsDigest: again.publishedChartsDigest,
  });
  assert.notEqual(later?.code, "conflict", later?.stack);
  assert.ok(wrote(w).length > 0, later?.stack);
});

test("a chart published again from the chart of a copy, and not shown, is counted once", async () => {
  const w = delivering({ shows: false }),
    answer = value(await w.read());
  assert.deepEqual([answer.total, answer.alongCharts], [0, 1]);
  assert.equal(
    answer.publishedChartsDigest,
    digestOf(w, w.source.id, w.source),
  );
});

// --- A linked chart pinned as a draft --------------------------------------------------------

/** What `w` answers for the one chart its text names, which is published with it from `source`. */
async function goesAs(w, { chart, source, text = LATER }) {
  const answer = value(await w.read()),
    [shown] = answer.charts;
  assert.deepEqual([answer.total, answer.alongCharts], [1, 0]);
  assert.equal(shown.state, "published-with-this");
  assert.equal(shown.documentId, chart.id);
  assert.equal(shown.revisionId, source.headRevisionId);
  assert.equal(shown.yaml, text);
  assert.equal(answer.publishedChartsDigest, digestOf(w, chart.id, source));
  return answer;
}

test("a chart pinned as a draft that this approval publishes for the first time is shown as it goes", async () => {
  // As the conversion of an old chart leaves it: C is there, linked, and not published yet.
  const w = delivering({ draft: true, last: true });
  w.chart.publicationId = null;
  const before = await goesAs(w, w);
  w.save(`${LATER}# Later still\n`);
  const after = await goesAs(w, { ...w, text: `${LATER}# Later still\n` });
  assert.notEqual(after.publishedChartsDigest, before.publishedChartsDigest);
  const { error } = await w.run({
    publishedChartsDigest: before.publishedChartsDigest,
  });
  assert.equal(error?.code, "conflict", error?.stack);
  assert.deepEqual(wrote(w), []);
});

test("a chart pinned as a draft and published since is shown as the version the chart of a copy gives it", async () => {
  for (const last of [true, false]) {
    const w = delivering({ draft: true, last });
    await goesAs(w, w);
    w.save(`${LATER}# Later still\n`);
    await goesAs(w, { ...w, text: `${LATER}# Later still\n` });
  }
});

/**
 * A document that links a draft of Dana's in Public and names that draft's own chart, pinned as a
 * draft, after the link or (`last` false) before it. Neither was published yet.
 */
function beside({ last }) {
  const w = world("first", { drafted: true, chart: { text: LATER } }),
    { whole, part, own } = w;
  whole.headRevisionId = w.revision(
    whole.id,
    `# Whole\n\n[Part](ws/${part.id})\n\n::chart-asset{ref=ws/${own.id}}\n`,
    last ? [[part], [own]] : [[own], [part]],
  );
  w.proposal.submittedRevisionId = whole.headRevisionId;
  return { ...w, chart: own, source: own };
}

test("a part's own chart that is pinned as a draft is shown as it goes with that part", async () => {
  // The order of the pins says whether the approval is refused (`dependency-unpublished` where it
  // reads the chart's first), never which version it would publish.
  for (const last of [true, false]) {
    const w = beside({ last });
    await goesAs(w, w);
  }
});

/**
 * A `linking` world whose document pins the library chart as a draft, in the revision that is
 * published, and then names a part of Dana's in Public that shows the chart's newer draft.
 */
function drafting() {
  const w = linking({ drafted: true }),
    { facts, whole, part, chart } = w,
    pinned = chart.headRevisionId;
  w.save(LATER);
  const again = () => {
    part.headRevisionId = w.revision(
      part.id,
      `# Part\n\n![Chart](ws/${chart.id})\n`,
      [[chart]],
    );
    whole.headRevisionId = w.revision(
      whole.id,
      `# Whole\n\n::chart-asset{ref=ws/${chart.id}}\n\n[Part](ws/${part.id})\n`,
      [[chart, pinned], [part]],
    );
    w.proposal.submittedRevisionId = whole.headRevisionId;
  };
  again();
  assert.equal(
    facts.publications[chart.publicationId].revisionId,
    pinned,
    "the draft pin is what is published now",
  );
  return { ...w, again };
}

test("a library chart pinned as a draft is shown as the version another part publishes, as its readers' live view draws it", async () => {
  const w = drafting(),
    { chart } = w,
    before = await goesAs(w, { chart, source: chart });
  w.save(`${LATER}# Later still\n`);
  w.again();
  const text = `${LATER}# Later still\n`,
    after = await goesAs(w, { chart, source: chart, text });
  assert.notEqual(after.publishedChartsDigest, before.publishedChartsDigest);
  // Once that version is published, this is the content the live view names and reads.
  w.publish(chart);
  const drawn = await w.drawn(),
    { revisionId } = w.facts.publications[drawn.target.publicationId];
  assert.equal(drawn.status, "published");
  assert.equal(await w.opens(drawn.target.publicationId), true);
  assert.equal(revisionId, after.charts[0].revisionId);
  assert.equal(w.facts.revisions[revisionId].yaml, after.charts[0].yaml);
});

test("a chart pinned as a draft that this approval does not publish is answered as before", async () => {
  const state = async (edit) => {
    const w = linking(),
      r = w.facts.revisions[w.whole.headRevisionId];
    for (const pin of r.dependencies) pin.authority = { type: "direct" };
    edit(w);
    const answer = value(await w.read());
    assert.equal(answer.alongCharts, 0);
    return [answer.charts, w];
  };
  // A chart of another Public document, which does not go along.
  const inside = (w) =>
    (w.chart.parentDocumentId = w.document({
      ownerId: "dana",
      authorId: "dana",
      folderId: PUBLIC,
    }).id);
  // Published, also where a draft of another document's chart is on top of it.
  for (const edit of [() => {}, (w) => (inside(w), w.save(LATER))]) {
    const [[shown], w] = await state(edit);
    assert.equal(shown.state, "already-published");
    assert.equal(shown.documentId, w.chart.id);
    assert.equal(
      shown.revisionId,
      w.facts.publications[w.chart.publicationId].revisionId,
    );
    assert.equal(shown.yaml, INLINE);
  }
  for (const edit of [
    (w) => (inside(w), (w.chart.publicationId = null)),
    (w) => (w.chart.deletedAt = new Date().toISOString()),
  ])
    assert.deepEqual((await state(edit))[0], [bare("not-published")]);
});

test("a chart of a copy that a text names itself is not published, though its text goes into another chart", async () => {
  // `first`: the copy's chart becomes a new one; else the next revision of the one that is there.
  for (const first of [true, false]) {
    const w = delivering({ shows: false }),
      { whole, source, part: guide } = w;
    if (first) source.publishedAs = null;
    whole.headRevisionId = w.revision(
      whole.id,
      `# Whole\n\n[Part](ws/${guide.id})\n\n::chart-asset{ref=ws/${source.id}}\n`,
      [[guide], [source]],
    );
    w.proposal.submittedRevisionId = whole.headRevisionId;
    assert.deepEqual(value(await w.read()).charts, [bare("not-published")]);
  }
});

test("a chart of a draft copied along that a text names itself is not published, though the copy gets its text", async () => {
  // The draft was never published: this approval makes its Public copy, with a new chart.
  const w = world("first", { chart: { text: LATER } }),
    { whole, part, own } = w;
  assert.deepEqual([part.publishedAs, own.publishedAs], [null, null]);
  // Not named, it is one chart along: its text goes to Public with the copy.
  assert.equal(value(await w.read()).alongCharts, 1);
  for (const last of [true, false]) {
    whole.headRevisionId = w.revision(
      whole.id,
      `# Whole\n\n[Part](ws/${part.id})\n\n::chart-asset{ref=ws/${own.id}}\n`,
      last ? [[part], [own]] : [[own], [part]],
    );
    w.proposal.submittedRevisionId = whole.headRevisionId;
    assert.deepEqual(value(await w.read()).charts, [bare("not-published")]);
  }
});

test("a chart published with this approval is not told to an author who may not read it, pinned as a draft too", async () => {
  const [id, source] = [randomUUID(), randomUUID()],
    see = async (from, next, readable) => {
      const look = chartLook({ asApprover: true }),
        reference = `ws/${id}`,
        reader = {
          row: async (asked) => ({ id: asked, kind: "chart" }),
          publication: async () => true,
          live: async () => assert.fail("A draft pin has no live view."),
          revision: async (...given) => {
            assert.deepEqual(given, [from, "new"]);
            return readable;
          },
        };
      look.chart({
        chartId: from,
        r: { id: "new", documentId: from, contentHash: "h2" },
        ...(from === id ? {} : { copy: true, into: id }),
      });
      const places = await pinnedCharts(
        {},
        {
          reader,
          look,
          text: reference,
          pins: [
            {
              documentId: id,
              reference,
              revisionId: "old",
              contentHash: "h1",
              authority: { type: "direct" },
            },
          ],
          plan: {
            own: new Map(),
            pins: new Map(next ? [[reference, next]] : []),
          },
          kind: "doc",
        },
      );
      assert.deepEqual(await chartsAlong(places, { reader, look }), []);
      return (
        await chartPage(
          {
            revisions: {
              get: async () => ({ sourceBytes: Buffer.from(LATER) }),
            },
          },
          places,
        )
      ).charts;
    },
    current = {
      documentId: id,
      revisionId: "old",
      contentHash: "h1",
      authority: {
        type: "publication",
        publicationId: "p1",
        targetDocumentId: id,
      },
    };
  for (const from of [id, source])
    for (const next of [null, current]) {
      assert.deepEqual(await see(from, next, false), [bare("cannot-be-shown")]);
      const [shown] = await see(from, next, true);
      assert.deepEqual(
        [shown.state, shown.documentId, shown.yaml],
        ["published-with-this", id, LATER],
      );
    }
});

test("the author sees a chart published again from another chart only where they may read that one", async () => {
  const [target, source] = [randomUUID(), randomUUID()],
    r = { id: "new", documentId: source, contentHash: "h2" },
    see = async (asApprover, readable) => {
      const asked = [],
        look = chartLook({ asApprover }),
        reader = {
          row: async (id) => ({ id, kind: "chart" }),
          // The publication that is there now is open to them.
          publication: async () => true,
          live: async () => assert.fail("It is published with this approval."),
          revision: async (...given) => {
            asked.push(given);
            return readable;
          },
        };
      look.chart({ chartId: source, documentId: target, into: target, r });
      const places = await pinnedCharts(
        {},
        {
          reader,
          look,
          text: `ws/${target}`,
          pins: [
            {
              documentId: target,
              reference: `ws/${target}`,
              revisionId: "old",
              contentHash: "h1",
              authority: {
                type: "publication",
                publicationId: "p1",
                targetDocumentId: target,
              },
            },
          ],
          plan: { own: new Map(), pins: new Map() },
          kind: "doc",
        },
      );
      return {
        place: places[0],
        asked,
        along: await chartsAlong(places, { reader, look }),
      };
    };
  const hidden = await see(true, false);
  assert.deepEqual(hidden.asked[0], [source, "new"]);
  assert.deepEqual(hidden.place, {
    documentId: target,
    state: "cannot-be-shown",
    revisionId: null,
    contentHash: null,
    publicationId: null,
  });
  assert.deepEqual(hidden.along, []);
  const { charts } = await chartPage({}, [hidden.place]);
  assert.deepEqual(charts, [bare("cannot-be-shown")]);
  for (const [asApprover, readable] of [
    [true, true],
    [false, false],
  ]) {
    const { place, along } = await see(asApprover, readable);
    assert.equal(place.state, "published-with-this");
    assert.deepEqual([place.documentId, place.revisionId], [target, "new"]);
    assert.deepEqual(along, []);
  }
});

test("a whiteboard that places a chart of another document shows it once, as it is published now", async () => {
  let placed;
  const w = world("first", {
      board: () => placing([(placed = randomUUID())]),
    }),
    page = w.document({ folderId: PUBLIC }),
    guide = w.document({ publishedAs: page.id }),
    inside = (d, over) =>
      w.document({
        kind: "chart",
        parentDocumentId: d.id,
        folderId: d.folderId,
        ...over,
      });
  page.headRevisionId = w.revision(page.id, "# Page\n");
  w.publish(page);
  const chart = inside(page);
  delete w.facts.documents[chart.id];
  w.facts.documents[placed] = Object.assign(chart, { id: placed });
  chart.headRevisionId = w.revision(chart.id, INLINE);
  w.publish(chart);
  const source = inside(guide, { publishedAs: chart.id });
  source.headRevisionId = w.revision(source.id, LATER);
  guide.headRevisionId = w.revision(guide.id, "# Page\n", [[source]]);
  const answer = value(await w.read());
  assert.deepEqual([answer.total, answer.alongCharts], [1, 0]);
  const [shown] = answer.charts;
  assert.equal(shown.state, "already-published");
  assert.equal(shown.documentId, chart.id);
  assert.equal(shown.yaml, INLINE);
});

test("only a linked chart of a kind whose references are followed is shown as it is now", async () => {
  const [id, parent] = [randomUUID(), randomUUID()],
    pin = {
      documentId: id,
      reference: `ws/${id}`,
      revisionId: "pinned",
      contentHash: "h1",
      authority: {
        type: "publication",
        publicationId: "p1",
        targetDocumentId: id,
      },
    },
    shown = async (
      kind,
      { selfIds = [], parentDocumentId = null, documentId = id } = {},
    ) => {
      const [place] = await pinnedCharts(
        {},
        {
          reader: {
            // The chart's own row says whose it is, a suggested copy's does not.
            row: async (asked) => ({
              id: asked,
              kind: "chart",
              parentDocumentId: asked === id ? parentDocumentId : null,
            }),
            publication: async () => true,
            revision: async () => true,
            live: async () => ({
              status: "published",
              target: { revisionId: "current", publicationId: "p2" },
              source: { revision: { contentHash: "h2" } },
            }),
          },
          look: chartLook(),
          text: `ws/${id}`,
          pins: [{ ...pin, documentId }],
          plan: { own: new Map(), pins: new Map() },
          kind,
          selfIds,
        },
      );
      if (place.revisionId === "current") assert.equal(place.documentId, id);
      return [place.revisionId, place.contentHash, place.publicationId];
    };
  for (const kind of ["doc", "story", "project", "product"])
    assert.deepEqual(await shown(kind), ["current", "h2", "p2"], kind);
  // A diagram is drawn with the exact revisions it was published with.
  for (const kind of ["diagram", "component"])
    assert.deepEqual(await shown(kind), ["pinned", "h1", "p1"], kind);
  // A chart of the document itself goes with the document.
  assert.deepEqual(
    await shown("doc", { selfIds: [parent], parentDocumentId: parent }),
    ["pinned", "h1", "p1"],
  );
  // Its published revision may be of the copy it was suggested from.
  const documentId = randomUUID();
  assert.deepEqual(await shown("doc", { documentId }), ["current", "h2", "p2"]);
  assert.deepEqual(
    await shown("doc", {
      documentId,
      selfIds: [parent],
      parentDocumentId: parent,
    }),
    ["pinned", "h1", "p1"],
  );
  // One of any other document is linked.
  assert.deepEqual(
    await shown("doc", { selfIds: [randomUUID()], parentDocumentId: parent }),
    ["current", "h2", "p2"],
  );
});

test("a folder publication's document shows a linked chart as it is published now", async () => {
  const w = world("head", { isChart: INLINE }),
    { facts, part } = w;
  w.publish(part);
  const batch = laterBatch(w),
    r = facts.revisions[batch.source.headRevisionId];
  batch.pub.status = "submitted";
  r.dependencies = asPublished(facts, r.dependencies);
  const ask = async () =>
    value(await batch.ask(w.actor, { documentId: batch.source.id })).charts;
  const [before] = await ask();
  assert.equal(before.state, "already-published");
  assert.equal(before.yaml, INLINE);
  w.savePart(LATER);
  // A draft is no publication.
  assert.deepEqual(await ask(), [before]);
  w.publish(part);
  const [after] = await ask();
  assert.equal(after.state, "already-published");
  assert.equal(after.revisionId, part.headRevisionId);
  assert.equal(after.yaml, LATER);
});

// --- A folder publication -------------------------------------------------------------------

test("a folder publication's document is read under the publication's own right, while it is submitted", async () => {
  const open = (who, edit = () => {}) => {
    const w = world("head", { who, isChart: INLINE }),
      batch = laterBatch(w);
    batch.pub.status = "submitted";
    edit(batch);
    return {
      w,
      read: (documentId = batch.source.id) =>
        batch.ask(w.actor, { documentId }),
    };
  };
  const dana = open("dana"),
    answer = value(await dana.read());
  assert.deepEqual(
    answer.charts.map((c) => [c.state, c.documentId, c.revisionId, c.yaml]),
    [
      [
        "published-with-this",
        dana.w.part.id,
        dana.w.part.headRevisionId,
        INLINE,
      ],
    ],
  );
  assert.equal(answer.publishedChartsDigest, null);
  assert.deepEqual(wrote(dana.w), []);
  const alice = value(await open("alice").read());
  assert.equal(alice.total, 1);
  const refusals = [
    await open("bob").read(),
    await dana.read(randomUUID()),
    await open("dana", ({ pub }) => (pub.status = "publishing")).read(),
    await open("dana", ({ pub }) => (pub.status = "published")).read(),
  ];
  for (const { error } of refusals)
    assert.equal(error?.code, "not-found", error?.stack);
});

test("a folder publication's chart that could not go any more is not shown as going", async () => {
  const open = (edit = () => {}) => {
    const w = world("head", { isChart: INLINE }),
      batch = laterBatch(w),
      { pub, source } = batch;
    w.part.ownerId = "alice";
    pub.status = "submitted";
    pub.items.push({
      ...pub.items[0],
      position: 1,
      sourceDocumentId: w.part.id,
      sourceRevisionId: w.part.headRevisionId,
      publicDocumentId: randomUUID(),
      kind: "chart",
    });
    edit(w, pub);
    return batch.ask(w.actor, { documentId: source.id });
  };
  const [going] = value(await open()).charts;
  assert.equal(going.state, "published-with-this");
  assert.equal(going.yaml, INLINE);
  for (const edit of [
    (w) => (w.part.deletedAt = new Date().toISOString()),
    (w) => (w.part.ownerId = "dana"),
    (w) => (w.part.parentDocumentId = randomUUID()),
    (w) => (w.part.publishedAs = randomUUID()),
    (w) => (w.facts.revisions[w.part.headRevisionId].valid = false),
  ]) {
    const answer = value(await open(edit));
    assert.deepEqual(answer.charts, [bare("cannot-be-shown")], String(edit));
    assert.equal(answer.alongCharts, 0);
  }
});

test("a folder publication of a whiteboard shows its chart as it is public, and not once its copy is gone", async () => {
  const open = (edit = () => {}) => {
    const w = world("head", {
        board: ({ charts }) => boardText(charts[0].id),
        shows: [{ text: INLINE, later: LATER }],
      }),
      batch = boardBatch(w);
    batch.pub.status = "submitted";
    edit(batch);
    return batch.ask(w.actor, { documentId: batch.board.id });
  };
  const [chart] = value(await open()).charts;
  assert.equal(chart.state, "already-published");
  assert.equal(chart.yaml, INLINE);
  for (const edit of [
    ({ chart }) => (chart.deletedAt = new Date().toISOString()),
    ({ drawn }) => (drawn.deletedAt = new Date().toISOString()),
  ])
    assert.deepEqual(
      value(await open(edit)).charts,
      [bare("cannot-be-shown")],
      String(edit),
    );
});

test("a folder publication that updates a whiteboard never publishes its chart's own draft", async () => {
  const w = world("head", {
      board: ({ charts }) => boardText(charts[0].id),
      shows: [{ text: INLINE, later: LATER }],
    }),
    batch = boardBatch(w),
    proposed = [];
  w.hooks.proposed = (p) => proposed.push(p);
  const { error } = await batch.run();
  // The batch gets to the board's own publication, and asks for no other.
  assert.ok(
    w.calls.includes("publications.nextNumber"),
    `${error?.stack}\n${batch.failures}\n${w.calls.join(", ")}`,
  );
  assert.deepEqual(
    proposed.map((p) => p.targetDocumentId),
    [w.whole.id],
  );
  // The text it publishes does place that chart, whose latest revision is the draft.
  const { yaml } = w.facts.revisions[proposed[0].submittedRevisionId];
  assert.ok(yaml.includes(`asset: ${batch.chart.id}`), yaml);
  assert.equal(batch.chart.headRevisionId, batch.draft);
});
