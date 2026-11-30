import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: model } = await runnerImport(
  `${root}/src/shell/workspace-tree-model.ts`,
  {
    root,
    configFile: false,
    logLevel: "silent",
  },
);

test("collection boundaries use full path segments", () => {
  assert.equal(model.workspaceCollection("components"), "components");
  assert.equal(
    model.workspaceCollection("components/Northwind/a.yaml"),
    "components",
  );
  assert.equal(
    model.workspaceCollection("templates/starter.yaml"),
    "templates",
  );
  assert.equal(
    model.workspaceCollection("components-extra/a.yaml"),
    "diagrams",
  );
  assert.equal(
    model.workspaceCollection("customers/templates/a.yaml"),
    "diagrams",
  );
});
