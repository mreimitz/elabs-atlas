// DG-218: the published interactive viewer draws no comments. It renders the shared canvas,
// which carries the comment marks' layer (drawing nothing without a comments host), but it
// must never reach the comments store, panel, reader or the catalog and picture hosts: no
// host can bind there, and nothing there may call the comments API. This walks the viewer's
// module graph as the viewer build resolves it (its adapter map, `scripts/build-viewer.mjs`),
// without bundling for real: esbuild's metafile, nothing written.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { VIEWER_ADAPTERS } from "../build-viewer.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");

const adapters = new Map(
  Object.entries(VIEWER_ADAPTERS).map(([source, target]) => [
    resolve(root, `src/${source}`),
    resolve(root, `src/viewer/adapters/${target}.ts`),
  ]),
);

async function viewerModules() {
  const result = await build({
    entryPoints: [resolve(root, "src/viewer/main.tsx")],
    bundle: true,
    write: false,
    metafile: true,
    packages: "external",
    format: "esm",
    logLevel: "silent",
    loader: { ".svg": "text", ".png": "dataurl", ".yaml": "text" },
    plugins: [
      {
        name: "viewer-adapters",
        setup(builder) {
          // Stylesheets and raw text carry no imports of their own.
          builder.onResolve(
            { filter: /\?raw$|\.css$|\?url$|\?inline$/ },
            (args) => ({
              path: args.path,
              external: true,
            }),
          );
          builder.onResolve({ filter: /^\./ }, (args) => {
            const target = adapters.get(
              resolve(args.resolveDir, args.path).replace(/\.(tsx?|jsx?)$/, ""),
            );
            return target ? { path: target } : undefined;
          });
        },
      },
    ],
  });
  return new Set(
    Object.keys(result.metafile.inputs).map((input) =>
      relative(root, resolve(process.cwd(), input)).split("\\").join("/"),
    ),
  );
}

test("the published viewer reaches no comments store, panel, reader or host, and no link layer", async () => {
  const modules = await viewerModules();
  // The graph is the viewer's: its entry, an adapter and the shared mark layer are in it.
  // (DG-219: the shell adapter is no longer reached; WORKSPACE_ID lives in interaction/.)
  for (const present of [
    "src/viewer/main.tsx",
    "src/viewer/adapters/mode.ts",
    "src/comments/marks/mark-layer.tsx",
    "src/viewer/adapters/reference-hosted.ts",
    "src/interaction/reference-card.tsx",
  ])
    assert.ok(modules.has(present), `${present} is in the viewer`);
  for (const absent of [
    "src/comments/store.ts",
    "src/comments/comments-panel.tsx",
    "src/comments/catalog-comments.tsx",
    "src/comments/image-comments.tsx",
    "src/comments/comments-reader.tsx",
    // DG-283: the link layer reads hosted documents; the published view keeps ordinary links.
    "src/links/atlas-aware-link.tsx",
    "src/links/index.ts",
    "src/links/atlas-asset-preview.tsx",
    // DG-285: a referenced diagram's card reads its folder and title through the link layer in
    // hosted Atlas only; the published page swaps those parts for its adapter.
    "src/links/atlas-target.ts",
    "src/managed/reference-hosted.tsx",
    "src/managed/store.ts",
  ])
    assert.ok(!modules.has(absent), `${absent} is not in the viewer`);
});
