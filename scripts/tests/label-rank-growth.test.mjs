// DG-119 — `labelRankGrowth` (src/layout/layout-metrics.ts): the extent along the flow that
// edge labels add, canvas and per zone, as the report (`report.metrics.labelRankGrowth`) and
// the quality harness (scripts/layout-quality.mjs) expose it. Estimate sizing, no browser.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { layoutReport } = await load("layout/layout-report.ts");
const { labelRankGrowth } = await load("layout/layout-metrics.ts");

const reportOf = async (text, direction) => {
  const checked = await checkDiagramResolved(text, async () => null);
  assert.ok(checked.spec, "compiles to a diagram");
  return layoutReport(checked, { direction });
};

const chain = (labelled) => `diagram: "1"
title: Chain
direction: LR
nodeStyle: icon
legend: auto

zones:
  - id: z
    owner: customer
    title: Zone
    children:
      - { id: a, icon: lucide/server, title: Source }
      - { id: b, icon: lucide/server, title: Middle }
      - { id: c, icon: lucide/server, title: Sink }

flows:
  - a -> b${labelled ? ": { label: Replicate the nightly extract, kind: data }" : ""}
  - b -> c${labelled ? ": { label: Load into the warehouse, kind: data }" : ""}
`;

for (const direction of ["LR", "TB"]) {
  test(`labelled flows inflate the flow axis (${direction})`, async () => {
    const report = await reportOf(chain(true), direction);
    const growth = report.metrics.labelRankGrowth;
    assert.ok(growth, "architecture reports carry the metric");
    assert.ok(growth.px > 0, `growth ${growth.px} > 0`);
    assert.equal(growth.extent - growth.base, growth.px);
    assert.ok(growth.ratio > 0);
    assert.ok(growth.zones.z.px > 0, "the zone grows too");
    const axis = direction === "LR" ? "width" : "height";
    assert.equal(growth.extent, report.canvas[axis]);
  });

  test(`a diagram with no labels grows by 0 (${direction})`, async () => {
    const growth = (await reportOf(chain(false), direction)).metrics
      .labelRankGrowth;
    assert.equal(growth.px, 0);
    assert.equal(growth.ratio, 0);
    assert.equal(growth.zones.z.px, 0);
  });

  test(`the metric is deterministic (${direction})`, async () => {
    const a = await reportOf(chain(true), direction);
    const b = await reportOf(chain(true), direction);
    assert.deepEqual(a.metrics.labelRankGrowth, b.metrics.labelRankGrowth);
  });
}
test("labelRankGrowth compares two geometries along the flow axis", () => {
  const geo = (w, h) => ({
    visible: [{ id: "n" }],
    leaves: [{ id: "n" }],
    box: () => ({ x: 0, y: 0, w, h }),
  });
  assert.equal(labelRankGrowth(geo(300, 100), geo(200, 100), "LR").px, 100);
  assert.equal(labelRankGrowth(geo(300, 100), geo(200, 100), "TB").px, 0);
  assert.equal(labelRankGrowth(geo(300, 150), geo(300, 100), "TB").ratio, 0.5);
  assert.equal(
    labelRankGrowth({ ...geo(1, 1), visible: [] }, geo(1, 1), "LR"),
    null,
  );
});

test("labelGrowth: false leaves the metric out (no second layout run)", async () => {
  const checked = await checkDiagramResolved(chain(true), async () => null);
  const report = await layoutReport(checked, { labelGrowth: false });
  assert.equal(report.metrics.labelRankGrowth, undefined);
  assert.equal(typeof report.summary, "string");
});

test("a diagram without labels reports zero growth from one layout run", async () => {
  const report = await reportOf(chain(false), "LR");
  assert.equal(report.metrics.labelRankGrowth?.px, 0);
});
