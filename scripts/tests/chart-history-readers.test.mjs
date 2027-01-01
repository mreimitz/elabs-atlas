import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  inventoryCharts,
  placeholderChartId,
} from "../../server/managed/chart-conversion.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { compareExactTexts } from "../../server/managed/snapshot-assembly.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

/**
 * DG-557: who reads a publication learns nothing of the draft from its
 * converted charts. The records say which charts the draft still held
 * unchanged, and as which assets: a publication's answer is the same whatever
 * they say, and a review names a recorded chart on its published side only
 * where the proposed text places it.
 */
const sha = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
const old = (title, ...rows) =>
  [`:::chart{type=bar title="${title}"}`, "Name,Value", ...rows, ":::"].join(
    "\n",
  );
const doc = (...parts) => `# Sales\n\n${parts.join("\n\n")}\n`;
const place = (id) => `::chart-asset{ref="ws/${id}"}`;
const REVENUE = old("Revenue", "A,1", "B,3");
const COSTS = old("Costs", "A,5", "B,6");
const PUBLISHED = doc(REVENUE, "Between.", COSTS);
const [FIRST, SECOND] = [randomUUID(), randomUUID()];

/** The records a conversion of a draft with these charts leaves, `[[chart, id]]`. */
const recordsOf = (...pairs) =>
  pairs.map(([chart, chartId]) => {
    const [{ source }] = inventoryCharts({
      kind: "doc",
      text: doc(chart),
      blocks: [],
    }).charts;
    return {
      chartId,
      sourceHash: source.hash,
      occurrence: source.occurrence,
      blockId: null,
    };
  });
/** What may have become of the two charts before the draft was converted. */
const RECORD_SETS = {
  "both unchanged": recordsOf([REVENUE, FIRST], [COSTS, SECOND]),
  "one changed": recordsOf(
    [REVENUE, FIRST],
    [old("Costs", "A,5", "B,7"), SECOND],
  ),
  "one gone": recordsOf([COSTS, SECOND]),
  "both changed": recordsOf([old("Other", "A,1", "B,2"), FIRST]),
};
const NAMES = [
  ...["root", "team"],
  ...[
    "T",
    "shared",
    "draft",
    "r7",
    "r8",
    "p7",
    "p8",
    "q7",
    "q8",
    "self",
    "sent",
  ],
  ...["alice", "bob", "carol", "dana"],
];
const ids = new Map(NAMES.map((name) => [name, randomUUID()]));
const id = (name) => ids.get(name) ?? name;
const named = (value, key) => {
  // `shared` is a document's name and a visibility.
  if (typeof value === "string")
    return key === "visibility" ? value : id(value);
  if (Array.isArray(value)) return value.map((item) => named(item));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [id(k), named(v, k)]),
    );
  return value;
};
const AT = "2026-12-31T00:00:00.000Z";

/**
 * The read services over the policy fixture. `shared` is a converted document
 * whose published text (p8) still holds its old charts; carol proposes the
 * draft (`self`), dana reviews it, and alice reads the folder only.
 */
function world({
  records,
  draft,
  submitted = null,
  submittedTitle = "Sales",
  // The publication now current; `self` was sent against p8.
  current = "p8",
  owner = "carol",
}) {
  const { facts, actors } = named(fixture());
  facts.administrator = null;
  facts.limits.maxClosureBytes = 1_000_000;
  for (const [key, subject] of Object.entries(facts.subjects))
    subject.displayName = `Person ${Object.keys(facts.subjects).indexOf(key)}`;
  for (const folder of Object.values(facts.folders)) folder.name = folder.id;
  const carol = facts.subjects[id("carol")];
  Object.assign(facts.documents[id("shared")], {
    kind: "doc",
    title: "Sales",
    createdAt: AT,
    updatedAt: AT,
    publicationId: id(current),
    ownerId: id(owner),
  });
  // A version sent before the draft went on.
  if (submitted)
    facts.revisions[id("sent")] = {
      ...facts.revisions[id("draft")],
      id: id("sent"),
    };
  for (const [name, yaml] of [
    ["r8", PUBLISHED],
    ["draft", draft],
    ...(submitted ? [["sent", submitted]] : []),
  ])
    Object.assign(facts.revisions[id(name)], {
      yaml,
      contentHash: sha(yaml),
      byteLength: Buffer.byteLength(yaml),
      createdAt: AT,
      summary: name,
      schemaVersion: "1",
      rendererVersion: "fixture",
      diagnostics: [],
      dependencies: [],
      assetIds: [],
    });
  const shown = {
    displayMetadata: {
      status: "recorded",
      kind: "doc",
      title: "Sales",
      summary: "",
    },
  };
  Object.assign(facts.publications[id("p8")], {
    ...shown,
    number: 2,
    author: carol,
    approver: facts.subjects[id("dana")],
    createdAt: AT,
    rendererVersion: "fixture",
  });
  Object.assign(facts.proposals[id("self")], {
    displayMetadata: submittedTitle
      ? { ...shown.displayMetadata, title: submittedTitle }
      : { status: "unavailable", kind: "doc", title: null, summary: null },
    ...(submitted && { submittedRevisionId: id("sent") }),
    author: carol,
    createdAt: AT,
    targetFolderId: null,
    decisionActor: null,
    decisionAt: null,
    decisionComment: null,
  });
  const people = Object.fromEntries(
    ["alice", "carol", "dana"].map((name) => [
      name,
      { ...actors[id(name)], sessionId: randomUUID() },
    ]),
  );
  const reads = [];
  const tx = {
    policyEpoch: 9,
    canWrite: () => false,
    sessions: {
      getValid: async ({ id: session }) => ({
        id: session,
        subjectId: Object.values(people).find((p) => p.sessionId === session)
          .id,
      }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0, headers: 0 }),
        subjects: { get: async ({ id: key }) => facts.subjects[key] },
        documents: {
          getProjectionRecord: async ({ id: key }) => facts.documents[key],
        },
      }),
    },
    chartConversions: {
      list: async (documentId) => (reads.push(documentId), records),
    },
  };
  const services = createManagedReadServices({
    store: { read: (fn) => fn(tx) },
    tenantId: id("T"),
    clock: () => NOW,
    factsLoader: {
      load: async () => ({ ...structuredClone(facts), readRemaining: {} }),
    },
  });
  const ask = (person, method, input) =>
    services[method]({ actor: people[person], convertCharts: true, ...input });
  /** As MCP reads it: for a copy, a template and the tools that answer what is stored. */
  const stored = (person) =>
    services.publishedDocument({
      actor: people[person],
      documentId: id("shared"),
    });
  return {
    reads,
    stored,
    published: (person) =>
      ask(person, "publishedDocument", { documentId: id("shared") }),
    publication: (person) =>
      ask(person, "publicationSnapshot", { publicationId: id("p8") }),
    review: (person) => ask(person, "review", { proposalId: id("self") }),
  };
}
const references = (text) =>
  [...text.matchAll(/ref="?(ws\/[0-9a-f-]{36})/g)].map((match) => match[1]);
const placeholder = (n) => `ws/${placeholderChartId(n)}`;
/** The bytes of an answer; a snapshot's own id is made anew for every read. */
const bytes = (answer) =>
  JSON.stringify(answer, (key, value) =>
    key === "snapshotId" ? "snapshot" : value,
  );

test("a publication's whole answer is the same whatever became of its charts in the draft", async () => {
  for (const [method, model] of [
    ["published", "PublishedDocument"],
    ["publication", "PublicationSnapshot"],
  ]) {
    const answers = [];
    for (const [name, records] of Object.entries(RECORD_SETS)) {
      const answer = await world({ records, draft: doc(place(FIRST)) })[method](
        "alice",
      );
      validateManagedModel(model, answer);
      const { yaml, convertedCharts, contentHash } = answer.snapshot.root;
      // Numbered by their order in the text, in the text as in the list.
      assert.deepEqual(references(yaml), [placeholder(1), placeholder(2)]);
      assert.deepEqual(
        convertedCharts.map((chart) => chart.reference),
        references(yaml),
        name,
      );
      assert.equal(contentHash, sha(PUBLISHED));
      answers.push(bytes(answer));
    }
    assert.equal(new Set(answers).size, 1, method);
    for (const chart of [FIRST, SECOND])
      assert.ok(!answers[0].includes(chart), method);
  }
});

test("a publication read without the conversion is the stored text, and names no chart", async () => {
  const w = world({
    records: RECORD_SETS["both unchanged"],
    draft: doc(place(FIRST)),
  });
  const { root } = (await w.stored("alice")).snapshot;
  assert.equal(root.yaml, PUBLISHED);
  assert.ok(!("convertedCharts" in root));
  assert.deepEqual(w.reads, []);
});

test("a publication gives everyone the same answer, its author and a reviewer too", async () => {
  const records = RECORD_SETS["both unchanged"];
  const w = world({ records, draft: doc(place(FIRST), place(SECOND)) });
  const texts = new Set();
  for (const person of ["alice", "carol", "dana"])
    texts.add(bytes((await w.publication(person)).snapshot.root));
  assert.equal(texts.size, 1);
});

test("a review names a recorded chart on its published side only where the proposed text places it", async () => {
  const records = RECORD_SETS["both unchanged"];
  for (const [draft, expected] of [
    // Both still there, one taken out, and none: a reviewer learns only what the proposal says.
    [
      doc(place(FIRST), "Between.", place(SECOND)),
      [`ws/${FIRST}`, `ws/${SECOND}`],
    ],
    [doc("Between.", place(SECOND)), [placeholder(1), `ws/${SECOND}`]],
    [doc(`The chart ws/${FIRST} is gone.`), [placeholder(1), placeholder(2)]],
  ]) {
    const review = await world({ records, draft }).review("dana");
    validateManagedModel("Review", review);
    // The proposed text is the head: as it is stored.
    assert.equal(review.submitted.root.yaml, draft);
    const base = review.base.root;
    assert.deepEqual(references(base.yaml), expected);
    assert.deepEqual(
      base.convertedCharts.map((chart) => chart.reference),
      expected,
    );
    assert.equal(
      review.comparison.exactYamlDiff,
      compareExactTexts({ before: base.yaml, after: draft, kind: "doc" })
        .exactYamlDiff,
    );
  }
});

test("the published side with recorded charts is only for who may read the proposal", async () => {
  const records = RECORD_SETS["both unchanged"];
  const draft = doc(place(FIRST), "Between.", place(SECOND));
  // Its author and its reviewer.
  for (const person of ["carol", "dana"])
    assert.deepEqual(
      references(
        (await world({ records, draft }).review(person)).base.root.yaml,
      ),
      [`ws/${FIRST}`, `ws/${SECOND}`],
    );
  // Who reads the folder is refused before a record is read, and has the publication's form.
  const w = world({ records, draft });
  await assert.rejects(w.review("alice"), (error) =>
    ["not-found", "forbidden"].includes(error.code),
  );
  assert.deepEqual(w.reads, []);
  assert.deepEqual(
    references((await w.publication("alice")).snapshot.root.yaml),
    [placeholder(1), placeholder(2)],
  );
});

test("a proposal's converted charts take the title it was submitted with, not the present one", async () => {
  const untitled = `:::chart{type=bar}\nName,Value\nA,1\nB,3\n:::`;
  const named = async (submittedTitle) => {
    const review = await world({
      records: RECORD_SETS["both unchanged"],
      draft: doc(place(FIRST)),
      submitted: doc(untitled),
      submittedTitle,
    }).review("dana");
    const [chart] = review.submitted.root.convertedCharts;
    return JSON.stringify(chart);
  };
  const shown = await named("Sales in spring");
  assert.match(shown, /Sales in spring/);
  // Where none is recorded, the document's present title stands as before.
  assert.equal(await named(null), shown.replaceAll("Sales in spring", "Sales"));
});

test("DG-610: the review of an out-of-date proposal says so only to who may approve it", async () => {
  const said = async (person, current) => {
    const review = await world({
      records: RECORD_SETS["both unchanged"],
      draft: doc(place(FIRST)),
      current,
      owner: "dana",
    }).review(person);
    validateManagedModel("Review", review);
    assert.deepEqual(Object.keys(review.access.capabilities), [
      "proposal.read",
      "publication.approve",
    ]);
    return [
      review.proposal.baseStatus,
      review.access.capabilities["publication.approve"],
    ];
  };
  const no = (reason) => ({ allowed: false, reason });
  assert.deepEqual(await said("dana", "p8"), [
    "current",
    { allowed: true, reason: "allowed" },
  ]);
  assert.deepEqual(await said("dana", "p7"), ["stale", no("stale-base")]);
  // Carol wrote it and may read its review, not approve it: neither document nor folder is hers.
  assert.deepEqual(await said("carol", "p8"), ["current", no("forbidden")]);
  assert.deepEqual(await said("carol", "p7"), ["stale", no("forbidden")]);
});
