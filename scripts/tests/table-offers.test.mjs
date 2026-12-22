/**
 * DG-586: when a text column is offered a table (server/managed/table-offers.mjs):
 * the 80 percent of names, the five names and the names that stand once, each
 * at its edge; and which name another may be a slip of. The tables weighed,
 * the rights and "Don't ask again" are proven on a database
 * (scripts/integration/managed-table-links.test.mjs).
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  editsBetween,
  findOffers,
  isOffer,
  nearName,
} from "../../server/managed/table-offers.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

test("a column is offered from 80 percent of its names on, never at 79", () => {
  const at = (found) => isOffer({ names: 100, found, rows: 50, distinct: 50 });
  assert.equal(at(79), false);
  assert.equal(at(80), true);
  assert.equal(at(100), true);
});

test("fewer than five different names are no offer", () => {
  const of = (names) =>
    isOffer({ names, found: names, rows: 50, distinct: 50 });
  assert.equal(of(4), false);
  assert.equal(of(5), true);
});

test("a table is offered only when 98 percent of its named rows stand alone", () => {
  const of = (distinct, rows = 100) =>
    isOffer({ names: 10, found: 10, rows, distinct });
  assert.equal(of(97), false);
  assert.equal(of(98), true);
  assert.equal(of(0, 0), false);
});

test("a name is near one other name, at most two letters off", () => {
  assert.equal(editsBetween("brightlne", "brightline", 2), 1);
  assert.equal(editsBetween("kitten", "sitting", 2), 3);
  assert.equal(editsBetween("same", "same", 2), 0);
  assert.equal(nearName("Brightlne ", ["North", "BRIGHTLINE"]), "BRIGHTLINE");
  // Short names: one letter only.
  assert.equal(nearName("Bob", ["Rod"]), null);
  assert.equal(nearName("Bob", ["Rob"]), "Rob");
  // Two just as near: neither is meant for sure.
  assert.equal(nearName("Bob", ["Rob", "Bobo"]), null);
  assert.equal(nearName("Zed", ["North"]), null);
});

test("a table whose access is too large to decide is passed over, any other failure is not", async () => {
  const weigh = (error) => {
    const asked = [];
    const tx = {
      bounded: async (ms, fn) => ({ finished: true, value: await fn() }),
      query: async (sql) => ({
        rows: sql.includes("table_stores")
          ? [{ document_id: "a" }, { document_id: "b" }]
          : sql.includes("count(*) DESC")
            ? ["Ada", "Bo", "Cy", "Dee", "Eli"].map((name) => ({ name }))
            : [],
      }),
    };
    const columns = [{ key: "who", type: "text" }];
    return findOffers(tx, {
      tenantId: "t",
      node: {
        documentId: "own",
        storeId: "00000000-0000-4000-8000-000000000001",
        table: { columns },
        columns,
      },
      graph: {
        nodeAt: async (id) => {
          asked.push(id);
          if (id === "a") throw error;
          return null;
        },
      },
      dismissed: new Set(),
      linkColumnsMax: 20,
    }).then((offers) => ({ offers, asked }));
  };
  const capacity = new StoreError("unavailable", {
    cause: Object.assign(new Error("too many"), { code: "capacity-exceeded" }),
  });
  assert.deepEqual(await weigh(capacity), { offers: [], asked: ["a", "b"] });
  await assert.rejects(weigh(new StoreError("unavailable")), {
    code: "unavailable",
  });
});
