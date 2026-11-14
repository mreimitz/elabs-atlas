/**
 * GitHub #19: the document page's "What changed" notice under jsdom. Its X (top right, the
 * panels' icon button) closes it and the changes count as seen for the rest of the page load,
 * so coming back to the page shows it no more; a change reviewed in its comparison leaves the
 * notice once the comparison closes, and the last one takes the notice with it. The server
 * already counts the changes as seen when it answers the visit
 * (`scripts/integration/managed-reader-marks.test.mjs`: the next visit returns none). The model
 * and the static markup are `managed-reader-marks.test.mjs`'s.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let ui;

before(async () => {
  window = installEditorDom();
  // The dialog's focus trap and focus guards read the DOM's own globals.
  for (const name of Object.getOwnPropertyNames(window))
    if (/^(HTML\w*Element|NodeFilter|KeyboardEvent|FocusEvent)$/.test(name))
      globalThis[name] ??= window[name];
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  client = await import("react-dom/client");
  ui = (
    await runnerImport(
      `${root}scripts/tests/helpers/managed-reader-marks-entry.ts`,
      { root, configFile: false, logLevel: "error" },
    )
  ).module;
  // The comparison asks the server; it never answers here (its loading state is enough).
  globalThis.fetch = () => new Promise(() => {});
});
after(() => window.close());

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DOC = uuid(701);
const PART = uuid(702);
const LEDGER = uuid(703);
const version = (over = {}) => ({
  status: "published",
  revisionId: uuid(711),
  publicationId: uuid(721),
  publicationNumber: 2,
  ...over,
});
const change = (over = {}) => ({
  documentId: PART,
  kind: "component",
  title: "Card gateway",
  from: version(),
  to: version({
    revisionId: uuid(712),
    publicationId: uuid(722),
    publicationNumber: 3,
  }),
  compare: true,
  ...over,
});
const ledger = change({ documentId: LEDGER, title: "Ledger", compare: false });
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** The controller with a stand-in server answering `changes`, and the page's visit shown. */
async function shown(changes) {
  const calls = [];
  const visits = ui.resetSharedReaderVisits(() => ({
    async visitDocument(documentId) {
      calls.push(documentId);
      return { first: false, changes };
    },
  }));
  visits.show({ documentId: DOC, revisionId: uuid(731) });
  await settle();
  return { visits, calls };
}

async function mountNotice() {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(ui.WhatChangedNotice, { documentId: DOC }),
    );
  });
  return {
    notice: () => host.querySelector('[data-slot="managed-what-changed"]'),
    rows: () =>
      Array.from(
        host.querySelectorAll('[data-slot="managed-what-changed-entry"]'),
        (row) => row.textContent,
      ),
    async unmount() {
      await React.act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const press = (element) =>
  React.act(async () => {
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });

test("GitHub #19: the X in the notice's corner closes it, and coming back to the page shows it no more", async () => {
  const { visits, calls } = await shown([change(), ledger]);
  try {
    const page = await mountNotice();
    assert.ok(Boolean(page.notice()), "the notice is shown");
    const close = document.querySelector(
      '[data-slot="managed-what-changed-close"]',
    );
    assert.ok(Boolean(close), "it has an X");
    assert.equal(close.tagName, "BUTTON");
    assert.equal(close.getAttribute("aria-label"), "Close what changed");
    // Compared as booleans: a failed comparison of jsdom nodes prints them for minutes.
    assert.ok(
      page.notice().lastElementChild.contains(close),
      "the X is the notice's own, last in its row (top right)",
    );
    await press(close);
    assert.equal(page.notice() === null, true, "closed");
    // Another page, then Back: the page mounts again with the answer kept for the page load.
    await page.unmount();
    visits.leave();
    visits.show({ documentId: DOC, revisionId: uuid(731) });
    await settle();
    const back = await mountNotice();
    assert.equal(back.notice() === null, true, "still closed");
    assert.equal(calls.length, 1, "no second visit");
    await back.unmount();
  } finally {
    ui.resetSharedReaderVisits();
  }
});

test("GitHub #19: a change reviewed in its comparison leaves the notice once the comparison closes", async () => {
  await shown([change(), ledger]);
  try {
    const page = await mountNotice();
    assert.equal(page.rows().length, 2);
    await press(
      document.querySelector(
        'button[aria-label="Compare: Card gateway: version 2 to version 3"]',
      ),
    );
    const dialog = document.querySelector(
      '[data-slot="managed-what-changed-compare"]',
    );
    assert.ok(Boolean(dialog), "the comparison opens");
    assert.equal(page.rows().length, 2, "the row stays while it is open");
    await React.act(async () => {
      dialog.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
    assert.equal(
      document.querySelector('[data-slot="managed-what-changed-compare"]') ===
        null,
      true,
      "the comparison closed",
    );
    assert.deepEqual(
      page.rows(),
      ["Ledger: version 2 to version 3Open"],
      "the reviewed change is gone, the other stays",
    );
    // Opening the last change's part reviews it: the notice goes with it.
    const open = document.querySelector(
      'a[aria-label="Open: Ledger: version 2 to version 3"]',
    );
    open.addEventListener("click", (event) => event.preventDefault());
    await press(open);
    assert.equal(page.notice() === null, true, "no change left: no notice");
    await page.unmount();
  } finally {
    ui.resetSharedReaderVisits();
  }
});
