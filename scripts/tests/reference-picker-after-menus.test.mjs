/**
 * DG-160: the reference picker opens only once the menu it was chosen from has left the page
 * (a leaving menu takes the focus back and drops it), and never waits longer than its limit.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { afterMenusClose } = (
  await runnerImport(`${root}src/managed/reference-picker/after-menus.ts`, {
    server: { fs: { strict: false } },
  })
).module;

function harness() {
  const state = { menus: 1, clock: 0, frames: [] };
  return {
    state,
    options: {
      root: { querySelector: () => (state.menus > 0 ? {} : null) },
      frame: (run) => state.frames.push(run),
      now: () => state.clock,
    },
    step(ms = 16) {
      state.clock += ms;
      const run = state.frames.shift();
      run?.();
    },
  };
}

test("opens on a later frame, once no menu is left in the page", () => {
  const h = harness();
  let opened = 0;
  afterMenusClose(() => opened++, h.options);
  assert.equal(opened, 0, "never at once");
  h.step();
  h.step();
  assert.equal(opened, 0, "a leaving menu holds it");
  h.state.menus = 0;
  h.step();
  assert.equal(opened, 1);
  assert.equal(h.state.frames.length, 0, "and stops asking");
});

test("with no menu at all it opens on the next frame", () => {
  const h = harness();
  h.state.menus = 0;
  let opened = 0;
  afterMenusClose(() => opened++, h.options);
  assert.equal(opened, 0);
  h.step();
  assert.equal(opened, 1);
});

test("a menu that never leaves holds it for half a second at most", () => {
  const h = harness();
  let opened = 0;
  afterMenusClose(() => opened++, h.options);
  for (let i = 0; i < 40 && opened === 0; i++) h.step(16);
  assert.equal(opened, 1);
  assert.ok(h.state.clock >= 500 && h.state.clock < 520, `${h.state.clock}`);
});
