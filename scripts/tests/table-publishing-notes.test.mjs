/**
 * DG-593: what the publisher and whoever decides are told of columns a copy
 * leaves empty (server/managed/table-publishing.mjs): the sentence itself, and
 * the notes a request keeps. What the plan says of a real table is proven in
 * scripts/integration/managed-table-publishing.test.mjs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  createTablePublishing,
  emptyNotes,
} from "../../server/managed/table-publishing.mjs";

const said = (what) =>
  `${what} in Firms uses a person in a way that cannot be published yet, so it is left empty.`;
const FIRMS = randomUUID();
const note = { key: "cut", label: "Cut", message: said("Cut") };

test("a sentence for each column made from a person's id, and for no other", () => {
  assert.deepEqual(
    emptyNotes("Firms", [
      { key: "name", label: "Name", origin: "none" },
      { key: "lead", label: "Lead", origin: "person" },
      { key: "cut", label: "Cut", origin: "derived" },
    ]),
    [note],
  );
  assert.deepEqual(emptyNotes("Firms", []), []);
});

test("a column marked only for us is told of, never named", () => {
  assert.deepEqual(
    emptyNotes("Firms", [
      { key: "pay", label: "Pay grade", origin: "derived", internal: true },
      { key: "risk", label: "Risk", origin: "derived", internal: true },
    ]),
    [{ message: said("A column only for us") }],
  );
});

/** What a request with the stored `answers` shows of its first other table. */
async function shown(answers) {
  const { requested } = createTablePublishing({ tenantId: randomUUID() });
  const tx = {
    async query(sql) {
      if (sql.includes("table_publication_answers"))
        return { rows: [{ answers }] };
      return { rows: [] };
    },
  };
  const { sources } = await requested(tx, {
    id: randomUUID(),
    submittedDocumentId: randomUUID(),
  });
  return sources[0];
}
const kept = (answer, notes) => ({
  rows: "copy",
  seq: 1,
  titles: { [FIRMS]: "Firms" },
  columns: { [FIRMS]: ["Cut"] },
  sources: { [FIRMS]: answer },
  ...(notes ? { notes } : {}),
});

test("a request says what applied when its copy was taken", async () => {
  const source = await shown(kept("show", { [FIRMS]: [note] }));
  assert.deepEqual(source.notes, [note]);
});

test("an old request, and a table left out, say nothing", async () => {
  assert.ok(!("notes" in (await shown(kept("show")))));
  assert.ok(
    !("notes" in (await shown(kept("leave-out", { [FIRMS]: [note] })))),
  );
});

test("two tables of a workbook that show the same table say it once", async () => {
  const entry = kept("show", { [FIRMS]: [note] });
  const source = await shown({
    rows: "copy",
    tables: { [randomUUID()]: entry, [randomUUID()]: entry },
  });
  assert.deepEqual(source.notes, [note]);
});
