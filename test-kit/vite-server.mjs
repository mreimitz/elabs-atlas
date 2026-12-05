// The pack test kit's Vite test servers (kit-internal; a check reaches them only through
// test-kit/index.mjs), and the one implementation of the core's test servers: the core's test
// helper scripts/tests/helpers/vite-server.mjs re-exports this module (this module never imports
// scripts/tests/, which the builder image does not carry). The kit's pack server
// (test-kit/server.mjs) and the core's measurement scripts behind layoutHarness()
// (test-kit/harness.mjs) load the source with it, so the builder image runs them.
//
// `pnpm test` runs every test file in its own process, many at once. A Vite dev server started
// with the defaults scans the app for dependencies and writes the result to `node_modules/.vite/deps`,
// which every process shares, and a middleware server opens its HMR socket on the fixed port 24678.
// One process's start then cleared another's dependency cache ("ENOTEMPTY: directory not empty,
// rmdir node_modules/.vite/deps") or found the port taken. So each server here gets its own cache
// directory, removed when it closes, never discovers dependencies (tests load modules through
// SSR, which does not use the optimized client dependencies), and, in middleware mode, opens no
// HMR socket. scripts/tests/vite-test-server.test.mjs allows Vite's own createServer in test-kit/
// only here.
//
// testViteServer: a server without a config file (`configFile: false`) gets the build's pack
// plugin unless it names one, so `virtual:atlas-pack` resolves as in the app's builds. This module
// adds it itself, whether or not the core's test loader (scripts/css-test-loader.mjs, which adds it
// for test code; this module is not test code to it) is registered: a script run with plain
// `node` gets the plugin too.
// isolatedViteServer adds nothing but the isolation (the pack server's 1.0 mode needs no pack
// plugin). Anything the caller sets wins; a caller that leaves `configFile` out still loads the
// app's vite.config.ts.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PACK_PLUGIN = "atlas-organization-pack";

/**
 * `config` with the build's pack plugin added when it has no config file and no pack plugin,
 * with or without the test loader.
 */
async function withPack(config) {
  if (config.configFile !== false) return config;
  const plugins = [config.plugins ?? []].flat(Infinity);
  if (plugins.some((plugin) => plugin?.name === PACK_PLUGIN)) return config;
  const { atlasPack } = await import("../server/organization-pack-plugin.mjs");
  return { ...config, plugins: [...plugins, atlasPack()] };
}

/**
 * Vite's createServer(config) with its own cache (removed on close), no dependency discovery and,
 * in middleware mode, no HMR socket; it adds no plugin.
 */
export async function isolatedViteServer(config = {}) {
  const { createServer, mergeConfig } = await import("vite");
  const cacheDir = mkdtempSync(join(tmpdir(), "atlas-vite-test-"));
  const middleware = config.server?.middlewareMode === true;
  const server = await createServer(
    mergeConfig(
      {
        cacheDir,
        optimizeDeps: { noDiscovery: true, include: [] },
        ...(middleware ? { server: { hmr: false, ws: false } } : {}),
      },
      config,
    ),
  ).catch((error) => {
    rmSync(cacheDir, { recursive: true, force: true });
    throw error;
  });
  const close = server.close.bind(server);
  server.close = async () => {
    try {
      await close();
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  };
  return server;
}

/**
 * isolatedViteServer(config), with the build's pack plugin when it has no config file (under
 * plain `node` too, not only under the test loader).
 */
export async function testViteServer(config = {}) {
  return isolatedViteServer(await withPack(config));
}

/** The middleware server that `ssrLoadModule`s the app's source under `root`. */
export async function ssrTestServer(root, config = {}) {
  const { mergeConfig } = await import("vite");
  return testViteServer(
    mergeConfig(
      {
        root,
        configFile: false,
        logLevel: "error",
        server: { middlewareMode: true },
        appType: "custom",
      },
      config,
    ),
  );
}
