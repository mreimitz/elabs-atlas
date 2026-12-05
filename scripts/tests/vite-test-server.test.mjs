import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as helper from "./helpers/vite-server.mjs";

const { ssrTestServer, testViteServer } = helper;

// The unit tests run as parallel processes. A Vite dev server started there with Vite's own
// createServer shares node_modules/.vite and the HMR port 24678 with every other one, and one
// process's start cleared another's dependency cache ("ENOTEMPTY: directory not empty, rmdir
// node_modules/.vite/deps") or took its port, failing a whole test file at random under load.

const root = fileURLToPath(new URL("../../", import.meta.url));
const testDirs = ["scripts/tests", "scripts/integration"];
// A history folder's checks (scripts/pack-checks.mjs) run beside them, at any depth; a checkout
// without history folders has none.
const HISTORY_CHECKS = "scripts/history-checks";
// The pack test kit's modules start Vite servers for pack checks, which run in parallel too.
const KIT = "test-kit";
// Files allowed Vite's own createServer, and why.
const ALLOWED = new Set([
  // Hands it to the real dev harness under test, with its own cacheDir and no discovery.
  "scripts/tests/dev-managed.test.mjs",
  // This file, whose patterns below name it.
  "scripts/tests/vite-test-server.test.mjs",
  // The one implementation of the isolated test servers (scripts/tests/helpers/vite-server.mjs
  // re-exports it); every other kit module starts its servers through it.
  "test-kit/vite-server.mjs",
]);

/**
 * Test files, plus the scripts/ modules they import, which start servers for them, plus every
 * module of the pack test kit (its staged data folder aside).
 */
function testModules() {
  const files = new Set();
  for (const name of readdirSync(join(root, KIT), { recursive: true })) {
    const rel = String(name).split("\\").join("/");
    if (rel === "data" || rel.startsWith("data/")) continue;
    if (/\.(?:[cm]?js|ts|tsx)$/.test(rel)) files.add(join(root, KIT, rel));
  }
  for (const dir of testDirs)
    for (const name of readdirSync(join(root, dir)))
      if (name.endsWith(".test.mjs")) files.add(join(root, dir, name));
  if (existsSync(join(root, HISTORY_CHECKS)))
    for (const name of readdirSync(join(root, HISTORY_CHECKS), {
      recursive: true,
    }))
      if (name.endsWith(".test.mjs"))
        files.add(join(root, HISTORY_CHECKS, name));
  for (const file of [...files]) {
    const text = readFileSync(file, "utf8");
    for (const [, spec] of text.matchAll(
      /(?:from\s+|import\(\s*)"(\.{1,2}\/[^"]+\.mjs)"/g,
    )) {
      const target = resolve(dirname(file), spec);
      if (dirname(target) === join(root, "scripts") && existsSync(target))
        files.add(target);
    }
  }
  return [...files].sort();
}

const VITE_SERVER = [
  // import { createServer } from "vite" (also renamed), or the same from import("vite").
  /\{[^}]*\bcreateServer\b[^}]*\}\s*=?\s*(?:from\s*|await\s+import\(\s*)["']vite["']/,
  // import * as vite from "vite"; vite.createServer(...)
  /import\s+\*\s+as\s+(\w+)\s+from\s+["']vite["'][\s\S]*\b\1\.createServer\(/,
];

test("no unit test or pack test kit module starts a Vite server outside the test helper", () => {
  const offenders = testModules()
    .filter((file) =>
      VITE_SERVER.some((pattern) => pattern.test(readFileSync(file, "utf8"))),
    )
    .map((file) => relative(root, file))
    .filter((file) => !ALLOWED.has(file));
  assert.deepEqual(
    offenders,
    [],
    "Start Vite in a test with ssrTestServer(root) or testViteServer(config) from " +
      "scripts/tests/helpers/vite-server.mjs (in test-kit/: from test-kit/vite-server.mjs), " +
      "not Vite's createServer: test files run in " +
      "parallel, and a server on the shared node_modules/.vite cache or HMR port breaks the " +
      `others. Offending files:\n${offenders.join("\n")}`,
  );
});

test("each test server has its own dependency cache, removed when it closes", async () => {
  const first = await ssrTestServer(root);
  const second = await ssrTestServer(root);
  try {
    const caches = [first, second].map((server) => server.config.cacheDir);
    assert.notEqual(caches[0], caches[1]);
    for (const cache of caches) {
      assert.ok(existsSync(cache), `${cache} exists while the server runs`);
      assert.ok(
        !cache.startsWith(join(root, "node_modules")),
        `${cache} is not the shared node_modules cache`,
      );
    }
    for (const server of [first, second]) {
      const deps = server.config.optimizeDeps;
      assert.equal(deps.noDiscovery, true);
      assert.deepEqual(deps.include, []);
      assert.equal(server.config.server.hmr, false);
      assert.equal(server.config.server.ws, false);
    }
    // It still loads the app's source.
    const { estimateNodeSize } = await first.ssrLoadModule(
      `${root}src/layout/node-size-estimate.ts`,
    );
    assert.equal(typeof estimateNodeSize, "function");
    await first.close();
    assert.ok(!existsSync(caches[0]), "the closed server's cache is removed");
    assert.ok(existsSync(caches[1]), "the other server's cache is untouched");
  } finally {
    await first.close();
    await second.close();
  }
});

test("a caller that leaves configFile out still gets the app's Vite config", async () => {
  // session-contract.test.mjs checks what the app's own vite.config.ts serves at /api/session.
  const server = await testViteServer({
    root,
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  try {
    assert.equal(server.config.configFile, join(root, "vite.config.ts"));
    assert.notEqual(
      server.config.cacheDir,
      join(root, "node_modules/.vite-atlas"),
    );
    assert.equal(server.config.optimizeDeps.noDiscovery, true);
  } finally {
    await server.close();
  }
});

test("what the caller sets wins over the helper's defaults", async () => {
  const server = await testViteServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: { port: 0 } },
    appType: "custom",
  });
  try {
    assert.equal(server.config.logLevel, "silent");
    assert.equal(server.config.server.hmr.port, 0);
    assert.equal(server.config.optimizeDeps.noDiscovery, true);
  } finally {
    await server.close();
  }
});

const KIT_VITE_SERVER = join(root, "test-kit/vite-server.mjs");

test("the test helper is the pack test kit's Vite server, and only the kit's testViteServer adds the pack plugin", async () => {
  const own = await import(pathToFileURL(KIT_VITE_SERVER).href);
  assert.equal(helper.testViteServer, own.testViteServer);
  assert.equal(helper.ssrTestServer, own.ssrTestServer);
  assert.equal(typeof own.isolatedViteServer, "function");
  const config = {
    root,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true },
    appType: "custom",
  };
  const packPlugins = (server) =>
    server.config.plugins.filter(
      (plugin) => plugin.name === "atlas-organization-pack",
    ).length;
  const isolated = await own.isolatedViteServer(config);
  const withPack = await own.testViteServer(config);
  try {
    assert.equal(packPlugins(isolated), 0, "isolatedViteServer adds no plugin");
    assert.equal(
      packPlugins(withPack),
      1,
      "testViteServer adds the pack plugin",
    );
  } finally {
    await isolated.close();
    await withPack.close();
  }
});

test("two kit Vite servers started at once keep separate caches and open no HMR socket", async () => {
  const { ssrTestServer: kitServer } = await import(
    pathToFileURL(KIT_VITE_SERVER).href
  );
  const servers = await Promise.all([kitServer(root), kitServer(root)]);
  try {
    const [first, second] = servers.map((server) => server.config.cacheDir);
    assert.notEqual(first, second);
    for (const server of servers) {
      const cache = server.config.cacheDir;
      assert.ok(existsSync(cache), `${cache} exists while the server runs`);
      assert.ok(
        !cache.startsWith(join(root, "node_modules")),
        `${cache} is not the shared node_modules cache`,
      );
      // No HMR socket, so no shared port 24678.
      assert.equal(server.config.server.hmr, false);
      assert.equal(server.config.server.ws, false);
      assert.equal(server.config.optimizeDeps.noDiscovery, true);
    }
    await servers[0].close();
    assert.ok(!existsSync(first), "the closed server's cache is removed");
    assert.ok(existsSync(second), "the other server's cache is untouched");
  } finally {
    for (const server of servers) await server.close();
  }
});
