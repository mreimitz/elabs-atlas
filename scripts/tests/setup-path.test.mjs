// DG-401: `/setup/` (trailing slash) opens the setup wizard like `/setup`. The server serves the
// entry page for both; before this fix the entry script compared the path exactly, so the
// trailing slash opened the app instead, which asks for a sign-in nobody can give yet.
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

test("/setup and /setup/ open the setup wizard; nothing else does", async () => {
  const { isSetupPath } = await load("src/managed/setup/setup-path.ts");
  assert.equal(isSetupPath("/setup"), true);
  assert.equal(isSetupPath("/setup/"), true);
  for (const other of ["/", "/setup/x", "/setupx", "/settings", "/setup//"])
    assert.equal(isSetupPath(other), false, other);
});

test("the entry script chooses the wizard by that rule", async () => {
  const main = await readFile(`${root}src/main.tsx`, "utf8");
  assert.match(main, /if \(isSetupPath\(window\.location\.pathname\)\)/);
  assert.doesNotMatch(main, /pathname === "\/setup"/);
});
