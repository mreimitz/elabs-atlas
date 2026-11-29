/**
 * DG-308 — the feedback surfaces in a DOM:
 *
 * - modal detection (owner requirement 2026-11-01): any open brand-ui overlay, open alert dialog
 *   or `aria-modal` dialog counts, generically; closed ones and the feedback overlay itself do
 *   not; the watcher reports opening and closing; the floating lightbulb is left out of the
 *   capture and its highlight uses design tokens only;
 * - the comment composer's feedback mode: a plain field, no mentions, no Comment/Question
 *   choice, no picture, "Save", and the text goes to `onSubmit`;
 * - Settings → Personal → My feedback and Settings → Administration → Feedback (repository,
 *   write-only token with Replace and Clear, Save with the ETag, Test connection, submissions
 *   with the sender's avatar, status, last error and Resend).
 *
 * Which Settings tabs a person sees (Feedback for administrators only) is in settings-ui.test.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";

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
  "Element",
  "Node",
  "MutationObserver",
  "DOMRect",
  "NodeFilter",
  "CustomEvent",
])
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

const fb = (
  await runnerImport(`${root}/scripts/tests/helpers/feedback-entry.ts`, {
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
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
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

function button(host, name) {
  const found = [...host.querySelectorAll("button")].find(
    (b) => b.textContent.trim() === name,
  );
  assert.ok(found, `no button "${name}"`);
  return found;
}

function html(markup) {
  const host = document.createElement("div");
  host.innerHTML = markup;
  document.body.append(host);
  return host;
}

test("modal detection: any open overlay, alert dialog or aria-modal dialog, never a closed one", () => {
  const cases = [
    ['<div data-slot="dialog-overlay" data-state="open"></div>', true],
    ['<div data-slot="sheet-overlay" data-state="open"></div>', true],
    ['<div data-slot="alert-dialog-overlay" data-state="open"></div>', true],
    ['<div data-slot="drawer-overlay" data-state="open"></div>', true],
    ['<div role="alertdialog" data-state="open"></div>', true],
    ['<div role="dialog" aria-modal="true"></div>', true],
    ['<div data-slot="dialog-overlay" data-state="closed"></div>', false],
    ['<div role="dialog" aria-modal="false"></div>', false],
    // A popover or menu is not a modal.
    ['<div data-slot="popover-content" data-state="open"></div>', false],
    ['<div role="menu" data-state="open"></div>', false],
    // The feedback overlay is a dialog itself; it never counts.
    [
      '<div data-feedback-overlay=""><div data-slot="dialog-overlay" data-state="open"></div><div role="dialog" aria-modal="true"></div></div>',
      false,
    ],
  ];
  for (const [markup, open] of cases) {
    const host = html(markup);
    assert.equal(fb.findOpenModal(host) !== null, open, markup);
    host.remove();
  }
});

test("modal detection: focus falls back into the topmost open dialog, never the feedback overlay", () => {
  const host = html(
    '<div role="dialog" data-state="open" id="sheet"></div>' +
      '<div role="alertdialog" data-state="open" id="confirm"></div>' +
      '<div role="dialog" data-state="closed" id="closed"></div>' +
      '<div data-feedback-overlay=""><div role="dialog" data-state="open" id="feedback"></div></div>',
  );
  assert.equal(fb.findOpenDialog(host)?.id, "confirm");
  host.querySelector("#confirm").remove();
  assert.equal(fb.findOpenDialog(host)?.id, "sheet");
  host.querySelector("#sheet").remove();
  assert.equal(fb.findOpenDialog(host), null);
  host.remove();
});

test("DG-422 modal detection: a lightbulb inside the open sheet is not covered; one outside it is", async () => {
  const host = html(
    '<div id="bar"><button id="outside"></button></div>' +
      '<div data-slot="sheet-overlay" data-state="open"></div>' +
      '<div role="dialog" data-state="open" data-slot="sidebar" data-mobile="true" id="sheet"><button id="inside"></button></div>',
  );
  const inside = host.querySelector("#inside");
  const outside = host.querySelector("#outside");
  assert.equal(fb.modalCovers(host, inside), false, "the sheet's own button");
  assert.equal(fb.modalCovers(host, outside), true, "the bar's button");
  assert.equal(fb.modalCovers(host, null), true, "no anchor: any modal");
  // A confirm opened above the sheet covers the sheet's button too.
  host.insertAdjacentHTML(
    "beforeend",
    '<div role="alertdialog" data-state="open" id="confirm"></div>',
  );
  assert.equal(fb.modalCovers(host, inside), true, "a dialog above the sheet");
  host.querySelector("#confirm").remove();
  // The watcher follows the anchor: the sheet's button gets no floating copy.
  const seen = [];
  const stop = fb.watchOpenModal(
    document,
    (open) => seen.push(open),
    () => inside,
  );
  assert.deepEqual(seen, [false]);
  stop();
  host.remove();
  assert.equal(fb.modalCovers(document, inside), false, "no modal open");
});

test("modal detection: the watcher reports a modal opening and closing", async () => {
  const seen = [];
  // The watcher reports at most once per frame; under a loaded full run a frame can come
  // late, so wait for the report (up to 2 s) instead of a fixed 50 ms.
  const reported = async (count) => {
    for (let waited = 0; seen.length < count && waited < 2000; waited += 10)
      await new Promise((r) => setTimeout(r, 10));
  };
  const stop = fb.watchOpenModal(document, (open) => seen.push(open));
  assert.deepEqual(seen, [false]);
  const overlay = document.createElement("div");
  overlay.dataset.slot = "sheet-overlay";
  overlay.dataset.state = "open";
  document.body.append(overlay);
  await reported(2);
  assert.deepEqual(seen, [false, true]);
  // Closing is a `data-state` change, then the element goes.
  overlay.dataset.state = "closed";
  await reported(3);
  assert.deepEqual(seen, [false, true, false]);
  overlay.remove();
  stop();
  document.body.append(overlay);
  overlay.dataset.state = "open";
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(seen, [false, true, false], "stopped watching");
  overlay.remove();
});

test("the floating lightbulb stays out of the capture; its highlight uses tokens only", () => {
  const host = html(
    '<div data-feedback-exclude=""><button data-feedback-button=""></button></div><div role="tooltip"></div><main></main>',
  );
  const [floating, tooltip, main] = host.children;
  assert.equal(fb.keepInCapture(floating), false);
  assert.equal(fb.keepInCapture(tooltip), false);
  assert.equal(fb.keepInCapture(main), true);
  assert.equal(fb.keepInCapture(document.createTextNode("x")), true);
  host.remove();
  // Toasts stay out of the picture; a busy lightbulb is drawn with its idle icon, never the
  // spinner (which is excluded) or an empty button.
  const busy = html(
    '<section><ol data-sonner-toaster=""></ol></section><button data-feedback-button="" aria-busy="true"><svg data-feedback-icon="" class="hidden"></svg><span data-feedback-exclude=""></span></button>',
  );
  const [toaster, button] = [
    busy.querySelector("[data-sonner-toaster]"),
    busy.querySelector("button"),
  ];
  assert.equal(fb.keepInCapture(toaster), false);
  assert.equal(fb.keepInCapture(button.lastElementChild), false);
  fb.plainButton(button.firstElementChild);
  assert.equal(
    button.firstElementChild.style.getPropertyValue("display"),
    "block",
  );
  busy.remove();
  assert.match(fb.MODAL_HIGHLIGHT, /\btext-primary\b/);
  assert.match(fb.MODAL_HIGHLIGHT, /\bring-primary\//);
  assert.doesNotMatch(fb.MODAL_HIGHLIGHT, /\[|#|rgb|oklch|color-mix/);
  // Custom properties are not copied into the clone (the 16 s YAML capture).
  assert.deepEqual(
    fb.standardStyleProperties({
      length: 3,
      item: (i) => ["color", "--vscode-foo", "display"][i],
    }),
    ["color", "display"],
  );
});

test("the lightbulb's tooltip opens on keyboard focus, not when the overlay hands focus back", async () => {
  const view = mount(
    h(
      fb.GateSessionProvider,
      { value: managedSession() },
      h(fb.FeedbackButton),
    ),
  );
  await settle();
  const bulb = view.host.querySelector("button[data-feedback-button]");
  assert.ok(bulb, "no lightbulb");
  const shown = () =>
    [...document.querySelectorAll('[role="tooltip"]')].some((tip) =>
      tip.textContent.includes(fb.FEEDBACK_LABELS.button),
    );
  // Closing the overlay focuses the lightbulb by script after a mouse press, which Chromium does
  // not count as :focus-visible (jsdom counts every focus): the tooltip must stay shut, or it
  // covers the toolbar below it (it hid a document's Edit in the walk).
  bulb.matches = (selector) =>
    selector === ":focus-visible"
      ? false
      : window.Element.prototype.matches.call(bulb, selector);
  act(() => bulb.focus());
  await settle();
  assert.equal(shown(), false, "focus by script opened the tooltip");
  act(() => bulb.blur());
  await settle();
  // Keyboard focus still shows it.
  delete bulb.matches;
  act(() => bulb.focus());
  await settle();
  assert.equal(shown(), true, "keyboard focus shows no tooltip");
  view.unmount();
});

test("composer feedback mode: a plain field that saves to onSubmit, no mentions, kinds or picture", async () => {
  const submitted = [];
  const view = mount(
    h(fb.CommentComposer, {
      kind: "thread",
      documentId: "",
      feedback: { label: "Comment on mark 2", initialText: "Was here" },
      onSubmit: async (input) => {
        submitted.push(input);
        return true;
      },
      onCancel: () => {},
    }),
  );
  const composer = view.host.querySelector('[data-slot="comment-composer"]');
  assert.ok(composer.hasAttribute("data-feedback"));
  const field = composer.querySelector("textarea");
  assert.equal(field.getAttribute("aria-label"), "Comment on mark 2");
  assert.equal(field.value, "Was here");
  assert.equal(field.maxLength, fb.FEEDBACK_COMMENT_MAX);
  assert.equal(fb.FEEDBACK_COMMENT_MAX, fb.FEEDBACK_LIMITS.comment);
  // No Comment / Question / Suggest choice, no picture, no mention list.
  assert.equal(composer.querySelector('[role="radiogroup"]'), null);
  assert.equal(composer.querySelector('input[type="file"]'), null);
  assert.equal(composer.querySelector('[role="listbox"]'), null);
  assert.doesNotMatch(composer.textContent, /Question|Suggest|Attach|picture/i);
  assert.match(composer.textContent, /Ctrl\+Enter saves/);
  type(field, "  The total is wrong  ");
  click(button(composer, fb.COMPOSER_LABELS.feedbackSave));
  await settle();
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].body, "The total is wrong");
  assert.equal(submitted[0].pictureId, null);
  view.unmount();
});

const BEA = { id: "subject-bea", displayName: "Bea Author" };
const item = (extra = {}) => ({
  id: "fb-1",
  kind: "bug",
  title: "Cut-off button",
  status: "filed",
  issueNumber: 12,
  issueUrl: "https://github.com/example-org/atlas-feedback/issues/12",
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
  submitter: BEA,
  page: { url: "http://localhost/#home", documentTitle: null },
  marks: [],
  lastError: null,
  ...extra,
});

test("My feedback: each submission with its screenshot, type, status, date and issue link", async () => {
  const client = {
    mine: async () => [
      item(),
      item({
        id: "fb-2",
        kind: "feature",
        title: "Dark export",
        status: "saved",
        issueNumber: null,
        issueUrl: null,
      }),
    ],
  };
  const view = mount(h(fb.MyFeedbackSection, { client }));
  await settle();
  const rows = [...view.host.querySelectorAll('[data-slot="feedback-row"]')];
  assert.equal(rows.length, 2);
  const [filed, saved] = rows;
  assert.equal(filed.dataset.status, "filed");
  assert.match(filed.textContent, /Cut-off button/);
  assert.match(filed.textContent, /Filed/);
  assert.match(filed.textContent, /Bug/);
  const thumbnail = filed.querySelector("img");
  assert.equal(
    thumbnail.getAttribute("src"),
    "/api/v1/feedback/fb-1/screenshot",
  );
  assert.equal(thumbnail.getAttribute("alt"), "Screenshot of “Cut-off button”");
  assert.equal(thumbnail.getAttribute("loading"), "lazy");
  const link = filed.querySelector("a");
  assert.equal(
    link.href,
    "https://github.com/example-org/atlas-feedback/issues/12",
  );
  assert.equal(link.target, "_blank");
  assert.match(link.rel, /noopener/);
  assert.equal(link.textContent, "Issue #12");
  assert.equal(
    filed.querySelector("time").getAttribute("dateTime"),
    "2026-11-01T10:00:00.000Z",
  );
  // Not filed yet: "Sent", no link; a feature request says so.
  assert.match(saved.textContent, /Sent/);
  assert.match(saved.textContent, /Feature request/);
  assert.equal(saved.querySelector("a"), null);
  // The person's own list names no sender.
  assert.equal(view.host.querySelector('[data-slot="person-avatar"]'), null);
  view.unmount();
  // Empty, and a failure with Retry.
  const empty = mount(
    h(fb.MyFeedbackSection, { client: { mine: async () => [] } }),
  );
  await settle();
  assert.match(empty.host.textContent, /You have not sent any feedback yet/);
  empty.unmount();
  let calls = 0;
  const failing = mount(
    h(fb.MyFeedbackSection, {
      client: {
        mine: async () => {
          calls += 1;
          if (calls === 1) throw new Error("offline");
          return [item()];
        },
      },
    }),
  );
  await settle();
  click(failing.host.querySelector('[data-slot="loader-retry"]'));
  await settle();
  assert.equal(calls, 2);
  assert.equal(
    failing.host.querySelectorAll('[data-slot="feedback-row"]').length,
    1,
  );
  failing.unmount();
});

const SETTINGS = {
  repository: "example-org/atlas-feedback",
  tokenSet: true,
  tokenHint: "…abcd",
  updatedAt: "2026-11-01T09:00:00.000Z",
  updatedBy: { id: "subject-alex", displayName: "Alex Admin" },
};

function adminClient(overrides = {}) {
  const calls = [];
  let etag = '"v1"';
  let saves = 0;
  let settings = SETTINGS;
  const client = {
    settings: async () => ({ settings, etag }),
    saveSettings: async (value, ifMatch) => {
      calls.push({ name: "save", value, ifMatch });
      settings = {
        ...settings,
        repository: value.repository,
        ...(value.token === null
          ? { tokenSet: false, tokenHint: null }
          : typeof value.token === "string"
            ? { tokenSet: true, tokenHint: `…${value.token.slice(-4)}` }
            : {}),
      };
      saves += 1;
      etag = `"v${saves + 1}"`;
      return { settings, etag };
    },
    testSettings: async () => {
      calls.push({ name: "test" });
      return {
        ok: true,
        problem: null,
        canWriteIssues: true,
        canWriteContents: true,
      };
    },
    adminList: async (options) => {
      calls.push({
        name: "list",
        options: { cursor: options.cursor, limit: options.limit },
      });
      return {
        items: [
          item(),
          item({
            id: "fb-3",
            title: "Crash on save",
            status: "failed",
            issueNumber: null,
            issueUrl: null,
            lastError: "GitHub answered 401 Bad credentials",
          }),
        ],
        nextCursor: null,
      };
    },
    resend: async (id) => {
      calls.push({ name: "resend", id });
      return item({
        id,
        title: "Crash on save",
        issueNumber: 13,
        issueUrl: "https://github.com/example-org/atlas-feedback/issues/13",
      });
    },
    ...overrides,
  };
  return { client, calls };
}

test("admin Feedback: the token is write-only; Keep, Replace and Clear save with the ETag", async () => {
  const { client, calls } = adminClient();
  const view = mount(h(fb.AdminFeedbackTab, { client }));
  await settle();
  const section = view.host.querySelector(
    '[data-settings-section="feedback-settings"]',
  );
  const state = () =>
    section.querySelector('[data-slot="feedback-token-state"]').textContent;
  assert.equal(state(), "Token set (…abcd)");
  // The token itself is never in the page; no password field until Replace.
  assert.equal(section.querySelector('input[type="password"]'), null);
  const repository = section.querySelector("input");
  assert.equal(repository.value, "example-org/atlas-feedback");
  // Nothing changed: Save is off; Test connection is on.
  assert.equal(button(section, "Save settings").disabled, true);
  click(button(section, "Test connection"));
  await settle();
  assert.match(
    section.querySelector('[data-slot="feedback-test-result"]').textContent,
    /can file issues/,
  );
  assert.match(
    section.textContent,
    /Issues: can write\. Contents: can write\./,
  );
  // The person who last changed it, with their avatar.
  assert.match(section.textContent, /Changed by Alex Admin/);
  assert.ok(section.querySelector('[data-slot="person-avatar"]'));

  // A repository change alone sends no token (keeps the stored one), with If-Match.
  type(repository, "example-org/feedback-2");
  assert.equal(
    button(section, "Test connection").disabled,
    true,
    "save before testing",
  );
  click(button(section, "Save settings"));
  await settle();
  let save = calls.filter((c) => c.name === "save").at(-1);
  assert.deepEqual(save.value, { repository: "example-org/feedback-2" });
  assert.equal(save.ifMatch, '"v1"');

  // Replace: a password field, its value sent once, then the hint of the new one.
  click(button(section, "Replace"));
  const secret = section.querySelector('input[type="password"]');
  assert.equal(secret.getAttribute("autocomplete"), "new-password");
  type(secret, "github_pat_0000wxyz");
  click(button(section, "Save settings"));
  await settle();
  save = calls.filter((c) => c.name === "save").at(-1);
  assert.deepEqual(save.value, {
    repository: "example-org/feedback-2",
    token: "github_pat_0000wxyz",
  });
  assert.equal(save.ifMatch, '"v2"');
  assert.equal(state(), "Token set (…wxyz)");
  assert.equal(section.querySelector('input[type="password"]'), null);

  // Clear: token null.
  click(button(section, "Clear"));
  assert.match(section.textContent, /removed when you save/);
  click(button(section, "Save settings"));
  await settle();
  save = calls.filter((c) => c.name === "save").at(-1);
  assert.deepEqual(save.value, {
    repository: "example-org/feedback-2",
    token: null,
  });
  assert.equal(state(), "No token set");
  view.unmount();
});

test("admin Feedback: submissions with the sender's avatar, status, last error and Resend", async () => {
  const { client, calls } = adminClient();
  const view = mount(h(fb.AdminFeedbackTab, { client }));
  await settle();
  const list = view.host.querySelector(
    '[data-settings-section="feedback-submissions"]',
  );
  assert.deepEqual(calls.find((c) => c.name === "list").options, {
    cursor: null,
    limit: 50,
  });
  const rows = [...list.querySelectorAll('[data-slot="feedback-row"]')];
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(
      row.querySelector('[data-slot="person-avatar"]'),
      "every sender has an avatar",
    );
    assert.match(row.textContent, /Bea Author/);
  }
  const [filed, failed] = rows;
  assert.equal(filed.querySelector('[data-slot="feedback-resend"]'), null);
  assert.match(
    failed.querySelector('[data-slot="feedback-last-error"]').textContent,
    /Last error: GitHub answered 401 Bad credentials/,
  );
  const resend = failed.querySelector('[data-slot="feedback-resend"]');
  assert.equal(resend.getAttribute("aria-label"), "Resend “Crash on save”");
  click(resend);
  await settle();
  assert.deepEqual(
    calls.find((c) => c.name === "resend"),
    { name: "resend", id: "fb-3" },
  );
  // The row shows the answer: filed, with its issue, no Resend.
  const after = list.querySelector('[data-feedback="fb-3"]');
  assert.equal(after.dataset.status, "filed");
  assert.match(after.textContent, /Issue #13/);
  assert.equal(after.querySelector('[data-slot="feedback-resend"]'), null);
  view.unmount();
});

test("admin Feedback: a non-administrator's 404 shows the unavailable state", async () => {
  const notFound = async () => {
    throw new fb.ManagedApiError(404, "not-found", "Not found.");
  };
  const { client } = adminClient({
    settings: notFound,
    adminList: notFound,
  });
  const view = mount(h(fb.AdminFeedbackTab, { client }));
  await settle();
  // Both halves answer "not available", and nothing of the settings is drawn.
  assert.ok(view.host.querySelector('[data-slot="admin-unavailable"]'));
  assert.equal(
    view.host.querySelector('[data-slot="feedback-token-state"]'),
    null,
  );
  view.unmount();
});

test("DG-309: a fixed submission says which release fixed it, in both lists", async () => {
  const fixed = item({ fixedInVersion: "1.261101.120000" });
  const mine = mount(
    h(fb.MyFeedbackSection, {
      client: { mine: async () => [fixed, item({ id: "fb-2" })] },
    }),
  );
  await settle();
  const marks = [
    ...mine.host.querySelectorAll('[data-slot="feedback-fixed-in"]'),
  ];
  assert.deepEqual(
    marks.map((mark) => mark.textContent),
    ["Fixed in 1.261101.120000"],
  );
  mine.unmount();
  const { client } = adminClient({
    adminList: async () => ({ items: [fixed], nextCursor: null }),
  });
  const admin = mount(h(fb.AdminFeedbackTab, { client }));
  await settle();
  const row = admin.host.querySelector(
    '[data-settings-section="feedback-submissions"] [data-slot="feedback-row"]',
  );
  assert.match(row.textContent, /Fixed in 1\.261101\.120000/);
  assert.ok(row.querySelector('[data-slot="person-avatar"]'));
  admin.unmount();
});

test("admin Feedback: no Fix notices section; the repository form is one compact card", async () => {
  const { client } = adminClient();
  const view = mount(h(fb.AdminFeedbackTab, { client }));
  await settle();
  assert.equal(
    view.host.querySelector('[data-settings-section="feedback-fix-notices"]'),
    null,
  );
  assert.doesNotMatch(view.host.textContent, /Fix notices/);
  const form = view.host.querySelector(
    '[data-settings-section="feedback-settings"] form',
  );
  // Repository and token side by side; the format hint shows only for a wrong value.
  assert.ok(form.querySelector(".sm\\:grid-cols-2"));
  const repository = form.querySelector("input");
  const hint = form.querySelector(
    `#${CSS.escape(repository.getAttribute("aria-describedby"))}`,
  );
  assert.ok(hint.classList.contains("sr-only"));
  type(repository, "https://github.com/example-org/x");
  assert.equal(repository.getAttribute("aria-invalid"), "true");
  assert.ok(!hint.classList.contains("sr-only"));
  assert.equal(button(form, "Save settings").disabled, true);
  // The ? beside the token's label lists the permissions on hover or focus.
  const help = form.querySelector('[data-slot="feedback-token-help"]');
  assert.equal(help.getAttribute("aria-label"), "Permissions the token needs");
  assert.equal(help.previousElementSibling.textContent, "GitHub access token");
  help.focus();
  await settle();
  const permissions = document.querySelector(
    '[data-slot="feedback-token-permissions"]',
  );
  assert.ok(permissions, "focusing the ? opens the permissions");
  for (const text of [
    "Fine-grained personal access token",
    "Only this repository",
    "IssuesRead and write",
    "ContentsRead and write, for the screenshots",
    "MetadataRead-only, added by GitHub",
  ]) {
    assert.ok(permissions.textContent.includes(text), text);
  }
  view.unmount();
});

test("admin Feedback: the submissions scroll in their own list; a row opens the whole submission", async () => {
  const marked = item({
    id: "fb-7",
    title: "Two lines, same type",
    description: "<img src=x onerror=alert(1)>\nExpected the save to finish.",
    page: {
      url: "http://localhost/#doc/abc",
      documentTitle: "Payments overview",
    },
    marks: [
      { number: 1, shape: "box", comment: "This label overlaps\nthe next one" },
      { number: 2, shape: "arrow", comment: "" },
    ],
  });
  const failed = item({
    id: "fb-8",
    title: "Crash on save",
    status: "failed",
    issueNumber: null,
    issueUrl: null,
    lastError: "GitHub answered 401 Bad credentials",
  });
  const { client, calls } = adminClient({
    adminList: async () => ({ items: [marked, failed], nextCursor: null }),
    resend: async (id) => {
      calls.push({ name: "resend", id });
      return {
        ...failed,
        status: "filed",
        lastError: null,
        issueNumber: 14,
        issueUrl: "https://github.com/example-org/atlas-feedback/issues/14",
      };
    },
  });
  const view = mount(h(fb.AdminFeedbackTab, { client }));
  await settle();
  const list = view.host.querySelector(
    '[data-slot="feedback-submissions-list"]',
  );
  assert.ok(list.classList.contains("overflow-y-auto"));
  assert.ok(list.classList.contains(fb.SUBMISSIONS_MAX_HEIGHT_CLASS));

  // Nothing open yet; the title is the row's button.
  assert.equal(document.querySelector('[data-slot="feedback-detail"]'), null);
  const open = list.querySelector(
    '[data-feedback="fb-7"] [data-slot="feedback-open"]',
  );
  assert.equal(open.getAttribute("aria-label"), "Open “Two lines, same type”");
  assert.equal(open.getAttribute("aria-haspopup"), "dialog");
  click(open);
  await settle();
  const detail = document.querySelector('[data-slot="feedback-detail"]');
  assert.ok(detail, "the submission opens in a dialog");
  assert.equal(
    detail.querySelector('[data-slot="feedback-detail-description"]')
      .textContent,
    marked.description,
  );
  assert.equal(
    detail.querySelector('[data-slot="feedback-detail-description"] img'),
    null,
    "description is text, never executable HTML",
  );
  assert.equal(detail.getAttribute("role"), "dialog");
  // Near full screen, picture left and comments right (owner request 2026-11-05).
  assert.equal(detail.getAttribute("data-dialog-size"), "full");
  assert.equal(
    detail.querySelector("h2, [data-slot=dialog-title]").textContent,
    "Two lines, same type",
  );
  const body = detail.querySelector('[data-slot="feedback-detail-body"]');
  for (const name of fb.DETAIL_PANES_CLASS.split(" ")) {
    assert.ok(body.classList.contains(name), `the body has ${name}`);
  }
  assert.equal(body.getAttribute("tabindex"), "-1");
  const panes = [...body.children].map((child) =>
    child.getAttribute("data-slot"),
  );
  assert.deepEqual(panes, [
    "feedback-detail-picture",
    "feedback-detail-comments",
  ]);
  // The comments column scrolls by itself, and a keyboard reaches it as a named region.
  const column = body.querySelector('[data-slot="feedback-detail-comments"]');
  assert.ok(column.classList.contains("lg:overflow-y-auto"));
  assert.ok(column.classList.contains("lg:min-h-0"));
  assert.equal(column.getAttribute("role"), "region");
  assert.equal(column.getAttribute("tabindex"), "0");
  assert.match(
    document.getElementById(column.getAttribute("aria-labelledby")).textContent,
    /^Comments on the marks2$/,
  );
  assert.ok(column.querySelector('[data-slot="feedback-detail-marks"]'));
  assert.match(column.textContent, /Payments overview/);
  // The picture is contained in its pane, never cropped.
  assert.ok(
    detail
      .querySelector('[data-slot="feedback-detail-screenshot"]')
      .classList.contains("lg:object-contain"),
  );
  assert.match(detail.textContent, /Two lines, same type/);
  assert.ok(detail.querySelector('[data-slot="person-avatar"]'));
  assert.match(detail.textContent, /Bea Author/);
  assert.match(
    detail
      .querySelector('[data-slot="feedback-detail-screenshot"]')
      .getAttribute("src"),
    /fb-7/,
  );
  const marks = [
    ...detail.querySelectorAll('[data-slot="feedback-detail-marks"] li'),
  ];
  assert.deepEqual(
    marks.map((mark) => mark.textContent),
    [
      "1Mark 1 · BoxThis label overlaps\nthe next one",
      "2Mark 2 · ArrowNo comment",
    ],
  );
  // The numbers wear the sender's ink, the colour of their marks on the screenshot.
  const numbers = [
    ...detail.querySelectorAll('[data-slot="feedback-detail-mark-number"]'),
  ];
  assert.equal(numbers.length, 2);
  for (const number of numbers) {
    assert.match(number.style.backgroundColor, /var\(--comment-ink-\d+\)/);
  }
  assert.match(detail.textContent, /Payments overview/);
  assert.match(detail.textContent, /http:\/\/localhost\/#doc\/abc/);
  assert.equal(
    detail.querySelector('[data-slot="feedback-detail-resend"]'),
    null,
  );
  click(button(detail, "Close"));
  await settle();
  assert.equal(document.querySelector('[data-slot="feedback-detail"]'), null);

  // A failed one: its last error and Resend in the dialog; the dialog shows the answer.
  click(
    list.querySelector('[data-feedback="fb-8"] [data-slot="feedback-open"]'),
  );
  await settle();
  const second = document.querySelector('[data-slot="feedback-detail"]');
  assert.match(
    second.querySelector('[data-slot="feedback-detail-last-error"]')
      .textContent,
    /Last error: GitHub answered 401 Bad credentials/,
  );
  assert.match(second.textContent, /No screenshot annotations/);
  click(second.querySelector('[data-slot="feedback-detail-resend"]'));
  await settle();
  assert.deepEqual(
    calls.find((c) => c.name === "resend"),
    { name: "resend", id: "fb-8" },
  );
  const after = document.querySelector('[data-slot="feedback-detail"]');
  assert.match(after.textContent, /Issue #14/);
  assert.equal(
    after.querySelector('[data-slot="feedback-detail-resend"]'),
    null,
  );
  view.unmount();
});

test("DG-309 client: fixedInVersion and the fix notice answers are checked", () => {
  const raw = {
    ...item(),
    id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    fixedInVersion: "1.261101.120000",
  };
  assert.equal(fb.parseFeedback(raw).fixedInVersion, "1.261101.120000");
  assert.equal(
    fb.parseFeedback({ ...raw, fixedInVersion: null }).fixedInVersion,
    null,
  );
  assert.throws(
    () => fb.parseFeedback({ ...raw, fixedInVersion: "1.0 <b>" }),
    /unexpected feedback response/,
  );
  assert.deepEqual(
    fb.parseFeedbackFixNotices({
      releases: [{ version: "v1.2", people: 1, items: 2 }],
    }),
    [{ version: "v1.2", people: 1, items: 2 }],
  );
  assert.throws(() =>
    fb.parseFeedbackFixNotices({
      releases: [{ version: "v1.2", people: 0, items: 2 }],
    }),
  );
  assert.deepEqual(
    fb.parseFeedbackFixNoticeResult({
      version: "v1.2",
      sent: 1,
      skipped: 2,
      remaining: 1,
    }),
    { version: "v1.2", sent: 1, skipped: 2, remaining: 1 },
  );
  assert.throws(() =>
    fb.parseFeedbackFixNoticeResult({
      version: "v1.2",
      sent: -1,
      skipped: 0,
      remaining: 0,
    }),
  );
});

test("DG-309 client: Send fix notices posts the version with the CSRF token", async () => {
  const requests = [];
  const fetcher = async (path, init = {}) => {
    requests.push({ path, init });
    const body =
      path === "/api/auth/csrf"
        ? { token: "t".repeat(43) }
        : path === "/api/v1/admin/feedback-fix-notices" &&
            init.method === "POST"
          ? { version: "v1.2", sent: 1, skipped: 0, remaining: 0 }
          : { releases: [] };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const client = fb.createFeedbackClient(fetcher);
  assert.deepEqual(await client.fixNotices(), []);
  assert.deepEqual(await client.sendFixNotices("v1.2"), {
    version: "v1.2",
    sent: 1,
    skipped: 0,
    remaining: 0,
  });
  const post = requests.at(-1);
  assert.equal(post.path, "/api/v1/admin/feedback-fix-notices");
  assert.equal(post.init.method, "POST");
  assert.equal(post.init.headers["X-CSRF-Token"], "t".repeat(43));
  assert.deepEqual(JSON.parse(post.init.body), { version: "v1.2" });
});

test("DG-403 B2 client: with email off the fix notice answer keeps email off; any other email value is refused", () => {
  const off = {
    version: "v1.2",
    sent: 0,
    skipped: 0,
    remaining: 2,
    email: "off",
  };
  assert.equal(managedValidator("FeedbackFixNoticeResult")(off), true);
  assert.deepEqual(fb.parseFeedbackFixNoticeResult(off), off);
  for (const email of ["on", null, true])
    assert.throws(() => fb.parseFeedbackFixNoticeResult({ ...off, email }));
});

test("feedback overlay: a named dialog accepts keyboard-only details and guards description-only drafts", async () => {
  let closed = 0;
  const m = mount(
    h(fb.FeedbackOverlay, {
      capture: {
        url: "blob:feedback-test",
        blob: new Blob(),
        viewport: { width: 800, height: 600 },
        devicePixelRatio: 1,
        method: "dom",
      },
      onClose: () => closed++,
      returnFocus: () => {},
    }),
  );
  await settle();
  const dialog = document.querySelector('[data-slot="feedback-overlay"]');
  const title = document.getElementById(dialog.getAttribute("aria-labelledby"));
  assert.equal(
    title?.textContent,
    fb.FEEDBACK_LABELS.title,
    "the dialog's accessible name resolves to its visible title",
  );
  const description = dialog.querySelector(
    '[data-slot="feedback-description"]',
  );
  assert.ok(description, "feedback has a description independently of marks");
  assert.equal(description.maxLength, 4000);
  assert.ok(document.querySelector(`label[for="${description.id}"]`));
  description.focus();
  type(description, "Expected the save to finish.\nIt stayed pending.");
  assert.match(
    document.getElementById(description.getAttribute("aria-describedby"))
      .textContent,
    /47 \/ 4000/,
  );
  click(button(dialog, fb.FEEDBACK_LABELS.cancel));
  await settle();
  assert.equal(closed, 0, "description alone is an unsent draft");
  assert.ok(
    document.querySelector('[role="alertdialog"]'),
    "cancel asks before discarding the description",
  );
  m.unmount();
});
