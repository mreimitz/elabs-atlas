/**
 * Vite servers for unit tests.
 *
 * `pnpm test` runs every test file in its own process, many at once. A Vite
 * dev server started with the defaults scans the app for dependencies and
 * writes the result to `node_modules/.vite/deps`, which every process shares,
 * and a middleware server opens its HMR socket on the fixed port 24678. One
 * process's start then cleared another's dependency cache ("ENOTEMPTY:
 * directory not empty, rmdir node_modules/.vite/deps") or found the port
 * taken, and a whole test file failed for nothing it tested.
 *
 * So each server here gets its own cache directory, removed when it closes,
 * never discovers dependencies (tests load modules through SSR, which does
 * not use the optimized client dependencies), and, in middleware mode, opens
 * no HMR socket. Anything the caller sets wins, and nothing else changes: a
 * caller that leaves `configFile` out still loads the app's vite.config.ts.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, mergeConfig } from "vite";

/** Vite's createServer(config) with its own cache and no dependency discovery. */
export async function testViteServer(config = {}) {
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

/** The middleware server most tests use to `ssrLoadModule` the app's source under `root`. */
export const ssrTestServer = (root, config = {}) =>
  testViteServer(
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
