import test from "node:test";
import assert from "node:assert/strict";
import {
  inventoryCharts,
  placeholderChartId,
} from "../../server/managed/chart-conversion.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  createChartHistory,
  PLACEHOLDERS,
  RECORDED,
} from "../../server/managed/chart-history.mjs";
import { createExportRecords } from "../../server/managed/export-records.mjs";
import {
  exportPartList,
  exportPartSet,
} from "../../server/managed/export-record-parts.mjs";
import { proposalAdapter } from "../../server/managed/routes/proposals.mjs";
import { referencesAdapter } from "../../server/managed/routes/references.mjs";
import { storyInlineReferenceText } from "../../server/managed/story-embeds.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

/**
 * DG-557: what the server derives from an earlier revision's text and sends
 * beside it (references, export parts) is of the text it answers, the one with
 * the old charts converted. The browser matches an embed by its place among
 * the directives, its name and its reference (`document-embeds.ts`).
 */
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ROOT, OLD, HEAD, PUBLICATION] = [id(1), id(2), id(3), id(4)];
const [CHART, INCLUDED, INCLUDED_OLD, INNER, HIDDEN] = [
  id(10),
  id(11),
  id(12),
  id(13),
  id(14),
];
const old = (title) =>
  `:::chart{type=bar title="${title}"}\nName,Value\nA,1\nB,3\n:::`;
const saved = (n) => `::chart-asset{ref=ws/${n}}`;
const TEXT = `# Sales\n\n${old("Revenue")}\n\n${saved(CHART)}\n\n::include{ref=ws/${INCLUDED}}\n`;
const INNER_TEXT = `# Costs\n\n${old("Costs")}\n\n${saved(INNER)}\n\n${saved(HIDDEN)}\n`;

const records = (text, kind = "doc") =>
  inventoryCharts({ kind, text }).charts.map(({ source }, i) => ({
    chartId: id(500 + i),
    sourceHash: source.hash,
    occurrence: source.occurrence,
    blockId: null,
  }));
const pin = (documentId, kind) => ({
  reference: `ws/${documentId}`,
  kind,
  documentId,
  revisionId: id(700),
  contentHash: "h",
  authority: {
    type: "publication",
    publicationId: `${documentId.slice(0, -3)}8${documentId.slice(-2)}`,
    targetDocumentId: documentId,
  },
});
const publicationOf = (documentId) =>
  pin(documentId, "x").authority.publicationId;

/** The services over one converted document that includes another one. */
function services({
  converted = true,
  head = HEAD,
  kind = "doc",
  text = TEXT,
} = {}) {
  const lists = {
    [ROOT]: records(text, kind),
    [INCLUDED]: records(INNER_TEXT),
  };
  const asked = [];
  const documents = Object.fromEntries(
    [
      [CHART, "chart"],
      [INNER, "chart"],
      [HIDDEN, "chart"],
      [INCLUDED, "doc"],
    ].map(([documentId, kind]) => [
      documentId,
      {
        id: documentId,
        kind,
        title: "Part",
        headRevisionId: id(701),
        publicationId: publicationOf(documentId),
        deletedAt: null,
      },
    ]),
  );
  const facts = {
    documents: {
      [ROOT]: { id: ROOT, kind, title: "Sales", headRevisionId: head },
    },
    revisions: {
      [OLD]: {
        id: OLD,
        documentId: ROOT,
        yaml: text,
        dependencies: [
          pin(CHART, "chart"),
          pin(INNER, "chart"),
          pin(HIDDEN, "chart"),
          pin(INCLUDED, "document"),
        ],
      },
    },
    publications: {
      [PUBLICATION]: {
        id: PUBLICATION,
        documentId: ROOT,
        revisionDocumentId: ROOT,
        revisionId: OLD,
        displayMetadata: { status: "recorded", title: "Sales" },
      },
    },
  };
  const read = [];
  const tx = {
    documents: {
      get: async (documentId) => {
        asked.push(documentId);
        return documents[documentId] ?? null;
      },
    },
    chartConversions: {
      list: async (documentId) =>
        !converted
          ? []
          : converted === "changed"
            ? lists[documentId].map((record) => ({
                ...record,
                sourceHash: "sha256:other",
              }))
            : lists[documentId],
    },
  };
  const actor = {};
  const resolution = createDocumentResolution({
    context: {
      store: { read: (fn) => fn(tx) },
      authenticate: async () => ({ now: new Date(0) }),
      load: async (_tx, _actor, _state, action) => {
        if (action === "document.write") throw new StoreError("not-found");
        return facts;
      },
      decide: (_facts, _actor, _now, action) => read.push(action),
    },
    sources: {
      selected: async (_tx, _actor, _state, { publicationId }) => {
        // No draft is this reader's to open.
        if (!publicationId) throw new StoreError("not-found");
        const target = Object.values(documents).find(
          (d) => d.publicationId === publicationId,
        );
        // The reader may not read this one.
        if (target.id === HIDDEN) throw new StoreError("not-found");
        const doc = target.kind === "doc";
        return {
          d: target,
          r: {
            id: doc ? INCLUDED_OLD : id(700),
            documentId: target.id,
            yaml: doc ? INNER_TEXT : "chart: '1'",
            dependencies: doc
              ? [pin(INNER, "chart"), pin(HIDDEN, "chart")]
              : [],
          },
          p: {
            id: publicationId,
            documentId: target.id,
            number: "1",
            displayMetadata: { status: "recorded", title: "Part" },
          },
          f: {
            documents: { [target.id]: { ownerId: "o" } },
            subjects: {
              o: {
                id: "00000000-0000-4000-8000-000000000999",
                displayName: "Olga",
              },
            },
          },
        };
      },
    },
  });
  /** The text a document's own read answers. */
  const textOf = async (documentId, yaml, title, keep) =>
    (
      await createChartHistory(tx).convert(
        {
          id: documentId,
          kind: documentId === ROOT ? kind : "doc",
          title,
          headRevisionId: head,
        },
        { id: OLD, documentId, yaml },
        keep,
      )
    )?.yaml ?? yaml;
  return { resolution, textOf, asked, read, actor };
}

/** The embeds the browser finds for `text`, by place, name and reference. */
const matched = (text, embeds) =>
  parseDocumentBody(text, documentBodyStart(text)).directives.flatMap(
    (directive, index) => {
      if (directive.ref?.form !== "ws") return [];
      const found = embeds.find(
        (embed) =>
          embed.directive === index &&
          embed.name === directive.name &&
          embed.reference === directive.attributes.ref,
      );
      return [[directive.attributes.ref, found?.status ?? null]];
    },
  );
const LISTED = `ws/${id(500)}`;
/** The one old chart of a text, as a reader of a publication is given it. */
const PLACED = `ws/${placeholderChartId(1)}`;
/** The ids each kind of reader is given: the document's history, a publication. */
const READERS = {
  "a revision": { keep: RECORDED, given: LISTED },
  "a publication": { keep: PLACEHOLDERS, given: PLACED },
};

for (const [name, ask] of [
  [
    "a revision",
    ({ resolution, actor }) =>
      resolution.revisionReferences({
        actor,
        documentId: ROOT,
        revisionId: OLD,
        convertCharts: true,
      }),
  ],
  [
    "a publication",
    ({ resolution, actor }) =>
      resolution.publicationReferences({
        actor,
        publicationId: PUBLICATION,
        convertCharts: true,
      }),
  ],
])
  test(`${name}: the embeds after a converted chart resolve, also in the included document`, async () => {
    const s = services();
    const { embeds } = await ask(s);
    const { keep, given } = READERS[name];
    const text = await s.textOf(ROOT, TEXT, "Sales", keep);
    assert.deepEqual(matched(text, embeds), [
      [given, null],
      [`ws/${CHART}`, "published"],
      [`ws/${INCLUDED}`, "published"],
    ]);
    const included = embeds.find((embed) => embed.name === "include");
    // The rights of the parts are asked as before: one stays restricted.
    assert.deepEqual(
      matched(
        // It is read as a publication, whoever reads the text around it.
        await s.textOf(INCLUDED, INNER_TEXT, "Part", PLACEHOLDERS),
        included.embeds,
      ),
      [
        [PLACED, null],
        [`ws/${INNER}`, "published"],
        [`ws/${HIDDEN}`, "restricted"],
      ],
    );
    // A given chart is never looked up, so it cannot be refused either.
    assert.ok(!s.asked.includes(id(500)));
    assert.deepEqual(
      exportPartSet({ embeds }, { audience: "internal" }).map((part) => [
        part.depth,
        part.name,
        part.status,
      ]),
      [
        [0, "chart-asset", "published"],
        [0, "include", "published"],
        [1, "chart-asset", "published"],
        [1, "chart-asset", "restricted"],
      ],
    );
  });

/** What the records say of the converted documents: all charts unchanged, or all changed since. */
const RECORD_SETS = { unchanged: true, changed: "changed" };
test("the references of a publication say nothing about what became of a chart, an included one's neither", async () => {
  const answers = [];
  for (const converted of Object.values(RECORD_SETS)) {
    const s = services({ converted });
    const answer = await s.resolution.publicationReferences({
      actor: {},
      publicationId: PUBLICATION,
      convertCharts: true,
    });
    const text = await s.textOf(ROOT, TEXT, "Sales", PLACEHOLDERS);
    const included = answer.embeds.find((embed) => embed.name === "include");
    const inner = await s.textOf(INCLUDED, INNER_TEXT, "Part", PLACEHOLDERS);
    // Text and references agree, in both documents.
    assert.ok(
      matched(text, answer.embeds)
        .slice(1)
        .every(([, s]) => s),
    );
    assert.ok(
      matched(inner, included.embeds)
        .slice(1)
        .every(([, s]) => s),
    );
    const parts = exportPartSet(answer, { audience: "internal" });
    answers.push(JSON.stringify({ answer, text, inner, parts }));
  }
  assert.equal(answers[0], answers[1]);
  assert.ok(!answers[0].includes(id(500)));
});

/**
 * A story: an old chart on a slide is no reference, the one it became is, so what follows moves.
 * Parts stand before and after the converted chart, on its slide and on the next one.
 */
const STORY = `# First\n\n${saved(INNER)}\n\n---\n\n# Sales\n\n${old("Revenue")}\n\n${saved(CHART)}\n\n---\n\n# More\n\n${saved(HIDDEN)}\n`;
for (const [name, method, target] of [
  ["revision", "revisionReferences", { documentId: ROOT, revisionId: OLD }],
  ["publication", "publicationReferences", { publicationId: PUBLICATION }],
])
  test(`a story's ${name}: each embed keeps its place in the text as answered`, async () => {
    const s = services({ kind: "story", text: STORY });
    const { embeds } = await s.resolution[method]({
      actor: {},
      convertCharts: true,
      ...target,
    });
    const { keep, given } = READERS[`a ${name}`];
    const text = await s.textOf(ROOT, STORY, "Sales", keep);
    assert.deepEqual(matched(storyInlineReferenceText(text), embeds), [
      [`ws/${INNER}`, "published"],
      [given, null],
      [`ws/${CHART}`, "published"],
      [`ws/${HIDDEN}`, "restricted"],
    ]);
    assert.ok(!s.asked.includes(id(500)));
  });

/** The export parts of a story, each at the place of its directive in the text as answered. */
for (const [name, method, target] of [
  ["revision", "revisionReferences", { documentId: ROOT, revisionId: OLD }],
  ["publication", "publicationReferences", { publicationId: PUBLICATION }],
])
  test(`a story's ${name}: the export parts before and after a converted chart are those of the text as answered`, async () => {
    const s = services({ kind: "story", text: STORY });
    const answer = await s.resolution[method]({
      actor: {},
      convertCharts: true,
      ...target,
    });
    const text = storyInlineReferenceText(
      await s.textOf(ROOT, STORY, "Sales", READERS[`a ${name}`].keep),
    );
    const { directives } = parseDocumentBody(text, documentBodyStart(text));
    assert.deepEqual(
      exportPartSet(answer, { audience: "internal" }).map((part, i) => [
        directives[answer.embeds[i].directive].attributes.ref,
        part.status,
        part.documentId ?? null,
      ]),
      [
        [`ws/${INNER}`, "published", INNER],
        [`ws/${CHART}`, "published", CHART],
        [`ws/${HIDDEN}`, "restricted", null],
      ],
    );
  });

test("the references of a text answered as stored are of the stored text", async () => {
  const stored = async (s, embeds, inner = INNER_TEXT) => {
    assert.deepEqual(matched(TEXT, embeds), [
      [`ws/${CHART}`, "published"],
      [`ws/${INCLUDED}`, "published"],
    ]);
    assert.deepEqual(
      matched(inner, embeds.find((e) => e.name === "include").embeds).filter(
        ([reference]) => ![LISTED, PLACED].includes(reference),
      ),
      [
        [`ws/${INNER}`, "published"],
        [`ws/${HIDDEN}`, "restricted"],
      ],
    );
  };
  // A publication read without the option (an MCP tool that saves the text).
  const plain = services();
  await stored(
    plain,
    (
      await plain.resolution.publicationReferences({
        actor: {},
        publicationId: PUBLICATION,
      })
    ).embeds,
  );
  // A head, and a document never converted.
  const never = services({ converted: false });
  await stored(
    never,
    (
      await never.resolution.publicationReferences({
        actor: {},
        publicationId: PUBLICATION,
        convertCharts: true,
      })
    ).embeds,
  );
  const head = services({ head: OLD });
  await stored(
    head,
    (
      await head.resolution.revisionReferences({
        actor: {},
        documentId: ROOT,
        revisionId: OLD,
      })
    ).embeds,
  );
  await assert.rejects(
    async () =>
      head.resolution.publicationReferences({
        actor: {},
        publicationId: PUBLICATION,
        convertCharts: "yes",
      }),
    (error) => error.code === "invalid-input",
  );
});

test("a revision read by a tool: a published include keeps its stored text, and its references are of that", async () => {
  // document_read and document_read_flattened read an include's publication without the option.
  const s = services({
    text: `# Sales\n\n${old("Revenue")}\n\n::include{ref=ws/${INCLUDED}}\n`,
  });
  const { embeds } = await s.resolution.revisionReferences({
    actor: {},
    documentId: ROOT,
    revisionId: OLD,
  });
  const include = embeds.find((embed) => embed.name === "include");
  assert.equal(include.directive, 1);
  assert.deepEqual(matched(INNER_TEXT, include.embeds), [
    [`ws/${INNER}`, "published"],
    [`ws/${HIDDEN}`, "restricted"],
  ]);
});

test("the routes ask for the converted text, a caller of the adapter only when it says so", async () => {
  const calls = [];
  const answer = async (input) => (calls.push(input), {});
  const adapter = referencesAdapter({
    resolution: { revisionReferences: answer, publicationReferences: answer },
  });
  await adapter.publicationReferences({
    actor: {},
    publicationId: "p",
    view: "live",
  });
  await adapter.publicationReferences({
    actor: {},
    publicationId: "p",
    view: "live",
    convertCharts: true,
  });
  assert.deepEqual(calls, [
    { actor: {}, publicationId: "p", view: "live" },
    { actor: {}, publicationId: "p", view: "live", convertCharts: true },
  ]);
});

test("an export record resolves the parts of the text the browser was answered", async () => {
  const asked = [];
  const stop = new StoreError("unavailable");
  const refuse = async (input) => {
    asked.push(input);
    throw stop;
  };
  const exporter = createExportRecords({
    context: { store: {} },
    sources: {},
    resolution: { revisionReferences: refuse, publicationReferences: refuse },
  });
  for (const source of [{ revisionId: OLD }, { publicationId: PUBLICATION }])
    await assert.rejects(
      exporter.record({
        actor: { id: "u", type: "user" },
        documentId: ROOT,
        requestId: id(900),
        input: {
          acknowledgeUngoverned: true,
          format: "pdf",
          audience: "internal",
          parts: exportPartList([]),
          ...source,
        },
      }),
      stop,
    );
  assert.deepEqual(
    asked.map((input) => input.convertCharts),
    [true, true],
  );
});

test("a published text or a review is answered as stored unless the caller asks for the converted one", async () => {
  const asked = [];
  const stored = { snapshot: { root: { yaml: TEXT } }, submitted: {} };
  const read = async (input) => {
    asked.push(input);
    return stored;
  };
  const none = () => {};
  const adapter = proposalAdapter({
    reviewServices: {
      submit: none,
      decide: none,
      approve: none,
      proposal: async () => ({ etag: '"e"' }),
    },
    readServices: {
      review: read,
      publication: none,
      publishedDocument: read,
      publicationSnapshot: read,
      scan: none,
      search: none,
    },
    pagination: { begin: none, page: none },
    tenantId: "t",
  });
  const calls = [
    ["getPublishedDocument", { actor: {}, documentId: ROOT }],
    ["getPublicationSnapshot", { actor: {}, publicationId: PUBLICATION }],
    ["getProposalSnapshot", { actor: {}, proposalId: id(20) }],
    ["getReview", { actor: {}, proposalId: id(20) }],
  ];
  for (const [method, input] of calls) {
    asked.length = 0;
    // As the MCP tools and the services that save what they read ask.
    const answer = await adapter[method](input);
    if (answer === stored) assert.equal(answer.snapshot.root.yaml, TEXT);
    assert.deepEqual(asked, [input], method);
    asked.length = 0;
    await adapter[method]({ ...input, convertCharts: true });
    assert.deepEqual(asked, [{ ...input, convertCharts: true }], method);
  }
});
