import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import {
  LOCAL_DEFAULTS,
  composeEnv,
  localSettings,
  localSettingsOf,
  testImageTags,
  testPort,
} from "../../server/local-settings.mjs";
import { validatePackManifest } from "../../server/organization-pack.mjs";
import { DEV_DEFAULTS } from "../dev-managed.mjs";
import { imageBuildArgs } from "../local-image.mjs";

const root = new URL("../../", import.meta.url);
const text = (path) => readFileSync(new URL(path, root), "utf8");
const neutral = JSON.parse(text("pack/neutral/pack.json"));

// The values Atlas used on a developer machine before 2026-11-15 (the source repository's).
const SOURCE = Object.freeze({
  devPort: 5181,
  devDatabasePort: 54329,
  devContainer: "atlas-dev-postgres",
  devVolume: "atlas-dev-pgdata",
  devStateDir: ".atlas-dev",
  localModePort: 5180,
  previewPort: 5181,
  serverPort: 5181,
  dockerProject: "atlas-local",
  dockerPort: 8080,
  entraProject: "atlas-local-entra",
  entraPort: 8443,
  imagePrefix: "atlas",
  testPortOffset: 0,
});

test("a pack without a local section gets Atlas's defaults", () => {
  assert.deepEqual({ ...localSettingsOf(neutral) }, { ...LOCAL_DEFAULTS });
  assert.deepEqual(
    { ...LOCAL_DEFAULTS },
    {
      devPort: 6181,
      devDatabasePort: 55329,
      devContainer: "elabs-dev-postgres",
      devVolume: "elabs-dev-pgdata",
      devStateDir: ".elabs-dev",
      previewPort: 6181,
      serverPort: 6181,
      dockerProject: "elabs-local",
      dockerPort: 9080,
      entraProject: "elabs-local-entra",
      entraPort: 9443,
      imagePrefix: "elabs",
      testPortOffset: 1000,
    },
  );
});

test("a fork's local section sets every value, the source repository's included", () => {
  const manifest = { ...neutral, local: SOURCE };
  validatePackManifest(manifest, { id: "neutral" });
  const settings = localSettingsOf(manifest);
  // DG-113: localModePort is accepted and ignored.
  const { localModePort: _ignored, ...used } = SOURCE;
  assert.deepEqual({ ...settings }, used);
  assert.deepEqual(testImageTags(settings), {
    managed: "atlas-internal-v1-test",
    ops: "atlas-ops-test",
    render: "atlas-render-test",
    convert: "atlas-convert-test",
  });
  assert.equal(testPort(5310, settings), 5310);
  assert.deepEqual(composeEnv(settings), {
    ATLAS_LOCAL_PROJECT: "atlas-local",
    ATLAS_LOCAL_IMAGES: "atlas-local",
    ATLAS_LOCAL_PORT: "8080",
    ATLAS_ENTRA_PROJECT: "atlas-local-entra",
    ATLAS_ENTRA_IMAGES: "atlas-local-entra",
    ATLAS_ENTRA_PORT: "8443",
  });
  // One key alone; the others keep their defaults.
  assert.deepEqual(
    { ...localSettingsOf({ local: { devPort: 7000 } }) },
    { ...LOCAL_DEFAULTS, devPort: 7000 },
  );
});

test("DG-113: an older pack's localModePort still validates and is ignored", () => {
  // The removed local mode's port: nothing reads it any more, and a fork's pack that still sets
  // it keeps passing the contract rather than failing on a key it cannot act on.
  const manifest = {
    ...neutral,
    local: { localModePort: 5180, devPort: 7000 },
  };
  validatePackManifest(manifest, { id: "neutral" });
  const settings = localSettingsOf(manifest);
  assert.equal(Object.hasOwn(settings, "localModePort"), false);
  assert.equal(Object.hasOwn(LOCAL_DEFAULTS, "localModePort"), false);
  assert.deepEqual({ ...settings }, { ...LOCAL_DEFAULTS, devPort: 7000 });
});

test("the pack contract refuses an unknown key, a privileged port and a path as a folder name", () => {
  for (const local of [
    { bogus: 1 },
    { devPort: 80 },
    { devStateDir: "../outside" },
    { devContainer: "--privileged" },
  ])
    assert.throws(
      () => validatePackManifest({ ...neutral, local }, { id: "neutral" }),
      /local/,
      JSON.stringify(local),
    );
});

test("pnpm dev, the image builds and the browser tests read the setting", () => {
  const settings = localSettings();
  assert.equal(DEV_DEFAULTS.port, settings.devPort);
  assert.equal(DEV_DEFAULTS.dbPort, settings.devDatabasePort);
  assert.equal(DEV_DEFAULTS.container, settings.devContainer);
  assert.equal(DEV_DEFAULTS.volume, settings.devVolume);
  assert.equal(DEV_DEFAULTS.stateDir, join(homedir(), settings.devStateDir));
  assert.deepEqual(imageBuildArgs("managed"), [
    "build",
    "--tag",
    testImageTags().managed,
    ".",
  ]);
  assert.equal(imageBuildArgs("unknown"), null);
});

test("the Compose files, package scripts and .mcp.json name no local port, project or image of their own", () => {
  const local = parse(text("compose.yaml"), { merge: true });
  assert.match(local.name, /^\$\{ATLAS_LOCAL_PROJECT:\?/);
  for (const [name, service] of Object.entries(local.services))
    if (service.image && !service.image.startsWith("postgres:"))
      assert.match(service.image, /^\$\{ATLAS_LOCAL_IMAGES:\?/, name);
  assert.deepEqual(local.services.atlas.ports, [
    "127.0.0.1:${ATLAS_LOCAL_PORT:?start this stack with pnpm local}:8080",
  ]);
  const entra = parse(text("compose.entra.yaml"), { merge: true });
  assert.match(entra.name, /^\$\{ATLAS_ENTRA_PROJECT:\?/);
  for (const [name, service] of Object.entries(entra.services))
    if (service.image && !/^(postgres|caddy):/.test(service.image))
      assert.match(service.image, /^\$\{ATLAS_ENTRA_IMAGES:\?/, name);
  assert.match(
    entra.services.proxy.ports[0],
    /^127\.0\.0\.1:\$\{ATLAS_ENTRA_PORT:\?.*\}:8443$/,
  );
  const scripts = JSON.parse(text("package.json")).scripts;
  for (const [name, command] of Object.entries(scripts))
    assert.doesNotMatch(command, /--port \d|--tag /, name);
  assert.match(
    JSON.parse(text(".mcp.json")).mcpServers.atlas.url,
    /^\$\{ATLAS_MCP_URL:-/,
  );
});

test("the command line prints one value, every value and the Compose variables", () => {
  const run = (...args) =>
    execFileSync(process.execPath, ["server/local-settings.mjs", ...args], {
      cwd: new URL(".", root),
      encoding: "utf8",
    });
  assert.equal(run("--get", "devPort").trim(), String(localSettings().devPort));
  assert.deepEqual(JSON.parse(run("--json")), { ...localSettings() });
  assert.deepEqual(
    Object.fromEntries(
      run("--env")
        .trim()
        .split("\n")
        .map((line) => line.split("=")),
    ),
    composeEnv(),
  );
});
