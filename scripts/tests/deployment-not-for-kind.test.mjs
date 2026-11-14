// DG-236 — `artifacts` and `replicas` are architecture node keys. On a process step, a
// sequence participant, an erd entity or a tree node they are `not-for-kind`, not unknown props.
// Imports only modules that exist without the feature, so a revert proves these tests.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { checkDiagramResolved } = await server.ssrLoadModule(
  `${root}src/server-surface.ts`,
);
const checked = (text) => checkDiagramResolved(text, async () => null);

const ELEMENTS = {
  process: (extra) => `diagram: "2"
kind: process
steps:
  - { id: s, title: Step, ${extra} }
`,
  sequence: (extra) => `diagram: "2"
kind: sequence
participants:
  - { id: a, title: A, ${extra} }
`,
  erd: (extra) => `diagram: "2"
kind: erd
entities:
  - { id: e, title: E, ${extra} }
`,
  tree: (extra) => `diagram: "2"
kind: tree
nodes:
  - { id: r, title: Root, ${extra} }
`,
};
const KEYS = {
  artifacts: "artifacts: [{ name: web, version: '1.0' }]",
  replicas: "replicas: 3",
};

for (const [kind, build] of Object.entries(ELEMENTS))
  for (const [key, written] of Object.entries(KEYS))
    test(`not-for-kind: ${key} on a ${kind} element`, async () => {
      const issues = (await checked(build(written))).issues.filter((i) =>
        i.path.endsWith(key),
      );
      assert.deepEqual(
        issues.map((i) => i.code),
        ["not-for-kind"],
        JSON.stringify(issues),
      );
      assert.match(issues[0].message, new RegExp(`"${key}" does not apply`));
    });
