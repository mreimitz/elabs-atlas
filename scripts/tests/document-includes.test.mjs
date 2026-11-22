import test from "node:test";
import assert from "node:assert/strict";
import {
  INCLUDE_NOTES,
  expandIncludes,
  includeTitle,
  includedPart,
  includedStretches,
  relevel,
  sectionRange,
} from "../../server/managed/document-includes.mjs";
import {
  DOCUMENT_BUDGETS,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

/**
 * DG-142 step 1: the pure include module. The section rule, re-levelling,
 * front matter, the cut stretch's re-indexed embeds, and the expansion with
 * its notes, its defence-in-depth limits and the source of every stretch.
 */
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const parse = (text) => parseDocumentBody(text, documentBodyStart(text));
const levels = (text) => parse(text).headings.map((h) => [h.level, h.text]);

const SECTIONS = [
  "---",
  "title: Sections",
  "# Not a heading {#front}",
  "---",
  "# Intro {#intro}",
  "",
  "Intro text.",
  "",
  "## Detail {#detail}",
  "",
  "Detail text.",
  "",
  "### Deep {#deep}",
  "",
  "Deep text.",
  "",
  "## Other {#other}",
  "",
  "```text",
  "# Fenced {#fenced}",
  "```",
  "",
  ":::internal",
  "## Inside {#inside}",
  "",
  "Inside text.",
  "",
  "# Inside top {#inside-top}",
  "",
  "More inside.",
  ":::",
  "",
  "# Last {#last}",
  "",
  "Last text.",
  "",
].join("\n");
const slice = (text, range) => range && text.slice(range.start, range.end);
const from = (text, start, end) =>
  text.slice(text.indexOf(start), end === null ? undefined : text.indexOf(end));

// sectionRange ----------------------------------------------------------------

test("a section runs from its heading's line to the next heading of the same or a higher level", () => {
  const t = SECTIONS;
  // First: past nested subsections and the internal block (its headings sit in another container).
  assert.equal(
    slice(t, sectionRange(t, "intro")),
    from(t, "# Intro", "# Last"),
  );
  assert.equal(sectionRange(t, "intro").level, 1);
  // Middle, with a nested subsection.
  assert.equal(
    slice(t, sectionRange(t, "detail")),
    from(t, "## Detail", "## Other"),
  );
  assert.equal(
    slice(t, sectionRange(t, "deep")),
    from(t, "### Deep", "## Other"),
  );
  // A `#` inside fenced code is no heading: neither a section nor an end.
  assert.equal(
    slice(t, sectionRange(t, "other")),
    from(t, "## Other", "# Last"),
  );
  assert.equal(sectionRange(t, "fenced"), null);
  // Last: to the end of the text.
  assert.equal(slice(t, sectionRange(t, "last")), from(t, "# Last", null));
  // Front matter holds no heading.
  assert.equal(sectionRange(t, "front"), null);
  assert.equal(sectionRange(t, "missing"), null);
});

test("a section inside a container ends at a same-level heading of that container or at its closing line", () => {
  const t = SECTIONS;
  assert.equal(
    slice(t, sectionRange(t, "inside")),
    from(t, "## Inside", "# Inside top"),
  );
  assert.equal(
    slice(t, sectionRange(t, "inside-top")),
    "# Inside top {#inside-top}\n\nMore inside.\n",
  );
  // An indented heading's section starts at its line; a parse may be passed in.
  const indented = "Text.\n\n  ## Sub {#sub}\n\nBody.\n";
  assert.deepEqual(sectionRange(indented, "sub", parse(indented)), {
    start: indented.indexOf("  ## Sub"),
    end: indented.length,
    level: 2,
    internal: false,
  });
  // A section in internal text says so; one outside does not.
  assert.equal(sectionRange(t, "inside").internal, true);
  assert.equal(sectionRange(t, "inside-top").internal, true);
  assert.equal(sectionRange(t, "detail").internal, false);
  // Any other container is no internal text.
  const guided = ":::guidance\n# Guided {#guided}\n:::\n";
  assert.deepEqual(sectionRange(guided, "guided"), {
    start: guided.indexOf("# Guided"),
    end: guided.indexOf(":::\n", 4),
    level: 1,
    internal: false,
  });
});

// relevel ------------------------------------------------------------------------

test("relevel shifts ATX headings and keeps the rest of each line byte for byte", () => {
  assert.equal(
    relevel("# A {#a}\n\nText.\n\n## B ##\n", 1),
    "## A {#a}\n\nText.\n\n### B ##\n",
  );
  // Capped at 6 and clamped at 1.
  assert.equal(
    relevel("#### Four\n##### Five\n###### Six\n", 2),
    "###### Four\n###### Five\n###### Six\n",
  );
  assert.equal(relevel("# One\n\n### Three\n", -2), "# One\n\n# Three\n");
  // A `#` the parser does not read as a heading stays.
  const quiet =
    "```\n# code\n```\n\n> # quoted\n\n- # item\n\n#tag\n\n# Real\n";
  assert.equal(relevel(quiet, 1), quiet.replace("# Real", "## Real"));
  // Front matter is never touched; 0 changes nothing.
  const front = "---\n# yaml: comment\n---\n# H\n";
  assert.equal(relevel(front, 1), "---\n# yaml: comment\n---\n## H\n");
  assert.equal(relevel("Title\n=====\n", 0), "Title\n=====\n");
  assert.throws(() => relevel("# H", 1.5), TypeError);
});

test("relevel rewrites a setext heading as an ATX heading at its new level, id kept", () => {
  assert.equal(
    relevel("Title {#t}\n=====\n\nSub\n---\n", 1),
    "## Title {#t}\n\n### Sub\n",
  );
  assert.equal(
    relevel("Line one\n  line two  {#m}\n===\n", 2),
    "### Line one line two  {#m}\n",
  );
  // A trailing `#` stays text, not an ATX closing sequence.
  const hash = relevel("Issue #\n===\n", 1);
  assert.equal(hash, "## Issue # #\n");
  assert.deepEqual(levels(hash), [[2, "Issue #"]]);
  // A setext heading whose level does not change stays as written.
  assert.equal(relevel("Top\n===\n", -1), "Top\n===\n");
});

// includedPart ---------------------------------------------------------------------

test("a whole document is its body without front matter, every heading shifted by under", () => {
  const part = includedPart(SECTIONS, { under: 2 });
  assert.equal(part.level, 3);
  assert.ok(!part.markdown.includes("title: Sections"));
  assert.ok(part.markdown.startsWith("### Intro {#intro}\n"));
  assert.deepEqual(levels(part.markdown), [
    [3, "Intro"],
    [4, "Detail"],
    [5, "Deep"],
    [4, "Other"],
    [4, "Inside"],
    [3, "Inside top"],
    [3, "Last"],
  ]);
  // Heading ids stay exactly as saved.
  assert.deepEqual(
    parse(part.markdown).headings.map((h) => h.id),
    parse(SECTIONS).headings.map((h) => h.id),
  );
  assert.equal(includedPart(SECTIONS).level, 1);
});

test("a section's heading becomes level under + 1 and the headings below it keep their distance", () => {
  const detail = includedPart(SECTIONS, { section: "detail" });
  assert.deepEqual(levels(detail.markdown), [
    [1, "Detail"],
    [2, "Deep"],
  ]);
  assert.equal(detail.level, 1);
  const under = includedPart(SECTIONS, { section: "detail", under: 3 });
  assert.deepEqual(levels(under.markdown), [
    [4, "Detail"],
    [5, "Deep"],
  ]);
  // The cap at 6.
  const capped = includedPart(SECTIONS, { section: "detail", under: 5 });
  assert.deepEqual(levels(capped.markdown), [
    [6, "Detail"],
    [6, "Deep"],
  ]);
  assert.equal(capped.level, 6);
  // A section of internal text keeps its mark: wrapped as an internal block.
  const inside = includedPart(SECTIONS, { section: "inside", under: 1 });
  assert.equal(
    inside.markdown,
    ":::internal\n## Inside {#inside}\n\nInside text.\n\n:::\n",
  );
  assert.equal(inside.internal, true);
  const wrapper = parse(inside.markdown).directives[0];
  assert.equal(wrapper.name, "internal");
  assert.equal(wrapper.range[1], inside.markdown.length - 1);
  assert.ok(parse(inside.markdown).headings.every((h) => h.internal));
  assert.equal(detail.internal, false);
  assert.equal(includedPart(SECTIONS).internal, false);
  assert.equal(includedPart(SECTIONS, { section: "gone" }), null);
  assert.equal(includedPart(SECTIONS, { section: "fenced" }), null);
  assert.throws(() => includedPart(SECTIONS, { under: -1 }), TypeError);
});

test("the stretch's embeds are re-indexed to its own directives; nested embeds stay as they are", () => {
  const text = [
    "# One {#one}",
    "",
    `::diagram{ref=ws/${id(1)}}`,
    "",
    "# Two {#two}",
    "",
    `::diagram{ref=ws/${id(2)}}`,
    "",
    `::include{ref=ws/${id(3)}}`,
    "",
    "# Three {#three}",
    "",
    `::diagram{ref=ws/${id(4)}}`,
    "",
  ].join("\n");
  const nested = [{ directive: 0, name: "diagram", reference: "x" }];
  const embeds = [
    { directive: 0, name: "diagram", reference: `ws/${id(1)}`, status: "a" },
    { directive: 1, name: "diagram", reference: `ws/${id(2)}`, status: "b" },
    {
      directive: 2,
      name: "include",
      reference: `ws/${id(3)}`,
      status: "c",
      embeds: nested,
    },
    { directive: 3, name: "diagram", reference: `ws/${id(4)}`, status: "d" },
  ];
  const part = includedPart(text, { section: "two", under: 1, embeds });
  assert.deepEqual(
    part.embeds.map((e) => [e.directive, e.status]),
    [
      [0, "b"],
      [1, "c"],
    ],
  );
  assert.equal(part.embeds[1].embeds, nested);
  // They match the returned Markdown exactly as against a whole document.
  const own = parse(part.markdown).directives;
  for (const e of part.embeds)
    assert.equal(own[e.directive].attributes.ref, e.reference);
  // Embeds are not changed in place.
  assert.equal(embeds[1].directive, 1);
});

test("a body opening with a --- line never reads as front matter; an open fence or container is closed", () => {
  const text = `---\ntitle: t\n---\n---\n\nText.\n\n---\n\n::diagram{ref=ws/${id(1)}}\n`;
  const part = includedPart(text, {
    embeds: [
      { directive: 0, name: "diagram", reference: `ws/${id(1)}`, status: "x" },
    ],
  });
  assert.equal(documentBodyStart(part.markdown), 0);
  assert.equal(part.markdown, `\n${text.slice(documentBodyStart(text))}`);
  assert.equal(
    parse(part.markdown).directives[part.embeds[0].directive].attributes.ref,
    `ws/${id(1)}`,
  );
  const fenced = includedPart("# H\n\n````\n```\ncode");
  assert.equal(fenced.markdown, "# H\n\n````\n```\ncode\n`````");
  const tilde = includedPart("# H\n\n~~~\ncode\n");
  assert.equal(tilde.markdown, "# H\n\n~~~\ncode\n\n~~~~");
  const open = includedPart("# H\n\n:::internal\n:::guidance\nSecret.\n");
  assert.equal(
    open.markdown,
    "# H\n\n:::internal\n:::guidance\nSecret.\n\n:::\n:::",
  );
});

// expandIncludes ---------------------------------------------------------------------

const target = (n, extra = {}) => ({
  documentId: id(n),
  kind: "doc",
  title: `Doc ${n}`,
  revisionId: id(100 + n),
  publicationId: id(200 + n),
  ...extra,
});
const includeOf = (directive, n, status, extra = {}) => ({
  directive,
  name: "include",
  reference: `ws/${id(n)}`,
  status,
  ...(["published", "draft", "withdrawn"].includes(status)
    ? { target: target(n) }
    : {}),
  ...extra,
});
/** A part reader over `texts` (by document number) that records every call. */
function readerOf(texts) {
  const calls = [];
  const readPart = async (t) => {
    calls.push(t);
    const n = Number(t.documentId.slice(-12));
    const value = texts.get(n);
    if (value instanceof Error) throw value;
    return value ?? null;
  };
  return { readPart, calls };
}
const ALICE = Object.freeze({ id: id(500), displayName: "Alice Example" });
const include = (n, attributes = "") =>
  `::include{ref=ws/${id(n)}${attributes}}`;

const DOC_A = [
  "---",
  "title: A",
  "---",
  "# A top {#a-top}",
  "",
  "A text.",
  "",
  include(3, " section=b-two"),
  "",
  "A tail.",
  "",
].join("\n");
const DOC_B = [
  "# B one {#b-one}",
  "",
  `::diagram{ref=ws/${id(9)}}`,
  "",
  "# B two {#b-two}",
  "",
  "B two text.",
  "",
  `::diagram{ref=ws/${id(10)}}`,
  include(11),
  "",
  "## B two sub {#b-sub}",
  "",
  "Sub text.",
  "",
  "# B three {#b-three}",
  "",
  "Three.",
  "",
].join("\n");

test("a nested include expands in place, re-levelled under its heading, with the source of every stretch", async () => {
  const root = `# Root\n\n## Part\n\n${include(2)}\n\nRoot tail.\n`;
  const embeds = [
    includeOf(0, 2, "published", {
      target: target(2, { owner: ALICE, publicationNumber: 4 }),
      embeds: [
        includeOf(0, 3, "draft", {
          target: target(3, { publicationId: null }),
          embeds: [
            {
              directive: 0,
              name: "diagram",
              reference: `ws/${id(9)}`,
              status: "published",
            },
            {
              directive: 1,
              name: "diagram",
              reference: `ws/${id(10)}`,
              status: "restricted",
            },
            includeOf(2, 11, "restricted"),
          ],
        }),
      ],
    }),
  ];
  const { readPart, calls } = readerOf(
    new Map([
      [2, DOC_A],
      [3, DOC_B],
    ]),
  );
  const hooked = [];
  const got = await expandIncludes({
    text: root,
    embeds,
    readPart,
    embed: (context) => {
      hooked.push(context);
      return context.directive.name === "diagram"
        ? `[figure ${context.entry?.status ?? "none"}]`
        : null;
    },
  });
  const b = [
    "##### B two {#b-two}",
    "",
    "B two text.",
    "",
    "[figure restricted]",
    "",
    INCLUDE_NOTES.restricted,
    "",
    "###### B two sub {#b-sub}",
    "",
    "Sub text.",
  ].join("\n");
  // DG-185: the whole document comes under its title, on a new page; the section has none.
  const a = [
    "### Doc 2",
    "",
    "#### A top {#a-top}",
    "",
    "A text.",
    "",
    b,
    "",
    "A tail.",
  ].join("\n");
  assert.equal(
    got.markdown,
    `# Root\n\n## Part\n\n::pagebreak\n\n${a}\n\nRoot tail.\n`,
  );
  // Read with exactly the resolver's ids.
  assert.deepEqual(calls, [
    { documentId: id(2), revisionId: id(102), publicationId: id(202) },
    { documentId: id(3), revisionId: id(103), publicationId: null },
  ]);
  assert.deepEqual(
    got.sources.map((s) => got.markdown.slice(s.start, s.end)),
    [a, b],
  );
  assert.deepEqual(
    got.sources.map(({ start: _start, end: _end, ...rest }) => rest),
    [
      {
        documentId: id(2),
        kind: "doc",
        title: "Doc 2",
        revisionId: id(102),
        publicationId: id(202),
        internal: false,
        owner: ALICE,
        publicationNumber: 4,
        depth: 1,
      },
      {
        documentId: id(3),
        kind: "doc",
        title: "Doc 3",
        revisionId: id(103),
        publicationId: null,
        section: "b-two",
        internal: false,
        depth: 2,
      },
    ],
  );
  // The restricted include's path: the root's directive, A's, then B's in B's whole text.
  assert.deepEqual(got.placeholders, [
    {
      status: "restricted",
      path: [0, 0, 2],
      start: got.markdown.indexOf(INCLUDE_NOTES.restricted),
      end:
        got.markdown.indexOf(INCLUDE_NOTES.restricted) +
        INCLUDE_NOTES.restricted.length,
    },
  ]);
  // The hook saw B's diagram with its own entry, depth and source; nothing outside the section.
  assert.deepEqual(
    hooked.map((c) => [c.directive.name, c.entry?.status, c.depth, c.under]),
    [["diagram", "restricted", 2, 5]],
  );
  assert.equal(hooked[0].source.documentId, id(3));
});

test("every note, and the part reader is never called for a part that is not expanded for its status", async () => {
  const cases = [
    ["restricted", includeOf(0, 20, "restricted")],
    ["cycle", includeOf(1, 21, "cycle")],
    ["too-deep", includeOf(2, 22, "too-deep")],
    ["over-budget", includeOf(3, 23, "over-budget")],
    ["missing-section", includeOf(4, 24, "published")],
    ["unreadable", includeOf(5, 25, "published")],
    ["unreadable", includeOf(6, 26, "withdrawn")],
    ["unresolved", null],
    // A stale entry naming another reference is no match.
    ["unresolved", { ...includeOf(8, 99, "published"), directive: 8 }],
    ["unresolved", includeOf(9, 29, "published", { target: undefined })],
  ];
  const text = [
    "# Notes",
    ...cases.map((_, i) => include(20 + i, i === 4 ? " section=gone" : "")),
  ].join("\n\n");
  const { readPart, calls } = readerOf(
    new Map([
      [24, "# Here {#here}\n"],
      [25, null],
      [26, new Error("boom")],
    ]),
  );
  const got = await expandIncludes({
    text,
    embeds: cases.map(([, e]) => e).filter(Boolean),
    readPart,
  });
  assert.equal(
    got.markdown,
    ["# Notes", ...cases.map(([status]) => INCLUDE_NOTES[status])].join("\n\n"),
  );
  assert.deepEqual(
    got.placeholders.map((p) => [p.status, p.path]),
    cases.map(([status], i) => [status, [i]]),
  );
  for (const p of got.placeholders)
    assert.equal(got.markdown.slice(p.start, p.end), INCLUDE_NOTES[p.status]);
  assert.deepEqual(
    calls.map((c) => c.documentId),
    [id(24), id(25), id(26)],
  );
  assert.deepEqual(got.sources, []);
  // Notes are fixed plain sentences naming nothing.
  for (const note of Object.values(INCLUDE_NOTES)) {
    assert.ok(/^[A-Z][^\n]*\.$/.test(note), note);
    assert.ok(!note.includes("ws/"), note);
  }
  assert.ok(Object.isFrozen(INCLUDE_NOTES));
});

test("the restricted note is identical for an unknown and an unreadable part", async () => {
  const { readPart, calls } = readerOf(
    new Map([
      [40, "# Unknown text\n"],
      [41, "# Classified text\n"],
      [42, "# Nested text\n"],
    ]),
  );
  const host = (n) => `# Host\n\n${include(n)}\n\nAfter.\n`;
  // Even an entry that wrongly carries a target, an owner and nested parts
  // shows nothing of them, and nothing is read.
  const leaky = (n) =>
    includeOf(0, n, "restricted", {
      target: target(n, {
        title: "Secret Plans",
        owner: { id: id(501), displayName: "Erin Secret" },
        publicationNumber: 7,
      }),
      embeds: [includeOf(0, 42, "published")],
    });
  const unknown = await expandIncludes({
    text: host(40),
    embeds: [includeOf(0, 40, "restricted")],
    readPart,
  });
  const unreadable = await expandIncludes({
    text: host(41),
    embeds: [leaky(41)],
    readPart,
  });
  assert.equal(unknown.markdown, unreadable.markdown);
  assert.deepEqual(unknown.placeholders, unreadable.placeholders);
  assert.deepEqual(unknown.sources, unreadable.sources);
  assert.equal(
    unknown.markdown,
    `# Host\n\n${INCLUDE_NOTES.restricted}\n\nAfter.\n`,
  );
  assert.deepEqual(
    unreadable.placeholders.map(({ status, path }) => [status, path]),
    [["restricted", [0]]],
  );
  assert.deepEqual(unreadable.sources, []);
  const json = JSON.stringify(unreadable);
  for (const value of [
    "Secret Plans",
    "Erin Secret",
    "Classified",
    "Nested",
    id(41),
    id(141),
    id(241),
    id(501),
    id(42),
  ])
    assert.ok(!json.includes(value), value);
  assert.ok(!JSON.stringify(unknown).includes(id(40)));
  assert.equal(calls.length, 0);
});

test("defence in depth: depth 3, a document already on the path and the byte budget hold whatever the input says", async () => {
  // A chain 2 -> 3 -> 4 -> 5 -> 6 that the input claims is all published.
  const chain = (n) =>
    n === 6 ? [] : [includeOf(0, n, "published", { embeds: chain(n + 1) })];
  const texts = new Map(
    [2, 3, 4, 5].map((n) => [n, `# Doc ${n}\n\n${include(n + 1)}\n`]),
  );
  let reader = readerOf(texts);
  let got = await expandIncludes({
    text: include(2),
    embeds: chain(2),
    readPart: reader.readPart,
  });
  assert.deepEqual(
    reader.calls.map((c) => c.documentId),
    [id(2), id(3), id(4)],
  );
  assert.deepEqual(
    got.placeholders.map((p) => [p.status, p.path]),
    [["too-deep", [0, 0, 0, 0]]],
  );
  assert.deepEqual(
    got.sources.map((s) => s.depth),
    [1, 2, 3],
  );

  // 2 -> 3 -> 2 claimed published: the second 2 is a cycle and is not read again.
  reader = readerOf(
    new Map([
      [2, `# Two\n\n${include(3)}\n`],
      [3, `# Three\n\n${include(2)}\n`],
    ]),
  );
  got = await expandIncludes({
    text: include(2),
    embeds: [
      includeOf(0, 2, "published", {
        embeds: [
          includeOf(0, 3, "published", {
            embeds: [includeOf(0, 2, "published")],
          }),
        ],
      }),
    ],
    readPart: reader.readPart,
  });
  assert.deepEqual(
    reader.calls.map((c) => c.documentId),
    [id(2), id(3)],
  );
  assert.deepEqual(
    got.placeholders.map((p) => p.status),
    ["cycle"],
  );
  // With the root's id, an include of the root itself is a cycle at once.
  reader = readerOf(new Map([[1, "# Root\n"]]));
  got = await expandIncludes({
    text: include(1),
    embeds: [includeOf(0, 1, "published")],
    readPart: reader.readPart,
    documentId: id(1),
  });
  assert.equal(got.markdown, INCLUDE_NOTES.cycle);
  assert.equal(reader.calls.length, 0);

  // Bytes: the root text plus every included stretch, at most 2,000,000 (no title: an exact fill).
  const root = `${include(7, " heading=false")}\n\n${include(8)}\n`;
  const fill = DOCUMENT_BUDGETS.resolvedBytes - Buffer.byteLength(root);
  reader = readerOf(
    new Map([
      [7, "é".repeat(Math.floor(fill / 2)) + "x".repeat(fill % 2)],
      [8, "x"],
    ]),
  );
  got = await expandIncludes({
    text: root,
    embeds: [includeOf(0, 7, "published"), includeOf(1, 8, "published")],
    readPart: reader.readPart,
  });
  assert.deepEqual(
    got.placeholders.map((p) => p.status),
    ["over-budget"],
  );
  assert.equal(got.sources.length, 1);
  assert.ok(got.markdown.endsWith(`\n\n${INCLUDE_NOTES["over-budget"]}\n`));
});

test("a part= include and every other directive stay as written or go to the hook", async () => {
  const text = [
    "# Host",
    "",
    include(50, " part=documentation"),
    "",
    `::diagram{ref=ws/${id(51)}}`,
    "",
    ":::internal",
    include(52, " section=b-sub"),
    ":::",
    "",
  ].join("\n");
  const embeds = [
    {
      directive: 0,
      name: "include",
      reference: `ws/${id(50)}`,
      status: "published",
      target: target(50, { kind: "diagram" }),
    },
    includeOf(3, 52, "published"),
  ];
  const { readPart, calls } = readerOf(new Map([[52, DOC_B]]));
  const plain = await expandIncludes({ text, embeds, readPart });
  assert.equal(
    plain.markdown,
    text.replace(
      include(52, " section=b-sub"),
      "\n## B two sub {#b-sub}\n\nSub text.\n",
    ),
  );
  assert.deepEqual(
    calls.map((c) => c.documentId),
    [id(52)],
  );
  const seen = [];
  const hooked = await expandIncludes({
    text,
    embeds,
    readPart,
    embed: async ({ directive, entry }) => {
      seen.push([directive.name, entry?.status ?? null]);
      return directive.name === "include" ? "[documentation]" : null;
    },
  });
  assert.deepEqual(seen, [
    ["include", "published"],
    ["diagram", null],
    ["internal", null],
  ]);
  assert.ok(
    hooked.markdown.startsWith("# Host\n\n[documentation]\n\n::diagram"),
  );
});

test("an expanded stretch cannot swallow the host's text after it", async () => {
  const text = `# Host\n\n${include(60)}\n\n::diagram{ref=ws/${id(61)}}\n`;
  const { readPart } = readerOf(new Map([[60, "# Part\n\n```\nopen fence"]]));
  const got = await expandIncludes({
    text,
    // Titled as its opening heading, which then stands for the title (DG-185).
    embeds: [
      includeOf(0, 60, "published", { target: target(60, { title: "Part" }) }),
    ],
    readPart,
  });
  const after = parse(got.markdown).directives;
  assert.deepEqual(
    after.map((d) => d.name),
    ["pagebreak", "diagram"],
  );
  assert.equal(
    got.markdown.slice(got.sources[0].start, got.sources[0].end),
    "## Part\n\n```\nopen fence\n````",
  );
});

// Review round 1: internal text, container safety and one read per revision -------------

test("internal text keeps its mark: an internal section and an internal=true include are wrapped, once", async () => {
  const part = [
    "# Open {#open}",
    "",
    `::diagram{ref=ws/${id(78)}}`,
    "",
    ":::internal",
    "## Hidden {#hidden}",
    "",
    "Hidden text.",
    "",
    `::diagram{ref=ws/${id(79)}}`,
    ":::",
    "",
  ].join("\n");
  const hiddenDiagram = {
    directive: 2,
    name: "diagram",
    reference: `ws/${id(79)}`,
    status: "published",
  };
  // includedPart: the wrapper is directive 0 of the cut; the embed re-indexes past it.
  const cut = includedPart(part, {
    section: "hidden",
    under: 1,
    embeds: [
      { ...hiddenDiagram, directive: 0, reference: `ws/${id(78)}` },
      hiddenDiagram,
    ],
  });
  const wrapped = [
    ":::internal",
    "## Hidden {#hidden}",
    "",
    "Hidden text.",
    "",
    `::diagram{ref=ws/${id(79)}}`,
    ":::",
    "",
  ].join("\n");
  assert.equal(cut.markdown, wrapped);
  assert.equal(cut.internal, true);
  assert.deepEqual(cut.embeds, [{ ...hiddenDiagram, directive: 1 }]);
  assert.equal(
    parse(cut.markdown).directives[1].attributes.ref,
    `ws/${id(79)}`,
  );
  assert.ok(parse(cut.markdown).directives[1].internal);

  const plain = "# Plain {#plain}\n\nPlain text.\n";
  const text =
    [
      "# Host",
      include(80, " section=hidden"),
      include(81, " internal=true"),
      include(82, " section=hidden internal=true"),
      include(83),
    ].join("\n\n") + "\n";
  const { readPart, calls } = readerOf(
    new Map([
      [80, part],
      [81, plain],
      [82, part],
      [83, plain],
    ]),
  );
  const got = await expandIncludes({
    text,
    // The whole documents are titled as their opening heading (DG-185).
    embeds: [80, 81, 82, 83].map((n, i) =>
      includeOf(i, n, "published", {
        target: target(n, { title: n % 2 ? "Plain" : `Doc ${n}` }),
      }),
    ),
    readPart,
  });
  const block = wrapped.slice(0, -1);
  // DG-185: a whole document starts on a new page; a section does not. An internal=true
  // one's break stands inside its wrapper, so a customer copy removes both.
  const plainBlock =
    ":::internal\n::pagebreak\n\n## Plain {#plain}\n\nPlain text.\n:::";
  assert.equal(
    got.markdown,
    [
      "# Host",
      block,
      plainBlock,
      block,
      "::pagebreak",
      "## Plain {#plain}\n\nPlain text.",
    ].join("\n\n") + "\n",
  );
  assert.deepEqual(
    got.sources.map((s) => [got.markdown.slice(s.start, s.end), s.internal]),
    [
      [block, true],
      [plainBlock, true],
      [block, true],
      ["## Plain {#plain}\n\nPlain text.", false],
    ],
  );
  assert.equal(calls.length, 4);
  // Every included heading but the last stands in internal text.
  assert.deepEqual(
    parse(got.markdown).headings.map((h) => [h.text, h.internal]),
    [
      ["Host", false],
      ["Hidden", true],
      ["Plain", true],
      ["Hidden", true],
      ["Plain", false],
    ],
  );
  // An include inside the host's own internal block is internal text, not wrapped again.
  const inBox = await expandIncludes({
    text: `# Host\n\n:::internal\n${include(81)}\n:::\n`,
    embeds: [
      includeOf(1, 81, "published", { target: target(81, { title: "Plain" }) }),
    ],
    readPart,
  });
  assert.equal(
    inBox.markdown,
    "# Host\n\n:::internal\n\n::pagebreak\n\n## Plain {#plain}\n\nPlain text.\n\n:::\n",
  );
  assert.deepEqual(
    inBox.sources.map((s) => s.internal),
    [true],
  );
});

test("inside a container, a part whose lines would close it early is not placed; at top level it is", async () => {
  const fenced = "# Fenced {#fenced}\n\n```text\n:::\n```\n";
  const stray = "# Stray {#stray}\n\nText.\n\n:::\n\nMore.\n";
  const fine = "# Fine {#fine}\n\nFine text.\n";
  const text = [
    "# Host",
    "",
    ":::internal",
    "Secret intro.",
    "",
    include(70),
    "",
    include(71),
    "",
    include(72),
    "",
    "Secret outro.",
    ":::",
    "",
    include(70),
    "",
    include(71),
    "",
    include(71, " internal=true"),
    "",
    "Public.",
    "",
  ].join("\n");
  const { readPart, calls } = readerOf(
    new Map([
      [70, fenced],
      [71, stray],
      [72, fine],
    ]),
  );
  const got = await expandIncludes({
    text,
    embeds: [70, 71, 72, 70, 71, 71].map((n, i) =>
      includeOf(i + 1, n, "published", {
        target: target(n, {
          title: { 70: "Fenced", 71: "Stray", 72: "Fine" }[n],
        }),
      }),
    ),
    readPart,
  });
  assert.deepEqual(
    got.placeholders.map((p) => [p.status, p.path]),
    [
      ["unbalanced", [1]],
      ["unbalanced", [2]],
      ["unbalanced", [6]],
    ],
  );
  for (const p of got.placeholders)
    assert.equal(got.markdown.slice(p.start, p.end), INCLUDE_NOTES.unbalanced);
  assert.deepEqual(
    got.sources.map((s) => [
      got.markdown.slice(s.start, s.end).split("\n")[0],
      s.internal,
    ]),
    [
      ["## Fine {#fine}", true],
      ["## Fenced {#fenced}", false],
      ["## Stray {#stray}", false],
    ],
  );
  // The host's internal block still holds all of its own text and ends at its own closer.
  const box = parse(got.markdown).directives[0];
  assert.equal(box.name, "internal");
  const inside = got.markdown.slice(box.range[0], box.range[1]);
  assert.ok(inside.endsWith("Secret outro.\n:::"), inside);
  assert.ok(!got.markdown.slice(box.range[1]).includes("Secret"));
  // At top level the same texts expand as written.
  assert.ok(got.markdown.includes("```text\n:::\n```"));
  assert.ok(got.markdown.includes("Text.\n\n:::\n\nMore."));
  // Each part is read once, however often it is included.
  assert.deepEqual(
    calls.map((c) => c.documentId),
    [id(70), id(71), id(72)],
  );
});

test("one read per resolved revision: two sections of one part call the reader once", async () => {
  const text =
    [
      "# Host",
      include(90, " section=b-one"),
      include(90, " section=b-three"),
      include(91),
      include(91),
      include(90, " section=b-one"),
    ].join("\n\n") + "\n";
  const { readPart, calls } = readerOf(
    new Map([
      [90, DOC_B],
      [91, new Error("boom")],
    ]),
  );
  const got = await expandIncludes({
    text,
    embeds: [
      includeOf(0, 90, "published"),
      includeOf(1, 90, "published"),
      includeOf(2, 91, "published"),
      includeOf(3, 91, "published"),
      // Another revision of the same document is another read.
      includeOf(4, 90, "published", {
        target: target(90, { revisionId: id(390) }),
      }),
    ],
    readPart,
  });
  assert.deepEqual(
    calls.map((c) => [c.documentId, c.revisionId]),
    [
      [id(90), id(190)],
      [id(91), id(191)],
      [id(90), id(390)],
    ],
  );
  assert.deepEqual(
    got.sources.map((s) => [s.section, s.revisionId]),
    [
      ["b-one", id(190)],
      ["b-three", id(190)],
      ["b-one", id(390)],
    ],
  );
  assert.deepEqual(
    got.placeholders.map((p) => [p.status, p.path]),
    [
      ["unreadable", [2]],
      ["unreadable", [3]],
    ],
  );
});

// DG-146: research bundles ---------------------------------------------------------

/** A bundle written out of reading order: notes/b, outputs/x, notes/a, notes/b/c. */
const BUNDLE = [
  "---",
  "kind: research",
  "title: Bundle",
  "---",
  "# Topic {#topic}",
  "",
  "Topic text.",
  "",
  '::part{path="notes/b"}',
  "---",
  "title: B",
  "# Not a heading",
  "---",
  "# B {#b}",
  "",
  `::diagram{ref=ws/${id(40)}}`,
  "",
  '::part{path="outputs/x"}',
  "---",
  "title: X",
  ":::",
  "```",
  "---",
  "# X {#x}",
  "",
  "X text.",
  "",
  '::part{path="notes/a"}',
  "---",
  "title: A",
  "---",
  "# A {#a}",
  "",
  "A text.",
  "",
  "## A sub {#a-sub}",
  "",
  "Sub text.",
  "",
  '::part{path="notes/b/c"}',
  "---",
  "title: C",
  "---",
  "## C {#c}",
  "",
  `::diagram{ref=ws/${id(41)}}`,
  "",
].join("\n");
const noMarks = (markdown) => {
  assert.ok(!markdown.includes("::part"), markdown);
  assert.ok(!/^title:/m.test(markdown), markdown);
  assert.ok(!markdown.includes("Not a heading"), markdown);
  assert.ok(!/^---$/m.test(markdown), markdown);
};

test("DG-146: a part is its body only, without marker or front matter, re-levelled as a document", () => {
  const got = includedPart(BUNDLE, { part: "notes/a", under: 1 });
  assert.equal(
    got.markdown,
    "## A {#a}\n\nA text.\n\n### A sub {#a-sub}\n\nSub text.\n\n",
  );
  assert.equal(got.level, 2);
  assert.equal(got.internal, false);
  // A nested path, with its embed re-indexed to the cut's own directives.
  const parsed = parse(BUNDLE);
  const c = parsed.directives.findIndex(
    (d) => d.attributes.ref === `ws/${id(41)}`,
  );
  const nested = includedPart(BUNDLE, {
    part: "notes/b/c",
    embeds: [{ directive: c, name: "diagram", reference: `ws/${id(41)}` }],
    parsed,
  });
  assert.equal(nested.markdown, `## C {#c}\n\n::diagram{ref=ws/${id(41)}}\n`);
  assert.deepEqual(
    nested.embeds.map((e) => e.directive),
    [0],
  );
  noMarks(nested.markdown);
  // A part path that is not there, a document without parts, and section with part: null.
  assert.equal(includedPart(BUNDLE, { part: "notes/gone" }), null);
  assert.equal(includedPart(BUNDLE, { part: "documentation" }), null);
  assert.equal(includedPart(DOC_B, { part: "notes/a" }), null);
  assert.equal(includedPart(BUNDLE, { part: "notes/a", section: "a" }), null);
});

test("DG-146: a whole bundle is its topic body and every part body in reading order, never a marker or part front matter", () => {
  const parsed = parse(BUNDLE);
  const refs = [40, 41].map((n) =>
    parsed.directives.findIndex((d) => d.attributes.ref === `ws/${id(n)}`),
  );
  const got = includedPart(BUNDLE, {
    under: 1,
    embeds: refs.map((directive, i) => ({
      directive,
      name: "diagram",
      reference: `ws/${id(40 + i)}`,
    })),
  });
  noMarks(got.markdown);
  // Reading order: topic, notes/b, notes/b/c, notes/a, outputs/x; each re-levelled by 1.
  assert.deepEqual(
    levels(got.markdown).map(([level, text]) => `${level} ${text}`),
    ["2 Topic", "2 B", "3 C", "2 A", "3 A sub", "2 X"],
  );
  const own = parse(got.markdown);
  assert.deepEqual(
    got.embeds.map((e) => own.directives[e.directive].attributes.ref),
    [`ws/${id(40)}`, `ws/${id(41)}`],
  );
  // The include module and the resolver count the same stretches.
  const stretches = includedStretches(BUNDLE, {}, parsed);
  assert.deepEqual(
    stretches.map(([from, to]) => BUNDLE.slice(from, to).trim().split("\n")[0]),
    ["# Topic {#topic}", "# B {#b}", "## C {#c}", "# A {#a}", "# X {#x}"],
  );
  assert.deepEqual(includedStretches(BUNDLE, { part: "notes/a" }, parsed), [
    [
      parsed.parts.find((p) => p.path === "notes/a").bodyStart,
      parsed.parts.find((p) => p.path === "notes/a").end,
    ],
  ]);
  assert.equal(includedStretches(BUNDLE, { part: "notes/gone" }), null);
  // A document without parts is cut exactly as before.
  assert.deepEqual(includedStretches(DOC_B), [[0, DOC_B.length]]);
});

test("DG-146: a section in a bundle ends no later than its part, even before an unclosed part front matter", () => {
  // `# A` would run on to the end of the text; `## A sub` too.
  const parsed = parse(BUNDLE);
  const a = parsed.parts.find((p) => p.path === "notes/a");
  assert.equal(sectionRange(BUNDLE, "a").end, a.end);
  assert.equal(sectionRange(BUNDLE, "a-sub").end, a.end);
  // A topic section ends at the first marker.
  assert.equal(sectionRange(BUNDLE, "topic").end, parsed.parts[0].start);
  assert.equal(
    includedPart(BUNDLE, { section: "b" }).markdown.trimEnd(),
    ["# B {#b}", "", `::diagram{ref=ws/${id(40)}}`].join("\n"),
  );
  // A part front matter that is never closed (holding ``` and :::) after the section.
  const unclosed = [
    "---",
    "kind: research",
    "---",
    "# Topic {#t}",
    "",
    "Text.",
    "",
    '::part{path="notes/a"}',
    "---",
    "```",
    ":::",
    "# Inside {#inside}",
  ].join("\n");
  const range = sectionRange(unclosed, "t");
  assert.equal(
    unclosed.slice(range.start, range.end),
    "# Topic {#t}\n\nText.\n\n",
  );
  assert.equal(
    includedPart(unclosed, { section: "t" }).markdown,
    "# Topic {#t}\n\nText.\n\n",
  );
});

test("DG-146: expandIncludes expands a part and a whole bundle, notes a missing part, and keeps part=documentation of a diagram", async () => {
  const text = [
    "# Host",
    "",
    include(60, " part=notes/a"),
    "",
    include(61, " part=notes/gone"),
    "",
    include(62, " part=documentation"),
    "",
    include(63, " part=documentation"),
    "",
    ":::internal",
    include(64),
    ":::",
    "",
  ].join("\n");
  const embeds = [
    includeOf(0, 60, "published"),
    includeOf(1, 61, "published"),
    includeOf(2, 62, "published"),
    {
      ...includeOf(3, 63, "published"),
      target: target(63, { kind: "diagram" }),
    },
    includeOf(5, 64, "published"),
  ];
  const { readPart, calls } = readerOf(
    new Map([
      [60, BUNDLE],
      [61, BUNDLE],
      [62, BUNDLE],
      [64, BUNDLE],
    ]),
  );
  const got = await expandIncludes({ text, embeds, readPart });
  assert.ok(
    got.markdown.startsWith(
      "# Host\n\n## A {#a}\n\nA text.\n\n### A sub {#a-sub}\n\nSub text.\n\n",
    ),
    got.markdown,
  );
  assert.ok(got.markdown.includes(INCLUDE_NOTES["missing-part"]));
  // part=documentation of a document names no part; of a diagram it stays as written.
  assert.deepEqual(
    got.placeholders.map((p) => [p.status, p.path]),
    [
      ["missing-part", [1]],
      ["missing-part", [2]],
    ],
  );
  assert.ok(got.markdown.includes(include(63, " part=documentation")));
  // The whole bundle, inside a container: no part front matter (its `:::` line) is in it.
  const inner = got.sources.find((s) => s.documentId === id(64));
  const placed = got.markdown.slice(inner.start, inner.end);
  noMarks(placed);
  assert.ok(!placed.includes(":::"), placed);
  // DG-185: under the bundle's title, its topic and parts one level below it.
  assert.ok(placed.startsWith("## Doc 64\n\n### Topic {#topic}"), placed);
  assert.deepEqual(
    got.sources.map((s) => [s.documentId, s.part ?? null]),
    [
      [id(60), "notes/a"],
      [id(64), null],
    ],
  );
  assert.deepEqual(
    calls.map((c) => c.documentId),
    [id(60), id(61), id(62), id(64)],
  );
  assert.equal(
    INCLUDE_NOTES["missing-part"],
    "The part this include names is not in its document, so it is not shown.",
  );
});

test("DG-258: a product's documentation include (`via`) is its documentation document, whole", async () => {
  const text = ["# Host", "", include(69, " part=documentation"), ""].join(
    "\n",
  );
  const embeds = [
    includeOf(0, 69, "published", {
      target: target(70),
      via: { documentId: id(69), kind: "product" },
    }),
  ];
  const { readPart, calls } = readerOf(new Map([[70, BUNDLE]]));
  const got = await expandIncludes({ text, embeds, readPart });
  assert.deepEqual(got.placeholders, []);
  assert.ok(!got.markdown.includes(INCLUDE_NOTES["missing-part"]));
  assert.deepEqual(
    got.sources.map((s) => [s.documentId, s.part ?? null]),
    [[id(70), null]],
  );
  const placed = got.markdown.slice(got.sources[0].start, got.sources[0].end);
  assert.ok(placed.startsWith("## Doc 70\n\n### Topic {#topic}"), placed);
  assert.deepEqual(
    calls.map((c) => c.documentId),
    [id(70)],
  );
});

test("DG-146: an include with part= stays as written for a diagram, and for no target unless it names a bundle path", async () => {
  const bare = (directive, n) => ({
    directive,
    name: "include",
    reference: `ws/${id(n)}`,
    status: "restricted",
  });
  const text = [
    include(70, " part=notes/a"),
    "",
    include(71, " part=documentation"),
    "",
    include(72, " part=other"),
    "",
  ].join("\n");
  const embeds = [
    bare(0, 70),
    bare(1, 71),
    {
      ...includeOf(2, 72, "published"),
      target: target(72, { kind: "component" }),
    },
  ];
  const { readPart, calls } = readerOf(new Map());
  const got = await expandIncludes({ text, embeds, readPart });
  // A restricted bundle part is the restricted note; the others stay as written.
  assert.deepEqual(
    got.placeholders.map((p) => [p.status, p.path]),
    [["restricted", [0]]],
  );
  assert.ok(got.markdown.startsWith(INCLUDE_NOTES.restricted), got.markdown);
  assert.ok(got.markdown.includes(include(71, " part=documentation")));
  assert.ok(got.markdown.includes(include(72, " part=other")));
  assert.deepEqual(calls, []);
});

test("DG-146: text past the part bound is in no cut, and never opens the host's internal block", async () => {
  const parts = Array.from(
    { length: 2000 },
    (_, i) => `::part{path="notes/n${i}"}\n---\ntitle: x\n---\nBody ${i}.\n`,
  ).join("");
  // The 2001st marker's front matter is never closed.
  const bundle = `---\nkind: research\n---\n# Topic\n\n${parts}::part{path="notes/z"}\n---\nleak: [\n`;
  const text = `${include(80)}\n\n:::internal\nsecret\n:::\n`;
  const { readPart } = readerOf(new Map([[80, bundle]]));
  const got = await expandIncludes({
    text,
    embeds: [includeOf(0, 80, "published")],
    readPart,
  });
  assert.ok(got.markdown.includes("Body 1999."), got.markdown.slice(-200));
  assert.ok(!got.markdown.includes("leak"), got.markdown.slice(-200));
  const parsed = parseDocumentBody(got.markdown);
  const at = got.markdown.indexOf("secret");
  assert.ok(
    parsed.directives.some(
      (d) =>
        d.name === "internal" && d.bodyRange[0] <= at && at < d.bodyRange[1],
    ),
    got.markdown.slice(-200),
  );
  // The last recorded part's own cut ends before the overflow marker.
  const last = includedPart(bundle, { part: "notes/n1999" });
  assert.equal(last.markdown, "Body 1999.\n");
});

test("DG-146: joined parts that would leave a fence open are not placed", async () => {
  // Alone each body is closed; joined, the second's indented fence opens in
  // the first's list item and its unindented closer opens a new fence.
  const bundle = [
    "---",
    "kind: research",
    "---",
    "# Topic",
    "",
    '::part{path="notes/a"}',
    "---",
    "title: A",
    "---",
    "- item",
    "",
    '::part{path="notes/b"}',
    "---",
    "title: B",
    "---",
    "  ```",
    "code",
    "```",
    "",
  ].join("\n");
  assert.equal(includedPart(bundle), null);
  const { readPart } = readerOf(new Map([[81, bundle]]));
  const got = await expandIncludes({
    text: `${include(81)}\n\n:::internal\nsecret\n:::\n`,
    embeds: [includeOf(0, 81, "published")],
    readPart,
  });
  const parsed = parseDocumentBody(got.markdown);
  const at = got.markdown.indexOf("secret");
  assert.ok(
    parsed.directives.some(
      (d) =>
        d.name === "internal" && d.bodyRange[0] <= at && at < d.bodyRange[1],
    ),
    got.markdown,
  );
  assert.deepEqual(
    got.placeholders.map((p) => [p.status, p.path]),
    [["unbalanced", [0]]],
  );
});

// DG-185: a whole included document reads as pages of the host --------------------------

const CLOSING = [
  "# Doc {#doc}",
  "",
  "Body.",
  "",
  "## End {#end}",
  "",
  "End text.",
  "",
  ':::band{page="true"}',
  "About us.",
  ":::",
  "",
].join("\n");

test("DG-185: the include's title is the document's by default, its own when written, none when hidden", () => {
  assert.equal(includeTitle({}, "Guide"), "Guide");
  assert.equal(includeTitle({ title: "Other" }, "Guide"), "Other");
  assert.equal(includeTitle({ title: "   " }, "Guide"), "Guide");
  assert.equal(
    includeTitle({ heading: "false", title: "Other" }, "Guide"),
    null,
  );
  assert.equal(includeTitle({ heading: false }, "Guide"), null);
  assert.equal(includeTitle({}, ""), null);
  assert.equal(includeTitle({}, undefined), null);
});

test("DG-185: a titled whole document opens with its title at under + 1, its body one level under", () => {
  const part = includedPart(SECTIONS, { under: 2, title: "Sections" });
  assert.ok(part.markdown.startsWith("### Sections\n\n#### Intro {#intro}\n"));
  assert.deepEqual(levels(part.markdown).slice(0, 3), [
    [3, "Sections"],
    [4, "Intro"],
    [5, "Detail"],
  ]);
  // Its punctuation cannot turn into Markdown; a body of nothing is the title alone.
  assert.equal(
    includedPart(CLOSING, { under: 1, title: "My *Doc* #1" }).markdown.split(
      "\n",
    )[0],
    "## My \\*Doc\\* \\#1",
  );
  assert.equal(includedPart("", { title: "T" }).markdown, "# T\n");
  assert.equal(
    includedPart("Just text.\n", { title: "T" }).markdown,
    "# T\n\nJust text.\n",
  );
  // A section takes no title.
  assert.ok(
    includedPart(SECTIONS, {
      section: "detail",
      title: "X",
    }).markdown.startsWith("# Detail"),
  );
});

test("DG-185: a document that opens with its title's heading keeps that heading as the title, once", () => {
  for (const title of ["Doc", "doc", "  DOC "]) {
    const part = includedPart(CLOSING, { under: 1, title });
    assert.deepEqual(levels(part.markdown), [
      [2, "Doc"],
      [3, "End"],
    ]);
  }
  // Other words: the title is added above the document's own first heading.
  assert.deepEqual(
    levels(includedPart(CLOSING, { under: 1, title: "Docs" }).markdown),
    [
      [2, "Docs"],
      [3, "Doc"],
      [4, "End"],
    ],
  );
});

test("DG-377 M1 (Web view only): with no title, an opener that is the title is not drawn and the body stands at under + 1", () => {
  const source =
    "# Source T {#source-t}\n\nIntro.\n\n## First {#first}\n\nA.\n\n### Deep\n\nB.\n";
  const cut = (options) => includedPart(source, { under: 2, ...options });
  // Today, and still: without a title the opener stays an ordinary heading at under + 1.
  const today = cut({ title: null });
  assert.deepEqual(levels(today.markdown), [
    [3, "Source T"],
    [4, "First"],
    [5, "Deep"],
  ]);
  // The opener has the words of a dropped title (any case, any spaces): it is not drawn, and its
  // body's top headings stand at under + 1 ("##" under "## Whole" is "###").
  for (const words of ["Source T", "  source   t "]) {
    const dropped = cut({ title: null, droppedTitles: ["Other", words] });
    assert.deepEqual(levels(dropped.markdown), [
      [3, "First"],
      [4, "Deep"],
    ]);
    assert.doesNotMatch(dropped.markdown, /Source T|source-t/);
    assert.match(dropped.markdown, /Intro\./);
    assert.equal(dropped.level, 3);
  }
  // An opener of other words is kept, an ordinary chapter at under + 1, exactly as today.
  assert.equal(
    cut({ title: null, droppedTitles: ["Something else"] }).markdown,
    today.markdown,
  );
  // With a title (heading=true, DG-185's default, title=) the option changes nothing.
  for (const title of ["Source T", "Renamed"])
    assert.equal(
      cut({ title, droppedTitles: ["Source T"] }).markdown,
      cut({ title }).markdown,
      title,
    );
  // A section, an empty list and an opener after text change nothing either.
  assert.equal(
    cut({ section: "first", droppedTitles: ["First"] }).markdown,
    cut({ section: "first" }).markdown,
  );
  assert.equal(cut({ droppedTitles: [] }).markdown, today.markdown);
  const late = `Before.\n\n${source}`;
  assert.equal(
    includedPart(late, { under: 2, droppedTitles: ["Source T"] }).markdown,
    includedPart(late, { under: 2 }).markdown,
  );
  // The nested embeds still point into the cut.
  const withEmbed = `# Source T\n\n## First\n\n::include{ref=ws/${id(9)}}\n`;
  const embeds = [{ directive: 0, name: "include" }];
  const kept = includedPart(withEmbed, {
    under: 2,
    embeds,
    droppedTitles: ["Source T"],
  });
  assert.deepEqual(kept.embeds, [{ directive: 0, name: "include" }]);
  assert.deepEqual(levels(kept.markdown), [[3, "First"]]);
});

test("DG-185: a closing full-page band is left out of a whole document and a section that runs to its end", () => {
  const whole = includedPart(CLOSING, { under: 1 });
  assert.equal(
    whole.markdown,
    "## Doc {#doc}\n\nBody.\n\n### End {#end}\n\nEnd text.\n\n",
  );
  assert.doesNotMatch(
    includedPart(CLOSING, { section: "end" }).markdown,
    /band|About us/,
  );
  assert.doesNotMatch(
    includedPart(CLOSING, { section: "doc" }).markdown,
    /band|About us/,
  );
  // Kept: a band that is no full page, one with text after it, and one inside a container.
  for (const text of [
    CLOSING.replace('page="true"', 'page="false"'),
    `${CLOSING}Tail.\n`,
    CLOSING.replace(
      ':::band{page="true"}\nAbout us.\n:::',
      '::::internal\n:::band{page="true"}\nAbout us.\n:::\n::::',
    ),
  ])
    assert.match(includedPart(text, { under: 1 }).markdown, /About us\./, text);
});

test("DG-185: the expansion titles a whole include, starts it on a new page unless it opens the text, and decodes the title", async () => {
  const { readPart } = readerOf(new Map([[2, "Body two.\n"]]));
  const embeds = [includeOf(0, 2, "published")];
  const expand = (text) => expandIncludes({ text, embeds, readPart });
  // Under a heading: a page break first, then the title one level under.
  assert.equal(
    (await expand(`# Root\n\n${include(2)}\n`)).markdown,
    "# Root\n\n::pagebreak\n\n## Doc 2\n\nBody two.\n",
  );
  // First in the text: no empty page before it.
  assert.equal(
    (await expand(`${include(2)}\n\nAfter.\n`)).markdown,
    "# Doc 2\n\nBody two.\n\nAfter.\n",
  );
  // A written title, decoded; a hidden one.
  assert.equal(
    (await expand(`${include(2, ' title="A &quot;B&quot;"')}\n`)).markdown,
    '# A "B"\n\nBody two.\n',
  );
  assert.equal(
    (await expand(`${include(2, " heading=false")}\n`)).markdown,
    "Body two.\n",
  );
  // A section: no title and no page break.
  const { readPart: readSection } = readerOf(
    new Map([[2, "# S {#s}\n\nS text.\n"]]),
  );
  const section = await expandIncludes({
    text: `# Root\n\n${include(2, " section=s")}\n`,
    embeds,
    readPart: readSection,
  });
  assert.equal(section.markdown, "# Root\n\n## S {#s}\n\nS text.\n");
});

test("owner request 2026-10-21: newpage on the include decides whether it starts on a new page", async () => {
  const { readPart } = readerOf(new Map([[2, "# S {#s}\n\nBody two.\n"]]));
  const embeds = [includeOf(0, 2, "published")];
  const expand = async (text) =>
    (await expandIncludes({ text, embeds, readPart })).markdown;
  // A whole document with newpage=false flows on after the text above.
  assert.equal(
    await expand(`# Root\n\n${include(2, " newpage=false")}\n`),
    "# Root\n\n## Doc 2\n\n### S {#s}\n\nBody two.\n",
  );
  // A section with newpage=true starts on a new page.
  assert.equal(
    await expand(`# Root\n\n${include(2, " section=s newpage=true")}\n`),
    "# Root\n\n::pagebreak\n\n## S {#s}\n\nBody two.\n",
  );
  // Written true on a whole document: as before.
  assert.match(
    await expand(`# Root\n\n${include(2, " newpage=true")}\n`),
    /^# Root\n\n::pagebreak\n\n## Doc 2\n/,
  );
});
