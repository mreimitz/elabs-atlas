// `atlas pack check` warns about a pack check that names a core folder in a path literal instead
// of reading the core through the pack test kit (scripts/pack-checks.mjs, corePathProbes; DG-529).
// A warning, not a refusal: the checks still run and the command still passes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as atlas from "../atlas.mjs";
import * as checks from "../pack-checks.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const acme = fileURLToPath(
  new URL("./fixtures/pack-contract-2/acme/", import.meta.url),
);

/** A tree with core folders, the acme pack and `files` (path to text) in its checks folder. */
function tree(files, { ownFolders = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-probes-"));
  for (const folder of ["src", "server", "scripts", "catalog", "docs"])
    mkdirSync(join(dir, folder));
  mkdirSync(join(dir, "test-kit"));
  mkdirSync(join(dir, "pack"));
  cpSync(acme, join(dir, "pack", "acme"), { recursive: true });
  mkdirSync(join(dir, "pack", "other"));
  for (const folder of ownFolders)
    mkdirSync(join(dir, "pack", "acme", folder), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, "pack", "acme", "checks", name, ".."), {
      recursive: true,
    });
    writeFileSync(join(dir, "pack", "acme", "checks", name), text);
  }
  return dir;
}

const probe = ({ file = "pack/acme/checks/a.test.mjs", ...rest }) => ({
  file,
  ...rest,
});

test("the core folders are the top-level folders, without the kit's", () => {
  const dir = tree({});
  try {
    writeFileSync(join(dir, "README.md"), "a file, not a folder");
    symlinkSync(join(dir, "src"), join(dir, "linked"), "dir");
    symlinkSync(join(dir, "missing"), join(dir, "dangling"), "dir");
    assert.deepEqual(checks.coreFolders(dir), [
      "catalog",
      "docs",
      "linked",
      "pack",
      "scripts",
      "server",
      "src",
    ]);
    // Several roots: the union (atlas.mjs passes its own root and the pack root).
    const other = mkdtempSync(join(tmpdir(), "atlas-pack-probes-"));
    mkdirSync(join(other, "planning"));
    assert.ok(checks.coreFolders(dir, other).includes("planning"));
    assert.deepEqual(checks.coreFolders(join(dir, "absent")), []);
    rmSync(other, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // This repository: every tracked top-level folder but the kit's is a core folder.
  const tracked = new Set(
    execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
      .split("\0")
      .filter((file) => file.includes("/"))
      .map((file) => file.split("/")[0]),
  );
  const folders = checks.coreFolders(root);
  for (const folder of tracked)
    if (folder !== "test-kit")
      assert.ok(folders.includes(folder), `${folder} is a core folder`);
  assert.ok(!folders.includes("test-kit"));
});

test("a path literal naming a core folder is a probe; the kit, the pack's own folder and data are not", () => {
  const dir = tree(
    {
      "a.test.mjs": [
        'import { core } from "@atlas/pack-test-kit";', // 1
        'import local from "./helper.mjs";', // 2
        'const a = "../../../src/spec/index.ts";', // 3 relative, into src/
        'const b = "src/spec/index.ts";', // 4 bare
        "const c = `${process.cwd()}/server/catalog-core.mjs`;", // 5 after a substitution
        'const d = "/app/scripts/atlas.mjs";', // 6 the image path
        'const e = "../../../";', // 7 the repository root
        'const f = "../../other/pack.json";', // 8 another pack
        'const g = "../brand/logo.svg";', // 9 the pack's own folder
        'const h = "pack/acme/brand/logo.svg";', // 10 the pack's own folder, bare
        'const i = "test-kit/index.mjs";', // 11 the kit
        'const j = "catalog/aws-s3";', // 12 a catalog reference: data
        'const k = "catalog/parts/s3.yaml";', // 13 a catalog file
        'const l = "src";', // 14 a word, no path
        'const m = "see src/spec for details";', // 15 prose
        'const n = "/etc/hosts";', // 16 absolute, not the image
        'const o = await import("../../../server/x.mjs");', // 17 a specifier: the import scan's
        'export { p } from "../../../src/p.mjs";', // 18 a specifier
        "const q = `docs/${name}.md`;", // 19 a template head
        'const r = "workspace/examples/a.yaml";', // 20 not a core folder here
      ].join("\n"),
    },
    { ownFolders: [] },
  );
  try {
    assert.deepEqual(checks.corePathProbes({ root: dir, id: "acme" }), [
      probe({ line: 3, literal: "../../../src/spec/index.ts", folder: "src/" }),
      probe({ line: 4, literal: "src/spec/index.ts", folder: "src/" }),
      probe({
        line: 5,
        literal: "/server/catalog-core.mjs",
        folder: "server/",
      }),
      probe({ line: 6, literal: "/app/scripts/atlas.mjs", folder: "scripts/" }),
      probe({ line: 7, literal: "../../../", folder: "." }),
      probe({
        line: 8,
        literal: "../../other/pack.json",
        folder: "pack/other/",
      }),
      probe({ line: 13, literal: "catalog/parts/s3.yaml", folder: "catalog/" }),
      probe({ line: 19, literal: "docs/", folder: "docs/" }),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a fixture name the kit reads is no probe; the scan's fixture roots are the kit's (kit 1.2.0)", async () => {
  const { FIXTURE_ROOTS } = await import("../../test-kit/fixtures/layers.mjs");
  assert.deepEqual([...checks.KIT_FIXTURE_ROOTS], FIXTURE_ROOTS);
  const dir = tree({
    "f.test.mjs": [
      'const a = "tests/fixtures/stories/minimal-mixed.md";', // 1 a kit fixture name
      'const b = "scripts/fixtures/layout-quality/";', // 2 a kit fixture folder
      'const c = "scripts/tests/fixtures/banking-model.json";', // 3 a kit fixture name
      'const d = "tests/other/x.md";', // 4 tests/, but no fixture root
      'const e = "scripts/register-css-test-loader.mjs";', // 5 a core script
      'const f = "../../../tests/fixtures/stories/x.md";', // 6 relative: a read, not a name
    ].join("\n"),
  });
  for (const folder of ["tests"]) mkdirSync(join(dir, folder));
  try {
    assert.deepEqual(
      checks.corePathProbes({ root: dir, id: "acme" }),
      [
        probe({ line: 4, literal: "tests/other/x.md", folder: "tests/" }),
        probe({
          line: 5,
          literal: "scripts/register-css-test-loader.mjs",
          folder: "scripts/",
        }),
        probe({
          line: 6,
          literal: "../../../tests/fixtures/stories/x.md",
          folder: "tests/",
        }),
      ].map((p) => ({ ...p, file: "pack/acme/checks/f.test.mjs" })),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bare literal naming a folder the pack has itself is the pack's own", () => {
  const dir = tree(
    { "b.test.mjs": 'const a = "src/x.yaml";\nconst b = "./src/x.yaml";\n' },
    { ownFolders: ["src"] },
  );
  try {
    // The bare one reads the pack's own src/; the relative one stays inside checks/.
    assert.deepEqual(checks.corePathProbes({ root: dir, id: "acme" }), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a Vite query is no part of the path, and a literal written against another base names the root", () => {
  const dir = tree({
    "q.test.mjs": [
      'const a = "../../pack/acme/workspace/x.yaml?raw";', // 1 against the repository root
      'const b = "catalog/aws-s3.yaml?raw";', // 2 a catalog file, with a query
      'const c = "../../../src/x.ts?raw";', // 3 into src/, with a query
      'const d = "../brand/logo.svg?url";', // 4 the pack's own folder
      'const e = "../../absent/x.yaml";', // 5 climbs into pack/, names no pack
      'const f = "?raw";', // 6 a query alone
    ].join("\n"),
  });
  try {
    assert.deepEqual(checks.corePathProbes({ root: dir, id: "acme" }), [
      probe({
        file: "pack/acme/checks/q.test.mjs",
        line: 1,
        literal: "../../pack/acme/workspace/x.yaml?raw",
        folder: ".",
      }),
      probe({
        file: "pack/acme/checks/q.test.mjs",
        line: 2,
        literal: "catalog/aws-s3.yaml?raw",
        folder: "catalog/",
      }),
      probe({
        file: "pack/acme/checks/q.test.mjs",
        line: 3,
        literal: "../../../src/x.ts?raw",
        folder: "src/",
      }),
      probe({
        file: "pack/acme/checks/q.test.mjs",
        line: 5,
        literal: "../../absent/x.yaml",
        folder: ".",
      }),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the neutral pack's checks name no core folder", () => {
  assert.deepEqual(
    checks.corePathProbes({
      root,
      id: "neutral",
      folders: checks.coreFolders(root),
    }),
    [],
  );
});

test("atlas pack check warns about each probe, naming file, line and literal, and still passes", async () => {
  const dir = tree({
    "a.test.mjs": [
      'import test from "node:test";',
      'const file = "../../../src/spec/index.ts";',
      'test("reads", () => file);',
    ].join("\n"),
  });
  try {
    let stdout = "";
    let stderr = "";
    const calls = [];
    const status = await atlas.main(["pack", "check", "--pack", "acme"], {
      packRoot: dir,
      env: {},
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
      run: (command, args) => {
        calls.push(args);
        return 0;
      },
    });
    assert.equal(status, 0, stderr);
    assert.equal(
      stderr,
      'pack/acme/checks/a.test.mjs:2: warning: "../../../src/spec/index.ts" names the core folder src/; a pack check reads the core through @atlas/pack-test-kit.\n' +
        "Pack acme: 1 warning; its checks name core folders.\n",
    );
    assert.equal(calls.length, 1, "the checks still run");
    assert.match(stdout, /^Pack acme: valid; 1 own check file passed\.\n$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("atlas pack check names a probe scan that fails, and still runs the checks", async () => {
  const dir = tree({ "a.test.mjs": 'import test from "node:test";\n' });
  try {
    let stdout = "";
    let stderr = "";
    const calls = [];
    const status = await atlas.main(["pack", "check", "--pack", "acme"], {
      packRoot: dir,
      env: {},
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
      run: (command, args) => {
        calls.push(args);
        return 0;
      },
      probeScan: () => {
        throw new Error("the parser broke");
      },
    });
    assert.equal(status, 0, stderr);
    assert.equal(
      stderr,
      "Pack acme: probe scan skipped (the parser broke); its checks still run.\n",
    );
    assert.equal(calls.length, 1, "the checks still run");
    assert.match(stdout, /^Pack acme: valid; 1 own check file passed\.\n$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
