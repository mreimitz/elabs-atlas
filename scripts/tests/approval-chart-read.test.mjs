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
  pinnedCharts,
  placedCharts,
  publishedChartsDigest,
} from "../../server/managed/approval-chart-read.mjs";
import { approvalError } from "../../server/managed/routes/domain.mjs";
import { answers } from "./brand-public-fixtures.mjs";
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

test("a suggestion older than the chart's publication is read as it merges: with the newer chart", async () => {
  // A Public document with its own chart, both published; Alice's copy of it, with a changed text.
  const w = world("head", { shows: [{ text: INLINE }] }),
    { facts, whole } = w,
    [{ d: chart }] = w.charts;
  // As a save pins it: by the chart block.
  const text = `# Whole\n\n::chart-asset{ref=ws/${chart.id}}\n`;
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
  copy.headRevisionId = w.revision(copy.id, `${text}\nBy Alice.\n`, [], {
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
  const read = () =>
    w.review.proposalCharts({ actor: w.actor, proposalId: proposal.id });
  const before = await read();
  assert.equal(before.charts[0].yaml, INLINE);
  // The chart is published again, and the document with it.
  chart.headRevisionId = w.revision(chart.id, LATER);
  w.publish(chart);
  whole.headRevisionId = w.revision(whole.id, text, [[chart]]);
  whole.version = "2";
  w.publish(whole);
  const after = await read();
  assert.deepEqual(
    after.charts.map((c) => [c.state, c.documentId, c.revisionId, c.yaml]),
    [["already-published", chart.id, chart.headRevisionId, LATER]],
  );
  assert.match(after.publishedChartsDigest, /^[a-f0-9]{64}$/);
  assert.notEqual(after.publishedChartsDigest, before.publishedChartsDigest);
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
