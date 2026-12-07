import assert from "node:assert/strict";
import { test } from "node:test";
import { storyPlacedAssets } from "../../server/managed/story-placed-assets.mjs";
import {
  renderReadAllowlist,
  renderReadScope,
} from "../../server/managed/render-jobs.mjs";
import { storyPdfParts } from "../../server/managed/export-records.mjs";
import { exportPartList } from "../../server/managed/export-record-parts.mjs";
import {
  storyDirectiveSlides,
  storyInlineReferenceText,
} from "../../server/managed/story-embeds.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

// DG-575: which placed charts and diagrams a story's render job may read. The resolver is a fake
// that answers per person; what it answers is the reader's own references answer.

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORIGIN = "https://atlas.example.test";
const ACTOR = { id: id(900), objectId: id(901) };
const STORY = { documentId: id(1), revisionId: id(2), publicationId: id(3) };
const DRAFT = { documentId: id(1), revisionId: id(4) };

const slidePage = (key, entry = STORY) => ({ key, page: "slide", entry });
const target = (n, kind, published = true) => ({
  documentId: id(n),
  revisionId: id(n + 100),
  publicationId: published ? id(n + 200) : null,
  kind,
  title: `Asset ${n}`,
});
const embed = (name, status, to, extra = {}) => ({
  directive: 0,
  name,
  reference: `ws/${to?.documentId ?? id(0)}`,
  status,
  ...(to ? { target: to } : {}),
  ...extra,
});
/** `slideReferences` over `{ root: [[slide, embed]] }`; a missing root is not-found. */
function resolver(roots) {
  const calls = [];
  return {
    calls,
    slideReferences: async (input) => {
      calls.push(input);
      const found =
        roots[input.publicationId ?? `${input.documentId}/${input.revisionId}`];
      if (!found) throw new StoreError("not-found");
      return found.map(([slide, item]) => ({ slide, embed: item }));
    },
  };
}
const placedOf = (plan, roots) =>
  storyPlacedAssets({ actor: ACTOR, plan, references: resolver(roots) });
const manifestOf = (placedAssets, entry = STORY) => ({
  story: entry.documentId,
  publicationId: entry.publicationId ?? null,
  scenes: [{ id: "s-one", status: "ok", type: "slide", ...entry }],
  sections: [],
  placedAssets,
});

test("a published story admits its placed published chart and diagram, each once", async () => {
  const chart = embed("chart-asset", "published", target(10, "chart"));
  const references = resolver({
    [STORY.publicationId]: [
      ["s-one", chart],
      ["s-one", embed("diagram", "published", target(11, "diagram"))],
      ["s-two", chart],
      ["s-off-route", embed("chart-asset", "published", target(12, "chart"))],
    ],
  });
  const placed = await storyPlacedAssets({
    actor: ACTOR,
    plan: [slidePage("s-one"), slidePage("s-two")],
    references,
  });
  assert.deepEqual(references.calls, [
    { actor: ACTOR, publicationId: STORY.publicationId },
  ]);
  assert.deepEqual(placed.references, [STORY.publicationId]);
  assert.deepEqual(placed.publications, [id(210), id(211)]);
  assert.deepEqual(placed.revisions, []);
  // A slide the job does not draw places nothing: neither read nor recorded.
  assert.equal(JSON.stringify([...placed.pages]).includes(id(12)), false);
});

test("a draft joins only through a draft story, as one document revision", async () => {
  const draft = embed("chart-asset", "draft", target(10, "chart", false));
  const published = await placedOf([slidePage("s-one")], {
    [STORY.publicationId]: [["s-one", draft]],
  });
  assert.deepEqual(published.publications, []);
  assert.deepEqual(published.revisions, []);
  assert.equal(published.pages.get("s-one").parts[0].status, "restricted");
  const own = await placedOf([slidePage("s-one", DRAFT)], {
    [`${DRAFT.documentId}/${DRAFT.revisionId}`]: [["s-one", draft]],
  });
  assert.deepEqual(own.revisions, [`${id(10)}/${id(110)}`]);
  assert.deepEqual(own.references, [`${DRAFT.documentId}/${DRAFT.revisionId}`]);
});

test("refused assets never join, and the record names no id of theirs", async () => {
  for (const status of [
    "restricted",
    "withdrawn",
    "cycle",
    "too-deep",
    "over-budget",
  ]) {
    const placed = await placedOf([slidePage("s-one")], {
      [STORY.publicationId]: [
        ["s-one", embed("chart-asset", status, target(10, "chart"))],
      ],
    });
    assert.deepEqual(placed.publications, [], status);
    assert.deepEqual(placed.revisions, [], status);
    // The page still asks for the story's references: that is where its placeholder comes from.
    assert.deepEqual(placed.references, [STORY.publicationId], status);
    assert.deepEqual(placed.pages.get("s-one").parts, [
      {
        depth: 1,
        name: "chart-asset",
        status: status === "withdrawn" ? "restricted" : status,
        documentId: null,
        revisionId: null,
        publicationId: null,
      },
    ]);
  }
  // A target of another kind than the directive draws is no target.
  const wrong = await placedOf([slidePage("s-one")], {
    [STORY.publicationId]: [
      ["s-one", embed("chart-asset", "published", target(10, "doc"))],
      ["s-one", embed("diagram", "published", target(11, "chart"))],
    ],
  });
  assert.deepEqual(wrong.publications, []);
});

test("a placed scene of another story admits the diagram it shows, not that story", async () => {
  const other = target(20, "story");
  const diagram = { status: "ok", type: "diagram", ...target(21, "diagram") };
  const placed = await placedOf([slidePage("s-one")], {
    [STORY.publicationId]: [
      [
        "s-one",
        embed("scene", "published", other, {
          scenes: [
            diagram,
            { status: "ok", type: "document", ...target(22, "doc") },
            { status: "restricted", type: "diagram", ...target(23, "diagram") },
          ],
        }),
      ],
    ],
  });
  assert.deepEqual(placed.publications, [id(221)]);
  assert.deepEqual(placed.references, [STORY.publicationId]);
  assert.deepEqual(
    placed.pages
      .get("s-one")
      .parts.map((part) => [part.depth, part.name, part.documentId]),
    [
      [1, "story", id(20)],
      [2, "diagram", id(21)],
    ],
  );
});

test("nothing placed, no resolver or no slide page leaves the job as it was", async () => {
  assert.equal(
    await placedOf([slidePage("s-one")], {
      [STORY.publicationId]: [
        ["s-one", embed("catalog", "published", target(9, "catalog"))],
      ],
    }),
    null,
  );
  assert.equal(
    await storyPlacedAssets({ actor: ACTOR, plan: [slidePage("s-one")] }),
    null,
  );
  const references = resolver({});
  assert.equal(
    await storyPlacedAssets({
      actor: ACTOR,
      plan: [{ key: "s-map", page: "native", entry: STORY }],
      references,
    }),
    null,
  );
  assert.equal(references.calls.length, 0);
});

test("a story whose references are not readable seals nothing; another failure fails the job", async () => {
  const placed = await placedOf([slidePage("s-one")], {});
  assert.deepEqual(
    [placed.references, placed.publications, placed.revisions],
    [[], [], []],
  );
  const readable = await placedOf([slidePage("s-one")], {
    [STORY.publicationId]: [
      ["s-one", embed("chart-asset", "published", target(10, "chart"))],
    ],
  });
  assert.notEqual(placed.fingerprint, readable.fingerprint);
  await assert.rejects(
    storyPlacedAssets({
      actor: ACTOR,
      plan: [slidePage("s-one")],
      references: {
        slideReferences: async () => {
          throw new StoreError("unavailable");
        },
      },
    }),
    { code: "unavailable" },
  );
});

test("the fingerprint holds each asset's resolved id and state, restricted included", async () => {
  const roots = (item) => ({ [STORY.publicationId]: [["s-one", item]] });
  const seen = new Set();
  for (const item of [
    embed("chart-asset", "published", target(10, "chart")),
    embed("chart-asset", "published", {
      ...target(10, "chart"),
      revisionId: id(111),
      publicationId: id(211),
    }),
    embed("chart-asset", "restricted"),
  ])
    seen.add((await placedOf([slidePage("s-one")], roots(item))).fingerprint);
  assert.equal(seen.size, 3);
});

test("the read list holds the placed assets and the references of their story only", async () => {
  const placed = await placedOf([slidePage("s-one")], {
    [STORY.publicationId]: [
      ["s-one", embed("chart-asset", "published", target(10, "chart"))],
    ],
  });
  const manifest = manifestOf(placed);
  assert.deepEqual(renderReadScope(manifest).references, [STORY.publicationId]);
  const allowlist = renderReadAllowlist(manifest, { origin: ORIGIN });
  const allows = (path) => allowlist.allows("GET", `${ORIGIN}${path}`);
  const own = `/api/v1/publications/${STORY.publicationId}/references`;
  assert.equal(allows(`/api/v1/publications/${id(210)}/snapshot`), true);
  assert.equal(allows(`${own}?view=live`), true);
  for (const refused of [
    own,
    `${own}?view=approved`,
    `${own}?view=live&view=approved`,
    `${own}?view=live/`,
    // A placed asset is not a story whose references may be read.
    `/api/v1/publications/${id(210)}/references?view=live`,
    // Another publication or the draft of the placed chart, and an asset not placed.
    `/api/v1/publications/${id(211)}/snapshot`,
    `/api/v1/documents/${id(10)}/revisions/${id(110)}/snapshot`,
    `/api/v1/publications/${id(212)}/snapshot`,
    // The same story's revision, asked past its publication.
    `/api/v1/documents/${STORY.documentId}/revisions/${STORY.revisionId}/references?view=live`,
  ])
    assert.equal(allows(refused), false, refused);
  assert.equal(allowlist.allows("POST", `${ORIGIN}${own}?view=live`), false);
  // Without placed assets no references read is in the list at all.
  const before = renderReadAllowlist(manifestOf(null), { origin: ORIGIN });
  assert.equal(before.allows("GET", `${ORIGIN}${own}?view=live`), false);
});

test("a draft story's references are read at its exact revision", async () => {
  const placed = await placedOf([slidePage("s-one", DRAFT)], {
    [`${DRAFT.documentId}/${DRAFT.revisionId}`]: [
      ["s-one", embed("chart-asset", "draft", target(10, "chart", false))],
    ],
  });
  const allowlist = renderReadAllowlist(manifestOf(placed, DRAFT), {
    origin: ORIGIN,
  });
  const allows = (doc, rev, rest) =>
    allowlist.allows(
      "GET",
      `${ORIGIN}/api/v1/documents/${doc}/revisions/${rev}${rest}`,
    );
  const live = "/references?view=live";
  assert.equal(allows(DRAFT.documentId, DRAFT.revisionId, live), true);
  assert.equal(allows(DRAFT.documentId, id(5), live), false);
  assert.equal(
    allows(DRAFT.documentId, DRAFT.revisionId, "/references?view=pinned"),
    false,
  );
  assert.equal(allows(id(10), id(110), "/snapshot"), true);
  assert.equal(allows(id(10), id(111), "/snapshot"), false);
  assert.equal(allows(id(10), id(110), live), false);
});

test("the record lists what each slide places under its page, in a form the store takes", async () => {
  const plan = [slidePage("s-one"), slidePage("s-two")];
  const placed = await placedOf(plan, {
    [STORY.publicationId]: [
      ["s-one", embed("chart-asset", "published", target(10, "chart"))],
      ["s-one", embed("diagram", "restricted")],
    ],
  });
  const parts = storyPdfParts(plan, placed);
  assert.deepEqual(
    parts.map((part) => [part.depth, part.name, part.status, part.documentId]),
    [
      [0, "story", "published", STORY.documentId],
      [1, "chart-asset", "published", id(10)],
      [1, "diagram", "restricted", null],
      [0, "story", "published", STORY.documentId],
    ],
  );
  assert.equal(exportPartList(parts).length, 4);
  assert.throws(
    () =>
      storyPdfParts(plan, {
        pages: new Map([["s-one", { parts: Array(2000).fill(parts[1]) }]]),
      }),
    { name: "StoreError" },
  );
});

test("each directive of a story is named with the slide it stands on", () => {
  const text = [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    'title: "A chart story"',
    'customer: ""',
    "---",
    "",
    "--- {#s-one}",
    "# One",
    "",
    `::chart-asset{#e-a ref=ws/${id(10)} title="A" description="B"}`,
    "",
    "--- {#s-two}",
    "# Two",
    "",
    `::diagram{#e-b ref=ws/${id(11)} title="A"}`,
    "",
    `::chart-asset{#e-c ref=ws/${id(10)} title="A" description="B"}`,
    "",
  ].join("\n");
  const projected = storyInlineReferenceText(text);
  const { directives } = parseDocumentBody(
    projected,
    documentBodyStart(projected),
  );
  assert.deepEqual(
    directives.map((directive) => directive.name),
    ["chart-asset", "diagram", "chart-asset"],
  );
  assert.deepEqual(storyDirectiveSlides(text, directives), [
    "s-one",
    "s-two",
    "s-two",
  ]);
});

test("a slide of a placed section is matched in its own story, also when both use one slide id", async () => {
  const section = {
    documentId: id(5),
    revisionId: id(6),
    publicationId: id(7),
  };
  const third = { documentId: id(8), revisionId: id(9), publicationId: id(15) };
  const chart = (n) => embed("chart-asset", "published", target(n, "chart"));
  const placed = await placedOf(
    [
      slidePage("s-one"),
      slidePage("in-a/s-one", section),
      slidePage("in-b/s-one", third),
    ],
    {
      [STORY.publicationId]: [["s-one", chart(10)]],
      [section.publicationId]: [["s-one", chart(11)]],
      [third.publicationId]: [["s-two", chart(12)]],
    },
  );
  const drawn = (key) =>
    placed.pages.get(key)?.parts.map((item) => item.documentId);
  assert.deepEqual(drawn("s-one"), [id(10)]);
  assert.deepEqual(drawn("in-a/s-one"), [id(11)]);
  assert.equal(drawn("in-b/s-one"), undefined);
  assert.deepEqual(placed.publications, [id(210), id(211)]);
  assert.deepEqual(
    placed.references,
    [STORY.publicationId, section.publicationId].sort(),
  );
});

for (const [name, end] of [
  ["LF", "\n"],
  ["CRLF", "\r\n"],
])
  test(`a directive in a region, after a note and a fenced example, keeps its slide (${name})`, () => {
    const text = [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      'title: "A chart story"',
      "---",
      "",
      "--- {#s-one}",
      "# One",
      "```",
      `::chart-asset{#e-x ref=ws/${id(12)} title="A" description="B"}`,
      "```",
      "::notes",
      `::diagram{#e-y ref=ws/${id(13)} title="A"}`,
      "::",
      "",
      "--- {#s-two}",
      "# Two",
      "::left",
      `::chart-asset{#e-a ref=ws/${id(10)} title="A" description="B"}`,
      "::right",
      `::diagram{#e-b ref=ws/${id(11)} title="A"}`,
      "",
    ].join(end);
    const projected = storyInlineReferenceText(text);
    const { directives } = parseDocumentBody(
      projected,
      documentBodyStart(projected),
    );
    assert.deepEqual(
      directives.map((directive) => directive.name),
      ["chart-asset", "diagram"],
    );
    assert.deepEqual(storyDirectiveSlides(text, directives), [
      "s-two",
      "s-two",
    ]);
  });
