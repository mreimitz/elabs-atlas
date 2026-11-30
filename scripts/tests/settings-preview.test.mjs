/**
 * The Settings preview with sample data (`#dev/settings-preview`, review round 2 of
 * 2026-10-04): without a session Atlas reads no personal API keys, activity, feedback or
 * administration routes, so a development build shows those Settings sections against an
 * in-memory sample server that answers every read their tabs make.
 *
 * Every answer of that server is validated against the agreed 2026-10-04 shapes
 * (helpers/settings-ui-shapes.mjs) or schema/managed-api.v1.json, every request it accepts
 * against the agreed request shapes, and the flows run through the real managed client and its
 * strict guards. The preview must never claim more than the agreement: 5 active keys, one-line
 * reasons, If-Match, CSRF, 404 for a non-administrator, the mounted recovery route's 409 for a
 * handover to oneself, and the 401 of a server without these routes ("Not offered").
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  managedSession,
  managedValidator,
} from "./helpers/managed-ui-fixtures.mjs";
import { shapeValidator } from "./helpers/settings-ui-shapes.mjs";
import { adminError } from "../../server/managed/routes/admin.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/settings-ui-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
// The active pack's theme family, as the application registers it.
const { appThemes } = (
  await runnerImport(`${root}/src/themes/app-theme.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const NOW = Date.parse("2026-10-04T10:00:00Z");

/** Which agreed shape answers a request, by method and path. */
function answerShape(method, path, status) {
  if (status >= 400) return ["contract", "Error"];
  if (path === "/api/auth/csrf") return ["contract", "CsrfToken"];
  if (path === "/api/v1/me/api-keys")
    return method === "POST"
      ? ["agreed", "CreatedApiKey"]
      : ["agreed", "ApiKeyList"];
  if (path === "/api/v1/admin/email-invitations")
    return method === "POST"
      ? ["contract", "EmailInvitation"]
      : ["contract", "EmailInvitationPage"];
  if (path.startsWith("/api/v1/admin/email-invitations/"))
    return ["contract", "EmailInvitation"];
  if (path === "/api/v1/admin/users") return ["agreed", "AdminUserPage"];
  if (path === "/api/v1/admin/orphaned-folders")
    return ["agreed", "OrphanedFolderPage"];
  if (path === "/api/v1/admin/directory") return ["agreed", "AdminDirectory"];
  if (path === "/api/v1/admin/invitations") return ["agreed", "AdminUser"];
  if (path.endsWith("/sign-out")) return ["agreed", "SignOutResult"];
  if (path.startsWith("/api/v1/admin/users/")) return ["agreed", "AdminUser"];
  if (path.startsWith("/api/v1/recovery/")) return ["contract", "Recovery"];
  return null;
}

/** Which agreed shape a request body has. */
function requestShape(method, path) {
  if (path === "/api/v1/me/api-keys" && method === "POST")
    return ["agreed", "CreateApiKeyRequest"];
  if (path === "/api/v1/admin/email-invitations" && method === "POST")
    return ["contract", "EmailInvitationRequest"];
  if (path.endsWith("/suspension") && method === "POST")
    return ["agreed", "SuspensionRequest"];
  if (path.endsWith("/administrator"))
    return ["agreed", "AdministratorRequest"];
  if (path.startsWith("/api/v1/recovery/"))
    return ["contract", "RecoveryRequest"];
  return null;
}

const validator = ([where, name]) =>
  where === "contract" ? managedValidator(name) : shapeValidator(name);

/**
 * A sample server whose every answer is checked against its shape, and whose every accepted
 * request body is checked too: the preview may not accept what the agreement refuses.
 */
function checkedServer() {
  const server = ui.createPreviewServer({ now: () => NOW });
  const seen = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(input, "http://preview.invalid");
    const method = init.method ?? "GET";
    const response = await server.fetch(input, init);
    seen.push({ method, path: url.pathname, status: response.status });
    if (response.status === 204) return response;
    const body = await response.clone().json();
    const shape = answerShape(method, url.pathname, response.status);
    assert.ok(shape, `no shape for ${method} ${url.pathname}`);
    const validate = validator(shape);
    assert.equal(
      validate(body),
      true,
      `${method} ${url.pathname} → ${shape[1]}: ${JSON.stringify(validate.errors)}`,
    );
    const request = requestShape(method, url.pathname);
    if (request && response.ok) {
      const valid = validator(request)(JSON.parse(init.body));
      assert.equal(valid, true, `accepted a non-${request[1]} body`);
    }
    return response;
  };
  return { server, fetch, seen, client: ui.createManagedClient(fetch) };
}

async function refusal(promise) {
  try {
    await promise;
  } catch (error) {
    return { status: error.status, code: error.code };
  }
  assert.fail("expected a refusal");
}

test("the Settings preview is a development route of its own", () => {
  assert.deepEqual(ui.parseRoute("#dev/settings-preview"), {
    kind: "dev",
    name: "settings-preview",
  });
  assert.equal(ui.toHash(ui.SETTINGS_PREVIEW_ROUTE), "#dev/settings-preview");
});

test("the sample session is a contract Session v2 for both roles", () => {
  for (const role of ["employee", "platform-administrator"]) {
    const session = ui.previewSession(role);
    const validate = managedValidator("Session");
    assert.equal(validate(session), true, JSON.stringify(validate.errors));
    assert.deepEqual(ui.parseSession(session), session);
    assert.equal(
      ui.isAdministratorSession(session),
      role === "platform-administrator",
    );
    // Like the server, it lists `session.read` only.
    assert.deepEqual(Object.keys(session.capabilities), ["session.read"]);
  }
});

test("API keys: the sample list, five active at most, a one-time secret, revoke", async () => {
  const { client, server } = checkedServer();
  const list = await client.listApiKeys();
  assert.equal(list.limit, 5);
  assert.deepEqual(
    list.items.map((key) => [key.name, key.status, key.expiresAt === null]),
    [
      ["Claude Code on my laptop", "active", false],
      ["Build agent", "active", true],
      ["Old test key", "expired", false],
    ],
  );
  const validities = ["7d", "1y", "never"];
  const created = [];
  for (const validity of validities)
    created.push(
      await client.createApiKey({ name: `Key ${validity}`, validity }),
    );
  for (const [n, { key, secret }] of created.entries()) {
    // A sample secret says so, and its first 12 characters are the listed prefix.
    assert.match(secret, /^atlas_[a-z0-9]{6}_preview_[a-z0-9]{24}$/);
    assert.equal(key.prefix, secret.slice(0, 12));
    assert.equal(key.status, "active");
    const days = { "7d": 7, "1y": 365, never: null }[validities[n]];
    assert.equal(
      key.expiresAt,
      days === null ? null : new Date(NOW + days * 86_400_000).toISOString(),
    );
  }
  // Five active keys now: the sixth is refused with 409, as agreed.
  assert.deepEqual(
    await refusal(
      client.createApiKey({ name: "One too many", validity: "7d" }),
    ),
    { status: 409, code: "conflict" },
  );
  // An invalid validity or name is a 400, never stored.
  for (const body of [
    { name: "x", validity: "2d" },
    { name: "x", validity: "toString" },
    { name: "", validity: "7d" },
    { name: "x".repeat(65), validity: "7d" },
    { name: "x", validity: "7d", extra: true },
  ]) {
    const response = await server.fetch("/api/v1/me/api-keys", {
      method: "POST",
      headers: { "X-CSRF-Token": ui.PREVIEW_CSRF_TOKEN },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  await client.revokeApiKey(created[0].key.id);
  const after = await client.listApiKeys();
  assert.equal(after.items.length, 5);
  assert.ok(!after.items.some((key) => key.id === created[0].key.id));
  assert.deepEqual(await refusal(client.revokeApiKey(created[0].key.id)), {
    status: 404,
    code: "not-found",
  });
});

test("administration: people, one-line suspension, If-Match, roles and handover", async () => {
  const { client } = checkedServer();
  const everyone = await client.listAdminUsers({ limit: 50 });
  assert.equal(everyone.items.length, 9);
  assert.equal(everyone.nextCursor, null);
  const self = everyone.items.find((user) => user.id === ui.PREVIEW_SELF_ID);
  assert.deepEqual(self.administrator, { group: true, atlas: false });
  // Paging hands out a cursor; a tampered one restarts the listing.
  const first = await client.listAdminUsers({ limit: 3 });
  assert.equal(first.items.length, 3);
  const second = await client.listAdminUsers({
    limit: 3,
    cursor: first.nextCursor,
  });
  assert.equal(second.items[0].id, everyone.items[3].id);
  assert.deepEqual(
    await refusal(client.listAdminUsers({ cursor: "tampered" })),
    { status: 400, code: "invalid-cursor" },
  );
  const suspended = await client.listAdminUsers({ status: "suspended" });
  assert.deepEqual(
    suspended.items.map((user) => user.displayName),
    ["Jonas Berg", "Kim Novak"],
  );

  const priya = everyone.items.find((u) => u.displayName === "Priya Raman");
  const read = await client.getAdminUser(priya.id);
  // A reason with a line break is the server's bare 400 (the UI names it first).
  assert.deepEqual(
    await refusal(
      client.suspendUser(priya.id, "Left the company\nsee HR-4711", read.etag),
    ),
    { status: 400, code: "invalid-request" },
  );
  const done = await client.suspendUser(
    priya.id,
    "Left the company",
    read.etag,
  );
  assert.equal(done.value.status, "suspended");
  assert.equal(done.value.activeSessions, 0);
  assert.notEqual(done.etag, read.etag);
  // The ETag read before the change no longer matches.
  assert.deepEqual(await refusal(client.reactivateUser(priya.id, read.etag)), {
    status: 412,
    code: "precondition-failed",
  });
  const again = await client.reactivateUser(priya.id, done.etag);
  assert.equal(again.value.status, "active");
  // Nobody suspends themselves.
  const me = await client.getAdminUser(ui.PREVIEW_SELF_ID);
  assert.deepEqual(
    await refusal(client.suspendUser(ui.PREVIEW_SELF_ID, "Testing", me.etag)),
    { status: 409, code: "conflict" },
  );
  // Sign out and revoke keys reports the counts.
  const lee = everyone.items.find((u) => u.displayName === "Lee Chen");
  assert.deepEqual(await client.signOutUser(lee.id), {
    revokedSessions: 1,
    revokedApiKeys: 0,
  });
  // Roles: an active, eligible colleague can be granted; an ineligible one cannot.
  const leeNow = await client.getAdminUser(lee.id);
  const granted = await client.setAdministrator(lee.id, true, leeNow.etag);
  assert.deepEqual(granted.value.administrator, { group: false, atlas: true });
  const mark = everyone.items.find((u) => u.displayName === "Mark Olsen");
  const markNow = await client.getAdminUser(mark.id);
  assert.deepEqual(
    await refusal(client.setAdministrator(mark.id, true, markNow.etag)),
    { status: 409, code: "conflict" },
  );

  // Folder handover: one line of text, never to oneself, under the item's ETag.
  const orphans = await client.listOrphanedFolders();
  assert.deepEqual(
    orphans.items.map((folder) => folder.name),
    ["Data lake", "Payments platform", "Prototypes 2025"],
  );
  const lake = orphans.items[0];
  const ana = everyone.items.find((u) => u.displayName === "Ana Ruiz");
  const input = (patch = {}) => ({
    reason: "Jonas and Mark left",
    ticketReference: "HR-4711",
    newOwnerId: ana.id,
    ...patch,
  });
  assert.deepEqual(
    await refusal(
      client.recoverOwnership(
        lake.id,
        input({ reason: "Jonas left\nAna leads" }),
        lake.etag,
      ),
    ),
    { status: 400, code: "invalid-request" },
  );
  // A handover to oneself is refused as the mounted recovery route refuses it: its
  // `adminError` maps the service's self-assignment refusal to 409 `conflict` (403 is only a
  // failed CSRF check), decided before the folder's ETag is compared.
  const selfRefusal = publicError(adminError(new StoreError("forbidden")));
  assert.deepEqual(
    { status: selfRefusal.status, code: selfRefusal.code },
    { status: 409, code: "conflict" },
  );
  for (const etag of [lake.etag, '"preview-folder-0"'])
    assert.deepEqual(
      await refusal(
        client.recoverOwnership(
          lake.id,
          input({ newOwnerId: ui.PREVIEW_SELF_ID }),
          etag,
        ),
      ),
      { status: selfRefusal.status, code: selfRefusal.code },
    );
  assert.deepEqual(
    await refusal(
      client.recoverOwnership(lake.id, input(), '"preview-folder-0"'),
    ),
    { status: 412, code: "precondition-failed" },
  );
  const recovery = await client.recoverOwnership(lake.id, input(), lake.etag);
  assert.equal(recovery.resourceId, lake.id);
  assert.equal(recovery.newOwnerId, ana.id);
  assert.equal(recovery.actorId, ui.PREVIEW_SELF_ID);
  assert.equal((await client.listOrphanedFolders()).items.length, 2);
});

test("an employee gets 404, a server without the routes 401, a command without CSRF 403", async () => {
  const { client, server } = checkedServer();
  server.role = "employee";
  assert.deepEqual(await refusal(client.listAdminUsers()), {
    status: 404,
    code: "not-found",
  });
  assert.deepEqual(await refusal(client.listOrphanedFolders()), {
    status: 404,
    code: "not-found",
  });
  // An employee still has their own keys.
  assert.equal((await client.listApiKeys()).items.length, 3);
  // "Not offered": the paths are not mounted, so the foundation answers 401.
  server.offered = false;
  assert.deepEqual(await refusal(client.listApiKeys()), {
    status: 401,
    code: "authentication-required",
  });
  server.role = "platform-administrator";
  assert.deepEqual(await refusal(client.listAdminUsers()), {
    status: 401,
    code: "authentication-required",
  });
  // Anything else under /api is unknown to the sample server.
  server.offered = true;
  const other = await server.fetch("/api/workspace/tree");
  assert.equal(other.status, 401);
  const unsafe = await server.fetch("/api/v1/me/api-keys", {
    method: "POST",
    body: JSON.stringify({ name: "x", validity: "7d" }),
  });
  assert.equal(unsafe.status, 403);
  assert.equal((await unsafe.json()).code, "csrf-invalid");
  // An aborted request rejects like fetch does.
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    server.fetch("/api/v1/me/api-keys", { signal: controller.signal }),
    (error) => error.name === "AbortError",
  );
});

test("the preview answers every read its tabs make: Activity, My feedback, Statistics, Feedback, Announcements", async () => {
  const server = ui.createPreviewServer({ now: () => NOW });
  // The real clients, with their strict readers: an answer they refuse fails here.
  const stats = ui.createStatsClient(server.fetch);
  const feedback = ui.createFeedbackClient(server.fetch);
  const announcements = ui.createAnnouncementsClient(server.fetch);
  const activity = await stats.personalActivity();
  assert.equal(activity.days.length, 30);
  assert.equal(activity.days.at(-1).date, "2026-10-04");
  assert.equal(
    activity.totals.viewsUser,
    activity.days.reduce((sum, day) => sum + day.viewsUser, 0),
  );
  const platform = await stats.platformStatistics();
  assert.equal(platform.days.length, 30);
  assert.ok(platform.totals.activeUsers > 0);
  // No sample submissions: a row's screenshot is an image the page would load from a server.
  assert.deepEqual(await feedback.mine(), []);
  assert.deepEqual(await feedback.adminList(), { items: [], nextCursor: null });
  assert.deepEqual((await feedback.settings()).settings, {
    repository: null,
    tokenSet: false,
    tokenHint: null,
    updatedAt: null,
    updatedBy: null,
  });
  assert.deepEqual(await feedback.fixNotices(), []);
  const overview = await announcements.overview();
  assert.equal(overview.email, false);
  assert.ok(overview.recipients >= 1);
  // An employee still reads their own activity and feedback; Administration is 404.
  server.role = "employee";
  assert.equal((await stats.personalActivity()).days.length, 30);
  assert.deepEqual(await feedback.mine(), []);
  assert.deepEqual(await refusal(stats.platformStatistics()), {
    status: 404,
    code: "not-found",
  });
  assert.deepEqual(await refusal(announcements.overview()), {
    status: 404,
    code: "not-found",
  });
  // "Not offered": none of them is mounted.
  server.offered = false;
  assert.deepEqual(await refusal(stats.personalActivity()), {
    status: 401,
    code: "authentication-required",
  });
  assert.deepEqual(await refusal(feedback.mine()), {
    status: 401,
    code: "authentication-required",
  });
});

test("the preview page points the statistics, feedback and announcements clients at its sample server", () => {
  const source = readFileSync(
    `${root}/src/settings/preview/settings-preview.tsx`,
    "utf8",
  );
  for (const name of ["Stats", "Feedback", "Announcements"]) {
    assert.match(
      source,
      new RegExp(
        `replace${name}Client\\(\\s*create${name}Client\\(server\\.fetch\\)`,
      ),
      `the preview replaces the ${name} client with one on its sample server`,
    );
    assert.match(
      source,
      new RegExp(`replace${name}Client\\(\\w+\\);`),
      `leaving the preview puts the previous ${name} client back`,
    );
  }
  // The swap hands back the client it replaced.
  const sample = ui.createStatsClient(() => Promise.reject(new Error("x")));
  const before = ui.statsClient();
  assert.equal(ui.replaceStatsClient(sample), before);
  assert.equal(ui.statsClient(), sample);
  assert.equal(ui.replaceStatsClient(before), sample);
});

test("the Settings stores read 'not available' from a server without the routes and the list when offered", async () => {
  const { server, client } = checkedServer();
  ui.configureManaged({ client });
  try {
    server.offered = false;
    ui.apiKeysActions.reset();
    await ui.apiKeysActions.load();
    assert.equal(ui.apiKeysStore.get().status, "unavailable");
    const pager = ui.createPager((cursor, signal) =>
      client.listAdminUsers({ cursor, signal }),
    );
    await pager.load();
    assert.equal(ui.isAdminUnavailable(pager.store.get().errorStatus), true);
    server.offered = true;
    await ui.apiKeysActions.load();
    assert.equal(ui.apiKeysStore.get().status, "ready");
    assert.equal(ui.apiKeysStore.get().items.length, 3);
    await pager.load();
    assert.equal(pager.store.get().items.length, 9);
  } finally {
    ui.apiKeysActions.reset();
    ui.configureManaged({ client: ui.createManagedClient() });
  }
});

function themed(child) {
  return renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      {
        themes: appThemes,
        defaultTheme: baseSchemes.light,
        storageKey: "settings-preview-test-theme",
      },
      child,
    ),
  );
}

test("the preview page says it is sample data and refuses a real managed session", () => {
  const html = themed(h(ui.SettingsPreviewPage));
  assert.match(html, /data-slot="settings-preview"/);
  assert.ok(html.includes(ui.PREVIEW_LABELS.notice));
  assert.ok(html.includes("This page runs without a session"));
  assert.doesNotMatch(html, /Local mode/);
  // No claim that a hosted Atlas lacks Administration: its routes are mounted.
  assert.doesNotMatch(
    html,
    /No Atlas server offers|not in place|As today|built but not mounted/,
  );
  for (const label of [
    "View as",
    "Administrator",
    "Employee",
    "Server",
    "Offered",
    "Not offered",
    "Open Settings",
  ])
    assert.ok(html.includes(label), label);
  assert.match(html, /href="#home"[^>]*>[\s\S]*?Back to Atlas/);
  const managed = themed(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(ui.SettingsPreviewPage),
    ),
  );
  assert.ok(managed.includes(ui.PREVIEW_LABELS.managedOnly));
  assert.doesNotMatch(managed, /local mode/i);
  assert.ok(!managed.includes(ui.PREVIEW_LABELS.notice));
  assert.ok(!managed.includes("Open Settings"));
});

test("the Settings browser regression clicks only switches the preview has", () => {
  // scripts/tests/settings-browser.mjs needs a browser and a dev server, so it is not part of
  // `pnpm test`: a renamed preview switch would surface there only as a 30 s timeout. Every
  // radio its `sessionlessPreview` step clicks by name must be one the preview renders, and a name
  // inside another one ("Offered" in "Not offered") must be matched exactly, or Playwright's
  // strict mode refuses the two matches.
  const source = readFileSync(
    `${root}/scripts/tests/settings-browser.mjs`,
    "utf8",
  );
  const start = source.indexOf("async function sessionlessPreview(");
  assert.ok(start >= 0, "settings-browser.mjs has no sessionlessPreview step");
  const step = source.slice(start, source.indexOf("\n}\n", start));
  const labels = [
    ...Object.values(ui.PREVIEW_LABELS.roles),
    ...Object.values(ui.PREVIEW_LABELS.servers),
  ];
  const clicked = [
    ...step.matchAll(/getByRole\(\s*"radio",\s*(\{[^}]*\})\s*\)/g),
  ].map(([, options]) => ({
    name: /name:\s*"([^"]+)"/.exec(options)?.[1],
    exact: /exact:\s*true/.test(options),
  }));
  assert.ok(clicked.length > 0, "sessionlessPreview clicks no preview switch");
  for (const { name, exact } of clicked) {
    assert.ok(labels.includes(name), `"${name}" is not a preview switch`);
    const inside = labels.some(
      (label) =>
        label !== name && label.toLowerCase().includes(name.toLowerCase()),
    );
    if (inside) assert.ok(exact, `"${name}" needs exact: true`);
  }
  // Both answers of the server switch are walked.
  for (const label of Object.values(ui.PREVIEW_LABELS.servers))
    assert.ok(
      clicked.some((click) => click.name === label),
      `sessionlessPreview never clicks "${label}"`,
    );
});

test("the Settings browser regression finds the session-less app by what it really says", () => {
  // DG-113 slice 10: the preview opens from Settings with no session (a failed probe), so the
  // browser steps name that account row and the API keys note. Both must be the product's own
  // text, or the steps would only time out in a browser.
  const source = readFileSync(
    `${root}/scripts/tests/settings-browser.mjs`,
    "utf8",
  );
  const row = /const NO_SESSION_ROW = \/(.+)\/;/.exec(source)?.[1];
  assert.ok(row, "settings-browser.mjs has no NO_SESSION_ROW");
  const { name, email } = ui.accountUser(null);
  assert.match(`${name} ${email}`, new RegExp(row));
  const keys = /const NO_SESSION_KEYS =\s*"([^"]+)";/.exec(source)?.[1];
  assert.equal(keys, ui.SESSION_UNAVAILABLE_LABELS.apiKeys);
  assert.doesNotMatch(source, /Local workspace|needs no key|localPreview/);
});

test("Personal without a session points to the preview in a development build; managed does not", () => {
  ui.apiKeysActions.reset();
  const local = themed(h(ui.PersonalTab, { managed: false, paused: false }));
  assert.match(local, /data-slot="settings-preview-link"/);
  assert.ok(local.includes(ui.PERSONAL_LABELS.openPreview));
  const managed = themed(h(ui.PersonalTab, { managed: true, paused: false }));
  assert.doesNotMatch(managed, /settings-preview-link/);
});

test("in the preview, Settings shows the sample origin and keeps sign-out local", () => {
  ui.apiKeysActions.reset();
  const session = ui.previewSession("platform-administrator");
  const html = themed(
    h(
      ui.GateSessionProvider,
      { value: null },
      h(ui.SettingsSheet, {
        tab: "mcp",
        onTabChange: () => {},
        sessionState: { status: "ready", session },
        gateSession: session,
        onRetrySession: () => {},
        preview: {
          mcpOrigin: ui.PREVIEW_ORIGIN,
          signOut: async () => {},
        },
      }),
    ),
  );
  assert.ok(html.includes(`${ui.PREVIEW_ORIGIN}/mcp`));
  assert.ok(!html.includes("http://localhost"));
  // The administrator's sections are there, as for a real administrator session.
  for (const tab of ["Users"]) assert.ok(html.includes(`>${tab}<`), tab);
});

test("administration: email invitations are listed, created, refused as a repeat or malformed, and cancelled", async () => {
  const { client } = checkedServer();
  assert.deepEqual((await client.listEmailInvitations()).items, []);
  const made = await client.inviteEmail(" New.Person@Example.com ");
  assert.equal(made.email, "new.person@example.com");
  assert.equal(made.invitedByName, "Dana Example");
  assert.deepEqual((await client.listEmailInvitations()).items, [made]);
  assert.deepEqual(
    await refusal(client.inviteEmail("new.person@example.com")),
    {
      status: 409,
      code: "conflict",
    },
  );
  assert.deepEqual(await refusal(client.inviteEmail("nobody")), {
    status: 400,
    code: "invalid-input",
  });
  assert.deepEqual(await client.cancelEmailInvitation(made.id), made);
  assert.deepEqual((await client.listEmailInvitations()).items, []);
  assert.deepEqual(await refusal(client.cancelEmailInvitation(made.id)), {
    status: 404,
    code: "not-found",
  });
});

test("administration: search the directory, invite, refuse a repeat, cancel with If-Match", async () => {
  const { client } = checkedServer();
  const found = await client.searchAdminDirectory("omar", 25);
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].access, "none");
  const noor = await client.searchAdminDirectory("noor", 25);
  assert.equal(noor.items[0].access, "invited");
  const group = await client.searchAdminDirectory("priya", 25);
  assert.equal(group.items[0].access, "group");
  const invited = await client.inviteUser(found.items[0]);
  assert.equal(invited.value.invitation.invitedBy.displayName, "Dana Example");
  assert.deepEqual(await refusal(client.inviteUser(found.items[0])), {
    status: 409,
    code: "conflict",
  });
  assert.deepEqual(
    await refusal(
      client.inviteUser({
        tenantId: found.items[0].tenantId,
        objectId: ui.PREVIEW_SELF_ID,
      }),
    ),
    { status: 404, code: "not-found" },
  );
  assert.deepEqual(
    await refusal(client.cancelInvitation(invited.value.id, '"stale"')),
    { status: 412, code: "precondition-failed" },
  );
  const cancelled = await client.cancelInvitation(
    invited.value.id,
    invited.etag,
  );
  assert.equal(cancelled.value.invitation, null);
  assert.deepEqual(
    await refusal(client.cancelInvitation(invited.value.id, cancelled.etag)),
    { status: 409, code: "conflict" },
  );
});
