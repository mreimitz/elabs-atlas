/**
 * DG-348: the retiring local mode reads the active pack's starters layered under the user's
 * workspace. A workspace file wins; a pack file with no workspace counterpart is listed and
 * readable; writes, moves and trash act on workspace/ only, and pack/ is never written. The
 * neutral pack (no starters folder) shows the workspace only.
 *
 * node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/workspace-pack-layer.test.mjs
 */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = fileURLToPath(new URL("../../", import.meta.url));
// The harness chooses its pack by its folder contents, never by the caller's environment.
delete process.env.ATLAS_PACK;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const manifest = (id, starters) =>
  JSON.stringify({
    contract: 2,
    atlas: ">=0.1.0 <1.0.0",
    id,
    organization: { name: id, shortName: id },
    product: { name: "Atlas", wording: {} },
    theme: { schemes: { light: "light", dark: "dark" }, storagePrefix: id },
    starters,
  });

/** A copy of the local workspace modules beside a temporary workspace and packs. */
async function sandbox(t, files) {
  const dir = await fs.mkdtemp(join(tmpdir(), "atlas-pack-layer-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.symlink(join(app, "node_modules"), join(dir, "node_modules"));
  for (const name of [
    "workspace-fs.mjs",
    "component-lifecycle.mjs",
    "organization-pack.mjs",
    "organization-pack-starters.mjs",
  ]) {
    await fs.mkdir(join(dir, "server"), { recursive: true });
    await fs.copyFile(join(app, "server", name), join(dir, "server", name));
  }
  // The loader checks a pack's atlas range against its checkout's package.json version.
  await fs.copyFile(join(app, "package.json"), join(dir, "package.json"));
  await fs.mkdir(join(dir, "schema"));
  await fs.copyFile(
    join(app, "schema/organization-pack.v2.json"),
    join(dir, "schema/organization-pack.v2.json"),
  );
  await fs.mkdir(join(dir, "workspace"));
  for (const [path, content] of Object.entries(files)) {
    await fs.mkdir(dirname(join(dir, path)), { recursive: true });
    await fs.writeFile(join(dir, path), content);
  }
  const workspace = await import(
    pathToFileURL(join(dir, "server/workspace-fs.mjs")).href
  );
  return { dir, workspace };
}

const yaml = (title) => `diagram: "1"\ntitle: ${title}\nnodes: []\n`;
const packFiles = {
  "pack/neutral/pack.json": manifest("neutral", {}),
  "pack/acme/pack.json": manifest("acme", { folder: "workspace" }),
  "pack/acme/workspace/examples/acme-landscape.yaml": yaml("Acme landscape"),
  "pack/acme/workspace/examples/acme-landscape.thumb.png": PNG,
  "pack/acme/workspace/examples/shared.yaml": yaml("Pack version"),
  "pack/acme/workspace/components/Acme/app.yaml": yaml("Acme app"),
  "pack/acme/workspace/starters/tree/acme-tree.yaml": yaml("Acme tree"),
  "pack/acme/workspace/notes.yaml": yaml("Not a starter key"),
  "workspace/examples/shared.yaml": yaml("Workspace version"),
  "workspace/examples/zeta.yaml": yaml("Zeta"),
};

const snapshot = async (dir) => {
  const out = {};
  for (const entry of await fs.readdir(join(dir, "pack"), {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isFile()) {
      const file = join(entry.parentPath, entry.name);
      const stat = await fs.stat(file);
      out[file] =
        `${stat.mtimeMs}:${(await fs.readFile(file)).toString("base64")}`;
    }
  return out;
};

test("a pack-only starter is listed and read; a workspace file wins", async (t) => {
  const { workspace } = await sandbox(t, packFiles);
  const { folders, files } = await workspace.list();
  const paths = files.map((file) => file.path);
  assert.deepEqual(paths, [
    "components/Acme/app.yaml",
    "examples/acme-landscape.yaml",
    "examples/shared.yaml",
    "examples/zeta.yaml",
    "starters/tree/acme-tree.yaml",
  ]);
  assert.deepEqual(folders, [
    "components",
    "components/Acme",
    "examples",
    "starters",
    "starters/tree",
  ]);
  const landscape = files.find(
    (f) => f.path === "examples/acme-landscape.yaml",
  );
  assert.equal(landscape.title, "Acme landscape");
  assert.equal(landscape.kind, "diagram");
  assert.equal(landscape.hasThumb, true);
  assert.equal(
    files.find((f) => f.path === "components/Acme/app.yaml").kind,
    "component",
  );
  // The workspace copy of a key shadows the pack's.
  assert.equal(
    files.find((f) => f.path === "examples/shared.yaml").title,
    "Workspace version",
  );
  assert.equal(
    (await workspace.read("examples/shared.yaml")).text,
    yaml("Workspace version"),
  );
  assert.equal(
    (await workspace.read("examples/acme-landscape.yaml")).text,
    yaml("Acme landscape"),
  );
  assert.deepEqual(
    (await workspace.read("examples/acme-landscape.thumb.png")).bytes,
    PNG,
  );
  assert.equal(await workspace.exists("starters/tree/acme-tree.yaml"), true);
  assert.equal(
    await workspace.canonicalRel("components/Acme/app.yaml"),
    "components/Acme/app.yaml",
  );
  // Only starter keys of the pack are layered, never any other pack file.
  await assert.rejects(workspace.read("notes.yaml"), { status: 404 });
  await assert.rejects(workspace.read("pack.json"), { status: 404 });
});

test("saving a pack starter writes the workspace copy; the pack is never written", async (t) => {
  const { dir, workspace } = await sandbox(t, packFiles);
  const before = await snapshot(dir);
  const rel = "examples/acme-landscape.yaml";
  const opened = await workspace.read(rel);
  // A create over a pack starter is refused, as over a workspace file.
  await assert.rejects(workspace.write(rel, yaml("New"), { exclusive: true }), {
    status: 409,
  });
  await assert.rejects(workspace.checkCreate(rel), { status: 409 });
  // The autosave's conflict check holds against the pack file's mtime.
  await assert.rejects(
    workspace.write(rel, yaml("Edited"), { base: opened.mtime - 1000 }),
    { status: 409, extra: { code: "changed", mtime: opened.mtime } },
  );
  await assert.rejects(workspace.write(rel, yaml("Edited")), {
    status: 409,
  });
  const saved = await workspace.write(rel, yaml("Edited"), {
    base: opened.mtime,
  });
  assert.equal(saved.path, rel);
  assert.equal(
    await fs.readFile(join(dir, "workspace", rel), "utf8"),
    yaml("Edited"),
  );
  assert.equal((await workspace.read(rel)).text, yaml("Edited"));
  // Trash and move act on workspace/ only: a pack-only file is not found, and the pack is
  // untouched. Trashing the workspace copy brings the pack file back.
  await assert.rejects(workspace.trash("starters/tree/acme-tree.yaml"), {
    status: 404,
  });
  await assert.rejects(
    workspace.move("components/Acme/app.yaml", "components/moved.yaml"),
    { status: 404 },
  );
  await assert.rejects(workspace.move("examples/zeta.yaml", rel), {
    status: 409,
  });
  await assert.rejects(
    workspace.move("examples/zeta.yaml", "starters/tree/acme-tree.yaml"),
    { status: 409, extra: { code: "exists" } },
  );
  await workspace.trash(rel);
  assert.equal((await workspace.read(rel)).text, yaml("Acme landscape"));
  assert.deepEqual(await snapshot(dir), before);
});

test("the neutral pack layers nothing: the workspace only", async (t) => {
  const files = { ...packFiles };
  delete files["pack/acme/pack.json"];
  const { workspace } = await sandbox(t, files);
  const { folders, files: listed } = await workspace.list();
  assert.deepEqual(
    listed.map((file) => file.path),
    ["examples/shared.yaml", "examples/zeta.yaml"],
  );
  assert.deepEqual(folders, ["examples"]);
  await assert.rejects(workspace.read("examples/acme-landscape.yaml"), {
    status: 404,
  });
  assert.equal(await workspace.exists("starters/tree/acme-tree.yaml"), false);
});

test("a copy of the local modules without pack/ beside it layers nothing", async (t) => {
  const files = Object.fromEntries(
    Object.entries(packFiles).filter(([path]) => !path.startsWith("pack/")),
  );
  const { workspace } = await sandbox(t, files);
  assert.deepEqual(
    (await workspace.list()).files.map((file) => file.path),
    ["examples/shared.yaml", "examples/zeta.yaml"],
  );
});
