/** Node-only test hook: published UI packages import styles that the browser bundler handles. */

const PACK_SCHEME = "atlas-pack:";
const PACK_MODULES = new Set([
  "virtual:atlas-pack",
  "virtual:atlas-pack/styles",
  "virtual:atlas-pack/server",
  "virtual:atlas-pack/curation",
  // DG-348: the pack's design pieces (server/managed/release-design-files.mjs reads it first).
  "virtual:atlas-pack/design-files",
]);

const VITE_WRAPPER = "atlas-pack:vite?real=";
// gate-plan: names-start. Folders and names this loader compares against, not files it loads:
// without the markers every test importing the loader would depend on each file below them
// (scripts/gate-plan.mjs, DG-597). The gate maps `@atlas/pack-test-kit` to test-kit/ itself.
export const PACK_TEST_KIT = "@atlas/pack-test-kit";
const PACK_TEST_KIT_URL = new URL("../test-kit/index.mjs", import.meta.url)
  .href;
/**
 * Only test code gets the wrapped Vite: files under the test directories and inline scripts
 * (`node --import <this loader> --eval`, which tests start as child processes). A build script
 * or vite.config.ts that lost the pack plugin still fails as it would in a real build.
 */
const TEST_DIRECTORIES = [
  "scripts/tests/",
  "scripts/integration/",
  "scripts/history-checks/",
  "tests/",
].map((directory) => new URL(`../${directory}`, import.meta.url).href);
/** A pack's own checks (`pack/<id>/checks/`) are test code too. */
const PACK_DIRECTORY = new URL("../pack/", import.meta.url).href;
// gate-plan: names-end
const PACK_CHECKS = /^[^/]+\/checks\//;
const INLINE_SCRIPT = /^file:\/\/.*\/\[eval\d*\]$/;
const isTestCode = (parent) =>
  INLINE_SCRIPT.test(parent) ||
  TEST_DIRECTORIES.some((directory) => parent.startsWith(directory)) ||
  (parent.startsWith(PACK_DIRECTORY) &&
    PACK_CHECKS.test(parent.slice(PACK_DIRECTORY.length)));

/**
 * The organization pack's build-time modules (server/organization-pack-plugin.mjs) in plain Node.
 * Test code that loads app sources through Vite (`runnerImport`, `createServer`) without a config
 * file gets the pack plugin added, so `virtual:atlas-pack` resolves there as in the app's builds.
 */
export async function resolve(specifier, context, nextResolve) {
  // The pack test kit (test-kit/, docs/organization-pack.md): the one import a pack check
  // may make besides Node's modules and its own files; /app/test-kit/ in the builder image.
  if (specifier === PACK_TEST_KIT)
    return { url: PACK_TEST_KIT_URL, shortCircuit: true };
  if (PACK_MODULES.has(specifier))
    return { url: PACK_SCHEME + specifier, shortCircuit: true };
  const parent = context.parentURL ?? "";
  if (specifier === "vite" && isTestCode(parent)) {
    const real = await nextResolve(specifier, context);
    return {
      url: VITE_WRAPPER + encodeURIComponent(real.url),
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}

/**
 * Vite with the pack plugin added where a test's own config lacks it: every `runnerImport`
 * (Vite never reads vite.config.ts there) and a `createServer` with `configFile: false`. Any
 * other `createServer` loads vite.config.ts, which has the plugin already.
 */
function viteWrapperSource(realUrl) {
  const real = JSON.stringify(realUrl);
  const plugin = JSON.stringify(
    new URL("../server/organization-pack-plugin.mjs", import.meta.url).href,
  );
  return `export * from ${real};
import * as vite from ${real};
import { atlasPack } from ${plugin};
const named = (plugins) =>
  (plugins ?? []).flat(Infinity).some((p) => p && p.name === "atlas-organization-pack");
const withPack = (config = {}) =>
  named(config.plugins) ? config : { ...config, plugins: [...(config.plugins ?? []), atlasPack()] };
export const runnerImport = (id, config) => vite.runnerImport(id, withPack(config));
export const createServer = (config = {}) =>
  vite.createServer(config.configFile === false ? withPack(config) : config);
`;
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(VITE_WRAPPER))
    return {
      format: "module",
      shortCircuit: true,
      source: viteWrapperSource(
        decodeURIComponent(url.slice(VITE_WRAPPER.length)),
      ),
    };
  if (url.startsWith(PACK_SCHEME)) {
    const { loadOrganizationPack } =
      await import("../server/organization-pack.mjs");
    const { packModule } =
      await import("../server/organization-pack-plugin.mjs");
    const { releaseDesignFilesSource } =
      await import("../server/organization-pack-decorations.mjs");
    const pack = loadOrganizationPack();
    const name = url.slice(PACK_SCHEME.length);
    const source =
      name === "virtual:atlas-pack/design-files"
        ? releaseDesignFilesSource(pack)
        : packModule(pack, name, { asset: "node" });
    return { format: "module", shortCircuit: true, source };
  }
  if (url.endsWith(".css"))
    return { format: "module", shortCircuit: true, source: "" };
  return nextLoad(url, context);
}
