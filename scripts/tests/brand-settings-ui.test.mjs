/**
 * DG-610: Settings → Administration → Public, the two brand settings.
 *
 * - the client: GET with its ETag, PUT of exactly both booleans with If-Match and the CSRF
 *   token, a stale tag as 412, a malformed answer refused;
 * - the tab: loading, saved, saving, load failure with Retry, save failure, a stale version
 *   (the stored values shown, nothing saved over them), 404, paused writes; where focus goes
 *   after a save, and the status region that is there before its text;
 * - the dialog: offered to administrators only, and no request for anyone else.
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

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/brand-settings-entry.ts`, {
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
    render: (next) => act(() => reactRoot.render(next)),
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

const L = ui.BRAND_SETTINGS_LABELS;
const URL_PATH = "/api/v1/admin/brand-settings";
const TOKEN = "t".repeat(43);
const off = { offBrandPublic: false, folderSystemsPublic: false };
const read = (values = off, etag = '"v1"') => ({
  settings: { ...off, ...values },
  etag,
});
const refusal = (status, code) =>
  new ui.ManagedApiError(status, code, `Refused with ${code}.`);
const next = (value) =>
  value instanceof Error ? Promise.reject(value) : Promise.resolve(value);

/** A client answering from queues; an entry may be an Error or a promise. */
function fakeClient({ reads = [read()], saves = [] } = {}) {
  const calls = [];
  return {
    calls,
    client: {
      read() {
        calls.push(["read"]);
        return next(reads.shift());
      },
      save(values, etag) {
        calls.push(["save", values, etag]);
        return next(saves.shift());
      },
    },
  };
}

async function tab(options) {
  const fake = fakeClient(options);
  const mounted = mount(h(ui.AdminBrandSettingsTab, { client: fake.client }));
  await settle();
  return { ...fake, ...mounted };
}

const switches = (host) => [...host.querySelectorAll('[role="switch"]')];
const checked = (host) =>
  switches(host).map((s) => s.getAttribute("aria-checked") === "true");
const saveButton = (host) =>
  host.querySelector('[data-action="save-brand-settings"]');
const click = async (element) => {
  act(() => element.click());
  await settle();
};

/** A fetch that records each request and answers from `answers` in order. */
function recordingFetch(answers) {
  const requests = [];
  const fetch = async (url, init = {}) => {
    requests.push({ url, ...init });
    const [status, body, etag] = answers.shift() ?? [500, null];
    return new Response(JSON.stringify(body), {
      status,
      headers: etag ? { ETag: etag } : {},
    });
  };
  return { fetch, requests };
}

const wire = { ...off, updatedAt: null, updatedBy: null };
const errorBody = (code) => ({ error: "Refused.", code, requestId: "req-1" });

test("the client: the ETag of a GET is the If-Match of a PUT of exactly both booleans", async () => {
  const { fetch, requests } = recordingFetch([
    // A compressing CDN weakens the tag; the server compares the strong one.
    [200, wire, 'W/"v1"'],
    [200, { token: TOKEN }],
    [403, errorBody("csrf-invalid")],
    [200, { token: TOKEN }],
    [200, { ...wire, offBrandPublic: true }, '"v2"'],
  ]);
  const client = ui.createBrandSettingsClient(fetch);
  const first = await client.read();
  assert.equal(requests[0].url, URL_PATH);
  assert.equal(requests[0].method, undefined);
  assert.deepEqual(first, { settings: off, etag: '"v1"' });
  const saved = await client.save(
    { ...off, offBrandPublic: true, updatedAt: "never" },
    first.etag,
  );
  assert.deepEqual(saved, read({ offBrandPublic: true }, '"v2"'));
  const put = requests[4];
  assert.equal(put.url, URL_PATH);
  assert.equal(put.method, "PUT");
  assert.equal(put.headers["If-Match"], '"v1"');
  assert.equal(put.headers["X-CSRF-Token"], TOKEN);
  assert.equal(put.headers["Idempotency-Key"], undefined);
  assert.equal(put.body, '{"offBrandPublic":true,"folderSystemsPublic":false}');
});

test("the client: a stale tag is 412, and an answer without both booleans or a tag is refused", async () => {
  const { fetch, requests } = recordingFetch([
    [200, { token: TOKEN }],
    [412, errorBody("precondition-failed")],
    [200, { offBrandPublic: false }, '"v1"'],
    [200, wire],
  ]);
  const client = ui.createBrandSettingsClient(fetch);
  await assert.rejects(
    client.save(off, '"old"'),
    (error) => error.status === 412 && error.code === "precondition-failed",
  );
  assert.equal(requests.length, 2);
  await assert.rejects(client.read(), { code: "invalid-response" });
  await assert.rejects(client.read(), { code: "invalid-response" });
});

test("loading, then two labelled switches, both off, and nothing to save", async () => {
  let answer;
  const { client } = fakeClient({
    reads: [new Promise((resolve) => (answer = resolve))],
  });
  const { host, unmount } = mount(h(ui.AdminBrandSettingsTab, { client }));
  try {
    assert.ok(host.textContent.includes(L.loading));
    assert.equal(switches(host).length, 0);
    await act(async () => answer(read()));
    await settle();
    assert.ok(!host.textContent.includes(L.loading));
    assert.ok(host.textContent.includes(L.description));
    assert.deepEqual(checked(host), [false, false]);
    assert.deepEqual(
      switches(host).map((s) => [
        host.querySelector(`label[for="${s.id}"]`).textContent,
        host.querySelector(`[id="${s.getAttribute("aria-describedby")}"]`)
          .textContent,
      ]),
      [
        [L.offBrand, L.offBrandHint],
        [L.folderSystems, L.folderSystemsHint],
      ],
    );
    // The setting is about assets: a design system itself goes into no Public folder.
    assert.match(
      L.folderSystemsHint,
      /^Assets drawn with .* stays outside Public\.$/,
    );
    assert.equal(saveButton(host).disabled, true);
  } finally {
    unmount();
  }
});

test("saving, then saved: the values and the tag go out, the next save uses the new tag", async () => {
  let answer;
  const t = await tab({
    saves: [
      new Promise((resolve) => (answer = resolve)),
      read({ offBrandPublic: true, folderSystemsPublic: true }, '"v3"'),
    ],
  });
  try {
    // The live region is there, empty and displayed, before there is anything to say.
    const status = t.host.querySelector('[role="status"]');
    assert.equal(status.textContent, "");
    assert.doesNotMatch(status.className, /hidden/);
    await click(switches(t.host)[0]);
    assert.deepEqual(checked(t.host), [true, false]);
    await click(saveButton(t.host));
    assert.equal(saveButton(t.host).textContent, L.saving);
    assert.ok(switches(t.host).every((s) => s.disabled));
    assert.equal(saveButton(t.host).disabled, true);
    await act(async () => answer(read({ offBrandPublic: true }, '"v2"')));
    await settle();
    assert.equal(t.host.querySelector('[role="status"]').textContent, L.saved);
    // In one row with Save: an empty status line takes no line of its own.
    const row = t.host.querySelector('[role="status"]').parentElement;
    assert.ok(
      row === saveButton(t.host).parentElement && row.tagName !== "FORM",
      "status and Save share a row of their own",
    );
    assert.deepEqual(checked(t.host), [true, false]);
    assert.equal(saveButton(t.host).disabled, true);
    assert.ok(
      document.activeElement === switches(t.host)[0],
      "focus is on the first switch",
    );
    await click(switches(t.host)[1]);
    assert.equal(t.host.querySelector('[role="status"]').textContent, "");
    await click(saveButton(t.host));
    assert.deepEqual(t.calls.slice(1), [
      ["save", { offBrandPublic: true, folderSystemsPublic: false }, '"v1"'],
      ["save", { offBrandPublic: true, folderSystemsPublic: true }, '"v2"'],
    ]);
  } finally {
    t.unmount();
  }
});

test("a load failure offers Retry, which reads again", async () => {
  const t = await tab({
    reads: [refusal(503, "service-unavailable"), read()],
  });
  try {
    assert.equal(switches(t.host).length, 0);
    await click(t.host.querySelector('[data-slot="loader-retry"]'));
    assert.equal(switches(t.host).length, 2);
    assert.equal(t.calls.length, 2);
  } finally {
    t.unmount();
  }
});

test("a save failure says so and keeps what was chosen", async () => {
  const t = await tab({ saves: [refusal(503, "service-unavailable")] });
  try {
    await click(switches(t.host)[1]);
    await click(saveButton(t.host));
    assert.ok(t.host.querySelector('[role="alert"]').textContent);
    assert.deepEqual(checked(t.host), [false, true]);
    assert.equal(saveButton(t.host).disabled, false);
    assert.ok(!t.host.textContent.includes(L.saved));
    assert.ok(
      document.activeElement === saveButton(t.host),
      "focus is on Save",
    );
  } finally {
    t.unmount();
  }
});

test("a stale version shows the other change and saves nothing over it", async () => {
  const t = await tab({
    reads: [read(), read({ folderSystemsPublic: true }, '"v5"')],
    saves: [
      refusal(412, "precondition-failed"),
      read({ offBrandPublic: true, folderSystemsPublic: true }, '"v6"'),
    ],
  });
  try {
    await click(switches(t.host)[0]);
    await click(saveButton(t.host));
    assert.equal(t.host.querySelector('[role="alert"]').textContent, L.stale);
    assert.deepEqual(checked(t.host), [false, true]);
    assert.equal(saveButton(t.host).disabled, true);
    assert.ok(
      document.activeElement === switches(t.host)[0],
      "focus is on the first switch",
    );
    // One save only: the person decides again, on the values now stored.
    assert.deepEqual(
      t.calls.map(([name]) => name),
      ["read", "save", "read"],
    );
    await click(switches(t.host)[0]);
    await click(saveButton(t.host));
    assert.equal(t.calls.at(-1)[2], '"v5"');
  } finally {
    t.unmount();
  }
});

test("a stale version whose values cannot be read again shows the load failure", async () => {
  const t = await tab({
    reads: [read(), refusal(503, "service-unavailable")],
    saves: [refusal(412, "precondition-failed")],
  });
  try {
    await click(switches(t.host)[0]);
    await click(saveButton(t.host));
    assert.equal(switches(t.host).length, 0);
    assert.ok(t.host.querySelector('[data-slot="loader-retry"]'));
  } finally {
    t.unmount();
  }
});

test("paused writes: the sentence says why the switches and Save wait", async () => {
  const fake = fakeClient();
  const element = (paused) =>
    h(ui.AdminBrandSettingsTab, { client: fake.client, paused });
  const { host, render, unmount } = mount(element(false));
  try {
    await settle();
    assert.ok(!host.textContent.includes(ui.ADMIN_LABELS.paused));
    // Something to save, so that only the pause can hold Save back.
    await click(switches(host)[0]);
    assert.equal(saveButton(host).disabled, false);
    render(element(true));
    assert.ok(host.textContent.includes(ui.ADMIN_LABELS.paused));
    assert.ok(switches(host).every((s) => s.disabled));
    assert.equal(saveButton(host).disabled, true);
  } finally {
    unmount();
  }
});

/** Where focus is after a save that ends with nothing to press in the form. */
const focusedIn = (host, selector) => {
  const target = host.querySelector(selector);
  return target !== null && document.activeElement === target;
};
const TAB = 'div[tabindex="-1"]';

test("writes paused during a save: focus stays on the tab", async () => {
  let answer;
  const fake = fakeClient({
    saves: [new Promise((resolve) => (answer = resolve))],
  });
  const element = (paused) =>
    h(ui.AdminBrandSettingsTab, { client: fake.client, paused });
  const { host, render, unmount } = mount(element(false));
  try {
    await settle();
    await click(switches(host)[0]);
    await click(saveButton(host));
    render(element(true));
    await act(async () => answer(read({ offBrandPublic: true }, '"v2"')));
    await settle();
    assert.ok(focusedIn(host, TAB), "focus is on the tab");
  } finally {
    unmount();
  }
});

test("a save ending in 404, or in 412 with no re-read, leaves focus on something shown", async () => {
  for (const [options, selector] of [
    [{ saves: [refusal(404, "not-found")] }, TAB],
    [
      {
        reads: [read(), refusal(404, "not-found")],
        saves: [refusal(412, "precondition-failed")],
      },
      TAB,
    ],
    [
      {
        reads: [read(), refusal(503, "service-unavailable")],
        saves: [refusal(412, "precondition-failed")],
      },
      '[data-slot="loader-retry"]',
    ],
  ]) {
    const t = await tab(options);
    try {
      await click(switches(t.host)[0]);
      await click(saveButton(t.host));
      assert.ok(focusedIn(t.host, selector), `focus is on ${selector}`);
    } finally {
      t.unmount();
    }
  }
});

test("404 on the read or on a save shows no settings", async () => {
  for (const [options, save] of [
    [{ reads: [refusal(404, "not-found")] }, false],
    [{ saves: [refusal(404, "not-found")] }, true],
  ]) {
    const t = await tab(options);
    try {
      if (save) {
        await click(switches(t.host)[0]);
        await click(saveButton(t.host));
      }
      assert.equal(switches(t.host).length, 0);
      assert.ok(!t.host.textContent.includes(L.description));
      assert.ok(t.host.querySelector('[data-slot="admin-unavailable"]'));
    } finally {
      t.unmount();
    }
  }
});

test("Settings offers Public to an administrator only, and asks nothing for anyone else", async () => {
  const requests = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    return new Response(JSON.stringify(wire), {
      status: 200,
      headers: { ETag: '"v1"' },
    });
  };
  const dialog = (session) =>
    mount(
      h(
        ui.ThemeProvider,
        { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME },
        h(ui.SettingsDialog, {
          open: true,
          focusTab: "public",
          onOpenChange: () => undefined,
          preview: {
            session,
            mcpOrigin: "https://atlas.example.org",
            signOut: async () => undefined,
          },
        }),
      ),
    );
  try {
    const member = dialog(managedSession());
    await settle();
    assert.ok(
      !document.querySelector('[data-settings-tab="public"]'),
      "a member has no Public tab",
    );
    assert.ok(
      !document.querySelector('[data-settings-section="brand-settings"]'),
      "a member has no Public settings",
    );
    assert.ok(!requests.includes(URL_PATH));
    member.unmount();
    const admin = dialog({
      ...managedSession(),
      deploymentRole: "platform-administrator",
    });
    await settle();
    assert.ok(
      document.querySelector('[data-settings-section="brand-settings"]'),
    );
    assert.ok(requests.includes(URL_PATH));
    admin.unmount();
  } finally {
    globalThis.fetch = real;
  }
});

test("the Settings preview reads Public through its sample server, never the network", async () => {
  const requests = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    return new Response("{}", { status: 404 });
  };
  const page = mount(
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME },
      h(ui.SettingsPreviewPage),
    ),
  );
  /** The sample server answers after a moment: wait for what it brings. */
  const shown = async (selector) => {
    for (let i = 0; i < 100 && !document.querySelector(selector); i++)
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    return document.querySelector(selector);
  };
  try {
    const publicTab = await shown('[data-settings-tab="public"]');
    assert.ok(publicTab !== null, "the preview offers the Public tab");
    act(() => publicTab.focus());
    const section = '[data-settings-section="brand-settings"]';
    assert.ok(
      (await shown(`${section} [role="switch"]`)) !== null,
      "the sample settings are shown",
    );
    assert.deepEqual(
      requests.filter((url) => url.includes(URL_PATH)),
      [],
    );
  } finally {
    page.unmount();
    globalThis.fetch = real;
  }
});
