/**
 * DG-284 (RS-24 acceptance A10): tab widths from measured titles, shrinking before overflow,
 * a stable window order with 2, 5 and 12 tabs, and the phone switcher's colliding titles.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const widths = (
  await runnerImport(`${root}src/shell/tab-widths.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { allocateTabs, collidingTitles } = widths;

const home = { titlePx: 30, home: true };
const tab = (titlePx) => ({ titlePx });
const total = (allocation) => allocation.widths.reduce((a, b) => a + b, 0);

test("two tabs with room take their measured width, bounded to 144–280 and 360 active", () => {
  const result = allocateTabs({
    tabs: [home, tab(40), tab(400)],
    active: 2,
    available: 1400,
    overflowPx: 48,
  });
  assert.deepEqual(result, {
    start: 0,
    widths: [80, 144, 360],
    overflow: false,
  });
  const inactiveLong = allocateTabs({
    tabs: [home, tab(400), tab(40)],
    active: 2,
    available: 1400,
    overflowPx: 48,
  });
  assert.deepEqual(inactiveLong.widths, [80, 280, 144]);
});

test("short of room, inactive tabs shrink toward 120 and the active toward 180 before any overflow", () => {
  const tabs = [home, tab(300), tab(300), tab(300), tab(300)];
  const result = allocateTabs({
    tabs,
    active: 2,
    available: 80 + 180 + 3 * 120 + 30,
    overflowPx: 48,
  });
  assert.equal(result.overflow, false);
  assert.equal(result.widths.length, 5);
  assert.equal(result.widths[0], 80);
  // The spare 30 px went to the active tab first.
  assert.equal(result.widths[2], 210);
  assert.deepEqual(
    [result.widths[1], result.widths[3], result.widths[4]],
    [120, 120, 120],
  );
  assert.ok(total(result) <= 80 + 180 + 3 * 120 + 30);
});

test("room past the active tab's preferred width is shared by the truncated tabs", () => {
  const result = allocateTabs({
    tabs: [home, tab(300), tab(40), tab(300)],
    active: 2,
    available: 80 + 144 + 2 * 120 + 100,
    overflowPx: 48,
  });
  assert.equal(result.overflow, false);
  assert.equal(result.widths[2], 144);
  assert.deepEqual([result.widths[1], result.widths[3]], [170, 170]);
});

test("twelve tabs overflow only once every tab is at its least width, the control's width reserved", () => {
  const tabs = [home, ...Array.from({ length: 11 }, () => tab(200))];
  const available = 1000;
  const result = allocateTabs({ tabs, active: 0, available, overflowPx: 48 });
  assert.equal(result.overflow, true);
  assert.equal(result.start, 0);
  // 1000 - 48 = 952: Home 80 + 7 × 120 = 920 fits, an eighth tab does not.
  assert.equal(result.widths.length, 8);
  assert.ok(total(result) <= available - 48);
  assert.ok(result.widths.slice(1).every((width) => width >= 120));
});

test("the window keeps its place while the active tab is inside it, and moves only to reveal it", () => {
  const tabs = [home, ...Array.from({ length: 11 }, () => tab(200))];
  const base = { tabs, available: 1000, overflowPx: 48 };
  const first = allocateTabs({ ...base, active: 3, previousStart: 0 });
  assert.equal(first.start, 0);
  const inside = allocateTabs({
    ...base,
    active: 5,
    previousStart: first.start,
  });
  assert.equal(
    inside.start,
    0,
    "selecting a visible tab does not move the window",
  );
  const past = allocateTabs({
    ...base,
    active: 11,
    previousStart: inside.start,
  });
  assert.ok(past.start > 0);
  assert.equal(
    past.start + past.widths.length - 1,
    11,
    "the active tab ends the window",
  );
  const back = allocateTabs({ ...base, active: 1, previousStart: past.start });
  assert.equal(
    back.start,
    1,
    "back to an earlier hidden tab: the window starts at it",
  );
});

test("five tabs in a narrow strip: the active tab always shown, no width under its least", () => {
  const tabs = [home, tab(90), tab(90), tab(90), tab(90)];
  const result = allocateTabs({
    tabs,
    active: 4,
    available: 420,
    overflowPx: 48,
  });
  assert.equal(result.overflow, true);
  const shown = Array.from(
    { length: result.widths.length },
    (_, i) => result.start + i,
  );
  assert.ok(shown.includes(4));
  assert.ok(total(result) <= 420 - 48);
});

test("touch chrome makes room for the 44 px close target", () => {
  const plain = allocateTabs({
    tabs: [tab(150)],
    active: -1,
    available: 1000,
    overflowPx: 48,
  });
  const touch = allocateTabs({
    tabs: [tab(150)],
    active: -1,
    available: 1000,
    overflowPx: 48,
    chromePx: 66,
  });
  // 150 px of title plus 54 px of chrome (12 px icon since GitHub issue 1), or 66 px on touch.
  assert.deepEqual([plain.widths[0], touch.widths[0]], [204, 216]);
});

test("the phone switcher marks only the titles open more than once", () => {
  assert.deepEqual(
    [
      ...collidingTitles([
        "Home",
        "API reference",
        "Overview",
        "api reference ",
      ]),
    ].sort(),
    ["API reference", "api reference "],
  );
  assert.equal(collidingTitles(["A", "B"]).size, 0);
});
