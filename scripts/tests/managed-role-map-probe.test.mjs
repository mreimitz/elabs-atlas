// DG-337: a role map's probe for the actor's subject tries a few folder
// loads, never one per folder. A namespace import, so a tree without the
// helper fails the test instead of failing to load the file.
import test from "node:test";
import assert from "node:assert/strict";
import * as roleMapCache from "../../server/managed/role-map-cache.mjs";

test("DG-337: the subject probe stops after a few refused loads and answers the first that loads", async () => {
  const { firstLoaded, SUBJECT_PROBES } = roleMapCache;
  assert.equal(SUBJECT_PROBES, 3);
  const ids = Array.from({ length: 50 }, (_, i) => `f${i}`);
  // Every folder refuses its load: a few attempts, then null.
  const tried = [];
  const refuse = async (id) => {
    tried.push(id);
    throw new Error("foreign owner");
  };
  assert.equal(await firstLoaded(ids, refuse), null);
  assert.deepEqual(tried, ["f0", "f1", "f2"]);
  // The first that loads within the attempts answers; later ones are not
  // tried.
  tried.length = 0;
  const third = async (id) => {
    tried.push(id);
    if (id !== "f2") throw new Error("refused");
    return { id };
  };
  assert.deepEqual(await firstLoaded(ids, third), { id: "f2" });
  assert.deepEqual(tried, ["f0", "f1", "f2"]);
  // Past the attempts a loadable folder is not reached.
  tried.length = 0;
  const fourth = async (id) => {
    tried.push(id);
    if (id !== "f3") throw new Error("refused");
    return { id };
  };
  assert.equal(await firstLoaded(ids, fourth), null);
  assert.equal(tried.length, 3);
  assert.equal(await firstLoaded([], fourth), null);
});
