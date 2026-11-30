/**
 * DG-198 in a browser DOM (jsdom): the Users table's row menu, the multi-person invite dialog,
 * Change role, the bulk bar and the person's folders dialog, driven through the real tab with a
 * scripted fetch. Nothing is written anywhere.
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
const openMenu = async (name) => {
  const button = byLabel(`Actions for ${name}`);
  button.focus();
  await act(async () =>
    button.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    ),
  );
  await settle();
  return [...document.querySelectorAll('[role="menuitem"]')];
};
const itemText = (item) => item.textContent.trim();
const rows = () => [...document.querySelectorAll('[data-slot="admin-user"]')];
const row = (name) =>
  rows().find((element) => element.textContent.includes(name));
const cell = (name, column) =>
  row(name)?.querySelector(`[data-column="${column}"]`)?.textContent ?? "";
const csrf = () => respond(200, { token: CSRF });
const invitation = {
  invitedBy: { id: uuid(), displayName: "Dana Example" },
  invitedAt: "2026-10-20T10:00:00Z",
};

after(() => window.close());

test("the row menu opens at its button (offset prop), items follow the person, group roles are disabled with a reason", async () => {
  // The 4 px anchoring itself is measured by the browser walk; here the prop it relies on.
  assert.ok(settings.ROW_MENU_SIDE_OFFSET <= 4);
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
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  try {
    await until(() => rows().length === 4, "four rows");
    const texts = async (name) => {
      const items = await openMenu(name);
      const found = items.map(itemText);
      await act(async () =>
        document.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        ),
      );
      await settle();
      return found;
    };
    assert.deepEqual(await texts("Active Ann"), [
      "View folders owned…",
      "Change role…",
      "Suspend…",
      "Sign out and revoke keys…",
    ]);
    assert.deepEqual(await texts("Invited Ivo"), [
      "View folders owned…",
      "Change role…",
      "Suspend…",
      "Sign out and revoke keys…",
      "Copy invitation",
      "Resend invitation",
      "Revoke invitation…",
    ]);
    assert.deepEqual(await texts("Gone Gus"), [
      "View folders owned…",
      "Change role…",
      "Reactivate…",
      "Sign out and revoke keys…",
      "Hand over folders…",
    ]);
    const items = await openMenu("Group Gia");
    const role = items.find((item) => itemText(item).startsWith("Change role"));
    assert.equal(role.getAttribute("aria-disabled"), "true");
    assert.match(itemText(role), /Managed in the company directory/);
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
    assert.match(cell("Priya", "role"), /^Employee/);
    const items = await openMenu("Priya Raman");
    await click(items.find((item) => itemText(item) === "Change role…"));
    await until(
      () =>
        document.body.textContent.includes(
          "Make Priya Raman an administrator?",
        ),
      "the confirmation",
    );
    await until(
      () =>
        !document.querySelector('[data-slot="dialog-shell-primary"]')?.disabled,
      "the fresh read",
    );
    await click(document.querySelector('[data-slot="dialog-shell-primary"]'));
    await until(
      () => /^Administrator/.test(cell("Priya", "role")),
      "the Role column",
    );
    assert.match(cell("Priya", "role"), /Granted in Atlas/);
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
        ["Ann", "Bo", "Cy"].every((n) => /Suspended/.test(cell(n, "status"))),
      "three suspended rows",
    );
    assert.doesNotMatch(cell("Di", "status"), /Suspended/);
    const posts = scripted.calls.filter(
      (c) => c.key === "POST /api/v1/admin/bulk/suspension",
    );
    assert.equal(posts.length, 1);
    const sent = JSON.parse(posts[0].body);
    assert.equal(sent.reason, "Left the team");
    assert.equal(sent.people.length, 3);
    assert.equal(document.querySelector('[data-slot="admin-bulk-bar"]'), null);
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
    let items = await openMenu("Quiet Quin");
    await click(items.find((item) => itemText(item) === "View folders owned…"));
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
    items = await openMenu("Gone Gus");
    await click(items.find((item) => itemText(item) === "Hand over folders…"));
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

test("Your own row offers Change role only; removing your own role warns and refreshes the session", async () => {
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
    assert.equal(byLabel("Actions for Me Myself"), null);
    assert.equal(byLabel("Select Me Myself"), null);
    const button = byLabel("Your role");
    button.focus();
    await act(async () =>
      button.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    await settle();
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    assert.deepEqual(items.map(itemText), ["Change role…"]);
    await click(items[0]);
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
        !document.querySelector('[data-slot="dialog-shell-primary"]')?.disabled,
      "the fresh read",
    );
    await click(document.querySelector('[data-slot="dialog-shell-primary"]'));
    await until(() => refreshed === 1, "the session refresh");
    assert.match(cell("Me Myself", "role"), /^Employee/);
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
    const open = async (label, itemName) => {
      const items = await openMenu(label);
      await click(items.find((item) => itemText(item) === itemName));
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
    // The first Sam Twin row (the suspended one) is the one with a menu to reach by label.
    const sam = rows().find(
      (r) => r.dataset.status === "suspended" && /Sam Twin/.test(r.textContent),
    );
    sam.querySelector('[aria-haspopup="menu"]').focus();
    await act(async () =>
      sam
        .querySelector('[aria-haspopup="menu"]')
        .dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        ),
    );
    await settle();
    await click(
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (item) => itemText(item) === "View folders owned…",
      ),
    );
    await until(() => notice(), "the same-name notice");
    assert.match(
      notice().textContent,
      /More than one person is named Sam Twin/,
    );
    await close();
    await open("Solo Sue", "View folders owned…");
    assert.equal(notice(), null);
    await close();
  } finally {
    await view.unmount();
  }
});

test("The table sits in a @container, so its narrow-width column rules apply; Name, Role, Status and Actions never hide", async () => {
  const person = adminUser({ displayName: "Wide Wanda" });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([person])),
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
      "a container ancestor makes the @max-* classes apply",
    );
    const cell = (column) =>
      rows()[0].querySelector(`[data-column="${column}"]`);
    for (const column of ["directory", "last-sign-in", "sessions", "keys"])
      assert.match(
        cell(column).className,
        /@max-(2xl|\[44rem\]):hidden/,
        `${column} hides in a narrow table`,
      );
    for (const column of ["name", "role", "status"])
      assert.doesNotMatch(cell(column).className, /hidden/);
    assert.ok(rows()[0].querySelector('[aria-haspopup="menu"]'));
    // Last sign-in is short with the full time in the title; the counts are right-aligned numbers.
    assert.match(
      cell("last-sign-in").textContent,
      /^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/,
    );
    assert.match(
      cell("last-sign-in").querySelector("[title]").title,
      /\d{4}.*\d:\d{2}/,
    );
    assert.match(cell("sessions").className, /text-right/);
    assert.match(cell("keys").className, /text-right/);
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
