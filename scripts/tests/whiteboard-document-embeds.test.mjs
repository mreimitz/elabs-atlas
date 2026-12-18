/**
 * DG-540 (server half): a Markdown document shows a whiteboard by
 * `::whiteboard{ref scope}`. The pure pieces: whether a revision still has
 * the scoped part (`boardScopeFound`), the resolver's `scope` on a readable
 * entry and none on a restricted one (D5, D7), the board parts a revision
 * stores for the reference index (`documentBoardScopes`, D9) and the MCP
 * read's `boards` (`boardEmbeds`, D12). The database halves are the DB
 * suite managed-whiteboard-embeds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { boardScopeFound } from "../../server/managed/whiteboard-scope.mjs";
import { resolveEmbeds } from "../../server/managed/document-resolution.mjs";
import {
  BOARD_SCOPES_MAX,
  documentBoardScopes,
} from "../../server/managed/document-board-scopes.mjs";
import { boardEmbeds } from "../../server/managed/mcp/document-tools.mjs";
import { readBoardScopeAttribute } from "../../src/spec/whiteboard-embed-scope.mjs";
import { exportPartSet } from "../../server/managed/export-record-parts.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROOT = id(1);
const BOARD = id(7);
const OTHER = id(8);

const BOARD_YAML = [
  "whiteboard: 1",
  "title: Release board",
  "objects:",
  "  - { id: n1, type: sticky, box: { x: 10, y: 10, w: 100, h: 80 }, text: Ship }",
  "  - { id: f1, type: frame, title: Now, box: { x: 0, y: 0, w: 300, h: 200 }, members: [n1] }",
  "areas:",
  "  - { id: a1, name: Later, rect: { x: 400, y: 0, w: 300, h: 200 } }",
  "steps:",
  "  - { id: s1, title: Start, view: { frame: f1 } }",
  "  - { id: s2, view: { area: a1 } }",
  "",
].join("\n");

const scope = (value) => {
  const read = readBoardScopeAttribute(value);
  assert.equal(read.problem, undefined, value);
  return read;
};

test("boardScopeFound: a frame, a named area and every step must be on the board; a rectangle always is", () => {
  const found = (value, text = BOARD_YAML) =>
    boardScopeFound(text, scope(value));
  assert.equal(found("frame:f1"), true);
  assert.equal(found("frame:f9"), false);
  // An object that is no frame is not a frame.
  assert.equal(found("frame:n1"), false);
  assert.equal(found("area:Later"), true);
  assert.equal(found("area:Soon"), false);
  assert.equal(found("steps:s1,s2"), true);
  assert.equal(found("steps:s2,s1"), true);
  assert.equal(found("steps:s1,s9"), false);
  assert.equal(found("rect:0,0,10,10"), true);
  // A text that does not load as a board has none of its parts.
  assert.equal(found("frame:f1", "- not a board\n"), false);
  assert.equal(found("rect:0,0,10,10", "- not a board\n"), true);
});

/** A lookup that answers the board for BOARD and nothing (restricted) for anything else. */
const boardHit = (text = BOARD_YAML) => ({
  status: "published",
  target: {
    documentId: BOARD,
    kind: "whiteboard",
    title: "Release board",
    revisionId: id(107),
    publicationId: id(207),
  },
  follows: false,
  text,
  pins: [],
  path: [BOARD],
});
const resolve = (text, text2 = BOARD_YAML) =>
  resolveEmbeds({
    text,
    pins: [],
    path: [ROOT],
    lookup: async ({ documentId }) =>
      documentId === BOARD ? boardHit(text2) : null,
  });

test("D5, D7: a readable scoped board carries scope {value, found}; the whole board none; a restricted one nothing", async () => {
  const text = [
    "# Doc",
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="frame:f1"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="steps:s2,s9"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}"}`,
    "",
    `::whiteboard{ref="ws/${OTHER}" scope="area:Secret plan"}`,
    "",
  ].join("\n");
  const { embeds } = await resolve(text);
  assert.deepEqual(
    embeds.map((entry) => [entry.status, entry.scope]),
    [
      ["published", { value: "frame:f1", found: true }],
      ["published", { value: "steps:s2,s9", found: false }],
      ["published", undefined],
      ["restricted", undefined],
    ],
  );
  // The restricted entry is exactly its directive, name and reference.
  assert.deepEqual(embeds[3], {
    directive: 3,
    name: "whiteboard",
    reference: `ws/${OTHER}`,
    status: "restricted",
  });
  assert.doesNotMatch(JSON.stringify(embeds[3]), /Secret|area/);
  // D5: the step is renamed away in the resolved revision: found turns false.
  const renamed = await resolve(text, BOARD_YAML.replace(/\bf1\b/g, "f2"));
  assert.equal(renamed.embeds[0].scope.found, false);
});

const clientModel = (
  await runnerImport(
    fileURLToPath(
      new URL("../../src/managed/document-embeds.ts", import.meta.url),
    ),
    {
      root: fileURLToPath(new URL("../../", import.meta.url)),
      configFile: false,
      logLevel: "error",
    },
  )
).module;

test("the reader takes the server's scoped board answer: a figure, not unresolved", async () => {
  const text = [
    "# Doc",
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="frame:f1"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="steps:s2,s9"}`,
    "",
    `::whiteboard{ref="ws/${OTHER}" scope="area:Secret plan"}`,
    "",
  ].join("\n");
  const { embeds } = await resolve(text);
  // The answer as the references route sends it, through JSON.
  const answer = JSON.parse(
    JSON.stringify({
      view: "live",
      documentId: ROOT,
      revisionId: id(101),
      publicationId: null,
      changedSinceApproval: 0,
      embeds,
      images: [],
    }),
  );
  const parsed = clientModel.parseDocumentReferences(answer);
  assert.deepEqual(
    parsed.embeds.map((entry) => entry.scope),
    [
      { value: "frame:f1", found: true },
      { value: "steps:s2,s9", found: false },
      undefined,
    ],
  );
  const { embeds: entries } = clientModel.documentBodyModel(text, parsed);
  assert.deepEqual(
    entries.map((entry) => entry.state),
    ["published", "published", "restricted"],
  );
  // A scope outside a readable whiteboard entry, or of the wrong shape, is refused.
  const withEntry = (entry) => ({ ...answer, embeds: [entry] });
  for (const bad of [
    { ...answer.embeds[2], scope: { value: "area:Secret plan", found: true } },
    { ...answer.embeds[0], name: "diagram" },
    { ...answer.embeds[0], scope: { value: "frame:f1" } },
    { ...answer.embeds[0], scope: { value: "", found: true } },
    { ...answer.embeds[0], scope: { value: "frame:f1", found: "yes" } },
  ])
    assert.throws(() => clientModel.parseDocumentReferences(withEntry(bad)));
});

const clientGuards = (
  await runnerImport(
    fileURLToPath(new URL("../../src/managed/guards.ts", import.meta.url)),
    {
      root: fileURLToPath(new URL("../../", import.meta.url)),
      configFile: false,
      logLevel: "error",
    },
  )
).module;

test("the client takes a board's export record part and its stale pin, as the server sends them", async () => {
  const text = [
    "# Doc",
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="frame:f1"}`,
    "",
  ].join("\n");
  const { embeds } = await resolve(text);
  // The PDF export's record: the parts the client sends, as the server stores and answers them.
  const parts = exportPartSet({ embeds, images: [] }, { audience: "internal" });
  assert.deepEqual(
    parts.map((part) => part.name),
    ["whiteboard"],
  );
  const record = JSON.parse(
    JSON.stringify({
      id: id(301),
      documentId: ROOT,
      format: "pdf",
      audience: "internal",
      view: "revision",
      partsView: "live",
      revisionId: id(101),
      publicationId: null,
      customer: null,
      createdAt: "2026-12-18T09:00:00.000Z",
      parts,
    }),
  );
  validateManagedModel("ExportRecord", record);
  assert.deepEqual(clientGuards.parseExportRecord(record).parts, parts);

  // The board changed after the document pinned it: the references answer names a stale pin.
  const answer = JSON.parse(
    JSON.stringify({
      view: "live",
      documentId: ROOT,
      revisionId: id(101),
      publicationId: null,
      changedSinceApproval: 0,
      embeds,
      images: [],
      stalePins: [
        {
          reference: `ws/${BOARD}`,
          documentId: BOARD,
          kind: "whiteboard",
          pinned: {
            revisionId: id(201),
            publicationId: null,
            createdAt: "2026-12-17T09:00:00.000Z",
          },
          head: {
            status: "draft",
            revisionId: id(202),
            publicationId: null,
            createdAt: "2026-12-18T09:00:00.000Z",
          },
        },
      ],
    }),
  );
  validateManagedModel("DocumentReferences", answer);
  const parsed = clientModel.parseDocumentReferences(answer);
  assert.deepEqual(
    parsed.stalePins.map((pin) => [pin.kind, pin.documentId]),
    [["whiteboard", BOARD]],
  );
  assert.equal(parsed.embeds[0].scope.value, "frame:f1");
});

test("D9: a revision stores each scoped board part once, a whole board nothing", () => {
  const text = [
    "---",
    "kind: research",
    "---",
    `::whiteboard{ref="ws/${BOARD.toUpperCase()}" scope="frame:f1"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="steps:s1,s2"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="steps:s2"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="area:Later"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="rect:0,0,10.5,20"}`,
    "",
    `::whiteboard{ref="ws/${OTHER}"}`,
    "",
    // A scope the grammar refuses stores nothing.
    `::whiteboard{ref="ws/${OTHER}" scope="frame:"}`,
    "",
    // A board shown by another directive is not a board scope.
    `::diagram{ref=ws/${OTHER}}`,
    "",
  ].join("\n");
  assert.deepEqual(documentBoardScopes(text), [
    { asset: BOARD, scope: "frame", ref: "f1" },
    { asset: BOARD, scope: "step", ref: "s1" },
    { asset: BOARD, scope: "step", ref: "s2" },
    { asset: BOARD, scope: "area", ref: "Later" },
    { asset: BOARD, scope: "rect", ref: "0,0,10.5,20" },
  ]);
  assert.deepEqual(documentBoardScopes("# No boards\n"), []);
  assert.deepEqual(documentBoardScopes(undefined), []);
  // Bounded: past BOARD_SCOPES_MAX parts the rest is left out of the index.
  const many = Array.from(
    { length: 25 },
    (_, n) =>
      `::whiteboard{ref="ws/${BOARD}" scope="steps:${Array.from(
        { length: 100 },
        (_, k) => `s${n}x${k}`,
      ).join(",")}"}\n`,
  ).join("\n");
  assert.equal(documentBoardScopes(many).length, BOARD_SCOPES_MAX);
});

test("D12: the MCP read's boards: readable with scope, view and revision; restricted with access only", () => {
  const resolved = {
    view: "live",
    embeds: [
      {
        directive: 0,
        name: "whiteboard",
        reference: `ws/${BOARD}`,
        status: "published",
        target: { documentId: BOARD, kind: "whiteboard", revisionId: id(107) },
        scope: { value: "steps:s1", found: true },
      },
      {
        directive: 1,
        name: "diagram",
        reference: `ws/${OTHER}`,
        status: "published",
        target: { documentId: OTHER, kind: "diagram", revisionId: id(108) },
      },
      {
        directive: 2,
        name: "include",
        reference: `ws/${OTHER}`,
        status: "published",
        target: { documentId: OTHER, kind: "doc", revisionId: id(108) },
        embeds: [
          {
            directive: 4,
            name: "whiteboard",
            reference: `ws/${BOARD}`,
            status: "draft",
            target: {
              documentId: BOARD,
              kind: "whiteboard",
              revisionId: id(109),
            },
          },
          {
            directive: 5,
            name: "whiteboard",
            reference: `ws/${OTHER}`,
            status: "restricted",
          },
        ],
      },
      {
        directive: 3,
        name: "whiteboard",
        reference: `ws/${BOARD}`,
        status: "over-budget",
      },
    ],
  };
  assert.deepEqual(boardEmbeds(resolved), [
    {
      directive: 0,
      reference: `ws/${BOARD}`,
      access: "readable",
      status: "published",
      view: "live",
      resolvedRevisionId: id(107),
      scope: { value: "steps:s1", found: true },
    },
    {
      directive: 4,
      within: [2],
      reference: `ws/${BOARD}`,
      access: "readable",
      status: "draft",
      view: "live",
      resolvedRevisionId: id(109),
      scope: null,
    },
    { directive: 5, within: [2], access: "restricted" },
    { directive: 3, access: "unavailable", status: "over-budget" },
  ]);
  assert.deepEqual(boardEmbeds({ view: "pinned", embeds: [] }), []);
});
