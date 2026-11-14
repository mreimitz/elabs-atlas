/**
 * DG-141 step 10: the export source of a research bundle
 * (src/managed/document-export/bundle-export.ts). A bundle three levels deep
 * with siblings out of text order, an implicit folder node, a part with a
 * null path and a repeated path: the parts in reading order under their
 * titles at their levels, no marker or part front matter, the document's
 * front matter kept, and the resolver's references renumbered so that DG-144's
 * real `planFlatten` and the document page's embed model pair every directive
 * with its own embed. Then the customer filter (`exportPlan`, `exportFlatten`)
 * over the new text, a part left open at the end of the text, an escaped
 * title, the refusal when a pairing cannot be kept, and the texts returned as
 * they are.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { planFlatten } from "../../server/managed/document-flatten.mjs";
import {
  EMBED_DIRECTIVES,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { bundlePartsInReadingOrder } from "../../server/managed/research-bundle.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { exportSource, BundleExportError } = await load(
  "src/managed/document-export/bundle-export.ts",
);
const { exportPlan } = await load(
  "src/managed/document-export/customer-plan.ts",
);
const { exportFlatten } = await load(
  "src/managed/document-export/customer-flatten.ts",
);
const { documentEmbeds } = await load("src/managed/document-embeds.ts");

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TOPIC = ID(10);
const REPORT = ID(11);
const MARKET = ID(12);
const EU = ID(13);
const DE = ID(14);
const X = ID(15);
const NULLED = ID(16);
const REPEATED = ID(17);
const SECRET = ID(18);
const MARKED = ID(19);
const BUNDLE_ID = ID(2);

/** Every internal sentence and figure carries this word; a customer export holds it nowhere. */
const SENTINEL = "ZEBRA";
const INTERNAL_TITLES = { [SECRET]: true, [MARKED]: true };
/** Parts the resolver flags as changed since approval. */
const CHANGED = new Set([EU, NULLED, REPEATED, SECRET]);

const targetOf = (documentId) => ({
  documentId,
  kind: "diagram",
  title: INTERNAL_TITLES[documentId]
    ? `${SENTINEL} secret figure`
    : `Figure ${documentId.slice(-2)}`,
  revisionId: ID(1000 + Number(documentId.slice(-3))),
  publicationId: null,
  ...(CHANGED.has(documentId) ? { changedSinceApproval: true } : {}),
});

/** The resolver's table for `text`: one published entry per ws/ embed, by directive index. */
function tableFor(text) {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const embeds = [];
  let changed = 0;
  parsed.directives.forEach((d, directive) => {
    if (!EMBED_DIRECTIVES.includes(d.name)) return;
    const reference = d.attributes.ref;
    if (typeof reference !== "string" || !reference.startsWith("ws/")) return;
    const target = targetOf(reference.slice(3));
    if (target.changedSinceApproval) changed += 1;
    embeds.push({
      directive,
      name: d.name,
      reference,
      status: "published",
      target,
    });
  });
  return {
    view: "live",
    documentId: BUNDLE_ID,
    revisionId: ID(1002),
    publicationId: null,
    changedSinceApproval: changed,
    embeds,
  };
}

/** A part's diagram source as the person reads it. */
const diagramOf = (documentId) => `diagram: "1"
title: ${INTERNAL_TITLES[documentId] ? `${SENTINEL} secret figure` : `Figure ${documentId.slice(-2)}`}
kind: architecture
nodes:
  - { id: web, title: Web shop, type: service }
  - { id: db, title: Orders database, type: database }
flows:
  - { from: web, to: db, label: writes orders }
`;

const fig = (id, attributes = "") => `::diagram{ref="ws/${id}"${attributes}}\n`;
const part = (path, front, body) =>
  `::part{path="${path}"}\n---\n${front}---\n${body}`;
const parse = (text) => parseDocumentBody(text, documentBodyStart(text));
const sourceOf = (text) => ({ text, references: tableFor(text) });
const planOf = (source) =>
  planFlatten(source.text, source.references, {
    readPart: async () => undefined,
    documentId: BUNDLE_ID,
  });

const FRONT = `---
kind: research
type: Research Topic
title: Payments study
customer: Acme
author: Ada Lovelace
version: "1.2"
date: 2026-10-01
---
`;

// Text order: report, de (three levels under notes/market), x (under the implicit
// sources/web), eu, a null path, market, a repeat of eu.
const BUNDLE =
  FRONT +
  `# Topic {#topic}\n\nTopic intro.\n\n${fig(TOPIC)}\n` +
  part(
    "outputs/report",
    "type: Research Output\ntitle: Final report\n",
    `# Summary\n\nReport text.\n\n${fig(REPORT)}\n`,
  ) +
  part(
    "notes/market/eu/de",
    "title: Germany\n",
    `## Deep\n\nDE text.\n\n${fig(DE)}\n`,
  ) +
  part(
    "sources/web/x",
    "type: Source Reference\n",
    `Source text.\n\n${fig(X)}\n`,
  ) +
  part(
    "notes/market/eu",
    "title: EU market\n",
    `# EU {#eu}\n\nEU text.\n\n${fig(EU)}\n`,
  ) +
  part("drafts/x", "title: Null part\n", `NULLPART text.\n\n${fig(NULLED)}\n`) +
  part("notes/market", "title: Market\n", `Market text.\n\n${fig(MARKET)}\n`) +
  part(
    "notes/market/eu",
    "title: EU again\n",
    `REPEATPART text.\n\n${fig(REPEATED)}\n`,
  );

// Reading order: topic, report, market, eu, de, x. Titles: 1 + ancestors with a part of their
// own; a part's own `#` lands one level under its title.
const EXPECTED = `${FRONT}# Topic {#topic}

Topic intro.

${fig(TOPIC)}
# Final report

## Summary

Report text.

${fig(REPORT)}
# Market

Market text.

${fig(MARKET)}
## EU market

### EU {#eu}

EU text.

${fig(EU)}
### Germany

##### Deep

DE text.

${fig(DE)}
# x

Source text.

${fig(X)}`;

test("a bundle three levels deep: parts in reading order, each under its title at its level", () => {
  // The fixture's own reading order, as DG-146 defines it.
  assert.deepEqual(
    bundlePartsInReadingOrder(BUNDLE).map((p) => p.path),
    [
      null,
      "outputs/report",
      "notes/market",
      "notes/market/eu",
      "notes/market/eu/de",
      "sources/web/x",
    ],
  );
  const { text } = exportSource(sourceOf(BUNDLE));
  assert.equal(text, EXPECTED);
  // The titles, as the page's parser reads them: plain headings at their levels.
  const titles = parse(text).headings.map((h) => [h.level, h.text, h.id]);
  assert.deepEqual(titles, [
    [1, "Topic", "topic"],
    [1, "Final report", null],
    [2, "Summary", null],
    [1, "Market", null],
    [2, "EU market", null],
    [3, "EU", "eu"],
    [3, "Germany", null],
    [5, "Deep", null],
    [1, "x", null],
  ]);
});

test("the document's front matter is kept; no part marker or part front matter is written", () => {
  const { text } = exportSource(sourceOf(BUNDLE));
  assert.ok(text.startsWith(FRONT));
  assert.equal(documentBodyStart(text), FRONT.length);
  assert.doesNotMatch(text, /::part/);
  for (const line of [
    "type: Research Output",
    "type: Source Reference",
    "title: Final report",
    "title: Germany",
    "title: EU market",
    "title: Market",
  ])
    assert.ok(!text.includes(line), line);
  // The only fence lines are the document's own front matter.
  assert.equal(text.split("\n").filter((line) => line === "---").length, 2);
  assert.equal(parse(text).parts.length, 0);
});

test("a part with a null path and a repeated path are left out, with their embeds", () => {
  const source = sourceOf(BUNDLE);
  const { text, references } = exportSource(source);
  for (const gone of [
    "NULLPART",
    "REPEATPART",
    "Null part",
    "EU again",
    NULLED,
    REPEATED,
  ])
    assert.ok(!text.includes(gone), gone);
  const refs = references.embeds.map((e) => e.reference);
  assert.ok(!refs.includes(`ws/${NULLED}`) && !refs.includes(`ws/${REPEATED}`));
  // The two left-out parts were flagged as changed; only the kept one still counts.
  assert.equal(source.references.changedSinceApproval, 3);
  assert.equal(references.changedSinceApproval, 1);
});

test("the references follow their directives: one embed per part, each with its own target", async () => {
  const source = sourceOf(BUNDLE);
  const out = exportSource(source);
  assert.notEqual(out.references, source.references);
  assert.deepEqual(
    out.references.embeds.map((e) => [e.directive, e.reference]),
    [TOPIC, REPORT, MARKET, EU, DE, X].map((id, i) => [i, `ws/${id}`]),
  );
  // Exactly what the resolver answers for the new text itself.
  assert.deepEqual(out.references, tableFor(out.text));
  // The original was not changed.
  assert.deepEqual(source.references, tableFor(BUNDLE));

  // DG-144's plan: every slot holds the target its own directive names.
  const plan = await planOf(out);
  assert.equal(plan.slots.length, 6);
  for (const slot of plan.slots) {
    assert.equal(slot.state, "part", JSON.stringify(slot));
    assert.equal(`ws/${slot.target.documentId}`, slot.directive.attributes.ref);
  }
  // The document page's embed model (the print view's renderer): the same pairing.
  const refAt = new Map(
    parse(out.text).directives.map((d) => [d.range[0], d.attributes.ref]),
  );
  const entries = documentEmbeds(out.text, out.references);
  assert.equal(entries.length, 6);
  for (const entry of entries) {
    assert.equal(entry.state, "published");
    assert.equal(
      entry.target.title,
      `Figure ${refAt.get(entry.offset).slice(-2)}`,
    );
  }
});

test("a customer export of the new text still removes the internal marks inside a part", async () => {
  // The part holding internal text comes first in the text and moves down in reading order.
  const text =
    FRONT +
    "# Topic\n\nPublic topic.\n\n" +
    part(
      "notes/a/b",
      "title: Details\n",
      `Public details.\n\n:::internal\n${SENTINEL} internal paragraph.\n\n${fig(SECRET)}:::\n\n` +
        `After the block.\n\n${fig(MARKED, " internal=true")}\n${fig(MARKET)}\n`,
    ) +
    part("outputs/r", "title: Report\n", `Report text.\n\n${fig(REPORT)}\n`) +
    part("notes/a", "title: Notes\n", "Notes text.\n");
  const out = exportSource(sourceOf(text));
  assert.ok(out.text.includes(SENTINEL));
  assert.ok(out.text.indexOf("# Notes") < out.text.indexOf("## Details"));
  assert.ok(out.text.indexOf("## Details") < out.text.indexOf("# Report"));

  const plan = await planOf(out);
  const customer = exportPlan(plan, "customer");
  assert.ok(!customer.text.includes(SENTINEL));
  assert.deepEqual(
    customer.slots.map((s) => s.target.documentId),
    [MARKET, REPORT],
  );
  for (const kept of [
    "Public details.",
    "After the block.",
    "Notes text.",
    "Report text.",
    "## Details",
  ])
    assert.ok(customer.text.includes(kept), kept);

  const read = async (target) => diagramOf(target.documentId);
  const shown = await exportFlatten({ plan, audience: "customer", read });
  assert.ok(!shown.markdown.includes(SENTINEL));
  assert.match(shown.markdown, /Figure 12/);
  // An internal export keeps them all: the filter is what removed them.
  const internal = await exportFlatten({ plan, audience: "internal", read });
  assert.ok(internal.markdown.includes(`${SENTINEL} internal paragraph.`));
  assert.ok(internal.markdown.includes(`${SENTINEL} secret figure`));
});

test("a part left open at the end of the text is closed where it ends, not after later parts", async () => {
  const text =
    FRONT +
    part("notes/a", "title: A\n", "A text.\n") +
    part("outputs/r", "title: Report\n", `Report text.\n\n${fig(REPORT)}\n`) +
    part(
      "notes/a/b",
      "title: B\n",
      `B text.\n\n:::internal\n${SENTINEL} open block.\n`,
    );
  const out = exportSource(sourceOf(text));
  assert.match(
    out.text,
    new RegExp(
      `:::internal\\n${SENTINEL} open block\\.\\n\\n:::\\n\\n# Report\\n`,
    ),
  );
  const customer = exportPlan(await planOf(out), "customer");
  assert.ok(!customer.text.includes(SENTINEL));
  assert.ok(customer.text.includes("Report text."));
  assert.equal(customer.slots[0].target.documentId, REPORT);
});

test("a title is written as one line of plain heading text", () => {
  const text =
    FRONT +
    part(
      "notes/a",
      'title: "Pricing: C# *core* [v2] & <b>more</b> {#fake} #"\n',
      "Body.\n",
    );
  const out = exportSource(sourceOf(text)).text;
  assert.ok(
    out.includes(
      "\n# Pricing: C\\# \\*core\\* \\[v2\\] & \\<b>more\\</b> \\{\\#fake\\} \\#\n",
    ),
    out,
  );
  const [heading] = parse(out).headings;
  assert.equal(heading.level, 1);
  assert.equal(heading.id, null);
  assert.equal(heading.idRange, undefined);
});

test("a bundle whose directives cannot all be kept in place refuses the export", () => {
  // Past the parser's 2000 directives a part's figure is not recorded in the
  // bundle, but would be once the markers are gone: no pairing can be exact.
  const text =
    FRONT +
    "::note\n".repeat(1995) +
    "\n" +
    part("notes/a", "title: A\n", fig(REPORT)) +
    part("notes/b", "title: B\n", fig(MARKET)) +
    part("notes/c", "title: C\n", fig(EU));
  const parsed = parse(text);
  assert.equal(parsed.directives.length, 2000);
  assert.deepEqual(
    parsed.parts.map((p) => p.path),
    ["notes/a", "notes/b", "notes/c"],
  );
  assert.throws(
    () => exportSource(sourceOf(text)),
    (error) => error instanceof BundleExportError && error.code === "not-kept",
  );
});

test("a text that is not a research bundle is returned as it is", () => {
  const plain = sourceOf(
    `---\ntitle: Plain\n---\n# Plain\n\n${part("notes/a", "title: A\n", fig(REPORT))}`,
  );
  assert.equal(exportSource(plain), plain);
  const noParts = sourceOf(`${FRONT}# Topic\n\n${fig(TOPIC)}`);
  assert.equal(exportSource(noParts), noParts);
  const nothing = { text: "", references: null };
  assert.equal(exportSource(nothing), nothing);
  // A bundle with references not yet loaded: the text alone.
  const loading = exportSource({ text: BUNDLE, references: null });
  assert.equal(loading.text, EXPECTED);
  assert.equal(loading.references, null);
});

// A part whose whole body is internal (an `:::internal` block, a figure written
// `internal=true`, blank lines), with a visible part under it and a report after it.
const HIDDEN_BUNDLE =
  FRONT +
  "# Topic\n\nPublic topic.\n\n" +
  part(
    "notes/a",
    `title: ${SENTINEL} plans\n`,
    `:::internal\n${SENTINEL} only internal.\n\n${fig(SECRET)}:::\n\n` +
      `${fig(MARKED, " internal=true")}\n\n`,
  ) +
  part(
    "notes/a/b",
    "title: Visible child\n",
    `Child text.\n\n${fig(MARKET)}\n`,
  ) +
  part("outputs/r", "title: Report\n", `Report text.\n\n${fig(REPORT)}\n`);

test("a customer export leaves out a part whose whole body is internal, its title too", async () => {
  const source = sourceOf(HIDDEN_BUNDLE);
  const out = exportSource(source, { audience: "customer" });
  // No title or body of the hidden part; the part under it takes its place as level 1.
  assert.equal(
    out.text,
    `${FRONT}# Topic\n\nPublic topic.\n\n# Visible child\n\nChild text.\n\n${fig(MARKET)}\n` +
      `# Report\n\nReport text.\n\n${fig(REPORT)}`,
  );
  assert.ok(!out.text.includes(SENTINEL));
  // Its embeds are dropped with it and the rest renumbered: what the resolver answers for
  // the new text, the flagged hidden figure no longer counted.
  assert.equal(source.references.changedSinceApproval, 1);
  assert.deepEqual(out.references, tableFor(out.text));
  assert.deepEqual(
    out.references.embeds.map((e) => [e.directive, e.reference]),
    [
      [0, `ws/${MARKET}`],
      [1, `ws/${REPORT}`],
    ],
  );
  const plan = await planOf(out);
  assert.deepEqual(
    plan.slots.map((s) => [
      s.state,
      s.target.documentId,
      s.directive.attributes.ref,
    ]),
    [
      ["part", MARKET, `ws/${MARKET}`],
      ["part", REPORT, `ws/${REPORT}`],
    ],
  );
  const read = async (target) => diagramOf(target.documentId);
  const shown = await exportFlatten({ plan, audience: "customer", read });
  assert.ok(!shown.markdown.includes(SENTINEL));
  assert.match(shown.markdown, /^# Visible child$/m);
  // No audience, or any audience but exactly "internal", is a customer export.
  for (const options of [undefined, {}, { audience: "Internal" }])
    assert.deepEqual(exportSource(source, options), out);
});

test("an internal export keeps a part whose whole body is internal, as it was", () => {
  const source = sourceOf(HIDDEN_BUNDLE);
  const out = exportSource(source, { audience: "internal" });
  assert.equal(
    out.text,
    `${FRONT}# Topic\n\nPublic topic.\n\n# ${SENTINEL} plans\n\n` +
      `:::internal\n${SENTINEL} only internal.\n\n${fig(SECRET)}:::\n\n` +
      `${fig(MARKED, " internal=true")}\n## Visible child\n\nChild text.\n\n${fig(MARKET)}\n` +
      `# Report\n\nReport text.\n\n${fig(REPORT)}`,
  );
  assert.deepEqual(out.references, tableFor(out.text));
  assert.equal(out.references.changedSinceApproval, 1);
  // The bundle without a hidden part reads the same for both audiences.
  assert.deepEqual(
    exportSource(sourceOf(BUNDLE), { audience: "internal" }),
    exportSource(sourceOf(BUNDLE), { audience: "customer" }),
  );
});

test("a part with one visible sentence besides its internal blocks keeps its title", () => {
  const text =
    FRONT +
    "# Topic\n\nPublic topic.\n\n" +
    part(
      "notes/a",
      "title: Mostly hidden\n",
      `:::internal\n${SENTINEL} internal.\n:::\n\nOne visible sentence.\n\n` +
        `${fig(MARKED, " internal=true")}\n`,
    ) +
    part(
      "notes/b",
      "title: Only blanks\n",
      `:::internal\n${SENTINEL}\n:::\n\n\u200b\n\n`,
    );
  const out = exportSource(sourceOf(text));
  assert.match(out.text, /^# Mostly hidden$/m);
  assert.ok(out.text.includes("One visible sentence."));
  // Invisible characters are not content: that part is left out.
  assert.ok(!out.text.includes("Only blanks"));
  assert.deepEqual(out.references, tableFor(out.text));
});
