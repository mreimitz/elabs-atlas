/**
 * Rescore 1, fix 5: a slide slot's text budget (src/story-editor/slot-budget.ts) reads the
 * layout's region and counts plain text the way the compiler's L-004 check does.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { slotBudget, BUDGET_LABELS } = (
  await runnerImport(`${root}src/story-editor/slot-budget.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const manifest = {
  layouts: {
    cover: {
      regions: {
        title: { type: "inline", max: 10 },
        presenter: { type: "lines", max: 2, each: 5 },
        items: { type: "list", max: 3 },
      },
    },
  },
};

test("inline: plain characters against max; near at 90 %, over above it", () => {
  assert.deepEqual(slotBudget(manifest, "cover", "title", "**Short**"), {
    used: 5,
    max: 10,
    level: "ok",
    per: "slot",
  });
  assert.equal(
    slotBudget(manifest, "cover", "title", "123456789").level,
    "near",
  );
  assert.equal(
    slotBudget(manifest, "cover", "title", "1234567890").level,
    "near",
  );
  assert.equal(
    slotBudget(manifest, "cover", "title", "12345678901").level,
    "over",
  );
  const over = slotBudget(manifest, "cover", "title", "12345678901");
  assert.equal(BUDGET_LABELS.count(over), "11 / 10 characters");
  assert.equal(BUDGET_LABELS.state(over), "11 characters, 1 over");
  assert.equal(
    BUDGET_LABELS.state(slotBudget(manifest, "cover", "title", "12345")),
    null,
  );
});

test("lines: the longest line against each; no budget is null", () => {
  const b = slotBudget(manifest, "cover", "presenter", "Ann\nBartholomew");
  assert.deepEqual(b, { used: 11, max: 5, level: "over", per: "line" });
  assert.equal(BUDGET_LABELS.count(b), "11 / 5 characters a line");
  assert.equal(BUDGET_LABELS.budget(b), "Text budget: 5 characters a line");
  assert.equal(
    BUDGET_LABELS.state(b),
    "11 characters on the longest line, 6 over",
  );
  assert.match(BUDGET_LABELS.describe(b), /longest line, over/);
  assert.equal(slotBudget(manifest, "cover", "items", "- a"), null);
  assert.equal(slotBudget(manifest, "cover", "subtitle", "x"), null);
  assert.equal(slotBudget(manifest, "other", "title", "x"), null);
  // A contract's list form reads the same.
  const contract = {
    layouts: [
      { id: "cover", regions: [{ name: "title", type: "inline", max: 4 }] },
    ],
  };
  assert.equal(slotBudget(contract, "cover", "title", "abcde").level, "over");
});
