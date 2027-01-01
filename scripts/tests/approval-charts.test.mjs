/**
 * DG-557: the one rule that says which revision of a chart an approval publishes
 * (server/managed/approval-charts.mjs). Rows in, answer out; the same over the services is in
 * approval-chart-tables.test.mjs and, on PostgreSQL, in
 * scripts/integration/managed-owned-charts.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test <this file>
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chartFromSource,
  chartInPlace,
  chartIntoLinked,
  storedPastBound,
  wantedChartRevision,
} from "../../server/managed/approval-charts.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";

const chart = (over) => ({
  id: "chart",
  kind: "chart",
  parentDocumentId: "doc",
  visibility: "shared",
  deletedAt: null,
  publicationId: null,
  ...over,
});
const revision = (over) => ({
  id: "r2",
  documentId: "chart",
  valid: true,
  createdAt: "2026-12-02T00:00:00.000Z",
  contentHash: "two",
  sourceBytes: Buffer.from(CHART_STARTERS["chart-only"]),
  ...over,
});
const older = revision({
  id: "r1",
  createdAt: "2026-12-01T00:00:00.000Z",
  contentHash: "one",
});
const HUGE = Buffer.from(`a: [${"[".repeat(300)}${"]".repeat(300)}]\n`);
const WANTED = { use: "wanted", revisionId: "r2", reason: null };
const none = (reason) => ({ use: "none", revisionId: null, reason });

test("the huge text is past the bound", () => {
  assert.notEqual(storedPastBound("chart", { sourceBytes: HUGE }), null);
  assert.equal(storedPastBound("chart", revision()), null);
});

test("a board takes the chart as it was sent, a head its head, anything else its pin", () => {
  const given = {
    atProposal: "sent",
    headRevisionId: "head",
    pinnedRevisionId: "pin",
  };
  assert.equal(wantedChartRevision(given), "pin");
  assert.equal(wantedChartRevision({ ...given, atHead: true }), "head");
  assert.equal(wantedChartRevision({ ...given, board: true }), "sent");
  assert.equal(
    wantedChartRevision({ ...given, board: true, atHead: true }),
    "sent",
  );
  assert.equal(
    wantedChartRevision({ ...given, board: true, atProposal: null }),
    null,
  );
});

test("a chart published in place: its revision, or the public one when that is the same or later", () => {
  const ask = (over) =>
    chartInPlace({ chart: chart(), parentId: "doc", r: revision(), ...over });
  assert.deepEqual(ask(), WANTED);
  assert.deepEqual(ask({ published: older }), WANTED);
  const current = { use: "current", revisionId: "r2", reason: null };
  assert.deepEqual(ask({ published: revision() }), current);
  assert.deepEqual(ask({ r: older, published: revision() }), current);
  // What is public already stays so, whatever the bounds say of it now.
  const invalid = revision({ valid: false });
  assert.deepEqual(ask({ r: invalid, published: invalid }), current);
  // A broken newer one never falls back to the older publication.
  assert.deepEqual(ask({ r: invalid, published: older }), none("invalid"));
});

test("a chart that cannot be published says why, in place and from its source", () => {
  for (const [reason, over] of [
    ["trashed", { chart: chart({ deletedAt: "2026-12-03" }) }],
    ["not-own", { chart: chart({ parentDocumentId: "other" }) }],
    ["not-its-revision", { r: revision({ documentId: "other" }) }],
    ["invalid", { r: revision({ valid: false }) }],
    ["past-bound", { r: revision({ sourceBytes: HUGE }) }],
  ]) {
    const given = { chart: chart(), r: revision(), ...over };
    assert.deepEqual(chartInPlace({ ...given, parentId: "doc" }), none(reason));
    assert.deepEqual(
      chartFromSource({ ...given, sourceId: "doc" }),
      none(reason),
    );
  }
  const hidden = { chart: chart({ visibility: "private" }), r: revision() };
  assert.deepEqual(
    chartInPlace({ ...hidden, parentId: "doc" }),
    none("not-shared"),
  );
  // The chart of a private copy is private itself, and goes as a new one.
  assert.deepEqual(chartFromSource({ ...hidden, sourceId: "doc" }), WANTED);
});

test("a copy's chart goes into the one it was published as, unless nothing of it changed", () => {
  const linked = chart({ id: "public", parentDocumentId: "target" });
  const shown = { ...linked, publicationId: "p1" };
  const ask = (over) =>
    chartIntoLinked({
      linked: shown,
      parentId: "target",
      r: revision(),
      published: older,
      ...over,
    });
  const current = { use: "current", revisionId: "r1", reason: null };
  assert.deepEqual(ask(), WANTED);
  assert.deepEqual(ask({ linked, published: null }), WANTED);
  assert.deepEqual(ask({ received: older }), WANTED);
  const same = { ...older, contentHash: "two" };
  assert.deepEqual(ask({ published: same }), current);
  assert.deepEqual(ask({ received: revision({ id: "r0" }) }), current);
  const converted = { chartRevisionId: "r2", changedFromPublication: false };
  assert.deepEqual(ask({ converted }), current);
  assert.deepEqual(
    ask({ converted: { ...converted, changedFromPublication: true } }),
    WANTED,
  );
  assert.deepEqual(
    ask({ converted: { ...converted, chartRevisionId: "r1" } }),
    WANTED,
  );
  assert.deepEqual(
    ask({ linked: { ...shown, deletedAt: "2026-12-03" } }),
    none("linked-trashed"),
  );
  assert.deepEqual(
    ask({ linked: { ...shown, parentDocumentId: "other" } }),
    none("linked-not-own"),
  );
  const library = { ...shown, parentDocumentId: null };
  assert.deepEqual(ask({ linked: library }), none("moved-since"));
  assert.deepEqual(ask({ linked: library, published: same }), current);
  assert.deepEqual(
    ask({ linked: { ...library, publicationId: null }, published: null }),
    none("linked-unpublished"),
  );
});
