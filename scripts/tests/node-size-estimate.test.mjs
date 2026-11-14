import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { stubSize } from "../layout-baseline.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { estimateNodeSize, estimateLabelCluster, sizeNodesEstimated } =
  await server.ssrLoadModule(`${root}src/layout/node-size-estimate.ts`);

test("estimateNodeSize reproduces the harness stubSize", () => {
  const nodes = [
    { id: "z", type: "arch/zone", data: { title: "Z" } },
    { id: "n", type: "arch/note", data: {} },
    { id: "c", type: "arch/composite", data: { title: "Composite" } },
    { id: "s", type: "arch/service", data: { title: "API" } },
    { id: "long", type: "arch/service", data: { title: "x".repeat(80) } },
    { id: "untitled", type: "arch/service" },
  ];
  for (const n of nodes) assert.deepEqual(estimateNodeSize(n), stubSize(n));
  assert.equal(estimateNodeSize(nodes[4]).width, 260);
  const sized = sizeNodesEstimated(nodes);
  assert.deepEqual(sized[2].measured, { width: 150, height: 120 });
  assert.equal(sized[3].width, 114);
});

test("labels: none, short, long, wrapped, capped", () => {
  assert.equal(estimateLabelCluster({}), undefined);
  assert.equal(estimateLabelCluster({ label: "" }), undefined);
  assert.equal(estimateLabelCluster({ kind: "data" }), undefined);
  assert.equal(estimateLabelCluster({ label: "hidden", step: 1 }), undefined);
  const short = estimateLabelCluster({ label: "reads" });
  assert.deepEqual(short, { width: 35, height: 36 });
  const longer = estimateLabelCluster({ label: "reads orders" });
  assert.ok(longer.width > short.width && longer.width <= 192);
  assert.equal(longer.height, short.height);
  const wrapped = estimateLabelCluster({
    label: "synchronises the customer master data nightly with retries",
  });
  assert.ok(wrapped.width <= 192);
  assert.ok(wrapped.height > short.height);
  const capped = estimateLabelCluster({ label: "x".repeat(100) });
  assert.equal(capped.width, 189);
  assert.ok(capped.height > wrapped.height - 1);
  assert.deepEqual(estimateLabelCluster({ label: "x".repeat(100) }), capped);
});

test("labels: protocol chip, schedule, glyphs, group count", () => {
  const chip = estimateLabelCluster({ protocol: "HTTPS 443" });
  assert.equal(chip.height, 24 + 4);
  assert.equal(chip.width, 7 * 5 + 4 + 7 * 3 + 24);
  const both = estimateLabelCluster({ label: "a", schedule: "nightly batch" });
  assert.equal(both.height, 16 * 2 + 4);
  assert.equal(both.width, 82);
  const grouped = estimateLabelCluster({ label: "a" }, 3);
  assert.ok(grouped.width > estimateLabelCluster({ label: "a" }).width);
  const access = estimateLabelCluster({ kind: "access" });
  assert.deepEqual(access, { width: 12, height: 36 });
  const secure = estimateLabelCluster({ secure: "tls" });
  assert.equal(secure.width, 12 + 24);
});

test("module imports no DOM-bound or UI packages", () => {
  const src = readFileSync(`${root}src/layout/node-size-estimate.ts`, "utf8");
  const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  // DG-119 B: the label budget is the one rule the drawn cluster, its probe and this share.
  // DG-236: the chip geometry (nodes/arch-deployment.ts) is the other shared, DOM-free rule.
  assert.deepEqual(imports, [
    "./text-width",
    "../nodes/arch-deployment",
    "../edges/label-budget",
  ]);
  const deployment = readFileSync(
    `${root}src/nodes/arch-deployment.ts`,
    "utf8",
  );
  assert.equal(
    [...deployment.matchAll(/^import\s+(?!type\b)[^;]*from\s+"([^"]+)"/gm)]
      .map((m) => m[1])
      .join(),
    "../layout/text-width",
  );
  const tw = readFileSync(`${root}src/layout/text-width.ts`, "utf8");
  assert.equal(/\bimport\b/.test(tw), false);
  const budget = readFileSync(`${root}src/edges/label-budget.ts`, "utf8");
  assert.equal(/^import\b/m.test(budget), false);
  assert.equal(typeof document, "undefined");
});
