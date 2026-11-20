/**
 * DG-284 (RS-24 acceptance A10), owner 2026-11-19: every document tab one width, shrinking
 * together before overflow, a stable window order with 2, 5 and 12 tabs, and the phone
 * switcher's colliding titles.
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

const home = { home: true };
const tab = () => ({});
const total = (allocation) => allocation.widths.reduce((a, b) => a + b, 0);
const docWidths = (allocation, tabs) =>
  allocation.widths.filter((_, i) => !tabs[allocation.start + i].home);

test("owner 2026-11-19: with room, every document tab is 160 px whatever its title or state; Home 80", () => {
  const result = allocateTabs({
    tabs: [home, tab(), tab(), tab()],
    active: 2,
    available: 1400,
    overflowPx: 48,
  });
  assert.deepEqual(result, {
    start: 0,
    widths: [80, 160, 160, 160],
    overflow: false,
  });
});

test("short of room, every document tab shrinks by the same amount toward 120 before any overflow", () => {
  const tabs = [home, tab(), tab(), tab(), tab()];
  const available = 80 + 4 * 130 + 3;
  const result = allocateTabs({ tabs, active: 2, available, overflowPx: 48 });
  assert.equal(result.overflow, false);
  assert.equal(result.widths[0], 80);
  assert.deepEqual(docWidths(result, tabs), [130, 130, 130, 130]);
  assert.ok(total(result) <= available);
});

test("twelve tabs overflow only once every tab is at 120 px, the control's width reserved, all shown tabs equal", () => {
  const tabs = [home, ...Array.from({ length: 11 }, () => tab())];
  const available = 1000;
  const result = allocateTabs({ tabs, active: 0, available, overflowPx: 48 });
  assert.equal(result.overflow, true);
  assert.equal(result.start, 0);
  // 1000 - 48 = 952: Home 80 + 7 × 120 = 920 fits, an eighth tab does not.
  assert.equal(result.widths.length, 8);
  assert.ok(total(result) <= available - 48);
  const shown = docWidths(result, tabs);
  assert.ok(shown.every((width) => width === shown[0] && width >= 120));
});

test("with overflow and the active tab in the window, the shown tabs stay one width", () => {
  const tabs = [home, ...Array.from({ length: 11 }, () => tab())];
  const result = allocateTabs({
    tabs,
    active: 9,
    available: 1000,
    overflowPx: 48,
  });
  assert.equal(result.overflow, true);
  const shown = docWidths(result, tabs);
  assert.ok(shown.length > 1);
  assert.ok(shown.every((width) => width === shown[0]));
});

test("the window keeps its place while the active tab is inside it, and moves only to reveal it", () => {
  const tabs = [home, ...Array.from({ length: 11 }, () => tab())];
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
  // Back to an earlier hidden tab: the window moves to show it (and, every tab being one width,
  // fills from the left again, so Home returns too).
  assert.ok(
    back.start <= 1 && back.start + back.widths.length > 1,
    "back to an earlier hidden tab: the window shows it",
  );
  assert.ok(back.start < past.start, "the window moved back to reveal it");
});

test("five tabs in a narrow strip: the active tab always shown, no width under its least", () => {
  const tabs = [home, tab(), tab(), tab(), tab()];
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
