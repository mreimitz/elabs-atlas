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
import {
  CHART_VIEWER_ADAPTERS,
  CHART_VIEWER_FORBIDDEN,
  TABLE_VIEWER_FORBIDDEN,
  VIEWER_ADAPTERS,
} from "../build-viewer.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");

async function viewerModules(entry, named) {
  const adapters = new Map(
    Object.entries(named).map(([source, target]) => [
      resolve(root, `src/${source}`),
      resolve(root, `src/viewer/adapters/${target}.ts`),
    ]),
  );
  const result = await build({
    entryPoints: [resolve(root, entry)],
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
  const modules = await viewerModules("src/viewer/main.tsx", VIEWER_ADAPTERS);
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

test("DG-560: a diagram's page carries no chart page, and a chart's page nothing but a chart", async () => {
  const diagram = await viewerModules("src/viewer/main.tsx", VIEWER_ADAPTERS);
  for (const absent of [
    "src/viewer/chart.tsx",
    "src/viewer/chart-view.tsx",
    "src/chart/chart-walkthrough.tsx",
    "src/viewer/table.tsx", // DG-591
    "src/viewer/table-view.tsx",
  ])
    assert.ok(!diagram.has(absent), `${absent} is not in a diagram's page`);
  const chart = await viewerModules(
    "src/viewer/chart.tsx",
    CHART_VIEWER_ADAPTERS,
  );
  for (const present of [
    "src/viewer/adapters/chart-link.ts",
    "src/chart/chart-walkthrough.tsx",
    "src/chart/chart-sheet-plot.tsx",
    "src/chart/chart-data-table.tsx",
  ])
    assert.ok(chart.has(present), `${present} is in a chart's page`);
  assert.deepEqual(
    [...chart].filter((module) => CHART_VIEWER_FORBIDDEN.test(module)),
    [],
  );
});

test("DG-591: a table's page carries the download model and nothing else of the hosted app", async () => {
  const table = await viewerModules("src/viewer/table.tsx", {});
  for (const present of [
    "src/viewer/table-view.tsx",
    "src/viewer/table-rows.ts",
    "src/managed/table-download/download-model.ts",
  ])
    assert.ok(table.has(present), `${present} is in a table's page`);
  assert.deepEqual(
    [...table].filter((module) => TABLE_VIEWER_FORBIDDEN.test(module)),
    [],
  );
  // The list itself: the one file of the hosted app it lets through, and what it stops.
  assert.ok(
    !TABLE_VIEWER_FORBIDDEN.test(
      "src/managed/table-download/download-model.ts",
    ),
  );
  for (const stopped of [
    "src/managed/store.ts",
    "src/managed/tables/labels.ts",
    "src/managed/table-download-client.ts",
    "src/managed/table-download/download-client.ts",
    "src/managed/table-download/xlsx-file.ts",
    "src/workspace/client.ts",
    "server/managed/assets.mjs",
    "node_modules/.pnpm/monaco-editor@1/node_modules/monaco-editor/x.js",
  ])
    assert.ok(TABLE_VIEWER_FORBIDDEN.test(stopped), stopped);
});
