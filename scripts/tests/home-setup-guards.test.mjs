/**
 * DG-491: the setup read's guard and its two client calls (`GET /api/v1/me/setup`,
 * `POST /api/v1/me/setup/hide`), against the draft contract (RS-39 section 7): five booleans and
 * nothing else.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const facts = (over = {}) => ({
  signedIn: true,
  hasKey: false,
  ownsAsset: false,
  follows: false,
  hidden: false,
  ...over,
});

test("the setup facts are read as the contract says: five booleans", () => {
  assert.deepEqual(ui.parseSetupFacts(facts()), facts());
  const all = facts({ hasKey: true, ownsAsset: true, follows: true });
  assert.deepEqual(ui.parseSetupFacts(all), all);
});

test("a setup body with a stray key, a missing fact or a wrong type is refused", () => {
  const { hidden: _hidden, ...missing } = facts();
  for (const bad of [
    { ...facts(), extra: true },
    missing,
    facts({ hasKey: "yes" }),
    facts({ hidden: null }),
    null,
    [],
    "setup",
  ])
    assert.throws(() => ui.parseSetupFacts(bad), JSON.stringify(bad));
});

test("getMySetup reads GET /me/setup; hideMySetup posts with the CSRF token and no body", async () => {
  const hides = [
    respond(204, undefined),
    respond(503, errorBody("session-read-only")),
  ];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/me/setup": () => respond(200, facts({ hasKey: true })),
    "POST /api/v1/me/setup/hide": () => hides.shift(),
  });
  const client = ui.createManagedClient(fetcher);
  assert.deepEqual(await client.getMySetup(), facts({ hasKey: true }));
  assert.equal(await client.hideMySetup(), undefined);
  await assert.rejects(client.hideMySetup(), { status: 503 });
  const writes = calls.filter((c) => c.key === "POST /api/v1/me/setup/hide");
  assert.equal(writes.length, 2);
  for (const call of writes) {
    assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
    assert.equal(call.body, null);
  }
});
