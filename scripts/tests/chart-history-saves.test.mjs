import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  inventoryCharts,
  placeholderChartId,
} from "../../server/managed/chart-conversion.mjs";
import { PLACEHOLDER_MESSAGE } from "../../server/managed/chart-history.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createChartConversionServices } from "../../server/managed/chart-conversion-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { StoreError, storeError } from "../../server/managed/store-errors.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";

/**
 * DG-557: the converted text of an earlier version is an answer, not a text to
 * save: its placeholder charts exist nowhere. And a restore, which saves the
 * stored text, holds every row its conversion needs from its first lock on.
 * Where those rows change meanwhile, it starts again, as a conversion does.
 */
const sha = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
const old = (title, ...rows) =>
  [`:::chart{type=bar title="${title}"}`, "Name,Value", ...rows, ":::"].join(
    "\n",
  );
const REVENUE = old("Revenue", "A,1", "B,3");
/** A whole text of each kind with these parts. */
const TEXTS = {
  doc: (...parts) => `# Sales {#h-000000000001}\n\n${parts.join("\n\n")}\n`,
  story: (...parts) =>
    `---\nstory: "1"\ntitle: Sales\n---\n\n## One {#one}\n\n${parts.join("\n\n")}\n`,
};
const place = (id) => `::chart-asset{ref="ws/${id}"}`;
const recordsOf = (kind, text) =>
  inventoryCharts({ kind, text, blocks: [] }).charts.map(({ source }) => ({
    chartId: randomUUID(),
    sourceHash: source.hash,
    occurrence: source.occurrence,
    blockId: null,
    owned: true,
    deleted: false,
    publishedAs: null,
  }));
// The engine a story is compiled with, from this tree's own source.
const work = await mkdtemp(join(tmpdir(), "atlas-chart-history-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const contentCompatibility = createContentCompatibility({
  loadEngine: () => engine,
});
const STORY_DESIGN = await readFile(sampleDesignFile(), "utf8");
const NAMES = [
  ...["alice-personal", "bob-personal", "team"],
  ...["T", "shared", "draft", "r7", "r8", "p7", "p8", "alice", "bob"],
];
/** A row as the store reads it back: what was not given is not there. */
const present = (row) =>
  Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  );
const AT = "2026-12-31T00:00:00.000Z";

/**
 * The content services over the policy fixture: `shared` of `kind`, with
 * `records`, its head an ordinary text and r7 a version with an old chart.
 * bob may change it, alice only reads its folder. A private one is alice's.
 */
function world({
  kind = "doc",
  visibility = "shared",
  records = [],
  earlier = TEXTS[kind](REVENUE),
  current = TEXTS[kind]("Now."),
} = {}) {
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
  const { facts, actors } = named(fixture());
  facts.administrator = null;
  facts.limits.maxClosureBytes = 1_000_000;
  facts.assetGrants = {};
  const documentId = id("shared");
  const text = TEXTS[kind];
  const document = facts.documents[documentId];
  Object.assign(document, {
    kind,
    title: "Sales",
    visibility,
    createdAt: AT,
    updatedAt: AT,
    ...(visibility === "private" && {
      publicationId: null,
      authorId: id("alice"),
    }),
  });
  const revision = (name, yaml) =>
    Object.assign(facts.revisions[id(name)], {
      yaml,
      sourceBytes: Buffer.from(yaml),
      contentHash: sha(yaml),
      byteLength: Buffer.byteLength(yaml),
      actorId: document.authorId,
      createdAt: AT,
      summary: name,
      schemaVersion: "1",
      rendererVersion: "fixture",
      diagnostics: [],
      dependencies: [],
      assetIds: [],
      parentRevisionId: null,
      restoredFromRevisionId: null,
      manifest: {
        version: 2,
        registrationSnapshot: null,
        catalogSnapshots: [],
      },
    });
  revision("draft", current);
  revision("r7", earlier);
  revision("r8", earlier);
  facts.publications[id("p8")].displayMetadata = {
    status: "recorded",
    kind,
    title: "Sales",
    summary: "",
  };
  const people = Object.fromEntries(
    ["alice", "bob"].map((name) => [
      name,
      { ...actors[id(name)], sessionId: randomUUID() },
    ]),
  );
  const calls = {
    records: 0,
    locks: [],
    appended: [],
    transactions: 0,
    reads: 0,
  };
  const hooks = {
    busy: () => "proposal",
    charts: () => [],
    copies: () => [],
  };
  // What is stored beside the fixture, in order; a step taken back takes its own along.
  const stored = [];
  const undoing = async (work) => {
    const before = stored.length,
      documents = Object.entries(facts.documents).map(([k, d]) => [
        k,
        d,
        { ...d },
      ]),
      revisions = { ...facts.revisions };
    try {
      return await work();
    } catch (error) {
      stored.length = before;
      facts.documents = Object.fromEntries(
        documents.map(([k, d, was]) => [k, Object.assign(d, was)]),
      );
      facts.revisions = revisions;
      throw error;
    }
  };
  const tx = {
    policyEpoch: 9,
    canWrite: () => true,
    write() {},
    query: async () => ({ rows: [{ locked: true }], rowCount: 1 }),
    attempt: undoing,
    audit: { append: async () => void stored.push("audit") },
    idempotency: {
      lockOnly: async () => {},
      getBounded: async () => ({ record: null, metadataBytes: 0 }),
      putBounded: async () => (stored.push("receipt"), { metadataBytes: 0 }),
    },
    overrideBases: { list: async () => [] },
    comments: { chartAnchorThreads: async () => [] },
    assetUploads: {
      listUsable: async () => [],
      linkedInDocument: async () => [],
      filedInMedia: async () => [],
      byteLengths: async () => ({}),
    },
    sessions: {
      getValid: async ({ id: session }) => ({
        id: session,
        subjectId: Object.values(people).find((p) => p.sessionId === session)
          .id,
      }),
    },
    readModels: {
      subjects: { get: async ({ id: key }) => facts.subjects[key] },
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0, headers: 0 }),
        subjects: { get: async ({ id: key }) => facts.subjects[key] },
        folders: { areaSlots: async () => [] },
        catalogs: { readRegistrationSlots: async () => ({ slots: [] }) },
        documents: {
          getProjectionRecord: async ({ id: key }) => facts.documents[key],
        },
      }),
    },
    documents: {
      get: async (key) => {
        if (!facts.documents[key]) throw new StoreError("not-found");
        return facts.documents[key];
      },
      publishedAsBase: async () => null,
      ownedChartIds: async () => hooks.charts(),
      lockIds: async (list) => {
        calls.locks.push(["restore", ...list]);
      },
      lockMany: async (list) => {
        calls.locks.push(["conversion", ...list]);
      },
      createWithRevision: async ({ revision: added, ...made }) => {
        const key = made.id ?? randomUUID();
        calls.appended.push(Buffer.from(added.sourceBytes).toString());
        stored.push(made.kind, "revision", "audit");
        const headRevisionId = randomUUID();
        facts.revisions[headRevisionId] = {
          ...facts.revisions[id("r8")],
          ...added,
          id: headRevisionId,
          documentId: key,
          yaml: Buffer.from(added.sourceBytes).toString(),
        };
        return (facts.documents[key] = {
          ...document,
          lineage: null,
          publishedAs: null,
          ...present(made),
          id: key,
          headRevisionId,
          publicationId: null,
          authorId: made.ownerId,
          version: "1",
        });
      },
      append: async ({ revision: added }) => {
        const key = randomUUID();
        const yaml = Buffer.from(added.sourceBytes).toString();
        calls.appended.push(yaml);
        stored.push("revision", "audit");
        facts.revisions[key] = {
          valid: true,
          lineage: null,
          reviewBasePublicationId: null,
          ...facts.revisions[document.headRevisionId],
          ...present(added),
          id: key,
          yaml,
          contentHash: sha(added.sourceBytes),
          // As the store keeps each reference, with what its hash is of.
          dependencies: added.dependencies.map((pin) => ({
            ...pin,
            hashMeaning: "yaml-bytes",
          })),
        };
        document.headRevisionId = key;
        document.version = String(Number(document.version) + 1);
        return document;
      },
    },
    revisions: { get: async (key) => facts.revisions[key] },
    publications: { get: async (key) => facts.publications[key] },
    // The tests' own story design, published where everyone here may read it.
    presentationTemplates: {
      publications: async () => [
        {
          publicationId: id("p8"),
          documentId,
          revisionId: "story design",
          createdAt: AT,
        },
      ],
      revisionText: async () => ({ text: STORY_DESIGN }),
    },
    designRecords: { packagePublications: async () => [] },
    documentBlocks: { pinned: async () => [], heads: async () => [] },
    chartConversions: {
      list: async (key) => {
        calls.records++;
        if (key === documentId) return records;
        // A copy's own chart, which no chart of the original is linked to yet.
        return hooks.copies(stored).includes(key)
          ? [{ ...recordsOf("doc", TEXTS.doc(REVENUE))[0], documentId: key }]
          : [];
      },
      counterparts: async () => hooks.copies(stored),
      authored: async () => new Map(),
      recordRevision: async () => void stored.push("record"),
      recordChart: async () => void stored.push("record"),
      blocks: async () => new Map(),
      busy: async () => hooks.busy(),
    },
  };
  const reading = { ...tx, canWrite: () => false };
  // As the store does: whatever is thrown inside comes out as its own error.
  const mapped = async (work) => {
    try {
      return await work();
    } catch (error) {
      throw storeError(error, "callback");
    }
  };
  const store = {
    read: (fn) => (calls.reads++, mapped(() => fn(reading))),
    transaction: (fn) => (
      calls.transactions++,
      mapped(() => undoing(() => fn(tx)))
    ),
  };
  const services = createContentServices({
    store,
    tenantId: id("T"),
    contentCompatibility,
    clock: () => NOW,
    factsLoader: {
      load: async (_tx, { resource }) => {
        const known = { document: facts.documents, revision: facts.revisions };
        if (known[resource?.kind] && !known[resource.kind][resource.id])
          throw new StoreError("not-found");
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
  });
  const common = (person) => ({
    actor: people[person],
    documentId,
    requestId: "req",
    ifMatch: aggregateEtag({
      tenantId: id("T"),
      kind: "document",
      id: documentId,
      version: document.version,
    }),
  });
  return {
    id,
    documentId,
    calls,
    hooks,
    stored,
    text,
    conversion: createChartConversionServices({ store }),
    create: (yaml, folder, options = {}) =>
      services[kind === "story" ? "createStory" : "create"]({
        actor: people[folder === "shared" ? "bob" : "alice"],
        requestId: "req",
        input: {
          folderId: folder === "shared" ? id("team") : id(folder),
          title: "New",
          yaml,
          ...(kind !== "story" && {
            kind,
            schemaVersion: "1",
            dependencySelections: [],
          }),
        },
        ...options,
      }),
    chart: (key) => facts.documents[key],
    head: () => facts.revisions[document.headRevisionId].yaml,
    save: (yaml, { person, dryRun } = {}) =>
      services.save({
        ...common(person ?? (visibility === "private" ? "alice" : "bob")),
        input: {
          expectedRevisionId: document.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "",
        },
        ...(dryRun && { dryRun }),
      }),
    copy: () =>
      services.copy({
        actor: people.alice,
        requestId: "req",
        destinationFolderId: id("alice-personal"),
        input: { sourcePublicationId: id("p8") },
      }),
    restore: () =>
      services.restoreRevision({
        ...common(visibility === "private" ? "alice" : "bob"),
        input: {
          expectedRevisionId: document.headRevisionId,
          revisionId: id("r7"),
          summary: "",
        },
      }),
  };
}
const refused = async (work) => {
  try {
    await work;
  } catch (error) {
    return error;
  }
  return assert.fail("The save must be refused.");
};
const placeholder = place(placeholderChartId(1));
const said = (diagnostics, text) =>
  diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => [d.code, d.message, d.range && text.slice(...d.range)]);

for (const kind of ["doc", "story"])
  for (const visibility of ["shared", "private"])
    test(`a ${visibility} ${kind} that was converted refuses a chart only an earlier version shows`, async () => {
      const text = TEXTS[kind];
      const records = recordsOf(kind, text(REVENUE));
      const w = world({ kind, visibility, records });
      const second = place(placeholderChartId(2));
      const sent = text(placeholder, "Between.", second);
      const error = await refused(w.save(sent));
      assert.equal(error.code, "invalid-content");
      // One sentence at each line, and nothing else said there.
      assert.deepEqual(said(error.diagnostics, sent), [
        ["ref-missing", PLACEHOLDER_MESSAGE, placeholder],
        ["ref-missing", PLACEHOLDER_MESSAGE, second],
      ]);
      // And so does the answer itself, with the line of each.
      const answer = writeError(error);
      assert.equal(answer.status, 422);
      const sentence = `Content failed validation: ${PLACEHOLDER_MESSAGE}`;
      if (kind === "doc") assert.equal(answer.message, sentence);
      // What else this story lacks comes after it, and says nothing of the charts.
      assert.ok(answer.message.startsWith(sentence));
      assert.ok(!/does not exist/.test(JSON.stringify(error.storyProblems)));
      const lines = sent.split("\n");
      assert.deepEqual(
        answer.problems.slice(0, kind === "doc" ? undefined : 2),
        [placeholder, second].map((line) => ({
          message: PLACEHOLDER_MESSAGE,
          sceneId: null,
          line: lines.indexOf(line) + 1,
        })),
      );
      // A dry run says the same.
      const dry = await refused(w.save(sent, { dryRun: true }));
      assert.deepEqual(dry.diagnostics, error.diagnostics);
      assert.deepEqual(dry.storyProblems, error.storyProblems);
      assert.deepEqual(w.calls.appended, []);
    });

test("a document that was never converted answers a placeholder as before", async () => {
  const w = world();
  const sent = w.text(placeholder);
  const error = await refused(w.save(sent));
  assert.equal(error.code, "invalid-content");
  const [[code, message]] = said(error.diagnostics, sent);
  assert.equal(code, "ref-missing");
  assert.notEqual(message, PLACEHOLDER_MESSAGE);
  // A private one keeps such a draft, as before.
  const draft = world({ visibility: "private" });
  await draft.save(sent);
  assert.deepEqual(draft.calls.appended, [sent]);
});

test("the records are asked for only when a text places a placeholder", async () => {
  const records = recordsOf("doc", TEXTS.doc(REVENUE));
  const w = world({ records });
  for (const part of ["More.", `The id ${placeholderChartId(1)}.`])
    await w.save(w.text(part));
  assert.equal(w.calls.records, 0);
  assert.equal(w.calls.appended.length, 2);
});

test("who may not change the document is refused first, and hears nothing of its records", async () => {
  const records = recordsOf("doc", TEXTS.doc(REVENUE));
  const answers = [];
  for (const world_ of [world({ records }), world()]) {
    const error = await refused(
      world_.save(world_.text(placeholder), { person: "alice" }),
    );
    answers.push([error.code, error.message, error.diagnostics]);
    assert.equal(world_.calls.records, 0);
  }
  assert.ok(["not-found", "forbidden"].includes(answers[0][0]));
  assert.deepEqual(answers[0], answers[1]);
});

test("a restore takes the rows of its conversion with its first locks, in one step", async () => {
  const records = recordsOf("doc", TEXTS.doc(REVENUE));
  const chart = randomUUID();
  const w = world({ records });
  w.hooks.charts = () => [chart];
  await w.restore();
  const [first, ...later] = w.calls.locks;
  assert.equal(first[0], "restore");
  for (const id of [w.documentId, chart]) assert.ok(first.includes(id));
  assert.deepEqual(later, []);
  assert.equal(w.head(), w.text(REVENUE));
  // A document that was never converted locks nothing more than before.
  const plain = world();
  plain.hooks.charts = () => [chart];
  await plain.restore();
  assert.ok(!plain.calls.locks.flat().includes(chart));
});

test("a restore whose conversion cannot be made keeps the stored text", async () => {
  const records = recordsOf("doc", TEXTS.doc(REVENUE));
  for (const code of ["not-found", "capacity-exceeded", "content-too-large"]) {
    const w = world({ records });
    w.hooks.busy = () => {
      throw new StoreError(code);
    };
    const { value } = await w.restore();
    assert.equal(value.yaml, w.text(REVENUE), code);
    assert.deepEqual(w.calls.appended, [w.text(REVENUE)]);
  }
});

test("a restore whose conversion finds other rows each time ends with the stored text", async () => {
  const records = recordsOf("doc", TEXTS.doc(REVENUE));
  const w = world({ records });
  // Another chart whenever it is asked: the rows held are never those needed.
  w.hooks.charts = () => [randomUUID()];
  const { value } = await w.restore();
  assert.equal(value.yaml, w.text(REVENUE));
  assert.equal(w.head(), w.text(REVENUE));
  assert.equal(w.calls.transactions, 3);
});

/** A document whose head holds an old chart, ready to be converted. */
function convertible() {
  const text = TEXTS.doc(REVENUE);
  const w = world({ records: recordsOf("doc", text), current: text });
  w.hooks.busy = () => null;
  return w;
}
/** How the rows of a conversion move: seen before it writes, or after. */
const MOVES = {
  // A chart added between two looks at the document's charts.
  "a new chart": (w, moves) => {
    w.hooks.charts = () => (moves() ? [randomUUID()] : []);
  },
  // A copy converted meanwhile, seen when its charts are linked, at the end.
  "a converted copy": (w, moves) => {
    const copy = randomUUID();
    w.hooks.copies = (stored) =>
      stored.includes("chart") && moves() ? [copy] : [];
  },
};
const PATHS = {
  convertDocument: {
    run: (w) => w.conversion.convertDocument(w.documentId),
    starts: (w) => w.calls.transactions,
  },
  previewDocument: {
    run: (w) => w.conversion.previewDocument(w.documentId),
    starts: (w) => w.calls.reads,
    // It ends before the first write, so it never looks at the copies' charts again.
    moves: ["a new chart"],
  },
  restore: { run: (w) => w.restore(), starts: (w) => w.calls.transactions },
};
for (const [
  path,
  { run, starts, moves = Object.keys(MOVES) },
] of Object.entries(PATHS))
  for (const move of moves) {
    test(`${path}: rows that move once (${move}) start it again, and it is converted`, async () => {
      const w = convertible();
      const before = w.head();
      MOVES[move](w, () => starts(w) < 2);
      const answer = await run(w);
      assert.equal(starts(w), 2);
      if (path === "previewDocument") {
        assert.equal(answer.status, "would-convert");
        assert.deepEqual(w.stored, []);
        assert.equal(w.head(), before);
        return;
      }
      const placed = /^::chart-asset\{ref="ws\/([0-9a-f-]{36})"/m.exec(
        w.head(),
      );
      assert.ok(placed && !w.head().includes(":::chart"));
      assert.equal(w.chart(placed[1]).kind, "chart");
      // The chart once, not once for each start.
      assert.equal(w.stored.filter((what) => what === "chart").length, 1);
      if (path === "restore") assert.equal(answer.value.yaml, w.head());
      else assert.equal(answer.status, "converted");
    });

    test(`${path}: rows that move each time (${move}) end it after three starts, with nothing converted`, async () => {
      const w = convertible();
      const before = w.head();
      MOVES[move](w, () => true);
      if (path === "restore") {
        const { value } = await run(w);
        assert.equal(value.yaml, w.text(REVENUE));
        // The restored version alone: no chart, no record, no converted version.
        assert.deepEqual(w.stored, ["revision", "audit"]);
      } else {
        const error = await refused(run(w));
        assert.ok(error instanceof StoreError);
        assert.equal(error.code, "conflict");
        assert.deepEqual(w.stored, []);
        assert.equal(w.head(), before);
      }
      assert.equal(starts(w), 3);
    });
  }

test("a fault while the restored text is converted takes the whole restore back", async () => {
  const records = recordsOf("doc", TEXTS.doc(REVENUE));
  for (const fault of [
    new StoreError("store-unavailable"),
    new StoreError("transaction-retry-required"),
    new TypeError("a mistake"),
  ]) {
    const w = world({ records });
    w.hooks.busy = () => {
      throw fault;
    };
    const before = w.head();
    const error = await refused(w.restore());
    // The store hands on its own errors, and any other as its outage's cause.
    if (fault instanceof StoreError) assert.equal(error, fault);
    else {
      assert.equal(error.code, "store-unavailable");
      assert.equal(error.cause, fault);
    }
    assert.equal(w.calls.transactions, 1);
    assert.deepEqual(w.stored, []);
    assert.equal(w.head(), before);
  }
});

/** A whole new text of each kind, which can be stored as it is. */
const NEW = {
  doc: TEXTS.doc,
  story: (...parts) =>
    `---\nkind: customer-pitch\ntemplate: corporate\ntitle: New\ncustomer: Example\nstory:\n  scenes:\n    - type: slide\n      id: s-open\n  routes:\n    - { title: Main, id: rt-main, default: true, stops: [s-open] }\n---\n\n--- {#s-open}\n# Opening\n\n${parts.join("\n\n")}\n`,
};
for (const kind of ["doc", "story"])
  for (const folder of ["shared", "alice-personal"])
    test(`a new ${kind} in ${folder === "shared" ? "a shared folder" : "a person's own area"} with a chart only an earlier version shows is refused, and nothing is stored`, async () => {
      const w = world({ kind, records: recordsOf(kind, TEXTS[kind](REVENUE)) });
      const sent = NEW[kind]("Kept.", placeholder);
      const error = await refused(
        w.create(sent, folder, { idempotencyKey: randomUUID() }),
      );
      assert.equal(error.code, "invalid-content");
      assert.equal(writeError(error).status, 422);
      // For that line, and nothing else.
      assert.deepEqual(
        said(error.diagnostics, sent).map(([code, , range]) => [code, range]),
        [["ref-missing", placeholder]],
      );
      // No document, version, audit row or receipt.
      assert.deepEqual(w.stored, []);
      assert.equal(w.calls.transactions, 0);
      // Without that line the same create stores all four.
      await w.create(NEW[kind]("Kept."), folder, {
        idempotencyKey: randomUUID(),
      });
      assert.deepEqual(w.stored, [kind, "revision", "audit", "receipt"]);
    });

test("a restore is not a save of a shown text: a stored one with a placeholder comes back", async () => {
  // Kept by a private draft before the document was converted.
  const earlier = TEXTS.doc(placeholder);
  const records = recordsOf("doc", TEXTS.doc(REVENUE));
  const w = world({ visibility: "private", records, earlier });
  assert.equal((await w.restore()).value.yaml, earlier);
  assert.equal(
    (await refused(w.save(`${earlier}\nMore.\n`))).code,
    "invalid-content",
  );
});

test("a copy of a publication holds the stored charts, never the ones its readers are shown", async () => {
  for (const kind of ["doc", "story"]) {
    const text = TEXTS[kind](REVENUE, "Between.", old("Costs", "A,5"));
    const w = world({ kind, records: recordsOf(kind, text), earlier: text });
    await w.copy();
    assert.deepEqual(w.calls.appended, [text]);
    assert.equal(w.calls.records, 0);
  }
});
