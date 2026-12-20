import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { undoNavigatesTo, setManagedRoutes } = (
  await runnerImport(`${root}scripts/tests/helpers/copy-undo-route-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
setManagedRoutes(true);

const COPY = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

test("DG-611 N1: a copy's Undo takes the person back only from the copy's own page", () => {
  assert.equal(
    undoNavigatesTo(`#m/doc/${COPY}`, COPY),
    true,
    "on the copy's page",
  );
  assert.equal(
    undoNavigatesTo(`#m/doc/${COPY}&present`, COPY),
    true,
    "on the copy's page, presenting",
  );
  assert.equal(
    undoNavigatesTo(`#m/doc/${OTHER}`, COPY),
    false,
    "on another document",
  );
  assert.equal(
    undoNavigatesTo("#m/trash", COPY),
    false,
    "on a page that is no document",
  );
  assert.equal(undoNavigatesTo("", COPY), false, "on Home");
});
