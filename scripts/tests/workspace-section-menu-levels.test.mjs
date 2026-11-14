/**
 * DG-284 (owner decision Q12, 2026-10-31): band and column headings are listed in the Web section
 * menu at their true level. Before the fix a chapter-level heading inside `:::columns` or
 * `:::band` was neither a chapter nor a section, and its sections fell under the chapter before
 * it. Synthetic text only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const shape = (menu) =>
  menu.groups.map((g) => [g.title, g.sections.map((s) => s.title)]);

test("a chapter heading inside a band or columns is a chapter at its true level", async () => {
  const { deriveWebMenu } = await load("src/managed/document-web/web-menu.ts");
  const text = [
    "## One {#one}",
    "### One a",
    ":::band",
    "## Two in a band {#two}",
    "### Two a",
    ":::",
    ":::columns",
    "::::column",
    "## Three in a column {#three}",
    "### Three a",
    "::::",
    "::::column",
    "### Three b",
    "::::",
    ":::",
    ":::callout{icon=acme-generic/document}",
    "## Never in a callout {#callout}",
    ":::",
    "## Four",
    "",
  ].join("\n");
  const menu = deriveWebMenu(text, () => null, "levels.md");
  assert.equal(menu.chapterLevel, 2);
  assert.deepEqual(shape(menu), [
    ["One", ["One a"]],
    ["Two in a band", ["Two a"]],
    ["Three in a column", ["Three a", "Three b"]],
    ["Four", []],
  ]);
  assert.deepEqual(menu.hiddenIds, ["callout"], "a callout heading stays out");
  const two = menu.groups[1];
  assert.equal(text.slice(two.offset, two.offset + 7), "## Two ");
});
