/**
 * DG-397 B3 in a browser DOM (jsdom): email invitations on a personal sign-in deployment. The
 * strict parsers, the client's three calls (CSRF on the writes), the invite dialog's email field
 * (it replaces the directory search) with its refusals in plain words, and the Users tab's list
 * of open invitations with its revoke action. Scripted fetch; nothing is written anywhere.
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
const {
  CSRF,
  errorBody,
  managedValidator,
  page,
  respond,
  scriptedFetch,
  uuid,
} = await import("./helpers/managed-ui-fixtures.mjs");
const { adminUser } = await import("./helpers/settings-ui-shapes.mjs");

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
const csrf = () => respond(200, { token: CSRF });
const METHODS = { google: true, passkey: true };
const withMethods = (methods, element) =>
  h(settings.SignInMethodsProvider, { value: methods }, element);
const invitationOf = (overrides = {}) => ({
  id: uuid(),
  email: "new.person@example.com",
  invitedBy: uuid(9001),
  invitedByName: "Dana Example",
  invitedAt: "2026-11-30T10:00:00Z",
  ...overrides,
});
const emailField = () =>
  document.querySelector('[data-slot="admin-invite-email"]');
const primary = () =>
  document.querySelector('[data-slot="dialog-shell-primary"]');
const alertText = () =>
  document.querySelector('[data-slot="admin-command-error"]')?.textContent ??
  "";
const script = (routes) => {
  const scripted = scriptedFetch(routes);
  const client = settings.createManagedClient(scripted.fetcher);
  settings.configureManaged({ client });
  return { ...scripted, client };
};

after(() => window.close());

test("the parsers accept exactly the contract's EmailInvitation and page, and refuse anything else", () => {
  const valid = managedValidator("EmailInvitation");
  const item = invitationOf();
  assert.equal(valid(item), true, JSON.stringify(valid.errors));
  assert.deepEqual(settings.adminGuards.parseEmailInvitation(item), item);
  const nameless = invitationOf({ invitedByName: null });
  assert.equal(valid(nameless), true);
  assert.deepEqual(
    settings.adminGuards.parseEmailInvitation(nameless),
    nameless,
  );
  assert.deepEqual(
    settings.adminGuards.parseEmailInvitationPage({ items: [item] }),
    { items: [item] },
  );
  for (const bad of [
    { ...item, extra: 1 },
    { ...item, email: "x@" },
    { ...item, id: "not-a-uuid" },
    { ...item, invitedAt: "yesterday" },
    { ...item, invitedByName: undefined },
  ])
    assert.throws(
      () => settings.adminGuards.parseEmailInvitation(bad),
      /Unexpected managed response/,
    );
  assert.throws(
    () => settings.adminGuards.parseEmailInvitationPage({ items: [], next: 1 }),
    /Unexpected managed response/,
  );
  assert.throws(
    () => settings.adminGuards.parseEmailInvitationPage({ items: [{}] }),
    /Unexpected managed response/,
  );
});

// DG-398 (contract 1.36.0): the create answer names how the sign-in link went out and, unless
// Atlas emailed it, the link to copy.
test("the create answer's parser reads exactly the contract's EmailInvitationCreated", async () => {
  const valid = managedValidator("EmailInvitationCreated");
  const item = invitationOf();
  const link = `https://atlas.example.test/sign-in#invitation=${item.id}.${"A".repeat(43)}`;
  for (const created of [
    { ...item, delivery: "sent" },
    { ...item, delivery: "copy-link", link },
    { ...item, delivery: "not-sent", link },
  ]) {
    assert.equal(valid(created), true, JSON.stringify(valid.errors));
    assert.deepEqual(
      settings.adminGuards.parseEmailInvitationCreated(created),
      created,
    );
  }
  // The older answer (no delivery) still reads; the contract now requires it.
  assert.equal(valid(item), false);
  assert.deepEqual(
    settings.adminGuards.parseEmailInvitationCreated(item),
    item,
  );
  for (const bad of [
    { ...item, delivery: "mailed" },
    { ...item, delivery: "copy-link", link: "javascript:alert(1)" },
    { ...item, delivery: "copy-link", link: 7 },
    { ...item, delivery: "sent", extra: 1 },
  ])
    assert.throws(
      () => settings.adminGuards.parseEmailInvitationCreated(bad),
      /Unexpected managed response/,
      JSON.stringify(bad),
    );
  const created = { ...item, delivery: "copy-link", link };
  const scripted = script({
    "GET /api/auth/csrf": csrf,
    "POST /api/v1/admin/email-invitations": () => respond(201, created),
  });
  assert.deepEqual(await scripted.client.inviteEmail(item.email), created);
});

test("the client lists, creates and cancels; both writes carry the CSRF token, none an If-Match", async () => {
  const item = invitationOf();
  const scripted = script({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/email-invitations": () =>
      respond(200, { items: [item] }),
    "POST /api/v1/admin/email-invitations": () => respond(201, item),
    [`DELETE /api/v1/admin/email-invitations/${item.id}`]: () =>
      respond(200, item),
  });
  const client = scripted.client;
  assert.deepEqual((await client.listEmailInvitations()).items, [item]);
  assert.deepEqual(await client.inviteEmail(item.email), item);
  assert.deepEqual(await client.cancelEmailInvitation(item.id), item);
  const call = (key) => scripted.calls.find((c) => c.key === key);
  const post = call("POST /api/v1/admin/email-invitations");
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("If-Match"), null);
  assert.deepEqual(JSON.parse(post.body), { email: item.email });
  const del = call(`DELETE /api/v1/admin/email-invitations/${item.id}`);
  assert.equal(del.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(del.headers.get("If-Match"), null);
  assert.equal(del.body, null);
  assert.equal(
    call("GET /api/v1/admin/email-invitations").headers.get("X-CSRF-Token"),
    null,
  );
});

test("the email shape check and the refusal sentences", async () => {
  for (const good of ["a@b.co", " Name.Last+tag@example.com "])
    assert.equal(settings.emailAddressError(good), null, good);
  for (const bad of [
    "",
    "name",
    "name@",
    "@example.com",
    "a b@example.com",
    "a@b",
    `${"a".repeat(250)}@b.co`,
  ])
    assert.equal(
      settings.emailAddressError(bad),
      settings.INVITE_LABELS.emailInvalid,
      bad,
    );
  const refusal = async (status, code) => {
    const { client } = script({
      "GET /api/auth/csrf": csrf,
      "POST /api/v1/admin/email-invitations": () =>
        respond(status, errorBody(code)),
    });
    try {
      await client.inviteEmail("a@b.co");
    } catch (error) {
      return settings.emailInviteRefusalMessage(error);
    }
    assert.fail("not refused");
  };
  assert.equal(
    await refusal(409, "conflict"),
    settings.INVITE_LABELS.emailDuplicate,
  );
  assert.equal(
    await refusal(400, "invalid-input"),
    settings.INVITE_LABELS.emailRefused,
  );
  assert.equal(
    await refusal(404, "not-found"),
    settings.INVITE_LABELS.emailNotAdministrator,
  );
  assert.equal(
    await refusal(503, "service-unavailable"),
    settings.INVITE_LABELS.emailInviteUnavailable,
  );
  // DG-399 B2 (contract 1.48.0): single sign-on without Google takes no email invitation.
  assert.equal(
    await refusal(409, "email-invitations-off"),
    settings.INVITE_LABELS.emailInvitationsOff,
  );
});

test("Invite on a personal sign-in: an email field replaces the people search; one Invite action; refusals in plain words; success closes", async () => {
  const made = invitationOf({ email: "ok@example.com" });
  let answer = () => respond(409, errorBody("conflict"));
  const scripted = script({
    "GET /api/auth/csrf": csrf,
    "POST /api/v1/admin/email-invitations": () => answer(),
  });
  const opened = [];
  const created = [];
  const view = await mount(
    withMethods(
      METHODS,
      h(settings.InviteDialog, {
        open: true,
        onOpenChange: (next) => opened.push(next),
        onInvited() {},
        onEmailInvited: (item) => created.push(item),
      }),
    ),
  );
  try {
    assert.equal(
      document.querySelector('[data-slot="admin-invite-search"]'),
      null,
    );
    assert.ok(emailField());
    assert.equal(
      document.querySelectorAll('[data-slot="dialog-shell-primary"]').length,
      1,
    );
    assert.equal(primary().textContent.trim(), "Invite");
    assert.equal(primary().disabled, true, "no address, nothing to send");
    await type(emailField(), "not an address");
    await click(primary());
    assert.equal(alertText(), settings.INVITE_LABELS.emailInvalid);
    assert.equal(
      scripted.calls.filter((c) => c.key.startsWith("POST")).length,
      0,
    );
    await type(emailField(), "dup@example.com");
    await click(primary());
    await until(
      () => alertText() === settings.INVITE_LABELS.emailDuplicate,
      "duplicate refusal",
    );
    answer = () => respond(503, errorBody("service-unavailable"));
    await click(primary());
    await until(
      () => alertText() === settings.INVITE_LABELS.emailInviteUnavailable,
      "503 refusal",
    );
    answer = () => respond(404, errorBody("not-found"));
    await click(primary());
    await until(
      () => alertText() === settings.INVITE_LABELS.emailNotAdministrator,
      "404 refusal",
    );
    answer = () => respond(201, made);
    await type(emailField(), "ok@example.com");
    await click(primary());
    await until(() => created.length === 1, "the invitation");
    assert.deepEqual(created, [made]);
    assert.equal(opened.at(-1), false);
  } finally {
    await view.unmount();
  }
});

test("Invite with personal sign-in: a link Atlas did not email stays in the dialog with Copy link; an emailed one closes with the toast (DG-398)", async () => {
  const LINK = `http://localhost/sign-in#invitation=${uuid()}.${"t".repeat(43)}`;
  let answer;
  script({
    "GET /api/auth/csrf": csrf,
    "POST /api/v1/admin/email-invitations": () => answer(),
  });
  const copied = [];
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => void copied.push(text) },
  });
  const run = async (body) => {
    answer = () =>
      respond(201, invitationOf({ email: "ok@example.com", ...body }));
    const opened = [];
    const created = [];
    const view = await mount(
      withMethods(
        METHODS,
        h(settings.InviteDialog, {
          open: true,
          onOpenChange: (next) => opened.push(next),
          onInvited() {},
          onEmailInvited: (item) => created.push(item),
        }),
      ),
    );
    await type(emailField(), "ok@example.com");
    await click(primary());
    await until(() => created.length === 1, "the invitation");
    await settle();
    return { opened, view };
  };
  try {
    for (const [delivery, sentence] of [
      ["copy-link", settings.INVITE_LABELS.linkNoMail],
      ["not-sent", settings.INVITE_LABELS.linkNotSent],
    ]) {
      const { opened, view } = await run({ delivery, link: LINK });
      try {
        // Not closed, no "invited" toast: the dialog shows the link to pass on.
        assert.deepEqual(opened, [], delivery);
        const field = document.querySelector('[data-slot="admin-invite-link"]');
        assert.ok(field, `${delivery}: the link field`);
        assert.equal(field.value, LINK);
        assert.equal(field.readOnly, true);
        const text = document.body.textContent;
        assert.ok(text.includes(sentence), delivery);
        assert.ok(text.includes("It works once"), delivery);
        // DG-399 B2: the link is shown only this once (Atlas keeps only its hash).
        assert.equal(
          settings.INVITE_LABELS.linkOnce,
          "This link is shown only this once. Atlas does not keep it in readable form.",
        );
        const once = document.querySelector(
          '[data-slot="admin-invite-link-once"]',
        );
        assert.equal(once?.textContent, settings.INVITE_LABELS.linkOnce);
        assert.equal(field.getAttribute("aria-describedby"), once.id);
        assert.ok(text.includes("ok@example.com is invited"), delivery);
        assert.equal(
          emailField(),
          null,
          `${delivery}: the address field is gone`,
        );
        const copy = [...document.querySelectorAll("button")].find(
          (button) => button.textContent.trim() === "Copy link",
        );
        assert.ok(copy, `${delivery}: Copy link`);
        await click(copy);
        await until(() => copied.length > 0, "the copy");
        assert.deepEqual(copied.splice(0), [LINK]);
        const done = document.querySelector('[data-slot="dialog-shell-close"]');
        assert.equal(done.textContent.trim(), "Done");
      } finally {
        await view.unmount();
      }
    }
    // Emailed: today's behaviour, the toast and the dialog closes, no link anywhere.
    for (const body of [{ delivery: "sent" }, { delivery: "not-sent" }, {}]) {
      const { opened, view } = await run(body);
      try {
        assert.equal(opened.at(-1), false, JSON.stringify(body));
        assert.equal(
          document.querySelector('[data-slot="admin-invite-link"]'),
          null,
        );
      } finally {
        await view.unmount();
      }
    }
  } finally {
    delete globalThis.navigator.clipboard;
  }
});

test("Invite with personal sign-in: the words say the person joins from the invitation link, and with Google only where Google is on (DG-398)", async () => {
  script({ "GET /api/auth/csrf": csrf });
  for (const google of [true, false]) {
    const view = await mount(
      withMethods(
        { google, passkey: true },
        h(settings.InviteDialog, {
          open: true,
          onOpenChange() {},
          onInvited() {},
        }),
      ),
    );
    try {
      const text = document.body.textContent;
      assert.ok(
        text.includes(settings.INVITE_LABELS.emailDescription(google)),
        `google ${google}`,
      );
      assert.ok(
        text.includes(settings.INVITE_LABELS.emailHint(google)),
        `google ${google}`,
      );
      assert.ok(
        text.includes("They join from the invitation link"),
        `google ${google}`,
      );
      assert.equal(text.includes("Google"), google, `google ${google}`);
      // The old words: Google only, and no email from Atlas.
      assert.ok(!text.includes("Enter the Google email address"));
      assert.ok(!text.includes("Atlas sends no email"));
      assert.ok(!text.includes("They must sign in with a Google account"));
    } finally {
      await view.unmount();
    }
  }
});

// DG-399 B2: the dialog can be closed by its parent, or unmounted, while the invitation request
// is in flight. When the answer then carries a link to pass on, nobody can see it any more, and
// it cannot be shown again: the answer ends in an error toast naming that, never "invited".
test("Invite with personal sign-in: a link answer that arrives after the dialog closed or unmounted is an error toast, not the invited toast (DG-399)", async () => {
  const LINK = `http://localhost/sign-in#invitation=${uuid()}.${"t".repeat(43)}`;
  const toasts = [];
  const { success, error } = settings.toast;
  settings.toast.success = (message) => void toasts.push(["success", message]);
  settings.toast.error = (message) => void toasts.push(["error", message]);
  let release;
  script({
    "GET /api/auth/csrf": csrf,
    "POST /api/v1/admin/email-invitations": () =>
      new Promise((resolve) => {
        release = (body) =>
          resolve(
            respond(201, invitationOf({ email: "ok@example.com", ...body })),
          );
      }),
  });
  const dialog = (open, created) =>
    withMethods(
      METHODS,
      h(settings.InviteDialog, {
        open,
        onOpenChange() {},
        onInvited() {},
        onEmailInvited: (item) => created.push(item),
      }),
    );
  try {
    for (const ending of ["closed", "unmounted"])
      for (const delivery of ["copy-link", "not-sent"]) {
        const what = `${ending}, ${delivery}`;
        toasts.length = 0;
        release = undefined;
        const created = [];
        const host = document.createElement("div");
        document.body.append(host);
        const reactRoot = createRoot(host);
        await act(async () => reactRoot.render(dialog(true, created)));
        await settle();
        await type(emailField(), "ok@example.com");
        await click(primary());
        await until(() => typeof release === "function", "the request");
        if (ending === "closed")
          await act(async () => reactRoot.render(dialog(false, created)));
        else await act(async () => reactRoot.unmount());
        await act(async () => release({ delivery, link: LINK }));
        await until(() => toasts.length > 0, `${what}: a toast`);
        await settle();
        assert.deepEqual(
          toasts,
          [["error", settings.INVITE_LABELS.linkLost("ok@example.com")]],
          what,
        );
        // The parent still learns of the invitation, so its list shows it.
        assert.equal(created.length, 1, what);
        if (ending === "closed") {
          // Opened again, the dialog starts afresh: no stale link view.
          await act(async () => reactRoot.render(dialog(true, created)));
          await settle();
          assert.equal(
            document.querySelector('[data-slot="admin-invite-link"]'),
            null,
            what,
          );
          assert.ok(emailField(), what);
          await act(async () => reactRoot.unmount());
        }
        host.remove();
      }
    // Still open: the link view, and no toast at all.
    toasts.length = 0;
    release = undefined;
    const created = [];
    const view = await mount(dialog(true, created));
    try {
      await type(emailField(), "ok@example.com");
      await click(primary());
      await until(() => typeof release === "function", "the request");
      await act(async () => release({ delivery: "copy-link", link: LINK }));
      await until(
        () => document.querySelector('[data-slot="admin-invite-link"]'),
        "the link view",
      );
      assert.deepEqual(toasts, []);
    } finally {
      await view.unmount();
    }
  } finally {
    settings.toast.success = success;
    settings.toast.error = error;
  }
});

// DG-399 B2 (contract 1.48.0): with single sign-on, directory groups decide who gets in and
// there is no invitation link. Without Google the dialog only explains; with Google an email
// invitation still lets someone in by signing in with Google, so the field stays, with words
// that promise no link.
test("Invite with single sign-on: the dialog says directory groups decide access and promises no invitation link (DG-399)", async () => {
  const scripted = script({ "GET /api/auth/csrf": csrf });
  for (const google of [false, true]) {
    const view = await mount(
      withMethods(
        { google, passkey: true, passwordReset: false, sso: "oidc" },
        h(settings.InviteDialog, {
          open: true,
          onOpenChange() {},
          onInvited() {},
        }),
      ),
    );
    try {
      const text = document.body.textContent;
      const what = `google ${google}`;
      assert.ok(text.includes("single sign-on"), what);
      assert.ok(text.includes("directory groups decide"), what);
      assert.ok(!text.includes("invitation link"), what);
      assert.ok(!text.includes("Copy link"), what);
      assert.equal(
        document.querySelector('[data-slot="admin-invite-search"]'),
        null,
        what,
      );
      if (google) {
        assert.ok(
          text.includes(settings.INVITE_LABELS.ssoGoogleDescription),
          what,
        );
        assert.ok(text.includes(settings.INVITE_LABELS.ssoGoogleHint), what);
        assert.ok(emailField(), what);
        assert.equal(primary().textContent.trim(), "Invite", what);
      } else {
        assert.ok(text.includes(settings.INVITE_LABELS.ssoDescription), what);
        // No email invitation offered: no field, no Invite action, only Done.
        assert.equal(emailField(), null, what);
        assert.equal(primary(), null, what);
        const done = document.querySelector('[data-slot="dialog-shell-close"]');
        assert.equal(done?.textContent.trim(), "Done", what);
      }
    } finally {
      await view.unmount();
    }
  }
  assert.equal(
    scripted.calls.filter((c) => c.key.startsWith("POST")).length,
    0,
  );
});

test("Invite without personal sign-in keeps the directory search and has no email field", async () => {
  script({ "GET /api/auth/csrf": csrf });
  const view = await mount(
    withMethods(
      null,
      h(settings.InviteDialog, {
        open: true,
        onOpenChange() {},
        onInvited() {},
      }),
    ),
  );
  try {
    assert.ok(document.querySelector('[data-slot="admin-invite-search"]'));
    assert.equal(emailField(), null);
    // Organization sign-in keeps its own words.
    assert.ok(
      document.body.textContent.includes(settings.INVITE_LABELS.description),
    );
  } finally {
    await view.unmount();
  }
});

test("Users tab: open email invitations are listed; revoke asks, calls the server, and the row leaves the list; nothing on another deployment", async () => {
  const keep = invitationOf({ email: "keep@example.com" });
  const gone = invitationOf({ email: "gone@example.com", invitedByName: null });
  let open = [keep, gone];
  let listed = 0;
  const routes = {
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([adminUser({ displayName: "Active Ann" })])),
    "GET /api/v1/admin/email-invitations": () => {
      listed += 1;
      return respond(200, { items: open });
    },
    [`DELETE /api/v1/admin/email-invitations/${gone.id}`]: () => {
      open = open.filter((item) => item !== gone);
      return respond(200, gone);
    },
  };
  script(routes);
  const view = await mount(
    withMethods(
      METHODS,
      h(settings.AdminUsersTab, { selfId: null, paused: false }),
    ),
  );
  try {
    const items = () => [
      ...document.querySelectorAll('[data-slot="admin-email-invitation"]'),
    ];
    await until(() => items().length === 2, "both open invitations");
    assert.match(items()[0].textContent, /keep@example\.com/);
    assert.match(items()[1].textContent, /gone@example\.com/);
    assert.match(items()[1].textContent, /^gone@example\.comInvited on /);
    const revoke = items()[1].querySelector(
      '[aria-label="Revoke invitation…"]',
    );
    await click(revoke);
    await until(() => primary(), "the confirmation");
    assert.equal(primary().textContent.trim(), "Revoke invitation");
    await click(primary());
    await until(() => items().length === 1, "the list without the revoked one");
    assert.match(items()[0].textContent, /keep@example\.com/);
    assert.ok(listed >= 2, "the list was read again");
  } finally {
    await view.unmount();
  }
  // Another deployment: the list is never asked for.
  const other = script({
    "GET /api/auth/csrf": csrf,
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([adminUser({ displayName: "Active Ann" })])),
  });
  const plain = await mount(
    withMethods(
      null,
      h(settings.AdminUsersTab, { selfId: null, paused: false }),
    ),
  );
  try {
    await until(
      () => document.querySelector('[data-slot="admin-user"]'),
      "the table",
    );
    assert.equal(
      document.querySelector('[data-slot="admin-email-invitations"]'),
      null,
    );
    assert.equal(
      other.calls.some((c) => c.key.includes("email-invitations")),
      false,
    );
  } finally {
    await plain.unmount();
  }
});
