// DG-347: icon sets through the organization pack (docs/organization-pack.md, "Icons"). A pack
// adds icon sets from its own `icons/<name>/` folders; the layered index, the build copy and the
// development middleware follow the manifest; malformed or escaping sets are refused; and the
// neutral build carries nothing of another pack's catalog or icons.
import { test } from "node:test";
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
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";
import {
  NEUTRAL_PACK,
  OrganizationPackError,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import {
  atlasPack,
  iconIndexText,
  layeredIconIndex,
  packCurationSource,
  packEntryUpgrade,
  packIconSets,
  packCatalogTexts,
  packIconsMiddleware,
  writePackIcons,
} from "../../server/organization-pack-plugin.mjs";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));

const BASE_INDEX = {
  "aws/lambda": { path: "/icons/aws/lambda.svg", label: "Lambda", pack: "aws" },
};

const manifest = (sets) => ({
  contract: 2,
  atlas: ">=0.1.0 <1.0.0",
  id: "acme",
  organization: { name: "Acme Org", shortName: "Acme" },
  product: { name: "Atlas", wording: {} },
  theme: {
    schemes: { light: "acme-light", dark: "acme-dark" },
    storagePrefix: "acme",
  },
  icons: { sets },
});

/** A repository root with the base index and pack `acme`; files maps relative path to text. */
function fixture(sets, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-icons-"));
  const all = {
    "src/icons/index.json": iconIndexText(BASE_INDEX),
    "pack/acme/pack.json": JSON.stringify(manifest(sets)),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const SET_FILES = {
  "pack/acme/icons/acme/rocket.svg": "<svg>rocket</svg>\n",
  "pack/acme/icons/acme/big_dish.svg": "<svg>dish</svg>\n",
  "pack/acme/icons/acme/dark/rocket.svg": "<svg>dark rocket</svg>\n",
  "pack/acme/icons/acme/labels.json": JSON.stringify({ rocket: "Rocket ship" }),
};

const load = (dir) =>
  loadOrganizationPack({ root: dir, env: { ATLAS_PACK: "acme" } });

function refused(fn, field, message) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof OrganizationPackError, String(error));
    assert.equal(error.pack, "acme");
    assert.equal(error.field, field);
    assert.match(error.message, message);
    return true;
  });
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

test("layered icon index: the base index with the pack's sets, keys sorted, labels from labels.json", (t) => {
  const dir = fixture([{ name: "acme", darkVariants: ["rocket"] }], SET_FILES);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const index = layeredIconIndex(load(dir));
  assert.deepEqual(Object.keys(index), [
    "acme/big_dish",
    "acme/rocket",
    "aws/lambda",
  ]);
  assert.deepEqual(index["acme/rocket"], {
    path: "/icons/acme/rocket.svg",
    label: "Rocket ship",
    pack: "acme",
  });
  assert.equal(index["acme/big_dish"].label, "Big Dish");
  // Only files directly inside the set folder are icons; dark/ holds variants.
  assert.equal(index["acme/dark/rocket"], undefined);
});

test("writePackIcons copies every set file byte for byte and writes the layered index", (t) => {
  const dir = fixture([{ name: "acme" }], SET_FILES);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "dist/icons");
  const loaded = load(dir);
  writePackIcons(loaded, out);
  const set = join(dir, "pack/acme/icons/acme");
  const shipped = walk(join(out, "acme")).map((file) =>
    relative(join(out, "acme"), file),
  );
  assert.deepEqual(
    shipped.sort(),
    walk(set)
      .map((file) => relative(set, file))
      .sort(),
  );
  for (const file of shipped)
    assert.deepEqual(
      readFileSync(join(out, "acme", file)),
      readFileSync(join(set, file)),
      file,
    );
  assert.equal(
    readFileSync(join(out, "index.json"), "utf8"),
    iconIndexText(layeredIconIndex(loaded)),
  );
});

test("icon sets are refused: a base set's name, a name twice, a missing folder, a link", (t) => {
  const dirs = [];
  t.after(() =>
    dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })),
  );
  const make = (sets, files) => {
    const dir = fixture(sets, files);
    dirs.push(dir);
    return load(dir);
  };
  refused(
    () =>
      packIconSets(
        make([{ name: "aws" }], { "pack/acme/icons/aws/x.svg": "<svg/>" }),
      ),
    "icons.sets.0",
    /a base icon set/,
  );
  refused(
    () => packIconSets(make([{ name: "acme" }, { name: "acme" }], SET_FILES)),
    "icons.sets.1",
    /twice/,
  );
  refused(
    () => packIconSets(make([{ name: "acme" }, { name: "other" }], SET_FILES)),
    "icons.sets.1",
    /names no folder/,
  );
  // A set folder that is a link, even to a folder inside the pack.
  const linked = make([{ name: "linked" }], SET_FILES);
  symlinkSync(
    join(linked.directory, "icons/acme"),
    join(linked.directory, "icons/linked"),
  );
  refused(() => packIconSets(linked), "icons.sets.0", /symbolic link/);
  // A link inside a set is never copied.
  const outside = make([{ name: "acme" }], SET_FILES);
  symlinkSync(
    join(dirname(outside.directory), ".."),
    join(outside.directory, "icons/acme/up"),
  );
  refused(
    () =>
      writePackIcons(outside, join(dirname(outside.directory), "..", "out")),
    "icons.sets.0",
    /symbolic link/,
  );
});

test("development middleware: the pack's set files and the layered index; nothing else", async (t) => {
  const dir = fixture([{ name: "acme" }], {
    ...SET_FILES,
    "pack/acme/secret.svg": "<svg>secret</svg>",
    "pack/acme/split/inventory.tsv": "private",
  });
  symlinkSync(
    join(dir, "pack/acme/secret.svg"),
    join(dir, "pack/acme/icons/acme/linked.svg"),
  );
  const loaded = load(dir);
  const middleware = packIconsMiddleware(() => loaded);
  const server = createServer((req, res) =>
    middleware(req, res, () => {
      res.statusCode = 404;
      res.end("next");
    }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => {
    const response = await fetch(origin + path);
    return {
      status: response.status,
      text: await response.text(),
      type: response.headers.get("content-type"),
    };
  };
  const rocket = await get("/icons/acme/rocket.svg");
  assert.deepEqual(
    [rocket.status, rocket.text, rocket.type],
    [200, "<svg>rocket</svg>\n", "image/svg+xml"],
  );
  assert.equal(
    (await get("/icons/acme/dark/rocket.svg")).text,
    "<svg>dark rocket</svg>\n",
  );
  const index = await get("/icons/index.json");
  assert.equal(index.text, iconIndexText(layeredIconIndex(loaded)));
  for (const path of [
    "/icons/acme/%2e%2e/%2e%2e/secret.svg",
    "/icons/acme/..%2f..%2fsecret.svg",
    "/icons/acme/linked.svg",
    "/icons/acme/.hidden.svg",
    "/icons/split/inventory.tsv",
    "/icons/aws/lambda.svg",
    "/icons/acme/labels.json/x",
  ])
    assert.deepEqual([path, (await get(path)).text], [path, "next"]);
});

test("the curation module carries the pack's entry upgrade, or null without one", () => {
  // Every pack of this checkout: the one it declares (an organization's pack), or null.
  for (const id of readdirSync(join(repository, "pack"))) {
    if (!existsSync(join(repository, "pack", id, "pack.json"))) continue;
    const pack = loadOrganizationPack({
      root: repository,
      env: { ATLAS_PACK: id },
    });
    assert.deepEqual(
      packEntryUpgrade(pack),
      pack.manifest.catalog?.entryUpgrade ?? null,
      id,
    );
  }
  const neutral = loadOrganizationPack({
    root: repository,
    env: { ATLAS_PACK: NEUTRAL_PACK },
  });
  assert.equal(packEntryUpgrade(neutral), null);
  assert.match(
    packCurationSource(neutral),
    /export const entryUpgrade = freeze\(null\);/,
  );
});

/** The other packs' entry id prefixes and icon set names, from their manifests. */
function foreignMarks(active) {
  const marks = { prefixes: [], sets: [] };
  for (const id of readdirSync(join(repository, "pack"))) {
    if (id === active) continue;
    let other;
    try {
      other = loadOrganizationPack({
        root: repository,
        env: { ATLAS_PACK: id },
      });
    } catch {
      continue;
    }
    const prefix = other.manifest.catalog?.curation?.idPrefix;
    if (prefix) marks.prefixes.push(prefix);
    for (const set of other.manifest.icons?.sets ?? [])
      marks.sets.push(set.name);
  }
  return marks;
}

function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object")
    for (const [key, item] of Object.entries(value)) {
      out.push(key);
      strings(item, out);
    }
  return out;
}

test("the neutral build's catalog and icon index carry no other pack's entry ids or icon sets", async () => {
  const marks = foreignMarks(NEUTRAL_PACK);
  // That a pack on disk declares marks to look for is that pack's own check
  // (pack/<id>/checks/); a checkout holding only the neutral pack has none to leak.
  const env = { ATLAS_PACK: NEUTRAL_PACK };
  const neutral = loadOrganizationPack({ root: repository, env });
  const { module: engine } = await runnerImport(
    join(repository, "server/managed/content-engine-entry.ts"),
    {
      root: repository,
      configFile: false,
      logLevel: "error",
      plugins: [atlasPack({ env })],
    },
  );
  const catalogs = [await layeredCatalogTexts({ env }), engine.RELEASE_CATALOG];
  const leaks = [];
  for (const catalog of catalogs)
    for (const group of ["vendors", "parts"])
      for (const [file, text] of Object.entries(catalog[group] ?? {})) {
        const data = parse(text) ?? {};
        for (const id of Object.keys(data))
          if (marks.prefixes.some((prefix) => id.startsWith(prefix)))
            leaks.push(`${group}/${file}: ${id}`);
        for (const value of strings(data))
          if (marks.sets.some((set) => value.startsWith(`${set}/`)))
            leaks.push(`${group}/${file}: ${value}`);
      }
  for (const index of [layeredIconIndex(neutral), engine.ICON_INDEX])
    for (const [key, entry] of Object.entries(index))
      if (
        marks.sets.includes(entry.pack) ||
        marks.sets.some((set) => key.startsWith(`${set}/`)) ||
        marks.prefixes.some((prefix) => key.split("/").pop().startsWith(prefix))
      )
        leaks.push(`icon ${key}`);
  for (const name of engine.ICON_NAMES)
    if (marks.sets.some((set) => name.startsWith(`${set}/`)))
      leaks.push(`icon name ${name}`);
  assert.deepEqual(leaks, []);
  assert.equal(engine.RELEASE_ENTRY_UPGRADE, null);
});

test("at most one icon set is the illustration set", (t) => {
  const dir = fixture(
    [
      { name: "acme", illustration: true },
      { name: "other", illustration: true },
    ],
    { ...SET_FILES, "pack/acme/icons/other/x.svg": "<svg/>" },
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  refused(
    () => packIconSets(load(dir)),
    "icons.sets.1.illustration",
    /at most one/,
  );
});

test("two catalog files of one vendor id are refused, never silently merged", (t) => {
  const base = JSON.parse(
    JSON.stringify({ ...manifest([]), catalog: { vendors: [] } }),
  );
  base.catalog.vendors = ["catalog/a/zed.yaml", "catalog/b/zed.yaml"];
  const dir = fixture([], {
    "pack/acme/pack.json": JSON.stringify(base),
    "pack/acme/catalog/a/zed.yaml": "zed:\n  name: A\n",
    "pack/acme/catalog/b/zed.yaml": "zed:\n  name: B\n",
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  refused(() => packCatalogTexts(load(dir)), "catalog.vendors.1", /twice/);
});
