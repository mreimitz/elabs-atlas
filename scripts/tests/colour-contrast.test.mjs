import { EXTENSION_DEFAULTS } from "../../src/themes/extension-defaults.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTRAST_PAIRS,
  CONTRAST_THRESHOLD,
  contrastDrops,
  contrastRatio,
  measureContrast,
} from "../../src/spec/colour-contrast.mjs";
import { contrastRatio as modelRatio } from "../../src/design/design-model.ts";

const ROLES = {
  "brand.surface": "#ffffff",
  "brand.ink": "#000000",
};

test("the server and the editor measure with one function", () => {
  assert.equal(modelRatio, contrastRatio);
  assert.equal(contrastRatio("#000", "#fff"), 21);
});

test("a token and a translucent surface have no ratio", () => {
  assert.equal(measureContrast("var(--x)", "#fff"), "token");
  assert.equal(measureContrast("#000", "#ffffff80"), "translucent");
  assert.equal(measureContrast("red", "#fff"), "unread");
});

test("every pair names a role and a surface in the form an effective theme carries", () => {
  assert.ok(CONTRAST_PAIRS.length > 20);
  for (const { role, on, kind } of CONTRAST_PAIRS) {
    assert.match(role, /^(brand|slide|document|diagram|illustration)\./);
    assert.match(on, /^(brand|slide|document|diagram|illustration)\./);
    assert.ok(CONTRAST_THRESHOLD[kind] > 0);
    for (const name of [role, on]) {
      const [group, key] = name.split(".");
      assert.ok(Object.hasOwn(EXTENSION_DEFAULTS[group] ?? {}, key), name);
    }
  }
});

test("a pair that falls below its threshold is a drop, with both ratios", () => {
  const drops = contrastDrops(ROLES, {
    ...ROLES,
    "brand.ink": "#cccccc",
  });
  assert.deepEqual(drops, [
    {
      role: "brand.ink",
      on: "brand.surface",
      kind: "text",
      threshold: 4.5,
      currentRatio: 21,
      proposedRatio: 1.61,
    },
  ]);
});

test("a large or graphic pair uses the threshold of 3, not 4.5", () => {
  const surface = { "brand.surface": "#ffffff" };
  // #767676 on white is about 4.54; #949494 about 3.03: above 3, below 4.5.
  assert.deepEqual(
    contrastDrops(
      { ...surface, "brand.accent": "#000000" },
      { ...surface, "brand.accent": "#949494" },
    ),
    [],
  );
  assert.equal(
    contrastDrops(
      { ...surface, "brand.accent": "#000000" },
      { ...surface, "brand.accent": "#aaaaaa" },
    ).length,
    1,
  );
});

test("a pair already below its threshold is no drop", () => {
  const low = { ...ROLES, "brand.ink": "#dddddd" };
  assert.deepEqual(
    contrastDrops(low, { ...ROLES, "brand.ink": "#cccccc" }),
    [],
  );
});

test("a pair measured only now that falls below is a drop with no current ratio", () => {
  const [drop] = contrastDrops(
    { "brand.surface": "var(--x)", "brand.ink": "#000" },
    { ...ROLES, "brand.ink": "#cccccc" },
  );
  assert.equal(drop.currentRatio, null);
  assert.equal(drop.proposedRatio, 1.61);
});

test("a pair that cannot be measured now is not reported", () => {
  assert.deepEqual(
    contrastDrops(ROLES, { ...ROLES, "brand.ink": "var(--ink)" }),
    [],
  );
});
