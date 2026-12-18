/**
 * DG-328 D1: a published document design's art zones reach the paged view and the PDF.
 *
 * - The conversion (`designs/zones.ts` `zonePlacements`) from zones to the placement rules the
 *   page art paints: cover, chapter, `every`, `alternate`, `flip`, `bleed`, anchored and rect.
 * - Parity: for each shipped corporate document design (plain, whitepaper) the rules its zones
 *   give are exactly the rules the old path drew for a tenant with no DG-178 layout change (the
 *   code family's placements), down to the cover's markup and the chapter openers' markers.
 * - The loader (`loadPublishedDocumentDesign`) reads only publications: a draft's zone change is
 *   never used, the published version is, and a pin picks its version exactly.
 * - `designPlacementsOf`: the published zones first, the frozen DG-178 layout only without them.
 *
 * The print path itself (`print-document.tsx`) lays out in a browser: the walk steps
 * `whitepaperWalk`, `designChangesWalk` and `templatePreviewWalk` reach it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { stringify } from "yaml";
import {
  PLAIN_DOCUMENT_DESIGN,
  SHIPPED_DOCUMENT_DESIGNS,
  WHITEPAPER_DOCUMENT_DESIGN,
} from "../../src/themes/corporate/document-designs.mjs";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-design-zones-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const clone = (value) => JSON.parse(JSON.stringify(value));
const art = (slug, extra = {}) => ({
  content: { art: slug },
  ...extra,
});

/** The chapter openers' markers `insertChapterArt` writes for `placements`, as HTML. */
function chapterMarkup(placements, chapters = 6) {
  const { document } = new JSDOM("<!doctype html><body></body>").window;
  const body = document.createElement("div");
  body.setAttribute("data-slot", "document-print-body");
  for (let i = 0; i < chapters; i += 1) {
    const heading = document.createElement("h1");
    heading.setAttribute("data-print-heading", "");
    heading.textContent = `Chapter ${i + 1}`;
    body.append(heading);
    const sub = document.createElement("h2");
    sub.setAttribute("data-print-heading", "");
    sub.textContent = `Section ${i + 1}`;
    body.append(sub);
  }
  document.body.append(body);
  M.insertChapterArt(document.body, placements);
  return document.body.innerHTML;
}

const cover = () =>
  M.coverFields({
    frontMatter: { title: "Parity", customer: "Customer", type: "Whitepaper" },
    name: "Parity",
    exportDate: new Date("2026-11-19T12:00:00Z"),
    timeZone: "UTC",
  });

// ── Parity with the old path ────────────────────────────────────────────────

test("parity: each shipped document design's zones give exactly the code family's placements", () => {
  assert.equal(SHIPPED_DOCUMENT_DESIGNS.length, 2);
  for (const stored of SHIPPED_DOCUMENT_DESIGNS) {
    // The seeded design is a valid document design, as the server stores it.
    assert.deepEqual(validateDocumentDesign(clone(stored)), [], stored.design);
    const family = M.documentDesign(stored.design);
    assert.equal(family.id, stored.design);
    // Strict: same rules, same order (each rule's index is its `data-rule`), no extra keys.
    assert.deepStrictEqual(
      M.zonePlacements(stored.zones),
      family.placements.map((rule) => ({ ...rule })),
      stored.design,
    );
  }
  assert.deepStrictEqual(M.zonePlacements(PLAIN_DOCUMENT_DESIGN.zones), []);
  assert.equal(M.zonePlacements(WHITEPAPER_DOCUMENT_DESIGN.zones).length, 2);
});

test("parity: the resolved placements, the cover's markup and the chapter markers are unchanged for a tenant with no DG-178 layout", () => {
  // No tenant state loaded: no frozen layout, as on a tenant that never changed one.
  assert.deepEqual(M.designOverrides.state.layouts, {});
  for (const stored of SHIPPED_DOCUMENT_DESIGNS) {
    const family = M.documentDesign(stored.design);
    const before = M.designPlacementsOf(family.id, family.placements);
    const after = M.designPlacementsOf(
      family.id,
      family.placements,
      M.zonePlacements(clone(stored).zones),
    );
    assert.deepStrictEqual(
      after.map((rule) => ({ ...rule })),
      before.map((rule) => ({ ...rule })),
      stored.design,
    );
    // What the pages are drawn from: the cover component's markup and the openers' markers.
    assert.equal(
      renderToStaticMarkup(
        h(family.Cover, { fields: cover(), placements: after }),
      ),
      renderToStaticMarkup(
        h(family.Cover, { fields: cover(), placements: before }),
      ),
      stored.design,
    );
    assert.equal(chapterMarkup(after), chapterMarkup(before), stored.design);
  }
  // The whitepaper's markers are really there (the comparison is not of two empty pages).
  const whitepaper = M.zonePlacements(WHITEPAPER_DOCUMENT_DESIGN.zones);
  const markup = chapterMarkup(whitepaper);
  assert.equal(markup.match(/data-src="design\/data-lines"/g)?.length, 3);
  assert.match(
    renderToStaticMarkup(
      h(M.documentDesign("whitepaper").Cover, {
        fields: cover(),
        placements: whitepaper,
      }),
    ),
    /data-src="design\/streak-light" data-at="right-middle" data-size="0\.8" data-bleed="true" data-rule="0"/,
  );
});

// ── The conversion ──────────────────────────────────────────────────────────

test("zones: an anchored cover zone keeps its anchor, size and bleed; defaults are 0.5 and inside the margins", () => {
  assert.deepStrictEqual(
    M.zonePlacement(
      art("swoosh", {
        on: "cover",
        anchor: "top-right",
        size: 0.3,
        bleed: true,
      }),
    ),
    {
      on: "cover",
      art: "design/swoosh",
      at: "top-right",
      size: 0.3,
      bleed: true,
    },
  );
  assert.deepStrictEqual(
    M.zonePlacement(art("swoosh", { on: "cover", anchor: "bottom-left" })),
    {
      on: "cover",
      art: "design/swoosh",
      at: "bottom-left",
      size: M.ZONE_DEFAULT_SIZE,
      bleed: false,
    },
  );
  assert.equal(M.ZONE_DEFAULT_SIZE, 0.5);
  // A bleeding anchored picture runs to the page edge; one inside the margins does not.
  assert.equal(
    M.decorationStyle({ at: "top-right", size: 0.3, bleed: true }).right,
    "0%",
  );
  assert.notEqual(
    M.decorationStyle({ at: "top-right", size: 0.3, bleed: false }).right,
    "0%",
  );
});

test("zones: a chapter zone with every and alternate places art on every n-th opener, swapping sides", () => {
  const rules = M.zonePlacements({
    lines: art("data-lines", {
      on: "chapter",
      anchor: "bottom-left",
      size: 0.4,
      every: 3,
      alternate: true,
    }),
  });
  assert.deepStrictEqual(rules, [
    {
      on: "chapter",
      art: "design/data-lines",
      at: "bottom-left",
      size: 0.4,
      bleed: false,
      every: 3,
      alternate: true,
    },
  ]);
  const placed = M.chapterPlacements(7, rules);
  assert.deepEqual(
    placed.map((list) => list.map((one) => one.at)),
    [["bottom-left"], [], [], ["bottom-right"], [], [], ["bottom-left"]],
  );
});

test("zones: flip mirrors the picture through the marker and both placement styles", () => {
  const [rule] = M.zonePlacements({
    streak: art("streak-light", {
      on: "cover",
      anchor: "right-middle",
      size: 0.8,
      bleed: true,
      flip: true,
    }),
  });
  assert.equal(rule.flip, true);
  const [placed] = M.coverPlacements([rule]);
  assert.equal(placed.flip, true);
  const marker = M.decorationMarker(placed);
  assert.equal(marker["data-flip"], "true");
  const read = M.readDecoration({
    src: marker["data-src"],
    at: marker["data-at"],
    size: marker["data-size"],
    bleed: marker["data-bleed"],
    flip: marker["data-flip"],
  });
  assert.equal(read.flip, true);
  assert.equal(
    M.decorationStyle(read).transform,
    "translateY(-50%) scaleX(-1)",
  );
  assert.equal(M.bandArtStyle(read).transform, "translateY(-50%) scaleX(-1)");
  // Without flip nothing changes: no key, no marker attribute, the anchor's own transform.
  const [plain] = M.coverPlacements(
    M.zonePlacements({
      streak: art("streak-light", { on: "cover", anchor: "top-left" }),
    }),
  );
  assert.equal("flip" in plain, false);
  assert.equal("data-flip" in M.decorationMarker(plain), false);
  assert.equal(
    "transform" in
      M.decorationStyle({ at: "top-left", size: 0.5, bleed: false }),
    false,
  );
  assert.equal(
    M.decorationStyle({ at: "top-left", size: 0.5, bleed: false, flip: true })
      .transform,
    "scaleX(-1)",
  );
});

test("zones: a rect places the picture by its centre at the rect's width; its anchor names the mirrored side", () => {
  assert.deepStrictEqual(
    M.zonePlacement(
      art("streak-light", {
        on: "cover",
        rect: { x: 0.5, y: 0.25, w: 0.4, h: 0.1 },
      }),
    ),
    {
      on: "cover",
      art: "design/streak-light",
      at: "top-left",
      size: 0.4,
      bleed: false,
      x: 0.7,
      y: 0.3,
    },
  );
  const rules = M.zonePlacements({
    lines: art("data-lines", {
      on: "chapter",
      rect: { x: 0.6, y: 0.8, w: 0.3, h: 0.1 },
      anchor: "bottom-right",
      alternate: true,
    }),
  });
  assert.equal(rules[0].at, "bottom-right");
  const placed = M.chapterPlacements(2, rules);
  assert.deepEqual(
    placed.map(([one]) => ({ at: one.at, x: one.x, y: one.y })),
    [
      { at: "bottom-right", x: 0.75, y: 0.85 },
      { at: "bottom-left", x: 0.25, y: 0.85 },
    ],
  );
  // A rect is drawn at its centre: the same style a DG-178 hand-moved picture gets.
  assert.deepEqual(M.decorationStyle(placed[0][0]), {
    left: "75%",
    top: "85%",
    width: "30%",
    transform: "translate(-50%, -50%)",
  });
  // A rect's width is kept within the page art's sizes.
  assert.equal(
    M.zonePlacement(
      art("swoosh", { on: "cover", rect: { x: 0, y: 0, w: 0.01, h: 0.01 } }),
    ).size,
    0.05,
  );
});

test("zones: behind-next sits behind the next figure across the page; a rect off the page edge is drawn there (DG-328 F)", () => {
  const behind = M.zonePlacement(
    art("swoosh", {
      on: "cover",
      anchor: "behind-next",
      size: 0.4,
      bleed: true,
    }),
  );
  assert.deepStrictEqual(behind, {
    on: "cover",
    art: "design/swoosh",
    at: "behind-next",
    size: 0.4,
    bleed: true,
  });
  // On a page: the full width at the next figure's centre (the page middle without one).
  assert.deepEqual(M.decorationStyle(behind, 0.3), {
    top: "30%",
    left: "0%",
    width: "100%",
    transform: "translateY(-50%)",
  });
  assert.equal(M.decorationStyle(behind).top, "50%");
  assert.equal(M.decorationMarker(behind)["data-at"], "behind-next");
  // A rect hung off the left and top edges: its centre is off the page too, and drawn there.
  const off = M.zonePlacement(
    art("swoosh", {
      on: "cover",
      anchor: "left-middle",
      rect: { x: -0.3, y: -0.45, w: 0.8, h: 0.5 },
    }),
  );
  assert.equal(off.at, "left-middle");
  assert.ok(Math.abs(off.x - 0.1) < 1e-12 && Math.abs(off.y + 0.2) < 1e-12);
  assert.deepEqual(M.decorationStyle(off), {
    left: "10%",
    top: "-20%",
    width: "80%",
    transform: "translate(-50%, -50%)",
  });
});

test("zones: center and full sit at the page centre; full spans the page width", () => {
  assert.deepStrictEqual(
    M.zonePlacement(
      art("swoosh", { on: "cover", anchor: "center", size: 0.6 }),
    ),
    {
      on: "cover",
      art: "design/swoosh",
      at: "top",
      size: 0.6,
      bleed: false,
      x: 0.5,
      y: 0.5,
    },
  );
  assert.deepStrictEqual(
    M.zonePlacement(art("swoosh", { on: "cover", anchor: "full", size: 0.3 })),
    {
      on: "cover",
      art: "design/swoosh",
      at: "top",
      size: 1,
      bleed: false,
      x: 0.5,
      y: 0.5,
    },
  );
});

test("zones: unresolved logo, text and layout zones place no art; every-page art keeps order", () => {
  const rules = M.zonePlacements({
    "cover-logo": {
      content: { logo: "primary" },
      on: "cover",
      anchor: "top-left",
    },
    footer: { content: { text: "page-number" }, on: "every", anchor: "bottom" },
    wash: art("swoosh", { on: "every", anchor: "top-right" }),
    slide: art("swoosh", { on: "layout:title", anchor: "top-right" }),
    bad: art("../x", { on: "cover", anchor: "top-right" }),
    nowhere: art("swoosh", { on: "cover" }),
    second: art("data-lines", { on: "chapter", anchor: "bottom-right" }),
    first: art("streak-light", { on: "cover", anchor: "right-middle" }),
  });
  assert.deepEqual(
    rules.map((rule) => rule.art),
    ["design/swoosh", "design/data-lines", "design/streak-light"],
  );
  assert.deepEqual(M.zonePlacements(undefined), []);
  assert.deepEqual(M.zonePlacements(["not", "zones"]), []);
});

// ── The loader: publications only ───────────────────────────────────────────

const FOLDER = "11111111-1111-4111-8111-111111111111";

/**
 * A client with the Design area's Document designs: each design `{ id, name, publications:
 * [{ id, manifest, createdAt }], draft }`, the last publication the current one. Every call is
 * logged; `getDocument` (the author's draft read) throws if it is ever called.
 */
function fakeClient(designs, { area = true } = {}) {
  const calls = [];
  const publication = (design, one) => ({
    id: one.id,
    documentId: design.id,
    number: design.publications.indexOf(one) + 1,
    createdAt: one.createdAt,
    kind: "document-design",
  });
  const snapshotOf = (one) => ({ root: { yaml: stringify(one.manifest) } });
  return {
    calls,
    getDocument: async () => {
      calls.push("getDocument");
      throw new Error("the loader must never read a draft");
    },
    getDesignArea: async () => {
      calls.push("getDesignArea");
      if (!area) throw new M.ManagedApiError(404, "not-found", "Not found");
      return {
        value: {
          children: {
            items: [
              { id: "themes", slot: "design-themes" },
              { id: FOLDER, slot: "design-documents" },
            ],
            nextCursor: null,
          },
        },
      };
    },
    listLibrary: async ({ folderId }) => {
      calls.push(`listLibrary:${folderId}`);
      assert.equal(folderId, FOLDER);
      return {
        items: designs.map((design) => ({
          id: design.id,
          kind: "document-design",
        })),
        nextCursor: null,
      };
    },
    getPublishedDocument: async (id) => {
      calls.push(`getPublishedDocument:${id}`);
      const design = designs.find((one) => one.id === id);
      const current = design.publications.at(-1);
      return {
        document: { id },
        publication: publication(design, current),
        snapshot: snapshotOf(current),
      };
    },
    listPublications: async (id) => {
      calls.push(`listPublications:${id}`);
      const design = designs.find((one) => one.id === id);
      return {
        items: design.publications.map((one) => publication(design, one)),
        nextCursor: null,
      };
    },
    getPublicationSnapshot: async (id) => {
      calls.push(`getPublicationSnapshot:${id}`);
      for (const design of designs)
        for (const one of design.publications)
          if (one.id === id)
            return {
              publication: publication(design, one),
              snapshot: snapshotOf(one),
            };
      throw new Error(`no publication ${id}`);
    },
  };
}

const whitepaperAt = (version, coverAnchor) => {
  const manifest = clone(WHITEPAPER_DOCUMENT_DESIGN);
  manifest.version = version;
  manifest.zones["cover-art"].anchor = coverAnchor;
  return manifest;
};

test("loader: the published version's zones are used; a draft's moved cover art is not", async () => {
  // The draft moved the cover art to the top left; it is not approved.
  const draft = whitepaperAt("1.1.0", "top-left");
  const designs = [
    {
      id: "doc-plain",
      publications: [
        {
          id: "pub-plain-1",
          manifest: clone(PLAIN_DOCUMENT_DESIGN),
          createdAt: "2026-11-08T00:00:00Z",
        },
      ],
      draft: null,
    },
    {
      id: "doc-whitepaper",
      publications: [
        {
          id: "pub-wp-1",
          manifest: clone(WHITEPAPER_DOCUMENT_DESIGN),
          createdAt: "2026-11-08T00:00:00Z",
        },
      ],
      draft,
    },
  ];
  const client = fakeClient(designs);
  const design = await M.loadPublishedDocumentDesign(client, "whitepaper");
  assert.equal(design.version, "1.0.0");
  assert.equal(design.publicationId, "pub-wp-1");
  assert.equal(design.placements[0].at, "right-middle");
  assert.deepStrictEqual(
    design.placements,
    M.zonePlacements(WHITEPAPER_DOCUMENT_DESIGN.zones),
  );
  assert.notDeepEqual(design.placements, M.zonePlacements(draft.zones));
  assert.equal(client.calls.includes("getDocument"), false);
  assert.ok(client.calls.every((call) => !call.startsWith("listPublications")));

  // The draft is approved: version 1.1.0 is published. A fresh read draws it.
  designs[1].publications.push({
    id: "pub-wp-2",
    manifest: draft,
    createdAt: "2026-11-19T00:00:00Z",
  });
  const approved = await M.loadPublishedDocumentDesign(
    fakeClient(designs),
    "whitepaper",
  );
  assert.equal(approved.version, "1.1.0");
  assert.equal(approved.placements[0].at, "top-left");
  // The same client keeps its answer for a minute (as the tenant default is kept).
  const again = await M.loadPublishedDocumentDesign(client, "whitepaper");
  assert.equal(again, design);
  // The plain design has no art zones.
  assert.deepEqual(
    (await M.loadPublishedDocumentDesign(client, "plain")).placements,
    [],
  );
});

test("loader: a pinned design-version picks that version exactly, else none", async () => {
  const designs = [
    {
      id: "doc-whitepaper",
      publications: [
        {
          id: "pub-wp-1",
          manifest: whitepaperAt("1.0.0", "right-middle"),
          createdAt: "2026-11-08T00:00:00Z",
        },
        {
          id: "pub-wp-2",
          manifest: whitepaperAt("1.1.0", "top-left"),
          createdAt: "2026-11-19T00:00:00Z",
        },
      ],
    },
  ];
  const client = fakeClient(designs);
  const pinned = await M.loadPublishedDocumentDesign(
    client,
    "whitepaper",
    "1.0.0",
  );
  assert.equal(pinned.publicationId, "pub-wp-1");
  assert.equal(pinned.placements[0].at, "right-middle");
  assert.equal(
    await M.loadPublishedDocumentDesign(client, "whitepaper", "2.0.0"),
    null,
  );
  assert.equal(
    (await M.loadPublishedDocumentDesign(client, "whitepaper")).version,
    "1.1.0",
  );
  assert.equal(client.calls.includes("getDocument"), false);
});

test("loader: no Design area, or no design of that name, is no stored design; a failed read is not kept", async () => {
  assert.equal(
    await M.loadPublishedDocumentDesign(
      fakeClient([], { area: false }),
      "plain",
    ),
    null,
  );
  assert.equal(
    await M.loadPublishedDocumentDesign(
      fakeClient([
        {
          id: "doc-plain",
          publications: [
            {
              id: "p1",
              manifest: clone(PLAIN_DOCUMENT_DESIGN),
              createdAt: "2026-11-08T00:00:00Z",
            },
          ],
        },
      ]),
      "whitepaper",
    ),
    null,
  );
  const client = fakeClient([
    {
      id: "doc-whitepaper",
      publications: [
        {
          id: "p1",
          manifest: clone(WHITEPAPER_DOCUMENT_DESIGN),
          createdAt: "2026-11-08T00:00:00Z",
        },
      ],
    },
  ]);
  const real = client.getDesignArea;
  client.getDesignArea = async () => {
    throw new M.ManagedApiError(503, "unavailable", "Unavailable");
  };
  await assert.rejects(M.loadPublishedDocumentDesign(client, "whitepaper"));
  client.getDesignArea = real;
  assert.equal(
    (await M.loadPublishedDocumentDesign(client, "whitepaper")).version,
    "1.0.0",
  );
});

test("loader: a design read from a listing already held expires with that listing, never more than a minute after it was read (review D2-2)", async (t) => {
  // The clock is the test's: the section and the loader each keep a read for a minute.
  const T0 = Date.parse("2026-11-20T09:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const designs = [
    {
      id: "doc-whitepaper",
      publications: [
        {
          id: "pub-wp-1",
          manifest: whitepaperAt("1.0.0", "right-middle"),
          createdAt: "2026-11-08T00:00:00Z",
        },
      ],
    },
  ];
  const client = fakeClient(designs);
  // t0: the paged view's design link reads the section and its listing.
  const section = await M.readDocumentDesignsSection(client);
  await section.designs();
  // t0 + 59 s: the first design read reuses that listing.
  t.mock.timers.setTime(T0 + 59_000);
  const first = await M.loadPublishedDocumentDesign(client, "whitepaper");
  assert.equal(first.version, "1.0.0");
  assert.equal(
    client.calls.filter((call) => call.startsWith("listLibrary")).length,
    1,
    "the held listing is reused",
  );
  // The next version is approved.
  designs[0].publications.push({
    id: "pub-wp-2",
    manifest: whitepaperAt("1.1.0", "top-left"),
    createdAt: "2026-11-20T09:00:30Z",
  });
  // Still within the listing's minute: the held answer.
  t.mock.timers.setTime(T0 + 59_999);
  assert.equal(
    await M.loadPublishedDocumentDesign(client, "whitepaper"),
    first,
  );
  // A minute after the listing was read (not after the design read): the approved version.
  t.mock.timers.setTime(T0 + 60_000);
  const next = await M.loadPublishedDocumentDesign(client, "whitepaper");
  assert.equal(next.version, "1.1.0");
  assert.equal(next.placements[0].at, "top-left");
  // A design read on a fresh listing is still kept for its minute.
  t.mock.timers.setTime(T0 + 119_999);
  assert.equal(await M.loadPublishedDocumentDesign(client, "whitepaper"), next);
});

// ── designPlacementsOf: a listed frozen layout, then the published zones ─────

test("designPlacementsOf: a frozen DG-178 layout the server still lists wins (DG-328 F); once folded, the published zones decide, an empty list too", async () => {
  const frozen = [
    {
      on: "cover",
      art: "design/swoosh",
      at: "top-left",
      size: 0.3,
      bleed: false,
    },
  ];
  // The server lists a design's frozen layout until the starter run folded it (DG-328 F).
  let listed = { whitepaper: frozen };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), "/api/catalog/design");
    return new Response(
      JSON.stringify({
        pieces: [],
        layouts: Object.fromEntries(
          Object.entries(listed).map(([id, placements]) => [
            id,
            {
              placements,
              changedAt: "2026-10-26T10:00:00.000Z",
              canUndo: false,
            },
          ]),
        ),
        added: [],
        retired: [],
        editable: false,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  M.setCatalogSession(true);
  try {
    await M.designOverrides.load();
    const family = M.documentDesign("whitepaper");
    const published = M.zonePlacements(whitepaperAt("1.1.0", "top-left").zones);
    // Not folded yet: the frozen layout, with or without a published design, so a document
    // keeps its look until the fold carries the layout into the design.
    assert.deepEqual(
      M.designPlacementsOf("whitepaper", family.placements),
      frozen,
    );
    assert.deepEqual(
      M.designPlacementsOf("whitepaper", family.placements, null),
      frozen,
    );
    assert.deepEqual(
      M.designPlacementsOf("whitepaper", family.placements, published),
      frozen,
    );
    assert.deepEqual(
      M.designPlacementsOf("whitepaper", family.placements, []),
      frozen,
    );
    // An invalid frozen layout never wins: the published zones decide.
    listed = { whitepaper: [{ ...frozen[0], art: "design/no-such-piece" }] };
    await M.designOverrides.refresh();
    assert.equal(
      M.designPlacementsOf("whitepaper", family.placements, published),
      published,
    );
    // Folded (the server no longer lists it): the published zones, whatever they hold.
    listed = {};
    await M.designOverrides.refresh();
    assert.equal(
      M.designPlacementsOf("whitepaper", family.placements, published),
      published,
    );
    // A published design with no art zones draws none (an empty list is an answer).
    assert.deepEqual(
      M.designPlacementsOf("whitepaper", family.placements, []),
      [],
    );
    // Neither: the code family's.
    assert.equal(
      M.designPlacementsOf("whitepaper", family.placements),
      family.placements,
    );
    assert.equal(
      M.designPlacementsOf("plain", M.documentDesign("plain").placements),
      M.documentDesign("plain").placements,
    );
  } finally {
    globalThis.fetch = realFetch;
    M.setCatalogSession(false);
  }
});

test("print path: the paged view and the PDF place art by the published design the document resolves to", () => {
  const source = readFileSync(
    `${root}/src/managed/document-export/print-document.tsx`,
    "utf8",
  );
  // Identity is read before the fixed family is selected. The published manifest owns its zones.
  assert.match(source, /publishedDocumentDesign\(\s*designOf\(frontMatter/);
  assert.match(
    source,
    /loadPrintDesign\(managedClient\(\), name, frontMatter, approval\)/,
  );
  const loader = readFileSync(
    `${root}/src/managed/document-export/load-print-design.ts`,
    "utf8",
  );
  assert.match(loader, /resolvedDocumentDesign\(\s*name,\s*design\?\.manifest/);
  assert.match(
    loader,
    /zonePlacements\(design\.manifest\.zones, theme\?\.logos\)/,
  );
  assert.match(loader, /return printDesignOf\(name, published, theme\);/);
  assert.match(
    loader,
    /loadDocumentDesign\(client, name, frontMatter, approval\)/,
  );
});
