/**
 * DG-73 UI: Settings → Administration → Users (the Users table with its Role column and
 * Change role action, and folder handover as its filter and row action; DG-198), owner
 * decisions of 2026-10-04.
 *
 * Response fixtures are validated with ajv against the agreed administrator shapes
 * (helpers/settings-ui-shapes.mjs) and, for recovery, against schema/managed-api.v1.json
 * itself; the strict guards must accept exactly those bodies and refuse what they refuse.
 * Commands run against a scripted fetch: each sends the session's CSRF token and, where the
 * agreement says so, the `If-Match` of the version read. No network.
 */
import assert from "node:assert/strict";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  managedValidator,
  page,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import {
  adminUser,
  orphanedFolder,
  recovery,
  shapeValidator,
} from "./helpers/settings-ui-shapes.mjs";
import { adminError } from "../../server/managed/routes/admin.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";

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
const guards = ui.adminGuards;

function valid(name, body, guard) {
  const validate =
    name === "Recovery" ? managedValidator(name) : shapeValidator(name);
  assert.equal(
    validate(body),
    true,
    `${name} fixture: ${JSON.stringify(validate.errors)}`,
  );
  return guard(body);
}

function refused(name, body, guard) {
  assert.equal(shapeValidator(name)(body), false, `${name} shape accepts`);
  assert.throws(() => guard(body), /Unexpected managed response/);
}

const ETAG = '"user-7"';
const csrf = () => respond(200, { token: CSRF });

// The active pack's names in the invitation (the default when the pack words none).
const PACK = loadOrganizationPack({ log: null }).manifest;
const ORGANIZATION = PACK.organization.name;
const DESCRIPTION =
  PACK.product?.wording?.["product.description"] ??
  "a workspace for architecture diagrams";

test("administrator guards accept the agreed shapes unchanged", () => {
  const user = adminUser();
  assert.deepEqual(valid("AdminUser", user, guards.parseAdminUser), user);
  const suspended = adminUser({
    status: "suspended",
    eligibility: "ineligible",
    lastSignInAt: null,
    suspendedAt: "2026-10-04T09:00:00+02:00",
    administrator: { group: true, atlas: true },
    activeSessions: 0,
    activeApiKeys: 0,
  });
  assert.deepEqual(
    valid("AdminUser", suspended, guards.parseAdminUser),
    suspended,
  );
  const unknown = adminUser({ eligibility: "unknown" });
  assert.deepEqual(valid("AdminUser", unknown, guards.parseAdminUser), unknown);
  const users = page([user, suspended], "sealed-cursor");
  assert.deepEqual(
    valid("AdminUserPage", users, guards.parseAdminUserPage),
    users,
  );
  const result = { revokedSessions: 2, revokedApiKeys: 0 };
  assert.deepEqual(
    valid("SignOutResult", result, guards.parseSignOutResult),
    result,
  );
  const folder = orphanedFolder();
  assert.deepEqual(
    valid("OrphanedFolder", folder, guards.parseOrphanedFolder),
    folder,
  );
  const noOwners = orphanedFolder({ formerOwners: [] });
  // The contract allows up to 1,000 former owners on one folder.
  const many = orphanedFolder({
    formerOwners: Array.from({ length: 1000 }, (_, i) => ({
      displayName: `Owner ${i + 1}`,
    })),
  });
  assert.equal(
    valid("OrphanedFolder", many, guards.parseOrphanedFolder).formerOwners
      .length,
    1000,
  );
  const folders = page([folder, noOwners]);
  assert.deepEqual(
    valid("OrphanedFolderPage", folders, guards.parseOrphanedFolderPage),
    folders,
  );
  const answer = recovery();
  assert.deepEqual(valid("Recovery", answer, guards.parseRecovery), answer);
});

test("administrator guards refuse what the agreed shapes refuse", () => {
  refused("AdminUser", { ...adminUser(), email: "x" }, guards.parseAdminUser);
  refused("AdminUser", adminUser({ status: "deleted" }), guards.parseAdminUser);
  refused(
    "AdminUser",
    adminUser({ eligibility: "maybe" }),
    guards.parseAdminUser,
  );
  refused(
    "AdminUser",
    adminUser({ activeSessions: -1 }),
    guards.parseAdminUser,
  );
  refused(
    "AdminUser",
    adminUser({ activeApiKeys: 1.5 }),
    guards.parseAdminUser,
  );
  refused(
    "AdminUser",
    adminUser({ administrator: { group: true } }),
    guards.parseAdminUser,
  );
  refused(
    "AdminUser",
    adminUser({ administrator: { group: true, atlas: false, root: true } }),
    guards.parseAdminUser,
  );
  refused("AdminUser", adminUser({ version: "" }), guards.parseAdminUser);
  refused(
    "AdminUser",
    adminUser({ displayName: "n".repeat(257) }),
    guards.parseAdminUser,
  );
  refused(
    "AdminUser",
    adminUser({ lastSignInAt: "last week" }),
    guards.parseAdminUser,
  );
  refused("AdminUserPage", page([adminUser()], ""), guards.parseAdminUserPage);
  refused(
    "AdminUserPage",
    page(Array.from({ length: 101 }, () => adminUser())),
    guards.parseAdminUserPage,
  );
  refused("SignOutResult", { revokedSessions: 1 }, guards.parseSignOutResult);
  refused(
    "OrphanedFolder",
    orphanedFolder({ etag: "W/weak" }),
    guards.parseOrphanedFolder,
  );
  refused(
    "OrphanedFolder",
    orphanedFolder({ formerOwners: [{ displayName: "" }] }),
    guards.parseOrphanedFolder,
  );
  refused(
    "OrphanedFolder",
    orphanedFolder({
      formerOwners: Array.from({ length: 1001 }, () => ({
        displayName: "Owner",
      })),
    }),
    guards.parseOrphanedFolder,
  );
  refused(
    "OrphanedFolder",
    { ...orphanedFolder(), yaml: "content" },
    guards.parseOrphanedFolder,
  );
});

test("the client sends each administrator command with CSRF and the version's If-Match", async () => {
  const user = adminUser();
  const base = `/api/v1/admin/users/${user.id}`;
  const updated = {
    ...user,
    status: "suspended",
    suspendedAt: "2026-10-04T10:00:00Z",
  };
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?cursor=c1&limit=50&status=suspended": () =>
      respond(200, page([updated])),
    [`GET ${base}`]: () => respond(200, user, { ETag: ETAG }),
    [`POST ${base}/suspension`]: () =>
      respond(200, updated, { ETag: '"user-8"' }),
    [`DELETE ${base}/suspension`]: () => respond(200, user),
    [`POST ${base}/sign-out`]: () =>
      respond(200, { revokedSessions: 3, revokedApiKeys: 1 }),
    [`PUT ${base}/administrator`]: () =>
      respond(200, { ...user, administrator: { group: false, atlas: true } }),
  });
  const client = ui.createManagedClient(scripted.fetcher);

  const listed = await client.listAdminUsers({
    status: "suspended",
    cursor: "c1",
    limit: 50,
  });
  assert.deepEqual(listed, page([updated]));
  const read = await client.getAdminUser(user.id);
  assert.equal(read.etag, ETAG);
  assert.deepEqual(read.value, user);

  const suspended = await client.suspendUser(user.id, "Left the team", ETAG);
  assert.equal(suspended.etag, '"user-8"');
  assert.equal(suspended.value.status, "suspended");
  // The DELETE answer carries no ETag: the UI reads the person again before the next command.
  const reactivated = await client.reactivateUser(user.id, '"user-8"');
  assert.equal(reactivated.etag, null);
  const signedOut = await client.signOutUser(user.id);
  assert.deepEqual(signedOut, { revokedSessions: 3, revokedApiKeys: 1 });
  const granted = await client.setAdministrator(user.id, true, ETAG);
  assert.equal(granted.value.administrator.atlas, true);

  const call = (key) => scripted.calls.find((c) => c.key === key);
  const suspend = call(`POST ${base}/suspension`);
  assert.equal(suspend.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(suspend.headers.get("If-Match"), ETAG);
  const reason = JSON.parse(suspend.body);
  assert.deepEqual(reason, { reason: "Left the team" });
  assert.equal(shapeValidator("SuspensionRequest")(reason), true);
  const reactivate = call(`DELETE ${base}/suspension`);
  assert.equal(reactivate.headers.get("If-Match"), '"user-8"');
  assert.equal(reactivate.body, null);
  const signOut = call(`POST ${base}/sign-out`);
  assert.equal(signOut.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(signOut.headers.get("If-Match"), null);
  assert.equal(signOut.body, null);
  const role = call(`PUT ${base}/administrator`);
  assert.equal(role.headers.get("If-Match"), ETAG);
  const grant = JSON.parse(role.body);
  assert.deepEqual(grant, { granted: true });
  assert.equal(shapeValidator("AdministratorRequest")(grant), true);
  // Reads carry no CSRF token; every request is same-origin and uncached.
  assert.equal(call(`GET ${base}`).headers.get("X-CSRF-Token"), null);
  for (const c of scripted.calls) {
    assert.equal(c.init.credentials, "same-origin");
    assert.equal(c.init.cache, "no-store");
  }
  // Never a command without a valid If-Match, never a path from a non-UUID.
  await assert.rejects(client.suspendUser(user.id, "x", "stale"), {
    code: "precondition-required",
  });
  await assert.rejects(client.getAdminUser("me"), { code: "invalid-request" });
});

test("folder handover lists orphaned folders and recovers with the item's ETag", async () => {
  const folder = orphanedFolder();
  const owner = uuid();
  const answer = recovery({ resourceId: folder.id, newOwnerId: owner });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/orphaned-folders?limit=50": () =>
      respond(200, page([folder], "next")),
    [`POST /api/v1/recovery/${folder.id}/owner`]: () =>
      respond(201, answer, { ETag: '"folder-13"' }),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  assert.deepEqual(
    await client.listOrphanedFolders({ limit: 50 }),
    page([folder], "next"),
  );
  const result = await client.recoverOwnership(
    folder.id,
    {
      reason: "Owner left",
      ticketReference: "HR-4711",
      newOwnerId: owner,
    },
    folder.etag,
  );
  assert.deepEqual(result, answer);
  const post = scripted.calls.find((c) =>
    c.key.startsWith("POST /api/v1/recovery"),
  );
  assert.equal(post.headers.get("If-Match"), folder.etag);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  const body = JSON.parse(post.body);
  const request = managedValidator("RecoveryRequest");
  assert.equal(request(body), true, JSON.stringify(request.errors));
  assert.deepEqual(body, {
    reason: "Owner left",
    ticketReference: "HR-4711",
    newOwnerId: owner,
  });
});

test("refusals read as sentences: not available, changed, self and last administrator", () => {
  const error = (status, code) =>
    new ui.ManagedApiError(status, code, "Refused.");
  assert.equal(ui.isAdminUnavailable(404), true);
  assert.equal(ui.isAdminUnavailable(401), true);
  assert.equal(ui.isAdminUnavailable(403), false);
  assert.equal(ui.isAdminUnavailable(null), false);
  assert.match(
    ui.adminErrorMessage(error(404, "not-found")),
    /Administration is not available/,
  );
  assert.equal(
    ui.adminErrorMessage(error(412, "precondition-failed")),
    ui.ADMIN_LABELS.changed,
  );
  assert.equal(
    ui.adminErrorMessage(error(409, "conflict"), ui.USERS_LABELS.selfConflict),
    "You cannot suspend yourself.",
  );
  assert.equal(
    ui.adminErrorMessage(
      error(409, "conflict"),
      ui.ROLES_LABELS.lastAdministrator,
    ),
    "Atlas needs at least one administrator. Grant the role to someone else before removing it here.",
  );
  assert.match(
    ui.adminErrorMessage(error(503, "session-read-only")),
    /Editing is paused/,
  );
});

test("a list's states: not available for 404 or 401, refusal, loading", () => {
  const state = (patch) => ({
    status: "error",
    error: "Refused.",
    errorStatus: 404,
    items: [],
    cursor: undefined,
    emptyContinuation: false,
    ...patch,
  });
  const render = (s) =>
    renderToStaticMarkup(
      h(
        "div",
        null,
        ui.listState(s, () => {}),
      ),
    );
  assert.match(render(state()), /data-slot="admin-unavailable"/);
  assert.match(
    render(state({ errorStatus: 401 })),
    /Administration is not available/,
  );
  const failed = render(state({ errorStatus: 503 }));
  assert.match(failed, /Could not load/);
  assert.match(failed, />Retry</);
  assert.match(
    render(state({ status: "loading", error: null, errorStatus: null })),
    /Loading…/,
  );
  assert.equal(
    ui.listState(
      state({ status: "ready", error: null, errorStatus: null, items: [1] }),
      () => {},
    ),
    null,
  );
});

test("who may be granted the role, who is an administrator, who may take a folder", () => {
  const plain = adminUser({ displayName: "Plain" });
  const group = adminUser({
    displayName: "Group",
    administrator: { group: true, atlas: false },
  });
  const granted = adminUser({
    displayName: "Granted",
    administrator: { group: false, atlas: true },
  });
  const suspended = adminUser({
    displayName: "Suspended",
    status: "suspended",
  });
  const ineligible = adminUser({
    displayName: "Ineligible",
    eligibility: "ineligible",
  });
  const unknown = adminUser({ displayName: "Unknown", eligibility: "unknown" });
  // Holders of the role who cannot use it (wave-2 review): never current administrators.
  const suspendedAdmin = adminUser({
    displayName: "Suspended admin",
    status: "suspended",
    suspendedAt: "2026-10-02T12:00:00Z",
    administrator: { group: false, atlas: true },
  });
  const leftGroupAdmin = adminUser({
    displayName: "Left group admin",
    eligibility: "ineligible",
    administrator: { group: true, atlas: false },
  });
  const unknownAdmin = adminUser({
    displayName: "Unknown admin",
    eligibility: "unknown",
    administrator: { group: false, atlas: true },
  });
  const all = [
    plain,
    group,
    granted,
    suspended,
    ineligible,
    unknown,
    suspendedAdmin,
    leftGroupAdmin,
    unknownAdmin,
  ];
  const names = (list) => list.map((user) => user.displayName);
  // In effect, as the server counts administrators: active and not last known ineligible
  // (not checked yet still counts). In name order.
  assert.deepEqual(names(ui.administrators(all)), [
    "Granted",
    "Group",
    "Unknown admin",
  ]);
  assert.deepEqual(names(ui.inactiveAdministrators(all)), [
    "Left group admin",
    "Suspended admin",
  ]);
  assert.equal(ui.inactiveRole(suspendedAdmin), "suspended");
  assert.equal(ui.inactiveRole(leftGroupAdmin), "ineligible");
  assert.equal(
    ui.inactiveRole({ ...suspendedAdmin, eligibility: "ineligible" }),
    "suspended",
  );
  assert.equal(ui.inactiveRole(granted), null);
  assert.equal(ui.inactiveRole(suspended), null, "not an administrator");
  assert.equal(ui.ROLES_LABELS.inactive.suspended, "Suspended, role inactive");
  assert.deepEqual(names(ui.grantCandidates(all)), ["Plain"]);
  assert.deepEqual(names(ui.handoverOwners(all, null)), [
    "Granted",
    "Group",
    "Plain",
  ]);
  // The signed-in administrator is never offered: the recovery policy refuses
  // self-assignment, which would turn administrator authority into content access.
  assert.deepEqual(names(ui.handoverOwners(all, group.id)), [
    "Granted",
    "Plain",
  ]);
  assert.match(
    ui.HANDOVER_LABELS.ownerHint,
    /cannot hand a folder to yourself/,
  );
});

test("a refused handover says what happened, and offers a reload where that helps", () => {
  const error = (status, code) =>
    new ui.ManagedApiError(status, code, "Refused.");
  // What the mounted recovery route answers for a refusal of the recovery service
  // (routes/admin.mjs `adminError`), so the sentences are checked against the server's real
  // answers rather than an assumption about them.
  const answered = (serviceCode) => {
    const { status, code } = publicError(
      adminError(new StoreError(serviceCode)),
    );
    return error(status, code);
  };
  for (const [status, code] of [
    [404, "not-found"],
    [409, "conflict"],
    [412, "precondition-failed"],
    [428, "precondition-required"],
    [403, "csrf-invalid"],
    [503, "session-read-only"],
  ])
    assert.equal(
      managedValidator("Error")(errorBody(code)),
      true,
      `${status} ${code}`,
    );
  // Self-assignment is 409 `conflict` like every refused administration rule, never 403
  // (only a failed CSRF check is 403). The tab never sends it: `handoverOwners` leaves out
  // the signed-in administrator. A 409 names every rule it can stand for, separation of
  // duties included (wave-2 review), and always offers the reload.
  const notOrphaned =
    "This folder can’t be handed over by you now: it may have an owner again, a former owner may be active again, or you suspended a former owner yourself (another administrator hands those folders over). Reload the list.";
  const self = answered("forbidden");
  assert.deepEqual([self.status, self.code], [409, "conflict"]);
  assert.deepEqual(ui.handoverError(self), {
    text: notOrphaned,
    reload: true,
  });
  assert.equal("self" in ui.HANDOVER_LABELS, false);
  // The separation-of-duties note reads as two plain sentences (owner report of 2026-10-04:
  // the single run-on sentence read garbled).
  assert.equal(
    ui.HANDOVER_LABELS.ownSuspensions,
    "Folders of people you suspended yourself are not listed here while the company directory still allows them. Another administrator hands those folders over.",
  );
  // 404: the folder is gone or a Personal area, or the person cannot take it. Not "the
  // whole of Administration is off".
  const gone = ui.handoverError(answered("not-found"));
  assert.deepEqual(gone, {
    text: "This folder or person is no longer available. Reload the list.",
    reload: true,
  });
  assert.doesNotMatch(gone.text, /Administration is not available/);
  // 409: a former owner is eligible again, or someone already handed it over.
  assert.deepEqual(ui.handoverError(answered("conflict")), {
    text: notOrphaned,
    reload: true,
  });
  // 400: the service refused the reason or ticket (the fields name most problems first).
  const invalid = answered("invalid-input");
  assert.deepEqual([invalid.status, invalid.code], [400, "invalid-request"]);
  assert.deepEqual(ui.handoverError(invalid), {
    text: "Atlas refused the reason or the ticket reference. Use one line of plain text for each, at most 4,096 characters.",
    reload: false,
  });
  for (const code of ["precondition-failed", "precondition-required"])
    assert.deepEqual(ui.handoverError(answered(code)), {
      text: ui.HANDOVER_LABELS.stale,
      reload: true,
    });
  // A 403 forbidden is nothing this route answers: no special sentence for it.
  const unknown = ui.handoverError(error(403, "forbidden"));
  assert.equal(unknown.reload, false);
  assert.doesNotMatch(unknown.text, /yourself/);
  // Anything else keeps the shared sentence: a failed CSRF check is not self-assignment.
  assert.deepEqual(ui.handoverError(error(403, "csrf-invalid")), {
    text: "Atlas could not confirm this request. Reload the page and try again.",
    reload: false,
  });
  assert.match(
    ui.handoverError(error(503, "session-read-only")).text,
    /Editing is paused/,
  );
});

function row(user, props = {}) {
  return renderToStaticMarkup(
    h(
      "table",
      null,
      h(
        "tbody",
        null,
        h(ui.UserTableRow, {
          user,
          self: false,
          paused: false,
          selecting: false,
          selected: false,
          onSelect: () => {},
          current: false,
          onOpen: () => {},
          ...props,
        }),
      ),
    ),
  );
}

// The person's details beside the list (DG-507): what the row's columns no longer show.
function panel(user, props = {}) {
  return renderToStaticMarkup(
    h(ui.UserPanel, {
      user,
      self: false,
      paused: false,
      onAction: () => {},
      onClose: () => {},
      ...props,
    }),
  );
}
const actions = (html) =>
  [...html.matchAll(/data-user-action="([a-z-]+)"/g)].map((m) => m[1]);

test("a person's row and details: status, directory eligibility, administrator source, facts", () => {
  const user = adminUser({
    displayName: "Priya <b>Raman</b>",
    administrator: { group: true, atlas: true },
    activeSessions: 1,
    activeApiKeys: 2,
  });
  const html = row(user);
  const details = panel(user);
  assert.match(html, /Priya &lt;b&gt;Raman&lt;\/b&gt;/);
  assert.match(html, /data-column="role"[^>]*>Administrator</);
  assert.match(
    html,
    /data-column="last-sign-in"[^>]*><span[^>]*title="[^"]*\d{4}[^"]*"><span[^>]*data-dot="ok"[^>]*><\/span>\w+ \d/,
  );
  assert.match(
    details,
    /aria-label="Details for Priya &lt;b&gt;Raman&lt;\/b&gt;"/,
  );
  assert.match(
    details,
    /data-slot="admin-user-status" data-status="active">Active</,
  );
  assert.match(details, />Allowed to sign in</);
  assert.match(details, /Through the company group/);
  assert.match(
    details,
    /data-count="1" data-slot="admin-user-sessions">1 open</,
  );
  assert.match(details, /data-count="2" data-slot="admin-user-keys"[^>]*>2</);
  // The company group gives the role: Change role is disabled with the reason beside it.
  assert.match(
    details,
    /data-user-action="change-role" disabled=""[^>]*>Change role…<\/button><p[^>]*>Managed in the company directory/,
  );

  const gone = adminUser({
    status: "suspended",
    suspendedAt: "2026-10-02T12:00:00Z",
    lastSignInAt: null,
    eligibility: "unknown",
  });
  const suspended = row(gone);
  assert.match(
    suspended,
    /data-column="last-sign-in"[^>]*>.*data-dot="off"[^>]*><\/span>Suspended \w+ \d/,
  );
  assert.match(panel(gone), /data-status="suspended">Suspended</);
  assert.match(panel(gone), /Since .*2026/);
  assert.match(panel(gone), />Not checked yet</);
  assert.doesNotMatch(
    panel(gone),
    /Through the company group|Granted in Atlas/,
  );
  assert.match(
    row(adminUser({ lastSignInAt: null })),
    /data-dot="wait"[^>]*><\/span>Never</,
  );
  assert.match(
    panel(adminUser({ administrator: { group: false, atlas: true } })),
    /Granted in Atlas/,
  );
  // A state shows once, as the row's dot: no tint, no status badge, no crossed-out icon.
  const card = (markup) =>
    markup.match(/<tr[^>]*data-slot="admin-user"[^>]*>/)[0];
  assert.match(card(suspended), /data-status="suspended"/);
  assert.doesNotMatch(card(suspended), /destructive/);
  assert.doesNotMatch(suspended, /lucide-user-x/);
  assert.match(card(html), /data-status="active"/);

  // Nobody acts on themselves here; while writes are paused nothing is offered.
  const me = adminUser({ displayName: "Me" });
  assert.match(row(me, { self: true }), />Me<span[^>]*> \(you\)<\/span>/);
  // Your own panel offers one thing, Change role (your role is the one you may reconsider).
  assert.deepEqual(actions(panel(me, { self: true })), ["change-role"]);
  const paused = panel(adminUser({ displayName: "Kim" }), { paused: true });
  assert.deepEqual(actions(paused), [
    "view-folders",
    "change-role",
    "sign-out",
    "suspend",
  ]);
  for (const kind of ["change-role", "sign-out", "suspend"])
    assert.match(paused, new RegExp(`data-user-action="${kind}" disabled=""`));
});

test("people read in name order: locale-aware, and stable across pages", () => {
  const people = [
    adminUser({ displayName: "priya Raman" }),
    adminUser({ displayName: "Émile Durand" }),
    adminUser({ displayName: "Ana Ruiz" }),
    adminUser({ displayName: "Zoë Adams" }),
    adminUser({ displayName: "Dana Example" }),
    adminUser({ displayName: "ana ruiz" }),
    adminUser({ displayName: "Lee Chen 10" }),
    adminUser({ displayName: "Lee Chen 9" }),
  ];
  const names = (list) => list.map((user) => user.displayName);
  const sorted = ui.byDisplayName(people);
  assert.deepEqual(names(sorted), [
    "ana ruiz",
    "Ana Ruiz",
    "Dana Example",
    "Émile Durand",
    "Lee Chen 9",
    "Lee Chen 10",
    "priya Raman",
    "Zoë Adams",
  ]);
  // A new array: the pager's order is left alone.
  assert.notEqual(sorted, people);
  assert.equal(people[0].displayName, "priya Raman");
  // The same name twice: the subject ID decides, so the order never depends on which page
  // arrived first.
  const [a, b] = [
    adminUser({ id: uuid(0xa1), displayName: "Sam Lee" }),
    adminUser({ id: uuid(0xa2), displayName: "Sam Lee" }),
  ];
  assert.deepEqual(
    ui.byDisplayName([b, a]).map((user) => user.id),
    [a.id, b.id],
  );
  assert.deepEqual(
    ui.byDisplayName([a, b]).map((user) => user.id),
    [a.id, b.id],
  );
});

test("each command's refusals read as precise sentences", () => {
  // The mounted routes' real answers (routes/admin.mjs `adminError`), not assumptions.
  const answered = (serviceCode) => {
    const { status, code } = publicError(
      adminError(new StoreError(serviceCode)),
    );
    return new ui.ManagedApiError(status, code, "Refused.");
  };
  const conflict = answered("conflict");
  const stale = answered("precondition-failed");
  const missing = answered("precondition-required");
  const invalid = answered("invalid-input");
  assert.deepEqual(
    [conflict.status, stale.status, missing.status, invalid.status],
    [409, 412, 428, 400],
  );
  const priya = adminUser({ displayName: "Priya Raman" });
  const me = adminUser({ displayName: "Dana Example" });
  const say = (error, sentences) => ui.adminErrorMessage(error, sentences);
  // Suspend: oneself, or already suspended / changed at the same moment.
  assert.equal(
    say(conflict, ui.suspendRefusal(me, me.id)),
    "You cannot suspend yourself.",
  );
  assert.equal(
    say(conflict, ui.suspendRefusal(priya, me.id)),
    "Atlas did not suspend Priya Raman: they are already suspended, or someone changed them at the same moment. Close this dialog and check the list.",
  );
  for (const error of [stale, missing])
    assert.equal(
      say(error, ui.suspendRefusal(priya, me.id)),
      "Someone changed Priya Raman since you opened this dialog. Close it and try again.",
    );
  assert.equal(
    say(invalid, ui.suspendRefusal(priya, me.id)),
    "Atlas refused this reason. Use one line of plain text, at most 500 characters.",
  );
  // Reactivate and sign out.
  assert.match(
    say(conflict, ui.reactivateRefusal(priya)),
    /^Atlas did not reactivate Priya Raman: they are not suspended any more/,
  );
  assert.equal(
    say(stale, ui.reactivateRefusal(priya)),
    "Someone changed Priya Raman since you opened this dialog. Close it and try again.",
  );
  assert.equal(
    say(conflict, ui.signOutRefusal(priya)),
    "Someone changed Priya Raman at the same moment. Try again.",
  );
  // Roles: oneself, the eligibility rule, the last administrator, a group-based role.
  const atlasAdmin = { ...priya, administrator: { group: false, atlas: true } };
  const groupAdmin = { ...priya, administrator: { group: true, atlas: false } };
  assert.equal(
    say(conflict, ui.roleRefusal(me, true, me.id)),
    "You cannot grant the administrator role to yourself.",
  );
  assert.equal(
    say(conflict, ui.roleRefusal(priya, true, me.id)),
    ui.ROLES_LABELS.grantRefused,
  );
  assert.equal(
    say(conflict, ui.roleRefusal(atlasAdmin, false, me.id)),
    ui.ROLES_LABELS.lastAdministrator,
  );
  assert.match(
    say(conflict, ui.roleRefusal(groupAdmin, false, me.id)),
    /company administrator group/,
  );
  assert.equal(
    say(stale, ui.roleRefusal(atlasAdmin, false, me.id)),
    "Someone changed Priya Raman since you opened this dialog. Close it and try again.",
  );
  // What no command names keeps the shared sentence: a CSRF failure, the gate's 404.
  assert.match(
    say(
      new ui.ManagedApiError(403, "csrf-invalid", "x"),
      ui.suspendRefusal(priya, me.id),
    ),
    /Atlas could not confirm this request/,
  );
  assert.match(
    say(answered("not-found"), ui.suspendRefusal(priya, me.id)),
    /Administration is not available/,
  );
});

test("a one-line audit field shows its limit and a running count", () => {
  const field = (value, error = null) =>
    renderToStaticMarkup(
      h(ui.OneLineField, {
        id: "f",
        name: "reason",
        label: "Reason",
        hint: "One line, recorded in the audit log. At most 500 characters.",
        value,
        max: ui.SUSPENSION_REASON_MAX,
        error,
        onChange: () => {},
      }),
    );
  const empty = field("");
  // A single-line input (never a textarea) described by its hint and its count.
  assert.match(empty, /<input[^>]*id="f"[^>]*name="reason"/);
  assert.doesNotMatch(empty, /<textarea/);
  assert.match(empty, /aria-describedby="f-hint f-count"/);
  assert.match(empty, /id="f-count"[^>]*>0 of 500 characters</);
  assert.doesNotMatch(empty, /aria-invalid/);
  // Code points, as the server counts: one emoji is one character.
  assert.match(field("Left 🙂"), />6 of 500 characters</);
  // Over the limit: the count says so in words and the field is invalid; nothing is cut.
  const over = field("r".repeat(501));
  assert.match(over, />501 of 500 characters</);
  assert.match(over, /aria-invalid="true"/);
  assert.match(over, /value="r{501}"/);
  // A message joins the description.
  const refused = field("x", "Enter a reason.");
  assert.match(refused, /aria-describedby="f-hint f-count f-error"/);
  assert.match(refused, /id="f-error" role="alert"[^>]*>Enter a reason\.</);
  assert.equal(ui.HANDOVER_TEXT_MAX, 4096);
  assert.equal(ui.ADMIN_LABELS.counter(12, 4096), "12 of 4,096 characters");
});

test("an orphaned folder shows its name and former owners only", () => {
  const html = renderToStaticMarkup(
    h(ui.HandoverFolderList, {
      folders: [
        orphanedFolder({
          name: "Payments <platform>",
          formerOwners: [
            { displayName: "Jonas Berg" },
            { displayName: "Ana Ruiz" },
          ],
        }),
      ],
    }),
  );
  assert.match(html, /Payments &lt;platform&gt;/);
  assert.match(html, /Former owners: Jonas Berg, Ana Ruiz/);
  // Handing over is the person's row action now (DG-198): the list carries no per-folder button.
  assert.doesNotMatch(html, /<button/);
  const none = renderToStaticMarkup(
    h(ui.HandoverFolderList, {
      folders: [orphanedFolder({ formerOwners: [] })],
    }),
  );
  assert.match(none, /No former owner recorded/);
});

test("a suspension reason is one line of 1-500 characters", () => {
  assert.equal(ui.reasonError("Left the team"), null);
  assert.equal(ui.reasonError("  "), ui.USERS_LABELS.reasonRequired);
  assert.equal(ui.reasonError("r".repeat(500)), null);
  assert.equal(ui.reasonError("r".repeat(501)), ui.USERS_LABELS.reasonTooLong);
  assert.equal(
    shapeValidator("SuspensionRequest")({ reason: "r".repeat(501) }),
    false,
  );
  // The server takes one line without control characters (review round 2): a line break or
  // tab is named in the field instead of earning a bare 400 "Atlas refused this request."
  for (const reason of [
    "Left the company\nsee HR-4711",
    "Left the company\r\nsee HR-4711",
    "Left\tthe company",
    "Left\u0085the company",
    "Left\u007fthe company",
    "Left\u0000the company",
  ]) {
    assert.equal(ui.reasonError(reason), ui.ADMIN_LABELS.oneLine, reason);
    assert.equal(
      shapeValidator("SuspensionRequest")({ reason }),
      false,
      `the agreed shape refuses ${JSON.stringify(reason)}`,
    );
  }
  // A lone surrogate is not text either.
  assert.equal(ui.reasonError("Left \ud800 early"), ui.ADMIN_LABELS.oneLine);
  // Line breaks around the text are dropped, not refused: the trimmed text is what is sent.
  assert.equal(ui.reasonError("\n Left the team \t\n"), null);
  // What the field accepts, trimmed, the agreed shape accepts too.
  for (const reason of [
    "Left the team",
    " Ticket SD-12345: contractor ended ",
    "Équipe Données – départ le 30/09",
    "r".repeat(500),
  ]) {
    assert.equal(ui.reasonError(reason), null, reason);
    assert.equal(
      shapeValidator("SuspensionRequest")({ reason: reason.trim() }),
      true,
      reason,
    );
  }
});

test("a handover reason and ticket are one line of at most 4,096 characters", () => {
  const required = ui.HANDOVER_LABELS.reasonRequired;
  assert.equal(
    ui.handoverTextError("Jonas and Mark left; Ana leads the team.", required),
    null,
  );
  assert.equal(ui.handoverTextError("   ", required), required);
  assert.equal(ui.handoverTextError("r".repeat(4096), required), null);
  assert.equal(
    ui.handoverTextError("r".repeat(4097), required),
    ui.HANDOVER_LABELS.tooLong,
  );
  // folder-services `auditText` refuses every code point below 32 and DEL.
  for (const text of [
    "Jonas left\nAna leads",
    "HR-4711\tHR-4712",
    "Owner\rleft",
    "Owner\u007fleft",
  ])
    assert.equal(
      ui.handoverTextError(text, required),
      ui.ADMIN_LABELS.oneLine,
      JSON.stringify(text),
    );
  assert.equal(
    ui.handoverTextError("Owner left\r\n", required),
    null,
    "a trailing line break is trimmed away",
  );
  assert.equal(
    ui.oneLineTextError("x\ny", 10, { required: "r", tooLong: "t" }),
    ui.ADMIN_LABELS.oneLine,
  );
});

test("a refused list page keeps its HTTP status for the not-available state", async () => {
  const pager = ui.createPager(async () => {
    throw new ui.ManagedApiError(404, "not-found", "Missing");
  });
  await pager.load();
  assert.equal(pager.store.get().status, "error");
  assert.equal(pager.store.get().errorStatus, 404);
  const ok = ui.createPager(async () => page([adminUser({ id: uuid() })]));
  await ok.load();
  assert.equal(ok.store.get().errorStatus, null);
  // A command's answer replaces the listed person in place.
  const [first] = ok.store.get().items;
  ok.replace({ ...first, status: "suspended" });
  assert.equal(ok.store.get().items[0].status, "suspended");
  assert.equal(errorBody("x").code, "x");
});

// DG-130: administrator invitations.
const entry = (overrides = {}) => ({
  type: "user",
  tenantId: uuid(),
  objectId: uuid(),
  displayName: "Noor Haddad",
  mail: "noor@example.com",
  subjectId: null,
  access: "none",
  ...overrides,
});
const invitation = {
  invitedAt: "2026-10-11T08:00:00Z",
  invitedBy: { id: uuid(), displayName: "Dana Example" },
};

test("invitations: the person and the directory entries are read strictly", () => {
  const invited = adminUser({ invitation });
  assert.deepEqual(valid("AdminUser", invited, guards.parseAdminUser), invited);
  refused(
    "AdminUser",
    adminUser({ invitation: { invitedAt: invitation.invitedAt } }),
    guards.parseAdminUser,
  );
  refused(
    "AdminUser",
    adminUser({ invitation: { ...invitation, extra: 1 } }),
    guards.parseAdminUser,
  );
  const { invitation: _omitted, ...without } = adminUser();
  assert.throws(
    () => guards.parseAdminUser(without),
    /Unexpected managed response/,
  );
  const listed = {
    items: [
      entry(),
      entry({ mail: null, access: "group" }),
      entry({ access: "invited", subjectId: uuid() }),
    ],
  };
  assert.deepEqual(
    valid("AdminDirectory", listed, guards.parseAdminDirectory),
    listed,
  );
  refused(
    "AdminDirectory",
    { items: [entry({ access: "maybe" })] },
    guards.parseAdminDirectory,
  );
  refused(
    "AdminDirectory",
    { items: [{ ...entry(), extra: 1 }] },
    guards.parseAdminDirectory,
  );
  refused(
    "AdminDirectory",
    { items: Array.from({ length: 26 }, () => entry()) },
    guards.parseAdminDirectory,
  );
});

test("invitations: search, invite and cancel send CSRF and the person's If-Match", async () => {
  const found = entry();
  const user = adminUser({ invitation });
  const base = `/api/v1/admin/users/${user.id}`;
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/directory?query=Noor&limit=25": () =>
      respond(200, { items: [found] }),
    "POST /api/v1/admin/invitations": () =>
      respond(201, user, { ETag: '"user-8"' }),
    [`DELETE ${base}/invitation`]: () =>
      respond(200, adminUser({ ...user, invitation: null }), {
        ETag: '"user-9"',
      }),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  assert.deepEqual(await client.searchAdminDirectory("Noor", 25), {
    items: [found],
  });
  const invited = await client.inviteUser(found);
  assert.equal(invited.etag, '"user-8"');
  assert.equal(invited.value.invitation.invitedBy.displayName, "Dana Example");
  const cancelled = await client.cancelInvitation(user.id, '"user-8"');
  assert.equal(cancelled.value.invitation, null);
  assert.equal(cancelled.etag, '"user-9"');

  const call = (key) => scripted.calls.find((c) => c.key === key);
  const post = call("POST /api/v1/admin/invitations");
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("If-Match"), null);
  assert.deepEqual(JSON.parse(post.body), {
    person: {
      type: "user",
      tenantId: found.tenantId,
      objectId: found.objectId,
    },
  });
  const del = call(`DELETE ${base}/invitation`);
  assert.equal(del.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(del.headers.get("If-Match"), '"user-8"');
  assert.equal(
    call("GET /api/v1/admin/directory?query=Noor&limit=25").headers.get(
      "X-CSRF-Token",
    ),
    null,
  );
  await assert.rejects(client.cancelInvitation(user.id, "stale"), {
    code: "precondition-required",
  });
  await assert.rejects(client.inviteUser({ tenantId: "x", objectId: "y" }), {
    code: "invalid-request",
  });
});

test("invitations: a row shows who invited and when, the message and refusals read plainly", () => {
  const noor = adminUser({
    displayName: "Noor",
    invitation,
    lastSignInAt: null,
  });
  assert.match(row(noor), /data-status="invited"/);
  const html = panel(noor);
  assert.match(html, /data-status="invited">Invited</);
  assert.match(html, /Invited by Dana Example on /);
  assert.deepEqual(actions(html), [
    "view-folders",
    "change-role",
    "sign-out",
    "suspend",
    "copy-invitation",
    "resend-invitation",
    "revoke-invitation",
  ]);
  assert.doesNotMatch(panel(adminUser()), /Invited/);

  assert.equal(
    ui.invitationMessage("https://atlas.example.com"),
    `You're invited to ${PACK.product.name}, ${DESCRIPTION}. Sign in with your ${ORGANIZATION} account at https://atlas.example.com.`,
  );
  assert.equal(ui.directoryQuery("a"), null);
  assert.equal(ui.directoryQuery("  Noor   Had "), "Noor Had");
  assert.equal(ui.directoryQuery("x".repeat(101)), null);

  const refusal = (code, status) => new ui.ManagedApiError(status, code, "x");
  assert.match(
    ui.inviteRefusalMessage(refusal("conflict", 409)),
    /did not invite this person/,
  );
  assert.match(
    ui.inviteRefusalMessage(refusal("not-found", 404)),
    /did not find this person/,
  );
  assert.match(
    ui.directorySearchMessage(refusal("service-unavailable", 503)),
    /not set up/,
  );
  assert.match(
    ui.directorySearchMessage(refusal("capacity-exceeded", 429)),
    /Too many searches/,
  );
  assert.match(
    ui.adminErrorMessage(
      refusal("conflict", 409),
      ui.cancelInvitationRefusal({ displayName: "Noor" }),
    ),
    /Noor has no active invitation/,
  );
});

test("invitation email (owner decision 2026-10-11): one CSRF POST without body or If-Match, strict result, plain refusals", async () => {
  const user = adminUser({ invitation });
  const path = `/api/v1/admin/users/${user.id}/invitation/email`;
  const result = { recipient: "noor@example.com" };
  assert.equal(managedValidator("InvitationEmailResult")(result), true);
  let answer = () => respond(200, result);
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    [`POST ${path}`]: () => answer(),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  assert.deepEqual(await client.sendInvitationEmail(user.id), result);
  const post = scripted.calls.find((c) => c.key === `POST ${path}`);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("If-Match"), null);
  assert.equal(post.body ?? null, null);
  assert.deepEqual(guards.parseInvitationEmailResult(result), result);
  for (const body of [
    {},
    { recipient: "" },
    { recipient: "noor@example.com", subject: "x" },
  ]) {
    assert.equal(managedValidator("InvitationEmailResult")(body), false);
    assert.throws(
      () => guards.parseInvitationEmailResult(body),
      /Unexpected managed response/,
    );
  }
  answer = () =>
    respond(403, {
      error: "Microsoft has not yet allowed Atlas to send email for you.",
      code: "consent-required",
      requestId: "r1",
    });
  await assert.rejects(client.sendInvitationEmail(user.id), {
    code: "consent-required",
  });
  await assert.rejects(client.sendInvitationEmail("not-an-id"), {
    code: "invalid-request",
  });

  const refusal = (code, status) => new ui.ManagedApiError(status, code, "x");
  assert.deepEqual(
    ui.invitationEmailRefusal(refusal("consent-required", 403)),
    {
      kind: "consent",
    },
  );
  assert.deepEqual(
    ui.invitationEmailRefusal(refusal("service-unavailable", 503)),
    {
      kind: "message",
      message: "Email isn't available here — copy the invitation instead.",
    },
  );
  assert.equal(
    ui.invitationEmailRefusal(refusal("csrf-invalid", 403)).kind,
    "message",
  );
  assert.equal(ui.INVITE_LABELS.sendEmail, "Send invitation email");
  assert.equal(
    ui.INVITE_LABELS.emailSent("noor@example.com"),
    "Invitation email sent to noor@example.com",
  );
  assert.equal(
    ui.INVITE_LABELS.emailConsent,
    "Microsoft will ask you to allow Atlas to send email for you",
  );
  // The consent sign-in returns to the administration page.
  assert.equal(
    ui.loginUrl(
      { pathname: "/", search: "", hash: "#settings/administration/users" },
      { consent: "mail" },
    ),
    "/api/auth/login?returnPath=%2F%23settings%2Fadministration%2Fusers&consent=mail",
  );
  // The server's 403 for missing consent is the documented code.
  assert.deepEqual(
    publicError(adminError(new IdentityError("consent-required"))),
    {
      status: 403,
      code: "consent-required",
      message: "Microsoft has not yet allowed Atlas to send email for you.",
    },
  );
});

test("DG-403 B2 invitation email with email off (ATLAS_MAIL none): the not-sent answer parses and the toast offers Copy invitation naming the server's sign-in link", async () => {
  const user = adminUser({ invitation });
  const path = `/api/v1/admin/users/${user.id}/invitation/email`;
  const off = { status: "not-sent", link: "https://atlas.example.com" };
  assert.equal(managedValidator("InvitationEmailResult")(off), true);
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    [`POST ${path}`]: () => respond(200, off),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  assert.deepEqual(await client.sendInvitationEmail(user.id), off);
  assert.deepEqual(guards.parseInvitationEmailResult(off), off);
  for (const body of [
    { status: "not-sent" },
    { link: "https://atlas.example.com" },
    { status: "sent", link: "https://atlas.example.com" },
    { status: "not-sent", link: "atlas.example.com" },
    { status: "not-sent", link: "https://atlas.example.com", recipient: "x" },
  ]) {
    assert.equal(managedValidator("InvitationEmailResult")(body), false);
    assert.throws(
      () => guards.parseInvitationEmailResult(body),
      /Unexpected managed response/,
    );
  }
  const toasts = {
    sent: ui.INVITE_LABELS.emailSent,
    unavailable: ui.INVITE_LABELS.emailUnavailable,
  };
  assert.deepEqual(ui.invitationEmailOutcome(off, toasts), {
    tone: "info",
    message: "Email isn't available here — copy the invitation instead.",
    copyOrigin: "https://atlas.example.com",
  });
  assert.deepEqual(
    ui.invitationEmailOutcome({ recipient: "noor@example.com" }, toasts),
    { tone: "success", message: "Invitation email sent to noor@example.com" },
  );
  // The invite dialog's done view has its own Copy invitation button: no action in the toast.
  assert.deepEqual(
    ui.invitationEmailOutcome(off, toasts, { copyAction: false }),
    {
      tone: "info",
      message: "Email isn't available here — copy the invitation instead.",
    },
  );
  assert.deepEqual(
    ui.invitationEmailOutcome({ recipient: "noor@example.com" }, toasts, {
      copyAction: false,
    }),
    { tone: "success", message: "Invitation email sent to noor@example.com" },
  );
  assert.match(
    ui.invitationMessage("https://atlas.example.com"),
    /at https:\/\/atlas\.example\.com\.$/,
  );
});
