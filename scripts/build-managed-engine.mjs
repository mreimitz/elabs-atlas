import { build } from "vite";
import { rm } from "node:fs/promises";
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

/** Compile existing TS once; production Node imports this private ESM artifact without Vite. */
export async function buildManagedEngine({
  outDir = resolve(root, ".managed"),
} = {}) {
  const output = resolve(root, outDir);
  // Invalidate the old engine first: a failed rebuild must not leave a deployable stale engine.
  await rm(resolve(output, "content-engine.mjs"), { force: true });
  return build({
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
  });
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
)
  await buildManagedEngine();
