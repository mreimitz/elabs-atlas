/** Run from the repository root: node --test scripts/tests/landing-recents.test.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { landingRecents, recentKind, RECENT_FILTERS } = (
  await runnerImport(`${root}/src/home/landing-recents.ts`, {
    root,
    configFile: false,
    logLevel: "silent",
  })
).module;

const workspace = (path, kind = "diagram") => ({
  item: {
    id: `workspace:${path}`,
    source: "workspace",
    kind,
    path,
    folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
    title: path,
    description: "",
    mtime: 1,
    file: { path, kind: kind === "template" ? "diagram" : kind, mtime: 1 },
  },
  openedAt: 1,
});
const catalog = {
  item: {
    id: "catalog:aws/operations/cloudwatch",
    source: "catalog",
    kind: "catalog",
    title: "CloudWatch",
    description: "",
    vendor: "aws",
    vendorLabel: "AWS",
    icon: "aws/cloudwatch",
    referenceId: "catalog/aws/operations/cloudwatch",
    catalog: { name: "aws/operations/cloudwatch" },
  },
  openedAt: 2,
};

test("recentKind: diagrams, components and examples count; catalog and templates never do", () => {
  assert.equal(recentKind(workspace("lakehouse.yaml").item), "diagram");
  assert.equal(recentKind(workspace("team/lakehouse.yaml").item), "diagram");
  assert.equal(
    recentKind(workspace("examples/lakehouse-aws.yaml").item),
    "example",
  );
  assert.equal(
    recentKind(workspace("examples-archive/old.yaml").item),
    "diagram",
    "only the examples folder itself is an example",
  );
  assert.equal(
    recentKind(
      workspace("components/Acme/SaaS/answers.yaml", "component").item,
    ),
    "component",
  );
  assert.equal(
    recentKind(workspace("templates/blank.yaml", "template").item),
    null,
  );
  assert.equal(recentKind(catalog.item), null);
});

test("landingRecents keeps the history order and drops catalog entries and templates", () => {
  const hits = [
    catalog,
    workspace("examples/lakehouse-aws.yaml"),
    workspace("templates/blank.yaml", "template"),
    workspace("components/Acme/SaaS/answers.yaml", "component"),
    workspace("tenant.yaml"),
  ];
  assert.deepEqual(
    landingRecents(hits).map((hit) => hit.item.path),
    [
      "examples/lakehouse-aws.yaml",
      "components/Acme/SaaS/answers.yaml",
      "tenant.yaml",
    ],
  );
  assert.deepEqual(
    landingRecents(hits, "diagram").map((hit) => hit.item.path),
    ["tenant.yaml"],
  );
  assert.deepEqual(
    landingRecents(hits, "component").map((hit) => hit.item.path),
    ["components/Acme/SaaS/answers.yaml"],
  );
  assert.deepEqual(
    landingRecents(hits, "example").map((hit) => hit.item.path),
    ["examples/lakehouse-aws.yaml"],
  );
  assert.deepEqual(landingRecents([catalog]), []);
});

test("the chips cover every recent kind exactly once, led by All", () => {
  assert.deepEqual(
    RECENT_FILTERS.map(([value]) => value),
    ["all", "diagram", "component", "example"],
  );
});
