import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { soleMemberOf } = (
  await runnerImport(`${root}src/visual/sole-member.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("a box standing for one node names it; a merged or aside box does not", () => {
  assert.equal(soleMemberOf({ members: [{ id: "a", title: "A" }] }), "a");
  assert.equal(
    soleMemberOf({ members: [{ id: "a" }, { id: "b" }] }),
    undefined,
  );
  assert.equal(
    soleMemberOf({ members: [{ id: "a" }], aside: true }),
    undefined,
  );
  assert.equal(soleMemberOf({ members: [] }), undefined);
});
