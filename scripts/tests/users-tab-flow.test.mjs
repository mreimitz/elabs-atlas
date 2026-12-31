/**
 * DG-198 and its DG-507 redesign in a browser DOM (jsdom): the person's details panel (which
 * replaced the row menu), the multi-person invite dialog, Change role, Select mode's bulk bar and
 * the person's folders dialog, driven through the real tab with a scripted fetch. Nothing is
 * written anywhere.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Radix positions menus with a ResizeObserver, which jsdom does not have.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const settings = (
  await runnerImport(`${root}/scripts/tests/helpers/settings-ui-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { CSRF, page, respond, scriptedFetch, uuid } =
  await import("./helpers/managed-ui-fixtures.mjs");
const { adminUser, orphanedFolder } =
  await import("./helpers/settings-ui-shapes.mjs");

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });
async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  await settle();
  return {
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}
const click = (element) =>
  act(async () =>
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    ),
  );
async function until(check, what) {
  for (let tries = 0; tries < 80; tries += 1) {
    if (check()) return;
    await settle();
    await act(
      async () => await new Promise((resolve) => setTimeout(resolve, 20)),
    );
  }
  assert.fail(`timed out waiting for ${what}`);
}
async function type(input, value) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
const byLabel = (label) => document.querySelector(`[aria-label="${label}"]`);
const rows = () => [...document.querySelectorAll('[data-slot="admin-user"]')];
const row = (name) =>
  rows().find((element) => element.textContent.includes(name));
const panel = () => document.querySelector('[data-slot="admin-user-panel"]');
/** Opens a person's details panel through the row's Person button (DG-507). */
const openPanel = async (rowElement) => {
  const element = typeof rowElement === "string" ? row(rowElement) : rowElement;
  await click(element.querySelector("[data-user-open]"));
  await until(
    () => panel()?.dataset.userId === element.dataset.userId,
    "the details panel",
  );
};
/** The panel's actions, in order, by kind. */
const panelActions = () =>
  [
    ...panel().querySelectorAll(
      '[role="group"][aria-label="Actions"] [data-user-action]',
    ),
  ].map((button) => button.dataset.userAction);
const panelAction = (kind) =>
  panel().querySelector(`[data-user-action="${kind}"]`);
// The tab reads the folders that need a new owner as it opens (the Needs new owner chip).
const noOrphans = () => respond(200, page([]));
const cell = (name, column) =>
  row(name)?.querySelector(`[data-column="${column}"]`)?.textContent ?? "";
const csrf = () => respond(200, { token: CSRF });
const invitation = {
  invitedBy: { id: uuid(), displayName: "Dana Example" },
  invitedAt: "2026-10-20T10:00:00Z",
};

after(() => window.close());

test("the details panel shows each person's actions without a menu; group roles are disabled with a reason", async () => {
  const people = [
    adminUser({ displayName: "Active Ann" }),
    adminUser({ displayName: "Invited Ivo", invitation, lastSignInAt: null }),
    adminUser({
      displayName: "Gone Gus",
      status: "suspended",
      suspendedAt: "2026-10-04T10:00:00Z",
    }),
    adminUser({
      displayName: "Group Gia",
      administrator: { group: true, atlas: false },
    }),
  ];
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page(people)),
    "GET /api/v1/admin/orphaned-folders?limit=50": noOrphans,
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 4, "four rows");
    assert.equal(
      document.querySelector('[data-slot="admin-user"] [aria-haspopup="menu"]'),
      null,
      "no row menu",
    );
    assert.equal(panel(), null, "no panel until a person is chosen");
    await openPanel("Active Ann");
    assert.equal(
      row("Active Ann")
        .querySelector("[data-user-open]")
        .getAttribute("aria-expanded"),
      "true",
    );
    assert.deepEqual(panelActions(), ["change-role", "sign-out", "suspend"]);
    assert.ok(panelAction("view-folders"), "View folders sits in the panel");
    await openPanel("Invited Ivo");
    assert.deepEqual(panelActions(), [
      "change-role",
      "sign-out",
      "suspend",
      "copy-invitation",
      "resend-invitation",
      "revoke-invitation",
    ]);
    await openPanel("Gone Gus");
    assert.deepEqual(panelActions(), [
      "change-role",
      "hand-over",
      "sign-out",
      "reactivate",
    ]);
    // A click anywhere on the row opens it too, not only the Person button.
    await click(row("Group Gia").querySelector('[data-column="role"]'));
    await until(
      () => panel()?.dataset.userId === row("Group Gia").dataset.userId,
      "Group Gia's panel",
    );
    assert.equal(panelAction("change-role").disabled, true);
    assert.match(panel().textContent, /Managed in the company directory/);
    assert.match(panel().textContent, /Through the company group/);
    await click(byLabel("Close details"));
    await until(() => panel() === null, "the panel to close");
  } finally {
    await view.unmount();
  }
});

test("Change role: confirm, and the Role column updates without a reload", async () => {
  const person = adminUser({ displayName: "Priya Raman" });
  const promoted = { ...person, administrator: { group: false, atlas: true } };
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([person])),
    "GET /api/v1/admin/orphaned-folders?limit=50": noOrphans,
    [`GET /api/v1/admin/users/${person.id}`]: () =>
      respond(200, person, { ETag: '"user-7"' }),
    [`PUT /api/v1/admin/users/${person.id}/administrator`]: () =>
      respond(200, promoted, { ETag: '"user-8"' }),
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 1, "the row");
    assert.equal(cell("Priya", "role"), "Employee");
    await openPanel("Priya Raman");
    await click(panelAction("change-role"));
    await until(
      () =>
        document.body.textContent.includes(
          "Make Priya Raman an administrator?",
        ),
      "the confirmation",
    );
    await until(
      () =>
        // Busy (the fresh read) is announced, not disabled (DG-614).
        !document
          .querySelector('[data-slot="dialog-shell-primary"]')
          ?.matches(":disabled, [aria-busy]"),
      "the fresh read",
    );
    await click(document.querySelector('[data-slot="dialog-shell-primary"]'));
    await until(
      () => cell("Priya", "role") === "Administrator",
      "the Role column",
    );
    assert.match(panel().textContent, /Granted in Atlas/);
    assert.equal(
      scripted.calls.filter((c) => c.key.startsWith("GET /api/v1/admin/users?"))
        .length,
      1,
      "no reload of the list",
    );
  } finally {
    await view.unmount();
  }
});

test("Invite: several people as chips, a role, the text, one primary action; invited people appear at once", async () => {
  const found = (name) => ({
    type: "user",
    tenantId: uuid(9002),
    objectId: uuid(),
    displayName: name,
    mail: `${name.split(" ")[0].toLowerCase()}@example.com`,
    subjectId: null,
    access: "none",
  });
  const eve = found("Eve Newcomer");
  const fay = found("Fay Newcomer");
  const made = new Map();
  const invited = [];
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/directory?query=Newcomer&limit=25": () =>
      respond(200, { items: [eve, fay] }),
    "POST /api/v1/admin/invitations": ({ body }) => {
      const objectId = JSON.parse(body).person.objectId;
      const entry = objectId === eve.objectId ? eve : fay;
      const user = adminUser({
        displayName: entry.displayName,
        invitation,
        lastSignInAt: null,
      });
      made.set(entry.displayName, user);
      return respond(201, user, { ETag: '"inv-1"' });
    },
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.InviteDialog, {
      open: true,
      onOpenChange() {},
      onInvited: (users) => invited.push(...users),
    }),
  );
  try {
    const primary = () =>
      document.querySelector('[data-slot="dialog-shell-primary"]');
    assert.equal(primary().textContent.trim(), "Invite");
    assert.equal(primary().disabled, true);
    await type(
      document.querySelector('[data-slot="admin-invite-search"]'),
      "Newcomer",
    );
    await until(() => byLabel("Add Eve Newcomer"), "the results");
    await click(byLabel("Add Eve Newcomer"));
    await click(byLabel("Add Fay Newcomer"));
    const chips = [
      ...document.querySelectorAll('[data-slot="admin-invite-chip"]'),
    ];
    // The chip's own text is the name; the avatar's initials sit beside it.
    assert.deepEqual(
      chips.map((chip) =>
        [...chip.childNodes]
          .filter((node) => node.nodeType === window.Node.TEXT_NODE)
          .map((node) => node.textContent)
          .join("")
          .trim(),
      ),
      ["Eve Newcomer", "Fay Newcomer"],
    );
    assert.ok(
      chips.every((chip) => chip.querySelector('[data-slot="person-avatar"]')),
      "each invite chip shows the person's avatar",
    );
    assert.ok(byLabel("Remove Eve Newcomer"));
    assert.equal(primary().textContent.trim(), "Invite 2 people");
    assert.match(document.body.textContent, /Invitation preview/);
    assert.match(
      document.querySelector("input[readonly]").value,
      /You're invited to Atlas/,
    );
    await click(byLabel("Remove Fay Newcomer"));
    assert.equal(primary().textContent.trim(), "Invite 1 person");
    await click(byLabel("Add Fay Newcomer"));
    await click(primary());
    await until(() => invited.length === 2, "both invitations");
    assert.deepEqual(
      invited.map((user) => user.displayName),
      ["Eve Newcomer", "Fay Newcomer"],
    );
    await until(
      () => document.body.textContent.includes("2 people are invited"),
      "the done step",
    );
    assert.equal(
      scripted.calls.filter((c) => c.key === "POST /api/v1/admin/invitations")
        .length,
      2,
    );
  } finally {
    await view.unmount();
  }
});

test("Bulk: three people selected, one confirmation, one request, three suspended rows", async () => {
  const people = ["Ann", "Bo", "Cy", "Di"].map((displayName) =>
    adminUser({ displayName }),
  );
  const suspended = (user) => ({
    ...user,
    status: "suspended",
    suspendedAt: "2026-10-24T10:00:00Z",
  });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page(people)),
    "GET /api/v1/admin/orphaned-folders?limit=50": noOrphans,
    ...Object.fromEntries(
      people.map((user) => [
        `GET /api/v1/admin/users/${user.id}`,
        () => respond(200, user, { ETag: `"e-${user.displayName}"` }),
      ]),
    ),
    "POST /api/v1/admin/bulk/suspension": ({ body }) => {
      const ids = JSON.parse(body).people.map((p) => p.subjectId);
      return respond(200, {
        items: people
          .filter((user) => ids.includes(user.id))
          .map((user) => ({ user: suspended(user), etag: '"s"' })),
      });
    },
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 4, "four rows");
    // Owner rule 2026-10-27: a person is never a bare name; every row shows the shared avatar.
    assert.ok(
      rows().every((element) =>
        element.querySelector('[data-slot="person-avatar"]'),
      ),
      "every Users row shows the person's avatar",
    );
    assert.equal(document.querySelector('[data-slot="admin-bulk-bar"]'), null);
    assert.equal(
      byLabel("Select Ann"),
      null,
      "no checkbox outside Select mode",
    );
    await click(document.querySelector('[data-slot="admin-select-mode"]'));
    for (const name of ["Ann", "Bo", "Cy"])
      await click(byLabel(`Select ${name}`));
    const bar = document.querySelector('[data-slot="admin-bulk-bar"]');
    assert.match(bar.textContent, /3 selected/);
    const bulkSuspend = [...bar.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "Suspend…",
    );
    await click(bulkSuspend);
    await until(
      () => document.querySelector('[data-slot="admin-bulk-suspend"]'),
      "the bulk dialog",
    );
    assert.match(
      document.querySelector('[data-slot="admin-bulk-suspend"]').textContent,
      /Suspend 3 people\?/,
    );
    assert.equal(
      document.querySelectorAll(
        '[data-slot="admin-bulk-people"] [data-slot="person-avatar"]',
      ).length,
      3,
      "each affected person in the bulk dialog shows an avatar",
    );
    await type(
      document.querySelector('[data-slot="admin-bulk-suspend"] input'),
      "Left the team",
    );
    await click(document.querySelector('[data-slot="dialog-shell-primary"]'));
    await until(
      () =>
        ["Ann", "Bo", "Cy"].every((n) =>
          /Suspended/.test(cell(n, "last-sign-in")),
        ),
      "three suspended rows",
    );
    assert.doesNotMatch(cell("Di", "last-sign-in"), /Suspended/);
    const posts = scripted.calls.filter(
      (c) => c.key === "POST /api/v1/admin/bulk/suspension",
    );
    assert.equal(posts.length, 1);
    const sent = JSON.parse(posts[0].body);
    assert.equal(sent.reason, "Left the team");
    assert.equal(sent.people.length, 3);
    // Select mode stays on with an empty selection; turning it off brings the chips back.
    assert.match(
      document.querySelector('[data-slot="admin-bulk-bar"]').textContent,
      /0 selected/,
    );
    await click(document.querySelector('[data-slot="admin-select-mode"]'));
    assert.equal(document.querySelector('[data-slot="admin-bulk-bar"]'), null);
    assert.ok(document.querySelector('[data-slot="admin-user-chips"]'));
  } finally {
    await view.unmount();
  }
});

test("Folders: a person with none shows the shared empty state; one with folders lists them", async () => {
  const gone = adminUser({
    displayName: "Gone Gus",
    status: "suspended",
    suspendedAt: "2026-10-04T10:00:00Z",
  });
  const empty = adminUser({
    displayName: "Quiet Quin",
    status: "suspended",
    suspendedAt: "2026-10-04T10:00:00Z",
  });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([gone, empty])),
    "GET /api/v1/admin/orphaned-folders?limit=50": () =>
      respond(
        200,
        page([
          orphanedFolder({
            name: "Architecture",
            formerOwners: [{ displayName: "Gone Gus" }],
          }),
        ]),
      ),
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 2, "two rows");
    await openPanel("Quiet Quin");
    await click(panelAction("view-folders"));
    await until(
      () => document.querySelector('[data-slot="admin-person-folders"]'),
      "the folders dialog",
    );
    await until(
      () =>
        /No folder of Quiet Quin needs a new owner/.test(
          document.body.textContent,
        ),
      "the empty state",
    );
    await click(
      document.querySelector(
        '[data-slot="dialog-shell-secondary"], [data-slot="dialog-shell-primary"]',
      ),
    );
    await until(
      () =>
        document.querySelector('[data-slot="admin-person-folders"]') === null,
      "the dialog to close",
    );
    await settle();
    await openPanel("Gone Gus");
    await click(panelAction("hand-over"));
    await until(
      () => document.querySelector('[data-slot="admin-orphaned-folder"]'),
      "the folder",
    );
    assert.match(
      document.querySelector('[data-slot="admin-handover"]').textContent,
      /Hand over folders of Gone Gus[\s\S]*Architecture/,
    );
    assert.ok(
      document.querySelector(
        '[data-slot="admin-orphaned-folder"] [data-slot="person-avatar"]',
      ),
      "the former owner shows an avatar",
    );
  } finally {
    await view.unmount();
  }
});

test("Invite as administrator: each follow-up PUT carries the invite's ETag; a refused one stays an employee with a note", async () => {
  const found = (name) => ({
    type: "user",
    tenantId: uuid(9002),
    objectId: uuid(),
    displayName: name,
    mail: `${name.split(" ")[0].toLowerCase()}@example.com`,
    subjectId: null,
    access: "none",
  });
  const eve = found("Eve Newcomer");
  const fay = found("Fay Newcomer");
  const made = new Map();
  const invited = [];
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/directory?query=Newcomer&limit=25": () =>
      respond(200, { items: [eve, fay] }),
    "POST /api/v1/admin/invitations": ({ body }) => {
      const entry =
        JSON.parse(body).person.objectId === eve.objectId ? eve : fay;
      const user = adminUser({
        displayName: entry.displayName,
        invitation,
        lastSignInAt: null,
      });
      made.set(user.id, user);
      return respond(201, user, {
        ETag: `"inv-${entry.displayName.split(" ")[0]}"`,
      });
    },
  });
  // The PUT routes depend on the ids the invitations return: answer by path at call time.
  const fetcher = async (url, init) => {
    const match = /\/admin\/users\/([^/]+)\/administrator$/.exec(String(url));
    if (match && init?.method === "PUT") {
      const user = made.get(match[1]);
      scripted.calls.push({
        key: `PUT ${new URL(String(url), "http://x").pathname}`,
        headers: new Headers(init.headers ?? {}),
        body: init.body ?? null,
        init,
      });
      return user.displayName === "Fay Newcomer"
        ? respond(409, {
            code: "conflict",
            message: "Atlas needs at least one administrator.",
          })
        : respond(
            200,
            { ...user, administrator: { group: false, atlas: true } },
            { ETag: '"admin-1"' },
          );
    }
    return scripted.fetcher(url, init);
  };
  settings.configureManaged({ client: settings.createManagedClient(fetcher) });
  const view = await mount(
    h(settings.InviteDialog, {
      open: true,
      onOpenChange() {},
      onInvited: (users) => invited.push(...users),
    }),
  );
  try {
    await type(
      document.querySelector('[data-slot="admin-invite-search"]'),
      "Newcomer",
    );
    await until(() => byLabel("Add Eve Newcomer"), "the results");
    await click(byLabel("Add Eve Newcomer"));
    await click(byLabel("Add Fay Newcomer"));
    // DG-664: each chip's face is the 16 px one, beside the written name.
    const chips = [
      ...document.querySelectorAll('[data-slot="admin-invite-chip"]'),
    ];
    assert.equal(chips.length, 2);
    for (const chip of chips) {
      const face = chip.querySelector('[data-slot="person-avatar"]');
      assert.equal(face?.dataset.faceSize, "2xs");
      assert.equal(face.getAttribute("aria-hidden"), "true");
    }
    const trigger = document.querySelector("button[role=combobox]");
    assert.ok(trigger, "the role select");
    // jsdom lacks the pointer-capture and scroll calls Radix Select makes.
    for (const proto of [window.HTMLElement.prototype]) {
      proto.hasPointerCapture ??= () => false;
      proto.setPointerCapture ??= () => {};
      proto.releasePointerCapture ??= () => {};
      proto.scrollIntoView ??= () => {};
    }
    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await settle();
    const option = [...document.querySelectorAll("[role=option]")].find(
      (o) => o.textContent.trim() === "Administrator",
    );
    assert.ok(option, "the Administrator option");
    await click(option);
    await click(document.querySelector('[data-slot="dialog-shell-primary"]'));
    await until(() => invited.length === 2, "both invitations");
    const puts = scripted.calls.filter((c) => c.key.startsWith("PUT "));
    assert.equal(puts.length, 2);
    for (const put of puts) {
      const who = [...made.values()].find((u) => put.key.includes(u.id));
      assert.equal(
        put.headers.get("If-Match"),
        `"inv-${who.displayName.split(" ")[0]}"`,
      );
      assert.deepEqual(JSON.parse(put.body), { granted: true });
    }
    const byName = Object.fromEntries(invited.map((u) => [u.displayName, u]));
    assert.equal(byName["Eve Newcomer"].administrator.atlas, true);
    assert.equal(byName["Fay Newcomer"].administrator.atlas, false);
    await until(
      () =>
        document.body.textContent.includes(
          "Fay Newcomer is invited as an employee: ",
        ),
      "the note for the refused role",
    );
    assert.doesNotMatch(
      document.body.textContent,
      /Eve Newcomer is invited as an employee/,
    );
  } finally {
    await view.unmount();
  }
});

test("Your own panel offers Change role only; removing your own role warns and refreshes the session", async () => {
  const me = adminUser({
    displayName: "Me Myself",
    administrator: { group: false, atlas: true },
  });
  const other = adminUser({ displayName: "Other Olga" });
  const demoted = { ...me, administrator: { group: false, atlas: false } };
  let refreshed = 0;
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([me, other])),
    "GET /api/v1/admin/orphaned-folders?limit=50": noOrphans,
    [`GET /api/v1/admin/users/${me.id}`]: () =>
      respond(200, me, { ETag: '"me-1"' }),
    [`PUT /api/v1/admin/users/${me.id}/administrator`]: () =>
      respond(200, demoted, { ETag: '"me-2"' }),
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, {
      selfId: me.id,
      paused: false,
      onSelfChanged: () => {
        refreshed += 1;
      },
    }),
  );
  try {
    await until(() => rows().length === 2, "two rows");
    await click(document.querySelector('[data-slot="admin-select-mode"]'));
    assert.equal(byLabel("Select Me Myself"), null);
    assert.ok(byLabel("Select Other Olga"));
    await click(document.querySelector('[data-slot="admin-select-mode"]'));
    await openPanel("Me Myself");
    assert.deepEqual(panelActions(), ["change-role"]);
    assert.equal(panelAction("view-folders"), null);
    assert.ok(
      panel().querySelector('[data-slot="admin-test-email"]'),
      "the test email sits in your own panel",
    );
    await click(panelAction("change-role"));
    await until(
      () =>
        document.body.textContent.includes(
          "Remove the administrator role from Me Myself?",
        ),
      "the confirmation",
    );
    assert.match(
      document.body.textContent,
      /You will lose access to Administration\./,
    );
    await until(
      () =>
        // Busy (the fresh read) is announced, not disabled (DG-614).
        !document
          .querySelector('[data-slot="dialog-shell-primary"]')
          ?.matches(":disabled, [aria-busy]"),
      "the fresh read",
    );
    await click(document.querySelector('[data-slot="dialog-shell-primary"]'));
    await until(() => refreshed === 1, "the session refresh");
    assert.equal(cell("Me Myself", "role"), "Employee");
  } finally {
    await view.unmount();
  }
});

test("Folders matched by name: a notice shows when two loaded people share the name", async () => {
  const gone = adminUser({
    displayName: "Sam Twin",
    status: "suspended",
    suspendedAt: "2026-10-04T10:00:00Z",
  });
  const twin = adminUser({ displayName: "Sam Twin" });
  const solo = adminUser({
    displayName: "Solo Sue",
    status: "suspended",
    suspendedAt: "2026-10-04T10:00:00Z",
  });
  const folder = orphanedFolder({
    name: "Shared drive",
    formerOwners: [{ displayName: "Sam Twin" }, { displayName: "Solo Sue" }],
  });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([gone, twin, solo])),
    "GET /api/v1/admin/orphaned-folders?limit=50": () =>
      respond(200, page([folder])),
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 3, "three rows");
    const notice = () =>
      document.querySelector('[data-slot="admin-same-name"]');
    const open = async (rowElement) => {
      await openPanel(rowElement);
      await click(panelAction("view-folders"));
      await until(
        () => document.querySelector('[data-slot="dialog-shell-primary"]'),
        "the dialog",
      );
      await until(
        () => !document.body.textContent.includes("Reading the folders"),
        "the folders",
      );
    };
    const close = async () => {
      await act(async () =>
        document.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        ),
      );
      await until(() => !document.querySelector("[role=dialog]"), "closed");
    };
    // The suspended Sam Twin row, not the active one with the same name.
    const sam = rows().find(
      (r) => r.dataset.status === "suspended" && /Sam Twin/.test(r.textContent),
    );
    await open(sam);
    await until(() => notice(), "the same-name notice");
    assert.match(
      notice().textContent,
      /More than one person is named Sam Twin/,
    );
    await close();
    await open("Solo Sue");
    assert.equal(notice(), null);
    await close();
  } finally {
    await view.unmount();
  }
});

test("The list and the panel sit in a @container; the table has three columns: Person, Role, Last sign-in", async () => {
  const person = adminUser({
    displayName: "Wide Wanda",
    email: "wanda@example.com",
  });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([person])),
    "GET /api/v1/admin/orphaned-folders?limit=50": noOrphans,
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 1, "one row");
    const table = document.querySelector('[data-slot="admin-users-table"]');
    assert.ok(
      table.closest(".\\@container"),
      "a container ancestor makes the @2xl panel column apply (the Settings pane is about 735 px wide)",
    );
    assert.deepEqual(
      [...table.querySelectorAll("thead th")].map((th) =>
        th.textContent.trim(),
      ),
      ["Person", "Role", "Last sign-in"],
    );
    const cell = (column) =>
      rows()[0].querySelector(`[data-column="${column}"]`);
    assert.deepEqual(
      [...rows()[0].querySelectorAll("[data-column]")].map(
        (td) => td.dataset.column,
      ),
      ["person", "role", "last-sign-in"],
    );
    for (const column of ["person", "role", "last-sign-in"])
      assert.doesNotMatch(cell(column).className, /hidden/);
    assert.equal(
      cell("person").querySelector('[data-slot="admin-user-email"]')
        .textContent,
      "wanda@example.com",
    );
    // Last sign-in is a dot and a short day, with the full time in the title.
    assert.equal(
      cell("last-sign-in").querySelector('[data-slot="admin-user-dot"]').dataset
        .dot,
      "ok",
    );
    assert.match(
      cell("last-sign-in").textContent,
      /^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/,
    );
    assert.match(
      cell("last-sign-in").querySelector("[title]").title,
      /\d{4}.*\d:\d{2}/,
    );
  } finally {
    await view.unmount();
  }
});

test("Load more under the list is a gray plate, never an outline button (one accent, no outlines)", async () => {
  const person = adminUser({ displayName: "Paged Pat" });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([person], "next-page")),
    "GET /api/v1/admin/orphaned-folders?limit=50": noOrphans,
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 1, "one row");
    const more = [...document.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "Load more",
    );
    assert.ok(more, "a later page shows Load more");
    assert.match(more.className, /\bbg-secondary\b/);
    assert.equal(
      document.querySelectorAll('button[class*="button-outline-border"]')
        .length,
      0,
      "no outline button anywhere in the Users tab",
    );
  } finally {
    await view.unmount();
  }
});

test("formatDay: month and day, the year only when it is not this year", () => {
  const now = new Date("2026-10-25T12:00:00Z");
  assert.equal(settings.formatDay("2026-10-03T10:15:00Z", now), "Oct 3");
  assert.equal(settings.formatDay("2025-12-31T12:00:00Z", now), "Dec 31, 2025");
  assert.equal(settings.formatDay("nonsense", now), "nonsense");
});

test("DG-664: the bulk dialog draws an invited person as invited", async () => {
  const people = [
    adminUser({ displayName: "Ann" }),
    adminUser({ displayName: "Invited Ivo", invitation, lastSignInAt: null }),
  ];
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page(people)),
    "GET /api/v1/admin/orphaned-folders?limit=50": noOrphans,
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 2, "two rows");
    await click(document.querySelector('[data-slot="admin-select-mode"]'));
    for (const name of ["Ann", "Invited Ivo"])
      await click(byLabel(`Select ${name}`));
    await click(
      [
        ...document.querySelectorAll('[data-slot="admin-bulk-bar"] button'),
      ].find((button) => button.textContent.trim() === "Suspend…"),
    );
    await until(
      () => document.querySelector('[data-slot="admin-bulk-suspend"]'),
      "the bulk dialog",
    );
    assert.deepEqual(
      [
        ...document.querySelectorAll(
          '[data-slot="admin-bulk-people"] [data-slot="person-avatar"]',
        ),
      ].map((face) => [face.dataset.kind, face.dataset.faceSize]),
      [
        ["person", "xs"],
        ["invited", "xs"],
      ],
    );
  } finally {
    await view.unmount();
  }
});

test("DG-664: a folder's former owners stand in one stack, the fifth and more counted", async () => {
  const gone = adminUser({
    displayName: "Gone Gus",
    status: "suspended",
    suspendedAt: "2026-10-04T10:00:00Z",
  });
  const names = ["Gone Gus", "Ann A", "Bo B", "Cy C", "Di D", "Ed E"];
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([gone])),
    "GET /api/v1/admin/orphaned-folders?limit=50": () =>
      respond(
        200,
        page([
          orphanedFolder({
            name: "Architecture",
            formerOwners: names.map((displayName) => ({ displayName })),
          }),
        ]),
      ),
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 1, "the row");
    await openPanel("Gone Gus");
    await click(panelAction("hand-over"));
    await until(
      () => document.querySelector('[data-slot="admin-orphaned-folder"]'),
      "the folder",
    );
    const stack = document.querySelector(
      '[data-slot="admin-orphaned-folder"] [data-slot="face-stack"]',
    );
    assert.deepEqual(
      [...stack.querySelectorAll('[data-slot="person-avatar"]')].map(
        (face) => face.dataset.faceSize,
      ),
      ["xs", "xs", "xs", "xs"],
    );
    assert.equal(
      stack.querySelector('[data-slot="face-stack-more"]').textContent,
      "+2 more",
    );
  } finally {
    await view.unmount();
  }
});
