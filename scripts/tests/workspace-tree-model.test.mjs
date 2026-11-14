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

const file = (path, title = null) => ({
  path,
  title,
  kind: path.startsWith("components/") ? "component" : "diagram",
  mtime: 1,
  size: 1,
  hasThumb: false,
});
const leaves = (entries) =>
  entries.flatMap((entry) =>
    entry.kind === "file" ? [entry.path] : leaves(entry.children),
  );

test("merged collections retain every live workspace file exactly once", () => {
  const files = [
    file("root.yaml"),
    file("examples/cloud.yaml"),
    file("components/Northwind/SaaS/answers.yaml", "Northwind Answers"),
    file("components/Northwind/app.yaml"),
    file("templates/cloud.yaml"),
    file("_trash/old.yaml"),
  ];
  const groups = model.groupWorkspaceEntries(
    model.buildTree({ folders: [], files }),
  );
  assert.deepEqual(leaves(groups.diagrams), [
    "examples/cloud.yaml",
    "root.yaml",
  ]);
  assert.deepEqual(leaves(groups.components), [
    "components/Northwind/SaaS/answers.yaml",
    "components/Northwind/app.yaml",
  ]);
  assert.deepEqual(leaves(groups.templates), ["templates/cloud.yaml"]);
  const paths = Object.values(groups).flatMap(leaves);
  assert.equal(paths.length, 5);
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(groups.components[0].name, "Northwind");
  assert.equal(
    groups.components[0].children[0].children[0].title,
    "Northwind Answers",
  );
});

test("empty folders and inferred ancestors remain expandable at their real paths", () => {
  const groups = model.groupWorkspaceEntries(
    model.buildTree({
      folders: [
        "components/Northwind/OnPrem",
        "templates/empty",
        "customers/acme",
      ],
      files: [file("components/Northwind/SaaS/answers.yaml")],
    }),
  );
  assert.deepEqual(
    groups.components[0].children.map((entry) => entry.path),
    ["components/Northwind/OnPrem", "components/Northwind/SaaS"],
  );
  assert.deepEqual(groups.components[0].children[0].children, []);
  assert.equal(groups.templates[0].path, "templates/empty");
  assert.equal(groups.diagrams[0].children[0].path, "customers/acme");
});

test("collection boundaries use full path segments and never change file identity", () => {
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
  const source = file("components/a.yaml");
  const groups = model.groupWorkspaceEntries(
    model.buildTree({ folders: [], files: [source] }),
  );
  assert.equal(groups.components[0].file, source);
  assert.equal(groups.components[0].path, source.path);
});

test("folder selection follows rename, cross-collection moves and trash without matching siblings", () => {
  assert.equal(
    model.relocatedBrowseFolder(
      "components/Northwind/SaaS",
      "components/Northwind",
      "components/Northwind Cloud",
    ),
    "components/Northwind Cloud/SaaS",
  );
  assert.equal(
    model.relocatedBrowseFolder(
      "customers/acme/nested",
      "customers/acme",
      "templates/acme",
    ),
    "templates/acme/nested",
  );
  assert.equal(
    model.relocatedBrowseFolder(
      "components/Northwind/SaaS",
      "components/Northwind",
      null,
    ),
    "components",
  );
  assert.equal(
    model.relocatedBrowseFolder(
      "components/NorthwindExtra",
      "components/Northwind",
      "components/renamed",
    ),
    null,
  );
  assert.equal(
    model.relocatedBrowseFolder("", "examples", "customers/examples"),
    null,
  );
});
