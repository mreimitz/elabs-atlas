/**
 * DG-72: the browser's session parser must accept exactly what the managed server sends.
 * These tests build GET /api/session bodies with the real server code (the composed
 * `sessionAdapter` over `createManagedReadServices`, authenticated by the real identity
 * adapter on the isolated harness) and feed them to the frontend `parseSession`. They
 * also pin the parser's enums to schema/managed-api.v1.json so either side drifting fails.
 * No network: the identity harness answers OIDC and Graph in-process.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { organizationName } from "../../server/managed/organization.mjs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { resolvePackValues } from "../../server/managed/managed-contract.mjs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  createManagedReadServices,
  READ_ONLY_REFUSED_CAPABILITIES,
} from "../../server/managed/read-services.mjs";
import { sessionAdapter } from "../../server/managed/composition.mjs";
import { sessionAccess } from "../../server/managed/identity.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { identityHarness, tenantId } from "./helpers/identity-harness.mjs";

// The active organization pack's name, escaped for a pattern (docs/organization-pack.md, "Wording").
const ORG = organizationName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const {
  parseSession,
  MANAGED_CAPABILITIES,
  MANAGED_CAPABILITY_REASONS,
  MANAGED_DEPLOYMENT_ROLES,
} = await load("src/managed/session-api.ts");
const { AccessSection, MANAGED_WRITE_ACTIONS, writesPausedByOutage } =
  await load("src/shell/access-section.tsx");

// Resolved as the server reads it (DG-354: organization pack values in place of markers).
const contract = resolvePackValues(
  JSON.parse(readFileSync(`${root}/schema/managed-api.v1.json`, "utf8")),
);
const schemas = contract.components.schemas;
const ajv = new Ajv2020({ strict: true });
addFormats(ajv);
ajv.addFormat("binary", true);
ajv.addSchema({
  $id: "urn:atlas:session-v2-contract-test",
  $defs: JSON.parse(
    JSON.stringify(schemas).replaceAll("#/components/schemas/", "#/$defs/"),
  ),
});
const validSession = ajv.compile({
  $ref: "urn:atlas:session-v2-contract-test#/$defs/Session",
});

const MIN = 60000;
// Long sessions so only the directory re-check window decides freshness.
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };

/**
 * The read service needs PostgreSQL's read-model surface; this adapts the harness's
 * in-memory identity store to the few calls a session read makes. `tx.write()` refuses,
 * as a PostgreSQL read transaction does.
 */
function sessionReadStore(store) {
  return {
    read: (fn) =>
      store.read((tx) =>
        fn({
          canWrite() {
            return false;
          },
          write() {
            throw new StoreError("read-only-transaction");
          },
          policyEpoch: 1,
          sessions: tx.sessions,
          subjects: tx.subjects,
          readModels: {
            withMetadataBudget: () => ({
              subjects: { get: ({ id }) => tx.subjects.get(id) },
              metadataConsumption: () => ({ total: 0, headers: 0 }),
            }),
          },
        }),
      ),
  };
}

async function signedIn() {
  const h = identityHarness({ input: long });
  const sessions = sessionAdapter(
    createManagedReadServices({
      store: sessionReadStore(h.store),
      clock: h.store.clock,
      tenantId,
    }),
  );
  const login = await h.login();
  const input = { sessionToken: login.cookies[0].value };
  return { h, sessions, authenticate: () => h.identity.authenticate(input) };
}

function assertAccepted(body) {
  assert.equal(validSession(body), true, JSON.stringify(validSession.errors));
  const session = parseSession(JSON.parse(JSON.stringify(body)));
  assert.equal(session.version, 2);
  assert.equal(session.mode, "managed");
  return session;
}

test("the parser's enums are exactly the managed-api schema's", () => {
  assert.deepEqual(
    [...MANAGED_CAPABILITIES].sort(),
    Object.keys(schemas.Capabilities.properties).sort(),
  );
  assert.deepEqual(
    [...MANAGED_CAPABILITY_REASONS].sort(),
    [...schemas.Capability.properties.reason.enum].sort(),
  );
  assert.deepEqual(
    [...MANAGED_DEPLOYMENT_ROLES].sort(),
    [...schemas.Session.properties.deploymentRole.enum].sort(),
  );
  assert.deepEqual(Object.keys(schemas.Session.properties).sort(), [
    "capabilities",
    "deploymentRole",
    "mode",
    "subject",
    "userAuthorizationEnforced",
    "version",
  ]);
  assert.deepEqual(Object.keys(schemas.Subject.properties).sort(), [
    "displayName",
    "id",
    "tenantId",
  ]);
});

test("the UI's outage write set is exactly the server's grace refusals", () => {
  assert.deepEqual(
    [...MANAGED_WRITE_ACTIONS].sort(),
    [...READ_ONLY_REFUSED_CAPABILITIES].sort(),
  );
});

test("a fresh session built by the real server is accepted, without the paused notice", async () => {
  const { h, sessions, authenticate } = await signedIn();
  const actor = await authenticate();
  assert.equal(sessionAccess(actor, h.store.clock()), "full");
  const session = assertAccepted(await sessions.read(actor));
  assert.equal(session.subject.id, actor.id);
  assert.equal(session.subject.tenantId, tenantId);
  assert.equal(session.deploymentRole, "employee");
  assert.deepEqual(Object.keys(session.capabilities), ["session.read"]);
  assert.equal(writesPausedByOutage(session), false);
  const html = renderToStaticMarkup(createElement(AccessSection, { session }));
  assert.match(html, new RegExp(`${ORG} workspace`));
  assert.match(html, /<dd>Employee<\/dd>/);
  assert.match(html, /Sign out/);
  assert.doesNotMatch(html, /Editing is paused|Temporarily unavailable/);
});

test("a directory-outage grace session built by the real server shows editing paused", async () => {
  const { h, sessions, authenticate } = await signedIn();
  h.advance(16 * MIN);
  h.controls.pageFailure = 1; // Graph fails: outage, not a loss of eligibility.
  const actor = await authenticate();
  assert.equal(sessionAccess(actor, h.store.clock()), "read-only");
  const session = assertAccepted(await sessions.read(actor));
  assert.equal(session.subject.id, actor.id);
  assert.deepEqual(session.capabilities["session.read"], {
    allowed: true,
    reason: "allowed",
  });
  const refused = Object.keys(session.capabilities).filter(
    (name) => name !== "session.read",
  );
  // DG-584 added table.rows.write.
  assert.equal(refused.length, 20);
  for (const name of refused)
    assert.deepEqual(session.capabilities[name], {
      allowed: false,
      reason: "unavailable",
    });
  assert.equal(writesPausedByOutage(session), true);
  const html = renderToStaticMarkup(createElement(AccessSection, { session }));
  assert.match(html, /data-slot="session-read-only"/);
  assert.match(html, /Editing is paused/);
  assert.equal(html.match(/Temporarily unavailable/g).length, 20);
});
