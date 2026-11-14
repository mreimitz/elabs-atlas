/**
 * DG-168: the `::decoration` directive. Its grammar (accepted forms and each diagnostic), the
 * server's warning for a piece the catalog does not have, the marker every body surface draws
 * (defaults filled from the piece), and that marker drawn through the document page's, the
 * publication page's and the revision preview's body extensions.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { inspectDocument } from "../../server/managed/document-inspection.mjs";
import {
  DESIGN_SLUGS,
  decorationDiagnostics,
  decorationMarker,
  decorationMarkerHtml,
  parseDesignCatalog,
} from "../../server/managed/design-catalog.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
// One module graph for the body extensions and the renderer.
const M = await load("scripts/tests/helpers/document-cards-entry.ts");
const D = await load("src/managed/figures/decoration.tsx");

const codes = (text) =>
  parseDocumentBody(text).diagnostics.map((d) => [d.code, d.severity]);

const PIECES = parseDesignCatalog(
  [
    "streak-light:",
    "  name: Streak",
    "  description: A streak.",
    "  family: streak",
    "  anchor: right-middle",
    "  bleed: true",
    "  size: 0.75",
    "  tone: light",
    "  source: test",
    "  curated: true",
    "",
  ].join("\n"),
).entries;

test("DG-168: ::decoration is a known leaf directive with ref, at, size and bleed", () => {
  const text = [
    '::decoration{ref="design/streak-light"}',
    "",
    "::decoration{ref=design/swoosh at=top size=0.4 bleed=false}",
    "",
    '::decoration{ref="design/data-lines" at="behind-next" size="1" bleed="true"}',
    "",
    "::decoration{ref=design/wash-corner size=.05}",
    "",
  ].join("\n");
  const parsed = parseDocumentBody(text);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [d.name, d.ref ?? null, d.container]),
    [
      ["decoration", null, false],
      ["decoration", null, false],
      ["decoration", null, false],
      ["decoration", null, false],
    ],
    "a decoration is never an embed: it references no part",
  );
  for (const at of [
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
    "left-middle",
    "right-middle",
    "top",
    "bottom",
    "behind-next",
  ])
    assert.deepEqual(
      codes(`::decoration{ref=design/swoosh at=${at}}\n`),
      [],
      at,
    );
});

test("DG-168: each wrong ::decoration is an error with its own code", () => {
  assert.deepEqual(codes("::decoration\n"), [["missing-prop", "error"]]);
  assert.deepEqual(codes('::decoration{ref="catalog/aws/s3"}\n'), [
    ["bad-ref", "error"],
  ]);
  assert.deepEqual(codes("::decoration{ref=design/Streak}\n"), [
    ["bad-ref", "error"],
  ]);
  assert.deepEqual(codes('::decoration{ref="design/../x"}\n'), [
    ["bad-ref", "error"],
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh at=middle}\n"), [
    ["not-in-enum", "error"],
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh size=1.5}\n"), [
    ["out-of-range", "error"],
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh size=0.01}\n"), [
    ["out-of-range", "error"],
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh size=40%}\n"), [
    ["wrong-type", "error"],
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh bleed=yes}\n"), [
    ["not-in-enum", "error"],
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh color=red}\n"), [
    ["unknown-prop", "error"],
  ]);
  assert.deepEqual(codes(":::decoration{ref=design/swoosh}\nText\n:::\n"), [
    ["wrong-type", "error"],
  ]);
  const message = parseDocumentBody("::decoration{ref=design/swoosh at=x}\n")
    .diagnostics[0].message;
  assert.match(message, /top-left, top-right/);
});

test("DG-168: a piece the catalog does not have is a warning on the reference, from the server", () => {
  const text = "Intro.\n\n::decoration{ref=design/no-such-piece at=top}\n";
  const result = inspectDocument(text);
  const warning = result.diagnostics.find((d) => d.code === "bad-ref");
  assert.ok(warning, JSON.stringify(result.diagnostics));
  assert.equal(warning.severity, "warning");
  assert.equal(
    text.slice(...warning.range),
    "design/no-such-piece",
    "the range is the reference value",
  );
  assert.equal(result.valid, true, "a warning does not refuse a save");
  // Every release piece is known: no warning.
  const known = DESIGN_SLUGS.map((s) => `::decoration{ref=design/${s}}`).join(
    "\n\n",
  );
  assert.deepEqual(
    inspectDocument(known).diagnostics.filter((d) => d.code === "bad-ref"),
    [],
  );
  // A malformed reference has the grammar's error only, not a second warning.
  assert.deepEqual(
    decorationDiagnostics(parseDocumentBody("::decoration{ref=design/A}\n")),
    [],
  );
});

test("DG-168: the marker fills at, size and bleed from the piece and is the shared contract", () => {
  const marker = decorationMarker({ ref: "design/streak-light" }, PIECES);
  // DG-178: the marker names the piece; the page layout resolves its current picture.
  assert.deepEqual(marker, {
    src: "design/streak-light",
    at: "right-middle",
    size: "0.75",
    bleed: true,
  });
  assert.equal(
    decorationMarkerHtml(marker),
    '<span data-slot="atlas-decoration" data-src="design/streak-light" data-at="right-middle" data-size="0.75" data-bleed="true" aria-hidden="true"></span>',
  );
  // DG-178: a hand-placed centre rides along; one share alone or a bad one is left out.
  assert.deepEqual(
    decorationMarker(
      { ref: "design/streak-light", x: "0.25", y: "-0.1" },
      PIECES,
    ),
    { ...marker, x: "0.25", y: "-0.1" },
  );
  assert.deepEqual(
    decorationMarker({ ref: "design/streak-light", x: "0.25" }, PIECES),
    marker,
  );
  assert.deepEqual(
    decorationMarker({ ref: "design/streak-light", x: "2", y: "0" }, PIECES),
    marker,
  );
  assert.match(
    decorationMarkerHtml({ ...marker, x: "0.25", y: "-0.1" }),
    / data-bleed="true" data-x="0.25" data-y="-0.1" aria-hidden="true">/,
  );
  assert.deepEqual(
    decorationMarker(
      {
        ref: "design/streak-light",
        at: "top-left",
        size: "0.4",
        bleed: "false",
      },
      PIECES,
    ),
    {
      src: "design/streak-light",
      at: "top-left",
      size: "0.4",
      bleed: false,
    },
  );
  // An invalid value falls back to the piece's default; a hostile value never reaches the marker.
  assert.deepEqual(
    decorationMarker(
      {
        ref: "design/streak-light",
        at: '"><script>',
        size: "9",
        bleed: "maybe",
      },
      PIECES,
    ),
    marker,
  );
  assert.equal(decorationMarker({ ref: "design/unknown" }, PIECES), null);
  assert.equal(
    decorationMarker({ ref: "design/../streak-light" }, PIECES),
    null,
  );
  assert.equal(decorationMarker({}, PIECES), null);
});

const BODY = [
  "# Title {#title}",
  "",
  '::decoration{ref="design/swoosh"}',
  "",
  "Paragraph.",
  "",
  "::decoration{ref=design/data-lines at=top-left size=0.3 bleed=false}",
  "",
  "::decoration{ref=design/no-such-piece}",
  "",
].join("\n");

// DG-178: every surface's marker also carries `data-offset`, the directive's start in the text,
// so the paged view's edit layer can write a move back; a BOM is not counted (the Atlas parser).
const SWOOSH_AT = BODY.indexOf("::decoration");
const LINES_AT = BODY.indexOf("::decoration{ref=design/data-lines");
const SWOOSH = `<span data-slot="atlas-decoration" data-src="design/swoosh" data-at="behind-next" data-size="1" data-bleed="true" aria-hidden="true" data-offset="${SWOOSH_AT}"></span>`;
const LINES = `<span data-slot="atlas-decoration" data-src="design/data-lines" data-at="top-left" data-size="0.3" data-bleed="false" aria-hidden="true" data-offset="${LINES_AT}"></span>`;

function markersIn(html) {
  return html.match(/<span data-slot="atlas-decoration"[^>]*><\/span>/g) ?? [];
}

test("DG-168: documentDecorations maps each decoration's offset to its marker", () => {
  const map = D.documentDecorations(BODY);
  assert.equal(map.size, 3);
  const [first, second, third] = [...map.entries()];
  assert.equal(BODY.slice(first[0]).startsWith("::decoration"), true);
  assert.equal(first[1].src, "design/swoosh");
  assert.equal(second[1].at, "top-left");
  assert.equal(third[1], null, "an unknown piece has no marker");
  assert.equal(D.documentDecorations("No directives.").size, 0);
});

for (const [name, extensions] of [
  ["document page", () => M.createBodyExtensions()(BODY, null)],
  ["revision preview", () => [M.structureExtension(BODY)]],
  ["body extension", () => [M.documentBodyExtension(BODY, null)]],
  ["embeds extension", () => [M.documentEmbedsExtension(BODY, null)]],
])
  test(`DG-168: the ${name} draws each decoration as its marker, and nothing for an unknown piece`, () => {
    const html = renderToStaticMarkup(
      h(M.DocumentationMarkdown, { text: BODY, extensions: extensions() }),
    );
    assert.deepEqual(markersIn(html), [SWOOSH, LINES]);
    assert.doesNotMatch(html, /::decoration|design\/no-such-piece/);
    assert.match(html, /Paragraph\./);
  });

test("DG-168: a decoration after a byte order mark is still found by offset", () => {
  const text = String.fromCharCode(0xfeff) + BODY;
  const html = renderToStaticMarkup(
    h(M.DocumentationMarkdown, {
      text,
      extensions: [M.structureExtension(text)],
    }),
  );
  // The offset is the Atlas parser's, which counts the mark (the edit layer parses the same text).
  const shifted = (marker, at) =>
    marker.replace(`data-offset="${at}"`, `data-offset="${at + 1}"`);
  assert.deepEqual(markersIn(html), [
    shifted(SWOOSH, SWOOSH_AT),
    shifted(LINES, LINES_AT),
  ]);
});
