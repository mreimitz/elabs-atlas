/**
 * DG-198: the Users table's rules (status, filters, sort, folders left by a person), its
 * drawing (headers that sort, status pills with text, the actions menu), the bulk routes'
 * strict guards and client calls. Fixtures are checked against schema/managed-api.v1.json.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { adminUser, orphanedFolder } from "./helpers/settings-ui-shapes.mjs";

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

const invitation = {
  invitedBy: { displayName: "Dana Example" },
  invitedAt: "2026-10-20T10:00:00Z",
};
const people = () => [
  adminUser({ displayName: "Ana", lastSignInAt: "2026-10-01T10:00:00Z" }),
  adminUser({ displayName: "Ben", lastSignInAt: "2026-10-03T10:00:00Z" }),
  adminUser({ displayName: "Cy", lastSignInAt: null, invitation }),
  adminUser({
    displayName: "Dee",
    status: "suspended",
    suspendedAt: "2026-10-04T10:00:00Z",
    eligibility: "ineligible",
  }),
  adminUser({
    displayName: "Eve",
    administrator: { group: false, atlas: true },
    activeSessions: 4,
    activeApiKeys: 2,
  }),
];
const all = {
  needle: "",
  status: "all",
  role: "all",
  directory: "all",
};
const names = (users) => users.map((user) => user.displayName);

test("status: invited is an invitation on someone who never signed in; a revoked invitee is active", () => {
  const [, , cy, dee] = people();
  assert.equal(ui.personStatus(cy), "invited");
  assert.equal(ui.personStatus(dee), "suspended");
  assert.equal(ui.personStatus(adminUser({ lastSignInAt: null })), "active");
  assert.equal(ui.personStatus(adminUser({ invitation })), "active");
  assert.equal(ui.serverStatus("handover"), "suspended");
  assert.equal(ui.serverStatus("invited"), "invited");
});

test("filters: Status, Role, Directory and the name search combine", () => {
  const users = people();
  const filter = (over) =>
    names(ui.filterUsers(users, { ...all, ...over }, []));
  assert.deepEqual(filter({}), ["Ana", "Ben", "Cy", "Dee", "Eve"]);
  assert.deepEqual(filter({ status: "invited" }), ["Cy"]);
  assert.deepEqual(filter({ status: "active" }), ["Ana", "Ben", "Eve"]);
  assert.deepEqual(filter({ status: "suspended" }), ["Dee"]);
  assert.deepEqual(filter({ role: "administrator" }), ["Eve"]);
  assert.deepEqual(filter({ role: "employee" }), ["Ana", "Ben", "Cy", "Dee"]);
  assert.deepEqual(filter({ directory: "ineligible" }), ["Dee"]);
  assert.deepEqual(filter({ needle: " b" }), ["Ben"]);
  assert.deepEqual(filter({ needle: "e", status: "active" }), ["Ben", "Eve"]);
});

test("the handover filter keeps suspended people who left folders, matched by name", () => {
  const users = people();
  const folders = [
    orphanedFolder({ formerOwners: [{ displayName: "Dee" }] }),
    orphanedFolder({ formerOwners: [{ displayName: "Ana" }] }),
  ];
  assert.deepEqual(
    names(ui.filterUsers(users, { ...all, status: "handover" }, folders)),
    ["Dee"],
  );
  assert.deepEqual(
    names(ui.filterUsers(users, { ...all, status: "handover" }, [])),
    [],
  );
  assert.equal(ui.foldersLeftBy(users[3], folders).length, 1);
  // An active person owns their folders; nothing is theirs to hand over.
  assert.equal(ui.foldersLeftBy(users[0], folders).length, 0);
});

test("sort: by last sign-in orders the rows (never first), by sessions, and reverses", () => {
  const users = people();
  const by = (key, direction = "ascending") =>
    names(ui.sortUsers(users, { key, direction }));
  // Never signed in first; equal dates (Dee, Eve) fall back to name order.
  assert.deepEqual(by("lastSignIn"), ["Cy", "Ana", "Dee", "Eve", "Ben"]);
  assert.deepEqual(by("lastSignIn", "descending"), [
    "Ben",
    "Dee",
    "Eve",
    "Ana",
    "Cy",
  ]);
  assert.equal(by("sessions").at(-1), "Eve");
  assert.deepEqual(by("name", "descending"), [
    "Eve",
    "Dee",
    "Cy",
    "Ben",
    "Ana",
  ]);
  assert.deepEqual(by("status").slice(-1), ["Dee"]);
});

function table(users, props = {}) {
  return renderToStaticMarkup(
    h(ui.UsersTable, {
      users,
      selfId: null,
      paused: false,
      sort: { key: "name", direction: "ascending" },
      onSort: () => {},
      selected: new Set(),
      onSelect: () => {},
      onSelectAll: () => {},
      onAction: () => {},
      renderSelf: () => null,
      ...props,
    }),
  );
}

test("the table: columns in order, aria-sort on the sorted one, a pill with text per status", () => {
  const html = table(people());
  const heads = [...html.matchAll(/<th[^>]*>(?:<button[^>]*>)?([A-Za-z -]*)/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
  assert.deepEqual(heads.slice(0, 7), [
    "Name",
    "Role",
    "Status",
    "Directory",
    "Last sign-in",
    "Sessions",
    "Keys",
  ]);
  assert.match(
    html,
    /aria-sort="ascending"[^>]*><button[^>]*data-users-sort="name"/,
  );
  assert.equal(html.match(/aria-sort="none"/g).length, 6);
  const sorted = table(people(), {
    sort: { key: "lastSignIn", direction: "descending" },
  });
  assert.match(
    sorted,
    /aria-sort="descending"[^>]*><button[^>]*data-users-sort="lastSignIn"/,
  );
  for (const status of ["Active", "Invited", "Suspended"])
    assert.match(
      html,
      new RegExp(
        `data-slot="admin-user-status"[^>]*data-appearance="tint"[^>]*data-status="[a-z]+">(?:<svg[\\s\\S]*?</svg>)?${status}<`,
      ),
    );
  assert.equal(html.match(/data-slot="admin-user"/g).length, 5);
});

test("the table: your own row has no checkbox and no person menu, only Your role; paused disables selection", () => {
  const users = people();
  const html = table(users, {
    selfId: users[0].id,
    renderSelf: () => h("span", { "data-test": "self" }),
  });
  assert.match(html, /data-test="self"/);
  assert.doesNotMatch(html, /Select Ana/);
  assert.doesNotMatch(html, /Actions for Ana/);
  assert.match(html, /aria-label="Your role"/);
  assert.match(html, /Actions for Ben/);
  assert.match(
    table(users, { paused: true }),
    /disabled=""[^>]*aria-label="Select Ben"/,
  );
});

test("bulk guards accept the contract and refuse extra keys and over-long lists", () => {
  const user = adminUser({ status: "suspended" });
  const body = { items: [{ user, etag: '"user-8"' }] };
  assert.equal(managedValidator("BulkSuspensionResult")(body), true);
  const parsed = ui.parseBulkSuspensionResult(body);
  assert.equal(parsed[0].etag, '"user-8"');
  assert.equal(parsed[0].user.id, user.id);
  assert.throws(
    () => ui.parseBulkSuspensionResult({ items: [], extra: 1 }),
    /Unexpected managed response/,
  );
  assert.throws(
    () =>
      ui.parseBulkSuspensionResult({ items: [{ user, etag: '"x"', more: 1 }] }),
    /Unexpected managed response/,
  );
  const out = {
    items: [{ subjectId: user.id, revokedSessions: 2, revokedApiKeys: 1 }],
  };
  assert.equal(managedValidator("BulkSignOutResult")(out), true);
  assert.equal(ui.parseBulkSignOutResult(out)[0].revokedSessions, 2);
  assert.throws(
    () =>
      ui.parseBulkSignOutResult({
        items: [{ subjectId: user.id, revokedSessions: -1, revokedApiKeys: 0 }],
      }),
    /Unexpected managed response/,
  );
  const long = Array.from({ length: 51 }, () => ({
    subjectId: user.id,
    revokedSessions: 0,
    revokedApiKeys: 0,
  }));
  assert.throws(
    () => ui.parseBulkSignOutResult({ items: long }),
    /Unexpected managed response/,
  );
});

test("the client sends the bulk bodies the contract names, each with the CSRF token", async () => {
  const [a, b] = [
    adminUser({ id: uuid(), status: "suspended" }),
    adminUser({ id: uuid(), status: "suspended" }),
  ];
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/admin/bulk/suspension": () =>
      respond(200, {
        items: [
          { user: a, etag: '"1"' },
          { user: b, etag: '"2"' },
        ],
      }),
    "POST /api/v1/admin/bulk/sign-out": () =>
      respond(200, {
        items: [a, b].map((u) => ({
          subjectId: u.id,
          revokedSessions: 1,
          revokedApiKeys: 0,
        })),
      }),
    "GET /api/v1/admin/users?limit=50&status=invited": () =>
      respond(200, { items: [], nextCursor: null }),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  const done = await client.bulkSuspendUsers("Left the team", [
    { subjectId: a.id, etag: '"a"' },
    { subjectId: b.id, etag: '"b"' },
  ]);
  assert.equal(done.length, 2);
  const suspension = scripted.calls.find(
    (c) => c.key === "POST /api/v1/admin/bulk/suspension",
  );
  assert.equal(suspension.headers.get("X-CSRF-Token"), CSRF);
  assert.deepEqual(JSON.parse(suspension.body), {
    reason: "Left the team",
    people: [
      { subjectId: a.id, etag: '"a"' },
      { subjectId: b.id, etag: '"b"' },
    ],
  });
  const out = await client.bulkSignOutUsers([a.id, b.id]);
  assert.equal(out.length, 2);
  const signOut = scripted.calls.find(
    (c) => c.key === "POST /api/v1/admin/bulk/sign-out",
  );
  assert.deepEqual(JSON.parse(signOut.body), { people: [a.id, b.id] });
  await client.listAdminUsers({ status: "invited", limit: 50 });
});
