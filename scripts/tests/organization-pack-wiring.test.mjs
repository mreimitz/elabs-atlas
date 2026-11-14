// The organization pack's wiring into modules that existed before the pack
// (docs/organization-pack.md): the managed build's release-source rule and the Node
// unit-test loader. Imports only those modules and Node built-ins, so the change to each
// can be reverted on its own and these tests fail without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { releaseSourcePath } from "../managed-release-sources.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const NEUTRAL = "neutral";

test("managed bundles admit any file under pack/<id>/ except a split/ working folder", () => {
  assert.equal(releaseSourcePath("pack/acme/theme/light.css"), true);
  assert.equal(releaseSourcePath("pack/acme/brand/logo.svg?url"), true);
  assert.equal(releaseSourcePath("pack/acme/split/inventory.tsv"), false);
  assert.equal(releaseSourcePath("pack/acme/../other/x.css"), false);
  assert.equal(releaseSourcePath("pack/acme/.hidden/x.css"), false);
  assert.equal(releaseSourcePath("pack/README.md"), false);
  // Existing release content is unchanged.
  assert.equal(releaseSourcePath("catalog/parts/generic.yaml"), true);
  assert.equal(releaseSourcePath("workspace/examples/a.yaml"), false);
});

test("the Node test loader serves virtual:atlas-pack for the active pack and by ATLAS_PACK", async () => {
  const run = (env) =>
    promisify(execFile)(
      process.execPath,
      [
        "--import",
        "./scripts/register-css-test-loader.mjs",
        "--input-type=module",
        "-e",
        'const m = await import("virtual:atlas-pack"); await import("virtual:atlas-pack/styles"); console.log(JSON.stringify({ id: m.pack.id, same: m.default === m.pack, frozen: Object.isFrozen(m.pack.theme.schemes), email: m.brand.email }));',
      ],
      { cwd: root, env: { ...process.env, ...env } },
    );
  const neutral = JSON.parse((await run({ ATLAS_PACK: NEUTRAL })).stdout);
  assert.deepEqual(neutral, {
    id: NEUTRAL,
    same: true,
    frozen: true,
    email: {},
  });
  // The default rule, as an independent oracle: the only pack besides neutral, if one.
  const others = readdirSync(join(root, "pack")).filter(
    (name) =>
      name !== NEUTRAL && existsSync(join(root, "pack", name, "pack.json")),
  );
  if (others.length <= 1) {
    const fallback = JSON.parse((await run({ ATLAS_PACK: "" })).stdout);
    assert.equal(fallback.id, others[0] ?? NEUTRAL);
  }
  await assert.rejects(
    run({ ATLAS_PACK: "no-such-pack" }),
    /ATLAS_PACK names no pack/,
  );
});
