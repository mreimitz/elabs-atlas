/**
 * DG-471 milestone 6: the hosted build tools draw `atlas-line/1`. A line build goes through the
 * kit's line `render` (so its solid count is the one render records), passes the line audit for
 * every hero drawing, carries the theme's line tones as backup colours, and is refused where the
 * line look cannot hold (a dashboard, no hero, too many solids without `dense`). The line audit
 * also refuses a solid accent hero whose top face lies below its sides.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  auditIllustration,
  buildIllustration,
  validateBuildInput,
} from "../../src/illustration/authoring/index.mjs";
import { RECIPE_COST } from "../../src/illustration/authoring/recipes-v1.mjs";
import { BUILD_SCHEMA } from "../../src/illustration/authoring/contract.mjs";
import { audit as kitAudit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import {
  drawingFilePalette,
  drawingLinePalette,
  drawingPalette,
} from "../../src/themes/drawing-palette.mjs";
import {
  LINE_ROLES,
  LINE_THEMES,
  sideTone,
} from "../../src/illustration/kit/file-palette.mjs";
import { LINE_HEROES } from "../../src/illustration/kit/tokens.mjs";
import { createIllustrationBuildServices } from "../../server/managed/illustration-build-services.mjs";

const LINE = "atlas-line/1";
const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = `${root}.claude/skills/atlas-illustration/fixtures/`;
const actor = { tenantId: "tenant", id: "alice" };
const input = (parts, extra = {}) => ({
  schemaVersion: "atlas-illustration-build/1",
  toolkitVersion: "1.1.0",
  themeProfile: LINE,
  title: "Line figure",
  source: "hosted-builder",
  parts,
  ...extra,
});
const FIGURES = {
  processor: [
    {
      id: "cpu",
      recipe: "processor",
      version: 1,
      at: [0, 0, 0],
      emphasis: true,
    },
  ],
  "cartridge and carrier": [
    {
      id: "card",
      recipe: "cartridge",
      version: 1,
      at: [0, 0, 0],
      emphasis: true,
    },
    { id: "tray", recipe: "carrier", version: 1, at: [3, 0, 0] },
  ],
  "storage 1": [
    {
      id: "disk",
      recipe: "storage",
      version: 1,
      at: [0, 0, 0],
      emphasis: true,
    },
    { id: "tray", recipe: "carrier", version: 1, at: [0, 3, 0] },
  ],
  "storage 2": [
    {
      id: "disk",
      recipe: "storage",
      version: 2,
      at: [0, 0, 0],
      emphasis: true,
    },
    { id: "tray", recipe: "carrier", version: 1, at: [0, 3, 0] },
  ],
  "socket bank": [
    {
      id: "bank",
      recipe: "socket-bank",
      version: 1,
      at: [0, 0, 0],
      emphasis: true,
    },
  ],
};
const cost = (parts) => parts.reduce((n, p) => n + RECIPE_COST[p.recipe], 0);
const codes = (result) => result.diagnostics.map((d) => d.code);

test("the build contract names atlas-line/1 and its two options", () => {
  assert.deepEqual(BUILD_SCHEMA.properties.themeProfile.enum, [
    "atlas-legacy/1",
    "atlas-brand/1",
    LINE,
  ]);
  assert.deepEqual(BUILD_SCHEMA.properties.hero.enum, Object.keys(LINE_HEROES));
  assert.deepEqual(BUILD_SCHEMA.properties.dense, { type: "boolean" });
  const written = JSON.parse(
    readFileSync(`${root}schema/illustration-build.v1.json`, "utf8"),
  );
  assert.deepEqual(written, JSON.parse(JSON.stringify(BUILD_SCHEMA)));
  // Both options are optional: the six required fields are the ones every build had.
  assert.deepEqual(BUILD_SCHEMA.required, [
    "schemaVersion",
    "toolkitVersion",
    "themeProfile",
    "title",
    "source",
    "parts",
  ]);
});

test("every hero drawing of every line recipe builds, records render's solid count and passes both line audits", async () => {
  for (const [name, parts] of Object.entries(FIGURES))
    for (const hero of Object.keys(LINE_HEROES)) {
      const dense = cost(parts) > 16;
      const built = buildIllustration(input(parts, { hero, dense }));
      assert.equal(
        built.ok,
        true,
        `${name} ${hero}: ${JSON.stringify(built.diagnostics)}`,
      );
      assert.equal(built.sidecar.authoring.themeProfile, LINE, name);
      assert.equal(built.sidecar.line.hero, hero, name);
      assert.equal(built.sidecar.line.dense, dense, name);
      assert.equal(
        built.sidecar.line.solids,
        cost(parts),
        `${name}: solid count`,
      );
      assert.deepEqual(built.normalizedInput.hero, hero);
      const meta = built.sidecar;
      assert.deepEqual(
        auditIllustration(built.svg, { meta }).findings,
        [],
        `${name} ${hero}`,
      );
      assert.deepEqual(
        (await kitAudit(built.svg, { meta })).findings,
        [],
        `${name} ${hero}`,
      );
    }
  // The default hero drawing is the accent line, and the default is recorded.
  const plain = buildIllustration(input(FIGURES.processor, { dense: true }));
  assert.equal(plain.sidecar.line.hero, "accent-line");
  assert.equal(plain.normalizedInput.hero, "accent-line");
});

test("a line build is refused where the line look cannot hold, and the shaded profiles refuse the line options", () => {
  const card = FIGURES["cartridge and carrier"];
  const dashboard = {
    id: "dash",
    recipe: "dashboard",
    version: 1,
    at: [0, 0, 0],
    values: [0.2, 0.8],
  };
  assert.deepEqual(
    codes(
      validateBuildInput(input([card[0], { ...dashboard, at: [0, 4, 0] }])),
    ),
    ["line-recipe"],
  );
  assert.deepEqual(
    codes(
      validateBuildInput(
        input(card.map(({ emphasis: _emphasis, ...rest }) => rest)),
      ),
    ),
    ["line-hero"],
  );
  assert.deepEqual(codes(validateBuildInput(input(FIGURES["socket bank"]))), [
    "line-dense",
  ]);
  assert.equal(
    validateBuildInput(input(FIGURES["socket bank"], { dense: true })).ok,
    true,
  );
  assert.equal(validateBuildInput(input(card, { hero: "outline" })).ok, false);
  for (const profile of ["atlas-legacy/1", "atlas-brand/1"])
    for (const extra of [
      { hero: "dark-line" },
      { dense: true },
      { dense: false },
    ]) {
      const result = validateBuildInput(
        input(card, { themeProfile: profile, ...extra }),
      );
      assert.deepEqual(
        codes(result),
        ["profile-option"],
        `${profile} ${JSON.stringify(extra)}`,
      );
    }
  // A shaded build normalises exactly as it did: no hero or dense key appears.
  const shaded = validateBuildInput(
    input(card, { themeProfile: "atlas-legacy/1" }),
  );
  assert.equal(shaded.ok, true);
  assert.equal("hero" in shaded.normalizedInput, false);
  assert.equal("dense" in shaded.normalizedInput, false);
});

test("a line build's backup colours follow a theme that overrides them, line tones included", async () => {
  const both = (value) => ({ light: value, dark: value });
  const theme = {
    theme: "probe",
    version: "1",
    illustration: {
      accent: both("#1F6FB2"),
      "ink-edge": both("#112233"),
      "ink-mid": both("#445566"),
      "ink-mark": both("#778899"),
    },
  };
  const filePalette = drawingFilePalette({ theme, profile: LINE });
  assert.deepEqual(filePalette, {
    ...drawingPalette({ theme, profile: LINE }),
    "ink-edge": "#112233",
    "ink-mid": "#445566",
    "ink-mark": "#778899",
  });
  assert.deepEqual(filePalette, {
    ...drawingPalette({ theme }),
    ...drawingLinePalette({ theme }),
  });
  // Every other profile gets the seven roles, exactly as before.
  for (const profile of [undefined, "atlas-legacy/1", "atlas-brand/1"])
    assert.deepEqual(
      drawingFilePalette({ theme, profile }),
      drawingPalette({ theme, profile }),
    );

  const s = createIllustrationBuildServices({
    authorize: async () => {},
    palette: (profile) => drawingFilePalette({ theme, profile }),
  });
  try {
    const built = await s.build({
      actor,
      input: input(FIGURES["cartridge and carrier"], { hero: "solid-accent" }),
    });
    assert.equal(built.ok, true);
    assert.deepEqual(built.sidecar.authoring.palette, filePalette);
    // Each line tone the figure paints carries the theme's colour (a figure need not paint all
    // three; every figure paints its outlines in the edge tone).
    const painted = new Set(
      [
        ...built.svg.matchAll(
          /var\(--(ink-edge|ink-mid|ink-mark), (#[0-9A-F]{6})\)/g,
        ),
      ].map(([, role, hex]) => `${role} ${hex}`),
    );
    assert.ok(
      painted.has(`ink-edge ${filePalette["ink-edge"]}`),
      [...painted].join(),
    );
    for (const entry of painted)
      assert.equal(
        entry,
        `${entry.split(" ")[0]} ${filePalette[entry.split(" ")[0]]}`,
      );
    assert.ok(built.svg.includes("var(--accent, #1F6FB2)"));
    assert.ok(built.svg.includes(`var(--accent-side, ${sideTone("#1F6FB2")})`));
    for (const role of LINE_ROLES)
      assert.equal(
        built.svg.includes(`var(--${role}, ${LINE_THEMES.light[role]})`),
        false,
        `${role} keeps no toolkit default`,
      );
  } finally {
    s.dispose();
  }
});

test("the hosted default palette gives a line build the pack's line tones", async () => {
  const s = createIllustrationBuildServices({ authorize: async () => {} });
  try {
    const built = await s.build({
      actor,
      input: input(FIGURES.processor, { dense: true }),
    });
    assert.equal(built.ok, true);
    const palette = built.sidecar.authoring.palette;
    assert.deepEqual(
      Object.keys(palette).filter((role) => LINE_ROLES.includes(role)),
      [...LINE_ROLES],
    );
    assert.deepEqual(palette, drawingFilePalette({ profile: LINE }));
  } finally {
    s.dispose();
  }
});

// The hero's tops and sides swapped: a face's fill and its seam (stroked in the face's own tone)
// change together; every outline (stroked apart from its fill) stays as drawn.
const swapFaces = (svg) =>
  svg.replace(
    /fill="var\(--(accent|accent-side), (#[0-9A-F]{6})\)" stroke="var\(--\1, \2\)"/g,
    (_, tone, hex) => {
      const other = tone === "accent" ? "accent-side" : "accent";
      return `fill="var(--${other}, ${hex})" stroke="var(--${other}, ${hex})"`;
    },
  );
const below = (findings) =>
  findings.filter((f) => /lies? below the edge/.test(f.message));

test("the line audit refuses a solid accent hero whose tops lie below its sides", async () => {
  const svg = readFileSync(`${fixtures}line-gauge.svg`, "utf8");
  const meta = JSON.parse(
    readFileSync(`${fixtures}line-gauge.meta.json`, "utf8"),
  );
  assert.equal(meta.line.hero, "solid-accent");
  assert.deepEqual(below(auditIllustration(svg, { meta }).findings), []);
  assert.deepEqual(below((await kitAudit(svg, { meta })).findings), []);
  const swapped = swapFaces(svg);
  assert.notEqual(swapped, svg);
  for (const findings of [
    auditIllustration(swapped, { meta }).findings,
    (await kitAudit(swapped, { meta })).findings,
  ]) {
    const found = below(findings);
    assert.equal(found.length, 1, JSON.stringify(findings));
    assert.equal(found[0].rule, "hero");
    assert.match(
      found[0].message,
      /hero drawing solid-accent fills a solid's top accent, above its sides accent-side/,
    );
  }
  // A hosted solid-accent build is refused the same way once its faces are swapped.
  const built = buildIllustration(
    input(FIGURES["cartridge and carrier"], { hero: "solid-accent" }),
  );
  assert.equal(built.ok, true);
  const hosted = swapFaces(built.svg);
  assert.notEqual(hosted, built.svg);
  assert.equal(
    below(auditIllustration(hosted, { meta: built.sidecar }).findings).length,
    1,
  );
  // The shaded and the outlined heroes carry no filled tops; nothing is measured there.
  const outlined = buildIllustration(input(FIGURES["cartridge and carrier"]));
  assert.deepEqual(
    auditIllustration(swapFaces(outlined.svg), { meta: outlined.sidecar })
      .findings,
    [],
  );
});
