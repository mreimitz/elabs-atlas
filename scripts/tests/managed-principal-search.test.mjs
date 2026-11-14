import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRINCIPAL_SEARCH_LIMIT,
  PRINCIPAL_SEARCH,
  createPrincipalSearchLimit,
  principalQuery,
} from "../../server/managed/principal-search.mjs";
import {
  PRINCIPAL_SEARCH_ENVIRONMENT,
  loadManagedConfig,
} from "../../server/managed/config.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

const invalid = (e) => e.name === "StoreError" && e.code === "invalid-input";

test("principal queries are trimmed to 2..100 code points of printable text", () => {
  assert.equal(principalQuery("  Bea  "), "Bea");
  assert.equal(principalQuery(" \tO'ä\n"), "O'ä");
  assert.equal(principalQuery("ab"), "ab");
  assert.equal(principalQuery("😀😀"), "😀😀");
  assert.equal(principalQuery("b".repeat(100)), "b".repeat(100));
  assert.equal(
    principalQuery(`${" ".repeat(78)}${"b".repeat(100)}${" ".repeat(78)}`),
    "b".repeat(100),
  );
  for (const raw of [
    undefined,
    null,
    42,
    "",
    "a",
    " a ",
    "😀",
    "b".repeat(101),
    `${" ".repeat(200)}ab${" ".repeat(55)}`,
    "a\u0001b",
    "a\u007fb",
    "a\nb",
    "\ud800ab",
  ])
    assert.throws(() => principalQuery(raw), invalid, JSON.stringify(raw));
  assert.deepEqual(
    { ...PRINCIPAL_SEARCH },
    {
      rawQuery: 256,
      minQuery: 2,
      maxQuery: 100,
      defaultLimit: 10,
      maxLimit: 25,
    },
  );
});

test("the search limit is a per-credential and a process-wide token bucket", () => {
  let now = 0;
  const limit = createPrincipalSearchLimit(
    {
      capacity: 2,
      refillPerMinute: 60,
      totalCapacity: 3,
      totalRefillPerMinute: 60,
    },
    () => now,
  );
  // A burst of two per session; the third search of a session is refused.
  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("a"), false);
  // Another session has its own budget, until the process budget is spent.
  assert.equal(limit.take("b"), true);
  assert.equal(limit.take("b"), false, "process budget of 3 spent");
  // A refusal takes nothing: after one second each bucket refilled one token.
  now += 1000;
  assert.equal(limit.take("b"), true);
  assert.equal(limit.take("a"), false, "process budget spent again");
  now += 1000;
  assert.equal(limit.take("a"), true);
  // A clock that steps back refills nothing.
  now -= 5000;
  assert.equal(limit.take("a"), false);
  // Credentials are strings of at most 128 characters.
  for (const key of [undefined, "", 7, "x".repeat(129)])
    assert.equal(limit.take(key), false);
});

test("the search limit keeps at most maxSessions buckets, least recently used evicted", () => {
  const limit = createPrincipalSearchLimit(
    { capacity: 1, refillPerMinute: 1, maxSessions: 2, totalCapacity: 100 },
    () => 0,
  );
  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("b"), true);
  assert.equal(limit.take("a"), false);
  // A third session evicts the least recently used one ("b"), which then
  // starts full again; "a" was used last and keeps its spent bucket.
  assert.equal(limit.take("c"), true);
  assert.equal(limit.take("a"), false);
  assert.equal(limit.take("b"), true);
});

test("search limit options are validated", () => {
  assert.deepEqual(
    { ...DEFAULT_PRINCIPAL_SEARCH_LIMIT },
    {
      capacity: 10,
      refillPerMinute: 30,
      totalCapacity: 60,
      totalRefillPerMinute: 300,
      maxSessions: 10000,
    },
  );
  for (const options of [
    { capacity: 0 },
    { capacity: 1.5 },
    { refillPerMinute: -1 },
    { totalCapacity: "10" },
    { maxSessions: 0 },
    { unknown: 1 },
  ])
    assert.throws(() => createPrincipalSearchLimit(options), /Invalid/);
  assert.throws(() => createPrincipalSearchLimit({}, "clock"), /Invalid/);
});

test("ATLAS_ENTRA_PRINCIPAL_SEARCH turns on people search only when exactly true", () => {
  assert.equal(PRINCIPAL_SEARCH_ENVIRONMENT, "ATLAS_ENTRA_PRINCIPAL_SEARCH");
  const env = {
    ATLAS_PUBLIC_ORIGIN: configInput.origin,
    ATLAS_ENTRA_TENANT_ID: configInput.tenantId,
    ATLAS_ENTRA_CLIENT_ID: configInput.clientId,
    ATLAS_ENTRA_CLIENT_SECRET: "env-client-secret",
    ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS:
      configInput.eligibilityGroupIds.join(","),
    ATLAS_ENTRA_MEMBERSHIP_MODE: configInput.membershipMode,
    ATLAS_ENTRA_READINESS_OBJECT_ID: configInput.readinessObjectId,
    ATLAS_SESSION_ABSOLUTE_MS: "600000",
    ATLAS_SESSION_IDLE_MS: "60000",
    ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS: "10000",
    ATLAS_LOGIN_ATTEMPT_TTL_MS: "60000",
    ATLAS_IDENTITY_NETWORK_TIMEOUT_MS: "1000",
    ATLAS_GRAPH_MAX_PAGES: "5",
    ATLAS_GRAPH_MAX_RESULTS: "50",
    ATLAS_GRAPH_MAX_RESPONSE_BYTES: "10000",
  };
  const searchOf = (extra) =>
    validateIdentityConfig(
      loadManagedConfig({ ...env, ...extra }).services.identity,
    ).search;
  // Off by default and for anything but exactly "true".
  for (const value of [undefined, "", "false", "TRUE", "1", "yes", " true"])
    assert.deepEqual(
      [searchOf({ [PRINCIPAL_SEARCH_ENVIRONMENT]: value }).enabled],
      [false],
      String(value),
    );
  const on = searchOf({ [PRINCIPAL_SEARCH_ENVIRONMENT]: "true" });
  assert.equal(on.enabled, true);
  // People only: no variable declares a group read permission.
  assert.equal(on.groupReadPermission, null);
  // The switch never selects identity on its own.
  assert.equal(
    loadManagedConfig({ [PRINCIPAL_SEARCH_ENVIRONMENT]: "true" }).services
      .identity,
    null,
  );
});
