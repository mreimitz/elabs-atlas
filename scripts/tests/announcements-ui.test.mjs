/**
 * DG-312 — Settings → Administration → Announcements in a DOM:
 *
 * - the tab is an Administration tab, under its label, for administrators only;
 * - the client: request paths, methods, CSRF, `Idempotency-Key` on the send only, a body of
 *   exactly `{subject, text, releaseVersion}` (no address, no person), no body on retry;
 * - the send key: kept with the draft in sessionStorage and reused for the same draft after a
 *   reload, a new one for another draft;
 * - the composer: the sandboxed preview, Send me a test and its outcomes (sent with the tests
 *   left, the server's sentences, Sign in again), Send to everyone… with the recipient count
 *   and the untested warning, the draft cleared and the list reloaded after a send;
 * - the sent announcements: the sender's avatar, status, what failed and Retry for its sender
 *   only; the notice and disabled actions where email is not available.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of [
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLButtonElement",
  // Radix's checkbox dispatches a DOM event on a DOM element.
  "Event",
  "HTMLFormElement",
  "HTMLIFrameElement",
  "HTMLSelectElement",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
  "Element",
  "Node",
  "MutationObserver",
  "DOMRect",
  "NodeFilter",
  "CustomEvent",
])
  globalThis[name] = window[name];
// Every other DOM interface Radix and React reach for (DocumentFragment, …), without
// replacing what Node already has.
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const an = (
  await runnerImport(`${root}/scripts/tests/helpers/announcements-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { createElement: h, act } = await import("react");
const { managedSession } = await import("./helpers/managed-ui-fixtures.mjs");
const { createRoot } = await import("react-dom/client");

function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(element));
  return {
    host,
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  });

function type(field, value) {
  const proto =
    field.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, "value").set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

const click = (element) => act(() => element.click());

function button(scope, name) {
  const found = [...scope.querySelectorAll("button")].find(
    (b) => b.textContent.trim() === name,
  );
  assert.ok(found, `no button "${name}"`);
  return found;
}

/** An in-memory sessionStorage, shared by the mounts of one test like a tab's reloads. */
function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

const SELF = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const OTHER = "1c9f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31";
const KEY_A = "2d0a7c1e-3a52-4d7e-9c41-5f2a7d9e1b32";
const KEY_B = "3e1b8c1e-3a52-4d7e-9c41-5f2a7d9e1b33";

function announcement(overrides = {}) {
  return {
    id: "4f2c9d1e-3a52-4d7e-9c41-5f2a7d9e1b34",
    subject: "Atlas 1.261103 is out",
    releaseVersion: null,
    sender: { id: SELF, displayName: "Dana Example" },
    mine: true,
    createdAt: "2026-11-03T09:00:00.000Z",
    sentAt: "2026-11-03T09:00:05.000Z",
    recipients: 214,
    status: "sent",
    batches: 3,
    sentPeople: 214,
    failedBatches: 0,
    failedPeople: 0,
    uncertainPeople: 0,
    failureReason: null,
    ...overrides,
  };
}

function overview(overrides = {}) {
  return {
    recipients: 214,
    email: true,
    releases: [
      { version: "1.261103.090000", date: "2026-11-03", title: "Pictures" },
      { version: "1.261101.120000", date: "2026-11-01", title: "Feedback" },
    ],
    announcements: [],
    ...overrides,
  };
}

/** A recording fake of the announcements client. */
function fakeClient(overrides = {}) {
  const calls = [];
  const client = {
    overview: async () => {
      calls.push({ name: "overview" });
      return overview();
    },
    preview: async (draft) => {
      calls.push({ name: "preview", draft });
      return {
        subject: draft.subject,
        html: `<!doctype html><p>${draft.subject}</p>`,
        recipients: 214,
        tested: false,
        releaseDetail: null,
      };
    },
    test: async (draft) => {
      calls.push({ name: "test", draft });
      return { status: "sent", reason: null, tested: true, remaining: 9 };
    },
    send: async (draft, key) => {
      calls.push({ name: "send", draft, key });
      return announcement({ subject: draft.subject });
    },
    retry: async (id) => {
      calls.push({ name: "retry", id });
      return announcement({ id });
    },
    ...Object.fromEntries(
      Object.entries(overrides).map(([name, fn]) => [
        name,
        async (...args) => {
          calls.push({ name, args });
          return fn(...args);
        },
      ]),
    ),
  };
  return { client, calls };
}

function tab(props) {
  return mount(
    h(an.AdminAnnouncementsTab, {
      selfId: SELF,
      debounceMs: 0,
      storage: memoryStorage(),
      ...props,
    }),
  );
}

async function compose(host, subject = "Atlas 1.261103 is out") {
  type(host.querySelector('input[name="subject"]'), subject);
  type(host.querySelector('textarea[name="text"]'), "Hello **everyone**.");
  await settle();
}

/** The open confirmation (portalled to the body). */
const dialog = () => document.querySelector('[role="alertdialog"]');

test("DG-312: Announcements is an Administration tab after Feedback, for administrators only", () => {
  const employee = managedSession();
  const administrator = {
    ...employee,
    deploymentRole: "platform-administrator",
  };
  assert.equal(an.SETTINGS_TAB_LABELS.announcements, "Announcements");
  const tabs = an.visibleTabs(administrator);
  assert.equal(tabs.indexOf("announcements"), tabs.indexOf("feedback") + 1);
  assert.ok(!an.visibleTabs(employee).includes("announcements"));
  assert.ok(!an.visibleTabs(null).includes("announcements"));
});

test("DG-312 labels: the confirmation counts people and warns about an untested draft", () => {
  const many = an.sendConfirmation(214, false);
  assert.equal(many.confirmLabel, "Send to 214 people");
  assert.equal(
    many.warning,
    "You haven't sent yourself a test of this version.",
  );
  assert.match(many.description, /214 people/);
  const one = an.sendConfirmation(1, true);
  assert.equal(one.confirmLabel, "Send to 1 person");
  assert.equal(one.warning, null);
  assert.equal(
    an.sendConfirmation(1234, true).confirmLabel,
    "Send to 1,234 people",
  );
  assert.deepEqual(
    ["sending", "sent", "partly-failed", "failed"].map((s) =>
      an.announcementStatus(s),
    ),
    [
      { label: "Sending", tone: "info" },
      { label: "Sent", tone: "success" },
      { label: "Partly failed", tone: "warning" },
      { label: "Failed", tone: "destructive" },
    ],
  );
});

test("DG-312 client: paths, CSRF, the key on the send only, a body of exactly the draft", async () => {
  const requests = [];
  let csrfRefused = false;
  const fetcher = async (path, init = {}) => {
    requests.push({ path, init });
    let status = 200;
    let body;
    if (path === "/api/auth/csrf")
      body = { token: (requests.length < 3 ? "a" : "b").repeat(43) };
    else if (!init.method) body = overview();
    else if (path.endsWith("/preview"))
      body = {
        subject: "S",
        html: "<p>S</p>",
        recipients: 214,
        tested: false,
        releaseDetail: null,
      };
    else if (path.endsWith("/test")) {
      // The first unsafe request meets an expired token once.
      if (!csrfRefused) {
        csrfRefused = true;
        status = 403;
        body = { error: "Forbidden.", code: "csrf-invalid", requestId: "r1" };
      } else
        body = { status: "sent", reason: null, tested: true, remaining: 9 };
    } else body = announcement();
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  const client = an.createAnnouncementsClient(fetcher);
  // Extra fields of a caller never leave the browser.
  const draft = {
    subject: "  S  ",
    text: "Hello",
    releaseVersion: "1.261103.090000",
    to: ["someone@example.test"],
    recipients: [OTHER],
  };
  const read = await client.overview();
  assert.equal(read.recipients, 214);
  assert.equal(requests[0].path, "/api/v1/admin/announcements");
  assert.equal(requests[0].init.method, undefined);
  assert.equal(requests[0].init.credentials, "same-origin");
  assert.equal(requests[0].init.cache, "no-store");

  await client.test(draft);
  const tests = requests.filter((r) => r.path.endsWith("/test"));
  assert.equal(tests.length, 2, "retried once after csrf-invalid");
  assert.equal(tests[0].init.headers["X-CSRF-Token"], "a".repeat(43));
  assert.equal(tests[1].init.headers["X-CSRF-Token"], "b".repeat(43));

  await client.preview(draft);
  await client.send(draft, KEY_A);
  await client.retry("4f2c9d1e-3a52-4d7e-9c41-5f2a7d9e1b34");
  const unsafe = requests.filter((r) => r.init.method === "POST");
  const by = (suffix) => unsafe.filter((r) => r.path.endsWith(suffix)).at(-1);
  const preview = by("/preview");
  const sent = unsafe.find((r) => r.path === "/api/v1/admin/announcements");
  const retry = by("/retry");
  for (const request of [preview, by("/test"), sent]) {
    assert.deepEqual(JSON.parse(request.init.body), {
      subject: "S",
      text: "Hello",
      releaseVersion: "1.261103.090000",
    });
    assert.equal(request.init.headers["Content-Type"], "application/json");
    assert.equal(request.init.headers["X-CSRF-Token"], "b".repeat(43));
  }
  assert.equal(sent.init.headers["Idempotency-Key"], KEY_A);
  for (const request of [preview, by("/test"), retry])
    assert.equal(request.init.headers["Idempotency-Key"], undefined);
  assert.equal(
    retry.path,
    "/api/v1/admin/announcements/4f2c9d1e-3a52-4d7e-9c41-5f2a7d9e1b34/retry",
  );
  assert.equal(retry.init.body, undefined);
  assert.equal(retry.init.headers["Content-Type"], undefined);
  assert.equal(retry.init.headers["X-CSRF-Token"], "b".repeat(43));
});

test("DG-312 send key: the same draft keeps its key across a reload, another draft gets a new one", () => {
  const storage = memoryStorage();
  const draft = { subject: "S", text: "Hello", releaseVersion: null };
  const first = an.sendKeyFor(null, draft, () => KEY_A);
  an.writeStoredComposer(storage, SELF, {
    ...draft,
    includeNotes: false,
    pending: first,
  });
  // Only this administrator's key holds it.
  assert.deepEqual(
    [...storage.map.keys()],
    [`atlas.announcement-draft.${SELF}`],
  );
  assert.equal(an.readStoredComposer(storage, OTHER), null);
  const reloaded = an.readStoredComposer(storage, SELF);
  assert.equal(reloaded.pending.key, KEY_A);
  // A reload sends the same draft (the subject's spaces do not matter) with the same key.
  assert.equal(
    an.sendKeyFor(reloaded.pending, { ...draft, subject: " S " }, () => KEY_B)
      .key,
    KEY_A,
  );
  // A changed draft is another announcement.
  assert.equal(
    an.sendKeyFor(reloaded.pending, { ...draft, text: "Hello!" }, () => KEY_B)
      .key,
    KEY_B,
  );
  assert.equal(
    an.sendKeyFor(
      reloaded.pending,
      { ...draft, releaseVersion: "1.261103.090000" },
      () => KEY_B,
    ).key,
    KEY_B,
  );
  an.clearStoredComposer(storage, SELF);
  assert.equal(storage.map.size, 0);
  // Broken storage is no draft, never a crash.
  storage.setItem(`atlas.announcement-draft.${SELF}`, "{not json");
  assert.equal(an.readStoredComposer(storage, SELF), null);
  const throwing = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
    removeItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(an.readStoredComposer(throwing, SELF), null);
  an.writeStoredComposer(throwing, SELF, {
    ...draft,
    includeNotes: false,
    pending: null,
  });
  an.clearStoredComposer(throwing, SELF);
});

test("DG-312 composer: the preview shows the server's email in a frame without scripts", async () => {
  const { client, calls } = fakeClient();
  const view = tab({ client });
  await settle();
  const section = view.host.querySelector(
    '[data-settings-section="announcement-preview"]',
  );
  assert.match(section.textContent, /Enter a subject and a message/);
  assert.equal(calls.filter((c) => c.name === "preview").length, 0);
  await compose(view.host);
  const frame = section.querySelector("iframe");
  assert.ok(frame, "the preview frame");
  assert.equal(frame.getAttribute("sandbox"), "");
  assert.equal(frame.getAttribute("title"), "Email preview");
  assert.match(frame.getAttribute("srcdoc"), /Atlas 1\.261103 is out/);
  // Release notes: off by default, the latest release picked, the picker off until ticked.
  assert.deepEqual(calls.findLast((c) => c.name === "preview").draft, {
    subject: "Atlas 1.261103 is out",
    text: "Hello **everyone**.",
    releaseVersion: null,
  });
  const picker = view.host.querySelector(
    '[data-slot="announcement-release-picker"]',
  );
  assert.ok(picker.disabled);
  assert.match(picker.textContent, /1\.261103\.090000/);
  click(view.host.querySelector('[role="checkbox"]'));
  await settle();
  assert.ok(!picker.disabled);
  assert.equal(
    calls.findLast((c) => c.name === "preview").draft.releaseVersion,
    "1.261103.090000",
  );
  view.unmount();
});

test("DG-312 composer: a refused preview says why, inline", async () => {
  const { client } = fakeClient({
    preview: () => {
      throw new an.ManagedApiError(
        400,
        "invalid-request",
        "This email is too long to send. Shorten the message or leave out the release notes.",
        "req-1",
      );
    },
  });
  const view = tab({ client });
  await settle();
  await compose(view.host);
  const error = view.host.querySelector(
    '[data-slot="announcement-preview-error"]',
  );
  assert.equal(error.getAttribute("role"), "alert");
  assert.equal(
    error.textContent,
    "This email is too long to send. Shorten the message or leave out the release notes.",
  );
  assert.ok(!view.host.querySelector("iframe"), "no preview frame");
  view.unmount();
});

test("DG-312 Send me a test: sent with the tests left; the server's sentences; Sign in again", async () => {
  const { client, calls } = fakeClient();
  const view = tab({ client });
  await settle();
  await compose(view.host);
  click(button(view.host, "Send me a test"));
  await settle();
  const result = view.host.querySelector(
    '[data-slot="announcement-test-result"]',
  );
  assert.equal(result.getAttribute("role"), "status");
  assert.equal(result.textContent, "Test sent to you9 tests left this hour");
  assert.deepEqual(calls.find((c) => c.name === "test").draft, {
    subject: "Atlas 1.261103 is out",
    text: "Hello **everyone**.",
    releaseVersion: null,
  });
  view.unmount();

  for (const [error, words] of [
    [
      new an.ManagedApiError(
        429,
        "capacity-exceeded",
        "Request limit was exceeded.",
        "r",
      ),
      "Request limit was exceeded.",
    ],
    [
      new an.ManagedApiError(
        503,
        "service-unavailable",
        "Email isn't available on this server.",
        "r",
      ),
      "Email isn't available on this server.",
    ],
  ]) {
    const refused = tab({
      client: fakeClient({
        test: () => {
          throw error;
        },
      }).client,
    });
    await settle();
    await compose(refused.host);
    click(button(refused.host, "Send me a test"));
    await settle();
    assert.equal(
      refused.host.querySelector('[data-slot="announcement-test-result"]')
        .textContent,
      words,
    );
    refused.unmount();
  }

  const signIn = tab({
    client: fakeClient({
      test: () => {
        throw new an.ManagedApiError(
          403,
          "directory-sign-in-required",
          "Sign in again.",
          "r",
        );
      },
    }).client,
  });
  await settle();
  await compose(signIn.host);
  click(button(signIn.host, "Send me a test"));
  await settle();
  const alert = signIn.host.querySelector('[data-slot="announcement-sign-in"]');
  assert.equal(alert.getAttribute("role"), "alert");
  assert.ok(button(alert, "Sign in again"));
  signIn.unmount();
});

test("DG-312 Send to everyone…: the count and the untested warning, then the send, cleared draft and list", async () => {
  let history = [];
  const { client, calls } = fakeClient({
    overview: () => overview({ announcements: history }),
    send: (draft) => {
      history = [announcement({ subject: draft.subject })];
      return history[0];
    },
  });
  const storage = memoryStorage();
  const view = tab({ client, storage, newKey: () => KEY_A });
  await settle();
  await compose(view.host);
  click(button(view.host, "Send to everyone…"));
  await settle();
  const open = dialog();
  assert.ok(open, "the confirmation is open");
  assert.match(open.textContent, /Send this announcement\?/);
  assert.ok(button(open, "Send to 214 people"));
  // The preview is hidden behind the dialog: it names what is about to go out.
  assert.equal(
    open.querySelector('[data-slot="announcement-confirm-summary"]')
      ?.textContent,
    "Atlas 1.261103 is out",
    "the subject, and no release-notes line without notes",
  );
  assert.match(
    open.querySelector('[data-slot="announcement-untested"]').textContent,
    /You haven't sent yourself a test of this version\./,
  );
  click(button(open, "Send to 214 people"));
  await settle();
  const send = calls.find((c) => c.name === "send");
  assert.equal(send.args[1], KEY_A);
  assert.deepEqual(send.args[0], {
    subject: "Atlas 1.261103 is out",
    text: "Hello **everyone**.",
    releaseVersion: null,
  });
  assert.ok(!dialog(), "the confirmation closed");
  assert.equal(storage.map.size, 0, "the draft and its key are gone");
  assert.equal(view.host.querySelector('input[name="subject"]').value, "");
  assert.equal(calls.filter((c) => c.name === "overview").length, 2);
  assert.equal(
    view.host.querySelectorAll('[data-slot="announcement-row"]').length,
    1,
  );
  view.unmount();
});

test("DG-312 under StrictMode (the dev server's mount twice) the tab still shows the test's answer", async () => {
  const { client } = fakeClient({
    test: () => {
      throw new an.ManagedApiError(
        503,
        "service-unavailable",
        "Email isn't available on this server.",
      );
    },
  });
  const { StrictMode } = await import("react");
  const view = mount(
    h(
      StrictMode,
      null,
      h(an.AdminAnnouncementsTab, {
        selfId: SELF,
        debounceMs: 0,
        storage: memoryStorage(),
        client,
      }),
    ),
  );
  await settle();
  await compose(view.host);
  click(button(view.host, "Send me a test"));
  await settle();
  const result = view.host.querySelector(
    '[data-slot="announcement-test-result"]',
  );
  assert.equal(result?.dataset.outcome, "problem", "an answer is shown");
  assert.match(result.textContent, /Email isn't available on this server\./);
  assert.ok(button(view.host, "Send me a test"), "no longer busy");
  view.unmount();
});

test("DG-312 Send to everyone…: the confirmation names the release notes that go with it", async () => {
  const { client } = fakeClient();
  const view = tab({ client });
  await settle();
  await compose(view.host, "Atlas with notes");
  click(view.host.querySelector('[role="checkbox"]'));
  await settle();
  click(button(view.host, "Send to everyone…"));
  await settle();
  const summary = dialog().querySelector(
    '[data-slot="announcement-confirm-summary"]',
  );
  assert.match(summary?.textContent ?? "", /^Atlas with notes/);
  assert.match(summary.textContent, /With the notes of 1\.261103\.090000$/);
  click(button(dialog(), "Cancel"));
  await settle();
  view.unmount();
});

test("DG-312 Send to everyone…: a send that lands after Settings closed still clears the draft and its key", async () => {
  let land;
  const { client } = fakeClient({
    send: (draft) =>
      new Promise((resolve) => {
        land = () => resolve(announcement({ subject: draft.subject }));
      }),
  });
  const storage = memoryStorage();
  const view = tab({ client, storage, newKey: () => KEY_A });
  await settle();
  await compose(view.host);
  click(button(view.host, "Send to everyone…"));
  await settle();
  click(button(dialog(), "Send to 214 people"));
  await settle();
  assert.equal(storage.map.size, 1, "the attempt is kept while it runs");
  view.unmount();
  land();
  await settle();
  assert.equal(storage.map.size, 0, "a reload must not send it again");
});

test("DG-312 Send to everyone…: a tested draft has no warning", async () => {
  const { client } = fakeClient();
  const view = tab({ client });
  try {
    await settle();
    await compose(view.host);
    click(button(view.host, "Send me a test"));
    await settle();
    click(button(view.host, "Send to everyone…"));
    await settle();
    assert.ok(button(dialog(), "Send to 214 people"));
    assert.ok(
      !dialog().querySelector('[data-slot="announcement-untested"]'),
      "a tested draft has no untested warning",
    );
    click(button(dialog(), "Cancel"));
    await settle();
    assert.ok(!dialog(), "Cancel closed the confirmation");
  } finally {
    view.unmount();
  }
});

test("DG-312 Send to everyone…: after a failed send, a reload sends again with the same key", async () => {
  const storage = memoryStorage();
  let fail = true;
  const { client, calls } = fakeClient({
    send: (draft) => {
      if (fail)
        throw new an.ManagedApiError(
          0,
          "network",
          "Atlas could not reach the server.",
        );
      return announcement({ subject: draft.subject });
    },
  });
  let keys = 0;
  const newKey = () => [KEY_A, KEY_B][keys++];
  const first = tab({ client, storage, newKey });
  await settle();
  await compose(first.host);
  click(button(first.host, "Send to everyone…"));
  await settle();
  click(button(dialog(), "Send to 214 people"));
  await settle();
  first.unmount();
  // The reload: the draft is back, and so is its key.
  fail = false;
  const second = tab({ client, storage, newKey });
  await settle();
  assert.equal(
    second.host.querySelector('input[name="subject"]').value,
    "Atlas 1.261103 is out",
  );
  click(button(second.host, "Send to everyone…"));
  await settle();
  click(button(dialog(), "Send to 214 people"));
  await settle();
  const sends = calls.filter((c) => c.name === "send");
  assert.deepEqual(
    sends.map((c) => c.args[1]),
    [KEY_A, KEY_A],
  );
  assert.equal(keys, 1, "no second key was made");
  second.unmount();
});

test("DG-312 sent announcements: avatar, status, what failed, and Retry for the sender only", async () => {
  const failed = announcement({
    id: "5a3d0e1e-3a52-4d7e-9c41-5f2a7d9e1b35",
    subject: "Maintenance tonight",
    status: "partly-failed",
    sentPeople: 120,
    failedBatches: 1,
    failedPeople: 90,
    uncertainPeople: 4,
    failureReason: "refused",
    releaseVersion: "1.261103.090000",
  });
  const othersFailed = announcement({
    id: "6b4e1f1e-3a52-4d7e-9c41-5f2a7d9e1b36",
    subject: "Their announcement",
    status: "failed",
    mine: false,
    sender: { id: OTHER, displayName: "Alex Admin" },
    failedBatches: 3,
    failedPeople: 214,
  });
  const fine = announcement();
  let rows = [failed, othersFailed, fine];
  const { client, calls } = fakeClient({
    overview: () => overview({ announcements: rows }),
    retry: (id) => {
      rows = rows.map((r) =>
        r.id === id ? { ...r, status: "sent", failedBatches: 0 } : r,
      );
      return rows[0];
    },
  });
  const view = tab({ client });
  await settle();
  const list = view.host.querySelector(
    '[data-settings-section="announcement-history"]',
  );
  const items = [...list.querySelectorAll('[data-slot="announcement-row"]')];
  assert.deepEqual(
    items.map((row) => row.dataset.status),
    ["partly-failed", "failed", "sent"],
  );
  for (const row of items)
    assert.ok(row.querySelector('[data-slot="person-avatar"]'), "an avatar");
  assert.match(items[1].textContent, /Alex Admin/);
  assert.match(items[0].textContent, /Partly failed/);
  assert.match(items[0].textContent, /214 people/);
  assert.match(items[0].textContent, /With the notes of 1\.261103\.090000/);
  assert.match(
    items[0].querySelector('[data-slot="announcement-failures"]').textContent,
    /1 batch failed \(90 people\)\. Microsoft refused the email\..*4 people may not have received it/,
  );
  // Retry: the sender's own failed announcement only.
  assert.deepEqual(
    items.map((row) =>
      Boolean(row.querySelector('[data-slot="announcement-retry"]')),
    ),
    [true, false, false],
  );
  assert.ok(items[1].querySelector('[data-slot="announcement-failures"]'));
  const retry = items[0].querySelector('[data-slot="announcement-retry"]');
  assert.equal(retry.textContent, "Retry the failed batches");
  assert.equal(
    retry.getAttribute("aria-label"),
    "Retry the failed batches of Maintenance tonight",
  );
  click(retry);
  await settle();
  assert.deepEqual(calls.find((c) => c.name === "retry").args, [
    "5a3d0e1e-3a52-4d7e-9c41-5f2a7d9e1b35",
  ]);
  assert.equal(calls.filter((c) => c.name === "overview").length, 2);
  assert.equal(
    list.querySelectorAll('[data-slot="announcement-retry"]').length,
    0,
  );
  assert.equal(an.mayRetry({ ...failed, mine: false }), false);
  assert.equal(an.mayRetry({ ...failed, failedBatches: 0 }), false);
  view.unmount();

  const empty = tab({ client: fakeClient().client });
  await settle();
  assert.match(
    empty.host.querySelector('[data-settings-section="announcement-history"]')
      .textContent,
    /No announcement has been sent yet\./,
  );
  empty.unmount();
});

test("DG-312/DG-494: without email on this server, a notice, no test, and no send: only Show on Home, once the switch is on", async () => {
  const { client, calls } = fakeClient({
    overview: () => overview({ email: false }),
  });
  const view = tab({ client });
  await settle();
  const notice = view.host.querySelector(
    '[data-slot="announcements-email-unavailable"]',
  );
  assert.match(notice.textContent, /Email isn't available on this server\./);
  await compose(view.host);
  assert.ok(button(view.host, "Send me a test").disabled);
  // DG-494: the send button is Show on Home…, off until the switch is on; the email send is gone.
  assert.ok(
    ![...view.host.querySelectorAll("button")].some(
      (b) => b.textContent.trim() === "Send to everyone…",
    ),
  );
  assert.ok(button(view.host, "Show on Home").disabled);
  // Writing and previewing still work.
  assert.ok(view.host.querySelector("iframe"));
  assert.equal(calls.filter((c) => c.name === "test").length, 0);
  view.unmount();
});

test("DG-312: a non-administrator's 404 shows the unavailable state", async () => {
  const view = tab({
    client: fakeClient({
      overview: () => {
        throw new an.ManagedApiError(404, "not-found", "Not found.");
      },
    }).client,
  });
  await settle();
  assert.ok(view.host.querySelector('[data-slot="admin-unavailable"]'));
  assert.ok(!view.host.querySelector('input[name="subject"]'), "no composer");
  view.unmount();
});

// ---------------------------------------------------------------------------------------------
// DG-494: "show on Home until" in the editor.

/** 1 December 2026, 10:00 in the browser's own time zone. */
const NOW = () => new Date(2026, 11, 1, 10, 0, 0);

const homeSwitch = (host) =>
  host.querySelector('[data-slot="announcement-home"] [role="switch"]');
const homeDate = (host) => host.querySelector('input[name="home-until"]');

test("DG-494 the day: end of the chosen day with the browser's offset, only today to 365 days ahead", () => {
  const until = an.homeUntilFor("2026-12-08", NOW());
  assert.match(until, /^2026-12-08T23:59:59[+-]\d\d:\d\d$/);
  assert.equal(Date.parse(until), new Date(2026, 11, 8, 23, 59, 59).getTime());
  assert.ok(an.homeUntilFor("2026-12-01", NOW()), "today is allowed");
  assert.equal(an.homeUntilFor("2026-11-30", NOW()), null, "yesterday");
  assert.deepEqual(an.homeDateLimits(NOW()), {
    min: "2026-12-01",
    max: "2027-12-01",
  });
  assert.ok(an.homeUntilFor("2027-12-01", NOW()));
  assert.equal(an.homeUntilFor("2027-12-02", NOW()), null, "past a year");
  assert.equal(an.homeUntilFor("2026-02-30", NOW()), null, "not a date");
  assert.equal(an.homeUntilFor("", NOW()), null);
  // Inside the server's 366 days.
  assert.ok(
    Date.parse(an.homeUntilFor("2027-12-01", NOW())) - NOW().getTime() <
      366 * 24 * 3600 * 1000,
  );
});

test("DG-494 the wire: the send carries homeUntil, the Home-only save has its own route and key, the mail routes never carry it", async () => {
  const requests = [];
  const homeUntil = "2026-12-08T23:59:59+01:00";
  const fetcher = async (path, init = {}) => {
    requests.push({ path, init });
    let body = { token: "a".repeat(43) };
    if (path.endsWith("/home"))
      body = {
        id: "4f2c9d1e-3a52-4d7e-9c41-5f2a7d9e1b34",
        subject: "S",
        homeUntil: "2026-12-08T22:59:59.000Z",
        createdAt: "2026-12-01T09:00:00.000Z",
      };
    else if (path.endsWith("/preview"))
      body = {
        subject: "S",
        html: "<p>S</p>",
        recipients: 214,
        tested: false,
        releaseDetail: null,
      };
    else if (path.endsWith("/test"))
      body = { status: "sent", reason: null, tested: true, remaining: 9 };
    else if (path === "/api/v1/admin/announcements") body = announcement();
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const client = an.createAnnouncementsClient(fetcher);
  const draft = {
    subject: "S",
    text: "Hello",
    releaseVersion: null,
    homeUntil,
  };
  await client.preview(draft);
  await client.test(draft);
  await client.send(draft, KEY_A);
  const saved = await client.saveHome(draft, KEY_B);
  const post = (suffix) =>
    requests.find((r) => r.init.method === "POST" && r.path.endsWith(suffix));
  assert.equal("homeUntil" in JSON.parse(post("/preview").init.body), false);
  assert.equal("homeUntil" in JSON.parse(post("/test").init.body), false);
  const sent = requests.find(
    (r) => r.init.method === "POST" && r.path === "/api/v1/admin/announcements",
  );
  assert.equal(JSON.parse(sent.init.body).homeUntil, homeUntil);
  const home = post("/home");
  assert.equal(home.path, "/api/v1/admin/announcements/home");
  assert.equal(home.init.headers["Idempotency-Key"], KEY_B);
  assert.deepEqual(JSON.parse(home.init.body), draft);
  assert.equal(saved.homeUntil, "2026-12-08T22:59:59.000Z");
});

test("DG-494 a new send key for a draft whose Home day changed, the same key when it did not", () => {
  const base = { subject: "S", text: "T", releaseVersion: null };
  const first = an.sendKeyFor(
    null,
    { ...base, homeUntil: "2026-12-08T23:59:59Z" },
    () => KEY_A,
  );
  assert.equal(first.key, KEY_A);
  const same = an.sendKeyFor(
    first,
    { ...base, homeUntil: "2026-12-08T23:59:59Z" },
    () => KEY_B,
  );
  assert.equal(same.key, KEY_A);
  const moved = an.sendKeyFor(
    first,
    { ...base, homeUntil: "2026-12-09T23:59:59Z" },
    () => KEY_B,
  );
  assert.equal(moved.key, KEY_B);
  const dropped = an.sendKeyFor(first, base, () => KEY_B);
  assert.equal(dropped.key, KEY_B);
});

test("DG-494 email on: the switch and a date are fields, the send carries the day and its confirmation says so", async () => {
  const { client, calls } = fakeClient();
  const view = tab({ client, now: NOW, newKey: () => KEY_A });
  await settle();
  await compose(view.host);
  assert.ok(homeSwitch(view.host), "the switch is offered");
  assert.equal(homeSwitch(view.host).getAttribute("aria-checked"), "false");
  assert.ok(homeDate(view.host).disabled, "the date waits for the switch");
  click(homeSwitch(view.host));
  await settle();
  assert.equal(homeSwitch(view.host).getAttribute("aria-checked"), "true");
  assert.equal(homeDate(view.host).value, "2026-12-08", "a week ahead");
  assert.equal(homeDate(view.host).min, "2026-12-01");
  assert.equal(homeDate(view.host).max, "2027-12-01");
  // The preview of the email never changes with the Home day.
  const previews = calls.filter((c) => c.name === "preview").length;
  type(homeDate(view.host), "2026-12-10");
  await settle();
  assert.equal(calls.filter((c) => c.name === "preview").length, previews);
  click(button(view.host, "Send to everyone…"));
  await settle();
  assert.match(
    dialog().textContent,
    /It also shows on Home until Dec 10, 2026\./,
  );
  click(button(dialog(), "Send to 214 people"));
  await settle();
  const send = calls.find((c) => c.name === "send");
  assert.match(send.draft.homeUntil, /^2026-12-10T23:59:59[+-]\d\d:\d\d$/);
  assert.equal(calls.filter((c) => c.name === "saveHome").length, 0);
  assert.equal(homeSwitch(view.host).getAttribute("aria-checked"), "false");
  view.unmount();
});

test("DG-494 email on, switch off: the send carries no day", async () => {
  const { client, calls } = fakeClient();
  const view = tab({ client, now: NOW, newKey: () => KEY_A });
  await settle();
  await compose(view.host);
  assert.ok(homeSwitch(view.host), "the switch is offered");
  assert.equal(homeSwitch(view.host).getAttribute("aria-checked"), "false");
  assert.ok(homeDate(view.host).disabled, "the date waits for the switch");
  click(button(view.host, "Send to everyone…"));
  await settle();
  assert.doesNotMatch(dialog().textContent, /Home/);
  click(button(dialog(), "Send to 214 people"));
  await settle();
  assert.equal(
    "homeUntil" in calls.find((c) => c.name === "send").draft,
    false,
  );
  view.unmount();
});

test("DG-494 email off: the switch is offered, and Show on Home saves for Home only, with no email call", async () => {
  const saved = [];
  const { client, calls } = fakeClient({
    overview: () => overview({ email: false }),
    saveHome: (draft, key) => {
      saved.push({ draft, key });
      return {
        id: "4f2c9d1e-3a52-4d7e-9c41-5f2a7d9e1b34",
        subject: draft.subject,
        homeUntil: "2026-12-08T22:59:59.000Z",
        createdAt: "2026-12-01T09:00:00.000Z",
      };
    },
  });
  const view = tab({ client, now: NOW, newKey: () => KEY_A });
  await settle();
  await compose(view.host);
  assert.ok(homeSwitch(view.host), "offered with email off");
  assert.ok(!homeSwitch(view.host).disabled);
  assert.ok(
    button(view.host, "Show on Home").disabled,
    "off until the switch is on",
  );
  assert.ok(button(view.host, "Send me a test").disabled);
  click(homeSwitch(view.host));
  await settle();
  assert.ok(!button(view.host, "Show on Home").disabled);
  click(button(view.host, "Show on Home"));
  await settle();
  assert.ok(!dialog(), "no confirmation: nothing is emailed");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].key, KEY_A);
  assert.match(saved[0].draft.homeUntil, /^2026-12-08T23:59:59[+-]\d\d:\d\d$/);
  assert.equal(
    calls.filter((c) => ["send", "test"].includes(c.name)).length,
    0,
  );
  assert.equal(view.host.querySelector('input[name="subject"]').value, "");
  assert.equal(homeSwitch(view.host).getAttribute("aria-checked"), "false");
  view.unmount();
});

test("DG-494 a day outside today to a year ahead is refused in the field and nothing is sent", async () => {
  const { client, calls } = fakeClient();
  const view = tab({ client, now: NOW });
  await settle();
  await compose(view.host);
  click(homeSwitch(view.host));
  await settle();
  type(homeDate(view.host), "2026-11-20");
  await settle();
  click(button(view.host, "Send to everyone…"));
  await settle();
  assert.ok(!dialog(), "no confirmation");
  assert.match(
    view.host.querySelector('[role="alert"]').textContent,
    /Choose a day from today to a year ahead\./,
  );
  assert.equal(calls.filter((c) => c.name === "send").length, 0);
  view.unmount();
});

test("DG-494 the chosen day is kept across a reload with the draft", async () => {
  const storage = memoryStorage();
  const { client } = fakeClient();
  const first = tab({ client, now: NOW, storage });
  await settle();
  await compose(first.host);
  click(homeSwitch(first.host));
  await settle();
  first.unmount();
  const stored = an.readStoredComposer(storage, SELF);
  assert.equal(stored.homeDate, "2026-12-08");
  const second = tab({ client: fakeClient().client, now: NOW, storage });
  await settle();
  assert.equal(homeSwitch(second.host).getAttribute("aria-checked"), "true");
  assert.equal(homeDate(second.host).value, "2026-12-08");
  second.unmount();
});
