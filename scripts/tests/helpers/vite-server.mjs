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
 * caller that leaves `configFile` out still loads the app's vite.config.ts;
 * one with `configFile: false` gets the build's pack plugin (unless it names
 * one), with or without the test loader (scripts/css-test-loader.mjs): a
 * script run with plain `node` gets it too, which it did not before the
 * helper became the kit's.
 *
 * The implementation is the pack test kit's (test-kit/vite-server.mjs), which
 * the builder image carries; this helper only re-exports it, so the core's
 * tests and the kit start their servers one way.
 */
export {
  ssrTestServer,
  testViteServer,
} from "../../../test-kit/vite-server.mjs";
