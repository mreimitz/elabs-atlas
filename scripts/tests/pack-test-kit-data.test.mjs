// The pack test kit's data (test-kit/data.mjs, DG-529): the staged copy the builder image carries
// at test-kit/data/ builds the same authoring package and holds the same presentation fixtures as
// the checkout, and the kit reads the checkout place first, the staged copy where the checkout
// place is absent (the builder). The image side: scripts/tests/builder-image.test.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build, packBuildOptions, sourceRoot } from "../authoring-package.mjs";
import * as kitData from "../../test-kit/data.mjs";
import { dockerignoreAdmits } from "../builder-parity.mjs";

const {
  dataFiles,
  dataRoot,
  located,
  PRESENTATION_FIXTURES,
  STAGED_DATA,
  stageData,
} = kitData;
// The carried fixture sets (DG-529 fixtures); absent before them, so the tests reading them fail.
const FIXTURE_DATA = kitData.FIXTURE_DATA ?? {};
const carries = kitData.carries ?? (() => false);
/** The carried fixture folders of a scratch tree, empty: staging needs each to exist. */
const fixtureFolders = (dir) => {
  for (const set of Object.values(FIXTURE_DATA))
    mkdirSync(join(dir, set.checkout), { recursive: true });
};

const root = fileURLToPath(new URL("../../", import.meta.url));
// The package writer refuses a symlinked path (macOS /var is one).
const scratch = () =>
  realpathSync(mkdtempSync(join(tmpdir(), "atlas-kit-data-")));

test("the staged authoring sources build exactly the checkout's authoring package", async () => {
  const out = scratch();
  try {
    const counts = stageData(out, root);
    const files = dataFiles(root);
    assert.deepEqual(
      counts,
      Object.fromEntries(
        Object.entries(files).map(([name, list]) => [name, list.length]),
      ),
    );
    assert.deepEqual(Object.keys(files), [
      "authoring",
      ...Object.keys(FIXTURE_DATA),
    ]);
    const options = await packBuildOptions(root);
    assert.equal(
      JSON.stringify(build(join(out, "authoring"), options)),
      JSON.stringify(build(root, options)),
    );
    for (const file of files.presentations)
      assert.equal(
        readFileSync(join(out, "presentations", file), "utf8"),
        readFileSync(join(root, PRESENTATION_FIXTURES, file), "utf8"),
        file,
      );
    assert.ok(files.presentations.includes("expected.json"));
    assert.ok(files.presentations.some((f) => f.startsWith("lint/")));
    // Every carried fixture set: each file staged unchanged, and only the files it holds.
    assert.ok(Object.keys(FIXTURE_DATA).length > 0, "the kit carries fixtures");
    for (const [name, set] of Object.entries(FIXTURE_DATA)) {
      assert.ok(files[name].length > 0, `${name} stages files`);
      for (const file of files[name]) {
        assert.ok(carries(name, file), `${name}: ${file}`);
        assert.equal(
          readFileSync(join(out, name, file), "utf8"),
          readFileSync(join(root, set.checkout, file), "utf8"),
          `${name}: ${file}`,
        );
      }
    }
    assert.deepEqual(files.model, ["banking-model.json"]);
    assert.deepEqual(files["story-template-harness"], ["fixtures.mjs"]);
    assert.ok(files["story-player"].includes("til-layers-embed.mjs"));
    assert.ok(
      !files["story-player"].some(
        (f) => f.includes("/") || f.endsWith(".ts") || f.endsWith(".png"),
      ),
      "the story player's baselines and Vite entries stay out",
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the kit reads the checkout place first and the staged copy only where the checkout lacks it", () => {
  const dir = scratch();
  try {
    const write = (path) => {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), "{}");
    };
    // Neither: the checkout place, so a read names the file a checkout would have.
    assert.equal(
      dataRoot("presentations", dir),
      join(dir, PRESENTATION_FIXTURES),
    );
    write(`${STAGED_DATA}/presentations/expected.json`);
    write(`${STAGED_DATA}/authoring/mcp/authoring-package.json`);
    write(`${STAGED_DATA}/authoring/mcp/skills/atlas/SKILL.md`);
    // The builder: only the staged copy.
    assert.equal(
      dataRoot("presentations", dir),
      join(dir, STAGED_DATA, "presentations"),
    );
    assert.equal(
      dataRoot("authoring", dir),
      join(dir, STAGED_DATA, "authoring"),
    );
    assert.equal(
      located("mcp/skills", dir),
      join(dir, STAGED_DATA, "authoring", "mcp/skills"),
    );
    assert.equal(located("public/icons", dir), join(dir, "public/icons"));
    // A checkout: its own place wins.
    write(`${PRESENTATION_FIXTURES}/expected.json`);
    write("mcp/authoring-package.json");
    write("mcp/skills/atlas/SKILL.md");
    assert.equal(
      dataRoot("presentations", dir),
      join(dir, PRESENTATION_FIXTURES),
    );
    assert.equal(dataRoot("authoring", dir), join(dir, ""));
    assert.equal(located("mcp/skills", dir), join(dir, "mcp/skills"));
    assert.throws(() => dataRoot("other", dir), /Unknown kit data set/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("staging refuses a path outside its set and a source that is not a regular file", () => {
  const dir = scratch();
  const out = scratch();
  try {
    fixtureFolders(dir);
    const write = (path, text = "x") => {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    write(`${PRESENTATION_FIXTURES}/expected.json`, "{}");
    write("mcp/skills/atlas/SKILL.md");
    write(
      "mcp/authoring-package.json",
      JSON.stringify({ sources: ["../outside.md"] }),
    );
    assert.throws(() => stageData(out, dir), /Unsafe kit data path/);
    write("real.md");
    symlinkSync(join(dir, "real.md"), join(dir, "linked.md"));
    write(
      "mcp/authoring-package.json",
      JSON.stringify({ sources: ["linked.md"] }),
    );
    assert.throws(() => stageData(out, dir), /not a regular file/);
    // A link among the served skills or the fixtures is refused, not skipped.
    write("mcp/authoring-package.json", JSON.stringify({ sources: [] }));
    symlinkSync(join(dir, "real.md"), join(dir, "mcp/skills/atlas/linked.md"));
    assert.throws(() => dataFiles(dir), /is a symbolic link/);
    assert.throws(() => stageData(out, dir), /is a symbolic link/);
    rmSync(join(dir, "mcp/skills/atlas/linked.md"));
    symlinkSync(
      join(dir, "real.md"),
      join(dir, PRESENTATION_FIXTURES, "linked.json"),
    );
    assert.throws(() => stageData(out, dir), /is a symbolic link/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("staging refuses a file reached through a symlinked folder", () => {
  const dir = scratch();
  const outside = scratch();
  const out = scratch();
  try {
    fixtureFolders(dir);
    mkdirSync(join(dir, PRESENTATION_FIXTURES), { recursive: true });
    writeFileSync(join(dir, PRESENTATION_FIXTURES, "expected.json"), "{}");
    mkdirSync(join(outside, "atlas"));
    writeFileSync(join(outside, "atlas/SKILL.md"), "outside");
    mkdirSync(join(dir, "mcp"));
    symlinkSync(outside, join(dir, "mcp/skills"), "dir");
    writeFileSync(
      join(dir, "mcp/authoring-package.json"),
      JSON.stringify({ sources: ["mcp/skills/atlas/SKILL.md"] }),
    );
    assert.throws(() => stageData(out, dir), /leaves its folder/);
  } finally {
    for (const folder of [dir, outside, out])
      rmSync(folder, { recursive: true, force: true });
  }
});

test("a dotfile or dot folder among the served skills or the fixtures is skipped as local junk", () => {
  const dir = scratch();
  const out = scratch();
  try {
    fixtureFolders(dir);
    const write = (path, text = "x") => {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    write(`${PRESENTATION_FIXTURES}/expected.json`, "{}");
    write(`${PRESENTATION_FIXTURES}/lint/a.yaml`);
    write(`${PRESENTATION_FIXTURES}/.DS_Store`);
    write(`${PRESENTATION_FIXTURES}/lint/.cache/a.yaml`);
    write("mcp/skills/atlas/SKILL.md");
    write("mcp/skills/.DS_Store");
    write("mcp/skills/atlas/.SKILL.md.swp");
    write("mcp/authoring-package.json", JSON.stringify({ sources: [] }));
    const files = dataFiles(dir);
    assert.deepEqual(files.presentations, ["expected.json", "lint/a.yaml"]);
    assert.deepEqual(files.authoring, [
      "mcp/authoring-package.json",
      "mcp/skills/atlas/SKILL.md",
    ]);
    stageData(out, dir);
    assert.equal(existsSync(join(out, "presentations/.DS_Store")), false);
    assert.equal(
      existsSync(join(out, "authoring/mcp/skills/.DS_Store")),
      false,
    );
    // A carried fixture folder the tree lacks is refused, never staged as an empty set.
    rmSync(join(dir, FIXTURE_DATA.dialect.checkout), { recursive: true });
    assert.throws(() => dataFiles(dir), /Kit data set dialect: .* is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("the authoring package command line builds and checks from the staged copy in a builder-shaped tree", async () => {
  // The builder's /app: the command and the pack and server code it loads, no mcp/ or docs/,
  // and the kit's staged copy at test-kit/data/authoring/.
  const app = scratch();
  try {
    mkdirSync(join(app, "scripts"));
    cpSync(
      join(root, "scripts/authoring-package.mjs"),
      join(app, "scripts/authoring-package.mjs"),
    );
    mkdirSync(join(app, "test-kit"));
    cpSync(join(root, "test-kit/data.mjs"), join(app, "test-kit/data.mjs"));
    symlinkSync(join(root, "server"), join(app, "server"), "dir");
    cpSync(join(root, "pack/neutral"), join(app, "pack/neutral"), {
      recursive: true,
    });
    stageData(join(app, STAGED_DATA), root);
    assert.equal(existsSync(join(app, "mcp")), false);
    assert.equal(existsSync(join(app, "docs")), false);
    assert.equal(sourceRoot(app), join(app, STAGED_DATA, "authoring"));
    const env = { ...process.env, ATLAS_PACK: "neutral" };
    const cli = (...args) =>
      execFileSync(
        process.execPath,
        [join(app, "scripts/authoring-package.mjs"), ...args],
        { cwd: app, env, encoding: "utf8", timeout: 30000 },
      ).trim();
    const expected = build(
      root,
      await packBuildOptions(root, { env: { ATLAS_PACK: "neutral" } }),
    ).sha256;
    assert.equal(cli("build", join(app, "bundle.json")), expected);
    assert.equal(cli("check", join(app, "bundle.json")), expected);
    // A stale bundle is still refused: one file changed and every hash made consistent again,
    // so only the comparison with the staged sources can tell.
    const bundle = JSON.parse(readFileSync(join(app, "bundle.json"), "utf8"));
    const digest = (value) => createHash("sha256").update(value).digest("hex");
    const changed = bundle.files.find(
      (file) => file.path === "skills/atlas/references/tools.md",
    );
    changed.content += "\nA line the sources do not have.\n";
    changed.bytes = Buffer.byteLength(changed.content);
    changed.sha256 = digest(changed.content);
    const { sha256: _old, ...payload } = bundle;
    bundle.sha256 = digest(`${JSON.stringify(payload, null, 2)}\n`);
    writeFileSync(join(app, "stale.json"), JSON.stringify(bundle));
    assert.throws(
      () => cli("check", join(app, "stale.json")),
      (error) =>
        error.stderr ===
        "Authoring package: Stale authoring package; regenerate from the canonical manifest and sources\n",
    );
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("the command line's source folder: the checkout first, the staged copy only without one", () => {
  const dir = scratch();
  try {
    const write = (path) => {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), "{}");
    };
    assert.equal(sourceRoot(dir), dir);
    write(`${STAGED_DATA}/authoring/mcp/authoring-package.json`);
    assert.equal(sourceRoot(dir), join(dir, STAGED_DATA, "authoring"));
    assert.equal(sourceRoot(dir), dataRoot("authoring", dir));
    write("mcp/authoring-package.json");
    assert.equal(sourceRoot(dir), dir);
    assert.equal(join(sourceRoot(dir), ""), dataRoot("authoring", dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The sets .dockerignore does not admit yet: none (the dialect fixtures are admitted after the
// re-applied `__fixtures__` exclusion).
const NOT_YET_ADMITTED = [];

test(".dockerignore admits every carried fixture file and nothing beside it", () => {
  const ignore = readFileSync(join(root, ".dockerignore"), "utf8").split("\n");
  const files = dataFiles(root);
  assert.ok(Object.keys(FIXTURE_DATA).length > 0, "the kit carries fixtures");
  for (const [name, set] of Object.entries(FIXTURE_DATA)) {
    const refused = files[name].filter(
      (file) => !dockerignoreAdmits(ignore, `${set.checkout}/${file}`),
    );
    if (NOT_YET_ADMITTED.includes(name))
      assert.equal(refused.length, files[name].length, `${name} is refused`);
    else assert.deepEqual(refused, [], `${name}: refused by .dockerignore`);
  }
  for (const path of [
    "tests/fixtures/stories/.env",
    "tests/fixtures/story-ops/a.key",
    "tests/fixtures/design/node_modules/a/index.js",
    "tests/fixtures/story-player/x.test.mjs",
    "tests/fixtures/story-player/chrome-baselines/strip-1280-dark.png",
    "tests/fixtures/story-player/story-store-entry.ts",
    "tests/story-template-harness/main.tsx",
    "scripts/tests/fixtures/tree-entry.ts",
    "scripts/fixtures/kind-baseline/credentials.json",
    "scripts/fixtures/layout-quality/__fixtures__/a.yaml",
    "tests/fixtures/story-sessions/studio-session.json",
  ])
    assert.equal(dockerignoreAdmits(ignore, path), false, path);
});

test("the authoring package names a kit without STAGED_DATA instead of reading a wrong folder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-kit-staged-"));
  try {
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, "test-kit"));
    cpSync(
      fileURLToPath(new URL("../authoring-package.mjs", import.meta.url)),
      join(dir, "scripts", "authoring-package.mjs"),
    );
    writeFileSync(
      join(dir, "test-kit", "data.mjs"),
      "export const DATA_SETS = {};\n",
    );
    await assert.rejects(
      import(`${join(dir, "scripts", "authoring-package.mjs")}?no-staged`),
      (error) =>
        /test-kit\/data\.mjs exports no STAGED_DATA/.test(error.message) &&
        /staged sources/.test(error.message),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
