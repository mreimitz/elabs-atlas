import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { parseRoute, toHash, setManagedRoutes } = (
  await runnerImport(`${root}src/routes/use-hash.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("canvas-only links round-trip independently of presentation, lens and drill state", () => {
  setManagedRoutes(true);
  for (const head of [
    "#d/Team%20Space/a%26b.yaml",
    "#m/doc/11111111-1111-4111-8111-111111111111",
  ]) {
    for (const tail of ["", "&present", "&lens=visual", "&into=child&step=2"]) {
      const route = parseRoute(`${head}&canvas=only${tail}`);
      assert.equal(route.canvasOnly, true);
      assert.deepEqual(parseRoute(toHash(route)), route);
      const ordinary = parseRoute(`${head}${tail}`);
      assert.equal(ordinary.canvasOnly, undefined);
    }
  }
  setManagedRoutes(false);
});

test("preview flags are exact, document-scoped and do not bypass managed routing", () => {
  for (const hash of [
    "#home&canvas=only",
    "#catalog&canvas=only",
    "#d/a.yaml&canvas=no",
    "#d/a.yaml&canvas",
    "#m/doc/11111111-1111-4111-8111-111111111111&canvas=only",
  ]) {
    assert.equal(parseRoute(hash).canvasOnly, undefined);
  }
  // DG-113 slice 7: the local read-only view route is gone; `#v/` is no document route.
  assert.notEqual(parseRoute("#v/a.yaml&theme=dark").kind, "doc");
  assert.notEqual(parseRoute("#v/a.yaml&theme=dark").kind, "view");
});
