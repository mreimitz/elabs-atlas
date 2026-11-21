/**
 * RS-33 document reader: the reference rules of the four contracts, written once, and the case
 * files generated from them. Run `node scripts/spikes/rs33/fixtures/gen.mjs <out-dir>`; without an
 * argument it writes to `tests/fixtures/document-reader/`. No dependency, no repository import:
 * the implementing item ports each function and proves the port against the generated cases.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// ---------------------------------------------------------------------------------------------
// Contract 1: frame. All values in CSS pixels of the Web container (`atlas-web`).
export const FRAME = {
  rail: 248,
  railFrom: 1040,
  text: 608,
  gap: 40,
  lane: 280,
  laneMin: 200,
  laneFrom: 960,
  gutterStart: 48,
  gutterEnd: 40,
  gutterNarrow: 20,
  narrowBelow: 760,
};

/** Where the tracks are for a container `pane` px wide. Edges are measured from the pane's start. */
export function resolveFrame(pane) {
  const F = FRAME;
  const rail = pane >= F.railFrom;
  const area = pane - (rail ? F.rail : 0);
  const narrow = area < F.narrowBelow;
  const start = narrow ? F.gutterNarrow : F.gutterStart;
  const end = narrow ? F.gutterNarrow : F.gutterEnd;
  const lane = area >= F.laneFrom;
  const text = Math.min(F.text, area - start - end);
  const laneWidth = lane
    ? Math.max(F.laneMin, Math.min(F.lane, area - start - F.text - F.gap - end))
    : 0;
  const wide = lane
    ? text + F.gap + laneWidth
    : Math.min(F.text + F.gap + F.lane, area - start - end);
  // With the rail hidden the block (gutters and wide track) is centred in the pane.
  const block = start + wide + end;
  const offset =
    (rail ? F.rail : Math.max(0, Math.floor((area - block) / 2))) + start;
  return {
    pane,
    rail,
    lane,
    textStart: offset,
    textEnd: offset + text,
    laneStart: lane ? offset + text + F.gap : null,
    laneEnd: lane ? offset + text + F.gap + laneWidth : null,
    wideStart: offset,
    wideEnd: offset + wide,
    text,
    laneWidth,
    wide,
  };
}

// ---------------------------------------------------------------------------------------------
// Contract 2: figures.
export const FIGURE = {
  tallRatio: 0.8,
  laneSlack: 40,
  heightShare: 0.7,
  minCap: 320,
};
export const DEFAULT_RATIO = {
  diagram: 16 / 9,
  story: 16 / 9,
  element: 4 / 3,
  chart: 16 / 9,
  image: 3 / 2,
};

/** The size class of a figure whose author wrote no width, align or crop. Never upscales. */
export function sizeFigure({ width, height }, frame, viewportHeight) {
  const cap = Math.max(
    FIGURE.minCap,
    Math.round(FIGURE.heightShare * viewportHeight),
  );
  const tall = width / height <= FIGURE.tallRatio;
  let track, room;
  if (frame.lane && tall && width <= frame.laneWidth + FIGURE.laneSlack) {
    track = "margin";
    room = frame.laneWidth;
  } else if (width > frame.text) {
    track = "wide";
    room = frame.wide;
  } else {
    track = "body";
    room = frame.text;
  }
  const scale = Math.min(1, room / width, cap / height);
  const drawnWidth = Math.round(width * scale);
  const drawnHeight = Math.round(height * scale);
  return {
    track,
    drawnWidth,
    drawnHeight,
    inset: Math.floor((room - drawnWidth) / 2),
    capped: cap / height < Math.min(1, room / width),
  };
}

/** The box a figure keeps before it is drawn. `known`: the size in memory or remembered. */
export function reserveFigure({ directive, known }, frame, viewportHeight) {
  const ratio = DEFAULT_RATIO[directive] ?? DEFAULT_RATIO.diagram;
  const assumed = known ?? {
    width: frame.wide,
    height: Math.round(frame.wide / ratio),
  };
  const sized = sizeFigure(assumed, frame, viewportHeight);
  return {
    source: known ? "known" : "default",
    track: sized.track,
    width: sized.drawnWidth,
    height: sized.drawnHeight,
  };
}

/** Figure labels in document order. `items`: `{ directive, caption?, title?, alt?, steps?, count? }`. */
export function numberFigures(items) {
  let n = 0;
  return items.map((item) => {
    if (item.directive === "image" && !item.caption && !item.title)
      return { label: null };
    if (item.directive === "story" && item.steps > 1) {
      const first = n + 1;
      n += item.steps;
      return {
        label: `Figures ${first} to ${n}`,
        each: Array.from(
          { length: item.steps },
          (_, i) => `Figure ${first + i}`,
        ),
      };
    }
    n += 1;
    if (item.directive === "gallery")
      return {
        label: `Figure ${n}`,
        each: Array.from(
          { length: item.count },
          (_, i) => `Figure ${n}${String.fromCharCode(97 + i)}`,
        ),
      };
    return { label: `Figure ${n}` };
  });
}

/**
 * Lane groups: which body blocks a margin block stands beside. `blocks` in document order, each
 * `{ id, track, heading? }`. A heading or a breakout (wide, full) is a boundary. A margin block
 * anchors to the body block before it; with none since the last boundary it waits for the next
 * body block; a boundary first sends it back to the body track. A group runs from its anchor to
 * the next boundary or the next anchor.
 */
export function laneGroups(blocks) {
  const groups = [];
  const fallback = [];
  let run = [];
  let open = null;
  let waiting = [];
  const boundary = () => {
    fallback.push(...waiting);
    waiting = [];
    run = [];
    open = null;
  };
  for (const block of blocks) {
    if (block.track === "margin") {
      const anchor = run.at(-1);
      if (anchor === undefined) waiting.push(block.id);
      else if (open && open.body.length === 1 && open.body[0] === anchor)
        open.lane.push(block.id);
      else {
        if (open) open.body.pop();
        open = { lane: [block.id], body: [anchor] };
        groups.push(open);
      }
    } else if (block.heading || block.track !== "body") boundary();
    else {
      run.push(block.id);
      if (waiting.length) {
        open = { lane: waiting, body: [block.id] };
        groups.push(open);
        waiting = [];
      } else if (open) open.body.push(block.id);
    }
  }
  fallback.push(...waiting);
  return { groups: groups.filter((g) => g.body.length > 0), fallback };
}

// ---------------------------------------------------------------------------------------------
// Contract 3: outline and masthead.
export const WORDS_PER_MINUTE = 230;
export const readingMinutes = (words) =>
  Math.max(1, Math.round(words / WORDS_PER_MINUTE));
export const minutesLeft = (words, progress) =>
  Math.max(
    0,
    Math.round(
      readingMinutes(words) * (1 - Math.min(1, Math.max(0, progress))),
    ),
  );

/** Whether the main hero draws its picture. The box is the wide track at 16:7, at 1.5x for raster. */
export function heroPicture({ width, height, vector = false }) {
  if (width / height > 4) return { draw: false, reason: "sliver" };
  if (vector) return { draw: true };
  const need = {
    width: Math.round((FRAME.text + FRAME.gap + FRAME.lane) * 1.5),
    height: Math.round(
      (((FRAME.text + FRAME.gap + FRAME.lane) * 7) / 16) * 1.5,
    ),
  };
  return width >= need.width && height >= need.height
    ? { draw: true }
    : { draw: false, reason: "too small" };
}

/** The references chip of the trust strip. `embeds`: `{ state, changedSinceApproval }` per resolved embed. */
export function referencesChip(embeds) {
  const live = embeds.filter((e) =>
    ["published", "draft", "withdrawn"].includes(e.state),
  );
  if (live.length === 0) return null;
  const noun = `${live.length} live reference${live.length === 1 ? "" : "s"}`;
  const draft = live.filter((e) => e.state === "draft").length;
  const withdrawn = live.filter((e) => e.state === "withdrawn").length;
  const changed = live.filter(
    (e) => e.state === "published" && e.changedSinceApproval,
  ).length;
  const notes = [
    withdrawn ? `${withdrawn} withdrawn` : null,
    draft ? `${draft} draft` : null,
    changed ? `${changed} changed since approval` : null,
  ].filter(Boolean);
  return {
    text: `${noun} · ${notes.length ? notes.join(" · ") : "all current"}`,
    tone: withdrawn ? "warning" : notes.length ? "notice" : "calm",
  };
}

// ---------------------------------------------------------------------------------------------
// Contract 4: archetypes, hub, bands.
export const ARCHETYPE_OF_KIND = {
  "product-description": "article",
  "customer-story": "article",
  "solution-design": "reference",
  "reference-architecture": "reference",
  "release-notes": "reference",
  research: "reference",
};
export const HUB_FROM = 3;
export const READER_KEYS = ["article", "reference", "hub"];

export function archetypeOf({
  kind = null,
  reader = null,
  directoryBlocks = 0,
}) {
  if (READER_KEYS.includes(reader))
    return { archetype: reader, rule: "front matter" };
  if (directoryBlocks >= HUB_FROM)
    return { archetype: "hub", rule: `directory blocks >= ${HUB_FROM}` };
  if (kind && ARCHETYPE_OF_KIND[kind])
    return { archetype: ARCHETYPE_OF_KIND[kind], rule: `kind ${kind}` };
  return { archetype: "article", rule: "default" };
}

export const BAND_WORDS = 120;
/** How a band is drawn on the web. The opening band (the hero's) is never capped. */
export function bandForm({ words, opener = false, heroDek = false }) {
  if (opener || heroDek) return { form: "band", track: "full" };
  return words > BAND_WORDS
    ? { form: "tinted", track: "wide" }
    : { form: "band", track: "full" };
}

// ---------------------------------------------------------------------------------------------
const cases = {
  "frame/tokens.json": {
    frame: FRAME,
    type: {
      wide: {
        title: [44, 48],
        dek: [21, 30],
        lead: [22, 33],
        chapter: [30, 36],
        chapterNumber: [13, 18],
        section: [22, 28],
        subsection: [17, 24],
        body: [19, 31],
        dense: [16, 26],
        caption: [14, 20],
        quote: [26, 36],
      },
      reference: { body: [17, 27] },
      phone: {
        title: [32, 36],
        dek: [19, 28],
        lead: [19, 28],
        chapter: [24, 30],
        section: [20, 26],
        body: [17, 28],
        quote: [22, 30],
      },
      weights: {
        title: 600,
        chapter: 600,
        section: 600,
        subsection: 600,
        body: 400,
      },
      tracking: { title: "-0.02em", chapter: "-0.012em" },
    },
    spacing: {
      paragraph: 20,
      listItem: 8,
      beforeChapter: 72,
      chapterRuleToNumber: 26,
      beforeSection: 48,
      beforeSubsection: 32,
      headingToContent: 12,
      figureAbove: 40,
      figureBelow: 20,
      captionAbove: 10,
    },
    phoneBelow: 640,
    surfaces: { reading: "card", figureFrame: "muted", ground: "background" },
  },
  "frame/tracks.cases.json": [
    1718, 1392, 1288, 1208, 1207, 1200, 1100, 1040, 1039, 1000, 959, 800, 760,
    759, 640, 390,
  ].map((pane) => resolveFrame(pane)),
  "figures/size-class.cases.json": [
    {
      name: "wide landscape, larger than the wide track",
      size: { width: 1180, height: 664 },
      pane: 1392,
      viewport: 900,
    },
    {
      name: "between text and wide: natural size, centred on the wide track",
      size: { width: 859, height: 433 },
      pane: 1392,
      viewport: 900,
    },
    {
      name: "tall and narrow: the lane, height capped",
      size: { width: 261, height: 703 },
      pane: 1392,
      viewport: 900,
    },
    {
      name: "tall and narrow on a tall screen: the lane, natural size",
      size: { width: 261, height: 703 },
      pane: 1392,
      viewport: 1200,
    },
    {
      name: "tall and narrow, lane folded: the body, height capped",
      size: { width: 261, height: 703 },
      pane: 1200,
      viewport: 900,
    },
    {
      name: "small: the body, natural size, centred",
      size: { width: 560, height: 400 },
      pane: 1392,
      viewport: 900,
    },
    {
      name: "square and small: not tall, the body",
      size: { width: 300, height: 300 },
      pane: 1392,
      viewport: 900,
    },
    {
      name: "tall but wider than the lane: the body",
      size: { width: 420, height: 900 },
      pane: 1392,
      viewport: 900,
    },
    {
      name: "phone: everything on the one column",
      size: { width: 859, height: 433 },
      pane: 390,
      viewport: 800,
    },
  ].map((c) => ({
    ...c,
    expected: sizeFigure(c.size, resolveFrame(c.pane), c.viewport),
  })),
  "figures/reserve.cases.json": [
    {
      name: "a diagram never drawn here: 16:9 on the wide track",
      directive: "diagram",
      known: null,
      pane: 1392,
      viewport: 900,
    },
    {
      name: "a remembered size wins",
      directive: "diagram",
      known: { width: 261, height: 703 },
      pane: 1392,
      viewport: 900,
    },
    {
      name: "an element: 4:3, height capped",
      directive: "element",
      known: null,
      pane: 1392,
      viewport: 900,
    },
    {
      name: "a diagram on a phone",
      directive: "diagram",
      known: null,
      pane: 390,
      viewport: 800,
    },
  ].map((c) => ({
    ...c,
    expected: reserveFigure(c, resolveFrame(c.pane), c.viewport),
  })),
  "outline/reading-time.cases.json": [
    [0, 0],
    [229, 0],
    [345, 0],
    [4700, 0],
    [4700, 0.5],
    [4700, 0.98],
    [997, 1],
    [1356, 0.25],
  ].map(([words, progress]) => ({
    words,
    progress,
    minutes: readingMinutes(words),
    left: minutesLeft(words, progress),
  })),
  "masthead/hero-picture.cases.json": [
    {
      name: "the streak artwork the review found stretched",
      art: { width: 1182, height: 90 },
    },
    { name: "a photograph", art: { width: 2400, height: 1000 } },
    { name: "16:9 at the lower bound", art: { width: 1600, height: 900 } },
    { name: "wide enough, not high enough", art: { width: 1600, height: 400 } },
    { name: "just large enough", art: { width: 1392, height: 609 } },
    { name: "one pixel short", art: { width: 1391, height: 609 } },
    { name: "vector artwork", art: { width: 800, height: 300, vector: true } },
    { name: "vector sliver", art: { width: 1200, height: 100, vector: true } },
  ].map((c) => ({ ...c, expected: heroPicture(c.art) })),
  "masthead/references-chip.cases.json": [
    { name: "no embeds: no chip", embeds: [] },
    {
      name: "all published and unchanged",
      embeds: [
        { state: "published" },
        { state: "published" },
        { state: "published" },
      ],
    },
    { name: "one draft", embeds: [{ state: "published" }, { state: "draft" }] },
    {
      name: "changed since approval",
      embeds: [
        { state: "published", changedSinceApproval: true },
        { state: "published" },
      ],
    },
    {
      name: "withdrawn warns",
      embeds: [
        { state: "withdrawn" },
        { state: "draft" },
        { state: "published" },
      ],
    },
    {
      name: "catalog, missing and restricted embeds are not live references",
      embeds: [
        { state: "catalog" },
        { state: "missing" },
        { state: "restricted" },
        { state: "published" },
      ],
    },
  ].map((c) => ({ ...c, expected: referencesChip(c.embeds) })),
  "archetypes/archetype.cases.json": [
    {
      name: "reviewed whitepaper (no kind, 0 directory blocks, 4700 words)",
      input: { kind: null, directoryBlocks: 0 },
    },
    {
      name: "reviewed knowledge base (6 directory lists, 12 includes)",
      input: { kind: "research", directoryBlocks: 6 },
    },
    {
      name: "reviewed project page (13 directory tables of 16)",
      input: { kind: null, directoryBlocks: 13 },
    },
    {
      name: "a solution design",
      input: { kind: "solution-design", directoryBlocks: 1 },
    },
    {
      name: "a research part with two link lists stays a reference",
      input: { kind: "research", directoryBlocks: 2 },
    },
    {
      name: "a customer story",
      input: { kind: "customer-story", directoryBlocks: 0 },
    },
    {
      name: "the author overrides the detection",
      input: { kind: null, reader: "article", directoryBlocks: 13 },
    },
    {
      name: "an unknown reader value is ignored",
      input: { kind: "release-notes", reader: "magazine", directoryBlocks: 0 },
    },
  ].map((c) => ({ ...c, expected: archetypeOf(c.input) })),
  "bands/band-form.cases.json": [
    { name: "a short accent band", band: { words: 48 } },
    { name: "at the limit", band: { words: 120 } },
    {
      name: "over the limit: a tinted section on the wide track",
      band: { words: 121 },
    },
    {
      name: "a long band (a figure, a paragraph, ten steps)",
      band: { words: 412 },
    },
    {
      name: "the opening band keeps its form whatever its length",
      band: { words: 300, heroDek: true },
    },
    {
      name: "a closing band that opens with a heading",
      band: { words: 90, opener: true },
    },
  ].map((c) => ({ ...c, expected: bandForm(c.band) })),
  "figures/lane-groups.cases.json": [
    {
      name: "a tall figure after the paragraph that introduces it",
      blocks: [
        ["h1", "body", true],
        ["p1", "body"],
        ["fig", "margin"],
        ["p2", "body"],
        ["list", "body"],
        ["h2", "body", true],
      ],
    },
    {
      name: "a note beside its own paragraph, the next paragraph has its own note",
      blocks: [
        ["p1", "body"],
        ["n1", "margin"],
        ["p2", "body"],
        ["n2", "margin"],
        ["p3", "body"],
      ],
    },
    {
      name: "two notes on one paragraph stack in the lane",
      blocks: [
        ["p1", "body"],
        ["n1", "margin"],
        ["n2", "margin"],
        ["p2", "body"],
      ],
    },
    {
      name: "a figure right after a heading stands beside the text that follows",
      blocks: [
        ["h1", "body", true],
        ["fig", "margin"],
        ["p1", "body"],
        ["p2", "body"],
      ],
    },
    {
      name: "a breakout ends the group",
      blocks: [
        ["p1", "body"],
        ["fig", "margin"],
        ["p2", "body"],
        ["table", "wide"],
        ["p3", "body"],
      ],
    },
    {
      name: "nothing to stand beside: back to the body track",
      blocks: [
        ["h1", "body", true],
        ["fig", "margin"],
        ["band", "full"],
        ["p1", "body"],
      ],
    },
    {
      name: "a second anchor takes its block from the first group",
      blocks: [
        ["p1", "body"],
        ["n1", "margin"],
        ["p2", "body"],
        ["p3", "body"],
        ["fig", "margin"],
        ["p4", "body"],
      ],
    },
  ].map((c) => {
    const blocks = c.blocks.map(([id, track, heading]) =>
      heading ? { id, track, heading: true } : { id, track },
    );
    return { name: c.name, blocks, expected: laneGroups(blocks) };
  }),
  "figures/numbering.cases.json": (() => {
    const items = [
      { directive: "diagram", caption: "The three approaches" },
      { directive: "image" },
      { directive: "image", caption: "The team at the workshop" },
      { directive: "gallery", count: 3 },
      { directive: "story", steps: 2 },
      { directive: "story", steps: 1 },
      { directive: "element", title: "Engine" },
      { directive: "chart", title: "Adoption by quarter" },
    ];
    return { items, expected: numberFigures(items) };
  })(),
};

const out = process.argv[2] ?? "tests/fixtures/document-reader";
for (const [file, value] of Object.entries(cases)) {
  const path = join(out, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
console.log(`${Object.keys(cases).length} case files written to ${out}`);
