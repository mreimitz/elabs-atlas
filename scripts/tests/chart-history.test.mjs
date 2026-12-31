import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  inventoryCharts,
  isPlaceholderChartId,
  placeholderChartId,
} from "../../server/managed/chart-conversion.mjs";
import {
  convertHistoricalText,
  createChartHistory,
  mayHoldOldChart,
  placedCharts,
  placedIn,
  PLACEHOLDERS,
  RECORDED,
  withConvertedCharts,
} from "../../server/managed/chart-history.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import {
  ProjectionValidationError,
  projectRenderSnapshot,
  validateManagedModel,
} from "../../server/managed/projections.mjs";
import {
  createChartConversionServices,
  leavesRestoredText,
  settled,
} from "../../server/managed/chart-conversion-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { chartConversionRepositories } from "../../server/managed/repositories/chart-conversions.mjs";
import {
  assembleRenderSnapshot,
  compareExactTexts,
} from "../../server/managed/snapshot-assembly.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

/**
 * DG-557: an earlier revision of a converted document is read with its old
 * charts converted, worked out from the stored text and never stored.
 * managed-chart-conversion-copies (scripts/integration) reads snapshots,
 * publications and restored versions on PostgreSQL.
 */
const sha = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
const old = (title, ...rows) =>
  [`:::chart{type=bar title="${title}"}`, "Name,Value", ...rows, ":::"].join(
    "\n",
  );
const doc = (...parts) => `# Sales\n\n${parts.join("\n\n")}\n`;
const REVENUE = old("Revenue", "A,1", "B,3");
const COSTS = old("Costs", "A,5", "B,6");
const COSTS_CHANGED = old("Costs", "A,5", "B,7");
/** A chart the conversion refuses: a type without a new form. */
const REFUSED = ':::chart{type=choropleth title="Map"}\nName,Value\nA,1\n:::';

/** The records the conversion of `text` leaves, newest first, and their chart ids. */
function recordsOf(text, { kind = "doc", blocks = [] } = {}) {
  const records = inventoryCharts({ kind, text, blocks }).charts.map(
    ({ source, block }) => ({
      chartId: randomUUID(),
      sourceHash: source.hash,
      occurrence: source.occurrence,
      blockId: block?.id ?? null,
    }),
  );
  return {
    records: [...records].reverse(),
    ids: records.map((r) => r.chartId),
  };
}
const convert = (text, records, options = {}) =>
  convertHistoricalText({
    kind: "doc",
    title: "Sales",
    text,
    records,
    keep: RECORDED,
    ...options,
  });
const placed = (yaml) =>
  [...yaml.matchAll(/ref="?(ws\/[0-9a-f-]{36})/g)].map((match) => match[1]);
const values = ({ yaml }) => {
  const { chart, diagnostics } = loadChart(yaml);
  assert.deepEqual(diagnostics, []);
  return JSON.stringify(chart);
};

test("each chart keeps the id of the chart it became, with the rows this text had", () => {
  const text = doc(REVENUE, "Between.", COSTS);
  const { records, ids } = recordsOf(text);
  const converted = convert(text, records);
  assert.deepEqual(
    converted.convertedCharts.map((chart) => chart.reference),
    ids.map((id) => `ws/${id}`),
  );
  assert.deepEqual(
    placed(converted.yaml),
    ids.map((id) => `ws/${id}`),
  );
  assert.ok(!converted.yaml.includes(":::chart"));
  assert.match(converted.yaml, /# Sales\n[\s\S]*Between\./);
  for (const chart of converted.convertedCharts) {
    assert.deepEqual(Object.keys(chart), ["reference", "yaml"]);
    values(chart);
  }
  // The same input gives the same answer.
  assert.deepEqual(convert(text, records), converted);
});

test("a chart that changed since has a placeholder, and its own rows", () => {
  const { records, ids } = recordsOf(doc(REVENUE, COSTS));
  const converted = convert(doc(REVENUE, COSTS_CHANGED), records);
  assert.deepEqual(
    converted.convertedCharts.map((chart) => chart.reference),
    [`ws/${ids[0]}`, `ws/${placeholderChartId(2)}`],
  );
  const now = convert(doc(REVENUE, COSTS), records);
  assert.notEqual(
    values(converted.convertedCharts[1]),
    values(now.convertedCharts[1]),
  );
});

test("equal charts each take a record once, and one more takes a placeholder", () => {
  const { records, ids } = recordsOf(doc(REVENUE, REVENUE));
  const references = (text) =>
    convert(text, records).convertedCharts.map((chart) => chart.reference);
  assert.deepEqual(
    references(doc(REVENUE, REVENUE)),
    ids.map((id) => `ws/${id}`),
  );
  assert.deepEqual(references(doc(REVENUE, REVENUE, REVENUE)), [
    ...ids.map((id) => `ws/${id}`),
    `ws/${placeholderChartId(3)}`,
  ]);
  // One place among equal charts gone: the content still finds a record.
  const second = records.filter((record) => record.chartId === ids[1]);
  assert.deepEqual(
    convert(doc(REVENUE), second).convertedCharts.map((c) => c.reference),
    [`ws/${ids[1]}`],
  );
});

test("a chart the text already places is not taken for an old one", () => {
  const { records, ids } = recordsOf(doc(REVENUE));
  const text = doc(`::chart-asset{ref="ws/${ids[0]}"}`, REVENUE);
  const converted = convert(text, records);
  assert.deepEqual(
    converted.convertedCharts.map((chart) => chart.reference),
    [`ws/${placeholderChartId(1)}`],
  );
  // The chart placed before was read from nothing here: it has no source.
  assert.deepEqual(placed(converted.yaml), [
    `ws/${ids[0]}`,
    `ws/${placeholderChartId(1)}`,
  ]);
});

test("a chart that cannot be converted stays as it was", () => {
  const { records } = recordsOf(doc(REVENUE));
  const converted = convert(doc(REVENUE, REFUSED), records);
  assert.equal(converted.convertedCharts.length, 1);
  assert.ok(converted.yaml.includes(REFUSED));
  // With no other chart there is nothing to convert.
  assert.equal(convert(doc(REFUSED), records), null);
});

test("no records, no old chart or another kind: the text is answered as stored", () => {
  const { records } = recordsOf(doc(REVENUE));
  assert.equal(convert(doc(REVENUE), []), null);
  assert.equal(convert(doc(REVENUE), undefined), null);
  assert.equal(convert(doc("Text."), records), null);
  assert.equal(convert(doc(REVENUE), records, { kind: "diagram" }), null);
  assert.equal(mayHoldOldChart("diagram", REVENUE), false);
  assert.equal(mayHoldOldChart("story", "::block{id=x}"), false);
  assert.equal(mayHoldOldChart("doc", "::block{id=x}"), true);
});

test("a chart block converts in the version the revision shows", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const text = doc(`::block{ref="blk/${id}"}`, `::block{ref="blk/${id}"}`);
  const block = (value) => ({
    id,
    kind: "chart",
    title: "Block",
    definition: `type: bar\ndata: |\n  Name,Value\n  A,${value}\n  B,3\n`,
  });
  const { records, ids } = recordsOf(text, { blocks: [block(1)] });
  assert.equal(ids.length, 1);
  const same = convert(text, records, { blocks: [block(1)] });
  // Placed twice, listed once.
  assert.deepEqual(placed(same.yaml), [`ws/${ids[0]}`, `ws/${ids[0]}`]);
  assert.deepEqual(
    same.convertedCharts.map((chart) => chart.reference),
    [`ws/${ids[0]}`],
  );
  const changed = convert(text, records, { blocks: [block(2)] });
  assert.deepEqual(
    changed.convertedCharts.map((chart) => chart.reference),
    [`ws/${placeholderChartId(1)}`],
  );
  // The block's definition unknown: the placement stays.
  assert.equal(convert(text, records), null);
});

test("a story's charts convert too", () => {
  const text = `---\nstory: "1"\ntitle: Sales\n---\n\n## One {#one}\n\n${REVENUE}\n`;
  const { records, ids } = recordsOf(text, { kind: "story" });
  assert.equal(ids.length, 1);
  const converted = convert(text, records, { kind: "story" });
  assert.deepEqual(placed(converted.yaml), [`ws/${ids[0]}`]);
});

test("past a bound the whole text is answered as stored, never half of it", () => {
  const { records } = recordsOf(doc(REVENUE));
  const charts = (n) =>
    doc(...Array.from({ length: n }, (_, i) => old(`C${i}`, `A,${i}`, "B,1")));
  // A document places at most 60 parts, so more could not be written converted.
  assert.equal(convert(charts(60), records).convertedCharts.length, 60);
  assert.equal(convert(charts(61), records), null);
  assert.equal(convert(charts(201), records), null);
});

test("a reader of a publication gets one answer, whatever became of its charts since", () => {
  const text = doc(REVENUE, "Between.", COSTS);
  // Both charts recorded, one of them, and neither (the draft had changed both).
  const answers = [doc(REVENUE, COSTS), doc(REVENUE), doc(COSTS_CHANGED)].map(
    (converted) =>
      convert(text, recordsOf(converted).records, { keep: PLACEHOLDERS }),
  );
  const [first] = answers;
  assert.deepEqual(
    first.convertedCharts.map((chart) => chart.reference),
    [1, 2].map((n) => `ws/${placeholderChartId(n)}`),
  );
  for (const answer of answers)
    assert.equal(JSON.stringify(answer), JSON.stringify(first));
});

test("beside another text only the charts that text places keep their ids", () => {
  const text = doc(REVENUE, COSTS);
  const { records, ids } = recordsOf(text);
  const references = (kind, other) =>
    convert(text, records, {
      keep: placedIn(kind, other),
    }).convertedCharts.map((chart) => chart.reference);
  const placeholder = (n) => `ws/${placeholderChartId(n)}`;
  const second = `::chart-asset{ref="ws/${ids[1]}"}`;
  assert.deepEqual(references("doc", doc("Text.")), [
    placeholder(1),
    placeholder(2),
  ]);
  assert.deepEqual(references("doc", doc(second)), [
    placeholder(1),
    `ws/${ids[1]}`,
  ]);
  assert.deepEqual(references("story", `# One\n\n${second}\n`), [
    placeholder(1),
    `ws/${ids[1]}`,
  ]);
  // An id that is only written about is not placed.
  assert.deepEqual(
    references("doc", doc(`ws/${ids[1]}`, "Not a chart-asset.")),
    [placeholder(1), placeholder(2)],
  );
});

test("a placeholder has one form, and a text's placed charts are found with their place", () => {
  for (const n of [1, 2, 200])
    assert.equal(isPlaceholderChartId(placeholderChartId(n)), true);
  for (const other of [randomUUID(), "", undefined, "x"])
    assert.equal(isPlaceholderChartId(other), false);
  const line = `::chart-asset{ref="ws/${placeholderChartId(1)}"}`;
  for (const [kind, text] of [
    ["doc", doc("Text.", line)],
    ["story", `# One\n\n${line}\n\n---\n\n# Two\n\nText.\n`],
  ]) {
    const [{ id, range }] = placedCharts(kind, text);
    assert.equal(id, placeholderChartId(1));
    assert.equal(text.slice(...range), line);
  }
  assert.deepEqual(placedCharts("diagram", line), []);
});

test("a caller always says which ids it may name", async () => {
  const { records } = recordsOf(doc(REVENUE));
  assert.throws(
    () => convert(doc(REVENUE), records, { keep: undefined }),
    TypeError,
  );
  await assert.rejects(
    createChartHistory(reads(records).tx).convert(D, R(doc(REVENUE))),
    TypeError,
  );
});

test("an answer past the size of the contract is decided with the text, not after it", () => {
  // Blocks are not part of the text's own size: each chart is within its bound, together they
  // are not.
  const blockId = (n) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const blocks = (count) =>
    Array.from({ length: count }, (_, n) => ({
      id: blockId(n + 1),
      kind: "chart",
      title: `Block ${n}`,
      definition: `type: bar\ndata: |\n  Name,Value\n${Array.from({ length: 1000 }, (_, i) => `  ${"x".repeat(100)}${i},${i}\n`).join("")}`,
    }));
  const answer = (count) => {
    const text = doc(
      ...blocks(count).map((block) => `::block{ref="blk/${block.id}"}`),
    );
    return convert(text, recordsOf(doc(REVENUE)).records, {
      blocks: blocks(count),
    });
  };
  const some = answer(2);
  assert.equal(some.convertedCharts.length, 2);
  const size = Buffer.byteLength(JSON.stringify(some.convertedCharts)) / 2;
  const fits = Math.floor(4_000_000 / size);
  assert.ok(fits < 59, `${size} bytes a chart`);
  assert.ok(answer(fits - 1));
  assert.equal(answer(fits + 1), null);
});

test("whatever else waits runs between two conversions, and never waits for a document without records", async () => {
  const { records } = recordsOf(doc(REVENUE));
  const order = [];
  const run = async (list) => {
    order.length = 0;
    const history = createChartHistory(reads(list).tx);
    let open = true;
    const tick = () => {
      if (!open) return;
      order.push("other work");
      setImmediate(tick);
    };
    setImmediate(tick);
    for (const name of ["r1", "r2", "r3"]) {
      await history.convert(D, R(doc(REVENUE), name), RECORDED);
      order.push(name);
    }
    open = false;
    return [...order];
  };
  const names = (list) => list.filter((entry) => entry !== "other work");
  const converted = await run(records);
  assert.deepEqual(names(converted), ["r1", "r2", "r3"]);
  for (const [before, after] of [
    ["r1", "r2"],
    ["r2", "r3"],
  ])
    assert.ok(
      converted
        .slice(converted.indexOf(before), converted.indexOf(after))
        .includes("other work"),
      converted.join(),
    );
  assert.deepEqual(await run([]), ["r1", "r2", "r3"]);
});

/** A read transaction whose records and pinned blocks are counted. */
function reads(records, blocks = []) {
  const calls = [];
  return {
    calls,
    tx: {
      chartConversions: {
        async list(documentId) {
          calls.push(["records", documentId]);
          return records;
        },
      },
      documentBlocks: {
        async pinned(documentId, revisionId) {
          calls.push(["blocks", documentId, revisionId]);
          return blocks;
        },
      },
    },
  };
}
const D = { id: "d", kind: "doc", title: "Sales", headRevisionId: "head" };
const R = (yaml, id = "r1") => ({ id, documentId: "d", yaml });

test("only an earlier text with an old chart asks the database, once for its document", async () => {
  const { records } = recordsOf(doc(REVENUE));
  const none = reads(records);
  const history = createChartHistory(none.tx);
  assert.equal(
    await history.convert(D, R(doc(REVENUE), "head"), RECORDED),
    null,
  );
  assert.equal(await history.convert(D, R(doc("Text.")), RECORDED), null);
  assert.equal(
    await history.convert({ ...D, kind: "diagram" }, R(doc(REVENUE)), RECORDED),
    null,
  );
  assert.deepEqual(none.calls, []);
  assert.ok(await history.convert(D, R(doc(REVENUE)), RECORDED));
  assert.ok(await history.convert(D, R(doc(REVENUE, COSTS), "r2"), RECORDED));
  assert.deepEqual(none.calls, [["records", "d"]]);
});

test("a document never converted costs one query and is answered as stored", async () => {
  const { tx, calls } = reads([]);
  const text = doc(REVENUE, "::block{ref=x}");
  assert.equal(
    await createChartHistory(tx).convert(D, R(text), RECORDED),
    null,
  );
  assert.deepEqual(calls, [["records", "d"]]);
  // A transaction without the repository answers the same.
  assert.equal(
    await createChartHistory({}).convert(D, R(text), RECORDED),
    null,
  );
});

test("a schema before the conversion has no records, and nothing fails", async () => {
  const statements = [];
  const tx = {
    async query(sql) {
      statements.push(sql);
      return { rows: [{}], rowCount: 1 };
    },
  };
  Object.assign(tx, chartConversionRepositories(tx));
  const document = { ...D, id: randomUUID() };
  assert.equal(
    await createChartHistory(tx).convert(document, R(doc(REVENUE)), RECORDED),
    null,
  );
  assert.ok(
    statements.every((sql) => !/FROM public\.chart_conversions/.test(sql)),
  );
});

test("the blocks are those the revision pins, of its own document", async () => {
  const { records } = recordsOf(doc(REVENUE));
  const { tx, calls } = reads(records);
  // A publication's text may be a private copy's revision.
  await createChartHistory(tx).convert(
    D,
    {
      id: "r1",
      documentId: "copy",
      yaml: doc(REVENUE, "::block{ref=x}"),
    },
    PLACEHOLDERS,
  );
  assert.deepEqual(calls, [
    ["records", "d"],
    ["blocks", "copy", "r1"],
  ]);
});

/** A `RenderSnapshot` of one revision with the text `yaml`. */
function snapshot(yaml) {
  const [id, documentId] = [randomUUID(), randomUUID()];
  const revision = {
    id,
    documentId,
    yaml,
    contentHash: sha(yaml),
    closureComplete: true,
    schemaVersion: "1",
    rendererVersion: "fixture",
    valid: true,
    diagnostics: [],
    dependencies: [],
    catalogSnapshots: [],
    assetIds: [],
    lineage: null,
    reviewBasePublicationId: null,
    manifestVersion: 1,
  };
  return projectRenderSnapshot(
    assembleRenderSnapshot({
      scope: { type: "revision", documentId, revisionId: id },
      selectedRoot: revision,
      authorizedClosure: {
        revisions: { [id]: revision },
        assets: {},
        publications: {},
      },
    }),
  );
}

test("a snapshot's root carries the converted text beside the stored hash", () => {
  const text = doc(REVENUE);
  const stored = snapshot(text);
  const converted = convert(text, recordsOf(text).records);
  const answered = withConvertedCharts("RenderSnapshot", stored, converted);
  assert.equal(answered.root.yaml, converted.yaml);
  assert.deepEqual(answered.root.convertedCharts, converted.convertedCharts);
  assert.equal(answered.root.contentHash, sha(text));
  assert.notEqual(sha(answered.root.yaml), answered.root.contentHash);
  // Nothing else of the snapshot moved, and the stored one is untouched.
  const { yaml: _yaml, convertedCharts: _charts, ...rest } = answered.root;
  const { yaml: storedText, ...storedRest } = stored.root;
  assert.deepEqual(rest, storedRest);
  assert.deepEqual({ ...answered, root: null }, { ...stored, root: null });
  assert.equal(storedText, text);
  assert.equal(withConvertedCharts("RenderSnapshot", stored, null), stored);
});

test("an answer past the contract's bounds falls back to the stored text", () => {
  const text = doc(REVENUE);
  const stored = snapshot(text);
  const converted = convert(text, recordsOf(text).records);
  const [chart] = converted.convertedCharts;
  for (const convertedCharts of [
    [],
    [{ ...chart, yaml: "" }],
    [{ ...chart, reference: "ws/x" }],
    [{ ...chart, title: "Extra" }],
    Array(201).fill(chart),
  ]) {
    const broken = { ...converted, convertedCharts };
    assert.equal(withConvertedCharts("RenderSnapshot", stored, broken), stored);
    assert.throws(
      () =>
        validateManagedModel("RenderSnapshot", {
          ...stored,
          root: { ...stored.root, convertedCharts },
        }),
      ProjectionValidationError,
    );
  }
});

/** The history services over the policy fixture: `shared` is a converted document. */
function world({ records, texts, kind = "doc" }) {
  const names = [
    ...["T", "shared", "r7", "r8", "draft", "p7", "p8"],
    ...["carol", "bob", "alice"],
  ];
  const ids = new Map(names.map((name) => [name, randomUUID()]));
  const id = (name) => ids.get(name) ?? name;
  const named = (value) => {
    if (typeof value === "string") return id(value);
    if (Array.isArray(value)) return value.map(named);
    if (value && typeof value === "object")
      return Object.fromEntries(
        // `shared` is a document's name and a visibility.
        Object.entries(value).map(([k, v]) => [
          id(k),
          k === "visibility" ? v : named(v),
        ]),
      );
    return value;
  };
  const { facts, actors } = named(fixture());
  Object.assign(facts.documents[id("shared")], { kind, title: "Sales" });
  facts.assetGrants = {};
  for (const [name, yaml] of Object.entries(texts))
    Object.assign(facts.revisions[id(name)], {
      yaml,
      contentHash: sha(yaml),
      parentRevisionId: null,
      restoredFromRevisionId: null,
      createdAt: "2026-12-31T00:00:00.000Z",
      summary: name,
      schemaVersion: "1",
      diagnostics: [],
      dependencies: [],
      assetIds: [],
    });
  const counted = reads(records);
  const person = (key) => ({ ...actors[key], sessionId: randomUUID() });
  const people = { bob: person(id("bob")), alice: person(id("alice")) };
  const display = async ({ id: subject }) => {
    const found = facts.subjects[subject];
    return found && { ...found, displayName: "Carol" };
  };
  const tx = {
    ...counted.tx,
    policyEpoch: 9,
    canWrite: () => false,
    // The schema probe of `historySchema`: no comments, so no resolved threads.
    query: async () => ({ rows: [{}], rowCount: 1 }),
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
        subjects: { get: display },
        revisions: {
          scanHistoryIds: async () => ({
            ids: ["draft", "r8", "r7"].map(id),
            exhausted: true,
            nextPosition: null,
          }),
        },
      }),
    },
  };
  const services = createHistoryServices({
    store: { read: (fn) => fn(tx) },
    tenantId: id("T"),
    clock: () => NOW,
    factsLoader: {
      load: async () => ({ ...structuredClone(facts), readRemaining: {} }),
    },
    contentServices: {},
  });
  return { services, id, people, calls: counted.calls };
}
const HEAD = doc("The converted text.");
const sales = () => {
  const texts = {
    r7: doc(REVENUE, COSTS),
    r8: doc(REVENUE, COSTS_CHANGED),
    draft: HEAD,
  };
  return { texts, ...recordsOf(texts.r7) };
};

test("a revision is read with its charts converted, its id and hash as stored", async () => {
  const { texts, records } = sales();
  const w = world({ records, texts });
  const ask = (name, method = "revision") =>
    w.services[method]({
      actor: w.people.bob,
      documentId: w.id("shared"),
      revisionId: w.id(name),
    });
  const expected = convert(texts.r7, records);
  const answer = await ask("r7");
  validateManagedModel("Revision", answer);
  assert.equal(answer.id, w.id("r7"));
  assert.equal(answer.contentHash, sha(texts.r7));
  assert.equal(answer.yaml, expected.yaml);
  assert.deepEqual(answer.convertedCharts, expected.convertedCharts);
  const { author, ...same } = await ask("r7", "revisionWithAuthor");
  assert.deepEqual(same, answer);
  assert.equal(author.displayName, "Carol");
  // The head is what is stored.
  const head = await ask("draft");
  assert.equal(head.yaml, HEAD);
  assert.equal("convertedCharts" in head, false);
});

test("a head that still holds an old chart is answered as stored", async () => {
  const { texts, records } = sales();
  const w = world({ records, texts: { ...texts, draft: texts.r7 } });
  const head = await w.services.revision({
    actor: w.people.bob,
    documentId: w.id("shared"),
    revisionId: w.id("draft"),
  });
  assert.equal(head.yaml, texts.r7);
  assert.equal("convertedCharts" in head, false);
  assert.deepEqual(w.calls, []);
});

test("the list of revisions converts each earlier one, on one read of the records", async () => {
  const { texts, records } = sales();
  const w = world({ records, texts });
  const { items } = await w.services.scan({
    actor: w.people.bob,
    documentId: w.id("shared"),
  });
  assert.deepEqual(
    items.map((item) => [item.yaml, item.convertedCharts?.length ?? null]),
    [
      [HEAD, null],
      [convert(texts.r8, records).yaml, 2],
      [convert(texts.r7, records).yaml, 2],
    ],
  );
  assert.deepEqual(w.calls, [["records", w.id("shared")]]);
});

test("a comparison is made of the texts as answered, both sides converted", async () => {
  const { texts, records } = sales();
  const w = world({ records, texts });
  const [before, after] = ["r7", "r8"].map((name) =>
    convert(texts[name], records),
  );
  const compared = await w.services.compare({
    actor: w.people.bob,
    documentId: w.id("shared"),
    baseRevisionId: w.id("r7"),
    targetRevisionId: w.id("r8"),
  });
  assert.equal(
    compared.exactYamlDiff,
    compareExactTexts({ before: before.yaml, after: after.yaml, kind: "doc" })
      .exactYamlDiff,
  );
  assert.ok(!compared.exactYamlDiff.includes(":::chart"));
  const history = await w.services.compareHistory({
    actor: w.people.bob,
    documentId: w.id("shared"),
    fromRevisionId: w.id("r7"),
    toRevisionId: w.id("r8"),
  });
  const lines = history.hunks.flatMap((hunk) => hunk.lines);
  assert.ok(lines.some((line) => line.startsWith("+::chart-asset")));
  assert.ok(!lines.some((line) => line.includes(":::chart")));
  assert.equal(history.summary.linesAdded, 1);
  assert.equal(history.summary.linesRemoved, 1);
  // The chart that is the same stands on both sides with the same reference.
  assert.equal(
    before.convertedCharts[0].reference,
    after.convertedCharts[0].reference,
  );
});

test("the same reference may stand for another source in another revision", () => {
  // Two old versions whose second chart has no record: one placeholder, two sources.
  const { records } = recordsOf(doc(REVENUE));
  const [one, two] = [COSTS, COSTS_CHANGED].map(
    (chart) => convert(doc(REVENUE, chart), records).convertedCharts[1],
  );
  assert.equal(one.reference, two.reference);
  assert.notEqual(one.yaml, two.yaml);
});

test("who may not read the draft's history gets nothing, before any record is read", async () => {
  const { texts, records } = sales();
  const w = world({ records, texts });
  const ids = { actor: w.people.alice, documentId: w.id("shared") };
  for (const ask of [
    () => w.services.revision({ ...ids, revisionId: w.id("r7") }),
    () =>
      w.services.compare({
        ...ids,
        baseRevisionId: w.id("r7"),
        targetRevisionId: w.id("r8"),
      }),
  ])
    await assert.rejects(ask, (error) =>
      ["not-found", "forbidden"].includes(error.code),
    );
  assert.deepEqual(w.calls, []);
});

/** A write transaction at a document's restored head, which an open proposal keeps as it is. */
function restoring({ records, text }) {
  const calls = [];
  const [documentId, headRevisionId] = [randomUUID(), randomUUID()];
  const document = {
    id: documentId,
    kind: "doc",
    title: "Sales",
    headRevisionId,
    publicationId: null,
    deletedAt: null,
    parentDocumentId: null,
  };
  const head = {
    id: headRevisionId,
    documentId,
    yaml: text,
    sourceBytes: Buffer.from(text),
    dependencies: [],
  };
  const tx = {
    write: () => {},
    query: async (sql) => {
      calls.push(sql);
      return { rows: [{ locked: false }], rowCount: 1 };
    },
    documents: {
      get: async () => document,
      ownedChartIds: async () => [],
      lockMany: async () => {},
    },
    revisions: { get: async () => head },
    documentBlocks: {
      pinned: async (...ids) => (calls.push(["pinned", ...ids]), []),
    },
    chartConversions: {
      list: async () => records,
      counterparts: async () => [],
      blocks: async () => (calls.push("newest blocks"), new Map()),
      busy: async (id, options) => (calls.push(["busy", options]), "proposal"),
    },
  };
  return { tx, calls, documentId, headRevisionId };
}

test("a restored text of a document never converted, or without a chart, is left alone", async () => {
  const conversion = createChartConversionServices({ store: {} });
  const restored = (world, text, kind = "doc") =>
    conversion.convertRestored(world.tx, {
      documentId: world.documentId,
      kind,
      text,
      requestId: "restore",
      rows: [],
    });
  const text = doc(REVENUE);
  for (const [records, restoredText, kind] of [
    [[], text, "doc"],
    [recordsOf(text).records, doc("Text."), "doc"],
    [recordsOf(text).records, text, "diagram"],
  ]) {
    const w = restoring({ records, text: restoredText });
    assert.equal(await restored(w, restoredText, kind), null);
    assert.deepEqual(w.calls, []);
  }
});

test("a restored text is converted with its own blocks, whoever else converts or edits", async () => {
  const text = doc(REVENUE);
  const w = restoring({ records: recordsOf(text).records, text });
  const result = await createChartConversionServices({
    store: {},
  }).convertRestored(w.tx, {
    documentId: w.documentId,
    kind: "doc",
    text,
    requestId: "restore",
    rows: [],
  });
  assert.deepEqual([result.status, result.reason], ["skipped", "proposal"]);
  // Neither the run's lock nor the newest version of the blocks was asked for.
  assert.deepEqual(w.calls, [
    ["pinned", w.documentId, w.headRevisionId],
    ["busy", { editing: false }],
  ]);
});

test("a restore is told every row its conversion will hold, in documents with records only", async () => {
  const text = doc(REVENUE);
  const { records } = recordsOf(text);
  const [original, own, theirs, open, taken, copy] = Array.from(
    { length: 6 },
    () => randomUUID(),
  );
  const w = restoring({ records, text });
  const at = await w.tx.documents.get();
  const { tx } = w;
  tx.documents.get = async (id) =>
    id === original
      ? { ...at, id, visibility: "shared" }
      : { ...at, lineage: { sourceDocumentId: original } };
  tx.documents.ownedChartIds = async () => [own];
  tx.chartConversions.counterparts = async () => [copy];
  const lists = {
    [w.documentId]: records,
    [original]: [{ chartId: theirs }],
    [copy]: [
      { chartId: open, owned: true, publishedAs: null },
      { chartId: taken, owned: true, publishedAs: randomUUID() },
    ],
  };
  tx.chartConversions.list = async (id) => lists[id];
  const conversion = createChartConversionServices({ store: {} });
  const rows = (kind = "doc", restored = text) =>
    conversion.restoredRows(tx, {
      documentId: w.documentId,
      kind,
      text: restored,
    });
  assert.deepEqual((await rows()).sort(), [original, own, theirs, open].sort());
  // Too many to hold: nothing is converted, and nothing more is locked.
  lists[original] = Array.from({ length: 1001 }, () => ({
    chartId: randomUUID(),
  }));
  assert.equal(await rows(), null);
  assert.equal(
    await conversion.convertRestored(tx, {
      documentId: w.documentId,
      kind: "doc",
      text,
      requestId: "restore",
      rows: null,
    }),
    null,
  );
  // Nothing to convert, or a document never converted: no row at all.
  assert.deepEqual(await rows("diagram"), []);
  assert.deepEqual(await rows("doc", doc("Text.")), []);
  lists[w.documentId] = [];
  assert.deepEqual(await rows(), []);
});

test("the conversion after a restore never locks a row: one it does not hold starts the restore again", async () => {
  const text = doc(REVENUE);
  const w = restoring({ records: recordsOf(text).records, text });
  const locks = [];
  w.tx.documents.lockMany = async (ids) => locks.push(ids);
  const chart = randomUUID();
  w.tx.documents.ownedChartIds = async () => [chart];
  const conversion = createChartConversionServices({ store: {} });
  const restored = (rows) =>
    conversion.convertRestored(w.tx, {
      documentId: w.documentId,
      kind: "doc",
      text,
      requestId: "restore",
      rows,
    });
  const lasts = [];
  const result = await settled(async (last) => {
    lasts.push(last);
    try {
      return await restored([]);
    } catch (error) {
      // Only the last attempt gives up, and keeps the restored text.
      if (!leavesRestoredText(error, last)) throw error;
      return "as stored";
    }
  });
  assert.equal(result, "as stored");
  assert.deepEqual(lasts, [false, false, true]);
  assert.equal((await restored([chart])).status, "skipped");
  assert.deepEqual(locks, []);
});

test("a conversion that cannot be made leaves the restored text; a fault takes the restore back", () => {
  for (const code of [
    "forbidden",
    "not-found",
    "capacity-exceeded",
    "content-too-large",
  ])
    assert.equal(leavesRestoredText(new StoreError(code), false), true, code);
  for (const error of [
    new StoreError("store-unavailable"),
    new StoreError("transaction-retry-required"),
    new TypeError("a mistake"),
    new Error("a fault"),
  ])
    for (const last of [false, true])
      assert.equal(leavesRestoredText(error, last), false, error.message);
});

test("asking who is busy leaves the editor out only when told to", async () => {
  const answer = async (options) => {
    const tx = {
      // Someone holds the editing lock, and no proposal is open.
      query: async (sql) => ({
        rows: /FROM public\.proposals/.test(sql)
          ? []
          : [{ editing_locks: true }],
      }),
    };
    return chartConversionRepositories(tx).chartConversions.busy(
      randomUUID(),
      options,
    );
  };
  assert.equal(await answer(), "editing");
  assert.equal(await answer({ editing: false }), null);
});
