import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { layeredStarterContent } from "../../server/organization-pack-starters.mjs";

// The example diagrams `pnpm dev` imports into its seeded database must exist for every pack:
// they are chosen from the layered starter content, never named in the script (DG-348 moved the
// organization's examples into its pack and the fixed names stopped resolving).

const root = fileURLToPath(new URL("../../", import.meta.url));
const seedFiles = async (id) => {
  const { seedImportFiles } = await import("../dev-managed.mjs");
  return seedImportFiles(
    layeredStarterContent({ root, pack: loadOrganizationPack({ root, id }) }),
  );
};

test("the dev seed imports two existing example files with the neutral pack", async () => {
  const files = await seedFiles("neutral");
  assert.equal(files.length, 2);
  for (const file of files) {
    assert.equal(file.origin, "base");
    assert.match(file.key, /^examples\/[^/]+\.yaml$/);
    assert.ok(existsSync(file.file), file.file);
  }
});

test("the dev seed imports the examples a pack adds, before any base example", async () => {
  const { seedImportFiles } = await import("../dev-managed.mjs");
  const item = (key, origin) => ({ key, origin, file: `/x/${key}` });
  assert.deepEqual(
    seedImportFiles([
      item("components/a.yaml", "pack"),
      item("examples/a.yaml", "base"),
      item("examples/b.yaml", "pack-override"),
      item("examples/c.yaml", "pack"),
      item("examples/deep/d.yaml", "pack"),
      item("examples/e.yaml", "pack"),
      item("examples/f.yaml", "pack"),
    ]).map((file) => file.key),
    ["examples/c.yaml", "examples/e.yaml"],
  );
});

test("the dev seed imports existing example files with the default pack", async () => {
  const files = await seedFiles(undefined);
  assert.equal(files.length, 2);
  for (const file of files) assert.ok(existsSync(file.file), file.file);
});
