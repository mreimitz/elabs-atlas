// The organization pack contract (docs/organization-pack.md): selection, manifest validation,
// file fields, the layering rule, the repository's own packs and the Node test-loader modules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  NEUTRAL_PACK,
  OrganizationPackError,
  PACK_CONTRACT,
  loadOrganizationPack,
  packChoiceLine,
  resolvePackId,
  validatePackManifest,
} from "../../server/organization-pack.mjs";
import {
  browserPackData,
  packModuleSource,
  packStylesSource,
} from "../../server/organization-pack-plugin.mjs";
import {
  PackLayerError,
  layerById,
  layerMap,
} from "../../src/spec/pack-layering.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

const manifest = (id, extra = {}) => ({
  contract: 1,
  id,
  organization: { name: "Example Org", shortName: "Example" },
  product: { name: "Atlas", wording: {} },
  theme: {
    schemes: { light: `${id}-light`, dark: `${id}-dark` },
    storagePrefix: id,
  },
  ...extra,
});

/** A temporary repository root with `pack/<id>/` folders; files maps relative path to text. */
function fixture(packs = {}, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-"));
  for (const [id, body] of Object.entries(packs)) {
    mkdirSync(join(dir, "pack", id), { recursive: true });
    writeFileSync(
      join(dir, "pack", id, "pack.json"),
      typeof body === "string" ? body : JSON.stringify(body),
    );
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

function refusal(fn, { pack, field, message }) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof OrganizationPackError, String(error));
    assert.equal(error.code, "organization-pack-invalid");
    if (pack !== undefined) assert.equal(error.pack, pack);
    if (field !== undefined) assert.equal(error.field, field);
    assert.match(error.message, message);
    assert.doesNotMatch(error.message, /\n/, "one line");
    return true;
  });
}

// --- selection ------------------------------------------------------------------------------

test("selection: ATLAS_PACK chooses a pack, the single other pack is the default, else neutral", () => {
  const dir = fixture({ neutral: manifest("neutral"), acme: manifest("acme") });
  try {
    assert.deepEqual(resolvePackId({ root: dir, env: {} }), {
      id: "acme",
      source: "single",
    });
    assert.deepEqual(resolvePackId({ root: dir, env: { ATLAS_PACK: "" } }), {
      id: "acme",
      source: "single",
    });
    assert.deepEqual(
      resolvePackId({ root: dir, env: { ATLAS_PACK: " neutral " } }),
      { id: "neutral", source: "env" },
    );
    assert.equal(loadOrganizationPack({ root: dir, env: {} }).id, "acme");
    assert.equal(
      loadOrganizationPack({ root: dir, env: { ATLAS_PACK: "neutral" } }).id,
      "neutral",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("selection: neutral when no other pack exists; several packs without ATLAS_PACK are refused, never a silent fallback", () => {
  const alone = fixture(
    { neutral: manifest("neutral") },
    { "pack/notes/README.md": "x" },
  );
  const several = fixture({
    neutral: manifest("neutral"),
    acme: manifest("acme"),
    globex: manifest("globex"),
  });
  try {
    assert.deepEqual(resolvePackId({ root: alone, env: {} }), {
      id: "neutral",
      source: "neutral",
    });
    refusal(() => resolvePackId({ root: several, env: {} }), {
      pack: null,
      field: "ATLAS_PACK",
      message:
        /^Organization pack: several packs found \(acme, globex\): set ATLAS_PACK$/,
    });
    refusal(() => loadOrganizationPack({ root: several, env: {} }), {
      message: /several packs found \(acme, globex\): set ATLAS_PACK/,
    });
    assert.equal(
      resolvePackId({ root: several, env: { ATLAS_PACK: "globex" } }).id,
      "globex",
    );
  } finally {
    rmSync(alone, { recursive: true, force: true });
    rmSync(several, { recursive: true, force: true });
  }
});

test("selection refuses an unknown or malformed ATLAS_PACK, a missing default, and a linked pack folder", () => {
  const dir = fixture({ neutral: manifest("neutral") });
  const elsewhere = fixture({ acme: manifest("acme") });
  const empty = fixture({ acme: manifest("acme"), globex: manifest("globex") });
  try {
    refusal(() => resolvePackId({ root: dir, env: { ATLAS_PACK: "acme" } }), {
      pack: "acme",
      field: "ATLAS_PACK",
      message:
        /^Organization pack "acme": ATLAS_PACK names no pack: pack\/acme\/pack\.json does not exist$/,
    });
    refusal(
      () => resolvePackId({ root: dir, env: { ATLAS_PACK: "../neutral" } }),
      { field: "ATLAS_PACK", message: /is not a pack id/ },
    );
    // Several packs and no neutral one: still the several-packs refusal.
    refusal(() => resolvePackId({ root: empty, env: {} }), {
      field: "ATLAS_PACK",
      message: /several packs found \(acme, globex\): set ATLAS_PACK/,
    });
    const none = fixture({}, { "pack/notes/README.md": "x" });
    try {
      refusal(() => resolvePackId({ root: none, env: {} }), {
        pack: "neutral",
        field: "pack.json",
        message: /is missing \(pack\/neutral\/pack\.json\)/,
      });
    } finally {
      rmSync(none, { recursive: true, force: true });
    }
    // A symbolic link is never a pack: it would let a pack live outside pack/.
    symlinkSync(join(elsewhere, "pack", "acme"), join(dir, "pack", "acme"));
    assert.equal(resolvePackId({ root: dir, env: {} }).id, "neutral");
    refusal(() => resolvePackId({ root: dir, env: { ATLAS_PACK: "acme" } }), {
      field: "ATLAS_PACK",
      message: /names no pack/,
    });
  } finally {
    for (const d of [dir, elsewhere, empty])
      rmSync(d, { recursive: true, force: true });
  }
});

// --- manifest ---------------------------------------------------------------------------------

test("contract version: too old and too new are refused with a message that says what to update", () => {
  refusal(() => validatePackManifest(manifest("acme", { contract: 0 })), {
    pack: "acme",
    field: "contract",
    message:
      /^Organization pack "acme": contract 0 is too old: this Atlas reads pack contract 1 to 1; update the pack/,
  });
  refusal(() => validatePackManifest(manifest("acme", { contract: 2 })), {
    field: "contract",
    message:
      /contract 2 is newer than this Atlas reads \(1 to 1\); update Atlas/,
  });
  // A core that has moved on refuses a contract-1 pack as too old.
  refusal(
    () =>
      validatePackManifest(manifest("acme"), {
        contract: { current: 3, oldest: 2 },
      }),
    { field: "contract", message: /contract 1 is too old: .* 2 to 3/ },
  );
  for (const contract of [undefined, "1", 1.5])
    refusal(() => validatePackManifest(manifest("acme", { contract })), {
      field: "contract",
      message: /contract must be an integer/,
    });
  assert.deepEqual(PACK_CONTRACT, { current: 1, oldest: 1 });
});

test("malformed manifests are refused naming the pack and the field", () => {
  const cases = [
    [
      { ...manifest("acme"), organization: undefined },
      "organization",
      /organization is required/,
    ],
    [
      {
        ...manifest("acme"),
        theme: { schemes: { light: "a" }, storagePrefix: "a" },
      },
      "theme.schemes.dark",
      /theme\.schemes\.dark is required/,
    ],
    [
      manifest("acme", { colour: "red" }),
      "colour",
      /colour is not a field of the pack contract/,
    ],
    [
      {
        ...manifest("acme"),
        theme: {
          ...manifest("acme").theme,
          schemes: { light: "Light Mode", dark: "d" },
        },
      },
      "theme.schemes.light",
      /theme\.schemes\.light has an invalid value/,
    ],
    [
      {
        ...manifest("acme"),
        product: { name: "Atlas", wording: { "Bad Key": "x" } },
      },
      "product.wording",
      /product\.wording has an invalid key "Bad Key"/,
    ],
    [
      {
        ...manifest("acme"),
        product: { name: "Atlas", wording: { "shell.title": 3 } },
      },
      "product.wording.shell.title",
      /must be string/,
    ],
    [
      { ...manifest("acme"), organization: { name: " ", shortName: "x" } },
      "organization.name",
      /organization\.name/,
    ],
    [
      manifest("acme", { brand: { logo: "../logo.svg" } }),
      "brand.logo",
      /brand\.logo must be a relative path inside the pack directory/,
    ],
    [
      manifest("acme", { brand: { logo: "/etc/passwd" } }),
      "brand.logo",
      /relative path inside the pack/,
    ],
    [
      manifest("acme", {
        theme: { ...manifest("acme").theme, css: [".hidden/a.css"] },
      }),
      "theme.css.0",
      /relative path inside the pack/,
    ],
  ];
  for (const [body, field, message] of cases)
    refusal(() => validatePackManifest(body, { id: "acme" }), {
      pack: "acme",
      field,
      message,
    });
  refusal(() => validatePackManifest([], { id: "acme" }), {
    field: "pack.json",
    message: /must be a JSON object/,
  });
  // Several problems: the first is named and the rest counted, still on one line.
  refusal(
    () =>
      validatePackManifest(
        { contract: 1, id: "acme", colour: 1 },
        { id: "acme" },
      ),
    { message: /\(and \d+ more problems\)$/ },
  );
});

test("the manifest id must equal the directory name; invalid JSON is refused", () => {
  const dir = fixture({ acme: manifest("globex"), broken: "{ not json" });
  try {
    refusal(
      () => loadOrganizationPack({ root: dir, env: { ATLAS_PACK: "acme" } }),
      {
        pack: "acme",
        field: "id",
        message: /id is "globex" but must equal the pack directory name "acme"/,
      },
    );
    refusal(
      () => loadOrganizationPack({ root: dir, env: { ATLAS_PACK: "broken" } }),
      {
        pack: "broken",
        field: "pack.json",
        message: /pack\.json is not valid JSON/,
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- file fields --------------------------------------------------------------------------------

test("file fields resolve inside the pack and are refused when missing, linked outside or in split/", () => {
  const theme = {
    ...manifest("acme").theme,
    fonts: ["fonts/fonts.css"],
    css: ["theme/light.css", "theme/dark.css"],
    tokens: "theme/tokens.json",
  };
  const brand = {
    logo: "brand/logo.svg",
    favicon: "brand/favicon.svg",
    email: { header: "brand/email-header.png" },
  };
  const dir = fixture(
    { acme: manifest("acme", { theme, brand }) },
    {
      "pack/acme/fonts/fonts.css": "@font-face{}",
      "pack/acme/theme/light.css": ":root{}",
      "pack/acme/theme/dark.css": ".dark{}",
      "pack/acme/theme/tokens.json": "{}",
      "pack/acme/brand/logo.svg": "<svg/>",
      "pack/acme/brand/favicon.svg": "<svg/>",
      "pack/acme/brand/email-header.png": "png",
      "pack/acme/split/notes.svg": "<svg/>",
      "outside.svg": "<svg/>",
    },
  );
  const write = (body) =>
    writeFileSync(join(dir, "pack", "acme", "pack.json"), JSON.stringify(body));
  const load = () =>
    loadOrganizationPack({ root: dir, env: { ATLAS_PACK: "acme" } });
  try {
    const pack = load();
    const at = (path) => join(dir, "pack", "acme", path);
    assert.deepEqual(pack.files, {
      "theme.css.0": at("theme/light.css"),
      "theme.css.1": at("theme/dark.css"),
      "theme.fonts.0": at("fonts/fonts.css"),
      "theme.tokens": at("theme/tokens.json"),
      "brand.logo": at("brand/logo.svg"),
      "brand.favicon": at("brand/favicon.svg"),
      "brand.email.header": at("brand/email-header.png"),
    });
    assert.ok(
      Object.isFrozen(pack) && Object.isFrozen(pack.manifest.theme.css),
    );

    write(manifest("acme", { brand: { logo: "brand/missing.svg" } }));
    refusal(load, {
      field: "brand.logo",
      message:
        /^Organization pack "acme": brand\.logo "brand\/missing\.svg" names no file in the pack$/,
    });
    write(manifest("acme", { brand: { mark: "split/notes.svg" } }));
    refusal(load, {
      field: "brand.mark",
      message: /points into split\/, which is working material and never ships/,
    });
    write(manifest("acme", { brand: { mark: "brand" } }));
    refusal(load, { field: "brand.mark", message: /is not a regular file/ });
    symlinkSync(
      join(dir, "outside.svg"),
      join(dir, "pack", "acme", "brand", "linked.svg"),
    );
    write(manifest("acme", { brand: { mark: "brand/linked.svg" } }));
    refusal(load, {
      field: "brand.mark",
      message: /escapes the pack directory through a symbolic link/,
    });
    // A link inside the pack whose real file lies in split/ is refused too.
    symlinkSync(
      join(dir, "pack", "acme", "split", "notes.svg"),
      join(dir, "pack", "acme", "brand", "into-split.svg"),
    );
    write(manifest("acme", { brand: { mark: "brand/into-split.svg" } }));
    refusal(load, {
      field: "brand.mark",
      message:
        /^Organization pack "acme": brand\.mark "brand\/into-split\.svg" leads into split\/ through a symbolic link/,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a pack.json that is a symbolic link is refused, also when it points inside the pack", () => {
  const dir = fixture(
    { neutral: manifest("neutral") },
    { "pack/acme/real.json": JSON.stringify(manifest("acme")) },
  );
  try {
    symlinkSync(
      join(dir, "pack", "acme", "real.json"),
      join(dir, "pack", "acme", "pack.json"),
    );
    for (const env of [{}, { ATLAS_PACK: "acme" }])
      refusal(() => loadOrganizationPack({ root: dir, env, log: null }), {
        pack: "acme",
        field: "pack.json",
        message:
          /^Organization pack "acme": pack\.json is a symbolic link; a pack's manifest must be a regular file inside the pack$/,
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loading reports one line with the pack id and how it was chosen", async () => {
  const dir = fixture({ neutral: manifest("neutral"), acme: manifest("acme") });
  const alone = fixture({ neutral: manifest("neutral") });
  try {
    const lines = [];
    const log = (line) => lines.push(line);
    loadOrganizationPack({ root: dir, env: {}, log });
    loadOrganizationPack({ root: dir, env: { ATLAS_PACK: "neutral" }, log });
    loadOrganizationPack({ root: alone, env: {}, log });
    loadOrganizationPack({ root: alone, id: "neutral", log });
    assert.deepEqual(lines, [
      'Organization pack "acme" active (single: the only pack besides neutral)',
      'Organization pack "neutral" active (env: chosen by ATLAS_PACK)',
      'Organization pack "neutral" active (neutral: no other pack present)',
      'Organization pack "neutral" active (explicit: named by the caller)',
    ]);
    assert.equal(
      packChoiceLine({ id: "acme", source: "env" }),
      'Organization pack "acme" active (env: chosen by ATLAS_PACK)',
    );
    // The default log prints the line once per process to stderr (outside node --test).
    const env = { ...process.env, ATLAS_PACK: "neutral" };
    delete env.NODE_TEST_CONTEXT;
    const { stderr } = await promisify(execFile)(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const m = await import(${JSON.stringify(new URL("../../server/organization-pack.mjs", import.meta.url).href)}); m.loadOrganizationPack(); m.loadOrganizationPack();`,
      ],
      { cwd: root, env },
    );
    assert.equal(
      stderr,
      'Organization pack "neutral" active (env: chosen by ATLAS_PACK)\n',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(alone, { recursive: true, force: true });
  }
});

test("reserved sections are accepted as data; a pack may declare guard words", () => {
  const body = manifest("acme", {
    catalog: {},
    icons: {},
    starters: {},
    decorations: {},
    dialect: { aliases: { keys: { "old-name": "new-name" } } },
    guard: { words: ["acme"] },
  });
  assert.deepEqual(validatePackManifest(body, { id: "acme" }), []);
  refusal(
    () => validatePackManifest({ ...body, catalog: [] }, { id: "acme" }),
    {
      field: "catalog",
      message: /catalog must be object/,
    },
  );
});

test("the deploy section needs a settings file and accepts no other field", () => {
  assert.deepEqual(
    validatePackManifest(
      manifest("acme", { deploy: { settings: "deploy/s.json" } }),
      { id: "acme" },
    ),
    [{ field: "deploy.settings", value: "deploy/s.json", kind: "file" }],
  );
  refusal(
    () =>
      validatePackManifest(manifest("acme", { deploy: { region: "x" } }), {
        id: "acme",
      }),
    { field: "deploy.settings", message: /is required \(and 1 more problem\)/ },
  );
  refusal(
    () =>
      validatePackManifest(manifest("acme", { deploy: {} }), { id: "acme" }),
    { field: "deploy.settings", message: /is required/ },
  );
});

// --- browser module sources ---------------------------------------------------------------------

test("browser data drops every file field; module sources import brand files and stylesheets in order", () => {
  const dir = fixture(
    {
      acme: manifest("acme", {
        theme: {
          ...manifest("acme").theme,
          fonts: ["f.css"],
          css: ["a.css", "b.css"],
          tokens: "t.json",
        },
        brand: { logo: "logo.svg", email: { header: "h.png" } },
      }),
    },
    {
      "pack/acme/f.css": "",
      "pack/acme/a.css": "",
      "pack/acme/b.css": "",
      "pack/acme/t.json": "{}",
      "pack/acme/logo.svg": "",
      "pack/acme/h.png": "",
    },
  );
  try {
    const pack = loadOrganizationPack({ root: dir, env: {} });
    const data = browserPackData(pack);
    assert.deepEqual(data.theme, {
      schemes: { light: "acme-light", dark: "acme-dark" },
      storagePrefix: "acme",
    });
    assert.equal("brand" in data, false);
    const vite = packModuleSource(pack);
    assert.match(
      vite,
      new RegExp(
        `import brand0 from ${JSON.stringify(join(pack.directory, "logo.svg") + "?url").replaceAll("?", "\\?")}`,
      ),
    );
    assert.match(vite, /"logo": brand0/);
    assert.match(vite, /"email": Object\.freeze\(\{ "header": brand1 \}\)/);
    assert.match(
      packModuleSource(pack, { asset: "node" }),
      /"logo": "file:\/\/.*\/logo\.svg"/,
    );
    const styles = packStylesSource(pack)
      .trim()
      .split("\n")
      .map((line) => line.slice(line.lastIndexOf("/") + 1));
    assert.deepEqual(styles, ['f.css";', 'a.css";', 'b.css";']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- the repository's packs ---------------------------------------------------------------------

test("the repository's packs: neutral and every other pack load and validate; the default follows the rule", () => {
  const ids = readdirSync(join(root, "pack")).filter((name) =>
    existsSync(join(root, "pack", name, "pack.json")),
  );
  assert.ok(ids.includes(NEUTRAL_PACK), "upstream ships the neutral pack");
  for (const id of ids) {
    const pack = loadOrganizationPack({ env: { ATLAS_PACK: id } });
    assert.equal(pack.id, id);
    assert.equal(pack.contract, PACK_CONTRACT.current);
  }
  const neutral = loadOrganizationPack({ env: { ATLAS_PACK: NEUTRAL_PACK } });
  assert.deepEqual(neutral.manifest.theme.schemes, {
    light: "light",
    dark: "dark",
  });
  const others = ids.filter((id) => id !== NEUTRAL_PACK);
  if (others.length > 1)
    assert.throws(() => loadOrganizationPack({ env: {} }), /set ATLAS_PACK/);
  else
    assert.equal(
      loadOrganizationPack({ env: {} }).id,
      others.length === 1 ? others[0] : NEUTRAL_PACK,
    );
});

// --- layering rule ------------------------------------------------------------------------------

test("layerById: base always loads in order, pack overrides by id and appends new ids, never removes", () => {
  const base = [
    { id: "a", name: "A", icon: "a.svg", kind: "service" },
    { id: "b", name: "B", icon: "b.svg", kind: "store" },
  ];
  const pack = [
    { id: "c", name: "C" },
    { id: "b", icon: "pack-b.svg" },
  ];
  const before = structuredClone({ base, pack });
  assert.deepEqual(layerById(base, pack), [
    { id: "a", name: "A", icon: "a.svg", kind: "service" },
    { id: "b", name: "B", icon: "pack-b.svg", kind: "store" },
    { id: "c", name: "C" },
  ]);
  assert.deepEqual({ base, pack }, before, "inputs are never modified");
  assert.deepEqual(layerById(base, []), base);
  assert.deepEqual(layerById(base), base);
  assert.deepEqual(
    layerById([{ ref: "x", v: 1 }], [{ ref: "x", v: 2 }], { key: "ref" }),
    [{ ref: "x", v: 2 }],
  );
});

test("layerById: overridable limits what a pack may change; bad ids throw", () => {
  const base = [{ id: "a", name: "A", kind: "service" }];
  assert.deepEqual(
    layerById(base, [{ id: "a", name: "Z" }], {
      overridable: ["name", "icon"],
    }),
    [{ id: "a", name: "Z", kind: "service" }],
  );
  assert.throws(
    () =>
      layerById(base, [{ id: "a", kind: "store" }], { overridable: ["name"] }),
    (error) =>
      error instanceof PackLayerError &&
      error.id === "a" &&
      error.field === "kind" &&
      /pack entry "a" may not override "kind"/.test(error.message),
  );
  // New entries are not overrides: they may carry any field.
  assert.equal(
    layerById(base, [{ id: "n", kind: "x" }], { overridable: ["name"] }).length,
    2,
  );
  assert.throws(
    () => layerById([{ id: "a" }, { id: "a" }], []),
    /base id "a" appears twice/,
  );
  assert.throws(
    () => layerById(base, [{ id: "b" }, { id: "b" }]),
    /pack id "b" appears twice/,
  );
  assert.throws(() => layerById(base, [{ name: "x" }]), /pack entry has no id/);
  assert.throws(() => layerById(base, ["x"]), /pack entry must be an object/);
  assert.throws(() => layerById(null, []), /base entries must be an array/);
});

test("layerMap: pack keys add and override, base keys always stay", () => {
  const base = { "shell.title": "Atlas", "home.welcome": "Welcome" };
  assert.deepEqual(
    layerMap(base, { "shell.title": "Org Atlas", "extra.key": "x" }),
    {
      "shell.title": "Org Atlas",
      "home.welcome": "Welcome",
      "extra.key": "x",
    },
  );
  assert.deepEqual(layerMap(base), base);
  assert.notEqual(layerMap(base), base);
  assert.throws(() => layerMap(base, []), PackLayerError);
});
