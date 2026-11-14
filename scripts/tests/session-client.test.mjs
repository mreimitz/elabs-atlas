import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { organizationName } from "../../server/managed/organization.mjs";
import { resolvePackValues } from "../../server/managed/managed-contract.mjs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { runnerImport } from "vite";
import { SidebarProvider } from "@elabs-ai/components-ui";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active organization pack's name, escaped for a pattern (docs/organization-pack.md, "Wording").
const ORG = organizationName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { parseSession, getSession, signOut } = await load(
  "src/workspace/client.ts",
);
const { AccessSection, AccessPanel, SessionAccount, accountUser } = await load(
  "src/shell/access-section.tsx",
);

// Version 1: the local dev server (schema/session.v1.schema.json).
const cap = (allowed) => ({ allowed, reason: "granted" });
const capabilities = (allowed = true) => ({
  "workspace.read": cap(allowed),
  "workspace.write": cap(allowed),
  "catalog.read": cap(allowed),
  "catalog.documentation.write": cap(allowed),
  "mcp.connect": cap(allowed),
  "role.manage": { allowed: false, reason: "not-granted" },
});
const local = () => ({
  version: 1,
  mode: "local",
  subject: null,
  deploymentRole: null,
  userAuthorizationEnforced: false,
  capabilities: capabilities(true),
});
const managedV1 = () => ({
  version: 1,
  mode: "managed",
  subject: { id: "oid-1234", displayName: "Ada <b>Lovelace</b>" },
  deploymentRole: "viewer",
  userAuthorizationEnforced: true,
  capabilities: capabilities(false),
});

// Version 2: the managed server (components.schemas.Session in managed-api.v1.json).
// Every fixture below is validated against that schema with ajv.
const SUBJECT_ID = "60239830-e09e-41cd-9cfa-ad74eca43790";
const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const managedFresh = () => ({
  version: 2,
  mode: "managed",
  subject: {
    id: SUBJECT_ID,
    tenantId: TENANT_ID,
    displayName: "Ada <b>Lovelace</b>",
  },
  userAuthorizationEnforced: true,
  deploymentRole: "employee",
  capabilities: { "session.read": { allowed: true, reason: "allowed" } },
});
const managedGrace = () => ({
  ...managedFresh(),
  capabilities: {
    "session.read": { allowed: true, reason: "allowed" },
    "document.read": { allowed: true, reason: "allowed" },
    "document.write": { allowed: false, reason: "unavailable" },
    "folder.create": { allowed: false, reason: "unavailable" },
  },
});
const managedAdministrator = () => ({
  ...managedFresh(),
  deploymentRole: "platform-administrator",
  capabilities: {
    "session.read": { allowed: true, reason: "allowed" },
    "audit.read": { allowed: false, reason: "forbidden" },
  },
});

// Resolved as the server reads it (DG-354: organization pack values in place of markers).
const contract = resolvePackValues(
  JSON.parse(readFileSync(`${root}/schema/managed-api.v1.json`, "utf8")),
);
const ajv = new Ajv2020({ strict: true });
addFormats(ajv);
ajv.addFormat("binary", true);
ajv.addSchema({
  $id: "urn:atlas:session-client-test",
  $defs: JSON.parse(
    JSON.stringify(contract.components.schemas).replaceAll(
      "#/components/schemas/",
      "#/$defs/",
    ),
  ),
});
const validSession = ajv.compile({
  $ref: "urn:atlas:session-client-test#/$defs/Session",
});

test("every managed mock fixture matches the managed-api Session schema", () => {
  for (const fixture of [
    managedFresh(),
    managedGrace(),
    managedAdministrator(),
  ])
    assert.equal(
      validSession(fixture),
      true,
      JSON.stringify(validSession.errors),
    );
  assert.equal(validSession(managedV1()), false);
  assert.equal(validSession(local()), false);
});

test("parses local v1 and managed v1 and v2 sessions", () => {
  assert.equal(parseSession(local()).mode, "local");
  assert.equal(parseSession(managedV1()).subject.id, "oid-1234");
  const fresh = parseSession(managedFresh());
  assert.equal(fresh.version, 2);
  assert.equal(fresh.subject.tenantId, TENANT_ID);
  assert.deepEqual(Object.keys(fresh.capabilities), ["session.read"]);
  assert.equal(
    parseSession(managedGrace()).capabilities["document.write"].reason,
    "unavailable",
  );
  assert.equal(
    parseSession(managedAdministrator()).deploymentRole,
    "platform-administrator",
  );
});

test("rejects every unknown or inconsistent v1 shape", () => {
  const bad = [null, [], "x", { ...managedV1(), version: 3 }];
  const mutate = (fn) => {
    const s = managedV1();
    fn(s);
    bad.push(s);
  };
  mutate((s) => (s.extra = 1));
  mutate((s) => (s.subject.email = "a@b"));
  mutate((s) => (s.subject = null));
  mutate((s) => (s.subject.displayName = ""));
  mutate((s) => (s.deploymentRole = "owner"));
  mutate((s) => (s.deploymentRole = "employee"));
  mutate((s) => (s.deploymentRole = null));
  mutate((s) => (s.userAuthorizationEnforced = false));
  mutate((s) => (s.capabilities.admin = cap(true)));
  mutate((s) => delete s.capabilities["mcp.connect"]);
  mutate((s) => (s.capabilities["workspace.read"].allowed = "yes"));
  mutate((s) => (s.capabilities["workspace.read"].reason = ""));
  mutate((s) => (s.capabilities["workspace.read"].note = "x"));
  const l = local();
  l.subject = managedV1().subject;
  bad.push(l);
  const l2 = local();
  l2.userAuthorizationEnforced = true;
  bad.push(l2);
  for (const value of bad)
    assert.throws(() => parseSession(value), { code: "session-invalid" });
});

test("rejects every v2 shape the managed schema refuses, as the schema does", () => {
  const bad = [{ ...managedFresh(), version: "2" }];
  const mutate = (fn, base = managedGrace) => {
    const s = base();
    fn(s);
    bad.push(s);
  };
  mutate((s) => (s.extra = 1));
  mutate((s) => delete s.capabilities);
  mutate((s) => (s.mode = "local"));
  mutate((s) => (s.userAuthorizationEnforced = false));
  mutate((s) => (s.deploymentRole = "viewer"));
  mutate((s) => (s.deploymentRole = "admin"));
  mutate((s) => (s.deploymentRole = null));
  mutate((s) => (s.subject = null));
  mutate((s) => delete s.subject.tenantId);
  mutate((s) => (s.subject.email = "a@b"));
  mutate((s) => (s.subject.id = "oid-1234"));
  mutate((s) => (s.subject.tenantId = "tenant"));
  mutate((s) => (s.subject.displayName = ""));
  mutate((s) => (s.subject.displayName = "x".repeat(4097)));
  mutate((s) => (s.capabilities = []));
  mutate((s) => (s.capabilities["workspace.read"] = cap(true)));
  mutate((s) => (s.capabilities["role.manage"] = cap(false)));
  mutate((s) => (s.capabilities["document.write"].reason = "granted"));
  mutate((s) => (s.capabilities["document.write"].reason = ""));
  mutate((s) => (s.capabilities["document.write"].allowed = "no"));
  mutate((s) => delete s.capabilities["document.write"].reason);
  mutate((s) => (s.capabilities["document.write"].note = "x"));
  mutate((s) => (s.capabilities["document.write"] = null));
  // A v1 body relabelled as v2 is still the wrong model.
  bad.push({ ...managedV1(), version: 2 });
  for (const value of bad) {
    assert.equal(validSession(value), false, JSON.stringify(value));
    assert.throws(() => parseSession(value), { code: "session-invalid" });
  }
});

function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return calls;
}
const reply = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

test("getSession errors on malformed JSON and on 401", async () => {
  stubFetch(() => new Response("<html>", { status: 200 }));
  await assert.rejects(getSession(), { code: "session-invalid" });
  stubFetch(() =>
    reply(401, {
      error: "Authentication is required.",
      code: "authentication-required",
    }),
  );
  await assert.rejects(getSession(), { status: 401 });
});

test("signOut sends the CSRF token header with same-origin credentials", async () => {
  const calls = stubFetch((url) =>
    url === "/api/auth/csrf" ? reply(200, { token: "tok-1" }) : reply(204),
  );
  await signOut();
  assert.equal(calls[0].url, "/api/auth/csrf");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[1].url, "/api/auth/logout");
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].init.credentials, "same-origin");
  assert.equal(calls[1].init.headers["X-CSRF-Token"], "tok-1");
  assert.equal(calls[1].init.body, undefined);
});

test("signOut stops when the token is missing or logout is refused", async () => {
  let calls = stubFetch(() => reply(200, { token: "" }));
  await assert.rejects(signOut());
  assert.equal(calls.length, 1);
  calls = stubFetch((url) =>
    url === "/api/auth/csrf"
      ? reply(200, { token: "t" })
      : reply(403, { error: "no", code: "csrf-invalid" }),
  );
  await assert.rejects(signOut(), { status: 403 });
});

test("getSession accepts the managed v2 body and rejects a guessed one", async () => {
  stubFetch(() => reply(200, managedFresh()));
  assert.equal((await getSession()).deploymentRole, "employee");
  stubFetch(() => reply(200, { ...managedFresh(), deploymentRole: "viewer" }));
  await assert.rejects(getSession(), { code: "session-invalid" });
});

const render = (session) =>
  renderToStaticMarkup(
    createElement(AccessSection, { session: parseSession(session) }),
  );

test("managed v2 session renders identity, role label, listed capabilities and sign out; escapes text", () => {
  const html = render(managedFresh());
  assert.match(html, new RegExp(`${ORG} workspace`));
  assert.match(html, /Ada &lt;b&gt;Lovelace&lt;\/b&gt;/);
  assert.match(html, new RegExp(SUBJECT_ID));
  assert.match(html, /<dd>Employee<\/dd>/);
  assert.match(html, /View your session/);
  assert.match(html, /Available/);
  assert.match(html, /Sign out/);
  // Only the actions the server listed are shown; no local or invented rows.
  assert.doesNotMatch(html, /Edit documents|Edit workspace|Manage roles/);
  assert.doesNotMatch(html, /Local workspace/);
  assert.doesNotMatch(html, /Administrator/i);
  assert.doesNotMatch(html, /Editing is paused/);
  assert.doesNotMatch(html, new RegExp(TENANT_ID));
});

test("managed v2 grace session shows the read-only notice and unavailable writes", () => {
  const html = render(managedGrace());
  assert.match(html, /data-slot="session-read-only"/);
  assert.match(html, /Editing is paused/);
  assert.match(html, new RegExp(`cannot reach the ${ORG} directory`));
  assert.match(
    html,
    /<dt>Edit documents<\/dt><dd[^>]*>Temporarily unavailable<\/dd>/,
  );
  assert.match(
    html,
    /<dt>Create folders<\/dt><dd[^>]*>Temporarily unavailable<\/dd>/,
  );
  assert.match(html, /<dt>Open documents<\/dt><dd[^>]*>Available<\/dd>/);
  assert.match(html, /Sign out/);
});

test("a refused (not outage) action is unavailable without the read-only notice", () => {
  const html = render(managedAdministrator());
  assert.match(html, /<dd>Administrator<\/dd>/);
  assert.match(html, /<dt>Read the audit log<\/dt><dd[^>]*>Unavailable<\/dd>/);
  assert.doesNotMatch(html, /Editing is paused/);
});

test("managed v1 session keeps its existing display", () => {
  const html = render(managedV1());
  assert.match(html, new RegExp(`${ORG} workspace`));
  assert.match(html, /oid-1234/);
  assert.match(html, /<dd>viewer<\/dd>/);
  assert.match(html, /Edit catalog documentation/);
  assert.match(html, /Sign out/);
  assert.doesNotMatch(html, /Local workspace/);
});

test("local session keeps the honest no-sign-in state and no sign out", () => {
  const html = render(local());
  assert.match(html, /Local workspace/);
  assert.match(html, new RegExp(`No ${ORG} sign-in or user roles are active`));
  assert.match(html, /Edit catalog documentation/);
  assert.doesNotMatch(html, /Sign out/);
  assert.doesNotMatch(html, /Signed in as/);
});

const panel = (state, gateSession = null) =>
  renderToStaticMarkup(
    createElement(AccessPanel, { state, gateSession, onRetry: () => {} }),
  );
const ready = (body) => ({ status: "ready", session: parseSession(body) });
const LOCAL_ONLY =
  /User and role management is planned|Planned deployment roles|Viewer|Publisher/;

test("the Access tab keeps the local-only wording for local sessions", () => {
  const html = panel(ready(local()), parseSession(local()));
  assert.match(html, /User and role management is planned/);
  assert.match(html, /Planned deployment roles/);
  // Owner decisions of 2026-10-04: Employee and Administrator; access per folder.
  assert.match(html, /<dt[^>]*>Employee<\/dt>/);
  assert.match(html, /<dt[^>]*>Administrator<\/dt>/);
  assert.match(html, new RegExp(`Every signed-in ${ORG} colleague`));
  assert.match(html, /Reader, Contributor or Co-owner/);
  assert.doesNotMatch(html, /Viewer|Publisher|commenter/);
});

test("the Access tab drops the local-only wording for managed v2 sessions", () => {
  for (const body of [managedFresh(), managedGrace(), managedAdministrator()]) {
    const html = panel(ready(body), parseSession(body));
    assert.doesNotMatch(html, LOCAL_ONLY);
    assert.match(
      html,
      new RegExp(`Your ${ORG} account and what this Atlas deployment`),
    );
    assert.match(html, /Signed in as/);
  }
  // While its own fetch loads or fails, the gate's session decides the wording.
  const gate = parseSession(managedFresh());
  assert.doesNotMatch(panel({ status: "loading" }, gate), LOCAL_ONLY);
  const failed = panel({ status: "error" }, gate);
  assert.doesNotMatch(failed, LOCAL_ONLY);
  assert.match(failed, /could not be loaded/);
});

const account = (session) =>
  renderToStaticMarkup(
    createElement(
      SidebarProvider,
      null,
      createElement(SessionAccount, { session, onSettings: () => {} }),
    ),
  );

test("the sidebar account row shows the managed user and the organization's workspace", () => {
  const html = account(parseSession(managedFresh()));
  assert.match(
    html,
    new RegExp(`aria-label="Ada &lt;b&gt;Lovelace&lt;/b&gt; ${ORG} workspace"`),
  );
  assert.match(html, /class="truncate font-medium">Ada &lt;b&gt;Lovelace/);
  assert.doesNotMatch(html, /Local workspace|Not signed in/);
  assert.deepEqual(accountUser(parseSession(managedGrace())), {
    name: "Ada <b>Lovelace</b>",
    email: `${organizationName} workspace`,
  });
});

test("the sidebar account row keeps local wording and admits an unknown session", () => {
  const html = account(parseSession(local()));
  assert.match(html, /aria-label="Local workspace Not signed in"/);
  assert.deepEqual(accountUser(null), {
    name: "Atlas workspace",
    email: "Account details unavailable",
  });
  // Outside its own fallback name (under a pack whose organization is named "Atlas" the two
  // spellings coincide), the unknown row shows neither the local nor the organization label.
  assert.doesNotMatch(
    account(null).replaceAll(accountUser(null).name, ""),
    new RegExp(`Local workspace|${ORG} workspace`),
  );
});
