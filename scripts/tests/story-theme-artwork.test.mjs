import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse, stringify } from "yaml";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { storyArtworkUrl } = await load("src/managed/story-artwork.ts");
const { createHostedSceneSources } = await load(
  "src/story-player/page/scene-sources.ts",
);
const { themeArtworkOf } = await load("src/design/design-model.ts");
const { themeLayerOf } = await load("src/design/design-source.ts");
const { templatePreviewPage } = await load(
  "src/managed/template-preview-model.ts",
);
const hash = "a".repeat(64);
const theme = {
  theme: "comparison",
  artwork: {
    "original-layer": { image: `sha256:${hash}`, format: "png" },
    retired: null,
  },
};
const url = `/api/v1/theme-artwork?image=sha256%3A${hash}`;

test("theme art is scoped, inherited and retired without mutating the global catalog", () => {
  const before = storyArtworkUrl("design/original-layer");
  assert.equal(storyArtworkUrl("design/original-layer", theme), url);
  assert.equal(storyArtworkUrl("design/retired", theme), null);
  assert.equal(storyArtworkUrl("asset:some-id", theme), null);
  assert.equal(
    storyArtworkUrl("design/original-layer", {
      ...theme,
      artwork: {
        "original-layer": { image: "https://outside.invalid/picture" },
      },
    }),
    null,
  );
  assert.equal(storyArtworkUrl("design/original-layer"), before);
  const parent = themeLayerOf(
    stringify({ ...theme, version: "1.0.0" }),
    "Parent",
  );
  const child = themeLayerOf(
    stringify({
      theme: "child",
      extends: "comparison",
      artwork: { retired: null },
    }),
    "Child",
  );
  assert.deepEqual(themeArtworkOf([parent, child], "child"), theme.artwork);
});

test("the actual hosted slide draws its contract theme PNG, independent of tenant default", async () => {
  const manifest = parse(await readFile(sampleDesignFile(), "utf8"));
  manifest.artwork["source-layer"] = {
    ref: "design/original-layer",
    anchor: "full",
    flip: false,
  };
  manifest.layouts["title-content"].artwork = ["source-layer"];
  const source =
    "---\ntemplate: corporate\n---\n\n--- {#s-proof layout=title-content}\n# Editable title\n\nEditable body\n";
  const sources = createHostedSceneSources({
    client: {
      getRevision: async () => ({ yaml: source }),
      getPublicationSnapshot: async () => ({
        snapshot: { root: { yaml: stringify(manifest) } },
      }),
    },
    fetch: async () =>
      new Response(
        JSON.stringify({
          publicationId: "template-publication",
          contract,
          theme: { effective: theme },
        }),
      ),
  });
  const loaded = await sources.slide({
    type: "slide",
    documentId: "story",
    revisionId: "revision",
    id: "s-proof",
  });
  const html = renderSlide(loaded.slide.slide, loaded.template, loaded.options);
  assert.ok(
    html.includes(url),
    "the decorative layer is an authenticated theme artwork image",
  );
  assert.match(html, /Editable title/);
  assert.match(html, /Editable body/);
});

test("template preview preserves scoped original artwork alongside editable sample text", async () => {
  const manifest = parse(await readFile(sampleDesignFile(), "utf8"));
  manifest.artwork["source-layer"] = {
    ref: "design/original-layer",
    anchor: "full",
    flip: false,
  };
  manifest.layouts["title-content"].artwork = ["source-layer"];
  const preview = templatePreviewPage(manifest, null, theme);
  assert.equal(preview.kind, "ready");
  assert.ok(preview.html.includes(url));
  assert.match(preview.html, /<h[1-6][ >]/);
});
