// DG-325: the Design area's addresses. `#m/design/<section>` opens that section and
// `#m/design/<section>/<document id>` one of its entries; each round-trips through `toHash`.
// Artwork has no entries; an unknown section or a malformed ID falls back to the overview.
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
const ID = "3a7b6114-0bc4-4a7e-8663-29a276fa128e";

test("each Design section and entry address opens that section or entry", () => {
  setManagedRoutes(true);
  try {
    assert.deepEqual(parseRoute("#m/design"), {
      kind: "managed",
      view: "design",
    });
    for (const section of ["themes", "artwork", "stories", "documents"]) {
      const route = parseRoute(`#m/design/${section}`);
      assert.deepEqual(route, { kind: "managed", view: "design", section });
      assert.equal(toHash(route), `#m/design/${section}`);
    }
    for (const section of ["themes", "stories", "documents"]) {
      const route = parseRoute(`#m/design/${section}/${ID}`);
      assert.deepEqual(route, {
        kind: "managed",
        view: "design",
        section,
        id: ID,
      });
      assert.equal(toHash(route), `#m/design/${section}/${ID}`);
    }
    for (const hash of [
      `#m/design/artwork/${ID}`,
      "#m/design/colours",
      "#m/design/themes/not-an-id",
      `#m/design/themes/${ID}/more`,
    ])
      assert.deepEqual(parseRoute(hash), { kind: "managed", view: "design" });
  } finally {
    setManagedRoutes(false);
  }
});
