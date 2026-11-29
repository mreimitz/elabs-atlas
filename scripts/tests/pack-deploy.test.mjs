// Deploy settings (docs/organization-pack.md, "Deploy settings"): since pack contract 2 they are
// no part of an organization pack but deploy/<target>/settings.json at the repository root, read
// by server/pack-deploy.mjs, printed by scripts/pack-value.mjs and defaulted into the local
// operations service by infra/local/operations/pack-default.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  assertDeployable,
  deploySettingsPath,
  deployValue,
  DeploySettingsError,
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

const REAL = {
  azure: {
    subscription: "sub-1",
    resourceGroup: "rg-atlas",
    registry: "registryatlas",
    registryTask: "atlas-release",
    containerApp: "atlas-app",
    postgresServer: "atlas-db",
    host: "atlas.example.org",
    decommissionedHosts: ["old.example.org", "older.example.org"],
  },
  repository: { slug: "example/atlas", branch: "main" },
};

/** A temporary repository root whose deploy/azure/settings.json holds `body`. */
function withSettings(body, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-deploy-"));
  mkdirSync(join(dir, "deploy", "azure"), { recursive: true });
  writeFileSync(
    join(dir, "deploy", "azure", "settings.json"),
    typeof body === "string" ? body : JSON.stringify(body),
  );
  for (const [path, text] of Object.entries(extra)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test("the checkout's deploy settings load from deploy/azure/settings.json, with placeholders only", () => {
  assert.equal(deploySettingsPath(), "deploy/azure/settings.json");
  const settings = loadDeploySettings();
  assert.deepEqual(Object.keys(settings).sort(), ["azure", "repository"]);
  assert.equal(settings.repository.branch, "main");
  assert.deepEqual(placeholderPaths(settings).sort(), [
    "azure.containerApp",
    "azure.host",
    "azure.postgresServer",
    "azure.registry",
    "azure.registryTask",
    "azure.resourceGroup",
    "azure.subscription",
    "repository.slug",
  ]);
});

test("no organization pack carries deploy settings, in its manifest, its folder or its browser data", () => {
  assert.ok(packIds.includes("neutral"));
  for (const id of packIds) {
    const manifest = JSON.parse(
      readFileSync(join(root, "pack", id, "pack.json"), "utf8"),
    );
    assert.equal("deploy" in manifest, false, `${id}: pack.json`);
    assert.equal(
      existsSync(join(root, "pack", id, "deploy")),
      false,
      `${id}: deploy/`,
    );
    const pack = loadOrganizationPack({ root, id, log: null });
    assert.equal("deploy" in browserPackData(pack), false, id);
  }
});

test("values print one per line for lists; the repository's clone address and task context are derived", () => {
  const dir = withSettings(REAL);
  try {
    const settings = loadDeploySettings({ root: dir });
    assertDeployable(settings);
    assert.equal(
      deployValue(settings, "repository.cloneUrl"),
      "https://github.com/example/atlas.git",
    );
    assert.equal(
      deployValue(settings, "repository.taskContext"),
      "https://github.com/example/atlas.git#main",
    );
    assert.equal(deployValue(settings, "azure"), undefined);
    for (const [path, expected] of [
      ["azure.resourceGroup", "rg-atlas\n"],
      ["azure.decommissionedHosts", "old.example.org\nolder.example.org\n"],
      ["repository.taskContext", "https://github.com/example/atlas.git#main\n"],
    ]) {
      const io = capture();
      assert.equal(run([path], {}, io.out, io.err, { root: dir }), 0, path);
      assert.equal(io.text.out, expected, path);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("settings that still hold placeholders are refused for deploy unless asked for", () => {
  const settings = loadDeploySettings();
  assert.throws(
    () => assertDeployable(settings),
    (error) =>
      error instanceof DeploySettingsError &&
      /^Deploy settings \(deploy\/azure\/settings\.json\): still holds placeholder values \(.*azure\.resourceGroup.*\)/.test(
        error.message,
      ),
  );
  const io = capture();
  assert.equal(run(["azure.resourceGroup"], {}, io.out, io.err), 2);
  assert.match(io.text.err, /deploy\/azure\/settings\.json.*placeholder/);
  assert.equal(io.text.out, "");
  const allowed = capture();
  assert.equal(
    run(
      ["azure.resourceGroup", "--allow-placeholder"],
      {},
      allowed.out,
      allowed.err,
    ),
    0,
  );
  assert.equal(allowed.text.out, "<your-resource-group>\n");
});

test("an unknown value and a wrong argument count are refused", () => {
  const io = capture();
  assert.equal(
    run(["azure.nothing", "--allow-placeholder"], {}, io.out, io.err),
    2,
  );
  assert.match(io.text.err, /"azure\.nothing" does not exist/);
  assert.equal(run([], {}, io.out, io.err), 64);
  assert.equal(run(["a.b", "c.d"], {}, io.out, io.err), 64);
});

test("malformed deploy settings are refused naming the file and the field", () => {
  const { hostNote, ...azure } = { ...REAL.azure, hostNote: "x" };
  assert.equal(hostNote, "x");
  const cases = [
    ["{ nope", null, /is not valid JSON/],
    ["[]", null, /must be a JSON object/],
    [
      { ...REAL, signIn: { accountLabel: "x" } },
      "signIn",
      /is not a deploy setting/,
    ],
    [
      { ...REAL, azure: { ...azure, region: "x" } },
      "azure.region",
      /is not a deploy setting/,
    ],
    [
      { repository: REAL.repository },
      "azure",
      /is required and must be an object/,
    ],
    [
      { ...REAL, azure: { ...azure, host: undefined } },
      "azure.host",
      /is required/,
    ],
    [
      { ...REAL, azure: { ...azure, host: " " } },
      "azure.host",
      /must be a non-empty string/,
    ],
    [
      { ...REAL, azure: { ...azure, decommissionedHosts: ["a", 1] } },
      "azure.decommissionedHosts",
      /must be a list of non-empty strings/,
    ],
    [
      { ...REAL, repository: { slug: "no-slash", branch: "main" } },
      "repository.slug",
      /must look like owner\/repository/,
    ],
  ];
  for (const [body, field, message] of cases) {
    const dir = withSettings(body);
    try {
      assert.throws(
        () => loadDeploySettings({ root: dir }),
        (error) => {
          assert.ok(error instanceof DeploySettingsError, String(error));
          assert.equal(error.code, "deploy-settings-invalid");
          assert.equal(error.field, field);
          assert.match(
            error.message,
            /^Deploy settings \(deploy\/azure\/settings\.json\): /,
          );
          assert.match(error.message, message);
          return true;
        },
        String(field),
      );
      const io = capture();
      assert.equal(
        run(["azure.host"], {}, io.out, io.err, { root: dir }),
        2,
        String(field),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const empty = mkdtempSync(join(tmpdir(), "atlas-deploy-"));
  try {
    assert.throws(
      () => loadDeploySettings({ root: empty }),
      /deploy\/azure\/settings\.json\): does not exist/,
    );
    assert.throws(
      () => loadDeploySettings({ root: empty, target: "aws" }),
      /names no deploy target \(known: azure\)/,
    );
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
  // hostNote is the one optional value.
  const optional = withSettings({ ...REAL, azure });
  try {
    assert.equal(
      loadDeploySettings({ root: optional }).azure.hostNote,
      undefined,
    );
  } finally {
    rmSync(optional, { recursive: true, force: true });
  }
});

test("wording.<key> prints the active pack's product wording, such as the sign-in account label", () => {
  const fixture = new URL("./fixtures/pack-contract-2/acme/", import.meta.url);
  const manifest = JSON.parse(
    readFileSync(new URL("pack.json", fixture), "utf8"),
  );
  manifest.product.wording["signIn.accountLabel"] = "Acme";
  const dir = withSettings(REAL);
  cpSync(fileURLToPath(fixture), join(dir, "pack", "acme"), {
    recursive: true,
  });
  writeFileSync(
    join(dir, "pack", "acme", "pack.json"),
    JSON.stringify(manifest),
  );
  try {
    const io = capture();
    assert.equal(
      run(
        ["wording.signIn.accountLabel"],
        { ATLAS_PACK: "acme" },
        io.out,
        io.err,
        { root: dir },
      ),
      0,
      io.text.err,
    );
    assert.equal(io.text.out, "Acme\n");
    const missing = capture();
    assert.equal(
      run(
        ["wording.signIn.nothing"],
        { ATLAS_PACK: "acme" },
        missing.out,
        missing.err,
        { root: dir },
      ),
      2,
    );
    assert.match(
      missing.text.err,
      /Organization pack "acme": product\.wording sets no "signIn\.nothing"/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The neutral pack sets no account label: the local Entra script falls back to its own word.
  const neutral = capture();
  assert.equal(
    run(
      ["wording.signIn.accountLabel"],
      { ATLAS_PACK: "neutral" },
      neutral.out,
      neutral.err,
    ),
    2,
  );
  assert.match(
    readFileSync(join(root, "infra/local-entra/start.sh"), "utf8"),
    /node scripts\/pack-value\.mjs wording\.signIn\.accountLabel /,
  );
});

test("the local operations default repository is the deploy settings' slug, or empty", () => {
  assert.equal(
    defaultUpdatesRepository(),
    "",
    "the checkout holds a placeholder",
  );
  const dir = withSettings(REAL);
  const file = join(dir, "deploy", "azure", "settings.json");
  try {
    assert.equal(defaultUpdatesRepository({ file }), "example/atlas");
    writeFileSync(
      file,
      JSON.stringify({ repository: { slug: "<owner>/<repository>" } }),
    );
    assert.equal(defaultUpdatesRepository({ file }), "");
    writeFileSync(file, "{ nope");
    assert.equal(defaultUpdatesRepository({ file }), "");
    rmSync(file);
    assert.equal(defaultUpdatesRepository({ file }), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the local operations image copies the deploy settings, not the pack", () => {
  const dockerfile = readFileSync(
    join(root, "infra/local/operations/Dockerfile"),
    "utf8",
  );
  assert.match(
    dockerfile,
    /^COPY deploy\/azure\/settings\.json \.\/deploy\/azure\/settings\.json$/m,
  );
  assert.doesNotMatch(dockerfile, /COPY pack\/|ATLAS_PACK/);
});
