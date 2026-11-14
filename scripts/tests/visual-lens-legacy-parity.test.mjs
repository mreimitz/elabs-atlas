// DG-93 D3 — the visual lens on lane-grid lays out exactly as the retired `lane-layout.ts` did.
// The old module is kept as a frozen oracle (`fixtures/legacy-lane-layout.ts`, from `be83005`).
// Every architecture YAML in the frozen corpus, the dialect fixtures, the browser fixtures and
// the workspace, with and without a hero, plus deterministic variants of each lens: the four
// authored slot patterns where lane-grid's aligned mode differs (mixed, sparse, one slot per box,
// one box without a slot) and the lens rules without a corpus example. Layout and
// `buildVisualGraph` must be deep-equal.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { dialectStyle } from "../../src/themes/base-theme-data.mjs";
import {
  packFixturesPath,
  testFixturePath,
} from "./helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * The active pack's known-difference fixtures (listed by their original repo path in
 * `pack/<id>/checks/fixtures/visual-lens-legacy-parity/known-differences.json`), as the lens
 * names below spell them: where the layered lookup finds each one now.
 */
const KNOWN_LIST = packFixturesPath(
  "visual-lens-legacy-parity/known-differences.json",
);
const knownFixtures = existsSync(KNOWN_LIST)
  ? JSON.parse(readFileSync(KNOWN_LIST, "utf8")).map((path) =>
      relative(root, testFixturePath(path)),
    )
  : [];

/**
 * The hero variant of the sweep: the active pack's hero provider when its theme family names
 * one, else the SaaS provider the first known-difference fixture names (fixture text, so the
 * second variant runs under every pack that has one), else none.
 */
const HERO =
  dialectStyle.themeFamily?.hero ??
  (knownFixtures.length
    ? readFileSync(join(root, knownFixtures[0]), "utf8").match(
        /owner: saas\n\s+provider: ([\w-]+)/,
      )[1]
    : null);
const load = async (file) =>
  (
    await runnerImport(join(root, file), {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const legacy = await load("scripts/tests/fixtures/legacy-lane-layout.ts");
const grid = await load("src/visual/lens-lane-grid.ts");
const { buildVisualGraph } = await load("src/visual/build-visual-graph.ts");
const { layoutLaneGrid } = await load("src/layout/families/lane-grid.ts");
const { resolveVisual } = await load("src/visual/resolve-visual.ts");
const { checkText } = await load("src/spec/check-text.ts");
const { ICON_NAMES } = await load("src/icons/icon-names.ts");

async function yamlFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries
      .filter((e) => !e.name.startsWith(".") && e.name !== "_trash")
      .map((e) =>
        e.isDirectory()
          ? yamlFiles(join(dir, e.name))
          : /\.ya?ml$/.test(e.name)
            ? [join(dir, e.name)]
            : [],
      ),
  );
  return nested.flat().sort();
}

// The active organization pack keeps its frozen corpus and fixtures beside its checks.
const packFixtureRoot = existsSync(packFixturesPath())
  ? [relative(root, packFixturesPath())]
  : [];
const lenses = [];
for (const dir of [
  "scripts/fixtures",
  "tests/fixtures",
  "workspace",
  ...packFixtureRoot,
])
  for (const file of await yamlFiles(join(root, dir))) {
    let ast;
    try {
      ast = checkText(await readFile(file, "utf8"), ICON_NAMES).ast;
    } catch {
      continue;
    }
    if (!ast) continue;
    for (const hero of new Set([null, HERO])) {
      let lens;
      try {
        lens = resolveVisual(ast, { hero }).lens;
      } catch {
        continue;
      }
      if (lens)
        lenses.push({ name: `${file.slice(root.length)}#${hero}`, lens });
    }
  }

/**
 * Lenses the lane grid lays out differently from the legacy layout, by design or as a known
 * gap, named with the difference so the sweep still covers everything else in them.
 * - DG-135's quality fixture: the lane grid gives the three lanes after `customer` gutters of
 *   367, 298 and 290 px where the legacy layout gave 209, 144 and 136 (the lanes move right,
 *   the bounds grow from 2143 to 2609 px); boxes and routes are otherwise the same. Not yet
 *   explained; recorded in docs/findings/DG-135-cross-axis-compaction.md.
 */
const KNOWN_DIFFERENCES = new Set(
  knownFixtures.flatMap((file) => [`${file}#null`, `${file}#${HERO}`]),
);

/** Deterministic lens variants; each returns a mutated copy (or null when it does not apply). */
const VARIANTS = {
  base: (lens) => lens,
  "slots mixed": (lens) => {
    lens.boxes.forEach((box, i) => {
      if (i % 2) delete box.slot;
      else box.slot = i % 3;
    });
    return lens;
  },
  "slots sparse": (lens) => {
    lens.boxes.forEach((box, i) => (box.slot = (i * 2) % 5));
    return lens;
  },
  "one slot per box": (lens) => {
    lens.boxes.forEach((box, i) => (box.slot = i));
    return lens;
  },
  "one box without a slot": (lens) => {
    lens.boxes.forEach((box) => (box.slot = 0));
    delete lens.boxes[0].slot;
    return lens;
  },
  "unowned boxes without members": (lens) => {
    lens.boxes.forEach((box, i) => {
      if (i % 2)
        Object.assign(box, {
          owner: "unowned",
          members: [],
          summary: false,
          aside: false,
        });
    });
    return lens;
  },
  "everything in the control plane": (lens) => {
    lens.boxes.forEach((box) => (box.controlPlane = true));
    return lens;
  },
  "process composition": (lens) => {
    lens.composition = "process";
    return lens;
  },
  "flows to boxes that are not drawn": (lens) => {
    lens.lanes.push(
      { id: "far-1", role: "targets", title: "Far" },
      { id: "far-2", role: "targets", title: "Farther" },
    );
    lens.boxes.push({
      id: "box:not-drawn",
      lane: "no-such-lane",
      title: "Not drawn",
      members: [],
      owner: "saas",
    });
    lens.flows.push(
      {
        id: "zz-missing",
        from: lens.boxes[0].id,
        to: "box:missing",
        kind: "data",
        bidirectional: false,
        label: "Ghost",
      },
      {
        id: "zz-not-drawn",
        from: lens.boxes[0].id,
        to: "box:not-drawn",
        kind: "data",
        bidirectional: false,
      },
    );
    return lens;
  },
  "process pills": (lens) => {
    lens.boxes.forEach((box, i) => {
      box.processes = i % 2 ? ["ingest", "store", "serve"] : undefined;
    });
    return lens;
  },
};

const SLOT_VARIANTS = new Set([
  "slots mixed",
  "slots sparse",
  "one slot per box",
  "one box without a slot",
]);

/** Box rects under lane-grid's aligned mode (`alignSlots: true`), to show the variant matters. */
function alignedRects(lens) {
  const doc = grid.lensLaneGridDocument(lens);
  const row = doc.root.children.at(-1);
  const aligned = {
    ...doc,
    root: {
      ...doc.root,
      children: [
        ...doc.root.children.slice(0, -1),
        { ...row, alignSlots: true },
      ],
    },
  };
  return layoutLaneGrid(aligned).tiles.map((t) => [t.id, t.rect]);
}

// The base corpus's examples, each with and without a hero. An organization pack's corpus adds
// its own; how many lenses it adds is a pack check (pack/<id>/checks/corpus-lenses.test.mjs).
const BASE_CORPUS_LENSES = ["examples/clickhouse-cloud-stack.yaml"].flatMap(
  (rel) =>
    // One lens per file under a pack with no hero, as the sweep above runs it.
    [...new Set([null, HERO])].map(
      (hero) => `scripts/fixtures/kind-baseline/corpus/${rel}#${hero}`,
    ),
);

test("the sweep covers the frozen corpus and the workspace", () => {
  const corpus = lenses.filter(({ name }) =>
    /^scripts\/fixtures\/kind-baseline\/corpus\//.test(name),
  );
  assert.deepEqual(
    corpus.filter(({ lens }) => lens.boxes.length).map(({ name }) => name),
    BASE_CORPUS_LENSES,
  );
  // Every swept file gives one lens per hero variant: two under a pack with a hero, one without.
  const perFile = new Set([null, HERO]).size;
  assert.ok(lenses.length >= 30 * perFile, `${lenses.length} lenses`);
});

for (const [variant, mutate] of Object.entries(VARIANTS))
  test(`legacy parity: ${variant}`, (t) => {
    const differing = [];
    let compared = 0;
    let slotSensitive = 0;
    for (const { name, lens: original } of lenses) {
      if (KNOWN_DIFFERENCES.has(name)) continue;
      if (variant !== "base" && !original.boxes.length) continue;
      const lens = mutate(structuredClone(original));
      compared += 1;
      const before = legacy.layoutVisualLens(lens);
      const after = grid.layoutVisualLens(lens);
      try {
        assert.deepEqual(after, before);
        assert.deepEqual(
          buildVisualGraph(lens, after),
          buildVisualGraph(lens, before),
        );
      } catch (error) {
        differing.push(`${name}: ${error.message.split("\n")[0]}`);
      }
      if (SLOT_VARIANTS.has(variant)) {
        const global = grid
          .layoutLensLaneGrid(lens)
          .tiles.map((tile) => [tile.id, tile.rect]);
        if (JSON.stringify(global) !== JSON.stringify(alignedRects(lens)))
          slotSensitive += 1;
      }
    }
    t.diagnostic(
      `${compared - differing.length}/${compared} lenses deep-equal${SLOT_VARIANTS.has(variant) ? `; ${slotSensitive} would differ under aligned rows` : ""}`,
    );
    assert.ok(compared > 0);
    assert.deepEqual(differing, [], `${differing.length}/${compared} differ`);
    // The slot variants are only proof if aligned rows would have laid some of them out differently.
    if (SLOT_VARIANTS.has(variant))
      assert.ok(slotSensitive > 0, "no lens exercised the global slot rows");
  });
