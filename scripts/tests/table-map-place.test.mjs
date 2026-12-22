// DG-587: where the cards of a workbook's map stand, and what its lines connect.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
let placeTables, CARD_WIDTH;
before(async () => {
  ({
    module: { placeTables, CARD_WIDTH },
  } = await runnerImport(`${root}src/managed/tables/table-map-place.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  }));
});

const table = (id, links = [], columns = 1) => ({
  id,
  title: id,
  rows: 0,
  columns: [
    ...Array.from({ length: columns }, (_, i) => ({
      key: `c${i}`,
      label: `c${i}`,
      type: "text",
    })),
    ...links.map((to) => ({ key: `to_${to}`, label: to, type: "link", to })),
  ],
});

test("a table stands left of every table it points at, however they are listed", () => {
  const { cards, lines, width } = placeTables([
    table("countries"),
    table("suppliers", ["countries"]),
    table("orders", ["countries", "suppliers"]),
  ]);
  const x = Object.fromEntries(cards.map((card) => [card.table.id, card.x]));
  assert.ok(x.orders < x.suppliers && x.suppliers < x.countries);
  assert.equal(width, x.countries + CARD_WIDTH);
  assert.equal(lines.length, 3);
});

test("no two cards overlap and none stands outside the map", () => {
  const { cards, width, height } = placeTables(
    ["a", "b", "c", "d", "e", "f"].map((id, i) => table(id, [], i + 1)),
  );
  for (const [i, a] of cards.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0);
    assert.ok(a.x + CARD_WIDTH <= width && a.y + a.height <= height);
    for (const b of cards.slice(i + 1))
      assert.ok(
        a.x !== b.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
        `${a.table.id} and ${b.table.id}`,
      );
  }
});

test("a line starts at its column, or at the count of the columns not named", () => {
  const { cards, lines } = placeTables([
    table("wide", ["target"], 12),
    table("target"),
  ]);
  const [wide] = cards;
  assert.equal(wide.shown.length, 8);
  assert.equal(wide.more, 5);
  const [, y] = lines[0].from;
  assert.ok(y > wide.y + wide.height - 40 && y < wide.y + wide.height);
});

test("a link to a table that is not on the map draws no line, and a circle comes to an end", () => {
  assert.equal(placeTables([table("a", ["gone"])]).lines.length, 0);
  assert.equal(
    placeTables([table("a", ["b"]), table("b", ["a"]), table("c", ["c"])]).lines
      .length,
    3,
  );
  assert.deepEqual(placeTables([]).cards, []);
});
