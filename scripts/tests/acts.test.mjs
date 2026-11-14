// DG-122 C — root `acts`: story acts as rank bands. Covers the schema shape, every acts
// diagnostic with its source range, `not-for-kind` on the other kinds, the compiled `act` data,
// inference from story steps (and when it stays off), `acts: []`, the published viewer's key
// list, the layout plan trace, deterministic output, and the Order platform layout in LR and TB
// (one band per act, the cloud zone turning with the view, no overlaps). The Answers layout is drawn
// from the default organization pack's content and is checked among that pack's own checks.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadMeasure } from "../acts-measure.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { measure, close, api, load } = await loadMeasure();
after(() => close());
const { checkDiagram } = api;

const orderPlatform = await readFile(
  join(root, "scripts/fixtures/layout-quality/order-platform.yaml"),
  "utf8",
);
const issuesOf = (text) =>
  checkDiagram(text).issues.map((i) => ({
    code: i.code,
    path: i.path,
    severity: i.severity,
    message: i.message,
  }));
const actOf = (text, id) =>
  checkDiagram(text).spec.nodes.find((n) => n.id === id)?.data.act;

/** Four top-level zones in a chain, plus `extra` root keys. */
const chain = (extra = "", flows = "") => `diagram: "1"
title: Chain
direction: LR
zones:
  - id: a
    title: A
    owner: customer
    children:
      - { id: a1, title: A1 }
      - id: inner
        title: Inner
        children:
          - { id: i1, title: I1 }
  - id: b
    title: B
    owner: customer
    children:
      - { id: b1, title: B1 }
  - id: c
    title: C
    owner: customer
    children:
      - { id: c1, title: C1 }
  - id: d
    title: D
    owner: customer
    children:
      - { id: d1, title: D1 }
nodes:
  - { id: loose, title: Loose }
flows:
  - a1 -> b1
  - b1 -> c1
  - b1 -> d1
${flows}${extra}`;

const story = (...steps) =>
  `story:\n  steps:\n${steps
    .map(
      (targets, i) =>
        `    - title: Step ${i + 1}\n      targets: [${targets.join(", ")}]\n`,
    )
    .join("")}`;

// ── Shape and diagnostics ───────────────────────────────────────────────────────────────

test("written acts of top-level zones are valid and compiled in order", () => {
  const text = chain("acts:\n  - [a]\n  - [b]\n  - [c, d]\n");
  assert.deepEqual(issuesOf(text), []);
  assert.deepEqual(actOf(text, "a"), { index: 0, slot: 0 });
  assert.deepEqual(actOf(text, "c"), { index: 2, slot: 0 });
  assert.deepEqual(actOf(text, "d"), { index: 2, slot: 1 });
  assert.equal(actOf(text, "inner"), undefined, "nested zones carry no act");
});

test("every acts diagnostic names the entry and has its range", () => {
  const text = chain(
    "acts:\n  - [a, a]\n  - [loose]\n  - [nowhere]\n  - [inner]\n  - [b, a]\n",
  );
  const issues = checkDiagram(text).issues;
  const expected = [
    ["acts[0][1]", '"a" is listed twice in this act.'],
    ["acts[1][0]", '"loose" is a node; an act groups top-level zones.'],
    ["acts[2][0]", 'No top-level zone has the id "nowhere".'],
    [
      "acts[3][0]",
      '"inner" sits inside "a"; an act groups top-level zones only.',
    ],
    ["acts[4][1]", '"a" is already in act 1; a zone belongs to one act.'],
  ];
  assert.deepEqual(
    issues.map((i) => [i.path, i.message]),
    expected,
  );
  for (const issue of issues) {
    assert.equal(issue.code, "invalid-layout");
    assert.equal(issue.severity, "error");
    assert.ok(issue.range, `${issue.path} has a range`);
    const [from, to] = issue.range.offset;
    const id = issue.message.match(/"([^"]+)"/)[1];
    assert.equal(text.slice(from, to), id, `${issue.path} points at "${id}"`);
  }
});

test("a wrongly shaped acts value is a schema error and reads as no acts", () => {
  for (const value of ["acts: [a, b]\n", "acts: edge\n", "acts:\n  - []\n"]) {
    const text = chain(value + story(["c", "d"]));
    const issues = checkDiagram(text).issues;
    assert.ok(issues.length > 0, `${JSON.stringify(value)} is rejected`);
    assert.ok(
      issues.every((i) => i.path?.startsWith("acts") && i.range),
      `${JSON.stringify(value)}: ${JSON.stringify(issues.map((i) => i.path))}`,
    );
    assert.equal(actOf(text, "c"), undefined, "a rejected acts is acts: []");
  }
});

test("acts is architecture only", () => {
  const text = `diagram: "2"
kind: sequence
title: Seq
participants:
  - { id: a, title: A }
  - { id: b, title: B }
messages:
  - a -> b: hi
acts:
  - [a]
`;
  const issues = issuesOf(text);
  assert.ok(
    issues.some((i) => i.code === "not-for-kind" && i.path === "acts"),
    JSON.stringify(issues),
  );
});

// ── Inference ───────────────────────────────────────────────────────────────────────────

test("acts are inferred from story steps whose targets are all top-level zones", () => {
  const text = chain(story(["a"], ["b"], ["c", "d"]));
  assert.deepEqual(issuesOf(text), []);
  assert.deepEqual(actOf(text, "a"), { index: 0, slot: 0, inferred: true });
  assert.deepEqual(actOf(text, "d"), { index: 2, slot: 1, inferred: true });
});

test("a step with a node or a nested zone is skipped; earlier steps win", () => {
  const text = chain(
    story(["b", "a1"], ["inner"], ["a"], ["b"], ["d", "c"], ["d", "a"]),
  );
  assert.deepEqual(issuesOf(text), []);
  // [b, a1]: a1 is a node; [inner]: a nested zone; [d, a]: both already placed.
  assert.deepEqual(actOf(text, "a"), { index: 0, slot: 0, inferred: true });
  assert.deepEqual(actOf(text, "b"), { index: 1, slot: 0, inferred: true });
  assert.deepEqual(actOf(text, "c"), { index: 2, slot: 0, inferred: true });
  assert.deepEqual(actOf(text, "d"), { index: 2, slot: 1, inferred: true });
});

test("nothing is inferred from one-zone steps, a backward flow, or acts: []", () => {
  assert.equal(
    actOf(chain(story(["a"], ["b"], ["c"])), "a"),
    undefined,
    "one zone per step already reads in flow order",
  );
  assert.equal(
    actOf(chain(story(["c", "d"], ["a"])), "c"),
    undefined,
    "a1 -> b1 -> c1 runs from a later act back to an earlier one",
  );
  assert.equal(
    actOf(chain(story(["c", "d"], ["b"])), "c"),
    undefined,
    "b1 -> c1 runs from a later act back to an earlier one",
  );
  assert.equal(
    actOf(chain(story(["c", "d"]) + "acts: []\n"), "c"),
    undefined,
    "acts: [] switches inference off",
  );
  assert.deepEqual(
    actOf(chain(story(["c", "d"])), "c"),
    { index: 0, slot: 0, inferred: true },
    "uncovered zones do not block inference",
  );
});

test("the published viewer keeps acts", async () => {
  const { sanitizePublishedText } = await load("viewer/manifest.ts");
  const text = chain("acts:\n  - [a]\n  - [b]\n  - [c, d]\n");
  assert.match(sanitizePublishedText(text), /^acts:/m);
});

// ── Layout ──────────────────────────────────────────────────────────────────────────────

const hash = (result) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        result.nodes.map((n) => [n.id, n.position, n.width, n.height]),
      ),
    )
    .update(
      JSON.stringify(result.edges.map((e) => [e.id, e.data?.elkRoute ?? null])),
    )
    .digest("hex");

const off = (text) => `${text.trimEnd()}\nacts: []\n`;
const report = (name, m) => {
  const { boxes: _b, result: _r, checked: _c, ...rest } = m;
  console.log(`# ${name} ${JSON.stringify(rest)}`);
};
const centre = (box, axis) =>
  axis === "x" ? box[0] + box[2] / 2 : box[1] + box[3] / 2;

for (const direction of ["LR", "TB"]) {
  const main = direction === "LR" ? "x" : "y";
  const cross = direction === "LR" ? "y" : "x";
  const start = (box) => (main === "x" ? box[0] : box[1]);
  const end = (box) => (main === "x" ? box[0] + box[2] : box[1] + box[3]);

  test(`Order platform ${direction}: one band per act, read in order, cloud turns`, async () => {
    const before = await measure(off(orderPlatform), direction);
    const m = await measure(orderPlatform, direction);
    report(`order-platform ${direction} acts off`, before);
    report(`order-platform ${direction} inferred`, m);
    assert.deepEqual(m.checked.issues, []);
    const { edge, cloud, warehouse, distribution } = m.zones;
    assert.equal(m.ranks, 3, "edge | cloud | warehouse + distribution");
    assert.ok(end(edge) <= start(cloud), "edge before cloud");
    assert.ok(end(cloud) <= start(warehouse), "cloud before warehouse");
    assert.ok(end(cloud) <= start(distribution), "cloud before distribution");
    assert.ok(
      Math.abs(start(warehouse) - start(distribution)) < 1,
      "the last act's zones share a leading border",
    );
    assert.ok(
      centre(warehouse, cross) < centre(distribution, cross),
      "warehouse above (LR) / left of (TB) distribution",
    );
    assert.equal(m.overlaps, 0);
    assert.equal(m.topOverlaps, 0);
    // flow: along turns the cloud zone with the view: its long side follows the main axis.
    const [, , w, h] = cloud;
    assert.ok(main === "x" ? w > h : h > w, `cloud ${w}x${h} turns`);
    const plan = m.result.plan?.$root ?? [];
    assert.ok(
      plan.some((e) => e.rule === "acts.inferred"),
      JSON.stringify(plan),
    );
    assert.ok(m.ranks <= before.ranks, "acts never add a band");
  });

  test(`layout with acts is deterministic (${direction})`, async () => {
    const a = await measure(orderPlatform, direction);
    const b = await measure(orderPlatform, direction);
    assert.equal(hash(a.result), hash(b.result));
  });
}
test("written acts drive the layout the same as the inferred ones", async () => {
  const written = orderPlatform.replace(
    /^story:/m,
    "acts:\n  - [edge]\n  - [cloud]\n  - [warehouse, distribution]\nstory:",
  );
  assert.notEqual(written, orderPlatform);
  for (const direction of ["LR", "TB"]) {
    const w = await measure(written, direction);
    const i = await measure(orderPlatform, direction);
    assert.deepEqual(w.zones, i.zones);
    assert.ok(
      (w.result.plan?.$root ?? []).some((e) => e.rule === "acts.written"),
    );
  }
});
