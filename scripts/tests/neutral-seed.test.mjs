/**
 * DG-350: the neutral seed. The base catalog, the base workspace and the base icon notice name no
 * organization; the organization wording they carried lives in the organization's pack, which
 * restores it by id (catalog parts) or by key (starters); that pack's checks hold its release
 * byte for byte to the recorded copies. The neutral starters are
 * valid on their own, with the icons a neutral build has. Two layering rules make it possible: a
 * pack places a new parts entry after a base entry (manifest `catalog.placement`), and the pack's
 * decorations file's leading comment replaces the base file's.
 *
 * node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/neutral-seed.test.mjs
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { layeredDesignCatalogText } from "../../server/organization-pack-decorations.mjs";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";
import {
  layerEntriesText,
  layerReleaseCatalog,
} from "../../src/catalog/pack-catalog.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The words the open-source split keeps out of core (RS-30), read from the packs present: every
// organization pack's id and names, and the guard words.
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
const organizationWordList = readOrganizationWords(root);
const WORDS = organizationWordList.length
  ? new RegExp(
      organizationWordList
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;

function filesUnder(folder) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(relative(root, path));
    }
  };
  walk(join(root, folder));
  return out.sort();
}

const hits = (path) =>
  readFileSync(join(root, path), "latin1")
    .split("\n")
    .filter((line) => WORDS.test(line))
    .map((line) => `${path}: ${line.slice(0, 120)}`);

test("DG-350: no base catalog or workspace file names the organization", () => {
  const files = [...filesUnder("catalog"), ...filesUnder("workspace")];
  assert.ok(files.includes("workspace/starters/erd/star.yaml"));
  assert.deepEqual(
    files.filter((path) => WORDS.test(path)),
    [],
  );
  assert.deepEqual(files.flatMap(hits), []);
});

test("DG-350: the base icon notice names no organization and lists every base set with its licence", () => {
  const notice = readFileSync(join(root, "THIRD_PARTY_ICONS.md"), "utf8");
  assert.doesNotMatch(notice, WORDS);
  assert.doesNotMatch(notice, /Maintainer ruling|used freely/);
  const header = notice.split("\n").find((line) => line.startsWith("| Set "));
  assert.ok(header, "a sets table");
  assert.match(header, /\| Source +\| Version \/ commit +\| Licence +\|/);
  const rows = new Map(
    notice
      .split("\n")
      .filter((line) => /^\| `[a-z0-9-]+` +\|/.test(line))
      .map((line) => [/^\| `([a-z0-9-]+)`/.exec(line)[1], line]),
  );
  const sets = readdirSync(join(root, "public/icons"))
    .filter((name) => statSync(join(root, "public/icons", name)).isDirectory())
    .concat("lucide");
  for (const set of sets) {
    const cells = rows
      .get(set)
      ?.split("|")
      .map((cell) => cell.trim());
    assert.ok(cells, `${set} is listed`);
    // | set | source | version | licence | ...
    for (const [index, what] of [
      [2, "source"],
      [3, "version"],
      [4, "licence"],
    ])
      assert.ok(cells[index], `${set}: ${what}`);
  }
  // Each organization pack's own sets are listed in that pack's notice, its records kept there.
  for (const id of readdirSync(join(root, "pack"))) {
    if (id === NEUTRAL_PACK || !existsSync(join(root, "pack", id, "pack.json")))
      continue;
    const pack = loadOrganizationPack({ root, env: { ATLAS_PACK: id } });
    const sets = pack.manifest.icons?.sets ?? [];
    if (!sets.length) continue;
    const packNotice = readFileSync(
      join(pack.directory, "THIRD_PARTY_ICONS.md"),
      "utf8",
    );
    // Each set is named by its icon prefix (`<set>/...`) or its pack folder (`icons/<set>/`).
    for (const { name } of sets)
      assert.ok(
        packNotice.includes(`\`${name}/`) ||
          packNotice.includes(`/icons/${name}/`),
        `${id}: ${name}`,
      );
  }
});

const MOVED_STARTERS = [
  "starters/erd/data-model.yaml",
  "starters/erd/star.yaml",
  "starters/illustration/blank.yaml",
];

test("DG-350: with the neutral pack the connectivity parts and the hierarchy are the base's, free of the organization", async () => {
  const neutral = await layeredCatalogTexts({
    root,
    env: { ATLAS_PACK: "neutral" },
  });
  assert.equal(
    neutral.parts.connectivity,
    readFileSync(join(root, "catalog/parts/connectivity.yaml"), "utf8"),
  );
  assert.doesNotMatch(neutral.parts.connectivity, WORDS);
  assert.doesNotMatch(neutral.hierarchy, WORDS);
});

test("DG-350: the neutral starters check clean with the neutral build's icons", async () => {
  const load = async (file) =>
    (
      await runnerImport(join(root, file), {
        root,
        configFile: false,
        logLevel: "error",
        plugins: [atlasPack({ root, env: { ATLAS_PACK: "neutral" } })],
      })
    ).module;
  const [{ checkArchYaml }, { ICON_NAMES }] = await Promise.all([
    load("src/spec/dialect/index.ts"),
    load("src/icons/icon-names.ts"),
  ]);
  for (const key of MOVED_STARTERS) {
    const text = readFileSync(join(root, "workspace", key), "utf8");
    const { ast, issues } = checkArchYaml(text, ICON_NAMES);
    assert.ok(ast, key);
    assert.deepEqual(
      issues
        .filter((issue) => issue.code !== "kind-not-implemented")
        .map((issue) => `${issue.code}: ${issue.message}`),
      [],
      key,
    );
    assert.doesNotMatch(text, WORDS, key);
  }
});

test("DG-350: with the neutral pack the design catalog names no organization", () => {
  const text = layeredDesignCatalogText({
    root,
    pack: loadOrganizationPack({ root, env: { ATLAS_PACK: "neutral" } }),
  });
  assert.doesNotMatch(text, WORDS);
});

test("DG-350: a placed new entry follows its anchor; without a placement it is appended", () => {
  const base = "# base\na:\n  x: 1\nb:\n  x: 2\n";
  const pack = "# pack file\nc:\n  x: 3\nd:\n  x: 4\na:\n  y: 5\n";
  assert.equal(
    layerEntriesText(base, pack, "t", {
      c: { after: "a" },
      d: { after: "a" },
    }),
    "# base\na:\n  x: 1\n  y: 5\nc:\n  x: 3\nd:\n  x: 4\nb:\n  x: 2\n",
  );
  assert.equal(
    layerEntriesText(base, pack, "t", { d: { after: "b" } }),
    "# base\na:\n  x: 1\n  y: 5\nb:\n  x: 2\nd:\n  x: 4\nc:\n  x: 3\n",
  );
  assert.equal(
    layerEntriesText(base, pack, "t"),
    "# base\na:\n  x: 1\n  y: 5\nb:\n  x: 2\nc:\n  x: 3\nd:\n  x: 4\n",
  );
  // The parts file's placement reaches it through the release catalog.
  assert.equal(
    layerReleaseCatalog(
      { vendors: {}, parts: { p: base }, hierarchy: null },
      { parts: { p: "c:\n  x: 3\n" }, placement: { p: { c: { after: "a" } } } },
    ).parts.p,
    "# base\na:\n  x: 1\nc:\n  x: 3\nb:\n  x: 2\n",
  );
});

test("DG-350: a placement of an id the pack does not add, after no base entry, or for no parts file is refused", () => {
  const base = "a:\n  x: 1\nb:\n  x: 2\n";
  const refuses = (pack, placement, pattern) =>
    assert.throws(
      () =>
        layerReleaseCatalog(
          { vendors: {}, parts: { p: base }, hierarchy: null },
          { parts: pack, placement },
        ),
      pattern,
    );
  refuses(
    { p: "c:\n  x: 3\n" },
    { p: { z: { after: "a" } } },
    /adds no entry "z"/,
  );
  refuses(
    { p: "a:\n  y: 3\n" },
    { p: { a: { after: "b" } } },
    /adds no entry "a"/,
  );
  refuses(
    { p: "c:\n  x: 3\n" },
    { p: { c: { after: "nope" } } },
    /must name a base entry/,
  );
  refuses(
    { p: "c:\n  x: 3\n" },
    { q: { c: { after: "a" } } },
    /catalog\.placement\.q/,
  );
  refuses(
    { q: "c:\n  x: 3\n" },
    { q: { c: { after: "a" } } },
    /catalog\.placement\.q/,
  );
});

test("DG-350: the pack decorations file's leading comment replaces the base file's", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-neutral-seed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "catalog"));
  writeFileSync(
    join(dir, "catalog/design.yaml"),
    "# base header\n#   field  meaning\n\nswoosh:\n  name: Swoosh\n",
  );
  const layered = (packText) => {
    const file = join(dir, "pack-design.yaml");
    writeFileSync(file, packText);
    return layeredDesignCatalogText({
      root: dir,
      pack: { id: "acme", files: { "decorations.catalog": file } },
    });
  };
  assert.equal(
    layered("# acme header\n\nmark:\n  name: Mark\n"),
    "# acme header\n\nswoosh:\n  name: Swoosh\nmark:\n  name: Mark\n",
  );
  // Without a leading comment the base keeps its own (the join as before).
  assert.equal(
    layered("mark:\n  name: Mark\n"),
    "# base header\n#   field  meaning\n\nswoosh:\n  name: Swoosh\nmark:\n  name: Mark\n",
  );
  // A pack that overrides a base piece changes its fields in place, under its header (DG-357).
  assert.equal(
    layered("# acme header\nswoosh:\n  name: Acme swoosh\n"),
    "# acme header\nswoosh:\n  name: Acme swoosh\n",
  );
});
