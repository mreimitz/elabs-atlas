// The runner of the story fixtures (DG-287 acceptance 4, 5 and 8), kit-internal: a check reaches
// it as `fixtureModule("story-fixtures")` (test-kit/fixtures.mjs), the core tests through
// scripts/tests/helpers/story-fixtures.mjs. Every `<name>.md` under tests/fixtures/stories/, its
// `lint/` and `edits/` folders has a `<name>.expected.json` beside it: the compiled
// `{ story, diagnostics }` (for `lint/`, the diagnostics alone), written as
// `JSON.stringify(value, null, 2)` and a line break and compared byte for byte. `save/` holds
// the id pass's before and after sources (story-ids.test.mjs), not compiler fixtures. The
// fixtures are read through the kit's data (test-kit/data.mjs): the checkout's folder, or the
// builder image's staged copy.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
// The slide parser is read, never changed: a story fixture goes through it unchanged and the
// envelope module reads its slide list (DG-287 acceptance 8).
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { dataRoot } from "../data.mjs";
import {
  hasTestFixture,
  testFixtureEntries,
  testFixturePath,
} from "./layers.mjs";

/** The base story fixtures folder (with a trailing separator). */
export const stories = join(dataRoot("stories"), "/");
// The pilot deck is the organization's own presentation: it lives in the active pack's checks
// (pack/<id>/checks/fixtures/presentations/), so under a pack without one this is null.
const PILOT = "tests/fixtures/presentations/pilot-ai-analysis.md";
export const pilotPath = hasTestFixture(PILOT) ? testFixturePath(PILOT) : null;
export const FOLDERS = ["", "lint/", "edits/"];

// The published sections a shared section names: `<library>#<section id>` reads the owned
// section of that id in the library fixture. Resolution proper is DG-288's.
const LIBRARIES = {
  lib: "linked-section-library.md",
  loop: "linked-section-cycle.md",
  govlib: "reuse-governance-library.md",
  platform: "reuse-platform-section.md",
  diaglib: "reuse-diagram-library.md",
};
const libraries = Object.fromEntries(
  await Promise.all(
    Object.entries(LIBRARIES).map(async ([name, file]) => [
      name,
      await readFile(`${stories}${file}`, "utf8"),
    ]),
  ),
);
export function resolveSection(link) {
  const [library, sectionId] = String(link).split("#");
  const text = libraries[library];
  if (!text || !sectionId) return null;
  const { story } = compileStory(text, parsePresentation(text).slides);
  const section = story?.sections.find(
    (s) => s.kind === "owned" && s.id === sectionId,
  );
  return section ? { exits: section.exits.map((exit) => exit.name) } : null;
}

/** A story source through the slide parser and the envelope compiler, as the runner does. */
export function storyOf(text) {
  return compileStory(text, parsePresentation(text).slides, {
    resolveSection,
  });
}

export const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The expected text of a fixture's compilation: the diagnostics alone for `lint/`. */
export function expectedTextOf(folder, text) {
  const result = storyOf(text);
  return serialize(folder === "lint/" ? result.diagnostics : result);
}

/**
 * Every fixture of the runner: `{ folder, name, path, expectedPath }`. A folder lists its base
 * fixtures and the active pack's (pack/<id>/checks/fixtures/stories/<folder>), whose expected
 * file sits beside it.
 */
export async function storyFixtures() {
  const out = [];
  for (const folder of FOLDERS) {
    const entries = testFixtureEntries(`tests/fixtures/stories/${folder}`);
    for (const { name, file } of entries.filter((e) => e.name.endsWith(".md")))
      out.push({
        folder,
        name: `${folder}${name}`,
        path: file,
        expectedPath: file.replace(/\.md$/, ".expected.json"),
      });
  }
  return out;
}
