// The pack test kit's fixture names (test-kit/fixtures.mjs, docs/organization-pack.md, "Fixtures",
// DG-529): the carried base fixtures layered with a pack's `checks/fixtures/`, a name in both
// places refused, every fixture set and fixture module, every misuse refused with
// PackTestKitError, and the same answers in a builder-shaped tree that holds only the kit's
// staged data. Layering is shown with the neutral pack and with a temporary copy of it, never with
// a real edition. The kit is imported through its index, the one module every kit version has.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const kit = await import("../../test-kit/index.mjs");
const { PackTestKitError } = kit;
const neutral = { id: "neutral" };
const at = (...parts) => join(root, ...parts);

/** What `fn` threw (or rejected with); fails when it returned. */
async function refusal(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  assert.fail("expected a refusal");
}

async function refuses(fn, pattern) {
  const error = await refusal(fn);
  assert.ok(
    error instanceof PackTestKitError,
    `a PackTestKitError, not ${error?.name}: ${error?.message}`,
  );
  assert.match(error.message, /^Pack test kit: /);
  if (pattern) assert.match(error.message, pattern);
}

test("fixturePath, readFixture and fixtureEntries layer the carried base fixtures with the neutral pack's", async () => {
  // A base fixture: its checkout file in a source checkout.
  const mixed = "tests/fixtures/stories/minimal-mixed.md";
  assert.equal(kit.fixturePath(mixed, neutral), at(mixed));
  assert.equal(
    await kit.readFixture(mixed, neutral),
    readFileSync(at(mixed), "utf8"),
  );
  assert.equal(
    kit.readFixtureSync(mixed, neutral),
    readFileSync(at(mixed), "utf8"),
  );
  // A pack fixture: the neutral pack keeps its own deck and theme beside its checks.
  for (const rel of [
    "presentations/pilot-ai-analysis.md",
    "design/theme-marketecture.yaml",
  ]) {
    const own = at("pack/neutral/checks/fixtures", rel);
    assert.equal(kit.fixturePath(`tests/fixtures/${rel}`, neutral), own);
    assert.equal(
      await kit.readFixture(`tests/fixtures/${rel}`, neutral),
      readFileSync(own, "utf8"),
    );
    assert.equal(
      kit.readFixtureSync(`tests/fixtures/${rel}`, neutral),
      readFileSync(own, "utf8"),
    );
  }
  // A folder: the base names and the pack's, `{ name, file }` sorted by name.
  const design = kit.fixtureEntries("tests/fixtures/design/", neutral);
  assert.deepEqual(
    design.map((e) => e.name),
    [
      ...readdirSync(at("tests/fixtures/design")),
      "theme-marketecture.yaml",
    ].sort(),
  );
  assert.equal(
    design.find((e) => e.name === "theme-marketecture.yaml").file,
    at("pack/neutral/checks/fixtures/design/theme-marketecture.yaml"),
  );
  // The story player's folder shows only its carried files: no baselines, no Vite entries.
  const player = kit
    .fixtureEntries("tests/fixtures/story-player", neutral)
    .map((e) => e.name);
  assert.ok(player.includes("til-layers.yaml"));
  assert.ok(player.includes("box-slide.md"));
  assert.ok(!player.some((name) => name.endsWith(".ts")));
  // The sections folder: the base files plus the pack's pilot fixtures (DG-294).
  const sections = kit.fixtureEntries(
    "tests/fixtures/stories/sections/",
    neutral,
  );
  const packSections = readdirSync(
    at("pack/neutral/checks/fixtures/stories/sections"),
  );
  assert.ok(packSections.includes("pilot-sections.md"));
  assert.ok(packSections.includes("pilot-island.md"));
  assert.deepEqual(
    sections.map((e) => e.file),
    [
      ...readdirSync(at("tests/fixtures/stories/sections"), {
        withFileTypes: true,
      })
        .filter((e) => e.isFile())
        .map((e) => ({
          name: e.name,
          file: at("tests/fixtures/stories/sections", e.name),
        })),
      ...packSections.map((name) => ({
        name,
        file: at("pack/neutral/checks/fixtures/stories/sections", name),
      })),
    ]
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .map((e) => e.file),
  );
  // The other fixtures folders.
  assert.equal(
    kit.fixturePath("scripts/tests/fixtures/banking-model.json", neutral),
    at("scripts/tests/fixtures/banking-model.json"),
  );
  assert.ok(
    kit
      .fixtureEntries("scripts/fixtures/layout-quality/", neutral)
      .some((e) => e.name.endsWith(".yaml")),
  );
});

test("a fixture outside the carried sets, a missing one and an unsafe path are refused", async () => {
  // Present in the checkout, but not carried into the builder image: refused here too.
  await refuses(
    () =>
      kit.fixturePath(
        "tests/fixtures/story-sessions/studio-session.json",
        neutral,
      ),
    /does not carry/,
  );
  await refuses(
    () => kit.readFixture("scripts/tests/fixtures/tree-entry.ts", neutral),
    /does not carry/,
  );
  await refuses(
    () => kit.readFixtureSync("scripts/tests/fixtures/tree-entry.ts", neutral),
    /does not carry/,
  );
  await refuses(() => kit.readFixtureSync("../package.json"), /fixture path/);
  await refuses(
    () => kit.fixturePath("tests/fixtures/stories/no-such-story.md", neutral),
    /No fixture/,
  );
  for (const path of [
    "tests/fixtures/stories/../../../package.json",
    "/etc/passwd",
    "tests\\fixtures\\stories\\minimal-mixed.md",
    "tests/fixtures//stories/minimal-mixed.md",
    "./tests/fixtures/stories/minimal-mixed.md",
    "",
    42,
  ])
    await refuses(() => kit.fixturePath(path, neutral), /fixture path/);
  for (const path of ["src/main.ts", "tests/fixtures", "package.json"])
    await refuses(
      () => kit.fixturePath(path, neutral),
      /not below a fixtures folder/,
    );
  await refuses(
    () => kit.fixtureEntries("tests/fixtures/../server/", neutral),
    /fixture path/,
  );
  // Options: only `id` (and `layer` for a set), and `id` must name a pack.
  await refuses(
    () =>
      kit.fixturePath("tests/fixtures/stories/minimal-mixed.md", {
        root: "/",
      }),
    /unknown fixture option "root"/,
  );
  await refuses(
    () =>
      kit.fixturePath("tests/fixtures/stories/minimal-mixed.md", {
        id: "no-such-pack",
      }),
    /no pack "no-such-pack"/,
  );
  await refuses(
    () => kit.fixtureSet("stories", { layer: "top" }),
    /layer "top"/,
  );
});

test("fixtureSet gives each named set as one layered folder, or one layer", () => {
  const files = (dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) =>
        relative(dir, join(e.parentPath ?? e.path, e.name))
          .split("\\")
          .join("/"),
      )
      .sort();
  const bases = {
    dialect: "src/spec/dialect/__fixtures__",
    "kind-corpus": "scripts/fixtures/kind-baseline/corpus",
    stories: "tests/fixtures/stories",
    "story-operations": "tests/fixtures/story-ops",
    presentations: "tests/fixtures/presentations",
  };
  const packs = {
    dialect: "dialect",
    "kind-corpus": "kind-baseline/corpus",
    stories: "stories",
    "story-operations": "story-ops",
    presentations: "presentations",
  };
  for (const [name, base] of Object.entries(bases)) {
    assert.equal(kit.fixtureSet(name, { ...neutral, layer: "base" }), at(base));
    const own = at("pack/neutral/checks/fixtures", packs[name]);
    assert.equal(kit.fixtureSet(name, { ...neutral, layer: "pack" }), own);
    const layered = kit.fixtureSet(name, neutral);
    assert.ok(
      layered.startsWith(realpathSync(tmpdir())) ||
        layered.startsWith(tmpdir()),
    );
    const expected = [
      ...files(at(base)),
      ...(existsSync(own) ? files(own) : []),
    ].sort();
    assert.deepEqual(files(layered), expected, name);
  }
  // The neutral pack's deck is in the layered presentations, beside the base expectations.
  const decks = files(kit.fixtureSet("presentations", neutral));
  assert.ok(decks.includes("pilot-ai-analysis.md"));
  assert.ok(decks.includes("expected.json"));
  // The kind catalog: one merged JSON file, the base entries and the pack's, by name.
  const catalog = at("scripts/fixtures/kind-baseline/catalog.json");
  assert.equal(kit.fixtureSet("kind-catalog", { layer: "base" }), catalog);
  assert.equal(
    kit.fixtureSet("kind-catalog", { ...neutral, layer: "pack" }),
    at("pack/neutral/checks/fixtures/kind-baseline/catalog.json"),
  );
  const merged = JSON.parse(
    readFileSync(kit.fixtureSet("kind-catalog", neutral), "utf8"),
  );
  assert.deepEqual(
    merged.map((e) => e.name),
    JSON.parse(readFileSync(catalog, "utf8"))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b)),
  );
});

test("an unknown fixture set or module is refused, naming the published ones", async () => {
  await refuses(
    () => kit.fixtureSet("kind-baseline"),
    /fixture set "kind-baseline" is not published \(published: dialect, kind-corpus, kind-catalog, stories, story-operations, presentations\)/,
  );
  await refuses(() => kit.fixtureSet("__proto__"), /is not published/);
  await refuses(
    () => kit.fixtureModule("managed-ui-fixtures"),
    /fixture module "managed-ui-fixtures" is not published/,
  );
  await refuses(() => kit.fixtureModule("toString"), /is not published/);
});

test("fixtureModule loads every named fixture module with the core tests' exports", async () => {
  const same = async (name, path) => {
    const own = await kit.fixtureModule(name);
    const core = await import(at(path));
    assert.deepEqual(Object.keys(own).sort(), Object.keys(core).sort(), name);
    return own;
  };
  const story = await same(
    "story-fixtures",
    "scripts/tests/helpers/story-fixtures.mjs",
  );
  assert.equal(typeof story.storyOf, "function");
  assert.equal(typeof story.serialize, "function");
  const collab = await same(
    "managed-ui-collab",
    "scripts/tests/helpers/managed-ui-collab-fixtures.mjs",
  );
  assert.equal(typeof collab.review, "function");
  assert.equal(typeof collab.renderSnapshot, "function");
  // The data modules are the checkout's own files in a source checkout.
  const embed = await same(
    "til-layers-embed",
    "tests/fixtures/story-player/til-layers-embed.mjs",
  );
  assert.ok("fixtureEmbed" in embed);
  const scene = await same(
    "slide-scene",
    "tests/fixtures/story-player/slide-scene.mjs",
  );
  assert.ok("pilotSlideManifest" in scene);
  const canvas = await same(
    "canvas-scenes",
    "tests/fixtures/story-player/canvas-scenes.mjs",
  );
  assert.equal(typeof canvas.CANVAS_SCENE_IDS, "object");
  await same(
    "story-template-harness",
    "tests/story-template-harness/fixtures.mjs",
  );
});

test("the core fixture helpers' names map to the kit calls the docs give", async () => {
  // docs/organization-pack.md, "Fixtures": each old name and its kit call give the same path.
  const core = await import("./helpers/dialect-fixtures.mjs");
  const pairs = [
    [core.BASE_DIALECT_FIXTURES, kit.fixtureSet("dialect", { layer: "base" })],
    [core.BASE_KIND_CORPUS, kit.fixtureSet("kind-corpus", { layer: "base" })],
    [core.layeredDialectFixtures(), kit.fixtureSet("dialect")],
    [core.layeredCorpus(), kit.fixtureSet("kind-corpus")],
    [core.layeredKindCatalog(), kit.fixtureSet("kind-catalog")],
    [
      core.packFixturesPath("dialect"),
      kit.fixtureSet("dialect", { layer: "pack" }),
    ],
    [
      core.packFixturesPath("kind-baseline/corpus"),
      kit.fixtureSet("kind-corpus", { layer: "pack" }),
    ],
    [
      core.packFixturesPath("kind-baseline/catalog.json"),
      kit.fixtureSet("kind-catalog", { layer: "pack" }),
    ],
    [
      core.packFixturesPath("stories"),
      kit.fixtureSet("stories", { layer: "pack" }),
    ],
    [
      core.packFixturesPath("story-ops"),
      kit.fixtureSet("story-operations", { layer: "pack" }),
    ],
    [
      core.packFixturesPath("presentations"),
      kit.fixtureSet("presentations", { layer: "pack" }),
    ],
  ];
  for (const [old, call] of pairs) assert.equal(call, old);
  // A carried fixture reads alike through the old and the new names.
  const mixed = "tests/fixtures/stories/minimal-mixed.md";
  assert.equal(kit.fixturePath(mixed), core.testFixturePath(mixed));
  assert.equal(kit.readFixtureSync(mixed), core.readTestFixtureSync(mixed));
  assert.equal(await kit.readFixture(mixed), await core.readTestFixture(mixed));
  assert.deepEqual(
    kit.fixtureEntries("tests/fixtures/story-ops/"),
    core.testFixtureEntries("tests/fixtures/story-ops/"),
  );
});

test("in a builder-shaped tree the names read the staged data, layer a pack and refuse a name in both places", () => {
  // The builder's /app: the kit without staged data, the server code, a copy of the neutral pack
  // given fixtures of its own, the kit's staged data and no tests/ or scripts/ fixtures.
  const data = existsSync(at("test-kit/data.mjs"));
  assert.ok(data, "the kit's data module");
  const tree = realpathSync(mkdtempSync(join(tmpdir(), "atlas-kit-fixtures-")));
  try {
    cpSync(at("test-kit"), join(tree, "test-kit"), {
      recursive: true,
      filter: (path) => {
        const rel = relative(at("test-kit"), path);
        return rel !== "data" && !rel.startsWith(`data${sep}`);
      },
    });
    symlinkSync(at("server"), join(tree, "server"), "dir");
    symlinkSync(at("node_modules"), join(tree, "node_modules"), "dir");
    cpSync(at("pack/neutral"), join(tree, "pack/neutral"), { recursive: true });
    const own = join(tree, "pack/neutral/checks/fixtures");
    const write = (path, text) => {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
    };
    write(join(own, "story-ops/kit-probe.md"), "# probe\n");
    write(join(own, "stories/minimal-mixed.md"), "# a second copy\n");
    // A core fixture the kit does not carry, in the tree and in the pack: no base fixture to the
    // kit, so the pack's copy is the one it gives (the both-places refusal is for carried ones).
    write(join(own, "story-sessions/kit-uncarried.json"), "{}\n");
    const stage = join(root, "test-kit/data.mjs");
    execFileSync(process.execPath, [stage, join(tree, "test-kit/data")], {
      cwd: root,
      encoding: "utf8",
      timeout: 60000,
    });
    for (const folder of ["tests", "scripts", "src"])
      assert.equal(existsSync(join(tree, folder)), false, folder);
    write(
      join(tree, "tests/fixtures/story-sessions/kit-uncarried.json"),
      "[]\n",
    );
    write(
      join(tree, "probe.mjs"),
      `const kit = await import("./test-kit/index.mjs");
const out = {};
const run = async (key, fn) => {
  try { out[key] = await fn(); }
  catch (error) { out[key] = { error: error.name, message: error.message }; }
};
await run("design", () => kit.fixturePath("tests/fixtures/design/event.theme.yaml"));
await run("pilot", () => kit.fixturePath("tests/fixtures/presentations/pilot-ai-analysis.md"));
await run("model", () => kit.readFixture("scripts/tests/fixtures/banking-model.json"));
await run("modelSync", () => kit.readFixtureSync("scripts/tests/fixtures/banking-model.json"));
await run("uncarriedBoth", () => kit.fixturePath("tests/fixtures/story-sessions/kit-uncarried.json"));
await run("ops", () => kit.fixtureEntries("tests/fixtures/story-ops/").map((e) => e.name));
await run("probe", () => kit.fixturePath("tests/fixtures/story-ops/kit-probe.md"));
await run("both", () => kit.fixturePath("tests/fixtures/stories/minimal-mixed.md"));
await run("bothSet", () => kit.fixtureSet("stories"));
await run("bothEntries", () => kit.fixtureEntries("tests/fixtures/stories/"));
// A layered set is removed when the process exits: read it here.
const { readdirSync, readFileSync } = await import("node:fs");
await run("opsSet", () => readdirSync(kit.fixtureSet("story-operations")));
await run("catalog", () => JSON.parse(readFileSync(kit.fixtureSet("kind-catalog"), "utf8")));
await run("dialect", () => kit.fixtureSet("dialect", { layer: "base" }));
await run("uncarried", () => kit.fixturePath("tests/fixtures/story-sessions/studio-session.json"));
for (const name of ["story-fixtures", "managed-ui-collab", "til-layers-embed", "slide-scene", "canvas-scenes", "story-template-harness"])
  await run("module:" + name, async () => Object.keys(await kit.fixtureModule(name)).sort());
console.log(JSON.stringify(out));
`,
    );
    const out = JSON.parse(
      execFileSync(process.execPath, [join(tree, "probe.mjs")], {
        cwd: tree,
        env: { ...process.env, ATLAS_PACK: "neutral" },
        encoding: "utf8",
        timeout: 60000,
      }),
    );
    const staged = (...parts) => join(tree, "test-kit/data", ...parts);
    assert.equal(out.design, staged("design/event.theme.yaml"));
    assert.equal(
      out.pilot,
      join(
        tree,
        "pack/neutral/checks/fixtures/presentations/pilot-ai-analysis.md",
      ),
    );
    assert.equal(
      out.model,
      readFileSync(at("scripts/tests/fixtures/banking-model.json"), "utf8"),
    );
    assert.deepEqual(
      out.ops,
      [
        ...readdirSync(at("tests/fixtures/story-ops"), { withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => e.name),
        "kit-probe.md",
      ].sort(),
    );
    assert.equal(out.modelSync, out.model);
    assert.equal(out.probe, join(own, "story-ops/kit-probe.md"));
    assert.equal(
      out.uncarriedBoth,
      join(own, "story-sessions/kit-uncarried.json"),
    );
    for (const key of ["both", "bothSet", "bothEntries"]) {
      assert.equal(out[key].error, "PackTestKitError", key);
      assert.match(out[key].message, /keep it in one place/, key);
    }
    assert.ok(
      out.opsSet.includes("kit-probe.md"),
      "the layered operations hold the pack's file",
    );
    assert.ok(Array.isArray(out.catalog) && out.catalog.length > 0);
    assert.equal(out.dialect, staged("dialect"));
    assert.equal(out.uncarried.error, "PackTestKitError");
    for (const [name, path] of [
      ["story-fixtures", "scripts/tests/helpers/story-fixtures.mjs"],
      [
        "managed-ui-collab",
        "scripts/tests/helpers/managed-ui-collab-fixtures.mjs",
      ],
      ["til-layers-embed", "tests/fixtures/story-player/til-layers-embed.mjs"],
      ["slide-scene", "tests/fixtures/story-player/slide-scene.mjs"],
      ["canvas-scenes", "tests/fixtures/story-player/canvas-scenes.mjs"],
      ["story-template-harness", "tests/story-template-harness/fixtures.mjs"],
    ]) {
      const keys = out[`module:${name}`];
      assert.ok(Array.isArray(keys), `${name}: ${JSON.stringify(keys)}`);
      assert.ok(keys.length > 0, name);
      assert.ok(existsSync(at(path)), path);
    }
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

test("importing the kit loads no pack resolver; the first fixture name loads it", () => {
  // The kit loads wherever Atlas runs (test-kit/index.mjs): its fixture names reach the core's
  // pack resolver only when called.
  const probe = `
import { registerHooks } from "node:module";
if (typeof registerHooks !== "function") throw new Error("this test needs module.registerHooks (Node 22.15 or later)");
const loaded = new Set();
registerHooks({ resolve(specifier, context, next) { const result = next(specifier, context); loaded.add(result.url); return result; } });
const resolver = (url) => url.endsWith("/server/organization-pack.mjs");
const kit = await import(${JSON.stringify(new URL("../../test-kit/index.mjs", import.meta.url).href)});
const atImport = [...loaded].some(resolver);
kit.fixturePath("tests/fixtures/stories/minimal-mixed.md", { id: "neutral" });
console.log(JSON.stringify({ atImport, afterCall: [...loaded].some(resolver) }));
`;
  const out = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", probe],
    { cwd: root, encoding: "utf8", timeout: 60000 },
  );
  assert.deepEqual(JSON.parse(out.trim().split("\n").at(-1)), {
    atImport: false,
    afterCall: true,
  });
});

test("the layered sets share one exit hook, and every one is gone when the process exits", () => {
  const probe = `
const kit = await import(${JSON.stringify(new URL("../../test-kit/index.mjs", import.meta.url).href)});
const before = process.listenerCount("exit");
const dirs = ["dialect", "kind-corpus", "kind-catalog", "stories", "story-operations", "presentations"]
  .map((name) => kit.fixtureSet(name, { id: "neutral" }));
const { existsSync } = await import("node:fs");
console.log(JSON.stringify({ hooks: process.listenerCount("exit") - before, dirs, present: dirs.every((d) => existsSync(d)) }));
`;
  const out = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", probe],
    { cwd: root, encoding: "utf8", timeout: 60000 },
  );
  const { hooks, dirs, present } = JSON.parse(out.trim().split("\n").at(-1));
  assert.equal(present, true, "the sets exist while the process runs");
  assert.equal(new Set(dirs).size, 6, "a folder (file) per set");
  assert.equal(hooks, 1, "one exit hook for every layered set");
  for (const dir of dirs)
    assert.equal(existsSync(dir), false, `${dir} removed`);
});
