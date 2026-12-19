import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { managedRouteFragments } from "../../server/managed/routes/index.mjs";
import {
  contractOperations,
  plannedProblems,
} from "./helpers/managed-mcp-coverage.mjs";

/**
 * DG-343 (coverage test without blind spots), two checks the operation walk in
 * managed-contract.test.mjs cannot make because it starts from the contract:
 *
 * 1. Route inventory. Every route the hosted server mounts is the closed set a
 *    browser fetch can reach (an unmounted `/api` path answers 401), so it is
 *    the deterministic stand-in for "the browser's routes". A static scan of
 *    `src/` was measured and rejected: it sees 45 literal sites and misses every
 *    path a client composes (`${V1}/${kind}/${id}${suffix}`), so it would pass
 *    a new route silently. A mounted route needs a contract operation or a
 *    recorded exclusion (`x-managed-mcp.exclusions.browserRoutes`); a recorded
 *    exclusion must be mounted, so the record cannot go stale either.
 * 2. Planned entries. A `x-managed-mcp.exclusions.planned` entry must carry a
 *    roadmap item id and name only contract operations. That the item is open and
 *    names every operation reads planning/, so it is the history check
 *    scripts/history-checks/planning/mcp-planned-items.test.mjs (DG-462).
 */

const root = join(import.meta.dirname, "..", "..");
const contract = JSON.parse(
  readFileSync(join(root, "schema/managed-api.v1.json"), "utf8"),
);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The recorded browser-route exclusions: the contract's
 * `x-managed-mcp.exclusions.browserRoutes` (DG-343, contract 4.10.0; owner
 * decision 2026-11-12: catalog curation and the personal profile stay in the
 * browser, exported files are `exclusions.excluded` family `exports`). The
 * contract is the only allowlist.
 */
function recordedExclusions(spec) {
  return spec["x-managed-mcp"].exclusions.browserRoutes ?? [];
}

/** Problems of the route inventory; empty when no browser route is a blind spot. */
export function inventoryProblems(mounted, spec, exclusions) {
  const problems = [];
  const operations = contractOperations(spec);
  const recorded = new Map();
  const families = new Set();
  for (const entry of exclusions) {
    const where = `exclusion ${entry.family}`;
    if (families.has(entry.family)) problems.push(`${where}: listed twice`);
    families.add(entry.family);
    if (!DATE.test(entry.decided ?? ""))
      problems.push(`${where}: decided is not a date`);
    if (!/\S/.test(entry.decision ?? ""))
      problems.push(`${where}: no decision`);
    if ((entry.reason ?? "").length <= 20) problems.push(`${where}: no reason`);
    if (!Array.isArray(entry.routes) || entry.routes.length === 0)
      problems.push(`${where}: no routes`);
    for (const route of entry.routes ?? []) {
      if (operations.has(route))
        problems.push(`${where}: ${route} is a contract operation`);
      if (recorded.has(route))
        problems.push(`${route}: excluded twice (${recorded.get(route)})`);
      recorded.set(route, entry.family);
    }
  }
  const mountedKeys = new Set(mounted.map((r) => `${r.method} ${r.path}`));
  for (const key of mountedKeys) {
    const [method, path] = key.split(" ");
    if (operations.has(key) || recorded.has(key)) continue;
    // A HEAD probe of a path whose GET is a contract operation.
    if (method === "HEAD" && operations.has(`GET ${path}`)) continue;
    problems.push(`${key}: mounted, but no contract operation or exclusion`);
  }
  for (const key of recorded.keys())
    if (!mountedKeys.has(key))
      problems.push(`${key}: excluded but not mounted`);
  return problems;
}

const mounted = managedRouteFragments.flat();

test("every route the hosted server mounts has a contract operation or a recorded exclusion (DG-343)", () => {
  assert.ok(mounted.length > 200, "the route table is read");
  assert.deepEqual(
    inventoryProblems(mounted, contract, recordedExclusions(contract)),
    [],
  );
});

test("catalog curation and profile routes are recorded exclusions of 2026-11-12, exported files likewise (DG-343)", () => {
  const exclusions = recordedExclusions(contract);
  // DG-343 (contract 4.10.0): the contract records them, each with its reason.
  assert.deepEqual(
    exclusions.map((e) => e.family),
    ["catalog-curation", "profile"],
  );
  for (const entry of exclusions) {
    assert.deepEqual(
      Object.keys(entry).sort(),
      ["decided", "decision", "family", "reason", "routes"],
      entry.family,
    );
    assert.ok(entry.reason.length > 20, entry.family);
    assert.match(entry.decision, /^Owner decision 2026-11-12: /, entry.family);
  }
  // DG-549: the drawing address of a theme font, beside design-art.
  assert.equal(exclusions[0].routes.length, 17);
  assert.equal(exclusions[1].routes.length, 5);
  const byFamily = Object.fromEntries(exclusions.map((e) => [e.family, e]));
  for (const family of ["catalog-curation", "profile"]) {
    assert.equal(byFamily[family]?.decided, "2026-11-12", family);
    assert.ok(
      byFamily[family].routes.every(
        (route) =>
          route.includes("/api/catalog/") ||
          route.includes("/api/me/") ||
          route.includes("/api/avatars/"),
      ),
      family,
    );
  }
  const exported = contract["x-managed-mcp"].exclusions.excluded.find(
    (entry) => entry.family === "exports",
  );
  assert.equal(exported?.decided, "2026-11-12");
});

test("a mounted route outside the contract and the record fails the inventory (the review's first scratch change)", () => {
  const exclusions = recordedExclusions(contract);
  const extra = [
    ...mounted,
    { method: "GET", path: "/api/v1/scratch-unlisted-route" },
  ];
  assert.deepEqual(inventoryProblems(extra, contract, exclusions), [
    "GET /api/v1/scratch-unlisted-route: mounted, but no contract operation or exclusion",
  ]);
  // Dropping a recorded family leaves its routes unlisted; a stale record fails too.
  const withoutProfile = exclusions.filter((e) => e.family !== "profile");
  assert.equal(inventoryProblems(mounted, contract, withoutProfile).length, 5);
  const stale = exclusions.map((e) =>
    e.family === "profile"
      ? { ...e, routes: [...e.routes, "GET /api/me/gone"] }
      : e,
  );
  assert.deepEqual(inventoryProblems(mounted, contract, stale), [
    "GET /api/me/gone: excluded but not mounted",
  ]);
  // DG-343: a mounted HEAD passes only when its path's GET is an operation.
  assert.deepEqual(
    inventoryProblems(
      [...mounted, { method: "HEAD", path: "/api/v1/scratch-head-only" }],
      contract,
      exclusions,
    ),
    [
      "HEAD /api/v1/scratch-head-only: mounted, but no contract operation or exclusion",
    ],
  );
  const getPath = [...mounted].find(
    (r) => r.method === "GET" && r.path.startsWith("/api/v1/"),
  ).path;
  assert.deepEqual(
    inventoryProblems(
      [...mounted, { method: "HEAD", path: getPath }],
      contract,
      exclusions,
    ),
    [],
  );
});

/**
 * The planned entry the scratch checks below vary: the contract's first one, or, once every
 * planned operation has reached MCP and the list is empty, DG-294's former entry (its operation
 * is still a contract operation), so the checks never go vacuous.
 */
const SAMPLE_PLANNED = Object.freeze({
  family: "story-sections",
  workItem: "DG-294",
  operations: ["getStoryConsumers"],
});

// An empty planned list is valid: every implemented operation has a tool or an exclusion.
test("a planned entry carries a roadmap item id and names contract operations (DG-343)", () => {
  const { planned } = contract["x-managed-mcp"].exclusions;
  assert.ok(Array.isArray(planned));
  assert.deepEqual(plannedProblems(contract), []);
});

test("a planned entry with a malformed item id, no operation or an unknown operation fails (the review's second scratch change)", () => {
  const entry =
    contract["x-managed-mcp"].exclusions.planned[0] ?? SAMPLE_PLANNED;
  const scratch = (changes) => ({
    ...contract,
    "x-managed-mcp": {
      ...contract["x-managed-mcp"],
      exclusions: {
        ...contract["x-managed-mcp"].exclusions,
        planned: [{ ...entry, ...changes }],
      },
    },
  });
  assert.match(
    plannedProblems(scratch({ workItem: "roadmap-1" }))[0],
    /roadmap-1 is not a roadmap item id/,
  );
  assert.match(
    plannedProblems(scratch({ operations: [] }))[0],
    /names no operation/,
  );
  assert.deepEqual(
    plannedProblems(scratch({ operations: ["scratchUnknownOperation"] })),
    [
      `planned ${entry.family}: scratchUnknownOperation is not a contract operation`,
    ],
  );
});
