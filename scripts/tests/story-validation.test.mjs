import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  MEASURED_STAGE,
  compare,
  describe,
  expected,
  isBaseFixture,
  resolverFor,
} from "../../test-kit/presentation-fixtures.mjs";
import { readTestFixture } from "./helpers/dialect-fixtures.mjs";
import { resolveSection, storyFixtures } from "./helpers/story-fixtures.mjs";
import {
  fromStoreDiagnostic,
  slideIndex,
  storySummary,
  validateStory,
} from "../../server/managed/story-validation.mjs";

// DG-227: the validation the hosted MCP story tools answer with reproduces every fixture's
// expectation: each presentation fixture its expected.json entries (the matching rules of
// test-kit/presentation-fixtures.mjs), each story fixture its `<name>.expected.json` envelope
// and story-stage diagnostics. An expected.json entry of the organization's own deck names a file
// of the active pack's checks; that pack's check (pack/<id>/checks/story-validation.test.mjs)
// runs it against the contract its icons name.

for (const [file, entries] of Object.entries(expected).filter(([file]) =>
  isBaseFixture(file),
))
  test(`story validation reports ${file} as expected.json says`, async () => {
    const text = await readTestFixture(`tests/fixtures/presentations/${file}`);
    const result = validateStory(text, {
      contract,
      resolver: resolverFor(file),
    });
    const measured = entries.some((entry) => entry.stage === MEASURED_STAGE);
    const wanted = measured ? [] : entries;
    const { missing, extra } = compare(wanted, result.diagnostics);
    assert.deepEqual(
      { missing, extra },
      { missing: [], extra: [] },
      describe(result.diagnostics),
    );
    assert.equal(result.diagnosticCount, result.diagnostics.length);
    assert.equal(
      result.valid,
      !result.diagnostics.some((d) => d.severity === "error"),
    );
    assert.equal(
      result.valid,
      !wanted.some((entry) => entry.severity === "error"),
      file,
    );
  });

const fromEnvelope = (d) => ({
  code: d.code,
  severity: d.severity,
  stage: d.stage,
  line: d.range?.line ?? null,
  message: d.message,
  slideOrElement: d.slide ?? d.element,
  repair: d.repair,
});

for (const fixture of await storyFixtures())
  test(`story validation reproduces stories/${fixture.name}`, async () => {
    const text = await readFile(fixture.path, "utf8");
    const want = JSON.parse(await readFile(fixture.expectedPath, "utf8"));
    const wantDiagnostics =
      fixture.folder === "lint/" ? want : want.diagnostics;
    const result = validateStory(text, {
      contract,
      resolver: { resolveSection },
    });
    if (fixture.folder !== "lint/") assert.deepEqual(result.story, want.story);
    const story = result.diagnostics.filter((d) => d.stage === "story");
    assert.deepEqual(
      story.map((d) => fromEnvelope(d)),
      wantDiagnostics.map((d) => ({
        code: d.code,
        severity: d.severity,
        stage: d.stage,
        line: d.line ?? null,
        message: d.message,
        slideOrElement:
          d.sceneId ?? d.sectionId ?? d.connectionId ?? d.routeId ?? null,
        repair: d.repair,
      })),
    );
    if (result.diagnostics.some((d) => d.severity === "error"))
      assert.equal(result.valid, false);
  });

test("a story validates without a contract as the save does: L-001 names the template", () => {
  const result = validateStory(
    "---\nkind: deck\ntemplate: corporate\n---\n\n# One\n",
  );
  assert.equal(result.valid, false);
  assert.ok(result.diagnostics.some((d) => d.code === "L-001"));
});

test("the slide index and story summary are compact views of the compiled story", async () => {
  const text = await readFile(
    (await storyFixtures()).find((f) => f.name === "branching-two-routes.md")
      .path,
    "utf8",
  );
  const result = validateStory(text, { contract });
  const slides = slideIndex(result.slides);
  assert.deepEqual(
    slides.map((s) => s.index),
    result.slides.map((_, i) => i),
  );
  assert.ok(slides.every((s) => Object.keys(s).length === 4));
  const summary = storySummary(result.story);
  assert.deepEqual(
    summary.scenes,
    result.story.scenes.map((s) => s.id),
  );
  assert.equal(summary.connectionCount, result.story.connections.length);
  assert.equal(summary.routes.length, result.story.routes.length);
  assert.equal(storySummary(null), null);
});

test("a dry run's store diagnostic joins in the compiler's shape; the compiler's own do not", () => {
  assert.equal(
    fromStoreDiagnostic({
      stage: "story",
      code: "L-401",
      severity: "error",
      path: "",
      message: "m",
    }),
    null,
  );
  assert.deepEqual(
    fromStoreDiagnostic({
      stage: "dependencies",
      code: "ref-missing",
      severity: "warning",
      path: "",
      message: "A reference is missing.",
    }),
    {
      code: "ref-missing",
      severity: "warn",
      stage: "dependencies",
      slide: null,
      region: null,
      element: null,
      range: null,
      message: "A reference is missing.",
    },
  );
});
