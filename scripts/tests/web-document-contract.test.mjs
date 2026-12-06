/**
 * RS-20 contract §10: the adapter test over `scripts/tests/fixtures/web-document-contract/`.
 * Each fixture's `.md` is parsed with `parseDocumentBody` (through `readWebBody`), laid out with
 * the role table, and only the keys its `.expected.json` names are compared. A key whose roadmap
 * item has not landed runs as `todo` naming that item. A fixture is never edited to make a test
 * pass; the contract is.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/**
 * The icon set a callout takes under the active pack: its illustration icon set, or the base line
 * icons (`lucide`) under a pack without one (DG-356).
 */
const BLOCK_ICON_SET =
  loadOrganizationPack({ root }).manifest.icons?.sets?.find(
    (set) => set.illustration,
  )?.name ?? "lucide";
const CALLOUT_ICON = `${BLOCK_ICON_SET}/document`;
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const dir = `${root}scripts/tests/fixtures/web-document-contract/`;
/**
 * A fixture's text with its callout icons in the active pack's block icon set: a fixture names
 * that set `illustration/`.
 */
const fixtureText = (fixture) =>
  readFileSync(`${dir}${fixture}.md`, "utf8").replaceAll(
    "icon=illustration/",
    `icon=${BLOCK_ICON_SET}/`,
  );

/** The item that owns each key not yet implemented, by fixture (`*` = every key). */
const LATER = {};

const fixtures = readdirSync(dir)
  .filter((name) => name.endsWith(".expected.json"))
  .map((name) => name.replace(/\.expected\.json$/, ""))
  .sort();

/** Every placement in document order, children right after their container. */
function flatten(placements, out = []) {
  for (const p of placements) {
    out.push(p);
    if (p.children) flatten(p.children, out);
  }
  return out;
}

/** An expected `block` names an id (`band#0`, `heading s-vp7`) or, bare, just a role. */
const sameBlock = (name, p) =>
  name.includes("#") || name.startsWith("heading ")
    ? p.block === name
    : p.role === name;

/** Each expected entry, matched in order against the placements after the previous match. */
function compareTracks(expected, placements, report, where) {
  const flat = flatten(placements);
  let from = 0;
  for (const entry of expected) {
    const at = flat.findIndex((p, i) => i >= from && sameBlock(entry.block, p));
    assert.ok(
      at >= 0,
      `${where}: no block ${entry.block} after position ${from}`,
    );
    const p = flat[at];
    from = at + 1;
    assert.equal(p.track, entry.track, `${where}: track of ${entry.block}`);
    if (entry.flags)
      assert.deepEqual(
        [...p.flags].sort(),
        [...entry.flags].sort(),
        `${where}: flags of ${entry.block}`,
      );
    if (entry.rule)
      assert.ok(
        report.some(
          (r) =>
            r.block === p.block &&
            r.rule === entry.rule &&
            r.track === entry.track,
        ),
        `${where}: report has { block: ${p.block}, track: ${entry.track}, rule: ${entry.rule} }; got ${JSON.stringify(report.filter((r) => r.block === p.block))}`,
      );
    if (entry.children)
      compareTracks(
        entry.children,
        p.children ?? [],
        report,
        `${where} › ${entry.block}`,
      );
  }
}

async function laidOut(fixture) {
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  const { layoutWebBody } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  const body = readWebBody(fixtureText(fixture));
  return { body, ...layoutWebBody(body.blocks, { wide: true }) };
}

async function parsed(fixture) {
  const { documentBodyStart, parseDocumentBody } = await load(
    "server/managed/document-references.mjs",
  );
  const text = fixtureText(fixture);
  return { text, ...parseDocumentBody(text, documentBodyStart(text)) };
}

/** `actual` holds every field `expected` names, with the same value. */
function assertSubset(actual, expected, where) {
  for (const [key, value] of Object.entries(expected))
    assert.deepEqual(actual[key], value, `${where}: ${key}`);
}

/**
 * Fixture 04's two included documents (its note): part U has two h1 chapters, part V is the
 * spike's document A with its h1 `{#h-p5}`.
 */
const STUB_PARTS = [
  {
    title: "Capacity Rewards Good Work — Introduction",
    text: "---\ntitle: x\n---\n# Why capacity {#intro-a}\n\nText.\n\n## Detail {#intro-a-1}\n\n# How it pays {#intro-b}\n",
  },
  {
    title: "Assessing and Sizing a Move to Capacity",
    text: "# Assessing the move {#h-p5}\n\n## Inputs {#h-p5-1}\n",
  },
];

async function menuOf(fixture) {
  const { deriveWebMenu } = await load("src/managed/document-web/web-menu.ts");
  return deriveWebMenu(
    fixtureText(fixture),
    ({ ordinal }) => STUB_PARTS[ordinal] ?? null,
  );
}

/**
 * DG-252 (contract §8): every figure the Web view draws, as the page registers it
 * (`useWebFigures`): its start offset, one figure per step for a whole story (`steps` gives the
 * count), and its gallery's sequence for a gallery item. Each directive's first figure is listed
 * with its id, its sequence named by its gallery (`gallery#k`) or story (`story#k`), and its
 * place in that sequence.
 */
async function figuresOf(fixture, steps) {
  const { figurePlaces, gallerySequence } = await load(
    "src/managed/figures/figure-ids.ts",
  );
  const { directives } = await parsed(fixture);
  const counters = {};
  const label = new Map();
  for (const d of directives) {
    counters[d.name] = counters[d.name] ?? 0;
    label.set(d, `${d.name}#${counters[d.name]++}`);
  }
  const figures = directives.filter(
    (d) =>
      ["image", "diagram", "story"].includes(d.name) &&
      !d.attributes.background,
  );
  const sequenceNames = new Map();
  const registrations = figures.map((d) => {
    const parent = d.parent === null ? null : directives[d.parent];
    const count =
      d.name === "story" && !d.attributes.step ? steps(d.attributes.ref) : 1;
    const sequence =
      parent?.name === "gallery"
        ? gallerySequence([parent.range[0]])
        : undefined;
    if (sequence) sequenceNames.set(sequence, label.get(parent));
    else if (count > 1) sequenceNames.set(`steps@${d.range[0]}`, label.get(d));
    return { order: [d.range[0]], count, ...(sequence ? { sequence } : {}) };
  });
  const places = figurePlaces(registrations);
  const members = new Map();
  for (const place of places.flat())
    if (place.sequence)
      members.set(place.sequence, [
        ...(members.get(place.sequence) ?? []),
        place.id,
      ]);
  return figures.map((d, i) => {
    const first = places[i][0];
    const entry = {
      id: first.id,
      directive: label.get(d),
      sequence: first.sequence ? sequenceNames.get(first.sequence) : null,
    };
    if (!first.sequence) return entry;
    const list = members.get(first.sequence);
    return { ...entry, position: [list.indexOf(first.id) + 1, list.length] };
  });
}

/** An expected section is an id (an included chapter) or `{ title, id }` (a heading). */
const sectionOf = (expected, actual) =>
  typeof expected === "string"
    ? actual.id
    : { title: actual.title, id: actual.id };

const CHECKS = {
  frontMatter: async (fixture, expected) => {
    const { readFrontMatter } = await load(
      "src/managed/document-front-matter.ts",
    );
    const { text } = await parsed(fixture);
    assertSubset(
      readFrontMatter(text).value,
      expected,
      `${fixture}: front matter`,
    );
  },
  directives: async (fixture, expected) => {
    const { directives } = await parsed(fixture);
    for (const [index, entry] of Object.entries(expected)) {
      const d = directives[Number(index)];
      const where = `${fixture}: directive ${index}`;
      assert.ok(d, `${where} exists`);
      const { attrs, parent, background, ...fields } = entry;
      assertSubset(d, fields, where);
      if (attrs) assertSubset(d.attributes, attrs, `${where} attributes`);
      if (parent !== undefined)
        assert.equal(directives[d.parent]?.name, parent, `${where}: parent`);
      if (background !== undefined)
        assert.equal(d.attributes.background, String(background), where);
    }
  },
  diagnostics: async (fixture, expected) => {
    const { diagnostics } = await parsed(fixture);
    assert.deepEqual(
      diagnostics.map((d) => ({ code: d.code, severity: d.severity })),
      expected,
      `${fixture}: diagnostics`,
    );
  },
  diagnosticsByToken: async (fixture, expected) => {
    const { text, diagnostics } = await parsed(fixture);
    const found = diagnostics.map((d) => ({
      code: d.code,
      severity: d.severity,
      token: text.slice(...d.range),
    }));
    assert.deepEqual(found, expected);
  },
  headings: async (fixture, expected) => {
    const { headings } = await parsed(fixture);
    assert.equal(headings.length, expected.length, `${fixture}: headings`);
    expected.forEach((entry, i) => {
      assertSubset(headings[i], entry, `${fixture}: heading ${i}`);
      if (!("hero" in entry))
        assert.equal(headings[i].hero, undefined, `${fixture}: heading ${i}`);
    });
  },
  heroSynthesised: async (fixture, expected) => {
    assert.equal((await parsed(fixture)).heroSynthesised, expected);
  },
  heroVariant: async (fixture, expected) => {
    const { readFrontMatter } = await load(
      "src/managed/document-front-matter.ts",
    );
    const { heroVariantOf } = await load("server/managed/document-kinds.mjs");
    const { text, directives } = await parsed(fixture);
    const main = directives.find((d) => d.heroOf === "document");
    assert.equal(
      heroVariantOf(readFrontMatter(text).value, main?.attributes.variant),
      expected,
    );
  },
  print: async (fixture, expected) => {
    // Contract §7: the expected form is the start of the mapped one ("print area" of "print area (~170mm)").
    const { printFormOf } = await load(
      "src/managed/document-web/web-layout.ts",
    );
    const { body, placements } = await laidOut(fixture);
    const blocks = new Map();
    const visit = (list) => {
      for (const block of list) {
        blocks.set(block.id, block);
        visit(block.children);
      }
    };
    visit(body.blocks);
    const placed = new Map(flatten(placements).map((p) => [p.block, p]));
    for (const [id, form] of Object.entries(expected)) {
      const block = blocks.get(id);
      assert.ok(block && placed.has(id), `${fixture}: block ${id} is placed`);
      const actual = printFormOf(block, placed.get(id).track);
      assert.ok(
        actual.startsWith(form),
        `${fixture}: ${id} prints as "${actual}", expected "${form}"`,
      );
    }
  },
  menu: async (fixture, expected) => {
    const menu = await menuOf(fixture);
    assert.deepEqual(menu.root, expected.root);
    assert.equal(menu.groups.length, expected.groups.length, "group count");
    expected.groups.forEach((group, i) => {
      const actual = menu.groups[i];
      assert.equal(actual.title, group.title, `group ${i} title`);
      if (group.id !== undefined) assert.equal(actual.id, group.id);
      assert.deepEqual(
        actual.sections.map((s, j) => sectionOf(group.sections[j], s)),
        group.sections,
        `sections of ${group.title}`,
      );
    });
  },
  hiddenIds: async (fixture, expected) => {
    assert.deepEqual((await menuOf(fixture)).hiddenIds, expected);
  },
  includes: async (fixture, expected) => {
    const { includes } = await menuOf(fixture);
    for (const [ordinal, want] of Object.entries(expected)) {
      const actual = includes.find((i) => i.ordinal === Number(ordinal));
      assert.ok(actual, `include ${ordinal} is read`);
      assert.equal(actual.resolvedTitle, want.resolvedTitle);
      assert.equal(actual.chapterLevel, want.ownChapterLevel);
      assert.deepEqual(
        actual.chapters.map((c) => c.id),
        want.ownChapters,
      );
    }
  },
  directiveNames: async (fixture, expected) => {
    const { directives } = await parsed(fixture);
    assert.deepEqual(
      directives.map((d) => d.name),
      expected,
    );
  },
  tracks: async (fixture, expected) => {
    if (Array.isArray(expected)) {
      const { placements, report } = await laidOut(fixture);
      compareTracks(expected, placements, report, fixture);
      return;
    }
    // DG-252: `{ "<block>[@wide|@narrow]": track }`; a bare block is laid out as the list form is.
    const { readWebBody } = await load(
      "src/managed/document-web/web-blocks.ts",
    );
    const { layoutWebBody } = await load(
      "src/managed/document-web/web-layout.ts",
    );
    const body = readWebBody(fixtureText(fixture));
    for (const [key, track] of Object.entries(expected)) {
      const [block, container] = key.split("@");
      const options = container === "narrow" ? {} : { wide: true };
      const placed = flatten(layoutWebBody(body.blocks, options).placements);
      const p = placed.find((q) => q.block === block);
      assert.ok(p, `${fixture}: block ${block} is placed`);
      assert.equal(p.track, track, `${fixture}: track of ${key}`);
    }
  },
  storySteps: async (fixture, expected) => {
    // The stub story resolver's step counts: every whole-story reference has one.
    const { directives } = await parsed(fixture);
    for (const d of directives)
      if (d.name === "story" && !d.attributes.step)
        assert.ok(
          Number.isInteger(expected[d.attributes.ref]) &&
            expected[d.attributes.ref] > 0,
          `${fixture}: steps of ${d.attributes.ref}`,
        );
  },
  figures: async (fixture, expected) => {
    const storySteps = JSON.parse(
      readFileSync(`${dir}${fixture}.expected.json`, "utf8"),
    ).storySteps;
    assert.deepEqual(
      await figuresOf(fixture, (ref) => storySteps[ref]),
      expected.map(({ id, directive, sequence, position }) =>
        position
          ? { id, directive, sequence, position }
          : { id, directive, sequence },
      ),
    );
  },
  phone: async (fixture, expected) => {
    const { GALLERY_PHONE_FORMS } = await load(
      "src/managed/document-web/role-tracks.ts",
    );
    const { body } = await laidOut(fixture);
    for (const [id, form] of Object.entries(expected)) {
      const block = body.blocks.find((b) => b.id === id);
      assert.ok(block, `${fixture}: block ${id}`);
      assert.equal(
        GALLERY_PHONE_FORMS[block.attributes.style ?? "grid"],
        form,
        `${fixture}: ${id} on a phone`,
      );
    }
  },
  roleTable: async (fixture, expected) => {
    // DG-372: the role table carries RS-33's delta (tests/fixtures/document-reader/frame/
    // role-tracks.delta.json): the margin rows stay, figcaption[of wide] leaves it, four rows join.
    const { ROLE_TRACKS } = await load(
      "src/managed/document-web/role-tracks.ts",
    );
    const delta = JSON.parse(
      readFileSync(
        `${root}tests/fixtures/document-reader/frame/role-tracks.delta.json`,
        "utf8",
      ),
    );
    const rows = Object.fromEntries(
      Object.entries(expected).filter(([key]) => key !== "note"),
    );
    assert.deepEqual(
      rows,
      {
        ...delta.unchanged,
        ...delta.added,
        ...Object.fromEntries(
          Object.keys(delta.removed).map((key) => [key, null]),
        ),
      },
      `${fixture}: the expected rows are the delta's`,
    );
    for (const [key, track] of Object.entries(rows))
      assert.equal(ROLE_TRACKS[key] ?? null, track, `${key}`);
  },
  chapterLevel: async (fixture, expected) => {
    const { body } = await laidOut(fixture);
    assert.equal(body.chapterLevel, expected);
  },
  rhythm: async (fixture, expected) => {
    const { placements, report } = await laidOut(fixture);
    const flat = placements;
    for (const { rule, between } of expected) {
      assert.equal(rule, "R2");
      const [a, b] = between.map((name) =>
        flat.findIndex((p) => p.block === name),
      );
      assert.ok(
        a >= 0 && b > a,
        `${between.join("..")} are top-level blocks in order`,
      );
      const span = flat.slice(a, b + 1).map((p) => p.block);
      assert.deepEqual(
        report.filter((r) => r.rule === "R2" && span.includes(r.block)),
        [],
        `no block from ${between[0]} to ${between[1]} is demoted`,
      );
      const last = flat[b];
      const assigned = report.find((r) => r.block === last.block);
      assert.equal(
        last.track,
        assigned.track,
        `${last.block} keeps its table track`,
      );
    }
  },
  report: async (fixture) => {
    // Contract §5: every assignment is in the report; the tracks check compares the rules.
    const { placements, report } = await laidOut(fixture);
    for (const p of flatten(placements))
      assert.ok(
        report.some(
          (r) =>
            r.block === p.block &&
            (r.rule === "table" ||
              r.rule.startsWith("table[") ||
              r.rule === "fallback"),
        ),
        `${p.block} has its assignment in the report`,
      );
  },
};

for (const fixture of fixtures) {
  const expected = JSON.parse(
    readFileSync(`${dir}${fixture}.expected.json`, "utf8"),
  );
  const later = LATER[fixture] ?? {};
  for (const [key, value] of Object.entries(expected)) {
    if (key === "note") continue;
    const owner = later["*"] ?? later[key];
    const check = owner ? undefined : CHECKS[key];
    if (!check) {
      test(
        `${fixture} › ${key}`,
        { todo: owner ?? "no check for this key yet" },
        () => {},
      );
      continue;
    }
    test(`${fixture} › ${key}`, () => check(fixture, value));
  }
}

// DG-568 contract change: a gallery is on the text track, so R2 has nothing to demote or exempt
// (it was wide and exempt from R2). R2's demotion of a third full block is tested in
// web-reader-text-track.test.mjs.
test("07-rhythm: the gallery stands on the text track and no R2 line names it (DG-568)", async () => {
  const { placements, report } = await laidOut("07-rhythm");
  const gallery = placements.find((p) => p.block === "gallery#0");
  assert.equal(gallery.track, "body");
  assert.ok(
    !report.some((r) => r.block === "gallery#0" && r.rule === "R2"),
    "no R2 line for the gallery",
  );
});

// DG-568 contract change: the strip gallery was wide (full in a wide container); it is on the
// text track at every width now.
test("a margin block falls back to the body at every width (no margin track, DG-253), and a strip gallery is on the text track at every width (DG-568)", async () => {
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  const { layoutWebBody } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  const text = [
    ":::aside",
    "A note.",
    ":::",
    "",
    ":::gallery{style=strip}",
    "::image{src=asset:7c1d2e3f-0000-4000-8000-00000000000c alt=a}",
    ":::",
    "",
  ].join("\n");
  const { blocks } = readWebBody(text);
  const narrow = layoutWebBody(blocks, {});
  assert.deepEqual(
    narrow.placements.map((p) => [p.block, p.track, p.rule]),
    [
      ["aside#0", "body", "fallback"],
      ["gallery#0", "body", "table"],
    ],
  );
  const wide = layoutWebBody(blocks, { wide: true });
  assert.deepEqual(
    wide.placements.map((p) => [p.block, p.track, p.rule]),
    [
      ["aside#0", "body", "fallback"],
      ["gallery#0", "body", "table"],
    ],
  );
});

// DG-568 contract change: a long band was wide; it is on the text track, its tint still drawn
// a step beyond the text's edges (web-bands.css).
test("with a lane the margin track exists: margin blocks take it, and band[long] is on the text track (DG-372, DG-568)", async () => {
  // RS-33 contract 1 section 4 replaced DG-253's "no margin track at any width" for frames
  // with a lane; without a lane (the test above) a margin block still falls back to the body.
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  const { layoutWebBody } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  const text = [
    "Some text.",
    "",
    ":::aside",
    "A note.",
    ":::",
    "",
    ":::callout{placement=margin}",
    "A margin callout.",
    ":::",
    "",
  ].join("\n");
  const { blocks } = readWebBody(text);
  const lane = layoutWebBody(blocks, { wide: true, lane: true });
  assert.deepEqual(
    lane.placements.map((p) => [p.block, p.track]),
    [
      ["paragraph#0", "body"],
      ["aside#0", "margin"],
      ["callout#0", "margin"],
    ],
  );
  const band = {
    id: "band#0",
    role: "band",
    offset: 0,
    attributes: {},
    facts: {},
    marks: ["long"],
    children: [],
  };
  const placed = layoutWebBody([band], { wide: true }).placements[0];
  assert.equal(
    placed.track,
    "body",
    "a long band is on the text track, not full",
  );
  assert.ok(placed.flags.includes("long"), "its long mark is a flag");
});

test("an unknown directive and an HTML block fall back to the body", async () => {
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  const { layoutWebBody } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  const { blocks } = readWebBody(":::mystery\nText.\n:::\n\n<div>x</div>\n");
  const { placements } = layoutWebBody(blocks, { wide: true });
  assert.deepEqual(
    placements.map((p) => [p.role, p.track, p.rule]),
    [
      ["mystery", "body", "fallback"],
      ["html", "body", "fallback"],
    ],
  );
});

// DG-248: the menu's own keys of fixtures 01 and 02 (their other keys belong to later items).

test("01-roles-parse › headings: menu and inFaq (DG-248)", async () => {
  const expected = JSON.parse(
    readFileSync(`${dir}01-roles-parse.expected.json`, "utf8"),
  );
  const { headings } = await parsed("01-roles-parse");
  for (const want of expected.headings) {
    const heading = headings.find((h) => h.id === want.id);
    assert.ok(heading, `heading ${want.id}`);
    assert.equal(heading.level, want.level, `${want.id} level`);
    assert.deepEqual(heading.menu, want.menu, `${want.id} menu`);
    assert.equal(heading.inFaq, want.inFaq, `${want.id} inFaq`);
  }
});

test("01-roles-parse › frontMatter: customer-story is a kind, its hero split by default (DG-255)", async () => {
  const { readFrontMatter } = await load(
    "src/managed/document-front-matter.ts",
  );
  const { documentKind, frontMatterDiagnostics, heroVariantOf } = await load(
    "server/managed/document-kinds.mjs",
  );
  const { text } = await parsed("01-roles-parse");
  const value = readFrontMatter(text).value;
  const kind = documentKind(value.kind);
  assert.ok(kind, "customer-story is a document kind");
  // Contract §1: fields title, customer, industry and audience.
  assert.deepEqual(
    kind.fields.map((f) => f.name),
    ["title", "customer", "industry", "audience"],
  );
  // The fixture names title and customer; the kind and the front matter's
  // own keys are accepted, and only the two fields it leaves out are missing.
  assert.deepEqual(
    frontMatterDiagnostics(value).map((d) => `${d.code} ${d.path}`),
    ["missing-field industry", "missing-field audience"],
  );
  // Contract §1: without a written `hero` the kind's default, split, draws it.
  const { hero: _written, ...unset } = value;
  assert.equal(heroVariantOf(unset, undefined), "split");
});

test("02-roles-diagnostics › diagnosticsByToken: the menu's (DG-248)", async () => {
  const expected = JSON.parse(
    readFileSync(`${dir}02-roles-diagnostics.expected.json`, "utf8"),
  );
  const { text, diagnostics } = await parsed("02-roles-diagnostics");
  const mine = expected.diagnosticsByToken.filter((d) =>
    d.token.startsWith("::menu"),
  );
  assert.equal(mine.length, 2);
  for (const want of mine)
    assert.ok(
      diagnostics.some(
        (d) =>
          d.code === want.code &&
          d.severity === want.severity &&
          text.slice(d.range[0], d.range[1]) === want.token,
      ),
      `${want.code} on ${want.token}; got ${JSON.stringify(diagnostics.map((d) => [d.code, text.slice(d.range[0], d.range[1])]))}`,
    );
});

test("a menu title is 1 to 60 characters, in the front matter and on ::menu", async () => {
  const { frontMatterDiagnostics } = await load(
    "server/managed/document-kinds.mjs",
  );
  const codes = (value) =>
    frontMatterDiagnostics({ "menu-title": value }).map((d) => d.code);
  assert.deepEqual(codes("Capacity reference"), []);
  assert.deepEqual(codes(""), ["bad-value"]);
  assert.deepEqual(codes("x".repeat(61)), ["bad-value"]);
  assert.deepEqual(codes(7), ["bad-value"]);
  const { parseDocumentBody } = await load(
    "server/managed/document-references.mjs",
  );
  const long = parseDocumentBody(
    `## A {#a}\n::menu{title="${"x".repeat(61)}"}\n`,
    0,
  );
  assert.deepEqual(
    long.diagnostics.map((d) => d.code),
    ["bad-value"],
  );
  assert.equal(long.headings[0].menu, undefined, "a bad title renames nothing");
});

test("the menu of a document with no front matter, no ids and a hidden chapter", async () => {
  const { deriveWebMenu } = await load("src/managed/document-web/web-menu.ts");
  const text = [
    "## One",
    "### One a",
    "#### Too deep",
    "## Two",
    "::menu{hide=true}",
    "### Under two",
    "## Three",
    `:::callout{icon=${CALLOUT_ICON}}`,
    "### In a callout",
    ":::",
    "::include{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a}",
    "::include{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a section=x}",
    "",
  ].join("\n");
  const asked = [];
  const menu = deriveWebMenu(
    text,
    (include) => {
      asked.push(include.ordinal);
      return null;
    },
    "flow.md",
  );
  assert.equal(menu.root.title, "flow.md", "the page's name when nothing else");
  assert.equal(menu.chapterLevel, 2);
  assert.deepEqual(
    menu.groups.map((g) => [g.title, g.id, g.sections.map((s) => s.title)]),
    [
      ["One", null, ["One a"]],
      ["Three", null, []],
    ],
  );
  assert.deepEqual(
    asked,
    [0],
    "a section include is never read; a restricted one gives no group",
  );
  assert.deepEqual(menu.hiddenIds, [], "headings without ids are not listed");
  const offsets = menu.groups.map((g) => text.slice(g.offset, g.offset + 6));
  assert.deepEqual(
    offsets,
    ["## One", "## Thr"],
    "an entry points where its heading starts",
  );
});

// Decision 2026-10-28 (contract §3): a lone opening heading is the document's title.
const titleMenu = async (text, name = "page") => {
  const { deriveWebMenu } = await load("src/managed/document-web/web-menu.ts");
  return deriveWebMenu(text, () => null, name);
};
const shape = (menu) =>
  menu.groups.map((g) => [g.title, g.sections.map((s) => s.title)]);

test("a lone opening heading is the menu's title, its chapters one level below", async () => {
  const menu = await titleMenu(
    [
      "# Order platform {#top}",
      "Opening words.",
      "## Intake {#intake}",
      "### Forms",
      "### Checks",
      "## Delivery",
      "### Tracking",
      "#### Too deep",
      "## Billing",
      "",
    ].join("\n"),
  );
  assert.equal(menu.root.title, "Order platform");
  assert.equal(menu.chapterLevel, 2);
  assert.deepEqual(shape(menu), [
    ["Intake", ["Forms", "Checks"]],
    ["Delivery", ["Tracking"]],
    ["Billing", []],
  ]);
  assert.deepEqual(menu.hiddenIds, ["top"], "the title is no entry");
});

test("the front matter's title still names the menu over the title heading", async () => {
  const menu = await titleMenu(
    "---\ntitle: From the front matter\n---\n# In the text\n## One\n",
  );
  assert.equal(menu.root.title, "From the front matter");
  assert.deepEqual(shape(menu), [["One", []]]);
});

test("two top headings, or text before the first, keep the literal levels", async () => {
  assert.deepEqual(
    shape(await titleMenu("# One\n## One a\n# Two\n## Two a\n")),
    [
      ["One", ["One a"]],
      ["Two", ["Two a"]],
    ],
    "two # headings",
  );
  assert.deepEqual(
    shape(await titleMenu("Words first.\n\n# Only\n## Below\n")),
    [["Only", ["Below"]]],
    "the heading is not the first block",
  );
});

test("a title with no headings below it gives a bar with the name only", async () => {
  const menu = await titleMenu("# Just a title\n\nSome text.\n");
  assert.equal(menu.root.title, "Just a title");
  assert.deepEqual(menu.groups, []);
});

for (const doc of ["docs/layout-composition.md", "docs/managed-mcp.md"])
  test(`${doc}, unchanged: the menu reaches every heading the contents panel lists, and every h3`, async () => {
    const { parseDocumentBody, documentBodyStart } = await load(
      "server/managed/document-references.mjs",
    );
    const { plainWords } = await load("src/managed/document-web/web-menu.ts");
    const text = readFileSync(`${root}${doc}`, "utf8");
    const headings = parseDocumentBody(text, documentBodyStart(text)).headings;
    const levels = [...new Set(headings.map((h) => h.level))].sort();
    // The contents panel lists the two highest ranks (`contentsHeadings`).
    const panel = headings.filter((h) => levels.slice(0, 2).includes(h.level));
    const upToH3 = headings.filter((h) => h.level <= 3);
    const menu = await titleMenu(text);
    const reached = new Set([
      menu.root.title,
      ...menu.groups.flatMap((g) => [
        g.title,
        ...g.sections.map((s) => s.title),
      ]),
    ]);
    const missing = (list) =>
      list.map((h) => plainWords(h.text)).filter((t) => !reached.has(t));
    assert.ok(panel.length > 1 && upToH3.length >= panel.length);
    assert.deepEqual(missing(panel), [], "contents panel entries");
    assert.deepEqual(missing(upToH3), [], "h1 to h3");
    assert.ok(menu.groups.length > 1, "the bar has its chapters");
  });

// DG-375 (RS-33 contract 3 §3, "Narrow"): the bar's chapter row and its "More" overflow are
// retired at every width; the outline rail and the Contents control list every chapter.
test("chaptersThatFit is retired: no width counts chapters into More", async () => {
  const menu = await load("src/managed/document-web/web-menu.ts");
  assert.equal(
    menu.chaptersThatFit,
    undefined,
    "web-menu exports no overflow rule",
  );
  const source = readFileSync(
    `${root}src/managed/document-web/web-section-menu.tsx`,
    "utf8",
  );
  assert.doesNotMatch(source, /chaptersThatFit\(|web-section-menu-more/);
});

// DG-250: the metrics and faq rows of fixtures 01 and 02, ahead of the keys other items own.
const parsedFixture = async (fixture) => {
  const { parseDocumentBody } = await load(
    "server/managed/document-references.mjs",
  );
  const text = fixtureText(fixture);
  return { text, parsed: parseDocumentBody(text) };
};

test("01-roles-parse: the faq's questions are its headings, and metrics and faq parse clean", async () => {
  const { parsed } = await parsedFixture("01-roles-parse");
  const expected = JSON.parse(
    readFileSync(`${dir}01-roles-parse.expected.json`, "utf8"),
  ).headings.filter((h) => h.inFaq);
  assert.deepEqual(
    parsed.headings
      .filter((h) => h.inFaq)
      .map((h) => ({ level: h.level, id: h.id, inFaq: true })),
    expected.map(({ level, id }) => ({ level, id, inFaq: true })),
  );
  const own = parsed.directives
    .filter((d) => d.name === "metrics" || d.name === "faq")
    .map((d) => d.range);
  assert.equal(own.length, 2);
  assert.deepEqual(
    parsed.diagnostics.filter((d) =>
      own.some(([from, to]) => d.range[0] >= from && d.range[1] <= to),
    ),
    [],
  );
});

test("02-roles-diagnostics: the metrics and faq rows", async () => {
  const { text, parsed } = await parsedFixture("02-roles-diagnostics");
  const got = parsed.diagnostics.map((d) => ({
    code: d.code,
    severity: d.severity,
    token: text.slice(d.range[0], d.range[1]),
  }));
  for (const row of [
    { code: "not-in-enum", severity: "error", token: "5" },
    { code: "ragged", severity: "error", token: "1" },
    { code: "wrong-type", severity: "warning", token: ":::faq" },
  ])
    assert.ok(
      got.some((d) => JSON.stringify(d) === JSON.stringify(row)),
      `${JSON.stringify(row)} in ${JSON.stringify(got)}`,
    );
});

// Owner decision 2026-10-30 (DG-255, "Line up with text"): four metrics keep one track at every
// width, on a wide container too (it expected `full` there). DG-568 contract change: that track
// is the text track now (it was the wide track).
test("metrics keep the text track at every width, four columns too (DG-568)", async () => {
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  const { layoutWebBody } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  const metrics = (columns) =>
    `:::metrics{columns=${columns}}\nvalue,label\n1,a\n2,b\n3,c\n4,d\n:::\n`;
  const track = (text, options) =>
    layoutWebBody(readWebBody(text).blocks, options).placements.map((p) => [
      p.role,
      p.track,
    ]);
  assert.deepEqual(track(metrics(4), { wide: true }), [["metrics", "body"]]);
  assert.deepEqual(track(metrics(4), {}), [["metrics", "body"]]);
  assert.deepEqual(track(metrics(3), { wide: true }), [["metrics", "body"]]);
});

// DG-252: the gallery rows of fixtures 01 and 02, ahead of the keys other items own.
test("01-roles-parse: the gallery holds its four items and parses clean", async () => {
  const { parsed } = await parsedFixture("01-roles-parse");
  const gallery = parsed.directives.find((d) => d.name === "gallery");
  assert.equal(gallery.items, 4);
  const story = parsed.directives.find((d) => d.name === "story");
  assert.equal(story.expands, "steps", "a whole story expands to its steps");
  assert.equal(parsed.directives[story.parent], gallery);
  const [from, to] = gallery.range;
  assert.deepEqual(
    parsed.diagnostics.filter((d) => d.range[0] >= from && d.range[1] <= to),
    [],
  );
});

test("02-roles-diagnostics: the gallery rows", async () => {
  const { text, parsed } = await parsedFixture("02-roles-diagnostics");
  const got = parsed.diagnostics.map((d) => ({
    code: d.code,
    severity: d.severity,
    token: text.slice(d.range[0], d.range[1]),
  }));
  for (const row of [
    { code: "not-in-enum", severity: "error", token: "masonry" },
    {
      code: "wrong-type",
      severity: "error",
      token: "A paragraph is not an item.",
    },
  ])
    assert.ok(
      got.some((d) => JSON.stringify(d) === JSON.stringify(row)),
      `${JSON.stringify(row)} in ${JSON.stringify(got)}`,
    );
});

test("a gallery reports a heading and a nested block, never its items; a story with a step does not expand", async () => {
  const { parseDocumentBody } = await load(
    "server/managed/document-references.mjs",
  );
  const text = [
    ":::gallery{style=strip columns=2}",
    "::image{src=asset:7c1d2e3f-0000-4000-8000-00000000000c alt=A}",
    "",
    "## Not an item",
    ":::aside",
    "Inside the aside.",
    ":::",
    "::story{ref=ws/9ab1aaaa-0000-4000-8000-00000000000b step=st-2m1}",
    ":::",
    "",
  ].join("\n");
  const parsed = parseDocumentBody(text);
  const got = parsed.diagnostics.map((d) => [
    d.code,
    text.slice(d.range[0], d.range[1]),
  ]);
  assert.deepEqual(got, [
    ["wrong-type", "## Not an item"],
    ["wrong-type", ":::aside"],
  ]);
  assert.equal(parsed.directives[0].items, 2);
  const story = parsed.directives.find((d) => d.name === "story");
  assert.equal(story.expands, undefined);
});

test("a gallery prints by its style, and pages= overrides the style", async () => {
  const { galleryPrintForm } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  assert.equal(galleryPrintForm({}), "sheet");
  assert.equal(galleryPrintForm({ style: "grid" }), "sheet");
  assert.equal(galleryPrintForm({ style: "feature" }), "feature");
  assert.equal(galleryPrintForm({ style: "strip" }), "adaptive");
  assert.equal(
    galleryPrintForm({ style: "strip", pages: "sheet" }),
    "sheet",
    "pages= overrides the strip's adaptive form",
  );
  assert.equal(
    galleryPrintForm({ style: "grid", pages: "sequence" }),
    "sequence",
  );
  assert.equal(
    galleryPrintForm({ style: "feature", pages: "sequence" }),
    "sequence",
  );
});

test("an adaptive gallery prints one figure per page once a panel passes 55% of the page", async () => {
  const { adaptiveNeedsSequence } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  assert.equal(adaptiveNeedsSequence([100, 200], 1000), false);
  assert.equal(adaptiveNeedsSequence([100, 550], 1000), false, "at 55%");
  assert.equal(adaptiveNeedsSequence([100, 551], 1000), true);
  assert.equal(adaptiveNeedsSequence([], 1000), false);
  assert.equal(adaptiveNeedsSequence([900], 0), false, "no page measured");
});
