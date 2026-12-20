// DG-603: the design system read model's pure shaping (server/managed/design-systems.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boardOf,
  colourRows,
  contrastRows,
  countUses,
  healthItems,
  hexOf,
  logoRows,
  MAX_USAGE_CHECKS,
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
import { CONTRAST_PAIRS } from "../../src/spec/colour-contrast.mjs";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";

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
  assert.deepEqual(logoRows(effective), [
    {
      id: "mark",
      ground: "light",
      label: "Harbour mark",
      url: `/api/v1/theme-artwork?image=${IMAGE}`,
    },
    {
      id: "badge",
      ground: "dark",
      label: "Badge",
      url: `/api/v1/theme-artwork?image=${IMAGE}`,
    },
  ]);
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
  const logos = [{ id: "mark", ground: "light", label: "Mark", url: "/x" }];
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
    logos: [],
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
  assert.ok(detail.colours.length > 50);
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
    logos: [],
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
