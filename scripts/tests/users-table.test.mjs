/**
 * DG-198, DG-507: the Users list's rules (status, chips and their counts, the search over name
 * and email, sort, folders left by a person), its drawing (three columns, headers that sort, the
 * sign-in dot, Select mode, the details panel and its actions), the bulk routes' strict guards and
 * client calls. Fixtures are checked against schema/managed-api.v1.json.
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
const all = { needle: "", chip: "all" };
const names = (users) => users.map((user) => user.displayName);

test("status: invited is an invitation on someone who never signed in; a revoked invitee is active", () => {
  const [, , cy, dee] = people();
  assert.equal(ui.personStatus(cy), "invited");
  assert.equal(ui.personStatus(dee), "suspended");
  assert.equal(ui.personStatus(adminUser({ lastSignInAt: null })), "active");
  assert.equal(ui.personStatus(adminUser({ invitation })), "active");
  // DG-507: Active and Suspended ask the server by status; the other chips read everyone.
  assert.equal(ui.chipServerStatus("handover"), "suspended");
  assert.equal(ui.chipServerStatus("suspended"), "suspended");
  assert.equal(ui.chipServerStatus("active"), "active");
  assert.equal(ui.chipServerStatus("administrators"), "all");
  assert.equal(ui.chipServerStatus("not-signed-in"), "all");
});

test("chips: each chip and the search over name and email combine (DG-507)", () => {
  const users = people();
  users[1] = adminUser({
    ...users[1],
    email: "ben.berger@example.com",
  });
  const filter = (over) =>
    names(ui.filterUsers(users, { ...all, ...over }, []));
  assert.deepEqual(filter({}), ["Ana", "Ben", "Cy", "Dee", "Eve"]);
  assert.deepEqual(filter({ chip: "active" }), ["Ana", "Ben", "Eve"]);
  assert.deepEqual(filter({ chip: "suspended" }), ["Dee"]);
  assert.deepEqual(filter({ chip: "administrators" }), ["Eve"]);
  // Never signed in and not suspended: the invited colleague.
  assert.deepEqual(filter({ chip: "not-signed-in" }), ["Cy"]);
  assert.deepEqual(filter({ needle: " b" }), ["Ben"]);
  // The email matches too, and a person without a known email matches by name alone.
  assert.deepEqual(filter({ needle: "BERGER@" }), ["Ben"]);
  assert.deepEqual(filter({ needle: "e", chip: "active" }), ["Ben", "Eve"]);
  assert.equal(
    ui.matchesNeedle({ displayName: "Sam", email: null }, "sam"),
    true,
  );
  assert.equal(
    ui.matchesNeedle({ displayName: "Sam", email: null }, "@"),
    false,
  );
});

test("chip counts are over the people loaded, with + while more pages exist (owner decision 2026-12-01)", () => {
  const users = people();
  const folders = [orphanedFolder({ formerOwners: [{ displayName: "Dee" }] })];
  assert.deepEqual(ui.chipCounts(users, folders), {
    all: 5,
    active: 3,
    suspended: 1,
    administrators: 1,
    "not-signed-in": 1,
    handover: 1,
  });
  assert.equal(ui.chipCount(50, true), "50+");
  assert.equal(ui.chipCount(7, false), "7");
});

test("the handover chip keeps suspended people who left folders, matched by name", () => {
  const users = people();
  const folders = [
    orphanedFolder({ formerOwners: [{ displayName: "Dee" }] }),
    orphanedFolder({ formerOwners: [{ displayName: "Ana" }] }),
  ];
  assert.deepEqual(
    names(ui.filterUsers(users, { ...all, chip: "handover" }, folders)),
    ["Dee"],
  );
  assert.deepEqual(
    names(ui.filterUsers(users, { ...all, chip: "handover" }, [])),
    [],
  );
  assert.equal(ui.foldersLeftBy(users[3], folders).length, 1);
  // An active person owns their folders; nothing is theirs to hand over.
  assert.equal(ui.foldersLeftBy(users[0], folders).length, 0);
});

test("sort: by last sign-in orders the rows (never first), by role, and reverses", () => {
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
  assert.equal(by("role").at(-1), "Eve");
  assert.deepEqual(by("name", "descending"), [
    "Eve",
    "Dee",
    "Cy",
    "Ben",
    "Ana",
  ]);
});

function table(users, props = {}) {
  return renderToStaticMarkup(
    h(ui.UsersTable, {
      users,
      selfId: null,
      paused: false,
      sort: { key: "name", direction: "ascending" },
      onSort: () => {},
      selecting: false,
      selected: new Set(),
      onSelect: () => {},
      onSelectAll: () => {},
      currentId: null,
      onOpen: () => {},
      ...props,
    }),
  );
}

test("the table: three columns, aria-sort on the sorted one, a dot and a word in Last sign-in, no menu (DG-507)", () => {
  const users = people();
  users[0] = adminUser({ ...users[0], email: "ana@example.com" });
  const html = table(users);
  const heads = [...html.matchAll(/<th[^>]*>(?:<button[^>]*>)?([A-Za-z -]*)/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
  assert.deepEqual(heads, ["Person", "Role", "Last sign-in"]);
  assert.match(
    html,
    /aria-sort="ascending"[^>]*><button[^>]*data-users-sort="name"/,
  );
  assert.equal(html.match(/aria-sort="none"/g).length, 2);
  const sorted = table(users, {
    sort: { key: "lastSignIn", direction: "descending" },
  });
  assert.match(
    sorted,
    /aria-sort="descending"[^>]*><button[^>]*data-users-sort="lastSignIn"/,
  );
  const dots = [...html.matchAll(/data-dot="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(dots, ["ok", "ok", "wait", "off", "ok"]);
  assert.match(html, /data-dot="off"[^>]*><\/span>Suspended Oct 4/);
  assert.match(html, /data-dot="wait"[^>]*><\/span>Never/);
  // The email under the name where known; the name alone otherwise.
  assert.equal(html.match(/data-slot="admin-user-email"/g).length, 1);
  assert.match(html, />ana@example\.com</);
  // No row menu, no status pill, no tinted row, no checkbox outside Select mode.
  assert.doesNotMatch(
    html,
    /aria-haspopup="menu"|Actions for|admin-user-status/,
  );
  assert.doesNotMatch(html, /bg-destructive\/5/);
  assert.doesNotMatch(html, /role="checkbox"/);
  assert.equal(html.match(/data-slot="admin-user"/g).length, 5);
  // The chosen row says its details are open.
  const chosen = table(users, { currentId: users[1].id, panelId: "p" });
  assert.match(chosen, /data-current="true"/);
  assert.match(chosen, /aria-expanded="true" aria-controls="p"/);
});

test("the table: Select mode shows checkboxes except on your own row; paused disables them; (you) marks your row", () => {
  const users = people();
  const plain = table(users, { selfId: users[0].id });
  assert.match(plain, />Ana<span[^>]*> \(you\)<\/span>/);
  const html = table(users, { selfId: users[0].id, selecting: true });
  assert.match(html, /aria-label="Select everyone shown"/);
  assert.doesNotMatch(html, /Select Ana/);
  assert.match(html, /aria-label="Select Ben"/);
  assert.match(
    table(users, { selecting: true, paused: true }),
    /disabled=""[^>]*aria-label="Select Ben"/,
  );
});

function panel(user, props = {}) {
  return renderToStaticMarkup(
    h(ui.UserPanel, {
      user,
      self: false,
      paused: false,
      onAction: () => {},
      onClose: () => {},
      selfExtra: h("span", { "data-test": "self-extra" }),
      ...props,
    }),
  );
}
const actionsOf = (html) =>
  [...html.matchAll(/data-user-action="([a-z-]+)"/g)].map((m) => m[1]);

test("the panel: facts and the actions a person's state allows (DG-507)", () => {
  const [ana, , cy, dee] = people();
  const active = panel(
    adminUser({
      ...ana,
      email: "ana@example.com",
      administrator: { group: true, atlas: false },
      activeSessions: 2,
      activeApiKeys: 3,
    }),
  );
  assert.match(active, /aria-label="Details for Ana"/);
  for (const term of [
    "Role",
    "Status",
    "Directory",
    "Sessions",
    "API keys",
    "Folders",
  ])
    assert.match(active, new RegExp(`<dt[^>]*>${term}</dt>`));
  assert.match(active, />Administrator<span[^>]*>Through the company group</);
  assert.match(active, />Allowed to sign in</);
  assert.match(active, />2 open</);
  assert.deepEqual(actionsOf(active), [
    "view-folders",
    "change-role",
    "sign-out",
    "suspend",
  ]);
  // The company group gives the role: Change role is disabled and says why.
  assert.match(
    active,
    /disabled=""[^>]*title="Managed in the company directory"[^>]*data-user-action="change-role"|data-user-action="change-role"[^>]*disabled=""[^>]*title="Managed in the company directory"/,
  );
  assert.deepEqual(actionsOf(panel(dee)), [
    "view-folders",
    "change-role",
    "hand-over",
    "sign-out",
    "reactivate",
  ]);
  assert.deepEqual(actionsOf(panel(cy)), [
    "view-folders",
    "change-role",
    "sign-out",
    "suspend",
    "copy-invitation",
    "resend-invitation",
    "revoke-invitation",
  ]);
  // Your own panel: Change role and the test email only.
  const own = panel(ana, { self: true });
  assert.deepEqual(actionsOf(own), ["change-role"]);
  assert.match(own, /data-test="self-extra"/);
  assert.doesNotMatch(panel(ana), /data-test="self-extra"/);
  // Gray plates and one bare close icon: no outline and no accent button in the panel.
  assert.doesNotMatch(active, /data-variant="(outline|default)"/);
  // Paused: every action is disabled, the facts stay readable.
  const pausedButtons = [
    ...panel(dee, { paused: true }).matchAll(
      /<button[^>]*data-user-action="([a-z-]+)"[^>]*>/g,
    ),
  ].filter((m) => m[1] !== "view-folders");
  assert.equal(pausedButtons.length, 4);
  for (const [tag] of pausedButtons) assert.match(tag, /disabled=""/);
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

test("DG-664: a person who has not accepted the invitation has the invited face, in the list and the panel", () => {
  const [ana, , cy] = people();
  const faces = (html) =>
    [...html.matchAll(/<span[^>]*data-slot="person-avatar"[^>]*>/g)].map(
      ([tag]) => [
        /data-kind="([a-z]+)"/.exec(tag)?.[1],
        /data-face-size="([a-z0-9]+)"/.exec(tag)?.[1],
      ],
    );
  assert.deepEqual(faces(table([ana, cy])), [
    ["person", "sm"],
    ["invited", "sm"],
  ]);
  assert.deepEqual(faces(panel(ana)), [["person", "lg"]]);
  assert.deepEqual(faces(panel(cy)), [["invited", "lg"]]);
});
