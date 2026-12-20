import { build } from "vite";
import { randomUUID } from "node:crypto";
import { rename, rm, stat } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
import {
  packStarterFolders,
  releaseSourcePath,
} from "./managed-release-sources.mjs";
import { atlasPack } from "../server/organization-pack-plugin.mjs";
import { loadOrganizationPack } from "../server/organization-pack.mjs";

// Authored data, fixtures and dev views stay out; DG-103: release catalog sources are content.
const forbidden =
  /^(?:workspace|catalog|pack)\/|(?:^|\/)__fixtures__\/|^src\/(?:dev\/|catalog\/catalog-bundle\.)/;
// DG-348: the active pack's starters folder admits only its New diagram starters.
let starterFolders = null;
const refused = (path) => {
  starterFolders ??= packStarterFolders(loadOrganizationPack({ root }), root);
  return forbidden.test(path) && !releaseSourcePath(path, { starterFolders });
};

/**
 * DG-117: the layout report reaches modules whose browser graph imports stylesheets (the
 * component library's CSS, via the edge and zone measurement helpers). The server has no
 * use for them. Every stylesheet import resolves to one empty module before Vite's CSS
 * pipeline runs, so the engine build never runs PostCSS or Tailwind, never depends on the
 * SSR CSS defaults, and the artifact loads in plain Node with no CSS loader.
 */
const STYLESHEET =
  /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;
const EMPTY_STYLESHEET = "\0atlas-engine-empty-stylesheet";
const neutralStylesheets = {
  name: "atlas-engine-neutral-stylesheets",
  enforce: "pre",
  resolveId(source) {
    return STYLESHEET.test(source) ? EMPTY_STYLESHEET : null;
  },
  load(id) {
    return id === EMPTY_STYLESHEET ? "export default {};" : null;
  },
};

/**
 * Compile existing TS once; production Node imports this private ESM artifact without Vite.
 *
 * DG-597: the engine is built into a private folder beside it and then renamed over the old
 * one, so a server that imports the engine while another process rebuilds it (two walk
 * slices starting from one checkout) reads either the old engine or the new one, never a
 * missing file. A failed rebuild still removes the old engine, so no stale engine stays
 * deployable, but only the engine it found at its start: one that another build renamed in
 * meanwhile is newer and stays. `viteBuild` is a test seam.
 */
export async function buildManagedEngine({
  outDir = resolve(root, ".managed"),
  viteBuild = build,
} = {}) {
  const output = resolve(root, outDir);
  const engine = resolve(output, "content-engine.mjs");
  const staging = resolve(
    output,
    `.content-engine-build-${process.pid}-${randomUUID()}`,
  );
  const found = await fileIdentity(engine);
  try {
    const result = await viteBuild(engineBuildConfig(staging));
    await rename(resolve(staging, "content-engine.mjs"), engine);
    return result;
  } catch (error) {
    if (found && sameFile(found, await fileIdentity(engine)))
      await rm(engine, { force: true });
    throw error;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** Which file sits at `path` now: inode, size and mtime, or null when there is none. */
async function fileIdentity(path) {
  try {
    const { ino, size, mtimeMs } = await stat(path);
    return { ino, size, mtimeMs };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function sameFile(a, b) {
  return (
    b !== null &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs
  );
}

function engineBuildConfig(output) {
  return {
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "error",
    ssr: { noExternal: true },
    plugins: [
      atlasPack(),
      neutralStylesheets,
      {
        name: "atlas-private-content-engine",
        generateBundle(_options, bundle) {
          const extra = Object.keys(bundle).filter(
            (name) => name !== "content-engine.mjs",
          );
          if (extra.length)
            throw new Error(
              `Content engine emitted more than its module: ${extra.join(", ")}`,
            );
          for (const id of this.getModuleIds()) {
            const path = relative(root, id);
            if (refused(path.split("?")[0]))
              throw new Error(
                `Content engine includes authored/test data: ${path}`,
              );
          }
        },
      },
    ],
    // The layout report reaches React through the browser layout modules;
    // bundle its production build, not the development one, whose warning
    // text quotes an `import('./MyComponent')` the runtime staging check
    // reads as a missing module.
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      ssr: resolve(root, "server/managed/content-engine-entry.ts"),
      outDir: output,
      emptyOutDir: false,
      sourcemap: false,
      target: "node20",
      rollupOptions: {
        output: {
          entryFileNames: "content-engine.mjs",
          inlineDynamicImports: true,
        },
      },
    },
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
)
  await buildManagedEngine();
