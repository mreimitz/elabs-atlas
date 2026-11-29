/**
 * DG-348: starter content through the organization pack. The base (`workspace/`) keeps neutral
 * starters; a pack's `starters.folder` adds files and replaces base files by key; the neutral
 * pack adds nothing. Loader refusals of the folder field.
 *
 * node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/pack-starters.test.mjs
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
  resolvePackId,
} from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";
import {
  atlasPack,
  browserPackData,
} from "../../server/organization-pack-plugin.mjs";
import {
  layeredStarterContent,
  layeredStarters,
} from "../../server/organization-pack-starters.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
/**
 * The words that name an organization: the id and the organization's names of every pack
 * under pack/ other than the neutral one, plus the guard words of every pack
 * (scripts/check-organization-words.mjs). The neutral pack's output may contain none of them.
 */
function readOrganizationWords(base) {
  const words = new Set(
    readGuard(base).words.map((word) => word.toLowerCase()),
  );
  for (const id of readdirSync(join(base, "pack"))) {
    const file = join(base, "pack", id, "pack.json");
    if (id === NEUTRAL_PACK || !existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const word of [
      manifest.id,
      manifest.organization?.name,
      manifest.organization?.shortName,
    ])
      if (word) words.add(word.toLowerCase());
  }
  return [...words];
}
const organizationWordList = readOrganizationWords(repoRoot);
const ORGANIZATION = organizationWordList.length
  ? new RegExp(
      organizationWordList
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;
/** The pack this repository runs when ATLAS_PACK is unset, and every pack of the checkout. */
const DEFAULT_PACK = resolvePackId({ root: repoRoot, env: {} }).id;
const PACKS = readdirSync(join(repoRoot, "pack")).filter((id) =>
  existsSync(join(repoRoot, "pack", id, "pack.json")),
);

function fixtureRoot(t, files) {
  const root = mkdtempSync(join(tmpdir(), "atlas-pack-starters-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const manifest = (id, extra = {}) =>
  JSON.stringify({
    contract: 2,
    atlas: ">=0.1.0 <1.0.0",
    id,
    organization: { name: "Acme", shortName: "Acme" },
    product: { name: "Atlas", wording: {} },
    theme: { schemes: { light: "light", dark: "dark" }, storagePrefix: "x" },
    ...extra,
  });

test("DG-348: a pack's starters folder adds keys and replaces base files of the same key", (t) => {
  const root = fixtureRoot(t, {
    "pack/neutral/pack.json": manifest("neutral", { starters: {} }),
    "pack/acme/pack.json": manifest("acme", {
      starters: { folder: "seed" },
    }),
    "workspace/examples/shared.yaml": "base\n",
    "workspace/examples/base-only.yaml": "base\n",
    "workspace/examples/notes.txt": "never staged\n",
    "workspace/templates/doc.md": "base\n",
    "workspace/starters/process/blank.yaml": "base\n",
    "pack/acme/seed/examples/shared.yaml": "pack\n",
    "pack/acme/seed/components/Acme/part.yaml": "pack\n",
    "pack/acme/seed/components/part.thumb.png": "png",
    "pack/acme/seed/starters/process/blank.yaml": "pack\n",
    "pack/acme/seed/starters/process/acme-flow.yaml": "pack\n",
    "pack/acme/seed/starters/Bad/x.yaml": "never offered\n",
  });
  const pack = loadOrganizationPack({ root, env: {} });
  assert.equal(pack.id, "acme");
  const content = layeredStarterContent({ root, pack });
  assert.deepEqual(
    content.map(({ key, origin }) => [key, origin]),
    [
      ["components/Acme/part.yaml", "pack"],
      ["examples/base-only.yaml", "base"],
      ["examples/shared.yaml", "pack-override"],
      ["templates/doc.md", "base"],
    ],
  );
  const shared = content.find((f) => f.key === "examples/shared.yaml");
  assert.equal(readFileSync(shared.file, "utf8"), "pack\n");
  assert.deepEqual(
    layeredStarters({ root, pack }).map(({ key, origin }) => [key, origin]),
    [
      ["starters/process/acme-flow.yaml", "pack"],
      ["starters/process/blank.yaml", "pack-override"],
    ],
  );
  const neutral = loadOrganizationPack({
    root,
    env: { ATLAS_PACK: "neutral" },
  });
  assert.deepEqual(
    layeredStarterContent({ root, pack: neutral }).map((f) => f.key),
    ["examples/base-only.yaml", "examples/shared.yaml", "templates/doc.md"],
  );
});

test("DG-348: the loader refuses a starters folder that is a file, escapes the pack or points into split/", (t) => {
  const root = fixtureRoot(t, {
    "pack/neutral/pack.json": manifest("neutral"),
    "pack/acme/file.yaml": "x",
    "pack/acme/split/seed/x.yaml": "x",
    "outside/x.yaml": "x",
  });
  symlinkSync(join(root, "outside"), join(root, "pack/acme/linked"));
  const refuse = (folder, message) => {
    writeFileSync(
      join(root, "pack/acme/pack.json"),
      manifest("acme", { starters: { folder } }),
    );
    assert.throws(
      () => loadOrganizationPack({ root, env: {} }),
      (error) =>
        error.code === "organization-pack-invalid" &&
        error.field === "starters.folder" &&
        message.test(error.message),
      folder,
    );
  };
  refuse("file.yaml", /is not a folder/);
  refuse("missing", /names no file/);
  refuse("split/seed", /points into split\//);
  refuse("linked", /escapes the pack directory through a symbolic link/);
  refuse("../outside", /must be a relative path/);
});

test("DG-348: the browser never sees the starters folder", () => {
  for (const id of PACKS) {
    const pack = loadOrganizationPack({ env: { ATLAS_PACK: id } });
    assert.deepEqual(browserPackData(pack).starters, {}, id);
  }
});

test("DG-348: the starter products are the pack's data; the neutral pack stages none; a product outside its group is refused", async (t) => {
  const { starterProductFiles } = await import("../build-managed.mjs");
  const products = (list, groups = { tools: "Tools" }) => ({
    starters: { productGroups: groups, products: list },
  });
  const root = (acme) =>
    fixtureRoot(t, {
      "pack/neutral/pack.json": manifest("neutral", { starters: {} }),
      "pack/acme/pack.json": manifest("acme", acme),
    });
  const good = root(
    products([
      { path: "tools/anvil", entry: "acme/anvil" },
      { path: "tools/anvil/heavy", entry: "acme/heavy", name: "Heavy Anvil" },
    ]),
  );
  assert.deepEqual(
    await starterProductFiles(good, { env: { ATLAS_PACK: "acme" } }),
    [
      "products/tools/anvil/heavy/icon.svg",
      "products/tools/anvil/heavy/product.yaml",
      "products/tools/anvil/icon.svg",
      "products/tools/anvil/product.yaml",
      "products/tools/group.yaml",
    ],
  );
  assert.deepEqual(
    await starterProductFiles(good, { env: { ATLAS_PACK: "neutral" } }),
    [],
  );
  // The browser never sees the product list.
  assert.deepEqual(
    browserPackData(loadOrganizationPack({ root: good, env: {} })).starters,
    {},
  );
  await assert.rejects(
    starterProductFiles(
      root(products([{ path: "other/anvil", entry: "acme/anvil" }])),
      { env: {} },
    ),
    /starters\.products\.0 "other\/anvil" is in no product group/,
  );
  await assert.rejects(
    starterProductFiles(
      root(products([{ path: "tools/anvil/heavy", entry: "acme/heavy" }])),
      { env: {} },
    ),
    /"tools\/anvil\/heavy" is inside no product "tools\/anvil"/,
  );
  // The schema: products need their groups; a path needs a group segment.
  assert.throws(
    () =>
      loadOrganizationPack({
        root: root({
          starters: {
            products: [{ path: "tools/anvil", entry: "acme/anvil" }],
          },
        }),
        env: {},
      }),
    /starters must have property productGroups when property products is present/,
  );
  assert.throws(
    () =>
      loadOrganizationPack({
        root: root(products([{ path: "anvil", entry: "acme/anvil" }])),
        env: {},
      }),
    /starters\.products\.0\.path/,
  );
});

async function staged(t, env) {
  const { stageStarterContent } = await import("../build-managed.mjs");
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-staged-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "starter-content");
  const saved = process.env.ATLAS_PACK;
  process.env.ATLAS_PACK = env.ATLAS_PACK;
  try {
    return await stageStarterContent({ from: repoRoot, outDir: out, env });
  } finally {
    if (saved === undefined) delete process.env.ATLAS_PACK;
    else process.env.ATLAS_PACK = saved;
  }
}

test("DG-348: with the neutral pack the seeded starter content is the base's and the neutral pack's own, free of the organization", async (t) => {
  const neutral = await staged(t, { ...process.env, ATLAS_PACK: NEUTRAL_PACK });
  const organization = await staged(t, {
    ...process.env,
    ATLAS_PACK: DEFAULT_PACK,
  });
  const content = (paths) =>
    paths.filter((p) => /^(components|examples|templates)\//.test(p));
  const base = content(neutral);
  assert.ok(base.length > 0);
  // The base workspace's content (not the neutral pack's own additions) is in every pack's.
  const neutralOwn = join(repoRoot, "pack", NEUTRAL_PACK, "workspace");
  for (const path of base.filter(
    (p) =>
      existsSync(join(repoRoot, "workspace", p)) ||
      !existsSync(join(neutralOwn, p)),
  ))
    assert.ok(organization.includes(path), path);
  // That the default pack adds content of its own is that pack's check (pack/<id>/checks/);
  // when the neutral pack is the default, the default seeds exactly the base.
  if (DEFAULT_PACK === NEUTRAL_PACK) assert.deepEqual(organization, neutral);
  assert.ok(
    base.some((p) => p.startsWith("examples/")),
    "a neutral example",
  );
  assert.ok(
    base.some((p) => p.startsWith("templates/")),
    "a neutral template",
  );
  // DG-357: the neutral pack's starters folder adds its story design, its three story starters
  // and its whitepaper, and (DG-359) its diagram template; every other path is the base
  // workspace/'s.
  const layer = loadOrganizationPack({
    root: repoRoot,
    env: { ATLAS_PACK: NEUTRAL_PACK },
    log: null,
  }).files["starters.folder"];
  assert.deepEqual(
    base.filter((path) => existsSync(join(layer, path))).sort(),
    [
      "templates/corporate.story-template.yaml",
      "templates/demo-story.story.md",
      "templates/linear-deck.story.md",
      "templates/walkthrough-with-detours.story.md",
      "templates/web-application.yaml",
      "templates/whitepaper.md",
    ],
  );
  for (const path of base) {
    assert.doesNotMatch(path, ORGANIZATION, path);
    const from = existsSync(join(layer, path))
      ? join(layer, path)
      : join(repoRoot, "workspace", path);
    assert.doesNotMatch(readFileSync(from, "utf8"), ORGANIZATION, path);
  }
});

test("DG-348: with the neutral pack New diagram offers the base starters, each kind with a blank", async () => {
  const load = async (ATLAS_PACK) =>
    (
      await runnerImport(join(repoRoot, "src/managed/release-starters.ts"), {
        root: repoRoot,
        configFile: false,
        logLevel: "error",
        plugins: [atlasPack({ root: repoRoot, env: { ATLAS_PACK } })],
      })
    ).module.RELEASE_STARTER_SOURCES.map((s) => s.path);
  const neutral = await load(NEUTRAL_PACK);
  const organization = await load(DEFAULT_PACK);
  // DG-357: the neutral pack's own showcase starters (its `starters.folder`) are its only
  // additions; every other path is a base starter the organization pack offers too.
  const neutralStarters = join(repoRoot, "pack", NEUTRAL_PACK, "workspace");
  const own = neutral.filter((path) => existsSync(join(neutralStarters, path)));
  assert.deepEqual(own.sort(), [
    "starters/marketecture/data-platform-overview.yaml",
    "starters/tree/platform-capabilities.yaml",
  ]);
  // Without an organization pack the default pack is the neutral one: both lists are the
  // same, and the neutral pack's own starters are, rightly, among them.
  if (DEFAULT_PACK === NEUTRAL_PACK) assert.deepEqual(organization, neutral);
  else {
    for (const path of neutral)
      if (!own.includes(path)) assert.ok(organization.includes(path), path);
    for (const path of own) assert.ok(!organization.includes(path), path);
  }
  for (const kind of new Set(organization.map((p) => p.split("/")[1])))
    assert.ok(neutral.includes(`starters/${kind}/blank.yaml`), kind);
});
