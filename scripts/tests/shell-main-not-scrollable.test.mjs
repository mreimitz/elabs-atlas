/**
 * DG-200 — "`main` no longer scrolls": the shell's `<main>` (SidebarInset) and the workspace panel
 * inside it must clip, not hide. `overflow: hidden` still makes a scroll container, so a block's
 * `scrollIntoView` scrolled `<main>` by ~68 px and pushed the app header off-screen;
 * `overflow: clip` is not scrollable. Layout cannot be measured in Node, so this pins the rule;
 * the hosted walk measures the header.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const source = readFileSync(`${root}src/shell/diagram-shell.tsx`, "utf8");

/** The class strings of the `<SidebarInset>` element and of the `WORKSPACE_ID` panel. */
function between(start, end) {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `${start} present`);
  const to = source.indexOf(end, from);
  assert.ok(to > from, `${end} follows`);
  return source.slice(from, to);
}

test("the shell's main clips instead of hiding overflow", () => {
  const inset = between("<SidebarInset", "<DocTabs");
  assert.match(inset, /overflow-clip/);
  assert.doesNotMatch(inset, /overflow-(hidden|auto|scroll)/);
});

test("the workspace panel under the header clips instead of hiding overflow", () => {
  const panel = between("id={WORKSPACE_ID}", "{...tabpanel}");
  assert.match(panel, /overflow-clip/);
  assert.doesNotMatch(panel, /overflow-(hidden|auto|scroll)/);
});
