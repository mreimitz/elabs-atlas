import assert from "node:assert/strict";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  RUNTIME_DEPENDENCIES,
  stageManagedRuntime,
} from "../build-managed.mjs";

async function fixture(t) {
  const base = await mkdtemp(
    join(await realpath(tmpdir()), "atlas-runtime-modes-"),
  );
  t.after(() => rm(base, { recursive: true, force: true }));
  const source = join(base, "source");
  const output = join(base, "output");
  const files = {
    "package.json": JSON.stringify({
      dependencies: Object.fromEntries(
        RUNTIME_DEPENDENCIES.map((name) => [name, "1.0.0"]),
      ),
    }),
    "dist/.atlas-managed-build.json": '{"version":1,"mode":"managed"}',
    "dist/index.html": "runtime",
    ".managed/content-engine.mjs": "export {};",
    "schema/managed-api.v1.json": "{}",
    "server/managed/design-layouts.mjs": "export const layouts = [];",
    "src/settings/atlas-project/project.yaml": "name: Atlas\nslug: atlas\n",
    "src/settings/atlas-project/about.md": "About",
    "src/settings/release-notes.ts": "export const RELEASE_NOTES = [];",
    "src/settings/release-notes-document.ts":
      "export const releaseNotesDocument = () => '# Releases';",
    "public/icons/design/slide-logo.svg": "<svg/>",
  };
  // The catalog entries the active pack's starter products name (`vendor/slug`), one vendor file each.
  const entries = {};
  for (const { entry } of loadOrganizationPack({ log: null }).manifest.starters
    ?.products ?? []) {
    const [vendor, name] = entry.split("/");
    (entries[vendor] ??= []).push(name);
  }
  for (const [vendor, names] of Object.entries(entries))
    files[`catalog/${vendor}.yaml`] = names
      .map((name) => `${name}:\n  name: ${name}\n  icon: design/slide-logo\n`)
      .join("\n");
  for (const name of [
    "authoring-guidance",
    "catalog-core",
    "catalog-hierarchy",
    "compose-edits",
    "tables-and-keys-erd",
  ])
    files[`server/${name}.mjs`] = "export {};";
  for (const name of RUNTIME_DEPENDENCIES) {
    files[`node_modules/${name}/package.json`] = JSON.stringify({
      name,
      version: "1.0.0",
    });
    files[`node_modules/${name}/cli.js`] = "#!/usr/bin/env node\n";
  }
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), content);
  }
  return { base, source, output };
}
const mode = async (path) => (await lstat(path)).mode & 0o7777;

test("runtime staging makes copied files readable without modifying source modes or ownership", async (t) => {
  const { source, output } = await fixture(t);
  const file = "server/managed/design-layouts.mjs";
  await chmod(join(source, file), 0o600);
  await chmod(join(source, "dist"), 0o700);
  await chmod(join(source, "node_modules/pg/cli.js"), 0o710);
  await chmod(join(source, "dist/index.html"), 0o666);
  const before = await lstat(join(source, file));
  await stageManagedRuntime({ from: source, outDir: output });
  assert.equal(await mode(join(output, file)), 0o644);
  assert.equal(await mode(join(output, "dist")), 0o755);
  assert.equal(await mode(output), 0o755);
  assert.equal(await mode(join(output, "dist/index.html")), 0o644);
  assert.equal(await mode(join(output, "node_modules/pg/cli.js")), 0o755);
  assert.equal(await mode(join(source, file)), 0o600);
  assert.equal(await mode(join(source, "dist")), 0o700);
  assert.equal(await mode(join(source, "node_modules/pg/cli.js")), 0o710);
  assert.equal(
    await readFile(join(output, file), "utf8"),
    await readFile(join(source, file), "utf8"),
  );
  const after = await lstat(join(source, file));
  const staged = await lstat(join(output, file));
  assert.equal(after.ino, before.ino);
  assert.equal(after.uid, before.uid);
  assert.equal(after.gid, before.gid);
  assert.equal(staged.uid, before.uid);
  assert.equal(staged.gid, before.gid);
});

test("runtime mode normalization refuses copied symlinks without chmod of their target", async (t) => {
  const { base, source, output } = await fixture(t);
  const outside = join(base, "outside");
  await writeFile(outside, "untouched", { mode: 0o600 });
  await symlink(outside, join(source, "dist/escape"));
  await assert.rejects(
    stageManagedRuntime({ from: source, outDir: output }),
    /runtime artifact.*symlink/i,
  );
  assert.equal(await mode(outside), 0o600);
  assert.equal(await readFile(outside, "utf8"), "untouched");
});
