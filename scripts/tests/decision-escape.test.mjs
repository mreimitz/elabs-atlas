/**
 * DG-215 — a decision's confirmation opened over the Reviews modal owns the Escape pressed
 * inside it. Radix decides while rendering which layer hears Escape, so right after the
 * confirmation mounts the modal beneath it can still hold the only document listener and close
 * itself instead (the walk's "Escape closes the confirmation only" saw this under load). The
 * confirmation takes the key on the window, in the capture phase, before any document listener:
 * here a document capture listener stands in for the modal's, and must never hear that key.
 * The compare review's Restore confirmation (a `ConfirmDialog` over the review) does the same.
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
globalThis.CSS ??= { escape: (value) => value.replace(/["\\]/g, "\\$&") };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const { Dialog, DialogContent, DialogDescription, DialogTitle } =
  await import("@elabs-ai/components-ui");
const { CommentDecisionDialog, CompareRestoreConfirm } = (
  await runnerImport(`${root}scripts/tests/helpers/decision-escape-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });
const escapeOn = (element) =>
  act(async () => {
    element.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });

/** The window's capture-phase keydown listeners, added and not yet removed. */
const windowKeyListeners = new Set();
const add = window.addEventListener.bind(window);
const remove = window.removeEventListener.bind(window);
window.addEventListener = (type, listener, options) => {
  if (type === "keydown" && (options === true || options?.capture))
    windowKeyListeners.add(listener);
  return add(type, listener, options);
};
window.removeEventListener = (type, listener, options) => {
  if (type === "keydown" && (options === true || options?.capture))
    windowKeyListeners.delete(listener);
  return remove(type, listener, options);
};

const TEXT = {
  title: "Approve and publish?",
  description: "1 thread stays open on the published document.",
  confirm: "Approve and publish",
};
const controls = {};
const modalClosed = [];
function Harness() {
  const [modal, setModal] = useState(true);
  const [text, setText] = useState(null);
  controls.confirm = setText;
  return h(
    Dialog,
    {
      open: modal,
      onOpenChange: (next) => {
        if (!next) modalClosed.push(true);
        setModal(next);
      },
    },
    h(
      DialogContent,
      { "data-slot": "managed-reviews" },
      h(DialogTitle, null, "Reviews"),
      h(DialogDescription, null, "The review"),
      h("button", { type: "button" }, "Approve and publish…"),
      h(CommentDecisionDialog, {
        text,
        destructive: false,
        note: "",
        onOpenChange: (next) => {
          if (!next) setText(null);
        },
        run: async () => true,
        refusal: () => ({ message: "", stale: false }),
        onDone: () => {},
        onStale: () => {},
      }),
    ),
  );
}

const host = document.createElement("div");
document.body.append(host);
const tree = createRoot(host);
after(() => tree.unmount());

/** Escapes a document capture listener heard: the Reviews modal's Radix layer listens there. */
const heard = [];
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Escape") heard.push(event.target);
  },
  true,
);
const reviews = () => document.querySelector('[data-slot="managed-reviews"]');
const confirmation = () =>
  document.querySelector('[data-slot="managed-decision"]');

test("an Escape inside the open confirmation closes it before any document listener hears it; the modal stays", async () => {
  await act(async () => {
    tree.render(h(Harness));
  });
  await settle();
  assert.ok(reviews(), "the Reviews modal is open");
  const before = windowKeyListeners.size;
  await act(async () => {
    controls.confirm(TEXT);
  });
  await settle();
  assert.ok(confirmation(), "the confirmation is open");
  const listening = windowKeyListeners.size;
  const cancel = [...confirmation().querySelectorAll("button")].find(
    (button) => button.textContent.trim() === "Cancel",
  );
  heard.length = 0;
  await escapeOn(cancel);
  await settle();
  assert.deepEqual(heard, [], "no document listener heard the Escape");
  assert.equal(confirmation(), null, "the confirmation closed");
  assert.ok(reviews(), "the Reviews modal stays open");
  assert.deepEqual(modalClosed, []);
  assert.equal(
    listening,
    before + 1,
    "the open confirmation listened on the window",
  );
  assert.equal(
    windowKeyListeners.size,
    before,
    "the window listener goes when the confirmation closes",
  );
});

test("an Escape from outside the confirmation is left to the dialogs", async () => {
  await act(async () => {
    controls.confirm(TEXT);
  });
  await settle();
  assert.ok(confirmation());
  const outside = document.createElement("button");
  document.body.append(outside);
  heard.length = 0;
  await escapeOn(outside);
  await settle();
  assert.deepEqual(heard, [outside], "the key reached the document listeners");
  outside.remove();
  if (confirmation()) {
    await act(async () => {
      controls.confirm(null);
    });
    await settle();
  }
  assert.equal(confirmation(), null);
});

test("with no confirmation open, Escape still closes the Reviews modal", async () => {
  assert.ok(reviews(), "the Reviews modal is open");
  const button = [...reviews().querySelectorAll("button")].find(
    (element) => element.textContent.trim() === "Approve and publish…",
  );
  heard.length = 0;
  await escapeOn(button);
  await settle();
  assert.equal(heard.length, 1, "the key reached the document listeners");
  assert.deepEqual(modalClosed, [true], "the Reviews modal closed");
  await settle();
  assert.equal(reviews(), null);
});

const restoreControls = {};
const reviewClosed = [];
function RestoreHarness() {
  const [review, setReview] = useState(true);
  const [side, setSide] = useState(null);
  restoreControls.restore = setSide;
  return h(
    Dialog,
    {
      open: review,
      onOpenChange: (next) => {
        if (!next) reviewClosed.push(true);
        setReview(next);
      },
    },
    h(
      DialogContent,
      { "data-slot": "compare-review" },
      h(DialogTitle, null, "Compare versions"),
      h(DialogDescription, null, "Two versions"),
      h("button", { type: "button" }, "Restore left"),
    ),
    h(CompareRestoreConfirm, {
      side,
      when: "27 Oct 2026, 10:00",
      busy: false,
      onClose: () => setSide(null),
      onConfirm: () => {},
    }),
  );
}
const compareReview = () =>
  document.querySelector('[data-slot="compare-review"]');
const restoreConfirm = () => document.querySelector('[role="alertdialog"]');

test("an Escape inside the compare review's Restore confirmation closes only the confirmation", async () => {
  await act(async () => {
    tree.render(h(RestoreHarness));
  });
  await settle();
  assert.ok(compareReview(), "the compare review is open");
  const before = windowKeyListeners.size;
  await act(async () => {
    restoreControls.restore("left");
  });
  await settle();
  assert.ok(restoreConfirm(), "the Restore confirmation is open");
  const listening = windowKeyListeners.size;
  const cancel = [...restoreConfirm().querySelectorAll("button")].find(
    (button) => button.textContent.trim() === "Cancel",
  );
  heard.length = 0;
  await escapeOn(cancel);
  await settle();
  assert.deepEqual(heard, [], "no document listener heard the Escape");
  assert.equal(restoreConfirm(), null, "the confirmation closed");
  assert.ok(compareReview(), "the compare review stays open");
  assert.deepEqual(reviewClosed, []);
  assert.equal(
    listening,
    before + 1,
    "the open confirmation listened on the window",
  );
  assert.equal(
    windowKeyListeners.size,
    before,
    "the window listener goes when the confirmation closes",
  );
});

test("with no Restore confirmation open, Escape still closes the compare review", async () => {
  const button = [...compareReview().querySelectorAll("button")].find(
    (element) => element.textContent.trim() === "Restore left",
  );
  heard.length = 0;
  await escapeOn(button);
  await settle();
  assert.equal(heard.length, 1, "the key reached the document listeners");
  assert.deepEqual(reviewClosed, [true], "the compare review closed");
  await settle();
  assert.equal(compareReview(), null);
});
