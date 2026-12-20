/**
 * Tables follow-up "undelete rows by id": the undo of a row delete brings the same rows back, and
 * adds rows anew only when the server refuses for a reason other than rights; each reason has its
 * own words.
 *
 * Revert notes (read each test against the change it guards; each fails without it):
 * - make `undeleteFallsBack` return true for 403, or for status 0: the rights and network tests
 *   fail (recreate is called);
 * - skip the first undelete call: the "same ids" test fails;
 * - re-create the live rows too (drop the not-deleted split): the "live" test fails (a row shown
 *   twice);
 * - drop the second ask for the rows the server did not name: the "expired" test fails (they would
 *   be made anew);
 * - give every reason the one generic sentence: the per-reason word tests fail;
 * - drop `readRefused` from the client's 409 (refused always empty): the client test fails (every
 *   row made anew, the live one twice);
 * - put the old "deleted" undo (reversePart of the made rows) back in the grid: the last test fails.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const undelete = await load("src/managed/tables/table-undelete.ts");
const labels = await load("src/managed/tables/labels.ts");
const client = await load("src/managed/tables/table-client.ts");

const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function refusal(status, code, refused = [], name = "TableApiError") {
  const error = new Error(code);
  error.name = name;
  error.status = status;
  error.code = code;
  error.refused = refused;
  return error;
}

/** Writes that record their calls; `answers` are thrown (an Error) or returned, one per call. */
function writes(answers = []) {
  const calls = [];
  let n = 0;
  return {
    calls,
    undelete: async (ids) => {
      calls.push(["undelete", [...ids]]);
      const answer = answers[n++];
      if (answer instanceof Error) throw answer;
      return [];
    },
    recreate: async (ids) => {
      calls.push(["recreate", [...ids]]);
      return new Map(ids.map((id) => [id, `${id}-new`]));
    },
  };
}

test("the undo undeletes by id and reports the same ids; nothing is re-created and nothing is said", async () => {
  const w = writes();
  const result = await undelete.undoRowDelete(["a", "b"], w);
  assert.deepEqual(result, { restored: "same-ids", live: [] });
  assert.deepEqual(w.calls, [["undelete", ["a", "b"]]]);
  assert.deepEqual(undelete.undoWords(result), []);
});

test("live: a row already back is left as it is, the rest come back by id, and the words say so", async () => {
  const w = writes([
    refusal(409, "not-deleted", [{ rowId: "b", reason: "live" }]),
  ]);
  const result = await undelete.undoRowDelete(["a", "b", "c"], w);
  assert.deepEqual(result, { restored: "same-ids", live: ["b"] });
  assert.deepEqual(w.calls, [
    ["undelete", ["a", "b", "c"]],
    ["undelete", ["a", "c"]],
  ]);
  assert.deepEqual(undelete.undoWords(result), [
    "1 row was already back and stays as it is.",
  ]);
  assert.equal(
    labels.rowsAlreadyBackMessage(2),
    "2 rows were already back and stay as they are.",
  );
});

test("expired: only the rows too old are made anew, the rest come back by id, with words of their own", async () => {
  const w = writes([
    refusal(409, "not-deleted", [
      { rowId: "a", reason: "expired" },
      { rowId: "b", reason: "expired" },
    ]),
  ]);
  const result = await undelete.undoRowDelete(["a", "b", "c"], w);
  assert.equal(result.restored, "recreated");
  assert.deepEqual(
    [...result.idMap],
    [
      ["a", "a-new"],
      ["b", "b-new"],
    ],
  );
  assert.deepEqual(result.expired, ["a", "b"]);
  assert.deepEqual(result.recreated, ["a", "b"]);
  assert.deepEqual(w.calls, [
    ["undelete", ["a", "b", "c"]],
    ["undelete", ["c"]],
    ["recreate", ["a", "b"]],
  ]);
  assert.deepEqual(undelete.undoWords(result), [
    "2 rows were deleted too long ago to come back as they were: they came back as new rows, without their comments, history and links.",
  ]);
  assert.match(labels.rowsExpiredMessage(1), /^1 row was deleted too long ago/);
});

test("unknown: a row the history does not hold (a private answer too) is made anew, with words of its own", async () => {
  const w = writes([
    refusal(409, "not-deleted", [
      { rowId: "a", reason: "unknown" },
      { rowId: "b", reason: "live" },
    ]),
  ]);
  const result = await undelete.undoRowDelete(["a", "b"], w);
  assert.equal(result.restored, "recreated");
  assert.deepEqual(result.unknown, ["a"]);
  assert.deepEqual(result.live, ["b"]);
  // No row was left to ask for by id: no second undelete.
  assert.deepEqual(w.calls, [
    ["undelete", ["a", "b"]],
    ["recreate", ["a"]],
  ]);
  assert.deepEqual(undelete.undoWords(result), [
    "1 row was already back and stays as it is.",
    "1 row was not in the table's history: it came back as a new row, without its comments, history and links.",
  ]);
  assert.match(
    labels.rowsUnknownMessage(3),
    /^3 rows were not in the table's history: they came back as new rows/,
  );
});

test("the second ask refused too: those rows are made anew as well, under that refusal's words", async () => {
  const w = writes([
    refusal(409, "not-deleted", [{ rowId: "a", reason: "expired" }]),
    refusal(429, "capacity-exceeded"),
  ]);
  const result = await undelete.undoRowDelete(["a", "b"], w);
  assert.deepEqual(result.recreated, ["a", "b"]);
  assert.equal(result.status, 429);
  assert.deepEqual(undelete.undoWords(result), [
    "1 row was deleted too long ago to come back as it was: it came back as a new row, without its comments, history and links.",
    "Too much to bring back at once: 1 row came back as a new row, without its comments, history and links.",
  ]);
});

test("429: over the restore limit, every row is made anew and the words name the limit", async () => {
  const w = writes([refusal(429, "capacity-exceeded")]);
  const result = await undelete.undoRowDelete(["a", "b"], w);
  assert.equal(result.restored, "recreated");
  assert.equal(result.reason, "capacity-exceeded");
  assert.deepEqual(w.calls, [
    ["undelete", ["a", "b"]],
    ["recreate", ["a", "b"]],
  ]);
  assert.deepEqual(undelete.undoWords(result), [
    "Too many rows to bring back at once: 2 rows came back as new rows, without their comments, history and links.",
  ]);
});

test("any other refusal (404, 5xx, an older server) makes every row anew under the generic words", async () => {
  for (const [status, code] of [
    [404, "not-found"],
    [503, "store-unavailable"],
  ]) {
    const w = writes([refusal(status, code, [], "ManagedApiError")]);
    const result = await undelete.undoRowDelete(["a"], w);
    assert.equal(result.restored, "recreated", code);
    assert.deepEqual(undelete.undoWords(result), [
      labels.rowsRecreatedMessage(1),
    ]);
  }
  assert.match(
    labels.rowsRecreatedMessage(3),
    /^3 rows came back as new rows: their comments, history and links from other tables did not come back\.$/,
  );
});

test("403 (a reader, or own rows only): thrown unchanged, nothing made, and words of its own", async () => {
  for (const status of [401, 403]) {
    const error = refusal(status, "forbidden");
    const w = writes([error]);
    await assert.rejects(
      undelete.undoRowDelete(["a"], w),
      (thrown) => thrown === error,
    );
    assert.deepEqual(w.calls, [["undelete", ["a"]]], String(status));
  }
  assert.equal(
    undelete.undoRefusedWords(refusal(403, "forbidden")),
    "You may not bring these rows back, so they stay deleted.",
  );
  assert.equal(undelete.undoRefusedWords(refusal(401, "x")), null);
  assert.equal(undelete.undoRefusedWords(new Error("x")), null);
});

test("a failure that is not an HTTP answer (network, status 0, a broken answer) is thrown, not made anew", async () => {
  for (const error of [
    refusal(0, "network"),
    new Error("invalid-undelete"),
    new TypeError("fetch failed"),
  ]) {
    const w = writes([error]);
    await assert.rejects(undelete.undoRowDelete(["a"], w));
    assert.deepEqual(w.calls, [["undelete", ["a"]]], error.message);
  }
  assert.equal(undelete.undeleteFallsBack("409"), false);
  const shapeless = new Error("x");
  shapeless.name = "TableApiError";
  assert.equal(undelete.undeleteFallsBack(shapeless), false);
});

test("the client carries the server's refused rows, so the helper sorts them by reason", async () => {
  const asked = [];
  const transport = client.createTableTransport(async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: "t".repeat(40) });
    asked.push([init.method, path, JSON.parse(init.body)]);
    return asked.length === 1
      ? reply(409, {
          code: "not-deleted",
          error:
            "Some of these rows cannot be brought back. Nothing was saved.",
          rows: [
            { rowId: "a", reason: "live" },
            { rowId: "b", reason: "expired" },
          ],
        })
      : reply(200, { rows: [{ rowId: "c", version: 3, position: "a0" }] });
  });
  const made = [];
  const result = await undelete.undoRowDelete(["a", "b", "c"], {
    undelete: (ids) => client.undeleteRows("t-1", ids, { transport }),
    recreate: async (ids) => {
      made.push(...ids);
      return new Map(ids.map((id) => [id, `${id}-new`]));
    },
  });
  assert.deepEqual(asked, [
    ["POST", "/api/v1/tables/t-1/rows/undelete", { ids: ["a", "b", "c"] }],
    ["POST", "/api/v1/tables/t-1/rows/undelete", { ids: ["c"] }],
  ]);
  assert.deepEqual(made, ["b"]);
  assert.deepEqual(result.live, ["a"]);
  assert.deepEqual(result.expired, ["b"]);
});

test("the grid's undo of a delete asks for the same rows first and says each reason", async () => {
  const grid = await readFile(
    `${root}src/managed/tables/table-grid.tsx`,
    "utf8",
  );
  assert.match(
    grid,
    /entry\.kind === "deleted" && direction === "undo"\)\s*return bringBack\(entry\.rows\)/,
  );
  assert.match(grid, /undoRowDelete\(/);
  assert.match(grid, /undeleteRows\(tableId, ids, \{ transport \}\)/);
  assert.match(grid, /const said = undoWords\(outcome\)/);
  assert.match(
    grid,
    /undoRefusedWords\(error\) \?\? managedErrorMessage\(error\)/,
  );
});
