import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  FORMULA_FUNCTIONS,
  NOT_AVAILABLE,
} from "../../src/spec/formula/index.mjs";
import {
  expectedDoc,
  functionTable,
  isStale,
  neverList,
} from "../generate-formula-doc.mjs";
import { readFile } from "node:fs/promises";

const script = fileURLToPath(
  new URL("../generate-formula-doc.mjs", import.meta.url),
);
const doc = fileURLToPath(
  new URL("../../docs/formula-language.md", import.meta.url),
);

test("the generated blocks of docs/formula-language.md match the function list", async () => {
  assert.equal(await isStale(), false);
});

test("--check exits 0 on the current document", () => {
  const run = spawnSync(process.execPath, [script, "--check"], {
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
});

test("every function and every refused name appears in the generated text", () => {
  const table = functionTable();
  for (const fn of FORMULA_FUNCTIONS)
    assert.ok(table.includes(`\`${fn.name}\``), fn.name);
  const never = neverList();
  for (const name of Object.keys(NOT_AVAILABLE))
    assert.ok(never.includes(`\`${name}\``), name);
});

test("an edited function table is reported as out of date", async () => {
  const current = await readFile(doc, "utf8");
  const edited = current.replace("| Everywhere |", "| Nowhere |");
  assert.notEqual(edited, current);
  assert.notEqual(edited, await expectedDoc());
});
