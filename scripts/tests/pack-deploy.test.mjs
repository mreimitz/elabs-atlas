import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadOrganizationPack,
  OrganizationPackError,
} from "../../server/organization-pack.mjs";
import {
  assertDeployable,
  deployValue,
  loadDeploySettings,
  placeholderPaths,
} from "../../server/pack-deploy.mjs";
import { browserPackData } from "../../server/organization-pack-plugin.mjs";
import { run } from "../pack-value.mjs";
import { defaultUpdatesRepository } from "../../infra/local/operations/pack-default.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const packIds = readdirSync(join(root, "pack"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((id) => existsSync(join(root, "pack", id, "pack.json")));
const capture = () => {
  const text = { out: "", err: "" };
  return {
    text,
    out: { write: (s) => (text.out += s) },
    err: { write: (s) => (text.err += s) },
  };
};
const leaves = (settings) =>
  Object.entries(settings).flatMap(([section, fields]) =>
    Object.keys(fields).map((key) => `${section}.${key}`),
  );

test("every pack's deploy settings load and are complete", () => {
  for (const id of packIds) {
    const pack = loadOrganizationPack({ root, id });
    const settings = loadDeploySettings(pack);
    assert.ok(leaves(settings).length >= 11, id);
  }
});

test("resolved values equal the pack's recorded expectations", () => {
  let checked = 0;
  for (const id of packIds) {
    const pack = loadOrganizationPack({ root, id });
    const file = pack.files["deploy.expectations"];
    if (!file) continue;
    const settings = loadDeploySettings(pack);
    assertDeployable(pack, settings);
    const expected = JSON.parse(readFileSync(file, "utf8"));
    for (const [path, value] of Object.entries(expected)) {
      assert.deepEqual(deployValue(settings, path), value, `${id}: ${path}`);
      checked++;
    }
    // Every settings value is covered by an expectation, so none can change unnoticed.
    for (const path of leaves(settings))
      assert.ok(path in expected, `${id}: no expectation for ${path}`);
  }
  // Which packs record expectations is each pack's own check (pack/<id>/checks/); a pack
  // without a file records none, so a checkout holding only the neutral pack checks none here.
  assert.equal(
    checked,
    packIds
      .map(
        (id) => loadOrganizationPack({ root, id }).files["deploy.expectations"],
      )
      .filter(Boolean)
      .reduce(
        (sum, file) =>
          sum + Object.keys(JSON.parse(readFileSync(file, "utf8"))).length,
        0,
      ),
  );
});

test("a pack's recorded expectations are compared value by value, lists included", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-deploy-expected-"));
  try {
    mkdirSync(join(dir, "pack", "acme", "deploy"), { recursive: true });
    const settings = {
      azure: {
        subscription: "sub-1",
        resourceGroup: "rg-acme",
        registry: "acmeregistry",
        registryTask: "acme-build",
        containerApp: "acme-atlas",
        postgresServer: "acme-pg",
        host: "atlas.acme.example",
        decommissionedHosts: ["old.acme.example"],
      },
      repository: { slug: "acme/atlas", branch: "main" },
      signIn: { accountLabel: "Acme" },
    };
    writeFileSync(
      join(dir, "pack", "acme", "deploy", "settings.json"),
      JSON.stringify(settings),
    );
    writeFileSync(
      join(dir, "pack", "acme", "pack.json"),
      JSON.stringify({
        contract: 1,
        id: "acme",
        organization: { name: "Acme", shortName: "Acme" },
        product: { name: "Atlas", wording: {} },
        theme: {
          schemes: { light: "light", dark: "dark" },
          storagePrefix: "acme",
        },
        deploy: { settings: "deploy/settings.json" },
      }),
    );
    const pack = loadOrganizationPack({ root: dir, id: "acme" });
    const loaded = loadDeploySettings(pack);
    assertDeployable(pack, loaded);
    assert.equal(leaves(loaded).length, 11);
    for (const path of leaves(loaded)) {
      const [section, key] = path.split(".");
      assert.deepEqual(deployValue(loaded, path), settings[section][key], path);
    }
    assert.deepEqual(deployValue(loaded, "azure.decommissionedHosts"), [
      "old.acme.example",
    ]);
    assert.notDeepEqual(
      deployValue(loaded, "azure.host"),
      "atlas.other.example",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the helper prints the same values the expectations record, one per line for lists", () => {
  for (const id of packIds) {
    const pack = loadOrganizationPack({ root, id });
    const file = pack.files["deploy.expectations"];
    if (!file) continue;
    for (const [path, value] of Object.entries(
      JSON.parse(readFileSync(file, "utf8")),
    )) {
      const io = capture();
      assert.equal(
        run([path], { ATLAS_PACK: id }, io.out, io.err),
        0,
        `${id}: ${path}`,
      );
      assert.equal(io.text.out, [].concat(value).join("\n") + "\n");
    }
  }
});

test("a pack that still holds placeholders is refused for deploy", () => {
  const pack = loadOrganizationPack({ root, id: "neutral" });
  const settings = loadDeploySettings(pack);
  assert.ok(placeholderPaths(settings).includes("azure.resourceGroup"));
  assert.throws(
    () => assertDeployable(pack, settings),
    /placeholder values.*azure\.resourceGroup/,
  );
  const io = capture();
  assert.equal(
    run(["azure.resourceGroup"], { ATLAS_PACK: "neutral" }, io.out, io.err),
    2,
  );
  assert.match(io.text.err, /Organization pack "neutral".*placeholder/);
  assert.equal(io.text.out, "");
  const allowed = capture();
  assert.equal(
    run(
      ["azure.resourceGroup", "--allow-placeholder"],
      { ATLAS_PACK: "neutral" },
      allowed.out,
      allowed.err,
    ),
    0,
  );
  assert.equal(allowed.text.out, "<your-resource-group>\n");
});

test("an unknown value and a missing argument are refused", () => {
  const io = capture();
  assert.equal(
    run(
      ["azure.nothing", "--allow-placeholder"],
      { ATLAS_PACK: "neutral" },
      io.out,
      io.err,
    ),
    2,
  );
  assert.equal(run([], {}, io.out, io.err), 64);
});

test("malformed deploy settings are refused naming the pack and field", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-deploy-"));
  try {
    mkdirSync(join(dir, "pack", "acme", "deploy"), { recursive: true });
    const settings = JSON.parse(
      readFileSync(
        join(root, "pack", "neutral", "deploy", "settings.json"),
        "utf8",
      ),
    );
    const write = (value) => {
      writeFileSync(
        join(dir, "pack", "acme", "deploy", "settings.json"),
        JSON.stringify(value),
      );
      writeFileSync(
        join(dir, "pack", "acme", "pack.json"),
        JSON.stringify({
          contract: 1,
          id: "acme",
          organization: { name: "Acme", shortName: "Acme" },
          product: { name: "Atlas", wording: {} },
          theme: {
            schemes: { light: "light", dark: "dark" },
            storagePrefix: "acme",
          },
          deploy: { settings: "deploy/settings.json" },
        }),
      );
      return loadOrganizationPack({ root: dir, id: "acme" });
    };
    assert.deepEqual(loadDeploySettings(write(settings)), settings);
    assert.throws(
      () =>
        loadDeploySettings(
          write({ ...settings, azure: { ...settings.azure, host: "" } }),
        ),
      (e) =>
        e instanceof OrganizationPackError &&
        e.field === "deploy.settings.azure.host",
    );
    assert.throws(
      () => loadDeploySettings(write({ ...settings, extra: {} })),
      (e) => e.field === "deploy.settings.extra",
    );
    const { signIn: _signIn, ...withoutSignIn } = settings;
    assert.throws(
      () => loadDeploySettings(write(withoutSignIn)),
      (e) => e.field === "deploy.settings.signIn",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the local operations default repository is the pack's slug, or empty for a placeholder", () => {
  for (const id of packIds) {
    const pack = loadOrganizationPack({ root, id });
    const slug = loadDeploySettings(pack).repository.slug;
    assert.equal(
      defaultUpdatesRepository({ env: { ATLAS_PACK: id } }),
      slug.includes("<") ? "" : slug,
    );
  }
  assert.equal(
    defaultUpdatesRepository({ env: { ATLAS_PACK: "no-such-pack" } }),
    "",
  );
});

test("release, infra and deploy files outside pack/ hold none of a pack's recorded values", () => {
  const files = [
    ".claude/commands/release.md",
    "infra/local/operations/config.mjs",
    "infra/local/operations/pack-default.mjs",
    "infra/local-entra/start.sh",
    "infra/local-entra/entra.env.example",
    "compose.entra.yaml",
    ...readdirSync(join(root, "scripts/deploy")).map(
      (f) => `scripts/deploy/${f}`,
    ),
    ...readdirSync(join(root, "infra/azure"))
      .filter((f) => f.endsWith(".json") || f.endsWith(".yaml"))
      .map((f) => `infra/azure/${f}`),
  ];
  for (const id of packIds) {
    const pack = loadOrganizationPack({ root, id });
    const file = pack.files["deploy.expectations"];
    if (!file) continue;
    const values = Object.values(JSON.parse(readFileSync(file, "utf8")))
      .flat()
      .filter(
        (value) => value.length > 6 && !["atlas", "main"].includes(value),
      );
    for (const name of files) {
      const text = readFileSync(join(root, name), "utf8");
      for (const value of values)
        assert.ok(!text.includes(value), `${name} names "${value}"`);
    }
  }
});

test("the browser data of a pack never carries the deploy section", () => {
  for (const id of packIds) {
    const pack = loadOrganizationPack({ root, id });
    assert.ok(pack.manifest.deploy);
    assert.equal("deploy" in browserPackData(pack), false, id);
  }
});

test("the operations default repository follows the pack selection rule over temporary packs", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-default-"));
  const pack = join(dir, "pack");
  const add = (id, slug) => {
    mkdirSync(join(pack, id, "deploy"), { recursive: true });
    writeFileSync(
      join(pack, id, "pack.json"),
      JSON.stringify({ deploy: { settings: "deploy/settings.json" } }),
    );
    writeFileSync(
      join(pack, id, "deploy", "settings.json"),
      JSON.stringify({ repository: { slug } }),
    );
  };
  try {
    mkdirSync(pack);
    assert.equal(defaultUpdatesRepository({ env: {}, directory: pack }), "");
    add("neutral", "<owner>/<repository>");
    assert.equal(defaultUpdatesRepository({ env: {}, directory: pack }), "");
    add("one", "acme/atlas");
    assert.equal(
      defaultUpdatesRepository({ env: {}, directory: pack }),
      "acme/atlas",
    );
    add("two", "other/atlas");
    // Several packs and no ATLAS_PACK: the loader refuses, so the field stays empty.
    assert.equal(defaultUpdatesRepository({ env: {}, directory: pack }), "");
    assert.equal(
      defaultUpdatesRepository({ env: { ATLAS_PACK: "two" }, directory: pack }),
      "other/atlas",
    );
    // A symbolic link is not a pack, whether found by selection or named.
    rmSync(join(pack, "two"), { recursive: true });
    symlinkSync(join(pack, "one"), join(pack, "two"));
    assert.equal(
      defaultUpdatesRepository({ env: {}, directory: pack }),
      "acme/atlas",
    );
    assert.equal(
      defaultUpdatesRepository({ env: { ATLAS_PACK: "two" }, directory: pack }),
      "",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
