// DG-207: a new comment's field keeps focus while the right-click menu that opened it hands
// focus back to the element it was opened on (after the field took it).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM(
  `<div tabindex="0" id="node">node</div>
   <div id="composer"><textarea id="field"></textarea><button id="kind">Kind</button></div>
   <button id="elsewhere">elsewhere</button>`,
);
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
const { holdFocus } = (
  await runnerImport(`${root}src/comments/hold-focus.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const el = (id) => document.getElementById(id);
const hold = (clock) =>
  holdFocus(
    () => el("field"),
    () => el("composer"),
    1000,
    () => clock.now,
  );

test("focuses the field and pulls focus back when the menu returns it to the node", () => {
  const clock = { now: 0 };
  const stop = hold(clock);
  assert.equal(document.activeElement, el("field"));
  clock.now = 200;
  el("node").focus();
  assert.equal(document.activeElement, el("field"));
  stop();
});

test("typing keeps the hold: the menu may close while the first letters arrive", () => {
  const clock = { now: 0 };
  const stop = hold(clock);
  el("field").dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "I", bubbles: true }),
  );
  el("node").focus();
  assert.equal(document.activeElement, el("field"));
  stop();
});

test("focus moving inside the composer is left alone", () => {
  const clock = { now: 0 };
  const stop = hold(clock);
  el("kind").focus();
  assert.equal(document.activeElement, el("kind"));
  stop();
});

test("Tab, a click or a second passing release the hold", () => {
  for (const release of [
    () =>
      el("field").dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
      ),
    () =>
      el("elsewhere").dispatchEvent(
        new dom.window.Event("pointerdown", { bubbles: true }),
      ),
    (clock) => {
      clock.now = 1001;
    },
  ]) {
    const clock = { now: 0 };
    const stop = hold(clock);
    release(clock);
    el("elsewhere").focus();
    assert.equal(document.activeElement, el("elsewhere"));
    stop();
  }
});

test("focus options reach every focus call (the feedback overlay never scrolls)", () => {
  const clock = { now: 0 };
  const seen = [];
  const field = el("field");
  const focus = field.focus;
  field.focus = function (options) {
    seen.push(options);
    return focus.call(this, options);
  };
  const stop = holdFocus(
    () => field,
    () => el("composer"),
    1000,
    () => clock.now,
    { preventScroll: true },
  );
  clock.now = 200;
  el("node").focus();
  stop();
  delete field.focus;
  assert.deepEqual(seen, [{ preventScroll: true }, { preventScroll: true }]);
});

test("the cleanup ends the hold", () => {
  const clock = { now: 0 };
  hold(clock)();
  el("node").focus();
  assert.equal(document.activeElement, el("node"));
});
