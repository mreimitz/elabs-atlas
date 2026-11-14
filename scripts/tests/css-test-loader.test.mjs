import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "../css-test-loader.mjs";

// DG-351: the Node test loader gives test code (and only test code) the Vite that adds the
// organization pack plugin. A pack's own checks (`pack/<id>/checks/`) and a history folder's
// checks (`scripts/history-checks/<folder>/`) are test code too.
const root = new URL("../../", import.meta.url);
const real = async () => ({ url: "file:///real/vite.mjs" });
const viteFor = async (path) =>
  (await resolve("vite", { parentURL: new URL(path, root).href }, real)).url;
const WRAPPED = /^atlas-pack:vite\?real=/;

test("test code under the test trees and a pack's checks gets the pack-aware Vite", async () => {
  for (const path of [
    "scripts/tests/a.test.mjs",
    "scripts/integration/a.test.mjs",
    "scripts/history-checks/planning/a.test.mjs",
    "tests/a.mjs",
    "pack/neutral/checks/a.test.mjs",
    "pack/acme-2/checks/nested/a.test.mjs",
  ])
    assert.match(await viteFor(path), WRAPPED, path);
});

test("application and build code, and pack files outside checks/, get the real Vite", async () => {
  for (const path of [
    "scripts/build-managed.mjs",
    "server/managed/start.mjs",
    "vite.config.ts",
    "pack/neutral/pack.json",
    "pack/neutral/brand/checks/a.mjs",
    "pack/checks/a.test.mjs",
  ])
    assert.equal(await viteFor(path), "file:///real/vite.mjs", path);
});
