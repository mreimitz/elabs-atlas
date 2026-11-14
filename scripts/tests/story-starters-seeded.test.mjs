/**
 * DG-357: every story starter the Create dialog lists (`STORY_STARTERS`) opens with the active
 * organization pack. The starter content the release seeds (the base `workspace/` with the
 * pack's starters folder layered over it) holds a story under each starter's seeded title, on a
 * story design the same content holds; each workspace path its scenes name is a seeded starter;
 * the chooser offers it with the release's default story design (no "Starter unavailable"); and
 * the text Create sends validates as a story with no error against that design. With the
 * neutral pack the walkthrough and the demo story were not seeded at all, so the chooser marked
 * them unavailable. Runs under whichever pack is active (`ATLAS_PACK`).
 * Run: node --test scripts/tests/story-starters-seeded.test.mjs
 *      ATLAS_PACK=neutral node --test scripts/tests/story-starters-seeded.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { STARTER_DEFAULT_STORY_DESIGN } from "../build-managed.mjs";
import { readStarterContent } from "../../server/managed/starter-seed.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { validateStory } from "../../server/managed/story-validation.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", replace() {} },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/story-create-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const files = await readStarterContent(layeredWorkspace());
const stories = files.filter((file) => file.kind === "story");
const designs = files.filter((file) => file.kind === "story-template");
const asTemplate = (file) => ({
  id: file.path,
  title: file.title,
  text: file.yaml,
});
const set = ui.storyStartSet(stories.map(asTemplate), designs.map(asTemplate));
const defaultDesignFile = designs.find(
  (file) =>
    file.path === STARTER_DEFAULT_STORY_DESIGN.slice("workspace/".length),
);
const errors = (result) =>
  result.diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => d.message);

test("the starter content holds the release's default story design", () => {
  assert.ok(defaultDesignFile, STARTER_DEFAULT_STORY_DESIGN);
});

for (const starter of ui.STORY_STARTERS) {
  test(`${starter.label}: seeded, offered with the default design, and its text validates`, () => {
    const story = stories.find(
      (file) =>
        file.title.trim().toLowerCase() ===
        starter.seededTitle.trim().toLowerCase(),
    );
    assert.ok(story, `no seeded story titled "${starter.seededTitle}"`);
    // The design it names is one the same content seeds (else the seed skips the story).
    assert.ok(
      designs.some((file) => file.title === story.storyTemplate),
      `${story.path}: design "${story.storyTemplate}" is not seeded`,
    );
    // Each workspace path a scene names is a seeded starter (else the seed skips the story).
    const seeded = new Set(
      files.map((file) => `ws/${file.path.replace(/\.ya?ml$/, "")}`),
    );
    for (const ref of story.wsRefs)
      assert.ok(seeded.has(ref), `${story.path}: ${ref} is not seeded`);

    const design = parseTemplate(defaultDesignFile.yaml).manifest.template;
    assert.equal(ui.starterRefusal(set, starter.id, design), null);
    const { text, error } = ui.storyStartText(
      set,
      starter.id,
      null,
      "Named story",
      design,
    );
    assert.equal(error, null);
    assert.ok(text);
    const contract = contractFromManifest(
      parseTemplate(defaultDesignFile.yaml).manifest,
    );
    assert.deepEqual(errors(validateStory(text, { contract })), []);
    // The seed's own create validates the file's text as it ships.
    assert.deepEqual(errors(validateStory(story.yaml, { contract })), []);
  });
}
