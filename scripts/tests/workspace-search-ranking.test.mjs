/**
 * DG-284 (RS-24 acceptance A06, A07; owner decision Q9, 2026-10-31): the palette ranks title
 * matches by tier ahead of incidental ones, lists content-only hits in "Matches in content"
 * after the kind groups and before Comments, and deduplicates by id only. Synthetic entries.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}src/shell/palette-model.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const doc = (id, title, extra = {}) => ({
  id,
  group: "diagrams",
  title,
  ...extra,
});
const titles = (group) => group.rows.map((row) => row.entry.title);

test("Figure 1: the exact title leads, Figure 11 is not a phrase match", () => {
  const groups = model.paletteGroups(
    [
      doc("a", "Figure 11 — capacity", { matched: true }),
      doc("b", "Appendix figure list 1", { matched: true }),
      doc("c", "Figure 1", { matched: true }),
      doc("d", "Figure 1: the order flow", { matched: true }),
      doc("e", "Payments", {
        matched: true,
        keywords: ["see figure 1 below"],
      }),
    ],
    "Figure 1",
  );
  assert.deepEqual(
    groups.map((g) => g.id),
    ["diagrams", "content"],
  );
  assert.deepEqual(titles(groups[0]), [
    "Figure 1",
    "Figure 1: the order flow",
    "Appendix figure list 1",
  ]);
  assert.deepEqual(
    titles(groups[1]),
    ["Figure 11 — capacity", "Payments"],
    "an incidental match lists with the content matches",
  );
  assert.equal(model.paletteTier(doc("x", "figure  1"), ["figure", "1"]), 0);
});

test("title plus location ranks above content, below the title tiers", () => {
  const words = ["orders", "team"];
  assert.equal(
    model.paletteTier(
      doc("x", "Orders flow", { location: "Shared / Team" }),
      words,
    ),
    3,
  );
  assert.equal(model.paletteTier(doc("x", "Team orders"), words), 2);
  assert.equal(model.paletteTier(doc("x", "Orders team board"), words), 1);
  assert.equal(model.paletteTier(doc("x", "Lakehouse"), words), 4);
});

test("same title, different ids: two rows; same id from several sources: one", () => {
  const [group] = model.paletteGroups(
    [
      doc("doc:public", "Lakehouse", { location: "Public / Data" }),
      doc("doc:personal", "Lakehouse", { location: "Personal" }),
      doc("doc:public", "Lakehouse", { matched: true }),
    ],
    "lakehouse",
  );
  assert.deepEqual(
    group.rows.map((row) => [row.entry.id, row.entry.location]),
    [
      ["doc:public", "Public / Data"],
      ["doc:personal", "Personal"],
    ],
  );
});

test("Matches in content sits after the kind groups; Comments stay last", () => {
  const groups = model.paletteGroups(
    [
      { id: "t", group: "comments", title: "Comment by Eve", matched: true },
      doc("d1", "Unrelated", { matched: true }),
      { id: "m", group: "documents", title: "Orders notes" },
      { id: "c", group: "catalog", title: "Orders queue" },
    ],
    "orders",
  );
  assert.deepEqual(
    groups.map((g) => g.id),
    ["documents", "catalog", "content", "comments"],
  );
  assert.deepEqual(model.PALETTE_SECTIONS.slice(-2), ["content", "comments"]);
});

test("without a query nothing moves: the callers' order holds", () => {
  const [group] = model.paletteGroups(
    [doc("b", "Zeta"), doc("a", "Alpha")],
    "",
  );
  assert.deepEqual(titles(group), ["Zeta", "Alpha"]);
});
