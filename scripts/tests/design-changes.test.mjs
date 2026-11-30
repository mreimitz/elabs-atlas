/**
 * DG-178: a tenant's design changes, the pure parts. The stored layout's rules
 * (`server/managed/design-layouts.mjs`, shared by the server and the browser), the undo stack
 * (`changeStack`), the page art's hand-moved placements (`designs/page-art.ts`) and the paged
 * view's edit arithmetic (`src/managed/design-edit.ts`). The stored rows and routes run against
 * PostgreSQL in `scripts/integration/hosted-design-changes.test.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  DESIGN_LAYOUT_LIMIT,
  designLayoutProblem,
  isDocumentDesign,
  normalizeDesignLayout,
} from "../../server/managed/design-layouts.mjs";
import { changeStack } from "../../server/managed/repositories/design-changes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(`${root}/scripts/tests/helpers/design-changes-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const rule = (extra = {}) => ({
  on: "chapter",
  art: "design/data-lines",
  at: "bottom-right",
  size: 0.45,
  bleed: true,
  ...extra,
});

test("stored layout: the whitepaper's own placements and an empty list are valid", () => {
  assert.equal(designLayoutProblem(M.WHITEPAPER_PLACEMENTS), null);
  assert.equal(designLayoutProblem([]), null);
  assert.equal(designLayoutProblem([rule({ x: 0.25, y: 0.75 })]), null);
  assert.equal(designLayoutProblem([rule({ x: -0.5, y: 1.5 })]), null);
  assert.equal(isDocumentDesign("whitepaper"), true);
  assert.equal(isDocumentDesign("plain"), true);
  assert.equal(isDocumentDesign("brochure"), false);
  assert.equal(isDocumentDesign(undefined), false);
});

test("stored layout: every malformed list is refused with its reason", () => {
  const cases = [
    [{}, /list of placements/],
    [Array.from({ length: DESIGN_LAYOUT_LIMIT + 1 }, () => rule()), /at most/],
    [[null], /Picture 1 is not a placement/],
    [[rule({ colour: "red" })], /unknown field "colour"/],
    [[rule({ on: "footer" })], /on must be cover or chapter/],
    [
      [rule({ art: "/icons/design/swoosh.svg" })],
      /art must name a design piece/,
    ],
    [[rule({ art: "design/not-a-piece" })], /art must name a design piece/],
    [[rule({ at: "centre" })], /at must be a placement anchor/],
    [[rule({ size: 0.01 })], /size must be a number from 0.05 to 1/],
    [[rule({ size: Number.NaN })], /size must be a number/],
    [[rule({ bleed: "yes" })], /bleed must be true or false/],
    [[rule({ every: 0 })], /every must be a whole number/],
    [[rule({ every: 1.5 })], /every must be a whole number/],
    [[rule({ alternate: 1 })], /alternate must be true or false/],
    [[rule({ x: 0.5 })], /x and y come together/],
    [[rule({ x: 0.5, y: 1.6 })], /y must be a number from -0.5 to 1.5/],
    [[rule({ x: "0.5", y: 0.5 })], /x must be a number/],
  ];
  for (const [value, reason] of cases)
    assert.match(
      designLayoutProblem(value) ?? "",
      reason,
      JSON.stringify(value),
    );
  // The reason names the picture it is about.
  assert.match(designLayoutProblem([rule(), rule({ at: "x" })]), /^Picture 2/);
});

test("stored layout: normalized keys in a fixed order, numbers to 0.0001", () => {
  assert.deepEqual(
    normalizeDesignLayout([
      {
        y: 0.123456,
        x: 0.654321,
        alternate: true,
        every: 2,
        bleed: false,
        size: 0.333333,
        at: "top",
        art: "design/swoosh",
        on: "cover",
      },
    ]),
    [
      {
        on: "cover",
        art: "design/swoosh",
        at: "top",
        size: 0.3333,
        bleed: false,
        every: 2,
        alternate: true,
        x: 0.6543,
        y: 0.1235,
      },
    ],
  );
  assert.deepEqual(normalizeDesignLayout([rule()]), [rule()]);
});

test("undo stack: changes push, an undo pops the change it names", () => {
  const a = { id: "a" },
    b = { id: "b" },
    c = { id: "c" };
  assert.deepEqual(changeStack([]), []);
  assert.deepEqual(changeStack([a, b]), [a, b]);
  // Undo b: back to a; undo a: the release's own again.
  assert.deepEqual(changeStack([a, b, { id: "u1", undoes: "b" }]), [a]);
  assert.deepEqual(
    changeStack([a, b, { id: "u1", undoes: "b" }, { id: "u2", undoes: "a" }]),
    [],
  );
  // A change after an undo stacks on what is left.
  assert.deepEqual(changeStack([a, b, { id: "u1", undoes: "b" }, c]), [a, c]);
  // An undo naming nothing on the stack changes nothing.
  assert.deepEqual(changeStack([a, { id: "u1", undoes: "zz" }]), [a]);
});

test("page art: a hand-moved rule sits at its centre, mirrored on alternate turns", () => {
  const placements = [
    rule({ every: 1, alternate: true, x: 0.8, y: 0.9 }),
    {
      on: "cover",
      art: "design/swoosh",
      at: "top",
      size: 0.5,
      bleed: false,
      x: 0.5,
      y: 0.25,
    },
  ];
  const chapters = M.chapterPlacements(2, placements);
  assert.deepEqual(
    chapters.map((list) =>
      list.map((art) => [art.rule, art.mirrored, art.at, art.x, art.y]),
    ),
    [
      [[0, false, "bottom-right", 0.8, 0.9]],
      [[0, true, "bottom-left", 0.19999999999999996, 0.9]],
    ],
  );
  assert.deepEqual(M.coverPlacements(placements), [
    {
      art: "design/swoosh",
      at: "top",
      size: 0.5,
      bleed: false,
      x: 0.5,
      y: 0.25,
      rule: 1,
      mirrored: false,
    },
  ]);
  assert.deepEqual(M.decorationMarker(chapters[1][0]), {
    "data-slot": "atlas-decoration",
    "data-src": "design/data-lines",
    "data-at": "bottom-left",
    "data-size": "0.45",
    "data-bleed": "true",
    "data-x": "0.19999999999999996",
    "data-y": "0.9",
    "data-rule": "0",
    "data-mirrored": "true",
    "aria-hidden": "true",
  });
  assert.deepEqual(
    M.decorationStyle({
      at: "bottom-right",
      size: 0.4,
      bleed: true,
      x: 0.25,
      y: 0.75,
    }),
    {
      left: "25%",
      top: "75%",
      width: "40%",
      transform: "translate(-50%, -50%)",
    },
  );
});

test("page art: a marker's position is read only as a pair within range", () => {
  const read = (x, y) =>
    M.readDecoration({
      src: "design/swoosh",
      at: "top",
      size: "0.5",
      bleed: "false",
      x,
      y,
    });
  assert.deepEqual([read("0.3", "0.6").x, read("0.3", "0.6").y], [0.3, 0.6]);
  assert.equal(read("0.3", null).x, undefined);
  assert.equal(read("2", "0.5").x, undefined);
  assert.equal(read("abc", "0.5").y, undefined);
});

test("page art: the registered resolver draws design pieces; null restores the release's", () => {
  try {
    M.setDesignArtResolver(
      (slug) => `/api/catalog/design-art/${slug}/${"a".repeat(64)}.png`,
    );
    assert.equal(
      M.resolveArtSource("design/swoosh"),
      `/api/catalog/design-art/swoosh/${"a".repeat(64)}.png`,
    );
    // A malformed slug never reaches the resolver.
    assert.equal(M.resolveArtSource("design/../x"), null);
  } finally {
    M.setDesignArtResolver(null);
  }
  assert.equal(M.resolveArtSource("design/swoosh"), "/icons/design/swoosh.svg");
});

test("edit layer: a picture's centre as page shares, and the arrow-key step", () => {
  const page = { left: 100, top: 50, width: 800, height: 1000 };
  assert.deepEqual(
    M.centreShare({ left: 500, top: 550, width: 200, height: 100 }, page),
    { x: 0.625, y: 0.55 },
  );
  // Off the page as far as the stored range allows, no further.
  assert.deepEqual(
    M.centreShare({ left: -5000, top: 9000, width: 10, height: 10 }, page),
    { x: -0.5, y: 1.5 },
  );
  assert.deepEqual(
    M.centreShare(
      { left: 0, top: 0, width: 1, height: 1 },
      { ...page, width: 0 },
    ),
    { x: 0.5, y: 0.5 },
  );

  assert.equal(M.nudgeStep(false), 0.01);
  assert.equal(M.nudgeStep(true), 0.05);
});

test("DG-328: the edit layer's design arithmetic is gone; a design picture is changed in Design", async () => {
  const edit = await import("node:fs").then(({ readFileSync }) =>
    readFileSync(`${root}/src/managed/design-edit.ts`, "utf8"),
  );
  assert.doesNotMatch(
    edit,
    /export function (movedPlacements|removedPlacements)/,
  );
  const read = (file) =>
    import("node:fs").then(({ readFileSync }) =>
      readFileSync(`${root}/${file}`, "utf8"),
    );
  // Neither the layer nor the design state client has a design write left to call.
  assert.doesNotMatch(
    await read("src/managed/design-edit-layer.tsx"),
    /designOverrides|saveLayout|undoLayout|restoreLayout/,
  );
  assert.doesNotMatch(
    await read("src/catalog/design-overrides.ts"),
    /method: "(PUT|POST)"|\b(saveLayout|undoLayout|restoreLayout|replaceArt|restoreArt|undoArt|addPiece|retirePiece|undoPiece)\b/,
  );

  // documentDesignHome: the Design area's viewer hint, then the listed design named `name`.
  const FOLDER = "11111111-1111-4111-8111-111111111111";
  const WHITEPAPER = "22222222-2222-4222-8222-222222222222";
  const OTHER = "33333333-3333-4333-8333-333333333333";
  const reads = [];
  const fake = ({ changes = true, missing = false, broken = false } = {}) => ({
    async getDesignArea() {
      reads.push("area");
      if (missing)
        throw Object.assign(new Error("gone"), {
          name: "ManagedApiError",
          code: "not-found",
          status: 404,
        });
      return {
        value: {
          children: { items: [{ id: FOLDER, slot: "design-documents" }] },
          viewer: {
            administrator: false,
            sections: [{ folderId: FOLDER, changes, owners: [] }],
          },
        },
      };
    },
    async listLibrary({ folderId }) {
      reads.push(`list ${folderId}`);
      return {
        items: [
          { id: OTHER, kind: "document-design" },
          { id: WHITEPAPER, kind: "document-design" },
          { id: "not-a-design", kind: "doc" },
        ],
      };
    },
    async getPublishedDocument(id) {
      reads.push(`read ${id}`);
      if (broken && id === OTHER) throw new Error("unreadable");
      const design = id === WHITEPAPER ? "whitepaper" : "brochure";
      return {
        document: { id },
        publication: { id: `pub-${id}`, createdAt: "2026-11-19T00:00:00Z" },
        snapshot: { root: { yaml: `design: ${design}\nversion: 1.0.0\n` } },
      };
    },
  });
  assert.deepEqual(await M.documentDesignHome(fake(), "whitepaper"), {
    documentId: WHITEPAPER,
  });
  assert.deepEqual(
    reads,
    ["area", `list ${FOLDER}`, `read ${OTHER}`, `read ${WHITEPAPER}`],
    "a document that is not a design is never read",
  );
  // One unreadable design does not hide the others.
  assert.deepEqual(
    await M.documentDesignHome(fake({ broken: true }), "whitepaper"),
    { documentId: WHITEPAPER },
  );
  // A design Design does not list: its section is the place.
  assert.deepEqual(await M.documentDesignHome(fake(), "report"), {
    documentId: null,
  });
  // Someone who may not change document designs: nothing, and no listing is read.
  reads.length = 0;
  assert.equal(
    await M.documentDesignHome(fake({ changes: false }), "whitepaper"),
    null,
  );
  assert.deepEqual(reads, ["area"]);
  // No Design area yet: nothing.
  assert.equal(
    await M.documentDesignHome(fake({ missing: true }), "whitepaper"),
    null,
  );
  // The design loader and this lookup share one read of the section and its listing (kept a
  // minute per client): opening artwork editing on a paged view reads nothing again.
  const shared = fake();
  reads.length = 0;
  assert.equal(
    (await M.loadPublishedDocumentDesign(shared, "whitepaper")).publicationId,
    `pub-${WHITEPAPER}`,
  );
  const loaderReads = reads.length;
  assert.deepEqual(await M.documentDesignHome(shared, "whitepaper"), {
    documentId: WHITEPAPER,
  });
  assert.equal(reads.length, loaderReads, "the lookup reads nothing again");
  assert.deepEqual(
    reads.filter((read) => read === "area"),
    ["area"],
  );
});

test("owner 2026-10-19: a document's own decoration moves and goes by its text", async () => {
  const text = [
    "# Title",
    "",
    '::decoration{ref="design/streak-on-dark" at="top-right" size=0.6}',
    "",
    "Paragraph.",
    "::decoration{ref=design/swoosh}",
  ].join("\n");
  const first = text.indexOf("::decoration");
  const second = text.lastIndexOf("::decoration");
  // A move writes x and y after the attributes as written, rounded and clamped.
  const moved = M.movedDecorationText(text, first, { x: 0.123456, y: 2 });
  assert.equal(
    moved,
    text.replace(
      '::decoration{ref="design/streak-on-dark" at="top-right" size=0.6}',
      '::decoration{ref="design/streak-on-dark" at="top-right" size="0.6" x="0.1235" y="1.5"}',
    ),
  );
  // A second move replaces the centre.
  const again = M.movedDecorationText(moved, first, { x: 0.5, y: 0.25 });
  assert.match(again, /size="0.6" x="0.5" y="0.25"\}/);
  assert.doesNotMatch(again, /0\.1235/);
  // The written text parses with its centre on the marker.
  const { parseDocumentBody } =
    await import("../../server/managed/document-references.mjs");
  const parsed = parseDocumentBody(again);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.directives[0].attributes.x, "0.5");
  assert.deepEqual(
    M.readDecoration({ src: "design/swoosh", at: "top", x: "0.5", y: "0.25" })
      .x,
    0.5,
  );
  // A removal takes the line out, break included; the last line takes the break before it.
  assert.equal(
    M.removedDecorationText(text, first),
    text.replace(
      '::decoration{ref="design/streak-on-dark" at="top-right" size=0.6}\n',
      "",
    ),
  );
  assert.equal(
    M.removedDecorationText(text, second),
    text.replace("\n::decoration{ref=design/swoosh}", ""),
  );
  // No decoration at the offset: nothing to write.
  assert.equal(M.movedDecorationText(text, 0, { x: 0, y: 0 }), null);
  assert.equal(M.removedDecorationText(text, first + 1), null);
  // The grammar: x and y come together, within -0.5 to 1.5.
  const codes = (t) => parseDocumentBody(t).diagnostics.map((d) => d.code);
  assert.deepEqual(codes("::decoration{ref=design/swoosh x=0.5}\n"), [
    "wrong-type",
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh x=2 y=0}\n"), [
    "out-of-range",
  ]);
  assert.deepEqual(codes("::decoration{ref=design/swoosh x=-0.5 y=1.5}\n"), []);
});

test("DG-285: Reset position takes a moved document decoration back to its authored place", async () => {
  const text = [
    "# Title",
    "",
    '::decoration{ref="design/swoosh" at="bottom-left" size=0.3}',
    "",
    "::decoration{ref=design/streak-light at=top-right}",
  ].join("\n");
  const first = text.indexOf("::decoration");
  const moved = M.movedDecorationText(text, first, { x: 0.3, y: 0.7 });
  assert.match(moved, /size="0.3" x="0.3" y="0.7"\}/);
  // The position goes, every other attribute stays in its order, the rest of the text is kept.
  const reset = M.resetDecorationText(moved, first);
  assert.equal(
    reset,
    text.replace(
      '::decoration{ref="design/swoosh" at="bottom-left" size=0.3}',
      '::decoration{ref="design/swoosh" at="bottom-left" size="0.3"}',
    ),
  );
  const { parseDocumentBody } =
    await import("../../server/managed/document-references.mjs");
  assert.deepEqual(parseDocumentBody(reset).diagnostics, []);
  // Nothing to reset: a picture never moved, an offset with no decoration.
  assert.equal(M.resetDecorationText(text, first), null);
  assert.equal(
    M.resetDecorationText(text, text.lastIndexOf("::decoration")),
    null,
  );
  assert.equal(M.resetDecorationText(text, first + 1), null);
});

test("owner 2026-10-21: a design picture drawn inside a band carries its rule and can be grabbed", async () => {
  const { JSDOM } = await import("jsdom");
  const { document } = new JSDOM(
    `<!doctype html><body><div class="pagedjs_page"><div class="pagedjs_pagebox"><div class="pagedjs_area">
      <section data-print-bleed="band">
        <span data-slot="atlas-decoration" data-src="design/streak-light" data-at="top-right" data-size="0.6" data-bleed="true" data-rule="2" data-mirrored="true"></span>
        <span data-slot="atlas-decoration" data-src="design/streak-light" data-at="top-left" data-size="0.4" data-bleed="false" data-offset="17"></span>
        <h1>Opening</h1>
      </section>
    </div></div></div></body>`,
  ).window;
  M.paintPageArt(document.querySelector(".pagedjs_page"));
  const art = Array.from(document.querySelectorAll("img.atlas-band-art"));
  assert.equal(art.length, 2);
  const ruled = art.find((img) => img.getAttribute("data-at") === "top-right");
  assert.equal(ruled.getAttribute("data-rule"), "2");
  assert.equal(ruled.getAttribute("data-mirrored"), "true");
  for (const img of art)
    assert.ok(img.matches(M.EDITABLE_PICTURES), img.outerHTML);
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(`${root}/src/index.css`, "utf8");
  assert.match(
    css,
    /\[data-design-editing\]\s*\[data-print-bleed="band"\]\s*> \.atlas-band-art\[data-rule\],[^{]*{\s*pointer-events: auto;/,
  );
});

test("added and retired pieces: the live list, the art URLs and the decorations follow the tenant's state", async () => {
  const REV = "b".repeat(64);
  const REPLACED = "c".repeat(64);
  const body = {
    pieces: [
      {
        slug: "data-lines",
        revision: REPLACED,
        mediaType: "image/png",
        changedAt: "2026-10-26T10:00:00.000Z",
        canUndo: true,
      },
    ],
    layouts: {},
    added: [
      {
        slug: "night-sky",
        label: "Night Sky",
        description: "Added by an administrator.",
        family: "background",
        anchor: "top-right",
        size: 0.4,
        bleed: false,
        tone: "light",
        revision: REV,
        mediaType: "image/svg+xml",
        changedAt: "2026-10-26T10:01:00.000Z",
        canUndo: true,
      },
    ],
    retired: [
      {
        slug: "swoosh",
        label: null,
        revision: null,
        mediaType: null,
        changedAt: "2026-10-26T10:02:00.000Z",
        canUndo: true,
      },
    ],
    editable: true,
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), "/api/catalog/design");
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  M.setCatalogSession(true);
  M.setDesignArtResolver(M.designArtUrl);
  try {
    // Before the tenant's state loads, the release's pieces.
    assert.ok(M.designPiece("design/swoosh"));
    await M.designOverrides.load();
    const slugs = M.designPieces().map((piece) => piece.slug);
    assert.equal(slugs.includes("swoosh"), false);
    assert.equal(slugs.at(-1), "night-sky");
    assert.equal(slugs.length, M.DESIGN_PIECES.length);
    const added = M.designPiece("design/night-sky");
    assert.equal(added.label, "Night Sky");
    assert.equal(added.src, `/api/catalog/design-art/night-sky/${REV}.svg`);
    // A retired piece is no piece: a decoration naming it draws nothing.
    assert.equal(M.designPiece("design/swoosh"), undefined);
    assert.equal(M.decorationMarkerOf({ ref: "design/swoosh" }), null);
    assert.ok(M.decorationMarkerOf({ ref: "design/night-sky" }));
    assert.equal(M.designArtUrl("swoosh"), null);
    assert.equal(M.resolveArtSource("design/swoosh"), null);
    // The shelf's card still shows the retired piece's picture.
    assert.equal(M.designPictureUrl("swoosh"), "/icons/design/swoosh.svg");
    // Inline art (`art:` on tiles and nodes) draws the same current pictures.
    assert.equal(M.artUrl("design/swoosh"), null);
    assert.equal(
      M.artUrl("design/night-sky"),
      `/api/catalog/design-art/night-sky/${REV}.svg`,
    );
    assert.equal(
      M.artUrl("design/data-lines"),
      `/api/catalog/design-art/data-lines/${REPLACED}.png`,
    );
    assert.deepEqual(
      M.currentDesignPieces([], []).map((piece) => piece.slug),
      M.DESIGN_PIECES.map((piece) => piece.slug),
    );
  } finally {
    globalThis.fetch = realFetch;
    M.setCatalogSession(false);
    M.setDesignArtResolver(null);
  }
});

test("a decoration naming a retired piece is flagged once in the problems; an added piece's is not", async () => {
  const body = {
    pieces: [],
    layouts: {},
    added: [
      {
        slug: "night-sky",
        label: "Night Sky",
        description: "Added by an administrator.",
        family: "background",
        anchor: "top-right",
        size: 0.4,
        bleed: false,
        tone: "light",
        revision: "b".repeat(64),
        mediaType: "image/svg+xml",
        changedAt: "2026-10-26T10:01:00.000Z",
        canUndo: true,
      },
    ],
    retired: [
      {
        slug: "swoosh",
        label: null,
        revision: null,
        mediaType: null,
        changedAt: "2026-10-26T10:02:00.000Z",
        canUndo: true,
      },
    ],
    editable: true,
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  M.setCatalogSession(true);
  try {
    await M.designOverrides.load();
    const text = [
      "# Report",
      "",
      "::decoration{ref=design/swoosh}",
      "",
      "::decoration{ref=design/night-sky}",
      "",
      "::decoration{ref=design/data-lines}",
      "",
    ].join("\n");
    // The server checks against the same current pieces (`currentDesignSlugs`): it flags the
    // retired swoosh, with its scoped message, and not the added piece.
    const current = M.designPieces().map((piece) => piece.slug);
    const server = M.savedDecorationDiagnostics(text, current).map((d) => ({
      ...d,
      message: "The selected content has a validation warning.",
    }));
    assert.equal(server.length, 1);
    assert.equal(
      text.slice(server[0].range[0], server[0].range[1]),
      "design/swoosh",
    );
    // A server warning the client does not give for the saved text (here: one checked against
    // the release's pieces alone, which flags the added piece) is kept, never hidden.
    const stale = M.savedDecorationDiagnostics(text, M.DESIGN_SLUGS).map(
      (d) => ({
        ...d,
        message: "The selected content has a validation warning.",
      }),
    );
    assert.equal(
      text.slice(stale[0].range[0], stale[0].range[1]),
      "design/night-sky",
    );
    assert.equal(M.serverIssues(stale, text).length, 1);
    const other = {
      stage: "dialect",
      code: "bad-ref",
      severity: "warning",
      message: "The selected content has a validation warning.",
      range: [0, 8],
    };
    const problems = M.documentProblems(
      text,
      M.serverIssues([...server, other], text),
      false,
    );
    const decorations = problems.filter(
      (issue) => issue.range?.offset?.[0] !== 0,
    );
    assert.equal(decorations.length, 1);
    const [flag] = decorations;
    assert.equal(flag.code, "bad-ref");
    assert.equal(flag.severity, "warning");
    assert.equal(
      text.slice(flag.range.offset[0], flag.range.offset[1]),
      "design/swoosh",
    );
    assert.match(flag.message, /nothing is drawn/);
    assert.equal(flag.range.start.line, 3);
    // Any other server diagnostic stays.
    assert.ok(problems.some((issue) => issue.range?.offset?.[0] === 0));
    // An Image asset's descriptor has no body: only the server's diagnostics.
    assert.deepEqual(M.documentProblems(text, [], true), []);
  } finally {
    globalThis.fetch = realFetch;
    M.setCatalogSession(false);
  }
});

test("the document body's extensions are built again once an administrator adds or retires a piece", async () => {
  const night = {
    slug: "night-sky",
    label: "Night Sky",
    description: "Added by an administrator.",
    family: "background",
    anchor: "top-right",
    size: 0.4,
    bleed: false,
    tone: "light",
    revision: "c".repeat(64),
    mediaType: "image/svg+xml",
    changedAt: "2026-10-26T11:00:00.000Z",
    canUndo: true,
  };
  const retiredSwoosh = {
    slug: "swoosh",
    label: null,
    revision: null,
    mediaType: null,
    changedAt: "2026-10-26T11:01:00.000Z",
    canUndo: true,
  };
  let body = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) =>
    new Response(
      JSON.stringify(
        String(url).endsWith("/api/auth/csrf") ? { token: "t" } : body,
      ),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  M.setCatalogSession(true);
  const install = async (added, retired) => {
    body = { pieces: [], layouts: {}, added, retired, editable: true };
    // DG-328: the state is read again and installed when it changed (the poll's step); the
    // live writes that used to answer with it are gone.
    await M.designOverrides.refresh();
    return M.designOverrides.state.version;
  };
  const text = [
    "# Report",
    "",
    "::decoration{ref=design/night-sky}",
    "",
    "::decoration{ref=design/swoosh}",
    "",
  ].join("\n");
  const draw = (extensions) =>
    renderToStaticMarkup(
      createElement(M.DocumentationMarkdown, { text, extensions }),
    );
  try {
    const build = M.createBodyExtensions();
    const first = await install([night], [retiredSwoosh]);
    const before = draw(build(text, null, null, first));
    assert.match(before, /data-src="design\/night-sky"/);
    assert.doesNotMatch(before, /data-src="design\/swoosh"/);
    // Same text, references and pieces: the same extensions.
    assert.equal(
      build(text, null, null, first),
      build(text, null, null, first),
    );
    // The administrator undoes both: the same text now draws the swoosh and not the night sky.
    const second = await install([], []);
    assert.notEqual(second, first);
    const after = draw(build(text, null, null, second));
    assert.doesNotMatch(after, /data-src="design\/night-sky"/);
    assert.match(after, /data-src="design\/swoosh"/);
  } finally {
    globalThis.fetch = realFetch;
    M.setCatalogSession(false);
  }
});
