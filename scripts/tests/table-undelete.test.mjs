/**
 * Tables follow-up "undelete rows by id": the undo of a row delete brings the same rows back, and
 * adds them anew only when the server refuses for a reason other than rights.
 *
 * Revert notes (fail without the change): make `undeleteFallsBack` return true for 403 and the
 * "rights refusal" test fails (recreate is called); make `undoRowDelete` skip the undelete call and
 * the "same ids" test fails; drop the idMap from the fallback result and the "falls back" test fails.
 */
import assert from "node:assert/strict";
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

function refusal(status, code, name = "TableApiError") {
  const error = new Error(code);
  error.name = name;
  error.status = status;
  error.code = code;
  return error;
}

test("the undo undeletes by id and reports the same ids; nothing is re-created", async () => {
  const calls = [];
  const result = await undelete.undoRowDelete(["a", "b"], {
    undelete: async (ids) => {
      calls.push(["undelete", ids]);
      return [];
    },
    recreate: async () => {
      calls.push(["recreate"]);
      return new Map();
    },
  });
  assert.deepEqual(result, { restored: "same-ids" });
  assert.deepEqual(calls, [["undelete", ["a", "b"]]]);
});

test("a refusal that is not about rights falls back to re-creating, with the id map and the reason", async () => {
  for (const [status, code] of [
    [409, "not-deleted"],
    [429, "limit-reached"],
    [404, "not-found"],
    [503, "store-unavailable"],
  ]) {
    const idMap = new Map([["a", "a2"]]);
    const result = await undelete.undoRowDelete(["a"], {
      undelete: async () => {
        throw refusal(status, code);
      },
      recreate: async () => idMap,
    });
    assert.equal(result.restored, "recreated", code);
    assert.equal(result.idMap, idMap);
    assert.equal(result.reason, code);
  }
  // A plain API refusal (not a table one) counts the same.
  assert.equal(
    undelete.undeleteFallsBack(refusal(409, "x", "ManagedApiError")),
    true,
  );
});

test("a rights refusal is thrown unchanged and nothing is re-created", async () => {
  for (const status of [401, 403]) {
    let recreated = false;
    const error = refusal(status, "forbidden");
    await assert.rejects(
      undelete.undoRowDelete(["a"], {
        undelete: async () => {
          throw error;
        },
        recreate: async () => {
          recreated = true;
          return new Map();
        },
      }),
      (thrown) => thrown === error,
    );
    assert.equal(recreated, false, String(status));
  }
});

test("a failure that is not an HTTP answer is thrown, not re-created over", async () => {
  assert.equal(
    undelete.undeleteFallsBack(new Error("invalid-undelete")),
    false,
  );
  assert.equal(
    undelete.undeleteFallsBack(new TypeError("fetch failed")),
    false,
  );
  assert.equal(undelete.undeleteFallsBack("409"), false);
  const shapeless = new Error("x");
  shapeless.name = "TableApiError";
  assert.equal(undelete.undeleteFallsBack(shapeless), false);
});

test("the fallback toast says the rows came back as new rows without their comments, history and links", () => {
  assert.match(
    labels.rowsRecreatedMessage(1),
    /^The row came back as a new row/,
  );
  assert.match(labels.rowsRecreatedMessage(3), /^3 rows came back as new rows/);
  for (const n of [1, 3])
    assert.match(
      labels.rowsRecreatedMessage(n),
      /comments, history and links from other tables did not come back/,
    );
});
