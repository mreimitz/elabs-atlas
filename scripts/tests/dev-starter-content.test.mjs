/**
 * DG-357: `pnpm dev` stages the starter content it seeds per organization pack. One shared
 * folder let a second dev server with another pack, started from the same checkout, replace
 * what the first server seeds: a neutral server then seeded the other pack's theme, story
 * design and components. Each pack is staged in its own process, as each dev server is one
 * (the theme values are the pack the process loaded). The other pack and its names come from
 * `pack/` and its manifest, so this file names no organization.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const devManaged = pathToFileURL(
  join(repoRoot, "scripts", "dev-managed.mjs"),
).href;
const cssLoader = pathToFileURL(
  join(repoRoot, "scripts", "register-css-test-loader.mjs"),
).href;
/** The first organization pack besides the neutral one, with the names it goes by. */
function otherPack() {
  for (const id of readdirSync(join(repoRoot, "pack")).sort()) {
    if (id === NEUTRAL_PACK) continue;
    let pack;
    try {
      pack = loadOrganizationPack({
        root: repoRoot,
        env: { ATLAS_PACK: id },
        log: null,
      });
    } catch {
      continue;
    }
    const { name, shortName } = pack.manifest.organization ?? {};
    return { id, names: [id, name, shortName].filter(Boolean) };
  }
  return null;
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Stages the dev starter content for `pack` in a fresh Node process; returns its result. */
async function stageInOwnProcess(pack, managedDir) {
  const script = `
    const { stageDevStarterContent } = await import(${JSON.stringify(devManaged)});
    const result = await stageDevStarterContent({
      root: ${JSON.stringify(repoRoot)},
      managedDir: ${JSON.stringify(managedDir)},
    });
    process.stdout.write(JSON.stringify(result));
  `;
  const { stdout } = await run(
    process.execPath,
    ["--import", cssLoader, "--input-type=module", "-e", script],
    {
      cwd: repoRoot,
      env: { ...process.env, ATLAS_PACK: pack },
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return JSON.parse(stdout);
}

async function filesBelow(directory) {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

const other = otherPack();

test(
  "staging another pack's dev starter content leaves the first pack's folder as it was",
  {
    skip: other ? false : "no organization pack besides the neutral one",
  },
  async (t) => {
    const marks = new RegExp(other.names.map(escape).join("|"), "i");
    const managedDir = await mkdtemp(join(tmpdir(), "atlas-dev-starter-"));
    t.after(() => rm(managedDir, { recursive: true, force: true }));

    const neutral = await stageInOwnProcess(NEUTRAL_PACK, managedDir);
    const before = new Map();
    for (const file of await filesBelow(neutral.directory))
      before.set(file, await readFile(file));
    assert.ok(before.size > 0, "the neutral pack stages starter content");

    const staged = await stageInOwnProcess(other.id, managedDir);
    assert.equal(neutral.packId, NEUTRAL_PACK);
    assert.equal(staged.packId, other.id);

    const after = await filesBelow(neutral.directory);
    assert.deepEqual(
      after.sort(),
      [...before.keys()].sort(),
      "the neutral folder keeps exactly its files",
    );
    const mentions = [];
    for (const file of after) {
      const bytes = await readFile(file);
      assert.ok(
        bytes.equals(before.get(file)),
        `${file} is unchanged after the other pack is staged`,
      );
      if (marks.test(bytes.toString("utf8"))) mentions.push(file);
    }
    assert.deepEqual(
      mentions,
      [],
      "no neutral starter file names the other pack",
    );

    // The other pack's own story design is what its folder holds, not the neutral one.
    const storyDesign = join("templates", "corporate.story-template.yaml");
    assert.notDeepEqual(
      await readFile(join(staged.directory, storyDesign)),
      await readFile(join(neutral.directory, storyDesign)),
      "the two packs stage different story designs",
    );
    assert.notEqual(
      staged.directory,
      neutral.directory,
      "each pack stages into its own folder",
    );
  },
);
