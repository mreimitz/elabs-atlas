/**
 * DG-552: the story sources draw a story in a design not published yet, for the picture of a
 * design draft on a real story. The story itself is drawn in the draft whichever design it names;
 * a story it shares a section of is drawn in it only when it names the design without a pin, as
 * it would be once the draft is published; every other slide keeps its own published design.
 *
 * Run: node --test scripts/tests/design-draft-story-sources.test.mjs
 */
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
const { createHostedSceneSources } = (
  await runnerImport(`${root}src/story-player/page/scene-sources.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DRAFT_ART = "b".repeat(64);
const PUBLISHED_ART = "c".repeat(64);
const themeWith = (hash) => ({
  theme: "harbour",
  artwork: { "original-layer": { image: `sha256:${hash}`, format: "png" } },
});
const artUrl = (hash) => `/api/v1/theme-artwork?image=sha256%3A${hash}`;

const story = (front) =>
  `---\n${front}\n---\n\n--- {#s-proof layout=title-content}\n# Harbour title\n\nHarbour body\n`;

/** The sample design with one artwork layer on its title-and-content layout. */
async function designManifest() {
  const manifest = parse(await readFile(sampleDesignFile(), "utf8"));
  manifest.artwork["source-layer"] = {
    ref: "design/original-layer",
    anchor: "full",
    flip: false,
  };
  manifest.layouts["title-content"].artwork = ["source-layer"];
  return manifest;
}

/** Sources over stories by document id; records every published design it is asked for. */
async function sourcesFor(texts) {
  const manifest = await designManifest();
  const published = [];
  const sources = createHostedSceneSources({
    client: {
      getRevision: async (documentId) => ({ yaml: texts[documentId] }),
      getPublicationSnapshot: async (id) => {
        published.push(["template", id]);
        return { snapshot: { root: { yaml: stringify(manifest) } } };
      },
    },
    fetch: async (url) => {
      published.push(["contract", String(url)]);
      return new Response(
        JSON.stringify({
          publicationId: "template-publication",
          contract,
          theme: { effective: themeWith(PUBLISHED_ART) },
        }),
      );
    },
    design: {
      name: "harbour",
      manifest,
      contract,
      theme: themeWith(DRAFT_ART),
    },
  });
  await sources.prepare({
    story: "root",
    revisionId: "revision",
    scenes: [],
    sections: [],
  });
  return { sources, published, manifest };
}

const drawn = async (sources, documentId) => {
  const loaded = await sources.slide({
    type: "slide",
    documentId,
    revisionId: "revision",
    id: "s-proof",
  });
  return {
    loaded,
    html: renderSlide(loaded.slide.slide, loaded.template, loaded.options),
  };
};

test("the story itself is drawn in the draft, whichever design it names, and reads no published one", async () => {
  for (const front of [
    "template: corporate",
    "template: harbour\ntemplate-version: 1.0.0",
    "kind: story",
  ]) {
    const { sources, published, manifest } = await sourcesFor({
      root: story(front),
    });
    const { loaded, html } = await drawn(sources, "root");
    assert.equal(loaded.template, manifest, front);
    assert.ok(html.includes(artUrl(DRAFT_ART)), `${front}: the draft's art`);
    assert.ok(!html.includes(artUrl(PUBLISHED_ART)), front);
    assert.match(html, /Harbour title/);
    assert.deepEqual(published, [], `${front}: no published design read`);
  }
});

test("a shared story takes the draft only when it names the design without a pin", async () => {
  const { sources, published } = await sourcesFor({
    root: story("template: corporate"),
    follows: story("template: harbour"),
    pinned: story("template: harbour\ntemplate-version: 1.0.0"),
    packaged: story("template: harbour\npackage-version: 1.0.0"),
    other: story("template: corporate"),
  });
  const follows = await drawn(sources, "follows");
  assert.ok(follows.html.includes(artUrl(DRAFT_ART)), "follows the draft");
  assert.deepEqual(published, []);
  for (const documentId of ["pinned", "packaged", "other"]) {
    published.length = 0;
    const { html } = await drawn(sources, documentId);
    assert.ok(html.includes(artUrl(PUBLISHED_ART)), `${documentId}: its own`);
    assert.ok(!html.includes(artUrl(DRAFT_ART)), documentId);
    assert.ok(
      published.some(([what]) => what === "contract"),
      `${documentId} reads its published design`,
    );
  }
});

test("without a draft design the story keeps its published one", async () => {
  const manifest = await designManifest();
  const published = [];
  const sources = createHostedSceneSources({
    client: {
      getRevision: async () => ({ yaml: story("template: harbour") }),
      getPublicationSnapshot: async () => ({
        snapshot: { root: { yaml: stringify(manifest) } },
      }),
    },
    fetch: async (url) => {
      published.push(String(url));
      return new Response(
        JSON.stringify({
          publicationId: "template-publication",
          contract,
          theme: { effective: themeWith(PUBLISHED_ART) },
        }),
      );
    },
  });
  await sources.prepare({
    story: "root",
    revisionId: "revision",
    scenes: [],
    sections: [],
  });
  const { html } = await drawn(sources, "root");
  assert.ok(html.includes(artUrl(PUBLISHED_ART)));
  assert.equal(published.length, 1);
});
