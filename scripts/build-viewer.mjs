import { build } from "vite";
import { createRequire } from "node:module";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../server/organization-pack-plugin.mjs";
import { fontNotices } from "../server/font-notices.mjs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const tailwindEntry = createRequire(
  require.resolve("@tailwindcss/vite"),
).resolve("tailwindcss/index.css");
const root = fileURLToPath(new URL("../", import.meta.url));
/**
 * The modules the published viewer swaps for its own adapters: `src/<key>` becomes
 * `src/viewer/adapters/<value>.ts` (shared with `viewer-module-graph.test.mjs`).
 */
export const VIEWER_ADAPTERS = Object.freeze({
  "viewer/capabilities": "capabilities",
  "documentation/documentation-source": "documentation",
  "style/config-service": "style-config",
  "catalog/catalog-bundle": "catalog",
  "catalog/catalog-service": "catalog",
  "state/component-files": "components",
  "shell/mode-store": "mode",
  "shell/diagram-shell": "shell",
  "icons/icon-names": "icons",
  "icons/register-packs": "icons",
  "managed/used-in-card": "used-in-card",
  "managed/document-section-link": "document-section-link",
  "managed/reference-hosted": "reference-hosted",
  "managed/element-link-access": "element-link-access", // DG-286
  // DG-474: the live figure runtime is in the page (only one with a figure), not fetched by it.
  "illustration/live/host-load.mjs": "live-figures",
});

/** DG-474: the global the page's live figure code defines (`src/viewer/adapters/live-figures.ts`). */
export const LIVE_GLOBAL = "AtlasLiveFigures";
/** DG-474: modules that are only ever in the page's live figure code, never in the viewer's own. */
const LIVE_ONLY =
  /(?:node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?three\/|src\/illustration\/live\/(?:vendor\/|mount\.mjs|runtime\.mjs|load\.mjs))/;

/** The rendered modules of a build's chunks that match `pattern`. */
const modulesMatching = (outputs, pattern) =>
  outputs
    .filter((o) => o.type === "chunk")
    .flatMap((o) =>
      Object.entries(o.modules)
        .filter(([id, info]) => info.renderedLength > 0 && pattern.test(id))
        .map(([id]) => id),
    );

/**
 * DG-474 milestone 5: the live figure runtime (`src/illustration/live/runtime.mjs`, with the
 * mount module, the reference engine and three inlined) as one classic script that defines
 * `AtlasLiveFigures`. The publisher puts it into a page's one script only when the page shows a
 * figure model (fetched from `viewer.live.json` for that publish only), so the page keeps its
 * single script hash and its policy. Nothing in it may be
 * fetched: an asset it names is inlined (the engine's own stylesheet, unused on a shared stage).
 */
async function buildLiveFigures() {
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      minify: true,
      assetsInlineLimit: Infinity,
      lib: {
        entry: resolve(root, "src/illustration/live/runtime.mjs"),
        formats: ["iife"],
        name: LIVE_GLOBAL,
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(
    (r) => r.output,
  );
  const extra = outputs.filter((o) => o.type !== "chunk");
  if (extra.length)
    throw Error(
      `The live figure code has external assets: ${extra.map((o) => o.fileName).join(", ")}`,
    );
  const code = outputs.map((o) => o.code).join("\n");
  if (!modulesMatching(outputs, /src\/illustration\/live\/vendor\//).length)
    throw Error("The live figure code does not carry the reference engine.");
  return code;
}
const adapters = new Map(
  Object.entries(VIEWER_ADAPTERS).map(([source, target]) => [
    resolve(root, `src/${source}`),
    resolve(root, `src/viewer/adapters/${target}.ts`),
  ]),
);
export async function buildViewer({ writePublic = false } = {}) {
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    resolve: { alias: [{ find: /^tailwindcss$/, replacement: tailwindEntry }] },
    css: { postcss: { plugins: [fontNotices()] } },
    plugins: [
      {
        name: "embedded-viewer-adapters",
        enforce: "pre",
        resolveId(source, importer) {
          if (source.endsWith("workspace/examples/lakehouse-aws.yaml?raw"))
            return "\0viewer-seed";
          if (importer && source.startsWith("."))
            return adapters.get(
              resolve(dirname(importer), source).replace(/\.(tsx?|jsx?)$/, ""),
            );
        },
        load(id) {
          if (id === "\0viewer-seed")
            return `import {snapshot} from ${JSON.stringify(resolve(root, "src/viewer/snapshot.ts"))};export default snapshot.documents[snapshot.root];`;
        },
      },
      atlasPack(),
      react(),
      tailwindcss(),
    ],
    build: {
      write: false,
      minify: true,
      assetsInlineLimit: Infinity,
      cssCodeSplit: false,
      lib: {
        entry: resolve(root, "src/viewer/main.tsx"),
        formats: ["iife"],
        name: "AtlasViewer",
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(
    (r) => r.output,
  );
  const code = outputs
    .filter((o) => o.type === "chunk")
    .map((o) => o.code)
    .join("\n");
  const css = outputs
    .filter((o) => o.type === "asset" && o.fileName.endsWith(".css"))
    .map((o) => o.source)
    .join("\n");
  const extra = outputs.filter(
    (o) => o.type === "asset" && !o.fileName.endsWith(".css"),
  );
  if (extra.length)
    throw Error(
      `Viewer has external assets: ${extra.map((o) => o.fileName).join(", ")}`,
    );
  const forbidden = outputs
    .filter((o) => o.type === "chunk")
    .flatMap((o) =>
      Object.entries(o.modules)
        .filter(
          ([id, info]) =>
            info.renderedLength > 0 &&
            /src\/(workspace\/client|catalog\/catalog-(service|bundle)|style\/config-service|panes\/editor-pane|documentation\/(documentation-action|documentation-editor|documentation-source|workspace-documentation|catalog-documentation)|managed\/document-section-link)\./.test(
              id,
            ),
        )
        .map(([id]) => id),
    );
  if (forbidden.length)
    throw Error(`Viewer contains authoring services: ${forbidden.join(", ")}`);
  // DG-474: the viewer's own code never carries the engine or three; only `live` does.
  const liveOnly = modulesMatching(outputs, LIVE_ONLY);
  if (liveOnly.length)
    throw Error(
      `Viewer carries the live figure engine: ${liveOnly.join(", ")}`,
    );
  const template = { code, css };
  // DG-474: the live figure code is a file of its own (`viewer.live.json`), fetched by a publish
  // only for a page with a figure, so every other publish downloads what it did before.
  const live = await buildLiveFigures();
  await mkdir(resolve(root, ".viewer"), { recursive: true });
  await writeFile(
    resolve(root, ".viewer/template.json"),
    JSON.stringify(template),
  );
  await writeFile(resolve(root, ".viewer/live.json"), liveFile(live));
  if (writePublic) {
    await writeFile(
      resolve(root, "public/viewer.template.json"),
      JSON.stringify(template),
    );
    await writeFile(resolve(root, "public/viewer.live.json"), liveFile(live));
  }
  return { ...template, live };
}

/** DG-474: `viewer.live.json`, the live figure code a figure page's publish adds to its script. */
export const liveFile = (live) => JSON.stringify({ code: live });
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
)
  await buildViewer({ writePublic: !process.argv.includes("--private") });
