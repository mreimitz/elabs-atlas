import test from "node:test";
import assert from "node:assert/strict";
import {
  BUDGET_MESSAGES,
  budgetDiagnostics,
  createDocumentResolution,
  partStatus,
  resolveEmbeds,
} from "../../server/managed/document-resolution.mjs";
import { expandIncludes } from "../../server/managed/document-includes.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { domainError } from "../../server/managed/routes/domain.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

/**
 * DG-137 D5: the pure core of the follow-publication resolver. Statuses per
 * view, document order and nesting, cycles, depth, the embed and byte
 * budgets, and that a restricted part carries nothing but its directive.
 */
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROOT = id(1);
const diagram = (n) => `::diagram{ref=ws/${id(n)}}`;
const include = (n) => `::include{ref=ws/${id(n)}}`;
const doc = (...lines) => `# Doc\n\n${lines.join("\n\n")}\n`;
const pub = (n, revision = 100 + n, publication = 200 + n) => ({
  reference: `ws/${id(n)}`,
  kind: "diagram",
  documentId: id(n),
  revisionId: id(revision),
  contentHash: "h",
  authority: {
    type: "publication",
    publicationId: id(publication),
    targetDocumentId: id(n),
  },
});
const direct = (n, revision = 100 + n) => ({
  reference: `ws/${id(n)}`,
  kind: "diagram",
  documentId: id(n),
  revisionId: id(revision),
  contentHash: "h",
  authority: { type: "direct" },
});
/** A resolved part: a diagram, or a document with its own text and pins. */
function part(n, { kind = "diagram", text = "", pins = [], status } = {}) {
  return {
    status: status ?? "published",
    target: {
      documentId: id(n),
      kind,
      title: `Part ${n}`,
      revisionId: id(100 + n),
      publicationId: id(200 + n),
    },
    follows: kind === "doc",
    text,
    pins,
    path: [id(n)],
  };
}
/** A lookup over `parts` (by document number) that records every call. */
function lookupOf(parts) {
  const calls = [];
  const lookup = async ({ documentId }) => {
    calls.push(documentId);
    return parts.get(documentId) ?? null;
  };
  return { lookup, calls };
}
const resolve = (text, parts, options = {}) => {
  const { lookup, calls } = lookupOf(
    new Map([...parts].map(([n, p]) => [id(n), p])),
  );
  return resolveEmbeds({
    text,
    pins: options.pins ?? [],
    path: options.path ?? [ROOT],
    lookup,
    ...(options.budgets ? { budgets: options.budgets } : {}),
  }).then((result) => ({ ...result, calls }));
};
const statuses = (embeds) =>
  embeds.map((e) => (e.embeds ? [e.status, statuses(e.embeds)] : e.status));

// partStatus ---------------------------------------------------------------

const hit = (status, revision = 7) => ({
  status,
  target: {
    documentId: id(5),
    kind: "diagram",
    title: "T",
    revisionId: id(revision),
    publicationId: status === "draft" ? null : id(9),
  },
});
/** Probes answering `answers`; any probe not listed must not be consulted. */
function probe(answers) {
  const calls = [];
  const make = (name) => async (arg) => {
    calls.push([name, arg ?? null]);
    if (!Object.hasOwn(answers, name)) throw new Error(`${name} consulted`);
    return answers[name];
  };
  return {
    calls,
    probe: {
      current: make("current"),
      publication: make("publication"),
      draft: make("draft"),
      withdrawn: make("withdrawn"),
    },
  };
}

test("revision live: current publication, else head draft, else withdrawn from a publication pin", async () => {
  let p = probe({ current: hit("published") });
  assert.equal(
    (await partStatus("revision-live", null, p.probe)).status,
    "published",
  );
  p = probe({ current: null, draft: hit("draft") });
  assert.equal(
    (await partStatus("revision-live", null, p.probe)).status,
    "draft",
  );
  assert.deepEqual(p.calls.at(-1), ["draft", null]);
  p = probe({ current: null, draft: null, withdrawn: hit("withdrawn") });
  assert.equal(
    (await partStatus("revision-live", pub(5), p.probe)).status,
    "withdrawn",
  );
  assert.equal(p.calls.at(-1)[1].authority.publicationId, id(205));
  // A direct pin is never withdrawn; no pin at all neither.
  p = probe({ current: null, draft: null });
  assert.equal(await partStatus("revision-live", direct(5), p.probe), null);
  assert.equal(await partStatus("revision-live", null, p.probe), null);
});

test("revision live: a chart of the read document is its newest saved state for an editor", async () => {
  const own = async () => true,
    status = (p, pin = null) =>
      partStatus("revision-live", pin, { ...p.probe, own });
  let p = probe({ current: hit("published", 105), draft: hit("draft", 106) });
  assert.equal((await status(p)).target.revisionId, id(106));
  assert.deepEqual(p.calls.at(-1), ["draft", null]);
  // Nothing saved since the publication: it stays the publication.
  p = probe({ current: hit("published", 105), draft: hit("draft", 105) });
  assert.equal((await status(p)).status, "published");
  // A reader of publications has no draft and sees the publication.
  p = probe({ current: hit("published", 105), draft: null });
  assert.equal((await status(p)).status, "published");
  // Any other part keeps the publication; its draft is not consulted.
  p = probe({ current: hit("published", 105) });
  assert.equal(
    (
      await partStatus("revision-live", null, {
        ...p.probe,
        own: async () => false,
      })
    ).status,
    "published",
  );
  // The other views never ask whose chart it is.
  const never = async () => assert.fail("own consulted");
  p = probe({ current: hit("published", 106) });
  assert.equal(
    (
      await partStatus("publication-live", pub(5), {
        ...p.probe,
        own: never,
      })
    ).target.revisionId,
    id(106),
  );
  p = probe({ draft: hit("draft", 41) });
  await partStatus("revision-pinned", direct(5, 41), {
    ...p.probe,
    own: never,
  });
});

test("revision pinned: the pin itself; a direct pin is a draft only for an author", async () => {
  let p = probe({});
  assert.equal(await partStatus("revision-pinned", null, p.probe), null);
  p = probe({ draft: hit("draft") });
  assert.equal(
    (await partStatus("revision-pinned", direct(5, 41), p.probe)).status,
    "draft",
  );
  assert.deepEqual(p.calls, [["draft", id(41)]]);
  p = probe({ draft: null });
  assert.equal(await partStatus("revision-pinned", direct(5), p.probe), null);
  p = probe({ publication: hit("published") });
  assert.equal(
    (await partStatus("revision-pinned", pub(5, 105, 77), p.probe)).status,
    "published",
  );
  assert.deepEqual(p.calls, [["publication", id(77)]]);
  p = probe({ publication: null, withdrawn: hit("withdrawn") });
  assert.equal(
    (await partStatus("revision-pinned", pub(5), p.probe)).status,
    "withdrawn",
  );
  p = probe({ publication: null, withdrawn: null });
  assert.equal(await partStatus("revision-pinned", pub(5), p.probe), null);
});

test("publication live: current publication flagged when it moved past the sealed pin; never a draft", async () => {
  let p = probe({ current: hit("published", 105) });
  let got = await partStatus("publication-live", pub(5), p.probe);
  assert.equal(got.status, "published");
  assert.equal(got.target.changedSinceApproval, false);
  p = probe({ current: hit("published", 106) });
  got = await partStatus("publication-live", pub(5), p.probe);
  assert.equal(got.target.changedSinceApproval, true);
  p = probe({ current: null, withdrawn: hit("withdrawn", 105) });
  got = await partStatus("publication-live", pub(5), p.probe);
  assert.equal(got.status, "withdrawn");
  assert.equal(got.target.changedSinceApproval, false);
  // No draft probe is offered: consulting it would throw.
  p = probe({ current: null, withdrawn: null });
  assert.equal(await partStatus("publication-live", pub(5), p.probe), null);
  p = probe({});
  assert.equal(await partStatus("publication-live", direct(5), p.probe), null);
  assert.equal(await partStatus("publication-live", null, p.probe), null);
});

test("publication approved: exactly the sealed pin", async () => {
  let p = probe({ publication: hit("published") });
  assert.equal(
    (await partStatus("publication-approved", pub(5, 105, 88), p.probe)).status,
    "published",
  );
  assert.deepEqual(p.calls, [["publication", id(88)]]);
  p = probe({ publication: null, withdrawn: hit("withdrawn") });
  assert.equal(
    (await partStatus("publication-approved", pub(5), p.probe)).status,
    "withdrawn",
  );
  p = probe({});
  assert.equal(
    await partStatus("publication-approved", direct(5), p.probe),
    null,
  );
  await assert.rejects(partStatus("other", null, p.probe), {
    code: "invalid-input",
  });
});

// resolveEmbeds -------------------------------------------------------------

test("embeds are listed in document order, includes nest, catalog references are not listed", async () => {
  const nested = doc(diagram(21), include(22));
  const text = doc(
    diagram(11),
    "::catalog{ref=aws/compute/ec2}",
    include(12),
    "Prose.",
    diagram(13),
  );
  const parts = new Map([
    [11, part(11)],
    [12, part(12, { kind: "doc", text: nested })],
    [13, part(13, { status: "draft" })],
    [21, part(21, { status: "withdrawn" })],
    [22, part(22, { kind: "doc", text: doc("Leaf.") })],
  ]);
  const { embeds, changedSinceApproval } = await resolve(text, parts);
  assert.equal(changedSinceApproval, 0);
  assert.deepEqual(
    embeds.map((e) => [e.directive, e.name, e.reference, e.status]),
    [
      [0, "diagram", `ws/${id(11)}`, "published"],
      [2, "include", `ws/${id(12)}`, "published"],
      [3, "diagram", `ws/${id(13)}`, "draft"],
    ],
  );
  assert.deepEqual(statuses(embeds), [
    "published",
    ["published", ["withdrawn", ["published", []]]],
    "draft",
  ]);
  assert.deepEqual(embeds[0].target, parts.get(11).target);
  assert.equal(embeds[0].embeds, undefined, "a diagram nests nothing");
  // Directive indexes are the parser's own.
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  for (const e of embeds)
    assert.equal(parsed.directives[e.directive].name, e.name);
  assert.deepEqual(Object.keys(embeds[1]), [
    "directive",
    "name",
    "reference",
    "status",
    "target",
    "embeds",
  ]);
});

test("a restricted part is the same for an unknown, unreadable, wrong-kind and never-pinned target", async () => {
  const at = (n) => doc(diagram(n));
  const outcomes = [];
  // Unknown or unreadable: the lookup has nothing.
  outcomes.push((await resolve(at(31), new Map())).embeds[0]);
  // Wrong kind: a ::diagram of a document.
  outcomes.push(
    (await resolve(at(31), new Map([[31, part(31, { kind: "doc" })]])))
      .embeds[0],
  );
  // Never pinned: the view finds no pin, the lookup answers null.
  outcomes.push(
    (await resolve(at(31), new Map(), { pins: [direct(99)] })).embeds[0],
  );
  const bytes = outcomes.map((o) => JSON.stringify(o));
  assert.equal(new Set(bytes).size, 1);
  assert.deepEqual(outcomes[0], {
    directive: 0,
    name: "diagram",
    reference: `ws/${id(31)}`,
    status: "restricted",
  });
  // Nothing under a restricted include is read.
  const { embeds, calls } = await resolve(doc(include(32)), new Map());
  assert.deepEqual(statuses(embeds), ["restricted"]);
  assert.deepEqual(calls, [id(32)]);
});

test("a cycle stops at the include: the root itself and A to B to A", async () => {
  let got = await resolve(doc(include(1)), new Map());
  assert.deepEqual(statuses(got.embeds), ["cycle"]);
  assert.deepEqual(got.calls, [], "a cycle reads nothing");
  // A diagram embed of the root's own id is no include: no cycle.
  got = await resolve(doc(diagram(1)), new Map());
  assert.deepEqual(statuses(got.embeds), ["restricted"]);
  const b = doc(include(1), diagram(41));
  got = await resolve(
    doc(include(40)),
    new Map([
      [40, part(40, { kind: "doc", text: b })],
      [41, part(41)],
    ]),
  );
  assert.deepEqual(statuses(got.embeds), [
    ["published", ["cycle", "published"]],
  ]);
  assert.deepEqual(got.calls, [id(40), id(41)]);
  // A path entry of the resolved revision's own document counts too.
  const copy = part(42, { kind: "doc", text: doc(include(43)) });
  copy.path = [id(42), id(43)];
  got = await resolve(doc(include(42)), new Map([[42, copy]]));
  assert.deepEqual(statuses(got.embeds), [["published", ["cycle"]]]);
});

test("an include inside a document at depth 3 is too-deep", async () => {
  const chain = new Map([
    [51, part(51, { kind: "doc", text: doc(include(52)) })],
    [52, part(52, { kind: "doc", text: doc(include(53)) })],
    [53, part(53, { kind: "doc", text: doc(include(54), diagram(55)) })],
    [54, part(54, { kind: "doc", text: doc("Too deep.") })],
    [55, part(55)],
  ]);
  const got = await resolve(doc(include(51)), chain);
  assert.deepEqual(statuses(got.embeds), [
    ["published", [["published", [["published", ["too-deep", "published"]]]]]],
  ]);
  assert.ok(!got.calls.includes(id(54)), "nothing past the depth is read");
});

test("the 61st embed across the tree and every later one are over-budget", async () => {
  const many = (from, count) =>
    Array.from({ length: count }, (_, i) => diagram(from + i));
  const nested = doc(...many(1000, 40));
  const parts = new Map([[60, part(60, { kind: "doc", text: nested })]]);
  for (let i = 0; i < 40; i++) parts.set(1000 + i, part(1000 + i));
  for (let i = 0; i < 31; i++) parts.set(2000 + i, part(2000 + i));
  // A catalog embed counts as an embed but is not listed.
  const text = doc(
    "::catalog{ref=aws/compute/ec2}",
    ...many(2000, 29),
    include(60),
    diagram(2029),
  );
  const got = await resolve(text, parts);
  // 1 catalog + 29 diagrams + the include = 31; nested 32..71.
  const inner = got.embeds[29].embeds;
  assert.equal(got.embeds[29].status, "published");
  assert.deepEqual(
    inner.map((e) => e.status),
    [...Array(29).fill("published"), ...Array(11).fill("over-budget")],
  );
  assert.equal(got.embeds[30].status, "over-budget");
  assert.deepEqual(Object.keys(inner[29]), [
    "directive",
    "name",
    "reference",
    "status",
  ]);
  assert.ok(
    !got.calls.includes(id(1029)),
    "an over-budget embed reads nothing",
  );
});

test("an include that would take the resolved Markdown over 2,000,000 bytes is over-budget", async () => {
  const big = (n, bytes) =>
    part(n, { kind: "doc", text: `# Big\n\n${"x".repeat(bytes)}\n` });
  const root = doc(include(71), include(72), include(73));
  const got = await resolve(
    root,
    new Map([
      [71, big(71, 1_500_000)],
      [
        72,
        part(72, {
          kind: "doc",
          text: `${"y".repeat(600_000)}\n${include(74)}\n`,
        }),
      ],
      [73, big(73, 400_000)],
      [74, part(74)],
    ]),
  );
  assert.deepEqual(statuses(got.embeds), [
    ["published", []],
    "over-budget",
    ["published", []],
  ]);
  assert.ok(!got.calls.includes(id(74)), "nothing under it is read");
  // Exactly at the limit still fits.
  const rootBytes = Buffer.byteLength(doc(include(75)), "utf8");
  const exact = await resolve(
    doc(include(75)),
    new Map([
      [75, part(75, { kind: "doc", text: "z".repeat(2_000_000 - rootBytes) })],
    ]),
  );
  assert.deepEqual(statuses(exact.embeds), [["published", []]]);
});

test("the top-level changedSinceApproval counts flagged parts across the tree", async () => {
  const flagged = (n, changed, extra = {}) => {
    const p = part(n, extra);
    p.target = { ...p.target, changedSinceApproval: changed };
    return p;
  };
  const got = await resolve(
    doc(diagram(81), include(82)),
    new Map([
      [81, flagged(81, true)],
      [82, flagged(82, false, { kind: "doc", text: doc(diagram(83)) })],
      [83, flagged(83, true)],
    ]),
  );
  assert.equal(got.changedSinceApproval, 2);
  assert.equal(got.embeds[1].embeds[0].target.changedSinceApproval, true);
});

// budgetDiagnostics ----------------------------------------------------------

test("save-time diagnostics sit on the root directive that leads to the problem", async () => {
  const chain = new Map([
    [91, part(91, { kind: "doc", text: doc(include(1)) })],
    [92, part(92, { kind: "doc", text: doc(include(93)) })],
    [93, part(93, { kind: "doc", text: doc(include(94)) })],
    [94, part(94, { kind: "doc", text: doc(include(95)) })],
    [95, part(95, { kind: "doc", text: doc("Deep.") })],
  ]);
  const text = doc(diagram(90), include(91), include(92));
  const { embeds } = await resolve(text, chain);
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const diagnostics = budgetDiagnostics({ text, embeds });
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.severity, d.stage, d.range, d.message]),
    [
      [
        "ref-cycle",
        "error",
        "dependency",
        parsed.directives[1].headRange,
        BUDGET_MESSAGES.cycle,
      ],
      [
        "ref-depth",
        "error",
        "dependency",
        parsed.directives[2].headRange,
        BUDGET_MESSAGES.depth,
      ],
    ],
  );
  // An existing diagnostic with the same code and range is not repeated.
  assert.deepEqual(
    budgetDiagnostics({ text, embeds, existing: diagnostics }),
    [],
  );
});

test("save-time out-of-range: once, at the first root directive crossing a budget, not when the root alone is over", async () => {
  const many = (from, count) =>
    Array.from({ length: count }, (_, i) => diagram(from + i));
  const parts = new Map([
    [300, part(300, { kind: "doc", text: doc(...many(400, 40)) })],
    [301, part(301, { kind: "doc", text: doc(...many(500, 40)) })],
  ]);
  for (let i = 0; i < 40; i++) {
    parts.set(400 + i, part(400 + i));
    parts.set(500 + i, part(500 + i));
  }
  const text = doc(include(300), include(301));
  const { embeds } = await resolve(text, parts);
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  assert.deepEqual(
    budgetDiagnostics({ text, embeds }).map((d) => [d.code, d.range]),
    [["out-of-range", parsed.directives[1].headRange]],
  );
  // The root alone holds 61 embeds: the parser reports that, not this.
  const own = doc(...many(600, 61));
  const alone = await resolve(own, new Map());
  assert.deepEqual(budgetDiagnostics({ text: own, embeds: alone.embeds }), []);
  // A part the saver cannot read is not followed: no diagnostic.
  const hidden = await resolve(doc(include(700)), new Map());
  assert.deepEqual(
    budgetDiagnostics({ text: doc(include(700)), embeds: hidden.embeds }),
    [],
  );
});

// The resolver over a store: part-level refusals versus failures -----------

/**
 * `createDocumentResolution` over an in-memory context: the root document's
 * revision references one diagram part, and every source read of that part
 * throws `partError`.
 */
function storeResolution(partError) {
  const revision = id(2);
  const facts = {
    documents: { [ROOT]: { id: ROOT, kind: "doc" } },
    revisions: {
      [revision]: {
        id: revision,
        documentId: ROOT,
        yaml: doc(diagram(5)),
        dependencies: [],
      },
    },
  };
  const tx = {
    documents: {
      get: async (documentId) =>
        documentId === id(5)
          ? {
              id: id(5),
              kind: "diagram",
              publicationId: id(9),
              headRevisionId: id(7),
              deletedAt: null,
            }
          : null,
    },
  };
  const context = {
    store: { read: (fn) => fn(tx) },
    authenticate: async () => ({ now: new Date(0) }),
    load: async () => facts,
    decide: () => {},
  };
  const sources = {
    selected: async () => {
      throw partError;
    },
  };
  const resolution = createDocumentResolution({ context, sources });
  return () =>
    resolution.revisionReferences({
      actor: {},
      documentId: ROOT,
      revisionId: revision,
      view: "live",
    });
}

test("a part the reader may not read is restricted, but a part whose policy facts fail is a 503, as on the snapshot routes", async () => {
  const refused = await storeResolution(new StoreError("not-found"))();
  assert.deepEqual(
    refused.embeds.map((e) => e.status),
    ["restricted"],
  );
  // A fact failure (factFailure: policy-unavailable) is not "cannot read
  // this part": the snapshot routes answer it 503, and so does this read.
  await assert.rejects(
    storeResolution(new StoreError("policy-unavailable")),
    (error) => {
      assert.equal(error.code, "policy-unavailable");
      assert.equal(domainError(error).status, 503);
      return true;
    },
  );
});

// DG-142: section includes -----------------------------------------------------

const DOCUMENT_BUDGETS_BYTES = 2_000_000;
const includeSection = (n, section) =>
  `::include{ref=ws/${id(n)} section=${section}}`;
/** A document of three sections; `two` holds a diagram and an include. */
const SECTIONED = [
  "# One {#one}",
  diagram(301),
  "# Two {#two}",
  diagram(302),
  include(303),
  "# Three {#three}",
  diagram(304),
].join("\n\n");
const sectionedParts = () =>
  new Map([
    [300, part(300, { kind: "doc", text: SECTIONED })],
    [301, part(301)],
    [302, part(302)],
    [303, part(303, { kind: "doc", text: doc(diagram(305)) })],
    [304, part(304)],
    [305, part(305)],
  ]);

test("a section include walks only its section; nested embeds keep their index in the whole included text", async () => {
  const got = await resolve(doc(includeSection(300, "two")), sectionedParts());
  assert.deepEqual(statuses(got.embeds), [
    ["published", ["published", ["published", ["published"]]]],
  ]);
  // The diagrams of sections one and three are neither listed nor read.
  assert.deepEqual(
    got.embeds[0].embeds.map((e) => [e.directive, e.reference]),
    [
      [1, `ws/${id(302)}`],
      [2, `ws/${id(303)}`],
    ],
  );
  assert.ok(!got.calls.includes(id(301)) && !got.calls.includes(id(304)));
  assert.ok(got.calls.includes(id(305)), "the nested include is followed");
  // The whole document, as before.
  const whole = await resolve(doc(include(300)), sectionedParts());
  assert.deepEqual(statuses(whole.embeds), [
    [
      "published",
      ["published", "published", ["published", ["published"]], "published"],
    ],
  ]);
});

test("a missing section walks nothing and the include keeps its own status", async () => {
  const got = await resolve(doc(includeSection(300, "gone")), sectionedParts());
  assert.deepEqual(statuses(got.embeds), [["published", []]]);
  assert.deepEqual(got.calls, [id(300)]);
  assert.equal(got.embeds[0].target.documentId, id(300));
});

test("a section counts only its own bytes and embeds toward the budgets, at read and at save", async () => {
  const huge = [
    "# Small {#small}",
    "Tiny.",
    diagram(311),
    "# Huge {#huge}",
    "x".repeat(DOCUMENT_BUDGETS_BYTES),
  ].join("\n\n");
  const parts = new Map([
    [310, part(310, { kind: "doc", text: huge })],
    [311, part(311)],
  ]);
  const sectionText = doc(includeSection(310, "small"));
  const fits = await resolve(sectionText, parts);
  assert.deepEqual(statuses(fits.embeds), [["published", ["published"]]]);
  assert.deepEqual(
    budgetDiagnostics({ text: sectionText, embeds: fits.embeds }),
    [],
  );
  const wholeText = doc(include(310));
  const over = await resolve(wholeText, parts);
  assert.deepEqual(statuses(over.embeds), ["over-budget"]);
  assert.deepEqual(
    budgetDiagnostics({ text: wholeText, embeds: over.embeds }).map((d) => [
      d.code,
      d.message,
    ]),
    [["out-of-range", BUDGET_MESSAGES.size]],
  );

  // Embeds: five diagrams outside the section, one inside, with a budget of 4.
  const crowded = [
    ...Array.from({ length: 5 }, (_, i) => diagram(321 + i)),
    "# Picked {#picked}",
    diagram(326),
  ].join("\n\n");
  const crowd = new Map([[320, part(320, { kind: "doc", text: crowded })]]);
  for (let n = 321; n <= 328; n++) crowd.set(n, part(n));
  const budgets = { includeDepth: 3, embeds: 4, resolvedBytes: 2_000_000 };
  const picked = await resolve(
    doc(includeSection(320, "picked"), diagram(327), diagram(328)),
    crowd,
    { budgets },
  );
  assert.deepEqual(statuses(picked.embeds), [
    ["published", ["published"]],
    "published",
    "published",
  ]);
  const everything = await resolve(
    doc(include(320), diagram(327), diagram(328)),
    crowd,
    { budgets },
  );
  assert.deepEqual(statuses(everything.embeds), [
    [
      "published",
      [
        "published",
        "published",
        "published",
        "over-budget",
        "over-budget",
        "over-budget",
      ],
    ],
    "over-budget",
    "over-budget",
  ]);
});

// DG-142: the source budget ---------------------------------------------------

const SOURCE_BYTES = 4_000_000;
const bytesOf = (text) => Buffer.byteLength(text, "utf8");
/**
 * A document of exactly `bytes` UTF-8 bytes: the sections `ids` (each a heading and one short
 * line), then a `rest` section of filler.
 */
function sourceDoc(bytes, ids = ["s"]) {
  const head = [
    ...ids.map((s) => `# Section ${s} {#${s}}\n\nTiny ${s}.\n`),
    "# Rest {#rest}\n\n",
  ].join("\n");
  const fill = bytes - bytesOf(head) - 1;
  assert.ok(fill > 0, "the document is larger than its sections");
  return `${head}${"x".repeat(fill)}\n`;
}
const sourcePart = (n, bytes, ids) =>
  part(n, { kind: "doc", text: sourceDoc(bytes, ids) });

test("section includes of distinct large documents charge each whole text once: past 4,000,000 bytes they are over-budget, at read and at save", async () => {
  const parts = new Map();
  for (let n = 801; n <= 806; n++) parts.set(n, sourcePart(n, 1_500_000));
  const text = doc(
    ...[801, 802, 803, 804, 805, 806].map((n) => includeSection(n, "s")),
  );
  const got = await resolve(text, parts);
  // Each section is a few bytes of resolved Markdown, but finding it parses the whole text.
  assert.deepEqual(statuses(got.embeds), [
    ["published", []],
    ["published", []],
    "over-budget",
    "over-budget",
    "over-budget",
    "over-budget",
  ]);
  assert.deepEqual(
    got.embeds.map((e) => e.target?.documentId ?? null),
    [id(801), id(802), null, null, null, null],
    "an over-budget part carries nothing of the part",
  );
  // Save time: out-of-range once, at the first root directive past the cap.
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  assert.deepEqual(
    budgetDiagnostics({ text, embeds: got.embeds }).map((d) => [
      d.code,
      d.message,
      d.range,
    ]),
    [["out-of-range", BUDGET_MESSAGES.size, parsed.directives[2].headRange]],
  );
  assert.match(BUDGET_MESSAGES.size, /4000000 bytes of included documents/);
});

test("the source budget charges one revision once, however many of its sections are included", async () => {
  const ids = Array.from({ length: 20 }, (_, i) => `s${i}`);
  const one = sourcePart(811, 1_900_000, ids);
  // Exactly the rest of the cap still fits; one byte more does not.
  const rest = SOURCE_BYTES - bytesOf(one.text);
  const parts = new Map([
    [811, one],
    [812, sourcePart(812, rest)],
    [813, sourcePart(813, rest + 1)],
  ]);
  const sections = ids.map((s) => includeSection(811, s));
  const fits = await resolve(doc(...sections, includeSection(812, "s")), parts);
  assert.deepEqual(
    statuses(fits.embeds),
    Array.from({ length: 21 }, () => ["published", []]),
  );
  const over = await resolve(doc(...sections, includeSection(813, "s")), parts);
  assert.deepEqual(statuses(over.embeds), [
    ...Array.from({ length: 20 }, () => ["published", []]),
    "over-budget",
  ]);
  // A whole include of a revision already charged by a section include adds nothing.
  const both = await resolve(
    doc(includeSection(811, "s0"), include(811), includeSection(812, "s")),
    parts,
  );
  assert.deepEqual(
    statuses(both.embeds).map((s) => s[0]),
    ["published", "published", "published"],
  );
});

test("the source budget comes after readability: a restricted large part consumes nothing", async () => {
  const parts = new Map([
    [821, sourcePart(821, 1_500_000)],
    // Readable, but not a document an include may draw: restricted, its text never charged.
    [822, part(822, { kind: "diagram", text: "x".repeat(3_000_000) })],
    [824, sourcePart(824, 1_500_000)],
    [825, sourcePart(825, 900_000)],
  ]);
  const got = await resolve(
    doc(
      includeSection(821, "s"),
      includeSection(822, "s"),
      includeSection(823, "s"),
      includeSection(824, "s"),
      includeSection(825, "s"),
    ),
    parts,
  );
  assert.deepEqual(statuses(got.embeds), [
    ["published", []],
    "restricted",
    "restricted",
    ["published", []],
    ["published", []],
  ]);
});

test("a whole include the byte budget refuses is never parsed and charges no source bytes", async () => {
  const first = sourcePart(831, 1_900_000);
  const rest = SOURCE_BYTES - bytesOf(first.text);
  const parts = new Map([
    [831, first],
    [832, sourcePart(832, 1_900_000)],
    [833, sourcePart(833, rest)],
  ]);
  const got = await resolve(
    doc(include(831), include(832), includeSection(833, "s")),
    parts,
  );
  // 832 is over the resolved-bytes budget; 833 still fits the source cap exactly.
  assert.deepEqual(statuses(got.embeds), [
    ["published", []],
    "over-budget",
    ["published", []],
  ]);
});

test("a section include parsed to find its section stays charged when the byte budget then refuses it", async () => {
  /** A document whose section `big` is most of its `bytes`. */
  const bigSection = (n, bytes) => {
    const text = `# Big {#big}\n\n${"y".repeat(bytes - 20)}\n# Tail {#tail}\n`;
    return part(n, { kind: "doc", text });
  };
  const a = bigSection(841, 1_500_000),
    b = bigSection(842, 1_500_000);
  const rest = SOURCE_BYTES - bytesOf(a.text) - bytesOf(b.text);
  const parts = new Map([
    [841, a],
    [842, b],
    [843, sourcePart(843, rest)],
    [844, sourcePart(844, rest + 1)],
  ]);
  const fits = await resolve(
    doc(
      includeSection(841, "big"),
      includeSection(842, "big"),
      includeSection(843, "s"),
    ),
    parts,
  );
  // 842's section is over the byte budget, but its whole text was parsed: charged.
  assert.deepEqual(statuses(fits.embeds), [
    ["published", []],
    "over-budget",
    ["published", []],
  ]);
  const over = await resolve(
    doc(
      includeSection(841, "big"),
      includeSection(842, "big"),
      includeSection(844, "s"),
    ),
    parts,
  );
  assert.deepEqual(statuses(over.embeds), [
    ["published", []],
    "over-budget",
    "over-budget",
  ]);
});

test("caller budgets without sourceBytes keep the default cap", async () => {
  const parts = new Map();
  for (let n = 851; n <= 853; n++) parts.set(n, sourcePart(n, 1_500_000));
  const got = await resolve(
    doc(
      includeSection(851, "s"),
      includeSection(852, "s"),
      includeSection(853, "s"),
    ),
    parts,
    {
      budgets: {
        includeDepth: 3,
        embeds: 60,
        resolvedBytes: 2_000_000,
        sourceBytes: undefined,
      },
    },
  );
  assert.deepEqual(statuses(got.embeds), [
    ["published", []],
    ["published", []],
    "over-budget",
  ]);
});

// DG-146: includes of a research bundle part ----------------------------------

const includePart = (n, path) => `::include{ref=ws/${id(n)} part=${path}}`;
/** A bundle: the topic, `notes/a`, `notes/a/b` (front matter holding a ``` line) and `outputs/x`. */
const BUNDLE = [
  "---",
  "kind: research",
  "title: Bundle",
  "---",
  "# Topic {#topic}",
  "",
  diagram(901),
  "",
  '::part{path="notes/a"}',
  "---",
  "title: A",
  "---",
  "# A {#a}",
  "",
  diagram(902),
  "",
  include(903),
  "",
  '::part{path="notes/a/b"}',
  "---",
  "title: B",
  "```",
  "---",
  "## B {#b}",
  "",
  diagram(904),
  "",
  '::part{path="outputs/x"}',
  "---",
  "title: X",
  "---",
  "# X {#x}",
  "",
  diagram(905),
  "",
].join("\n");
const SMALL_DOC = doc("Small.");
const bundleParts = () =>
  new Map([
    [900, part(900, { kind: "doc", text: BUNDLE })],
    [901, part(901)],
    [902, part(902)],
    [903, part(903, { kind: "doc", text: SMALL_DOC })],
    [904, part(904)],
    [905, part(905)],
    [906, part(906, { kind: "doc", text: SMALL_DOC })],
  ]);
const bundleParse = parseDocumentBody(BUNDLE, documentBodyStart(BUNDLE));
/** The directive index of `n`'s reference in the whole bundle text. */
const bundleIndex = (n) =>
  bundleParse.directives.findIndex((d) => d.attributes.ref === `ws/${id(n)}`);
/** The body of the bundle part `path`: after its marker and front matter, to its end. */
const bundleBody = (path) => {
  const found = bundleParse.parts.find((p) => p.path === path);
  return BUNDLE.slice(found.bodyStart, found.end);
};
const budgetsOf = (resolvedBytes, sourceBytes = 4_000_000) => ({
  includeDepth: 3,
  embeds: 60,
  resolvedBytes,
  sourceBytes,
});

test("DG-146: a part include walks and counts only that part's directives and bytes", async () => {
  const text = doc(includePart(900, "notes/a"));
  const got = await resolve(text, bundleParts());
  assert.deepEqual(statuses(got.embeds), [
    ["published", ["published", ["published", []]]],
  ]);
  // Nested embeds keep their directive index into the whole bundle text.
  assert.deepEqual(
    got.embeds[0].embeds.map((e) => [e.directive, e.reference]),
    [
      [bundleIndex(902), `ws/${id(902)}`],
      [bundleIndex(903), `ws/${id(903)}`],
    ],
  );
  // The embeds of the topic and of the other parts are neither listed nor read.
  for (const n of [901, 904, 905]) assert.ok(!got.calls.includes(id(n)), n);
  // Exactly the root, the part's body and the nested document: one byte less is over budget.
  const exact =
    bytesOf(text) + bytesOf(bundleBody("notes/a")) + bytesOf(SMALL_DOC);
  const fits = await resolve(text, bundleParts(), {
    budgets: budgetsOf(exact),
  });
  assert.deepEqual(statuses(fits.embeds), [
    ["published", ["published", ["published", []]]],
  ]);
  const over = await resolve(text, bundleParts(), {
    budgets: budgetsOf(exact - 1),
  });
  assert.deepEqual(statuses(over.embeds), [
    ["published", ["published", "over-budget"]],
  ]);
});

test("DG-146: a nested part path walks only its own part", async () => {
  const got = await resolve(doc(includePart(900, "notes/a/b")), bundleParts());
  assert.deepEqual(statuses(got.embeds), [["published", ["published"]]]);
  assert.deepEqual(
    got.embeds[0].embeds.map((e) => e.directive),
    [bundleIndex(904)],
  );
  // The parent part's embeds are not this part's.
  assert.ok(!got.calls.includes(id(902)) && !got.calls.includes(id(903)));
});

test("DG-146: a missing part walks nothing and counts no bytes, but its text was parsed and is charged", async () => {
  for (const path of ["notes/gone", "documentation"]) {
    const text = doc(includePart(900, path));
    // The root's own bytes are all a missing part may take.
    const got = await resolve(text, bundleParts(), {
      budgets: budgetsOf(bytesOf(text)),
    });
    assert.deepEqual(statuses(got.embeds), [["published", []]], path);
    assert.deepEqual(got.calls, [id(900)], path);
    assert.equal(got.embeds[0].target.documentId, id(900));
  }
  // A document that is not a bundle has no part either.
  const plain = await resolve(doc(includePart(906, "notes/a")), bundleParts());
  assert.deepEqual(statuses(plain.embeds), [["published", []]]);
  // Charged: the bundle's whole text plus the next document's is one byte past the source cap.
  const sourceBytes = bytesOf(BUNDLE) + bytesOf(SMALL_DOC) - 1;
  const charged = await resolve(
    doc(includePart(900, "notes/gone"), include(906)),
    bundleParts(),
    { budgets: budgetsOf(2_000_000, sourceBytes) },
  );
  assert.deepEqual(statuses(charged.embeds), [
    ["published", []],
    "over-budget",
  ]);
});

test("DG-146: a part over the byte budget is over-budget, at read and at save", async () => {
  const big = [
    "---",
    "kind: research",
    "---",
    "# Topic",
    "",
    '::part{path="notes/small"}',
    "---",
    "title: Small",
    "---",
    "Tiny.",
    diagram(911),
    "",
    '::part{path="notes/big"}',
    "---",
    "title: Big",
    "---",
    "x".repeat(DOCUMENT_BUDGETS_BYTES),
    "",
  ].join("\n");
  const parts = new Map([
    [910, part(910, { kind: "doc", text: big })],
    [911, part(911)],
  ]);
  const small = await resolve(doc(includePart(910, "notes/small")), parts);
  assert.deepEqual(statuses(small.embeds), [["published", ["published"]]]);
  const text = doc(includePart(910, "notes/big"));
  const over = await resolve(text, parts);
  assert.deepEqual(statuses(over.embeds), ["over-budget"]);
  assert.deepEqual(
    budgetDiagnostics({ text, embeds: over.embeds }).map((d) => d.code),
    ["out-of-range"],
  );
});

test("DG-146: a whole include of a bundle walks the whole text and counts its topic and part bodies, never markers or part front matter", async () => {
  const text = doc(include(900));
  const got = await resolve(text, bundleParts());
  assert.deepEqual(statuses(got.embeds), [
    [
      "published",
      ["published", "published", ["published", []], "published", "published"],
    ],
  ]);
  const frontMatter = BUNDLE.slice(0, documentBodyStart(BUNDLE));
  const topic = BUNDLE.slice(frontMatter.length, bundleParse.parts[0].start);
  const shown =
    bytesOf(frontMatter) +
    bytesOf(topic) +
    ["notes/a", "notes/a/b", "outputs/x"]
      .map((path) => bytesOf(bundleBody(path)))
      .reduce((a, b) => a + b, 0);
  assert.ok(
    shown < bytesOf(BUNDLE),
    "markers and part front matter are not counted",
  );
  const exact = bytesOf(text) + shown + bytesOf(SMALL_DOC);
  const fits = await resolve(text, bundleParts(), {
    budgets: budgetsOf(exact),
  });
  assert.equal(fits.embeds[0].status, "published");
  assert.equal(fits.embeds[0].embeds.at(-1).status, "published");
  const over = await resolve(text, bundleParts(), {
    budgets: budgetsOf(exact - 1),
  });
  assert.equal(over.embeds[0].embeds[2].status, "over-budget");
});

test("DG-146: a section include inside a part ends at the part's end", async () => {
  // `# A` would run on over `## B` in the next part; the part's end bounds it.
  const got = await resolve(doc(includeSection(900, "a")), bundleParts());
  assert.deepEqual(statuses(got.embeds), [
    ["published", ["published", ["published", []]]],
  ]);
  assert.ok(!got.calls.includes(id(904)));
});

test("DG-146: a restricted bundle returns only its status and consumes no budget", async () => {
  const parts = bundleParts();
  parts.delete(900);
  const sourceBytes = bytesOf(SMALL_DOC);
  const got = await resolve(
    doc(includePart(900, "notes/a"), include(900), include(906)),
    parts,
    { budgets: budgetsOf(2_000_000, sourceBytes) },
  );
  assert.deepEqual(statuses(got.embeds), [
    "restricted",
    "restricted",
    ["published", []],
  ]);
  for (const entry of got.embeds.slice(0, 2))
    assert.deepEqual(Object.keys(entry).sort(), [
      "directive",
      "name",
      "reference",
      "status",
    ]);
});

test("DG-146: the resolver and the expansion agree on a whole bundle at the byte limit, joins included", async () => {
  const root = `${include(907)}\n`;
  const limit = 2_000_000;
  // The front matter (23), the topic "T\n\n" (3) + part body N + 1 + the join (2) + the
  // root: exactly the limit.
  const n = limit - bytesOf(root) - 6 - 23;
  const bundle = (count) =>
    `---\nkind: research\n---\nT\n\n::part{path="notes/a"}\n---\nt: a\n---\n${"x".repeat(count)}\n`;
  const expand = (text, embeds) =>
    expandIncludes({ text: root, embeds, readPart: () => text });
  const published = {
    directive: 0,
    name: "include",
    reference: `ws/${id(907)}`,
    status: "published",
    target: part(907).target,
    embeds: [],
  };
  // At the limit both show the bundle.
  const fits = await resolve(
    root,
    new Map([[907, part(907, { kind: "doc", text: bundle(n) })]]),
  );
  assert.deepEqual(statuses(fits.embeds), [["published", []]]);
  const shown = await expand(bundle(n), fits.embeds);
  assert.deepEqual(shown.placeholders, []);
  // The title heading (DG-185, counted by neither side), the topic, the join and the part
  // body, the marker and front matter left out.
  assert.ok(
    shown.markdown.startsWith(`# Part 907\n\nT\n\n\n\n${"x".repeat(100)}`),
  );
  // One byte more: both say over budget, the expansion by its own count too.
  const over = await resolve(
    root,
    new Map([[907, part(907, { kind: "doc", text: bundle(n + 1) })]]),
  );
  assert.deepEqual(statuses(over.embeds), ["over-budget"]);
  // The expansion shows no front matter (the resolver counts a whole include's
  // front matter, DG-142), so by its own count it goes over 23 bytes later.
  const counted = await expand(bundle(n + 1 + 23), [
    { ...published, target: { ...published.target, kind: "doc" } },
  ]);
  assert.deepEqual(
    counted.placeholders.map((p) => p.status),
    ["over-budget"],
  );
});

test("DG-146: a whole bundle never walks or charges a part left out of its reading order", async () => {
  const text = [
    "---",
    "kind: research",
    "---",
    "# Topic",
    "",
    '::part{path="notes/a"}',
    "---",
    "title: A",
    "---",
    diagram(902),
    "",
    '::part{path="notes/a"}',
    "---",
    "title: Again",
    "---",
    include(903),
    "",
    "::part",
    "---",
    "title: None",
    "---",
    diagram(904),
    "",
  ].join("\n");
  const parts = () =>
    new Map([
      [908, part(908, { kind: "doc", text })],
      [902, part(902)],
      [903, part(903, { kind: "doc", text: doc("Small.") })],
      [904, part(904)],
    ]);
  const root = doc(include(908));
  const got = await resolve(root, parts());
  assert.deepEqual(statuses(got.embeds), [["published", ["published"]]]);
  assert.equal(got.embeds[0].embeds[0].reference, `ws/${id(902)}`);
  // The repeated path's include and the null path's diagram are never read.
  for (const n of [903, 904]) assert.ok(!got.calls.includes(id(n)), n);
  // Exactly the root, the front matter, the topic, the first notes/a body and one join.
  const exact =
    bytesOf(root) +
    bytesOf("---\nkind: research\n---\n# Topic\n\n") +
    bytesOf(`${diagram(902)}\n\n`) +
    2;
  const fits = await resolve(root, parts(), { budgets: budgetsOf(exact) });
  assert.deepEqual(statuses(fits.embeds), [["published", ["published"]]]);
  const over = await resolve(root, parts(), { budgets: budgetsOf(exact - 1) });
  assert.deepEqual(statuses(over.embeds), ["over-budget"]);
});

// DG-258 (RS-22 contract §10): ::include{ref=<product> part=documentation} is
// the product's documentation document, read through the product's own pin
// of it and included whole; the entry names the product in `via`.
const docsOf = (n) => `::include{ref=ws/${id(n)} part="documentation"}`;
const productText = (documentation) =>
  [
    "name: Data Gateway",
    "slug: data-gateway",
    ...(documentation
      ? ["defaults:", `  documentation: ws/${documentation}`]
      : []),
    "",
  ].join("\n");
function productPart(n, documentation, pins = []) {
  return {
    ...part(n, { kind: "product", text: productText(documentation), pins }),
    follows: false,
  };
}

test("DG-258: a product documentation include is its documentation document, whole, through the product's pin, with via", async () => {
  const pin = direct(1302);
  // A whole include: part="documentation" names the product's slot, never a part of the document.
  const bundle = doc(diagram(1303), diagram(1304));
  const parts = new Map([
    [id(1301), productPart(1301, id(1302), [pin])],
    [id(1302), part(1302, { kind: "doc", text: bundle })],
    [id(1303), part(1303)],
    [id(1304), part(1304)],
  ]);
  const seen = [];
  const { embeds } = await resolveEmbeds({
    text: doc(docsOf(1301)),
    pins: [],
    path: [ROOT],
    lookup: async ({ documentId, pin }) => {
      seen.push([documentId, pin?.reference ?? null]);
      return parts.get(documentId) ?? null;
    },
  });
  assert.deepEqual(seen, [
    [id(1301), null],
    [id(1302), `ws/${id(1302)}`],
    [id(1303), null],
    [id(1304), null],
  ]);
  assert.deepEqual(statuses(embeds), [
    ["published", ["published", "published"]],
  ]);
  assert.equal(embeds[0].name, "include");
  assert.equal(embeds[0].reference, `ws/${id(1301)}`);
  assert.deepEqual(embeds[0].target, parts.get(id(1302)).target);
  assert.deepEqual(embeds[0].via, { documentId: id(1301), kind: "product" });
  // A plain document include carries no via.
  const plain = await resolve(
    doc(include(1302)),
    new Map([[1302, part(1302, { kind: "doc", text: doc("Plain.") })]]),
  );
  assert.equal(Object.hasOwn(plain.embeds[0], "via"), false);
});

test("DG-258: a product without readable documentation is restricted, exactly as any restricted part", async () => {
  const restricted = {
    directive: 0,
    name: "include",
    reference: `ws/${id(1311)}`,
    status: "restricted",
  };
  const cases = [
    // No documentation slot.
    new Map([[1311, productPart(1311, null)]]),
    // Documentation the reader cannot read.
    new Map([[1311, productPart(1311, id(1312))]]),
    // Documentation that is no document.
    new Map([
      [1311, productPart(1311, id(1312))],
      [1312, part(1312)],
    ]),
  ];
  for (const parts of cases) {
    const got = await resolve(doc(docsOf(1311)), parts);
    assert.deepEqual(got.embeds, [restricted]);
  }
});

test("DG-258: documentation already on the path is a cycle, and the product itself is on the documentation's path", async () => {
  // The root is the product's documentation.
  let got = await resolve(
    doc(docsOf(1321)),
    new Map([[1321, productPart(1321, ROOT)]]),
  );
  assert.deepEqual(statuses(got.embeds), ["cycle"]);
  assert.deepEqual(got.calls, [id(1321)], "the documentation is never read");
  // The documentation includes the product's documentation again.
  got = await resolve(
    doc(docsOf(1322)),
    new Map([
      [1322, productPart(1322, id(1323))],
      [1323, part(1323, { kind: "doc", text: doc(docsOf(1322)) })],
    ]),
  );
  assert.deepEqual(statuses(got.embeds), [["published", ["cycle"]]]);
  assert.deepEqual(got.calls, [id(1322), id(1323)]);
});

test("story roots resolve only inline body parts with exact authorized identities", async () => {
  const revision = id(2),
    publication = id(3),
    targetRevision = id(7);
  const text = `---
title: Story
story:
  scenes:
    - id: sc-only-envelope
      type: diagram
      ref: ws/${id(99)}
---

--- {#s-inline}
# Inline
::story{#e-til ref=ws/${id(5)} step=all mode=stepping lens=visual caption="A caption"}
::diagram{#e-paths ref=ws/${id(6)} lens=visual mode=figure}
::notes
::diagram{ref=ws/${id(88)}}
::
\`\`\`
::diagram{ref=ws/${id(89)}}
\`\`\`
`;
  const root = { id: ROOT, kind: "story" };
  const pinned = direct(5, 7);
  const facts = {
    documents: { [ROOT]: root },
    revisions: {
      [revision]: {
        id: revision,
        documentId: ROOT,
        yaml: text,
        dependencies: [pinned],
      },
    },
    publications: {
      [publication]: {
        id: publication,
        documentId: ROOT,
        revisionDocumentId: ROOT,
        revisionId: revision,
      },
    },
  };
  const target = {
    id: id(5),
    kind: "diagram",
    title: "Allowed",
    headRevisionId: targetRevision,
    publicationId: null,
    deletedAt: null,
  };
  const targetReads = [];
  const authorized = [];
  const resolution = createDocumentResolution({
    context: {
      store: {
        read: (fn) =>
          fn({
            documents: {
              get: async (documentId) => {
                targetReads.push(documentId);
                return documentId === target.id ? target : null;
              },
            },
          }),
      },
      authenticate: async () => ({ now: new Date(0) }),
      load: async () => facts,
      decide: (_facts, _actor, _now, action) => authorized.push(action),
    },
    sources: {
      selected: async (_tx, _actor, _state, selected) => ({
        d: target,
        r: {
          id: selected.revisionId,
          documentId: target.id,
          yaml: "diagram: '1'",
          dependencies: [],
          assets: [],
        },
        p: null,
        f: {},
      }),
    },
  });
  const args = { actor: {}, documentId: ROOT, revisionId: revision };
  const live = await resolution.revisionReferences({ ...args, view: "live" });
  assert.deepEqual(
    live.embeds.map((e) => [e.name, e.status]),
    [
      ["story", "draft"],
      ["diagram", "restricted"],
    ],
  );
  assert.equal(live.embeds[0].target.revisionId, targetRevision);
  assert.deepEqual(Object.keys(live.embeds[1]).sort(), [
    "directive",
    "name",
    "reference",
    "status",
  ]);
  assert.ok(
    !targetReads.includes(id(99)),
    "envelope is not resolved by body route",
  );
  const saved = await resolution.revisionReferences({
    ...args,
    view: "pinned",
  });
  assert.equal(saved.embeds[0].target.revisionId, targetRevision);
  const approved = await resolution.publicationReferences({
    actor: {},
    publicationId: publication,
    view: "approved",
  });
  assert.deepEqual(
    approved.embeds.map((e) => e.status),
    ["restricted", "restricted"],
    "a publication cannot turn a draft pin into authority",
  );
  assert.ok(authorized.includes("history.read"));
  assert.ok(authorized.includes("publication.read"));
  // DG-575: the render grant's read is the same live answer, each embed with its slide, under
  // the same authorization; a publication admits no draft.
  authorized.length = 0;
  assert.deepEqual(
    await resolution.slideReferences(args),
    live.embeds.map((embed) => ({ slide: "s-inline", embed })),
  );
  assert.ok(authorized.includes("history.read"));
  // It answers no stale pins, so it does not ask whether the person may save the story.
  assert.equal(authorized.includes("document.write"), false);
  authorized.length = 0;
  const published = await resolution.slideReferences({
    actor: {},
    publicationId: publication,
  });
  assert.deepEqual(
    published.map(({ slide, embed }) => [slide, embed.status]),
    [
      ["s-inline", "restricted"],
      ["s-inline", "restricted"],
    ],
  );
  assert.ok(authorized.includes("publication.read"));
  // A Markdown document has references but no slides.
  root.kind = "doc";
  await assert.rejects(
    resolution.slideReferences({ actor: {}, publicationId: publication }),
    (e) => e.code === "not-found",
  );
  root.kind = "diagram";
  for (const read of [
    resolution.revisionReferences,
    resolution.slideReferences,
  ])
    await assert.rejects(read(args), (e) => e.code === "not-found");
});

// DG-165: diagram view blocks ------------------------------------------------

const blockId = (n) => id(900 + n);
const blockView = (block, n) => ({
  blockId: blockId(block),
  blockRevisionId: id(950 + block),
  documentId: id(n),
});
const blockLine = (n) => `::block{ref="blk/${blockId(n)}"}`;
const withViews = async (text, parts, blockViews, pins = []) => {
  const { lookup, calls } = lookupOf(
    new Map([...parts].map(([n, p]) => [id(n), p])),
  );
  const seen = [];
  const result = await resolveEmbeds({
    text,
    pins,
    path: [ROOT],
    lookup: async (args) => {
      seen.push(args);
      return lookup(args);
    },
    blockViews,
  });
  return { ...result, calls, seen };
};

test("DG-165: a pinned diagram view block gets the embed a ::diagram of its target gets, at its own directive and the root's pin", async () => {
  const pins = [pub(2)];
  const text = doc(diagram(3), blockLine(1), blockLine(1));
  const result = await withViews(
    text,
    new Map([
      [2, part(2)],
      [3, part(3)],
    ]),
    [blockView(1, 2)],
    pins,
  );
  assert.deepEqual(result.seen.at(-1).pin, pins[0]);
  assert.deepEqual(result.embeds, [
    {
      directive: 0,
      name: "diagram",
      reference: `ws/${id(3)}`,
      status: "published",
      target: part(3).target,
    },
    {
      directive: 1,
      name: "diagram",
      reference: `ws/${id(2)}`,
      status: "published",
      target: part(2).target,
    },
    {
      directive: 2,
      name: "diagram",
      reference: `ws/${id(2)}`,
      status: "published",
      target: part(2).target,
    },
  ]);
  // One lookup per distinct target (the memo of the real resolver aside).
  assert.deepEqual(result.calls, [id(3), id(2)]);
});

test("DG-165: an unreadable or wrong-kind block target is restricted, with no target", async () => {
  const text = doc(blockLine(1), blockLine(2));
  const result = await withViews(
    text,
    new Map([[3, part(3, { kind: "doc" })]]),
    [blockView(1, 2), blockView(2, 3)],
  );
  assert.deepEqual(result.embeds, [
    {
      directive: 0,
      name: "diagram",
      reference: `ws/${id(2)}`,
      status: "restricted",
    },
    {
      directive: 1,
      name: "diagram",
      reference: `ws/${id(3)}`,
      status: "restricted",
    },
  ]);
});

test("DG-165: without blockViews a ::block gets nothing; a block of another kind or unused gets nothing; a changed target counts", async () => {
  const text = doc(blockLine(1));
  const plain = await resolve(text, new Map([[2, part(2)]]));
  assert.deepEqual(plain.embeds, []);
  // A view of a block the text does not use is not listed.
  const unused = await withViews(text, new Map([[2, part(2)]]), [
    blockView(2, 2),
  ]);
  assert.deepEqual(unused.embeds, []);
  const changed = part(2);
  changed.target = { ...changed.target, changedSinceApproval: true };
  const result = await withViews(text, new Map([[2, changed]]), [
    blockView(1, 2),
  ]);
  assert.equal(result.changedSinceApproval, 1);
  assert.equal(result.embeds[0].status, "published");
});
