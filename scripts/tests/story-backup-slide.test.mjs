/**
 * DG-367 (RS-32 motion contract section 7, L-413): in a story with routes the hidden flag is
 * retired. A `hidden=true` slide stays off every route (the manifest's `effectiveStops`) but is a
 * backup scene: a connection or a detail link that enters it must load it in the player.
 *
 * - The hosted slide loader (`createHostedSceneSources(...).slide`) loads the retired-hidden
 *   slide of `motion/hidden-retired.md`, uncounted, and leaves every other slide's number as it
 *   was.
 * - `deckSlides` without the option still presents no hidden slide (the editor's deck, the
 *   template compare and a slides-only story keep today's behaviour).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-backup-slide.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const vite = (file) =>
  runnerImport(`${root}${file}`, {
    root,
    configFile: false,
    logLevel: "error",
  }).then((r) => r.module);
const { createHostedSceneSources } = await vite(
  "src/story-player/page/scene-sources.ts",
);
const { deckSlides } = await vite("src/story-player/slide/slide-deck.ts");
const source = readFileSync(
  `${root}tests/fixtures/stories-rework/motion/hidden-retired.md`,
  "utf8",
);
const templateText = readFileSync(sampleDesignFile(), "utf8");

function sources() {
  return createHostedSceneSources({
    client: {
      getRevision: async () => ({ yaml: source }),
      getPublicationSnapshot: async () => ({
        snapshot: { root: { yaml: templateText } },
      }),
    },
    fetch: async () =>
      new Response(
        JSON.stringify({
          template: "corporate",
          version: "1",
          documentId: "design",
          publicationId: "template-publication",
          contract,
        }),
      ),
  });
}
const slideScene = (id) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  documentId: "story",
  revisionId: "story-revision",
  revisionKind: "draft",
  capabilities: ["show"],
  beats: 1,
});

test("a connection into a retired-hidden slide loads it: a backup scene, uncounted", async () => {
  const loader = sources();
  const backup = await loader.slide(slideScene("s-security"));
  assert.equal(backup.slide.id, "s-security");
  assert.equal(backup.slide.number, null, "a backup slide has no number");
  // The routed slides keep the numbers they had without the backup slide.
  const tree = compilePresentation(source, contract).tree;
  const shown = new Map(
    deckSlides(tree, null).map((slide) => [slide.id, slide.number]),
  );
  for (const id of ["s-open", "s-overview", "s-value", "s-next"]) {
    const loaded = await loader.slide(slideScene(id));
    assert.equal(loaded.slide.number, shown.get(id), id);
  }
});

test("deckSlides still presents no hidden slide unless asked to keep backup slides", () => {
  const tree = compilePresentation(source, contract).tree;
  assert.ok(!deckSlides(tree, null).some((slide) => slide.id === "s-security"));
  const kept = deckSlides(tree, null, { keepHidden: true });
  const backup = kept.find((slide) => slide.id === "s-security");
  assert.ok(backup);
  assert.equal(backup.number, null);
});
