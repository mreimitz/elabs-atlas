/**
 * DG-557: a document, story or whiteboard made from a template by the
 * template's ID (`content-services.mjs` `createFromTemplate`): its own copies
 * of the template's charts, what each member of the request means, and every
 * refusal, none of which leaves anything behind.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parse } from "yaml";
import {
  filledTemplate,
  placedCopies,
} from "../../server/managed/document-from-template.mjs";
import { inventoryCharts } from "../../server/managed/chart-conversion.mjs";
import { PLACEHOLDER_TEXT_MAX_BYTES } from "../../server/managed/fill-size.mjs";
import {
  chartText,
  place,
  sha,
  TEMPLATE,
  templateEngine,
  templateWorld,
} from "./helpers/template-world.mjs";

const built = await templateEngine();
after(built.close);
const world = (options) => templateWorld(built, options);

const make = (
  w,
  {
    who = "bob",
    folder = "team",
    title = "Q1",
    template = w.templateId,
    publicationId,
    design,
    ...more
  } = {},
) =>
  w.services.createFromTemplate({
    actor: w.people[who],
    templateDocumentId: template,
    requestId: "req",
    input: {
      folderId: w.id(folder),
      title,
      ...(publicationId === undefined ? {} : { publicationId }),
      ...(design === undefined ? {} : { design }),
    },
    ...more,
  });
/** Refused as `expected` says, with nothing stored. */
async function refused(w, options, expected) {
  await assert.rejects(make(w, options), expected);
  assert.deepEqual(w.stored, []);
}
const because = (refusal) => ({ code: "owned-chart-refused", refusal });
/** The published version of the template's chart `chartId`. */
const publishedChart = (w, chartId) =>
  w.facts.revisions[
    w.facts.publications[w.facts.documents[chartId].publicationId].revisionId
  ];

const rewriteChart = (w, text) =>
  Object.assign(publishedChart(w, w.own[0]), {
    yaml: text,
    sourceBytes: Buffer.from(text),
    contentHash: sha(text),
  });

for (const kind of ["doc", "story", "whiteboard"])
  test(`a ${kind} made from a template has its own copies of the charts, and places them`, async () => {
    const w = world({ kind });
    const { value } = await make(w);
    const [made, ...copies] = w.documentsStored();
    assert.equal(value.id, made.document);
    assert.equal(made.kind, kind);
    assert.equal(made.made.title, "Q1");
    assert.equal(made.made.folderId, w.id("team"));
    assert.equal(copies.length, 2);
    for (const copy of copies) {
      assert.equal(copy.kind, "chart");
      assert.equal(copy.made.parentDocumentId, made.document);
      assert.equal(copy.made.folderId, made.made.folderId);
      assert.equal(copy.made.visibility, made.made.visibility);
      assert.ok(!w.own.includes(copy.document));
    }
    assert.deepEqual(
      copies.map((copy) => copy.yaml),
      [chartText(0), chartText(1)],
    );
    // The text is the template's own, named, with nothing but the IDs swapped.
    const ids = copies.map((copy) => copy.document);
    assert.equal(made.yaml, TEMPLATE[kind](ids).replace("{{title}}", "Q1"));
  });

test("the new document is pinned to the first version of its own charts", async () => {
  const w = world();
  await make(w);
  const [made, ...copies] = w.documentsStored();
  const byReference = (a, b) => (a.reference < b.reference ? -1 : 1);
  assert.deepEqual(
    made.dependencies
      .map((pin) => ({
        reference: pin.reference,
        documentId: pin.documentId,
        revisionId: pin.revisionId,
        contentHash: pin.contentHash,
        authority: pin.authority,
      }))
      .sort(byReference),
    copies
      .map((copy) => ({
        reference: `ws/${copy.document}`,
        documentId: copy.document,
        revisionId: w.facts.documents[copy.document].headRevisionId,
        contentHash: sha(copy.yaml),
        authority: { type: "direct" },
      }))
      .sort(byReference),
  );
});

test("a chart the template owns but does not place is not copied", async () => {
  const w = world({ text: ([first]) => `# {{title}}\n\n${place(first)}\n` });
  await make(w);
  const [, ...copies] = w.documentsStored();
  assert.deepEqual(
    copies.map((copy) => copy.yaml),
    [chartText(0)],
  );
});

test("a chart of the library stays the library's chart", async () => {
  const w = world();
  const [own, library] = w.own;
  w.facts.documents[library].parentDocumentId = null;
  await make(w);
  const [made, ...copies] = w.documentsStored();
  assert.equal(copies.length, 1);
  assert.ok(made.yaml.includes(place(library)));
  assert.ok(made.yaml.includes(place(copies[0].document)));
  assert.ok(!made.yaml.includes(own));
});

test("the template as it was published is used, never its draft", async () => {
  const w = world();
  const template = w.facts.documents[w.templateId];
  const text = "# Not ready\n";
  const draft = {
    ...w.facts.revisions[template.headRevisionId],
    id: randomUUID(),
    yaml: text,
    sourceBytes: Buffer.from(text),
    contentHash: sha(text),
  };
  w.facts.revisions[draft.id] = draft;
  template.headRevisionId = draft.id;
  await make(w);
  assert.match(w.documentsStored()[0].yaml, /^# Q1/);
});

test("the pictures of a board are in the new board's own Media, under their names there", async () => {
  const w = world({ kind: "whiteboard", charts: 1 });
  const picture = w.addPicture("Site plan");
  w.republish(
    `${w.templateText}  - { id: im1, type: image, media: ${picture}, box: { x: 0, y: 300, w: 10, h: 10 } }\n`,
    { assetIds: [picture] },
  );
  const { value } = await make(w);
  assert.deepEqual(w.documentsStored()[0].added.assetIds, [picture]);
  assert.deepEqual(
    w.media
      .filter((item) => item.documentId === value.id)
      .map((item) => [item.assetId, item.name]),
    [[picture, "Site plan"]],
  );
});

// ── The publication ─────────────────────────────────────────────────────────

test("the answer names the publication the document was made from", async () => {
  const w = world();
  const named = await make(w, { publicationId: w.publicationId() });
  const unnamed = await make(w);
  assert.equal(named.value.templatePublicationId, w.publicationId());
  assert.equal(unnamed.value.templatePublicationId, w.publicationId());
});

test("a template published again since the caller looked is precondition-failed", async () => {
  const w = world();
  const publicationId = w.publicationId();
  w.republish();
  await refused(w, { publicationId }, { code: "precondition-failed" });
  assert.equal(w.calls.transactions, 0);
});

test("one published again while a named create is under way is precondition-failed too", async () => {
  const w = world();
  const publicationId = w.publicationId();
  w.hooks.beforeWrite = () => void w.republish();
  await refused(w, { publicationId }, { code: "precondition-failed" });
  assert.equal(w.calls.transactions, 1);
});

test("a create that named none is made again from the new publication", async () => {
  const w = world();
  let times = 0;
  w.hooks.beforeWrite = () => {
    if (times++ === 0)
      w.republish(w.templateText.replace("{{title}}", "{{title}} again"));
  };
  const { value } = await make(w);
  assert.equal(value.templatePublicationId, w.publicationId());
  assert.match(w.documentsStored()[0].yaml, /^# Q1 again/);
  assert.equal(w.documentsStored().length, 3);
});

test("a template that never stands still ends as a conflict", async () => {
  const w = world();
  w.hooks.beforeWrite = () => void w.republish();
  await refused(w, {}, { code: "conflict" });
  assert.equal(w.calls.transactions, 3);
});

for (const kind of ["doc", "whiteboard"])
  test(`a chart published again in between is not copied as it was (${kind})`, async () => {
    const w = world({ kind });
    w.hooks.beforeWrite = () => {
      const chart = w.facts.documents[w.own[0]];
      const publication = w.facts.publications[chart.publicationId];
      const next = { ...publishedChart(w, w.own[0]), id: randomUUID() };
      w.facts.revisions[next.id] = next;
      w.facts.proposals[publication.proposalId].submittedRevisionId = next.id;
      publication.revisionId = next.id;
      chart.headRevisionId = next.id;
    };
    await refused(
      w,
      { publicationId: w.publicationId() },
      { code: "precondition-failed" },
    );
  });

// ── A template whose older charts were converted, not published again ───────

const oldChart = (title, value, type = "bar") =>
  `:::chart{type=${type} title="${title}"}\nName,Value\nA,${value}\nB,3\n:::`;
const BLOCK_ID = "11111111-1111-4111-8111-111111111111";
const oldBlock = (type = "bar") => ({
  id: BLOCK_ID,
  kind: "chart",
  title: "Costs",
  definition: `type: ${type}\ntitle: Costs\ndata: |\n  Name,Value\n  A,5\n  B,6\n`,
});
const showsBlock = `::block{ref="blk/${BLOCK_ID}"}`;
/** What the conversion makes of the charts of a published text. */
const assetsOf = (kind, text, blocks = []) =>
  inventoryCharts({ kind, text, blocks, documentTitle: "Monthly report" })
    .charts.map((chart) => chart.asset)
    .filter(Boolean);
/** A template of `text`, converted after it was published. */
function convertedWorld(kind, text, blocks) {
  const w = world({ kind });
  w.publishOld(text, blocks);
  w.convertTemplate();
  return w;
}
/** The new document holds exactly `assets` as its own charts, and places and pins them. */
function holdsOwnCharts(w, assets, titles) {
  const [made, ...copies] = w.documentsStored();
  assert.deepEqual(
    copies.map((copy) => copy.yaml),
    assets,
  );
  for (const [i, copy] of copies.entries()) {
    assert.equal(copy.kind, "chart");
    assert.equal(copy.made.parentDocumentId, made.document);
    assert.equal(copy.made.folderId, made.made.folderId);
    assert.equal(copy.made.visibility, made.made.visibility);
    assert.equal(copy.made.title, titles?.[i] ?? parse(copy.yaml).title);
    const { valid, diagnostics, schemaVersion } = copy.added;
    assert.deepEqual([valid, diagnostics, schemaVersion], [true, [], "1"]);
    assert.ok(!w.own.includes(copy.document));
  }
  const ids = copies.map((copy) => copy.document);
  assert.deepEqual(
    [...made.yaml.matchAll(/ref="?ws\/([0-9a-f-]{36})/g)].map((m) => m[1]),
    ids,
  );
  assert.doesNotMatch(made.yaml, /00000000-0000-4000-8000-|:::chart|::block/);
  assert.deepEqual(
    made.dependencies.map((pin) => [
      pin.kind,
      pin.reference,
      pin.documentId,
      pin.revisionId,
      pin.contentHash,
      pin.authority,
    ]),
    copies.map((copy) => [
      "chart",
      `ws/${copy.document}`,
      copy.document,
      w.facts.documents[copy.document].headRevisionId,
      sha(copy.yaml),
      { type: "direct" },
    ]),
  );
  assert.deepEqual([made.added.valid, made.added.diagnostics], [true, []]);
  return made;
}
const OLD_DOC = `# {{title}} {#h-000000000001}\n\n${oldChart("Revenue", 1)}\n\nBetween.\n\n${showsBlock}\n`;
const OLD_STORY = TEMPLATE.story([]).replace(
  /\n+$/,
  `\n\n${oldChart("Revenue", 1)}\n`,
);

test("a converted template that was not published again gives a document its inline and block charts as its own", async () => {
  const w = convertedWorld("doc", OLD_DOC, [oldBlock()]);
  await make(w);
  const assets = assetsOf("doc", OLD_DOC, [oldBlock()]);
  assert.equal(assets.length, 2);
  const made = holdsOwnCharts(w, assets);
  assert.match(made.yaml, /^# Q1 [\s\S]*Between\./);
});

test("a story of a converted template that was not published again has the chart as its own", async () => {
  const w = convertedWorld("story", OLD_STORY);
  await make(w);
  const assets = assetsOf("story", OLD_STORY);
  assert.equal(assets.length, 1);
  holdsOwnCharts(w, assets);
});

test("a block chart of a converted template that cannot be converted refuses the create", async () => {
  // With another chart that converts, and alone: then nothing of the text is converted.
  for (const text of [
    OLD_DOC,
    `# {{title}} {#h-000000000001}\n\n${showsBlock}\n`,
  ])
    await refused(
      convertedWorld("doc", text, [oldBlock("choropleth")]),
      {},
      because("template-old-chart"),
    );
});

test("an inline chart that cannot be converted stays in the text as it was", async () => {
  const map = oldChart("Map", 1, "choropleth");
  const w = convertedWorld(
    "doc",
    `# {{title}} {#h-000000000001}\n\n${map}\n\n${oldChart("Revenue", 1)}\n`,
  );
  await make(w);
  const [made, ...copies] = w.documentsStored();
  assert.equal(copies.length, 1);
  assert.ok(made.yaml.includes(map));
});

test("a template converted while a create is under way is read again", async () => {
  const converting = () => {
    const w = world();
    w.publishOld(OLD_DOC, [oldBlock()]);
    w.hooks.beforeWrite = () => {
      w.hooks.beforeWrite = () => {};
      w.convertTemplate();
    };
    return w;
  };
  const named = converting();
  await refused(
    named,
    { publicationId: named.publicationId() },
    { code: "precondition-failed" },
  );
  const w = converting();
  await make(w);
  holdsOwnCharts(w, assetsOf("doc", OLD_DOC, [oldBlock()]));
});

test("once the converted template is published again, each chart is copied once", async () => {
  const w = convertedWorld("doc", OLD_DOC, [oldBlock()]);
  w.publishConverted();
  await make(w);
  // A copy of a chart has that chart's own name in Atlas.
  holdsOwnCharts(w, [chartText(0), chartText(1)], ["Chart 1", "Chart 2"]);
});

test("converted charts count toward the most charts and references a document can have", async () => {
  const many = (n) =>
    Array.from({ length: n }, (_, i) => oldChart(`Chart ${i}`, i)).join("\n\n");
  const both = world();
  both.publishOld(
    `# {{title}}\n\n${place(both.own[0])}\n\n${many(199)}\n\n${showsBlock}\n`,
    [oldBlock()],
  );
  both.convertTemplate();
  await refused(both, {}, because("template-old-chart"));
  // A document's reading past the limit keeps every inline chart as it was.
  const doc = convertedWorld("doc", `# {{title}}\n\n${many(100)}\n`);
  await make(doc);
  const [made, ...copies] = doc.documentsStored();
  assert.deepEqual(copies, []);
  assert.equal(made.yaml.split(":::chart{").length, 101);
  // A story's reading has no such limit, the references of a story do.
  await refused(
    convertedWorld(
      "story",
      TEMPLATE.story([]).replace(/\n+$/, `\n\n${many(100)}\n`),
    ),
    {},
    because("template-old-chart"),
  );
});

// ── The design ──────────────────────────────────────────────────────────────

test("a story keeps the template's design when the request names none", async () => {
  const w = world({ kind: "story" });
  await make(w);
  assert.match(w.documentsStored()[0].yaml, /^template: corporate$/m);
});

test("design null names no design", () => {
  const text = filledTemplate(built.engine, {
    kind: "story",
    text: TEMPLATE.story([]),
    title: "Q1",
    design: null,
  });
  assert.doesNotMatch(text, /^template:/m);
  assert.match(text, /^title: "Q1"$/m);
});

test("a design's name is the new story's design", async () => {
  const w = world({ kind: "story" });
  await make(w, { design: "corporate" });
  assert.match(w.documentsStored()[0].yaml, /^template: corporate$/m);
  const text = filledTemplate(built.engine, {
    kind: "story",
    text: TEMPLATE.story([]),
    title: "Q1",
    design: "narrow",
  });
  assert.match(text, /^template: narrow$/m);
});

/** Every table a template can have: its own or a chart's, live or in the Trash. */
const TABLES = [
  ["its own table", (w) => w.addTable()],
  [
    "its own table in the Trash",
    (w) => w.addTable(undefined, { trashed: true }),
  ],
  [
    "a chart's table in the Trash",
    (w) => w.addTable(w.own[0], { trashed: true }),
  ],
];
for (const [which, add] of TABLES) {
  test(`a template whose text names ${which} is refused, in a link too`, async () => {
    for (const spelled of [(id) => id, (id) => id.toUpperCase()]) {
      const w = world({ charts: 1 });
      const table = add(w);
      w.republish(
        `# {{title}}\n\n${place(w.own[0])}\n\n[The figures](/d/${spelled(table)})\n`,
      );
      await refused(w, {}, because("template-own-table"));
    }
  });
  test(`a template whose copied chart names ${which} is refused`, async () => {
    const w = world();
    rewriteChart(w, `${chartText(0)}# From ws/${add(w)}\n`);
    await refused(w, {}, because("template-own-table"));
  });
  test(`a template whose converted chart names ${which} is refused`, async () => {
    const w = world();
    const table = add(w);
    const text = `# {{title}}\n\n${oldChart(`Revenue ${table}`, 1)}\n`;
    w.publishOld(text);
    w.convertTemplate();
    assert.ok(assetsOf("doc", text)[0].includes(table));
    await refused(w, {}, because("template-own-table"));
  });
}

test("a table that is not the template's may be named, and so may its own by a chart that is not copied", async () => {
  const other = world();
  const chart = `${chartText(0)}# From ws/${other.addTable(randomUUID())}\n`;
  rewriteChart(other, chart);
  await make(other);
  assert.equal(other.documentsStored()[1].yaml, chart);
  const unplaced = world({
    text: ([, second]) => `# {{title}}\n\n${place(second)}\n`,
  });
  rewriteChart(unplaced, `${chartText(0)}# From ws/${unplaced.addTable()}\n`);
  await make(unplaced);
  assert.equal(unplaced.documentsStored().length, 2);
});

test("a table the template gets while a create is under way refuses it too", async () => {
  const names = {
    text: (w, id) =>
      w.republish(`# {{title}}\n\n[The figures](/d/${id})\n`, {
        dependencies: [],
      }),
    "a copied chart": (w, id) =>
      rewriteChart(w, `${chartText(0)}# From ws/${id}\n`),
    "a converted chart": (w, id) => {
      w.publishOld(`# {{title}}\n\n${oldChart(`Revenue ${id}`, 1)}\n`);
      w.convertTemplate();
    },
  };
  for (const name of Object.values(names)) {
    const w = world();
    const table = w.addTable(randomUUID());
    name(w, table);
    w.hooks.beforeWrite = () => {
      w.facts.documents[table].parentDocumentId = w.templateId;
    };
    await refused(w, {}, because("template-own-table"));
    assert.equal(w.calls.transactions, 1);
  }
});

test("a document keeps the template's design, names another, or names none", () => {
  const text = `---\ndesign: corporate\n---\n\n${TEMPLATE.doc([])}`;
  const filled = (source, design) =>
    filledTemplate(built.engine, {
      kind: "doc",
      text: source,
      title: "Q1",
      design,
    });
  assert.match(filled(text, undefined), /^---\ndesign: corporate\n---\n/);
  assert.match(filled(text, "narrow"), /^---\ndesign: narrow\n---\n/);
  assert.doesNotMatch(filled(text, null), /design:/);
  // One without a design gets the front matter that names it.
  const plain = TEMPLATE.doc([]);
  assert.match(filled(plain, "narrow"), /^---\ndesign: narrow\n---\n/);
  assert.equal(filled(plain, null), filled(plain, undefined));
});

test("a document's design is named in its first version", async () => {
  const w = world();
  await make(w, { design: "whitepaper" });
  const [made] = w.documentsStored();
  assert.match(made.yaml, /^---\ndesign: whitepaper\n---\n/);
});

test("a design nobody knows is answered as a create with that text answers it", async () => {
  const w = world({ charts: 0 });
  const answer = async (create) => {
    const error = await create.then(assert.fail, (e) => e);
    return [error.code, error.diagnostics];
  };
  const text = filledTemplate(built.engine, {
    kind: "doc",
    text: w.templateText,
    title: "Q1",
    design: "no-such-design",
  });
  const made = await answer(make(w, { design: "no-such-design" }));
  assert.equal(made[0], "invalid-content");
  assert.deepEqual(made, await answer(w.createWithText(text)));
  assert.deepEqual(w.stored, []);
});

test("a whiteboard takes no design", async () => {
  for (const design of ["corporate", null])
    await refused(
      world({ kind: "whiteboard" }),
      { design },
      { code: "invalid-input" },
    );
});

// ── Refusals ────────────────────────────────────────────────────────────────

test("a template the caller may not read is not found, as one that does not exist", async () => {
  await refused(world({ folder: "restricted" }), {}, { code: "not-found" });
  await refused(world(), { template: randomUUID() }, { code: "not-found" });
});

test("a reader is told that a document is not a template", async () => {
  await refused(world({ folder: "team" }), {}, because("template-kind"));
  const w = world();
  await refused(w, { template: w.own[0] }, because("template-kind"));
});

test("a template of another kind than the caller's tool makes says so", async () => {
  await refused(world(), { kind: "story" }, because("template-other-kind"));
});

test("whoever reads an unpublished template is told so; for others it is not found", async () => {
  const w = world();
  w.facts.documents[w.templateId].publicationId = null;
  w.hooks.administrator = w.people.dana.id;
  await refused(w, { who: "dana" }, because("template-unpublished"));
  await refused(w, { who: "bob" }, { code: "not-found" });
});

test("a template chart that has a table is refused", async () => {
  const w = world();
  w.hooks.chartTable = async (id) => id === w.templateId;
  await refused(w, {}, because("template-table"));
});

test("a template chart that reads a table is refused, and the table is not named", async () => {
  const w = world();
  const table = randomUUID();
  const chart = parse(chartText(0));
  chart.data = {
    table: { ref: `ws/${table}`, columns: chart.data.columns },
  };
  rewriteChart(w, JSON.stringify(chart));
  await assert.rejects(make(w), (error) => {
    assert.equal(error.refusal, "template-table");
    assert.ok(!`${error.message} ${JSON.stringify(error)}`.includes(table));
    return true;
  });
  assert.deepEqual(w.stored, []);
});

test("a template chart that cannot be read as a chart is refused", async () => {
  const w = world();
  rewriteChart(w, "not a chart");
  await refused(w, {}, because("template-chart"));
});

test("a template chart that is in the Bin is refused", async () => {
  const w = world();
  w.facts.documents[w.own[1]].deletedAt = "2026-12-30T00:00:00.000Z";
  await refused(w, {}, because("template-chart"));
});

test("a template that names its chart where it cannot be swapped is refused", async () => {
  const w = world({
    text: ([first, second]) =>
      `# {{title}}\n\n${place(first)}\n\nSee ${second}.\n`,
  });
  await refused(w, {}, because("template-placement"));
  const id = "abcdef00-0000-4000-8000-000000000001";
  assert.throws(
    () =>
      placedCopies(built.engine, {
        kind: "doc",
        text: `See ${id.toUpperCase()}.`,
        ids: { [id]: randomUUID() },
      }),
    because("template-placement"),
  );
});

test("a template with more than 200 charts of its own is refused", async () => {
  await refused(
    world({ charts: 201, text: () => "# {{title}}\n" }),
    {},
    because("template-full"),
  );
});

test("a template too large to be named is refused before it is parsed", async () => {
  const w = world();
  w.republish(`${w.templateText}\n${"a".repeat(PLACEHOLDER_TEXT_MAX_BYTES)}\n`);
  await refused(w, {}, { code: "content-too-large" });
  assert.throws(
    () =>
      filledTemplate(
        {
          setDesignName: (text) => text,
          fillPlaceholder: () => assert.fail("parsed"),
        },
        {
          kind: "doc",
          text: `{{title}}${"a".repeat(PLACEHOLDER_TEXT_MAX_BYTES)}`,
          title: "Q1",
        },
      ),
    { code: "content-too-large" },
  );
});

test("a template that places what is not there is refused with its problems", async () => {
  const w = world();
  w.republish(`${w.templateText}\n${place(randomUUID())}\n`);
  await assert.rejects(make(w), (error) => {
    assert.equal(error.code, "invalid-content");
    assert.ok(error.diagnostics.length);
    return true;
  });
  assert.deepEqual(w.stored, []);
});

test("the folder's rights are those of every create", async () => {
  // alice reads the folder and may not add to it; nobody here sees the other.
  const everyCreate = (w, who) =>
    w.createWithText("# Q1 {#h-000000000001}\n", who);
  const readers = world();
  const refusal = await everyCreate(readers, "alice").then(
    () => assert.fail("a reader may not add to the folder"),
    (error) => error.code,
  );
  await refused(readers, { who: "alice" }, { code: refusal });
  await refused(world(), { folder: "restricted" }, { code: "not-found" });
  // The one who may add there can: the refusal above is the folder's.
  await make(world(), { who: "bob" });
});

test("a failure while the charts are written takes the document back", async () => {
  const w = world();
  const second = publishedChart(w, w.own[1]);
  let failed = false;
  // Asked for once the document and the first copy are there.
  Object.defineProperty(second, "rendererVersion", {
    enumerable: true,
    configurable: true,
    get: () => {
      if (w.documentsStored().length < 2) return "fixture";
      failed = true;
      throw new Error("the disk is full");
    },
  });
  await assert.rejects(make(w));
  assert.ok(failed);
  assert.deepEqual(w.stored, []);
});

// ── A repeated request ──────────────────────────────────────────────────────

test("a repeat with the same key answers the same document and copies nothing again", async () => {
  const w = world();
  const idempotencyKey = randomUUID();
  const first = await make(w, { idempotencyKey });
  const written = w.stored.length;
  // Even when the template has been published again in between.
  w.republish();
  const again = await make(w, { idempotencyKey });
  assert.equal(again.value.id, first.value.id);
  assert.equal(
    again.value.templatePublicationId,
    first.value.templatePublicationId,
  );
  // And when nobody could make a document of it any more.
  w.facts.documents[w.templateId].publicationId = null;
  const last = await make(w, { idempotencyKey });
  assert.equal(last.value.id, first.value.id);
  assert.equal(w.stored.length, written);
  assert.equal(w.documentsStored().length, 3);
  assert.ok(!("made" in again));
});

test("the same key with another request is refused", async () => {
  const w = world();
  const idempotencyKey = randomUUID();
  await make(w, { idempotencyKey });
  const written = w.stored.length;
  await assert.rejects(make(w, { idempotencyKey, title: "Q2" }), (error) => {
    assert.equal(error.code, "conflict");
    assert.equal(error.idempotency, true);
    return true;
  });
  assert.equal(w.stored.length, written);
});

test("a dry run checks everything and stores nothing", async () => {
  const w = world();
  const { made } = await make(w, { dryRun: true });
  assert.match(made.filled, /^# Q1/);
  assert.deepEqual(w.stored, []);
  const table = world();
  table.hooks.chartTable = async () => true;
  await refused(table, { dryRun: true }, because("template-table"));
});

test("the template and all its charts are locked together, in ID order", async () => {
  // Those the text does not place too: a conversion or a publication may be under way.
  for (const w of [world(), world({ text: () => "# {{title}}\n" })]) {
    await make(w);
    const all = [w.templateId, ...w.own];
    const lock = w.calls.locks.find((ids) =>
      all.every((id) => ids.includes(id)),
    );
    assert.ok(lock, JSON.stringify(w.calls.locks));
    assert.deepEqual(lock, [...lock].sort());
  }
});
