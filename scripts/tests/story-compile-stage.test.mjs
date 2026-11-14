import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  STAGES,
  compilePresentation,
} from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { resolveSection, stories } from "./helpers/story-fixtures.mjs";

// DG-287 phase 2: the story stage runs inside the slide compiler, so a save, a create and every
// caller of compilePresentation see the envelope's diagnostics in the compiler's own shape.
const lint = (name) => readFile(`${stories}lint/${name}.md`, "utf8");
const storyOnly = (diagnostics) =>
  diagnostics.filter((diagnostic) => diagnostic.stage === "story");

test("the story stage is stage 4 of the rule families", () => {
  assert.equal(STAGES[4], "story");
});

test("a story diagnostic takes the compiler's shape: line becomes range, a scene that is not a slide becomes element", async () => {
  const { diagnostics } = compilePresentation(
    await lint("L-405-unreachable"),
    contract,
  );
  assert.deepEqual(storyOnly(diagnostics), [
    {
      code: "L-405",
      severity: "warn",
      stage: "story",
      slide: null,
      region: null,
      element: "sc-orphan",
      range: { line: 8, column: 1 },
      message:
        "Scene sc-orphan is on no route and no connection from a route leads to it.",
      repair:
        "Add the scene to a route, or connect it from a scene a route reaches.",
    },
  ]);
});

test("a scene that is a slide becomes the diagnostic's slide, the connection its element", async () => {
  const { diagnostics } = compilePresentation(
    await lint("L-402-missing-scene"),
    contract,
  );
  const [found] = storyOnly(diagnostics);
  assert.equal(found.code, "L-402");
  assert.equal(found.severity, "error");
  assert.equal(found.slide, "s-a");
  assert.equal(found.element, "cn-gone");
  assert.deepEqual(found.range, { line: 10, column: 1 });
});

test("a route diagnostic names the route as its element", async () => {
  const { diagnostics } = compilePresentation(
    await lint("L-406-stop-outside"),
    contract,
  );
  const [found] = storyOnly(diagnostics);
  assert.equal(found.code, "L-406");
  assert.equal(found.slide, null);
  assert.equal(found.element, "rt-main");
});

test("the resolver's resolveSection reaches the story stage's exit rule (L-407)", async () => {
  const text = await lint("L-407-undeclared-exit");
  const without = compilePresentation(text, contract);
  assert.deepEqual(storyOnly(without.diagnostics), []);
  const withSections = compilePresentation(text, contract, {
    resolve: () => null,
    resolveSection,
  });
  assert.deepEqual(
    storyOnly(withSections.diagnostics).map((d) => d.code),
    ["L-407"],
  );
});

test("every story lint fixture's diagnostics come out of the compiler at their lines", async () => {
  for (const code of [
    "L-401-duplicate-id",
    "L-403-two-continues",
    "L-404-continue-cycle",
    "L-408-two-defaults",
    "L-409-demo-without-fallback",
    "L-410-unknown-type",
  ]) {
    const expected = JSON.parse(
      await readFile(`${stories}lint/${code}.expected.json`, "utf8"),
    );
    const { diagnostics } = compilePresentation(await lint(code), contract);
    assert.deepEqual(
      storyOnly(diagnostics).map((d) => [d.code, d.severity, d.range?.line]),
      expected.map((d) => [d.code, d.severity, d.line]),
      code,
    );
  }
});
