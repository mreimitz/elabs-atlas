// Layout QUALITY assertions (scripts/layout-quality.mjs). layout-baseline.test.mjs only detects
// drift; these state what a good layout is. Phase 1: unconnected peer zones stack as aligned
// bands. Phase 2: a connection crosses a separately laid-out zone's border through hierarchical
// ports (decorateElkGraph), so ELK lifts no edge to a zone border and routes every one.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, test } from "node:test";
import {
  measureAll,
  openHarness,
  qualityFixturesDir,
  qualityInputs,
} from "../layout-quality.mjs";

const DIRECTIONS = ["LR", "TB"];
const fixture = (name) => readFile(`${qualityFixturesDir}/${name}`, "utf8");

let harness;
before(async () => {
  harness = await openHarness();
});
after(async () => {
  await harness?.close();
});

const pairOf = (metrics, a, b) =>
  metrics.bands.find(
    (p) => (p.a === a && p.b === b) || (p.a === b && p.b === a),
  );

describe("layout quality", { timeout: 300_000 }, () => {
  test("every corpus input and fixture is laid out by ELK in both directions", async () => {
    const rows = (await measureAll(await qualityInputs(), harness)).filter(
      (r) => !r.skipped,
    );
    assert.ok(rows.length > 0);
    // `layout: manual` is authored to skip ELK; every other input must use it.
    const notElk = rows.filter(
      (r) => r.engine !== "elk" && !r.name.endsWith("valid-manual.yaml"),
    );
    assert.deepEqual(
      notElk.map((r) => `${r.name} ${r.direction}: ${r.engine}`),
      [],
      "ELK failed and a fallback engine produced the layout",
    );
  });

  for (const direction of DIRECTIONS) {
    test(`peer-environments ${direction}: connections cross zone borders through ports, not lifted`, async () => {
      const m = await harness.analyze(
        await fixture("peer-environments.yaml"),
        direction,
      );
      assert.equal(m.liftedEdges, 0, "edges re-targeted to a zone border");
      assert.equal(m.unroutedEdges, 0, "edges without a route");
    });

    test(`peer-environments ${direction}: unconnected environments stack as aligned bands`, async () => {
      const m = await harness.analyze(
        await fixture("peer-environments.yaml"),
        direction,
      );
      const pair = pairOf(m, "test", "prod");
      assert.ok(pair, "test and prod are sibling zones under the outer zone");
      assert.ok(pair.allUnconnected, "fixture must keep them unconnected");
      assert.equal(pair.stacked, true, "stacked across the flow axis");
      assert.ok(
        pair.leadingDiff <= 1,
        `leading borders differ by ${pair.leadingDiff}`,
      );
      assert.ok(pair.extentDiff <= 1, `extents differ by ${pair.extentDiff}`);
    });

    test(`connected-pair ${direction}: zones with a flow between them keep the flow-order sequence`, async () => {
      const m = await harness.analyze(
        await fixture("connected-pair.yaml"),
        direction,
      );
      const pair = pairOf(m, "onprem", "cloud");
      assert.ok(pair, "onprem and cloud are sibling zones");
      assert.equal(pair.connected, true);
      assert.equal(pair.stacked, false, "must lay out in flow order");
    });

    test(`peer-environments-parallel ${direction}: no lifted or unrouted edges`, async () => {
      const m = await harness.analyze(
        await fixture("peer-environments-parallel.yaml"),
        direction,
      );
      assert.equal(m.engine, "elk");
      assert.equal(m.liftedEdges, 0, "edges re-targeted to a zone border");
      assert.equal(m.unroutedEdges, 0, "edges without a route");
    });
  }

  test("bands are measured along their parent's own direction, not the diagram's", async () => {
    // An LR diagram whose estate zone flows TB: its peers band side by side with one height.
    const text = [
      'diagram: "1"',
      "direction: LR",
      "zones:",
      "  - id: estate",
      "    owner: customer",
      "    direction: TB",
      "    children:",
      "      - id: east",
      "        children:",
      "          - { id: east-lb, title: Load balancer }",
      "          - { id: east-app, title: Application server }",
      "      - id: west",
      "        children:",
      "          - { id: west-lb, title: Load balancer }",
      "          - { id: west-app, title: Application server }",
      "          - { id: west-db, title: Database, type: datastore }",
      "nodes:",
      "  - { id: people, type: actor, title: Users }",
      "flows:",
      "  - people -> east-lb",
      "  - people -> west-lb",
      "  - east-lb -> east-app",
      "  - west-lb -> west-app",
      "  - west-app -> west-db",
    ].join("\n");
    const m = await harness.analyze(text, "LR");
    const pair = pairOf(m, "east", "west");
    assert.ok(pair?.allUnconnected, "east and west must stay unconnected");
    assert.equal(pair.stacked, true, "stacked across the estate's TB flow");
    assert.ok(
      pair.leadingDiff <= 1,
      `top borders differ by ${pair.leadingDiff}`,
    );
    assert.ok(pair.extentDiff <= 1, `heights differ by ${pair.extentDiff}`);
  });

  test("Phase 2: no corpus input or fixture lifts or drops an edge, in either direction", async () => {
    const rows = (await measureAll(await qualityInputs(), harness)).filter(
      (r) => !r.skipped && r.engine === "elk",
    );
    assert.ok(rows.length > 0);
    // `elkUnrouted` is counted before any repair router: the routes are ELK's own.
    assert.deepEqual(
      rows
        .filter(
          (r) =>
            r.liftedEdges > 0 ||
            r.unroutedEdges > 0 ||
            r.elkUnrouted > 0 ||
            r.bentBridges > 0,
        )
        .map(
          (r) =>
            `${r.name} ${r.direction}: lifted ${r.liftedEdges}, unrouted ${r.unroutedEdges}, ELK unrouted ${r.elkUnrouted}, bent bridges ${r.bentBridges}`,
        ),
      [],
    );
  });
});
