// DG-603: the design system read model's pure shaping (server/managed/design-systems.mjs).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import {
  boardOf,
  colourRows,
  contrastRows,
  countUses,
  healthItems,
  hexOf,
  MAX_USAGE_CHECKS,
  measurePieces,
  memberLabel,
  membersInOrder,
  roleGroup,
  roleLabel,
  systemDescription,
  systemDetail,
  typeRows,
  usageSummary,
  visibleSystems,
} from "../../server/managed/design-systems.mjs";
import {
  artworkPart,
  logosPart,
} from "../../server/managed/design-system-artwork-logos.mjs";
import { CONTRAST_PAIRS } from "../../src/spec/colour-contrast.mjs";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";
import { parse as parseYaml } from "yaml";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";

const IMAGE = `sha256:${"a".repeat(64)}`;

/** An effective theme with only the roles named, both schemes alike unless `dark` differs. */
const theme = (light, dark = light, extra = {}) => ({
  light: { roles: light },
  dark: { roles: dark },
  fonts: {
    display: '"Harbour Sans", system-ui',
    body: "system-ui, sans-serif",
  },
  logos: { primary: null, inverse: null },
  artwork: {},
  ...extra,
});

test("colours: resolved hex per mode, grouped by role name, labelled in words", () => {
  const rows = colourRows(
    theme(
      {
        "brand.surface-dark": "#102030",
        "brand.ink": "rgb(0 0 0)",
        "diagram.infra": "#ff0000",
        "brand.ring": "var(--primary)",
      },
      { "brand.surface-dark": "#203040" },
    ),
  );
  assert.deepEqual(
    rows.map((r) => [r.role, r.group, r.label, r.light, r.dark]),
    [
      ["brand.surface-dark", "surfaces", "Surface dark", "#102030", "#203040"],
      ["brand.ink", "text", "Ink", "#000000", "#000000"],
      ["diagram.infra", "accents", "Infrastructure", "#ff0000", "#ff0000"],
      ["brand.ring", "other", "Ring", "var(--primary)", "var(--primary)"],
    ],
  );
  assert.equal(hexOf("#33669980"), "#33669980");
  assert.equal(roleGroup("slide.highlight"), "accents");
  assert.equal(roleLabel("document.heading-2"), "Heading 2");
});

test("contrast: every pair once per scheme, failing and unmeasurable pairs told apart", () => {
  const rows = contrastRows(
    theme(
      { "diagram.typography": "#777777", "diagram.ground": "#888888" },
      { "diagram.typography": "#ffffff", "diagram.ground": "#000000" },
    ),
  );
  assert.equal(rows.length, CONTRAST_PAIRS.length * 2);
  const infra = (scheme) =>
    rows.find(
      (r) =>
        r.role === "diagram.typography" &&
        r.on === "diagram.ground" &&
        r.scheme === scheme,
    );
  assert.ok(infra("light"), "diagram.typography on diagram.ground is a pair");
  assert.equal(infra("light").kind, "text");
  assert.equal(infra("light").threshold, 4.5);
  assert.equal(infra("light").passes, false);
  assert.ok(infra("light").ratio < 4.5);
  assert.equal(infra("dark").ratio, 21);
  assert.equal(infra("dark").passes, true);
  const unmeasured = rows.find((r) => r.role === "brand.ink");
  assert.equal(unmeasured.ratio, null);
  assert.equal(unmeasured.passes, null);
});

test("type and logos: embedded weights, light and dark grounds, artwork urls", () => {
  const effective = theme(
    {},
    {},
    {
      typefaces: {
        "Harbour Sans": {
          files: [
            { file: IMAGE, weight: 700, style: "normal" },
            { file: IMAGE, weight: 400, style: "normal" },
          ],
        },
      },
      logos: { primary: "mark", inverse: null },
      artwork: {
        mark: { image: IMAGE, kind: "logo", label: "Harbour mark" },
        badge: { image: IMAGE, kind: "logo", tone: "dark" },
        wave: { image: IMAGE, kind: "background" },
      },
    },
  );
  assert.deepEqual(typeRows(effective), [
    {
      role: "heading",
      family: "Harbour Sans",
      weights: [400, 700],
      embedded: true,
    },
    { role: "body", family: "system-ui", weights: [], embedded: false },
  ]);
  // DG-605: the Logos part; a primary without a tone of its own is the light ground's logo.
  const logos = logosPart(effective);
  assert.deepEqual(
    [logos.light, logos.dark].map((v) => v && [v.id, v.ground, v.label, v.url]),
    [
      ["mark", "light", "Harbour mark", `/api/v1/theme-artwork?image=${IMAGE}`],
      ["badge", "dark", "Badge", `/api/v1/theme-artwork?image=${IMAGE}`],
    ],
  );
  const board = boardOf(effective);
  assert.equal(board.font, "Harbour Sans");
  assert.equal(board.counts.artwork, 3);
});

test("usage: by version (current marked, newest first) and by kind", () => {
  const usage = usageSummary(
    [
      { version: "1.2.0", kind: "story" },
      { version: "2.0.0", kind: "diagram" },
      { version: "1.10.0", kind: "story" },
      { version: "2.0.0", kind: "story" },
    ],
    "2.0.0",
  );
  assert.equal(usage.total, 4);
  assert.deepEqual(usage.byVersion, [
    { version: "2.0.0", count: 2, current: true },
    { version: "1.10.0", count: 1, current: false },
    { version: "1.2.0", count: 1, current: false },
  ]);
  assert.deepEqual(usage.byKind, [
    { kind: "story", count: 3 },
    { kind: "diagram", count: 1 },
  ]);
  assert.deepEqual(usageSummary([], "1.0.0").byVersion, [
    { version: "1.0.0", count: 0, current: true },
  ]);
});

test("health: ok items and warnings with their actions; base offers no upload or draft", () => {
  const contrast = [
    {
      role: "diagram.infra",
      on: "diagram.ground",
      kind: "graphic",
      scheme: "light",
      ratio: 2.8,
      threshold: 3,
      passes: false,
    },
    {
      role: "brand.ink",
      on: "brand.surface",
      kind: "text",
      scheme: "light",
      ratio: 12,
      threshold: 4.5,
      passes: true,
    },
  ];
  const type = [
    { role: "heading", family: "Harbour Sans", weights: [], embedded: false },
  ];
  // DG-605: Health reads the Logos part's slots (a primary logo, light only).
  const logos = logosPart({
    logos: { primary: "mark" },
    artwork: { mark: { image: IMAGE, kind: "logo" } },
  });
  const usage = {
    ...usageSummary([{ version: "1.0.0", kind: "story" }], "2.0.0"),
    complete: true,
  };
  const items = healthItems({ contrast, type, logos, usage });
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId.contrast.status, "warning");
  assert.equal(
    byId["contrast:diagram.infra:diagram.ground:light"].text,
    "Infrastructure on Ground is 2.8:1 in light mode (graphics need 3:1).",
  );
  assert.deepEqual(byId["contrast:diagram.infra:diagram.ground:light"].action, {
    kind: "fix-in-draft",
    page: "colours",
  });
  assert.equal(byId["logo-light"].status, "ok");
  assert.equal(byId["logo-light"].action, null);
  assert.deepEqual(byId["logo-dark"].action, { kind: "upload", page: "logos" });
  assert.deepEqual(byId.fonts.action, { kind: "upload", page: "type" });
  assert.deepEqual(byId.adoption.action, { kind: "open", page: "usage" });
  assert.equal(byId["usage-partial"], undefined);
  const base = healthItems({
    contrast: contrast.slice(1),
    type: [],
    logos: logosPart({}),
    usage: { ...usageSummary([], "1.0.0"), complete: false },
    builtIn: true,
  });
  const baseById = Object.fromEntries(base.map((i) => [i.id, i]));
  assert.equal(baseById.contrast.status, "ok");
  assert.equal(baseById.fonts.status, "ok");
  assert.equal(baseById.adoption.status, "ok");
  assert.equal(baseById["logo-dark"].action, null);
  assert.equal(baseById["usage-partial"].status, "warning");
});

test("detail: the built-in base resolves without a database and counts its members", () => {
  const detail = systemDetail(
    {
      id: "base",
      name: "base",
      label: "Base",
      official: true,
      lives: { area: "built-in", folderId: null, path: [] },
      isDefault: true,
      members: [],
    },
    mergeThemeLayers([]),
    { ...usageSummary([], "1.0.0"), complete: true },
  );
  assert.equal(detail.board.swatches.length, 6);
  assert.ok(
    detail.colours.families.reduce((sum, family) => sum + family.count, 0) > 50,
  );
  assert.equal(detail.colours.base, null, "base has no base to differ from");
  assert.deepEqual(detail.type.surfaces, ["slides", "documents", "diagrams"]);
  assert.equal(
    detail.type.scale.filter((step) => step.surface === "slides").length,
    0,
    "base has no story design, so no slide steps",
  );
  assert.deepEqual(detail.counts, {
    slideLayouts: 0,
    documentDesigns: 0,
    storyDesigns: 0,
  });
  assert.equal(detail.usage.complete, undefined);
  assert.deepEqual(detail.owners, []);
  assert.equal(detail.lastPublished, null);
});

test("a package's members are listed theme first, then story and document designs", () => {
  const stored = [
    { kind: "document-design", name: "paper" },
    { kind: "story-template", name: "deck" },
    { kind: "theme", name: "house" },
    { kind: "document-design", name: "brief" },
  ];
  assert.deepEqual(
    membersInOrder(stored).map((m) => m.name),
    ["house", "deck", "paper", "brief"],
  );
  assert.equal(stored[0].name, "paper", "the stored list is left as it was");
});

test("a system's description: the package's, else its theme's, else null", () => {
  assert.equal(
    systemDescription(
      { description: "Package words" },
      { description: "Theme words" },
    ),
    "Package words",
  );
  assert.equal(
    systemDescription({ name: "house" }, { description: "Theme words" }),
    "Theme words",
  );
  assert.equal(
    systemDescription({ description: "  " }, { description: "Theme words" }),
    "Theme words",
    "a blank package description is not authored",
  );
  assert.equal(systemDescription({}, {}), null);
  assert.equal(systemDescription({}, undefined), null);
});

test("a member's label: its manifest's authored label, else its humanized name", () => {
  assert.equal(
    memberLabel({ name: "house-notes" }, { label: "Meeting notes" }),
    "Meeting notes",
  );
  assert.equal(memberLabel({ name: "house-notes" }, {}), "House notes");
  assert.equal(memberLabel({ name: "white_paper" }, undefined), "White paper");
  assert.equal(memberLabel({ name: "brief" }, { label: "" }), "Brief");
});

/** `countUses` over `count` stories that each resolve through package `pkg` 1.0.0. */
const usesOf = (count, readsContent, prepare) => {
  const pkg = {
    documentId: "pkg",
    publicationId: "pkg-1",
    version: "1.0.0",
    members: [],
  };
  return countUses({
    designs: { packages: [pkg] },
    loaded: null,
    content: {
      truncated: new Set(),
      subjects: Array.from({ length: count }, (_, i) => ({
        documentId: `story-${i}`,
        kind: "story",
        group: "stories",
      })),
    },
    wanted: new Set(["pkg"]),
    readsContent,
    ...(prepare ? { prepare } : {}),
    resolve: async () => ({ package: { publicationId: "pkg-1" } }),
  });
};
const partialHealth = (uses) =>
  healthItems({
    contrast: [],
    type: [],
    logos: logosPart({}),
    usage: {
      ...usageSummary(uses.of("pkg"), "1.0.0"),
      complete: uses.complete,
    },
  }).find((item) => item.id === "usage-partial");

test("usage within its bound is complete and has no usage-partial item", async () => {
  const uses = await usesOf(3, async () => true);
  assert.equal(uses.complete, true);
  assert.equal(uses.of("pkg").length, 3);
  assert.equal(partialHealth(uses), undefined);
});

test("usage past the check bound is partial and says so", async () => {
  let asked = 0;
  const uses = await usesOf(MAX_USAGE_CHECKS + 1, async () => {
    asked += 1;
    return true;
  });
  assert.equal(asked, MAX_USAGE_CHECKS, "no more than the bound is authorized");
  assert.equal(uses.complete, false);
  assert.equal(uses.of("pkg").length, MAX_USAGE_CHECKS);
  assert.deepEqual(partialHealth(uses), {
    id: "usage-partial",
    status: "warning",
    text: "Usage counts only part of the workspace: there was more content than one read counts.",
    action: null,
  });
});

test("usage reads the subjects it authorizes in one set, before the first decision", async () => {
  // DG-603 (designAreaWalk timing): each decision answers from one set read of every subject
  // it decides, instead of its own statements per subject.
  const calls = [];
  const uses = await usesOf(
    MAX_USAGE_CHECKS + 2,
    async (subject) => {
      calls.push(["decide", subject.documentId]);
      return true;
    },
    async (subjects) => {
      calls.push(["prepare", subjects.map((s) => s.documentId)]);
    },
  );
  const prepared = calls.filter(([what]) => what === "prepare");
  assert.equal(prepared.length, 1, "one set read for the whole count");
  assert.deepEqual(calls[0], [
    "prepare",
    Array.from({ length: MAX_USAGE_CHECKS }, (_, i) => `story-${i}`),
  ]);
  assert.equal(calls.length, MAX_USAGE_CHECKS + 1, "every decision after it");
  assert.equal(uses.complete, false);
  // Nothing to authorize reads nothing.
  let asked = 0;
  await usesOf(
    0,
    async () => true,
    async () => (asked += 1),
  );
  assert.equal(asked, 0);
});

const overBudgetError = () =>
  Object.assign(new Error("budget"), { code: "read-budget-exceeded" });

test("a set read past the budget leaves usage to read each document, as before", async () => {
  // DG-603: never a worse answer than without the set read: the first K decisions still count
  // when the set read ran out of budget, and the count says it is partial.
  const K = 3;
  let asked = 0;
  const uses = await usesOf(
    5,
    async () => {
      asked += 1;
      if (asked > K) throw overBudgetError();
      return true;
    },
    async () => {
      throw overBudgetError();
    },
  );
  assert.equal(uses.of("pkg").length, K, "what was counted before it stopped");
  assert.equal(uses.complete, false);
  // Any other failure of the set read is thrown, not counted around.
  await assert.rejects(
    usesOf(
      1,
      async () => true,
      async () => {
        throw Object.assign(new Error("down"), { code: "unavailable" });
      },
    ),
    { code: "unavailable" },
  );
});

test("the systems are listed by their own decisions when their set read fails over budget", async () => {
  const candidates = ["a", "b", "c"].map((id) => ({
    documentId: `doc-${id}`,
    publicationId: `pub-${id}`,
  }));
  const decided = [];
  const visible = await visibleSystems(candidates, {
    mayRead: async (publicationId) => {
      decided.push(publicationId);
      return publicationId !== "pub-b";
    },
    prepare: async (ids) => {
      assert.deepEqual(ids, ["doc-a", "doc-b", "doc-c"]);
      throw overBudgetError();
    },
  });
  assert.deepEqual(decided, ["pub-a", "pub-b", "pub-c"]);
  assert.deepEqual(
    visible.map((entry) => entry.documentId),
    ["doc-a", "doc-c"],
  );
  // A failed statement aborts the transaction, so any other failure is thrown.
  await assert.rejects(
    visibleSystems(candidates, {
      mayRead: async () => true,
      prepare: async () => {
        throw Object.assign(new Error("down"), { code: "unavailable" });
      },
    }),
    { code: "unavailable" },
  );
  // No candidates, no set read.
  let prepared = 0;
  assert.deepEqual(
    await visibleSystems([], {
      mayRead: async () => true,
      prepare: async () => (prepared += 1),
    }),
    [],
  );
  assert.equal(prepared, 0);
});

test("usage that runs out of read budget is partial and says so", async () => {
  let asked = 0;
  const uses = await usesOf(5, async () => {
    asked += 1;
    if (asked === 3)
      throw Object.assign(new Error("budget"), {
        code: "read-budget-exceeded",
      });
    return true;
  });
  assert.equal(uses.complete, false);
  assert.equal(uses.of("pkg").length, 2, "what was counted before it stopped");
  assert.equal(partialHealth(uses)?.status, "warning");
  // Any other failure is not swallowed.
  await assert.rejects(
    usesOf(1, async () => {
      throw Object.assign(new Error("down"), { code: "unavailable" });
    }),
    { code: "unavailable" },
  );
});

// DG-605 review: a document the person may not read never names itself in an artwork piece's
// usage, even though its text places the piece (`artRefs`).
test("artwork usage leaves out a document refused by readsContent, in count and titles", async () => {
  const doc = (n, title, artRefs) => ({
    documentId: `00000000-0000-4000-8000-00000000000${n}`,
    kind: "doc",
    group: "documents",
    title,
    artRefs,
  });
  const hidden = doc(2, "Hidden plan", ["arcs", "mark"]);
  const uses = await countUses({
    designs: {
      packages: [
        {
          documentId: "pkg",
          publicationId: "pkg-1",
          version: "1.0.0",
          members: [],
        },
      ],
    },
    loaded: null,
    content: {
      truncated: new Set(),
      subjects: [
        doc(1, "Annual report", ["arcs"]),
        hidden,
        doc(3, "Cover letter", ["arcs"]),
      ],
    },
    wanted: new Set(["pkg"]),
    readsContent: async (subject) => subject !== hidden,
    resolve: async () => ({ package: { publicationId: "pkg-1" } }),
  });
  assert.equal(uses.complete, true);
  assert.equal(uses.of("pkg").length, 2);
  const effective = {
    artwork: {
      arcs: { image: IMAGE, format: "svg", kind: "element" },
      mark: { image: `sha256:${"b".repeat(64)}`, format: "svg", kind: "logo" },
    },
  };
  const measured = await measurePieces(
    { themeArtwork: { facts: async () => new Map() } },
    {
      tenantId: "t1",
      effective,
      placed: uses.piecesOf("pkg"),
      complete: uses.complete,
      designs: [],
    },
  );
  const pieces = new Map(
    artworkPart(effective, measured)
      .kinds.flatMap((group) => group.pieces)
      .map((piece) => [piece.id, piece]),
  );
  assert.equal(pieces.get("arcs").usage.count, 2);
  assert.deepEqual(
    pieces.get("arcs").usage.assets.map((asset) => asset.title),
    ["Annual report", "Cover letter"],
  );
  assert.equal(pieces.get("mark").usage.count, 0);
  assert.deepEqual(pieces.get("mark").usage.assets, []);
});

// DG-623: per design, the slides of each layout and the documents of each document design.
const STORY_DESIGN = {
  kind: "story-template",
  documentId: "11111111-0000-4000-8000-000000000001",
  name: "house-story",
};
const DOC_DESIGN = {
  kind: "document-design",
  documentId: "11111111-0000-4000-8000-000000000002",
  name: "house-paper",
};
const designPkg = {
  documentId: "pkg",
  publicationId: "pkg-1",
  version: "1.0.0",
  members: [STORY_DESIGN, DOC_DESIGN],
};
const storyManifest = { kinds: { pitch: { defaultLayout: "agenda" } } };
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/**
 * A resolution as `resolveSubject` answers it: content naming no design of its own resolves
 * through the tenant default (`defaults`), which `resolveSubject` applies (its own tests and the
 * database suite `hosted-design-systems` prove that rule end to end).
 */
const designResolve = (defaults) => async (subject) => {
  const own =
    subject.kind === "story" ? subject.data?.template : subject.data?.design;
  const name =
    own ??
    (subject.kind === "story" ? defaults.storyDesign : defaults.documentDesign);
  if (!name) return null;
  return {
    package: { publicationId: "pkg-1" },
    design: {
      kind: subject.kind === "story" ? "story-template" : "document-design",
      name,
      version: "1.0.0",
      manifest: subject.kind === "story" ? storyManifest : {},
    },
  };
};
const slideLayouts = (named, unset = 0, over = false) => ({
  named: new Map(Object.entries(named)),
  unset,
  over,
});
const designUses = (
  subjects,
  { readsContent = async () => true, truncated = [] } = {},
) =>
  countUses({
    designs: { packages: [designPkg] },
    loaded: null,
    content: { truncated: new Set(truncated), subjects },
    wanted: new Set(["pkg"]),
    readsContent,
    resolve: designResolve({
      storyDesign: "house-story",
      documentDesign: "house-paper",
    }),
  });

test("DG-623: layouts count readable slides per story; a story without its own design counts under the tenant default", async () => {
  const uses = await designUses(
    [
      {
        documentId: uid(1),
        kind: "story",
        group: "stories",
        title: "Own design",
        data: { template: "house-story", kind: "pitch" },
        slideLayouts: slideLayouts({ cover: 1 }, 2),
      },
      {
        documentId: uid(2),
        kind: "story",
        group: "stories",
        title: "Tenant default",
        data: {},
        slideLayouts: slideLayouts({ cover: 3 }, 1),
      },
      {
        documentId: uid(3),
        kind: "story",
        group: "stories",
        title: "Unreadable",
        data: {},
        slideLayouts: slideLayouts({ cover: 50 }),
      },
      {
        documentId: uid(4),
        kind: "story",
        group: "stories",
        title: "Other design",
        data: { template: "elsewhere" },
        slideLayouts: slideLayouts({ cover: 9 }),
      },
    ],
    { readsContent: async (subject) => subject.documentId !== uid(3) },
  );
  const { layouts } = uses.designsOf(designPkg);
  const story = layouts.get(STORY_DESIGN.documentId);
  assert.equal(
    story.cover.slides,
    4,
    "own design 1 + tenant default 3; unreadable and others left out",
  );
  assert.deepEqual(
    story.cover.stories.map((s) => [s.title, s.slides]),
    [
      ["Own design", 1],
      ["Tenant default", 3],
    ],
  );
  assert.equal(
    story.agenda.slides,
    2,
    "a pitch's unset slides draw its kind's default layout",
  );
  assert.equal(story["title-content"].slides, 1, "else the fallback layout");
});

test("DG-623: document designs list their readable documents, the tenant default's included", async () => {
  const uses = await designUses(
    [
      {
        documentId: uid(5),
        kind: "doc",
        group: "documents",
        title: "Own",
        data: { design: "house-paper" },
      },
      {
        documentId: uid(6),
        kind: "doc",
        group: "documents",
        title: "Default",
        data: {},
      },
      {
        documentId: uid(7),
        kind: "doc",
        group: "documents",
        title: "Hidden",
        data: {},
      },
    ],
    { readsContent: async (subject) => subject.documentId !== uid(7) },
  );
  const { documents } = uses.designsOf(designPkg);
  assert.deepEqual(
    documents.get(DOC_DESIGN.documentId).map((d) => d.title),
    ["Own", "Default"],
  );
});

test("DG-623: a story past the slide bound nulls every layout's count, never undercounts; documents stay counted", async () => {
  const uses = await designUses([
    {
      documentId: uid(1),
      kind: "story",
      group: "stories",
      title: "Normal",
      data: {},
      slideLayouts: slideLayouts({ cover: 2 }),
    },
    {
      documentId: uid(2),
      kind: "story",
      group: "stories",
      title: "Huge",
      data: {},
      slideLayouts: slideLayouts({}, 0, true),
    },
    {
      documentId: uid(3),
      kind: "doc",
      group: "documents",
      title: "Paper",
      data: {},
    },
  ]);
  const both = uses.designsOf(designPkg);
  assert.equal(both.layouts, null);
  assert.equal(both.documents.get(DOC_DESIGN.documentId).length, 1);
  const detail = systemDetail(
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "house",
      label: "House",
      official: true,
      lives: { area: "design", folderId: null, path: [] },
      isDefault: false,
      members: [STORY_DESIGN, DOC_DESIGN].map((m) => ({
        ...m,
        label: m.name,
        version: "1.0.0",
        publicationId: `pub-${m.name}`,
      })),
    },
    mergeThemeLayers([]),
    { ...usageSummary([], "1.0.0"), complete: true },
    {},
    new Map([
      [STORY_DESIGN.documentId, parseYaml(CORPORATE_1_1_2)],
      [DOC_DESIGN.documentId, { family: "plain" }],
    ]),
    both,
  );
  for (const layout of detail.slides.designs[0].layouts) {
    assert.equal(layout.usage, null);
    assert.equal(layout.stories, null);
  }
  assert.equal(detail.documents.designs[0].usage.documents, 1);
});

test("DG-623: a partial read counts no design at all", async () => {
  const uses = await designUses(
    [
      {
        documentId: uid(1),
        kind: "story",
        group: "stories",
        title: "Counted",
        data: {},
        slideLayouts: slideLayouts({ cover: 2 }),
      },
    ],
    { truncated: ["stories"] },
  );
  assert.equal(uses.complete, false);
  assert.deepEqual(uses.designsOf(designPkg), {
    layouts: null,
    documents: null,
  });
});

test("board: every swatch is #rrggbb; Base's variable alias is left out, not passed through", () => {
  const base = mergeThemeLayers([]);
  const swatches = boardOf(base).swatches;
  assert.ok(swatches.length > 0);
  for (const swatch of swatches) {
    assert.match(swatch.light, /^#[0-9a-f]{6}$/, swatch.role);
    assert.match(swatch.dark, /^#[0-9a-f]{6}$/, swatch.role);
  }
  const filled = boardOf(
    theme({
      "brand.surface": "#ffffff",
      "brand.accent-2": "var(--primary)",
      "brand.ring": "#336699",
    }),
  );
  assert.deepEqual(
    filled.swatches.map((s) => s.role),
    ["brand.surface", "brand.ring"],
  );
});

// DG-618: Base's dark surface, strong ink and second accent are real colours (owner decision
// 2026-12-19, option A: the sidebar, the foreground and the info text), and its text accent,
// contrast and diagram other and muted follow Corporate's mapping (owner decision "Base colours:
// Match Corporate"; the lime primary stays a fill, never text on white). Health for Base reports
// no failing contrast pair in either scheme.
test("Base: its shipped role values pass every contrast pair in light and dark", () => {
  const base = mergeThemeLayers([]);
  const shipped = {
    light: {
      "brand.surface-dark": "oklch(0.3 0.021 257)",
      "brand.ink-strong": "oklch(0.3 0.021 257)",
      "brand.accent-2": "oklch(0.482 0.114 237.3)",
      "brand.accent": "oklch(0.44 0.14 116.5)",
      "brand.contrast": "oklch(0.545 0.12 237.3)",
      "diagram.other": "oklch(0.715 0.084 241.8)",
      "diagram.muted": "oklch(0.705 0.009 247.7)",
    },
    dark: {
      "brand.surface-dark": "oklch(0.18 0.012 257)",
      "brand.ink-strong": "oklch(0.95 0.004 257)",
      "brand.accent-2": "oklch(0.745 0.13 237.3)",
      "brand.accent": "oklch(0.86 0.14 116.5)",
      "brand.contrast": "oklch(0.685 0.148 237.3)",
      "diagram.other": "oklch(0.715 0.084 241.8)",
      "diagram.muted": "oklch(0.705 0.009 247.7)",
    },
  };
  for (const scheme of ["light", "dark"])
    for (const [role, value] of Object.entries(shipped[scheme]))
      assert.equal(base[scheme].roles[role], value, `${scheme} ${role}`);
  const rows = contrastRows(base);
  const touched = new Set(Object.keys(shipped.light));
  const reached = rows.filter(
    (row) =>
      touched.has(row.role) ||
      touched.has(row.on) ||
      ["slide.ink-strong", "document.heading-3", "brand.accent-2-ink"].includes(
        row.role,
      ),
  );
  assert.ok(
    reached.length >= 12,
    "the changed roles reach pairs in both schemes",
  );
  for (const row of reached)
    assert.notEqual(
      row.passes,
      null,
      `${row.role} on ${row.on} (${row.scheme}) is measured`,
    );
  const failing = rows
    .filter((row) => row.passes === false)
    .map((row) => `${row.role} on ${row.on} (${row.scheme}) ${row.ratio}`);
  assert.deepEqual(failing, []);
  // The lime primary stays a fill: the vendor-cloud zone keeps it.
  assert.equal(
    base.light.roles["diagram.zone-vendor-cloud"],
    "oklch(0.875 0.148 116.5)",
  );
  const health = healthItems({
    contrast: rows,
    type: [],
    logos: [],
    usage: { ...usageSummary([], "1.0.0"), complete: true },
    builtIn: true,
  });
  assert.equal(health.find((item) => item.id === "contrast").status, "ok");
});

/** A package system's fields, as `loadDesignSystems` builds them. */
const packageSystem = (extra = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "house",
  label: "House",
  official: true,
  lives: { area: "design", folderId: null, path: [] },
  isDefault: false,
  members: [],
  ...extra,
});

/** The failing measures the Colours part shows, once per row and scheme. */
const failingOnColoursPage = (colours) =>
  colours.families
    .flatMap((family) => family.groups.flatMap((group) => group.rows))
    .filter((row) => row.contrast)
    .flatMap((row) => [row.contrast.light, row.contrast.dark])
    .filter((measure) => measure.passes === false).length;

test("DG-604: Health counts the contrast pairs the Colours page measured, var() roles read through their tokens", () => {
  const effective = mergeThemeLayers([
    {
      origin: "theme",
      layer: {
        brand: {
          surface: { light: "#ffffff", dark: "#11151a" },
          muted: { light: "#d0d0d0", dark: "#3a3a3a" },
        },
      },
    },
  ]);
  // A role authored as a token: the measure reads the token's colour, not "unmeasurable".
  effective.light.tokens = {
    ...effective.light.tokens,
    "--ink-test": "#eeeeee",
  };
  effective.light.roles = {
    ...effective.light.roles,
    "brand.ink": "var(--ink-test)",
  };
  const usage = { ...usageSummary([], "1.0.0"), complete: true };
  const detail = systemDetail(packageSystem(), effective, usage);
  const failing = failingOnColoursPage(detail.colours);
  assert.ok(failing >= 3, "muted in both schemes and the token ink fail");
  const ink = detail.contrast.find(
    (r) => r.role === "brand.ink" && r.scheme === "light",
  );
  assert.equal(
    ink.passes,
    false,
    "the var() ink is measured through its token",
  );
  assert.equal(
    detail.contrast.filter((r) => r.passes === false).length,
    failing,
    "Health and the Colours page count the same failing pairs",
  );
  const health = detail.health.find((item) => item.id === "contrast");
  assert.match(health.text, new RegExp(`^${failing} of `));
  assert.equal(
    detail.health.filter((item) => item.id.startsWith("contrast:")).length,
    failing,
  );
  assert.deepEqual(contrastRows(effective, detail.colours), detail.contrast);
});

test("DG-604: a package system's detail notes what differs from base and takes its story design's slide scale", () => {
  const effective = mergeThemeLayers([
    {
      origin: "theme",
      layer: { brand: { accent: { light: "#cc3300", dark: "#ff6633" } } },
    },
  ]);
  const detail = systemDetail(
    packageSystem({
      slides: { scale: { title: 44, body: 18 }, fonts: { weights: {} } },
    }),
    effective,
    { ...usageSummary([], "1.0.0"), complete: true },
  );
  assert.equal(detail.colours.base.id, "base");
  assert.ok(detail.colours.base.changed >= 1);
  assert.ok(detail.colours.base.total > detail.colours.base.changed);
  assert.deepEqual(
    detail.type.scale
      .filter((step) => step.surface === "slides")
      .map((step) => [step.id, step.size]),
    [
      ["slide-title", 44],
      ["slide-body", 18],
    ],
  );
});

test("DG-604: the detail with its Colours and Type parts matches the API contract's DesignSystem", async () => {
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validate = ajv.compile({
    $ref: "#/components/schemas/DesignSystem",
    components: contract.components,
  });
  const usage = { ...usageSummary([], "1.0.0"), complete: true };
  const base = systemDetail(
    {
      id: "base",
      name: "base",
      label: "Base",
      official: true,
      lives: { area: "built-in", folderId: null, path: [] },
      isDefault: true,
      members: [],
    },
    mergeThemeLayers([]),
    usage,
  );
  const house = systemDetail(
    packageSystem({
      slides: { scale: { display: 88, title: 44, body: 18 }, fonts: {} },
    }),
    mergeThemeLayers([
      {
        origin: "theme",
        layer: { brand: { accent: { light: "#cc3300", dark: "#ff6633" } } },
      },
    ]),
    usage,
  );
  // DG-605: a system with artwork and logos, so the parts are checked with content in them.
  const pictured = systemDetail(
    packageSystem(),
    {
      ...mergeThemeLayers([]),
      logos: { primary: "mark" },
      artwork: {
        mark: { image: IMAGE, kind: "logo", format: "svg", tone: "any" },
        wave: {
          image: IMAGE,
          kind: "background",
          format: "png",
          anchor: "top-right",
          bleed: true,
          tone: "light",
          description: "Waves",
        },
      },
    },
    usage,
  );
  assert.equal(pictured.artwork.total, 2);
  assert.equal(pictured.logos.dark?.id, "mark");
  for (const detail of [base, house, pictured])
    assert.ok(validate(detail), JSON.stringify(validate.errors?.slice(0, 3)));
  // The new shape itself: a contract without the parts, or a read without them, fails here.
  const parts = contract.components.schemas.DesignSystem.properties;
  assert.equal(parts.colours?.type, "object");
  assert.equal(parts.colours.properties?.families?.type, "array");
  assert.equal(parts.type?.type, "object");
  assert.equal(parts.type.properties?.scale?.type, "array");
  // DG-605: the Artwork and Logos parts.
  assert.equal(parts.artwork?.type, "object");
  assert.equal(parts.artwork.properties?.kinds?.type, "array");
  assert.equal(parts.logos?.type, "object");
  assert.deepEqual(parts.logos.required, [
    "light",
    "dark",
    "others",
    "clearSpace",
    "sizes",
    "minWidth",
  ]);
  for (const detail of [base, house]) {
    assert.ok(Array.isArray(detail.colours?.families), "colours.families");
    assert.ok(detail.colours.families.length > 0, "colours has families");
    assert.ok(Array.isArray(detail.colours.pairs.inks), "the pairs matrix");
    assert.ok(Array.isArray(detail.type?.families), "type.families");
    assert.ok(Array.isArray(detail.type.scale), "type.scale");
    assert.ok(Array.isArray(detail.artwork?.kinds), "artwork.kinds");
    assert.ok(Array.isArray(detail.logos?.others), "logos.others");
    assert.ok(Array.isArray(detail.logos.sizes), "logos.sizes");
  }
  // Base has no story design, so only the house system's scale carries the slide rows.
  for (const surface of ["documents", "diagrams"])
    assert.ok(
      base.type.scale.some((row) => row.surface === surface),
      `the ${surface} type scale`,
    );
  for (const surface of ["slides", "documents", "diagrams"])
    assert.ok(
      house.type.scale.some((row) => row.surface === surface),
      `the ${surface} type scale of the house system`,
    );
});

test("DG-606: the detail with its Slides, Documents and Diagrams parts matches the API contract's DesignSystem", async () => {
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validate = ajv.compile({
    $ref: "#/components/schemas/DesignSystem",
    components: contract.components,
  });
  const usage = { ...usageSummary([], "1.0.0"), complete: true };
  const PUBLICATION = "22222222-2222-4222-8222-222222222222";
  const story = {
    kind: "story-template",
    documentId: "33333333-3333-4333-8333-333333333333",
    name: "house-story",
    label: "House story",
    version: "1.1.2",
    publicationId: PUBLICATION,
  };
  const paper = {
    kind: "document-design",
    documentId: "44444444-4444-4444-8444-444444444444",
    name: "paper",
    label: "Paper",
    version: "1.0.0",
    publicationId: PUBLICATION,
  };
  // A story design whose stored text is unreadable is left out, never half drawn.
  const broken = {
    ...story,
    documentId: "55555555-5555-4555-8555-555555555555",
    name: "broken-story",
    label: "Broken story",
  };
  const manifests = new Map([
    [story.documentId, parseYaml(CORPORATE_1_1_2)],
    [
      paper.documentId,
      {
        family: "whitepaper",
        contents: false,
        zones: {
          "cover-logo": {
            on: "cover",
            anchor: "top-left",
            size: 40,
            content: { logo: "mark" },
          },
          "closing-band": {
            on: "closing",
            bleed: true,
            rect: { x: 0, y: 700, w: 595, h: 142 },
            content: { art: "wave" },
          },
        },
      },
    ],
  ]);
  const effective = mergeThemeLayers([
    {
      origin: "theme",
      layer: { brand: { accent: { light: "#cc3300", dark: "#ff6633" } } },
    },
  ]);
  const detail = systemDetail(
    packageSystem({ members: [story, paper, broken] }),
    effective,
    usage,
    {},
    manifests,
  );
  const emptyPackage = systemDetail(
    packageSystem({ members: [] }),
    mergeThemeLayers([]),
    usage,
  );
  // DG-623: a counted read (stories and documents named) meets the contract too.
  const named = (n) => `66666666-6666-4666-8666-${String(n).padStart(12, "0")}`;
  const counted = systemDetail(
    packageSystem({ members: [story, paper] }),
    effective,
    usage,
    {},
    manifests,
    {
      layouts: new Map([
        [
          story.documentId,
          {
            cover: {
              slides: 9,
              stories: Array.from({ length: 7 }, (_, i) => ({
                id: named(i + 1),
                title: `Story ${i + 1}`,
                slides: i,
              })),
            },
          },
        ],
      ]),
      documents: new Map([
        [paper.documentId, [{ id: named(9), title: "A paper" }]],
      ]),
    },
  );
  const cover = counted.slides.designs[0].layouts.find((l) => l.id === "cover");
  assert.equal(cover.usage, 9);
  assert.equal(cover.stories.count, 7);
  assert.equal(cover.stories.assets.length, 5);
  assert.equal(counted.slides.designs[0].theme, "corporate");
  assert.deepEqual(counted.documents.designs[0].usage, {
    documents: 1,
    assets: [{ id: named(9), title: "A paper" }],
  });
  for (const one of [detail, emptyPackage, counted])
    assert.ok(validate(one), JSON.stringify(validate.errors?.slice(0, 3)));

  // The new shape itself: a contract without the parts, or a read without them, fails here.
  const parts = contract.components.schemas.DesignSystem.properties;
  assert.equal(parts.slides?.type, "object");
  assert.deepEqual(parts.slides.required, ["layoutCount", "designs"]);
  assert.equal(parts.documents?.type, "object");
  assert.deepEqual(parts.documents.required, ["designs", "total"]);
  assert.equal(parts.diagrams?.type, "object");
  assert.deepEqual(parts.diagrams.required, [
    "lens",
    "authored",
    "nodes",
    "flows",
    "zones",
    "infrastructure",
    "counts",
  ]);
  for (const key of ["slides", "documents", "diagrams"])
    assert.ok(
      contract.components.schemas.DesignSystem.required.includes(key),
      `${key} is required`,
    );

  // Slides: the readable story design alone, its layouts counted from the read part.
  assert.deepEqual(
    detail.slides.designs.map((d) => d.documentId),
    [story.documentId],
  );
  const [design] = detail.slides.designs;
  assert.ok(design.layouts.length > 0, "the story design has layouts");
  assert.equal(design.layoutCount, design.layouts.length);
  assert.equal(detail.slides.layoutCount, design.layoutCount);
  assert.equal(
    detail.counts.slideLayouts,
    detail.slides.layoutCount,
    "the overview's count has one source: the Slides part",
  );
  assert.ok(
    design.layouts.every((layout) => layout.usage === null),
    "layout usage is not measured: null, never 0",
  );
  assert.equal(typeof design.waitingScreen.present, "boolean");
  assert.deepEqual(emptyPackage.slides, { layoutCount: 0, designs: [] });

  // Documents: one design, its two placed parts and the pages it draws; no theme colours.
  assert.equal(detail.documents.total, 1);
  const [doc] = detail.documents.designs;
  assert.equal(doc.label, "Paper");
  assert.equal(doc.family, "whitepaper");
  assert.equal(doc.contents, false);
  assert.deepEqual(
    doc.pages.map((page) => page.kind),
    ["cover", "chapter", "closing"],
  );
  assert.deepEqual(
    doc.parts.map((part) => [part.id, part.content]),
    [
      ["cover-logo", "logo"],
      ["closing-band", "art"],
    ],
  );
  assert.equal(doc.usage.documents, null);
  assert.doesNotMatch(JSON.stringify(detail.documents), /#[0-9a-f]{6}/i);
  assert.deepEqual(emptyPackage.documents, { designs: [], total: 0 });

  // Diagrams: node, flow, zone and infrastructure styles in the technical lens.
  assert.equal(detail.diagrams.lens, "technical");
  assert.deepEqual(
    detail.diagrams.nodes.map((node) => node.id),
    ["hero", "other"],
  );
  assert.deepEqual(
    detail.diagrams.flows.map((flow) => flow.id),
    ["data", "control"],
  );
  assert.equal(detail.diagrams.counts.nodes, 2);
  assert.equal(detail.diagrams.counts.flows, 2);
  assert.ok(detail.diagrams.zones.accentHeight >= 0);
  for (const pair of [
    ...detail.diagrams.nodes.flatMap((node) => [node.fill, node.text]),
    ...detail.diagrams.flows.map((flow) => flow.stroke),
    detail.diagrams.zones.fill,
    detail.diagrams.infrastructure.fill,
  ].filter(Boolean)) {
    assert.match(pair.light, /^#[0-9a-f]{6}$/);
    assert.match(pair.dark, /^#[0-9a-f]{6}$/);
  }
});

test("DG-603 carry-over 6: readability is decided before the system cap", async () => {
  const { firstReadable } =
    await import("../../server/managed/design-systems.mjs");
  // Three unreadable packages sort before the two readable ones; a cap of 2 still lists both.
  const entries = ["a", "b", "c", "d", "e"].map((id) => ({
    publicationId: id,
  }));
  const readable = new Set(["d", "e"]);
  const shown = await firstReadable(entries, async (id) => readable.has(id), 2);
  assert.deepEqual(
    shown.map((e) => e.publicationId),
    ["d", "e"],
  );
  // The cap still holds.
  assert.equal((await firstReadable(entries, async () => true, 2)).length, 2);
});

test("DG-603 carry-over 3: a member the reader may not read is not listed", async () => {
  const { readableMembers } =
    await import("../../server/managed/design-systems.mjs");
  const members = [
    { kind: "theme", name: "corporate", publicationId: "t" },
    { kind: "story-template", name: "secret", publicationId: "s" },
  ];
  assert.deepEqual(
    (await readableMembers(members, async (id) => id !== "s")).map(
      (m) => m.name,
    ),
    ["corporate"],
  );
});

// DG-619: the sidebar's list of systems shows only names. Before, it read the full list, which
// loads every design publication, reads all readable content, builds the follower index and
// counts each system's usage, on every page with the Design branch open. The names listing
// reads the package publications and decides each package, nothing more.
test("DG-619: the names listing reads no content and counts no usage, and answers names in the list's order", async () => {
  // Imported here, not above, so only this test fails where the listing is missing.
  const { loadDesignSystemNames } =
    await import("../../server/managed/design-systems.mjs");
  const { packageText, forgetPackagePublication } =
    await import("../../server/managed/design-packages.mjs");
  forgetPackagePublication();
  const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const pkg = (n, manifest, { current = true, theme = id(n + 5) } = {}) => ({
    publicationId: id(n),
    documentId: id(n + 3),
    revisionId: id(n),
    createdAt: "2026-12-01T00:00:00.000Z",
    number: 1,
    current,
    text: packageText({
      version: "1.0.0",
      theme: manifest.package,
      "theme-version": "1.0.0",
      ...manifest,
    }),
    members: [
      {
        kind: "theme",
        name: manifest.package,
        version: "1.0.0",
        memberPublicationId: id(n + 1),
        memberDocumentId: theme,
      },
    ],
  });
  const rows = [
    pkg(1, { package: "zebra-brand" }),
    pkg(2, { package: "acme", label: "Acme Corporate" }),
    pkg(3, { package: "hidden-one" }),
    pkg(4, { package: "old-one" }, { current: false }),
  ];
  const usageWork = [];
  const designRecords = new Proxy(
    {
      packagePublications: async ({ limit }) => {
        assert.ok(limit > 0);
        return rows;
      },
    },
    {
      get(target, key) {
        if (key in target) return target[key];
        if (typeof key === "symbol" || key === "then") return undefined;
        return async () => {
          usageWork.push(String(key));
          throw new Error(`the names listing read designRecords.${key}`);
        };
      },
    },
  );
  const tx = new Proxy(
    { designRecords },
    {
      get(target, key) {
        if (key in target) return target[key];
        if (typeof key === "symbol" || key === "then") return undefined;
        usageWork.push(String(key));
        throw new Error(`the names listing read tx.${key}`);
      },
    },
  );
  const decided = [];
  const names = await loadDesignSystemNames(tx, {
    mayRead: async (publicationId) => {
      decided.push(publicationId);
      return publicationId !== id(3);
    },
    // acme's theme is the tenant default.
    defaultThemeId: id(7),
    place: async (entry) => ({ official: entry.name !== "zebra-brand" }),
  });
  assert.deepEqual(usageWork, []);
  // Each current package is decided once; a former version is never a system.
  assert.deepEqual(decided.sort(), [id(1), id(2), id(3)]);
  assert.deepEqual(names, [
    {
      id: id(5),
      name: "acme",
      label: "Acme Corporate",
      official: true,
      isDefault: true,
    },
    {
      id: "base",
      name: "base",
      label: "Base",
      official: true,
      isDefault: false,
    },
    {
      id: id(4),
      name: "zebra-brand",
      label: "Zebra brand",
      official: false,
      isDefault: false,
    },
  ]);

  // The answer is the contract's DesignSystemNames, and not its full list.
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const shapeOf = (name) =>
    ajv.compile({
      $ref: `#/components/schemas/${name}`,
      components: contract.components,
    });
  const namesShape = shapeOf("DesignSystemNames");
  assert.ok(
    namesShape({ systems: names }),
    JSON.stringify(namesShape.errors?.slice(0, 3)),
  );
  assert.equal(shapeOf("DesignSystemList")({ systems: names }), false);
  const list = contract.paths["/api/v1/design-systems"].get;
  assert.deepEqual(
    list.parameters.map((p) => [p.name, p.in, p.schema.enum]),
    [["view", "query", ["names"]]],
  );

  // Without a default theme, base is the default.
  forgetPackagePublication();
  const plain = await loadDesignSystemNames(tx, {
    mayRead: async () => true,
    defaultThemeId: null,
    place: async () => ({ official: false }),
  });
  assert.deepEqual(
    plain.map((s) => [s.id, s.isDefault]),
    [
      ["base", true],
      [id(5), false],
      [id(6), false],
      [id(4), false],
    ],
  );
  assert.deepEqual(usageWork, []);
  forgetPackagePublication();
});

// DG-625: `?view=without-usage` on the one-system route.
test("DG-625: the one-system route passes its view on, and refuses any other value", async () => {
  const { personalAdapter, personalRoutes } =
    await import("../../server/managed/routes/personal.mjs");
  const { COOKIE_NAMES } =
    await import("../../server/managed/routes/transport.mjs");
  const ACTOR = { id: "reader", tenantId: "T" };
  const calls = [];
  const personal = personalAdapter({
    folderServices: {
      async ensurePersonalArea() {},
      async ensurePublicArea() {},
    },
    readServices: {
      async personal() {},
      async shared() {},
      async public() {},
      async designSystem(input) {
        calls.push(input);
        return { system: input.system };
      },
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
  });
  const route = personalRoutes.find((r) => r.name === "design-system-get");
  const call = async (query) => {
    let status = null;
    await route.handler({
      req: {
        method: "GET",
        url: `/api/v1/design-systems/base${query}`,
        headersDistinct: { cookie: [`${COOKIE_NAMES.session}=session-token`] },
      },
      res: {
        setHeader() {},
        writeHead(code) {
          status = code;
        },
        end() {},
      },
      params: { system: "base" },
      dependencies: {
        identity: { authenticate: async () => ACTOR },
        personal,
      },
    });
    return status;
  };
  assert.equal(await call(""), 200);
  assert.equal(await call("?view=without-usage"), 200);
  assert.deepEqual(calls, [
    { actor: ACTOR, system: "base" },
    { actor: ACTOR, system: "base", view: "without-usage" },
  ]);
  // A value the route does not know never reaches the read, let alone the whole answer.
  for (const query of ["?view=names", "?view=", "?view=Without-usage"]) {
    const answer = await call(query).catch((error) => error.status);
    assert.equal(answer, 400, query);
  }
  assert.equal(calls.length, 2);
});

// DG-610: the off-brand assets of a system, over `countUses`.
const offBrandSubject = (n, brand, over = {}) => ({
  documentId: uid(n),
  kind: "diagram",
  group: "diagrams",
  title: `Plan ${n}`,
  brand,
  data: {},
  ...over,
});
/** `offBrandOf` the package and its summary, as one reader gets them. */
const offBrandUses = async (subjects, readsContent = async () => true) => {
  const uses = await countUses({
    designs: { packages: [{ ...designPkg, members: [] }] },
    loaded: null,
    content: { truncated: new Set(), subjects },
    wanted: new Set(["pkg"]),
    readsContent,
    resolve: async (subject) =>
      subject.elsewhere ? null : { package: { publicationId: "pkg-1" } },
  });
  return {
    offBrand: uses.offBrandOf("pkg"),
    complete: uses.complete,
    usage: usageSummary(uses.of("pkg"), "1.0.0"),
  };
};

test("DG-610: the off-brand assets are the counted ones whose brand mode is off, by the kind the usage names", async () => {
  const { offBrand, usage } = await offBrandUses([
    offBrandSubject(1, "off"),
    offBrandSubject(2, "on"),
    // A line that says neither, and a text that cannot be read.
    offBrandSubject(3, null),
    offBrandSubject(4, "off", { kind: "doc", group: "documents" }),
    offBrandSubject(5, "off", { kind: "story", group: "stories" }),
    offBrandSubject(6, "off", { group: "illustrations" }),
    offBrandSubject(7, "off", { elsewhere: true }),
  ]);
  assert.equal(usage.total, 6);
  assert.deepEqual(offBrand, [
    { id: uid(1), kind: "diagram", title: "Plan 1" },
    { id: uid(4), kind: "document", title: "Plan 4" },
    { id: uid(5), kind: "story", title: "Plan 5" },
    { id: uid(6), kind: "illustration", title: "Plan 6" },
  ]);
});

test("DG-610: an off-brand asset the reader may not open leaves the answer it would have without it", async () => {
  const subjects = [1, 2, 3].map((n) => offBrandSubject(n, "off"));
  const hidden = uid(2);
  const all = await offBrandUses(subjects);
  const some = await offBrandUses(
    subjects,
    async (subject) => subject.documentId !== hidden,
  );
  assert.deepEqual(
    some,
    await offBrandUses(subjects.filter((s) => s.documentId !== hidden)),
    "as if it did not exist",
  );
  assert.deepEqual(
    all.offBrand.filter((asset) => asset.id !== hidden),
    some.offBrand,
    "and nothing else differs",
  );
  assert.equal(all.offBrand.length, 3);
});

test("DG-610: past the check bound the off-brand list holds what was counted", async () => {
  const subjects = Array.from({ length: MAX_USAGE_CHECKS + 1 }, (_, n) =>
    offBrandSubject(n, "off"),
  );
  const { offBrand, complete } = await offBrandUses(subjects);
  assert.equal(offBrand.length, MAX_USAGE_CHECKS);
  assert.equal(complete, false);
});
