/**
 * DG-596 (M5): the slides of a published story draw `TODAY()` as the day the publication was
 * published (the hosted scene sources read it from the publication snapshot), and the head's
 * slides the real day.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/document-formulas-story-publication.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { createHostedSceneSources } = (
  await runnerImport(`${root}src/story-player/page/scene-sources.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const source = readFileSync(
  `${root}tests/fixtures/stories-rework/motion/hidden-retired.md`,
  "utf8",
).replace(
  "## Decisions wait for answers. Answers wait for data.",
  "## Written :calc[TODAY()]{format=date}",
);
const templateText = readFileSync(sampleDesignFile(), "utf8");

function sources() {
  return createHostedSceneSources({
    client: {
      getRevision: async () => ({ yaml: source }),
      getPublicationSnapshot: async (id) =>
        id === "story-publication"
          ? {
              publication: {
                documentId: "story",
                createdAt: "2024-03-05T10:00:00.000Z",
              },
              snapshot: { root: { yaml: source } },
            }
          : {
              publication: { documentId: "design" },
              snapshot: { root: { yaml: templateText } },
            },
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

const slideScene = (publicationId) => ({
  id: "s-open",
  status: "ok",
  type: "slide",
  title: "s-open",
  documentId: "story",
  revisionId: "story-revision",
  ...(publicationId ? { publicationId } : {}),
  revisionKind: "draft",
  capabilities: ["show"],
  beats: 1,
});

test("a published story's slide draws TODAY() as its publication day", async () => {
  const loaded = await sources().slide(slideScene("story-publication"));
  const shown = JSON.stringify(loaded.slide);
  assert.match(shown, /2024/);
  assert.ok(!shown.includes(":calc["));
});

test("the head's slide draws the real day", async () => {
  const loaded = await sources().slide(slideScene());
  const shown = JSON.stringify(loaded.slide);
  assert.ok(!shown.includes("2024"));
  assert.match(shown, new RegExp(String(new Date().getFullYear())));
});
