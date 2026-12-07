/**
 * DG-328 E1: "A piece retired in an approved theme version flags the documents naming it."
 *
 * A piece the published default theme retires (`artwork.<slug>: null`) is listed among the
 * design state's `retired` (`GET /api/catalog/design`, server/managed/design-change-services.mjs
 * `piecesOfTheme`). A document naming it is flagged in its problems, the piece named:
 *
 * - a `::decoration` naming it (the client's copy of the server's `bad-ref` warning, worded for a
 *   retired piece; the server's copy is still left out, so it shows once);
 * - its document design's art zones placing it (the published version's, D1), on the front
 *   matter's `design:` line;
 * - an added piece the theme retires is listed as retired by the server (`piecesOfTheme`) and
 *   flagged the same way, named by its reference since the theme keeps no label for it;
 * - a piece that is not retired is not flagged by either (each test's control);
 * - the theme draft's Retire confirmation promises the flag and nothing more.
 *
 * The browser walk step that reaches the problems list with a decoration is `designChangesWalk`
 * (the design state's retired piece); the Retire dialog is reached by `theme-artwork-browser.mjs`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { WHITEPAPER_DOCUMENT_DESIGN } from "../../src/themes/corporate/document-designs.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

// An SSR server rather than `runnerImport`: the design art loader imports its modules on demand,
// which needs the module runner open after the first import. The entry re-exports only modules
// that exist without DG-328 E1, and E1's own modules load inside the one test that needs them, so
// with the change reverted every test fails on an assertion rather than the file failing to load.
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
const M = await server.ssrLoadModule(
  "/scripts/tests/helpers/retired-artwork-entry.ts",
);

/** The design state of a folded tenant whose published default theme retires `retired`. */
const stateRetiring = (...retired) => ({
  pieces: [],
  layouts: {},
  added: [],
  retired: retired.map((slug) => ({
    slug,
    label: null,
    revision: null,
    mediaType: null,
    changedAt: null,
    canUndo: false,
  })),
  editable: false,
});

let body = stateRetiring("swoosh");
let tag = 0;
const realFetch = globalThis.fetch;
before(async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: `"${++tag}"` },
    });
  M.setCatalogSession(true);
  await M.designOverrides.load();
});
after(async () => {
  globalThis.fetch = realFetch;
  M.setCatalogSession(false);
  await server.close();
});

/** Installs a new design state, as the poll does after a theme version is published. */
async function install(next) {
  body = next;
  await M.designOverrides.refresh();
}

/** The code of a design zone's flag (`src/managed/retired-artwork.ts`, `RETIRED_ART_CODE`). */
const RETIRED_ART = "retired-art";

const at = (text, issue) =>
  text.slice(issue.range.offset[0], issue.range.offset[1]);

const DOC = [
  "---",
  "title: Report",
  "design: whitepaper",
  "---",
  "# Report",
  "",
  "::decoration{ref=design/swoosh}",
  "",
  "::decoration{ref=design/data-lines}",
  "",
].join("\n");

const placement = (art, on = "cover") => ({
  on,
  art: `design/${art}`,
  at: "right-middle",
  size: 0.8,
  bleed: true,
});

test("a ::decoration naming a retired piece is flagged once, naming the piece", async () => {
  await install(stateRetiring("swoosh"));
  // The server checks the saved text against the same current pieces; its copy is scoped.
  const server = M.savedDecorationDiagnostics(
    DOC,
    M.designPieces().map((piece) => piece.slug),
  ).map((d) => ({
    ...d,
    message: "The selected content has a validation warning.",
  }));
  assert.equal(server.length, 1);
  const problems = M.documentProblems(DOC, M.serverIssues(server, DOC), false);
  const flags = problems.filter((issue) => issue.code === "bad-ref");
  assert.equal(flags.length, 1, JSON.stringify(problems));
  const [flag] = flags;
  assert.equal(flag.severity, "warning");
  assert.equal(at(DOC, flag), "design/swoosh");
  assert.equal(flag.range.start.line, 7);
  assert.equal(
    flag.message,
    "Swoosh is retired from the theme's artwork, so nothing is drawn here. Choose another piece in Design › Artwork or remove this decoration.",
  );
  // Control: before any retirement the same document is not flagged, the swoosh included, nor
  // is a design placing the swoosh.
  await install(stateRetiring());
  assert.deepEqual(M.documentProblems(DOC, [], false), []);
  assert.deepEqual(
    M.documentProblems(DOC, [], false, null, {
      label: "Whitepaper",
      placements: [placement("swoosh")],
    }),
    [],
  );
  // Control: a decoration naming no piece at all keeps the general warning, not the retired one.
  const unknown = "::decoration{ref=design/no-such-piece}\n";
  const [general] = M.documentProblems(unknown, [], false);
  assert.match(general.message, /No design piece in the catalog has this name/);
  assert.doesNotMatch(general.message, /retired/);
});

test("a document design zone placing a retired piece is flagged on the design line", async () => {
  await install(stateRetiring("streak-light"));
  const art = {
    label: "Whitepaper",
    placements: [
      placement("streak-light"),
      // The same piece on the same page twice is one flag.
      placement("streak-light"),
      placement("data-lines", "chapter"),
    ],
  };
  const problems = M.documentProblems(DOC, [], false, null, art);
  const flags = problems.filter((issue) => issue.code === RETIRED_ART);
  assert.equal(flags.length, 1, JSON.stringify(problems));
  const [flag] = flags;
  assert.equal(flag.severity, "warning");
  assert.equal(
    flag.message,
    "The Whitepaper design places Streak on the cover, but Streak is retired, so nothing is drawn there. A design owner can place another piece in Design, or choose another design for this document.",
  );
  assert.equal(flag.range.start.line, 3);
  assert.equal(at(DOC, flag), "design: whitepaper");
  // A document that does not write `design:` (its kind's or the tenant's design) is flagged
  // without a line.
  const bare = "# Report\n";
  const [unplaced] = M.documentProblems(bare, [], false, null, art);
  assert.equal(unplaced.code, RETIRED_ART);
  assert.equal(unplaced.range, undefined);
  // Control: a design placing only pieces that are not retired is not flagged.
  await install(stateRetiring("swoosh"));
  const text =
    "---\ndesign: whitepaper\n---\n::decoration{ref=design/data-lines}\n";
  assert.deepEqual(M.documentProblems(text, [], false, null, art), []);
});

test("the zones are the published design's: a retired piece it places is flagged", async () => {
  await install(stateRetiring("swoosh"));
  const manifest = JSON.parse(JSON.stringify(WHITEPAPER_DOCUMENT_DESIGN));
  manifest.version = "1.1.0";
  manifest.zones["cover-art"].content = { art: "swoosh" };
  const folder = "11111111-1111-4111-8111-111111111111";
  const client = {
    getDocument: async () => {
      throw new Error("never a draft");
    },
    getDesignArea: async () => ({
      value: {
        children: {
          items: [{ id: folder, slot: "design-documents" }],
          nextCursor: null,
        },
      },
    }),
    listLibrary: async () => ({
      items: [{ id: "doc-whitepaper", kind: "document-design" }],
      nextCursor: null,
    }),
    getPublishedDocument: async (id) => ({
      document: { id },
      publication: { id: "pub-1", createdAt: "2026-11-19T10:00:00.000Z" },
      snapshot: { root: { yaml: stringify(manifest) } },
    }),
    listPublications: async () => ({ items: [], nextCursor: null }),
    getPublicationSnapshot: async () => {
      throw new Error("no pin");
    },
  };
  const E1 = await server
    .ssrLoadModule("/src/managed/retired-artwork.ts")
    .catch(() => null);
  assert.ok(E1, "the design art loader's module loads");
  const art = await E1.loadDocumentDesignArt(DOC, client);
  assert.equal(art.label, "Whitepaper");
  assert.ok(
    art.placements.some(
      (one) => one.on === "cover" && one.art === "design/swoosh",
    ),
  );
  const flags = M.documentProblems(DOC, [], false, null, art).filter(
    (issue) => issue.code === RETIRED_ART,
  );
  assert.equal(flags.length, 1);
  assert.match(flags[0].message, /places Swoosh on the cover/);
});

test("DG-467: the published design's figures.diagram-frame reaches the design art as its frame default", async () => {
  await install(stateRetiring("swoosh"));
  const manifest = JSON.parse(JSON.stringify(WHITEPAPER_DOCUMENT_DESIGN));
  manifest.version = "1.1.0";
  manifest.figures = { "diagram-frame": "none" };
  const folder = "11111111-1111-4111-8111-111111111111";
  const client = {
    getDocument: async () => {
      throw new Error("never a draft");
    },
    getDesignArea: async () => ({
      value: {
        children: {
          items: [{ id: folder, slot: "design-documents" }],
          nextCursor: null,
        },
      },
    }),
    listLibrary: async () => ({
      items: [{ id: "doc-whitepaper", kind: "document-design" }],
      nextCursor: null,
    }),
    getPublishedDocument: async (id) => ({
      document: { id },
      publication: { id: "pub-1", createdAt: "2026-11-19T10:00:00.000Z" },
      snapshot: { root: { yaml: stringify(manifest) } },
    }),
    listPublications: async () => ({ items: [], nextCursor: null }),
    getPublicationSnapshot: async () => {
      throw new Error("no pin");
    },
  };
  const E1 = await server
    .ssrLoadModule("/src/managed/retired-artwork.ts")
    .catch(() => null);
  assert.ok(E1, "the design art loader's module loads");
  const art = await E1.loadDocumentDesignArt(DOC, client);
  assert.equal(art.label, "Whitepaper");
  assert.equal(art.diagramFrame, "none");
});

test("DG-569: a design with a name of its own is read by that name, with its own theme's artwork", async () => {
  await install(stateRetiring("swoosh"));
  const design = JSON.parse(JSON.stringify(WHITEPAPER_DOCUMENT_DESIGN));
  Object.assign(design, {
    design: "field-report",
    label: "Field report",
    theme: "field",
    figures: { "diagram-frame": "none" },
  });
  delete design["theme-version"];
  design.zones["cover-art"].content = { art: "swoosh" };
  const image = `sha256:${"d".repeat(64)}`;
  const texts = {
    "doc-field-report": design,
    "doc-field": {
      theme: "field",
      version: "1.0.0",
      artwork: { "streak-light": { image, format: "svg" } },
    },
  };
  const client = {
    getDesignArea: async () => ({
      value: {
        children: {
          items: [
            { id: "designs", slot: "design-documents" },
            { id: "themes", slot: "design-themes" },
          ],
          nextCursor: null,
        },
      },
    }),
    listLibrary: async ({ folderId }) => ({
      items:
        folderId === "designs"
          ? [{ id: "doc-field-report", kind: "document-design" }]
          : [{ id: "doc-field", kind: "theme" }],
      nextCursor: null,
    }),
    getPublishedDocument: async (id) => ({
      document: { id },
      publication: { id: `pub-${id}`, createdAt: "2026-12-07T10:00:00.000Z" },
      snapshot: { root: { yaml: stringify(texts[id]) } },
    }),
    listPublications: async () => ({ items: [], nextCursor: null }),
    getPublicationSnapshot: async () => {
      throw new Error("no pin");
    },
  };
  const { loadDocumentDesignArt } = await server.ssrLoadModule(
    "/src/managed/retired-artwork.ts",
  );
  const art = await loadDocumentDesignArt(
    "---\ndesign: field-report\n---\n# Report\n",
    client,
  );
  assert.equal(art.artwork?.["streak-light"]?.image, image);
  assert.equal(art.label, "Field report");
  assert.equal(art.diagramFrame, "none");
  assert.ok(
    art.placements.some(
      (one) => one.on === "cover" && one.art === "design/swoosh",
    ),
    "its own zones, not the plain design's",
  );
});

test("an added piece the approved theme retires is flagged too, by its reference", async () => {
  // The default theme's effective artwork after an approved version retired the added
  // night-sky (and the release's swoosh); 3d-wave is an added piece still in use.
  const { piecesOfTheme } =
    await import("../../server/managed/design-change-services.mjs");
  assert.equal(typeof piecesOfTheme, "function", "the server lists the pieces");
  const pieces = piecesOfTheme({
    "night-sky": null,
    swoosh: null,
    "3d-wave": {
      image: `sha256:${"c".repeat(64)}`,
      format: "svg",
      label: "3D wave",
      family: "background",
    },
  });
  assert.deepEqual(pieces.retired.map((piece) => piece.slug).sort(), [
    "night-sky",
    "swoosh",
  ]);
  assert.equal(pieces.retired.find((p) => p.slug === "night-sky").label, null);
  assert.equal(pieces.live.has("night-sky"), false);
  assert.ok(pieces.live.has("3d-wave"));
  // The design state the server answers with, as the client installs it.
  await install({
    pieces: [],
    layouts: {},
    added: pieces.added,
    retired: pieces.retired,
    editable: false,
  });
  const text = [
    "---",
    "design: whitepaper",
    "---",
    "::decoration{ref=design/night-sky}",
    "",
    "::decoration{ref=design/3d-wave}",
    "",
  ].join("\n");
  const art = {
    label: "Whitepaper",
    placements: [placement("night-sky", "chapter"), placement("3d-wave")],
  };
  const problems = M.documentProblems(text, [], false, null, art);
  assert.equal(problems.length, 2, JSON.stringify(problems));
  const decoration = problems.find((issue) => issue.code === "bad-ref");
  assert.equal(at(text, decoration), "design/night-sky");
  assert.equal(
    decoration.message,
    "\u201cnight-sky\u201d is retired from the theme's artwork, so nothing is drawn here. Choose another piece in Design › Artwork or remove this decoration.",
  );
  const zone = problems.find((issue) => issue.code === RETIRED_ART);
  assert.equal(
    zone.message,
    "The Whitepaper design places \u201cnight-sky\u201d on chapter openers, but \u201cnight-sky\u201d is retired, so nothing is drawn there. A design owner can place another piece in Design, or choose another design for this document.",
  );
});

test("the theme draft's Retire confirmation promises the documents' flag and nothing more", () => {
  const source = readFileSync(
    new URL("../../src/design/artwork-editor.tsx", import.meta.url),
    "utf8",
  );
  const from = source.lastIndexOf("<AlertDialogDescription>");
  const dialog = source
    .slice(from, source.indexOf("</AlertDialogDescription>", from))
    .replace(/\s+/g, " ");
  assert.match(
    dialog,
    /After that, documents that use this theme and name it, or whose design places it, show a warning in their problems\./,
  );
  // Only documents drawing from the theme are flagged (documents draw from the tenant's default
  // theme alone); stories are not flagged by this item.
  assert.doesNotMatch(dialog, /stor(y|ies)/i);
  assert.match(dialog, /until you reload the page/);
});
