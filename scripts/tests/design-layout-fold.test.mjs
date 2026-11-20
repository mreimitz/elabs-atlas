/**
 * DG-328 deliverable F (owner decision 2026-11-19, "Carry them over"): a tenant's frozen DG-178
 * page layouts become its stored document designs' art zones once (server/managed/design-fold.mjs
 * `foldDesignLayouts`). These are the pure parts: a stored placement as a zone that the paged
 * view's zone reader (`zones.ts`, `zonePlacements`) paints exactly where the frozen layout put it,
 * the document design text the fold proposes, and the design state no longer listing a folded
 * design's layout. The fold through the content and review services, its marker and audit are
 * scripts/integration/hosted-design-layout-fold.test.mjs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse, stringify } from "yaml";
import {
  PLAIN_DOCUMENT_DESIGN,
  WHITEPAPER_DOCUMENT_DESIGN,
} from "../../src/themes/corporate/document-designs.mjs";
import { createDesignChangeOperations } from "../../server/managed/design-change-services.mjs";
import {
  artZoneEntries,
  foldDesignLayouts,
  foldedDocumentDesignText,
  layoutZone,
  layoutZones,
} from "../../server/managed/design-fold.mjs";
import { designLayoutProblem } from "../../server/managed/design-layouts.mjs";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";
import { requiredDesignBump } from "../../server/managed/design-versions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-design-zones-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const PAGE_ANCHORS = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-middle",
  "right-middle",
  "top",
  "bottom",
];

/**
 * How a placement list is drawn: per cover and chapter opener, each picture's art, inline CSS on
 * a page (`decorationStyle`, the position the page shows; a `behind-next` one also over a
 * figure at 0.3 of the page) and in a band (`bandArtStyle`), anchor (the marker's `data-at`),
 * exact centre (the marker's `data-x`/`data-y`, which the Design preview moves), size, bleed,
 * mirroring, flip and rule index.
 */
function drawn(placements, chapters = 6) {
  const view = (art) => ({
    art: art.art,
    style: M.decorationStyle(art),
    overFigure: M.decorationStyle(art, 0.3),
    band: M.bandArtStyle(art),
    at: art.at,
    x: art.x,
    y: art.y,
    size: art.size,
    bleed: art.bleed,
    mirrored: art.mirrored,
    flip: art.flip === true,
    rule: art.rule,
  });
  return {
    cover: M.coverPlacements(placements).map(view),
    chapters: M.chapterPlacements(chapters, placements).map((list) =>
      list.map(view),
    ),
  };
}

/** A frozen layout every case of the conversion covers (all valid stored placements). */
const FROZEN = [
  // Anchored, as the release places it.
  {
    on: "cover",
    art: "design/streak-light",
    at: "right-middle",
    size: 0.8,
    bleed: true,
  },
  // Hand-moved inside the page, mirrored every other turn.
  {
    on: "chapter",
    art: "design/data-lines",
    at: "bottom-right",
    size: 0.45,
    bleed: true,
    every: 2,
    alternate: true,
    x: 0.7125,
    y: 0.81,
  },
  // Hand-moved near the top edge (the rect's top would leave the page).
  {
    on: "cover",
    art: "design/swoosh",
    at: "top-left",
    size: 0.5,
    bleed: false,
    x: 0.3,
    y: 0.1,
  },
  // Hand-moved below the page (a centre up to 1.5 down).
  {
    on: "chapter",
    art: "design/swoosh",
    at: "bottom",
    size: 0.6,
    bleed: false,
    x: 0.5,
    y: 1.2,
  },
  // A behind-next picture moved by hand: its centre places it.
  {
    on: "cover",
    art: "design/data-lines",
    at: "behind-next",
    size: 0.35,
    bleed: false,
    x: 0.6,
    y: 0.5,
  },
  // Every page anchor, plain.
  ...PAGE_ANCHORS.map((at, index) => ({
    on: index % 2 ? "chapter" : "cover",
    art: "design/streak-light",
    at,
    size: 0.05 + index / 10,
    bleed: index % 3 === 0,
    ...(index % 2 ? { every: 1 + index, alternate: index % 4 === 1 } : {}),
  })),
];

/**
 * The positions a zone could not hold before the owner's 2026-11-19 decision ("Keep exact
 * position"): pictures hung off the left, top and right edges, the stored extremes, and
 * `behind-next` without a centre.
 */
const OFF_PAGE = [
  // Off the left edge: its left edge at -0.3.
  {
    on: "cover",
    art: "design/swoosh",
    at: "left-middle",
    size: 0.8,
    bleed: true,
    x: 0.1,
    y: 0.5,
  },
  // Off the top edge, mirrored every other turn.
  {
    on: "chapter",
    art: "design/data-lines",
    at: "top-left",
    size: 0.5,
    bleed: false,
    alternate: true,
    x: 0.3,
    y: -0.2,
  },
  // Off the right edge.
  {
    on: "chapter",
    art: "design/swoosh",
    at: "right-middle",
    size: 0.4,
    bleed: true,
    every: 2,
    x: 1.3,
    y: 0.5,
  },
  // The stored extremes: a full-width picture centred on the top-left and bottom-right limits.
  {
    on: "cover",
    art: "design/streak-light",
    at: "top-left",
    size: 1,
    bleed: false,
    x: -0.5,
    y: -0.5,
  },
  {
    on: "cover",
    art: "design/streak-light",
    at: "bottom-right",
    size: 1,
    bleed: false,
    x: 1.5,
    y: 1.5,
  },
  // Behind the next figure, without a centre, on a cover and every chapter opener.
  {
    on: "cover",
    art: "design/swoosh",
    at: "behind-next",
    size: 0.5,
    bleed: true,
  },
  {
    on: "chapter",
    art: "design/data-lines",
    at: "behind-next",
    size: 0.3,
    bleed: false,
    every: 3,
    alternate: true,
  },
];

test("DG-328 F: every frozen placement a zone can hold is drawn exactly where the frozen layout drew it", () => {
  assert.equal(
    designLayoutProblem(FROZEN),
    null,
    "the fixture is a stored layout",
  );
  const zones = layoutZones(FROZEN);
  assert.ok(zones, "every placement has a zone");
  const named = Object.fromEntries(zones.map((zone, i) => [`z${i}`, zone]));
  // The zones are a valid document design's.
  const manifest = { ...structuredClone(PLAIN_DOCUMENT_DESIGN), zones: named };
  assert.deepEqual(validateDocumentDesign(manifest), []);
  const read = M.zonePlacements(named);
  assert.equal(read.length, FROZEN.length);
  // Exactly, the centre included (`drawn` compares it).
  assert.deepEqual(drawn(read), drawn(FROZEN));
});

test("DG-328 F: a hand-moved centre reads back exactly, not one float digit off", () => {
  // Every stored centre on a 0.0125 grid, at three sizes: the zone's rect is rounded to six
  // decimals, so its centre must be too, or a third of these read back a last digit off.
  const moved = [];
  for (const size of [0.35, 0.45, 0.8])
    for (let x = -0.5; x <= 1.5; x += 0.0125)
      moved.push({
        on: "cover",
        art: "design/swoosh",
        at: "top-left",
        size,
        bleed: false,
        x: Math.round(x * 1e4) / 1e4,
        y: Math.round((1 - x) * 1e4) / 1e4,
      });
  const named = Object.fromEntries(
    layoutZones(moved).map((zone, i) => [`z${i}`, zone]),
  );
  const read = M.zonePlacements(named);
  assert.deepEqual(
    read.map(({ x, y }) => [x, y]),
    moved.map(({ x, y }) => [x, y]),
  );
});

test("DG-328 F: an anchored placement is the release's own zone shape", () => {
  assert.deepEqual(
    layoutZone(FROZEN[0]),
    WHITEPAPER_DOCUMENT_DESIGN.zones["cover-art"],
  );
  assert.deepEqual(
    layoutZone({
      on: "chapter",
      art: "design/data-lines",
      at: "bottom-right",
      size: 0.45,
      bleed: true,
      every: 2,
      alternate: true,
    }),
    WHITEPAPER_DOCUMENT_DESIGN.zones["chapter-art"],
  );
  // `alternate: false` is the page art's default: no key.
  assert.equal(
    "alternate" in
      layoutZone({ ...FROZEN[0], on: "chapter", alternate: false }),
    false,
  );
});

test("DG-328 F: a picture hung off any page edge and a behind-next one fold exactly", () => {
  assert.equal(designLayoutProblem(OFF_PAGE), null, "stored layouts");
  const zones = layoutZones(OFF_PAGE);
  assert.equal(zones.length, OFF_PAGE.length, "every placement has a zone");
  // A hung-off picture is a rect past the edge; behind-next is its own anchor.
  assert.deepEqual(zones[0], {
    content: { art: "swoosh" },
    on: "cover",
    anchor: "left-middle",
    rect: { x: -0.3, y: 0.1, w: 0.8, h: 0.8 },
    bleed: true,
  });
  assert.deepEqual(zones[1].rect, { x: 0.05, y: -0.45, w: 0.5, h: 0.5 });
  assert.deepEqual(zones[3].rect, { x: -1, y: -1, w: 1, h: 1 });
  assert.deepEqual(zones[4].rect, { x: 1, y: 1, w: 1, h: 1 });
  assert.deepEqual(zones[5], {
    content: { art: "swoosh" },
    on: "cover",
    anchor: "behind-next",
    size: 0.5,
    bleed: true,
  });
  // They are a valid document design's zones, read back and drawn as the frozen layout drew them.
  const named = Object.fromEntries(zones.map((zone, i) => [`z${i}`, zone]));
  const manifest = { ...structuredClone(PLAIN_DOCUMENT_DESIGN), zones: named };
  assert.deepEqual(validateDocumentDesign(manifest), []);
  const read = M.zonePlacements(named);
  assert.equal(read.length, OFF_PAGE.length);
  assert.deepEqual(drawn(read), drawn(OFF_PAGE));
  // Its page markers, which the page handler reads back (`readDecoration`), match too.
  const markers = (placements) =>
    M.coverPlacements(placements).map((art) =>
      M.readDecoration(
        Object.fromEntries(
          Object.entries(M.decorationMarker(art)).map(([name, value]) => [
            name.replace(/^data-/, ""),
            value,
          ]),
        ),
      ),
    );
  const frozenMarkers = markers(
    OFF_PAGE.map((rule) => ({ ...rule, art: "design/swoosh" })),
  );
  assert.ok(frozenMarkers.every((marker) => marker !== null));
  assert.deepEqual(
    markers(read.map((rule) => ({ ...rule, art: "design/swoosh" }))),
    frozenMarkers,
  );
  assert.deepEqual(layoutZones([]), []);
});

test("DG-328 F: a picture of an added piece whose name starts with a digit folds exactly", () => {
  // An administrator added "3D wave": its piece slug is `3d-wave` (design-change-services.mjs).
  const added = [
    {
      on: "cover",
      art: "design/3d-wave",
      at: "top-right",
      size: 0.4,
      bleed: false,
    },
    {
      on: "chapter",
      art: "design/3d-wave",
      at: "bottom-left",
      size: 0.3,
      bleed: true,
      every: 2,
      x: 0.2,
      y: 0.85,
    },
  ];
  assert.equal(designLayoutProblem(added, ["3d-wave"]), null, "stored layout");
  const zones = layoutZones(added);
  assert.deepEqual(zones[0], {
    content: { art: "3d-wave" },
    on: "cover",
    anchor: "top-right",
    size: 0.4,
    bleed: false,
  });
  assert.deepEqual(zones[1].content, { art: "3d-wave" });
  const named = Object.fromEntries(zones.map((zone, i) => [`z${i}`, zone]));
  const manifest = { ...structuredClone(PLAIN_DOCUMENT_DESIGN), zones: named };
  assert.deepEqual(validateDocumentDesign(manifest), []);
  const read = M.zonePlacements(named);
  assert.deepEqual(
    read.map((rule) => rule.art),
    ["design/3d-wave", "design/3d-wave"],
  );
  assert.deepEqual(drawn(read), drawn(added));
  // The text the fold proposes for Plain is a valid document design too.
  const text = foldedDocumentDesignText(
    stringify(PLAIN_DOCUMENT_DESIGN),
    zones,
  );
  assert.deepEqual(validateDocumentDesign(parse(text)), []);
});

const whitepaperText = () =>
  `# The whitepaper look.\n${stringify(WHITEPAPER_DOCUMENT_DESIGN)}`;

test("DG-328 F: the folded text replaces the art zones, keeps the rest, and steps the version", () => {
  const frozen = [
    { ...FROZEN[2] },
    {
      on: "chapter",
      art: "design/data-lines",
      at: "top-right",
      size: 0.3,
      bleed: false,
      every: 3,
    },
    { ...FROZEN[3] },
  ];
  const text = foldedDocumentDesignText(whitepaperText(), layoutZones(frozen));
  assert.ok(text.startsWith("# The whitepaper look.\n"), "comments stay");
  const next = parse(text);
  // The logo zone stays first; the art zones follow in the layout's order, reusing the names
  // of the art zones on the same pages, then new ones.
  assert.deepEqual(Object.keys(next.zones), [
    "cover-logo",
    "cover-art",
    "chapter-art",
    "chapter-art-2",
  ]);
  assert.deepEqual(
    next.zones["cover-logo"],
    WHITEPAPER_DOCUMENT_DESIGN.zones["cover-logo"],
  );
  assert.deepEqual(
    artZoneEntries(next).map(([, zone]) => zone),
    layoutZones(frozen),
  );
  assert.deepEqual(drawn(M.zonePlacements(next.zones)), drawn(frozen));
  // Everything else is the published design's; nothing removed, so one minor up.
  const { zones: _a, version: _b, ...rest } = next;
  const { zones: _c, version: _d, ...before } = WHITEPAPER_DOCUMENT_DESIGN;
  assert.deepEqual(rest, before);
  assert.equal(next.version, "1.1.0");
  assert.deepEqual(validateDocumentDesign(next), []);
  const bump = requiredDesignBump(
    "document-design",
    WHITEPAPER_DOCUMENT_DESIGN,
    next,
  );
  assert.equal(bump.bump, "patch", "no major step required");
});

test("DG-328 F: a replaced art zone keeps its comments", () => {
  const commented = whitepaperText()
    .replace("  cover-art:\n", "  # The cover streak.\n  cover-art:\n")
    .replace(
      "    on: cover\n    anchor: right-middle\n",
      "    on: cover # opener only\n    anchor: right-middle\n",
    )
    .replace(
      "  chapter-art:\n    content:\n",
      "  chapter-art:\n    # Lines behind every other chapter.\n    content:\n",
    );
  assert.notEqual(commented, whitepaperText(), "the fixture has the comments");
  const frozen = [
    { ...FROZEN[2] },
    {
      on: "chapter",
      art: "design/data-lines",
      at: "top-right",
      size: 0.3,
      bleed: false,
      every: 3,
    },
  ];
  const text = foldedDocumentDesignText(commented, layoutZones(frozen));
  assert.match(text, /\n {2}# The cover streak\.\n {2}cover-art:\n/);
  assert.match(text, /\n {4}on: cover # opener only\n/);
  assert.match(
    text,
    /\n {2}chapter-art:\n {4}# Lines behind every other chapter\.\n {4}content:\n/,
  );
  // The zones are exactly the layout's, as without the comments.
  const next = parse(text);
  assert.deepEqual(
    artZoneEntries(next),
    artZoneEntries(
      parse(foldedDocumentDesignText(whitepaperText(), layoutZones(frozen))),
    ),
  );
  assert.deepEqual(
    artZoneEntries(next).map(([, zone]) => zone),
    layoutZones(frozen),
  );
  assert.deepEqual(validateDocumentDesign(next), []);
});

test("DG-328 F: a layout that drops an art zone is a major step; one the design holds is nothing", () => {
  // Only a cover picture: the chapter art zone is gone.
  const coverOnly = foldedDocumentDesignText(
    whitepaperText(),
    layoutZones([FROZEN[0]]),
  );
  const next = parse(coverOnly);
  assert.deepEqual(Object.keys(next.zones), ["cover-logo", "cover-art"]);
  assert.equal(next.version, "2.0.0");
  assert.deepEqual(validateDocumentDesign(next), []);
  assert.equal(
    requiredDesignBump("document-design", WHITEPAPER_DOCUMENT_DESIGN, next)
      .bump,
    "major",
  );
  // An empty layout (every picture removed) leaves the logo only.
  assert.deepEqual(
    Object.keys(parse(foldedDocumentDesignText(whitepaperText(), [])).zones),
    ["cover-logo"],
  );
  // The release's own placements, as a stored layout: the design already holds them.
  const release = M.zonePlacements(WHITEPAPER_DOCUMENT_DESIGN.zones);
  assert.equal(designLayoutProblem(release), null);
  assert.equal(
    foldedDocumentDesignText(whitepaperText(), layoutZones(release)),
    null,
  );
  // Idempotent: the folded text folded again is nothing.
  assert.equal(
    foldedDocumentDesignText(coverOnly, layoutZones([FROZEN[0]])),
    null,
  );
  // Plain has no art zone: a layout adds them after the logo; an empty one is nothing.
  const plain = `${stringify(PLAIN_DOCUMENT_DESIGN)}`;
  assert.equal(foldedDocumentDesignText(plain, []), null);
  const added = parse(
    foldedDocumentDesignText(plain, layoutZones([FROZEN[1], FROZEN[0]])),
  );
  assert.deepEqual(Object.keys(added.zones), [
    "cover-logo",
    "chapter-art",
    "cover-art",
  ]);
  assert.equal(added.version, "1.1.0");
  // Not a document design: refused.
  assert.throws(
    () => foldedDocumentDesignText("theme: corporate\nversion: 1.0.0\n", []),
    { code: "invalid-content" },
  );
});

test("DG-328 F: the design state stops listing a design's frozen layout once it is folded", async () => {
  const layout = [FROZEN[0]];
  const rows = [
    {
      id: "r1",
      designId: "whitepaper",
      placements: layout,
      undoes: null,
      actorId: "a",
      createdAt: "2026-10-26T10:00:00.000Z",
    },
    {
      id: "r2",
      designId: "plain",
      placements: layout,
      undoes: null,
      actorId: "a",
      createdAt: "2026-10-26T10:00:00.000Z",
    },
  ];
  let settled = new Map();
  const tx = {
    designChanges: {
      generation: async () => `g${settled.size}`,
      fold: async () => null,
      piecesAndArtRows: async () => ({ pieces: [], art: [] }),
      layoutRows: async () => rows,
      layoutFolds: async () => settled,
    },
  };
  const operations = createDesignChangeOperations({
    store: { read: (step) => step(tx) },
    tenantId: "00000000-0000-4000-8000-000000000001",
    context: { authenticate: async () => {} },
  });
  const actor = { id: "anyone" };
  const before = await operations.readDesign({ actor });
  assert.deepEqual(Object.keys(before.state.layouts).sort(), [
    "plain",
    "whitepaper",
  ]);
  settled = new Map([["whitepaper", { outcome: "folded" }]]);
  const after = await operations.readDesign({
    actor,
    ifNoneMatch: before.etag,
  });
  assert.deepEqual(Object.keys(after.state.layouts), ["plain"]);
  assert.notEqual(after.etag, before.etag);
});

test("DG-328 F: one design that cannot fold stops no other; it is logged by name and stays unmarked", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001";
  const now = 1_800_000_000_000;
  const actor = {
    id: "00000000-0000-4000-8000-0000000000a1",
    objectId: "00000000-0000-4000-8000-0000000000b1",
    tenantId,
    eligible: true,
    complete: true,
    identityVersion: "v1",
    groupIds: [],
    verifiedAt: now - 1000,
    expiresAt: now + 60_000,
  };
  // Whitepaper (first) has a frozen layout but its published text cannot take it (a version
  // the fold cannot step: invalid-content); Plain (second) already holds its empty layout.
  const rows = [
    { id: "r1", designId: "whitepaper", placements: [FROZEN[0], FROZEN[1]] },
    { id: "r2", designId: "plain", placements: [] },
  ];
  const texts = {
    whitepaper: whitepaperText().replace("version: 1.0.0", "version: draft"),
    plain: stringify(PLAIN_DOCUMENT_DESIGN),
  };
  assert.notEqual(texts.whitepaper, whitepaperText(), "the fixture breaks it");
  const recorded = [];
  const audits = [];
  const tx = {
    subjects: {
      get: async (id) => ({
        id,
        tenantId,
        objectId: actor.objectId,
        suspendedAt: null,
        atlasAdministrator: true,
      }),
    },
    designChanges: {
      layoutRows: async () => rows,
      layoutFolds: async () => new Map(),
      pieceRows: async () => [],
      layoutFoldTargets: async () =>
        ["whitepaper", "plain"].map((design) => ({
          documentId: `doc-${design}`,
          publicationId: `pub-${design}`,
          revisionId: `rev-${design}`,
          text: texts[design],
          firstText: texts[design],
        })),
      foldProposalDecided: async () => false,
      recordLayoutFold: async (marker) => {
        recorded.push(marker);
        return true;
      },
    },
    documents: {
      get: async (id) => ({
        id,
        headRevisionId: id.replace("doc-", "rev-"),
        publicationId: id.replace("doc-", "pub-"),
      }),
    },
    revisions: { get: async (id) => ({ id, actorId: actor.id }) },
    designRecords: {
      revisionTexts: async ([id]) =>
        new Map([[id, texts[id.replace("rev-", "")]]]),
    },
    audit: { append: async (entry) => audits.push(entry) },
  };
  const logs = [];
  const { results } = await foldDesignLayouts({
    store: { read: (step) => step(tx), transaction: (step) => step(tx) },
    tenantId,
    actor,
    clock: () => now,
    logger: (entry) => logs.push(entry),
    context: { authenticate: async () => ({ now }) },
  });
  assert.deepEqual(results, { whitepaper: "failed", plain: "nothing" });
  // Only Plain is marked; Whitepaper stays unmarked, so the next starter run tries it again.
  assert.deepEqual(
    recorded.map(({ designId, outcome }) => [designId, outcome]),
    [["plain", "nothing"]],
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0].details.designId, "plain");
  assert.deepEqual(
    logs.map(({ event, design, code, result }) => ({
      event,
      design,
      ...(code ? { code } : {}),
      ...(result ? { result } : {}),
    })),
    [
      {
        event: "design-layout-fold-failed",
        design: "whitepaper",
        code: "invalid-content",
      },
      { event: "design-layout-fold", design: "plain", result: "nothing" },
    ],
  );
});
