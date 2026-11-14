// A story is checked against its template's kinds (DG-228), never the document kinds: it opens with
// no problem on Done, and a kind its template does not have is still a problem, in the compiler's
// words and on the kind's line.
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rules = (
  await runnerImport(`${root}src/managed/story-front-matter.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const story = (front) =>
  `---\n${front}\n---\n--- {#s-1 layout=title-content}\n# First\n\nBody\n`;
const pitch = story(
  "kind: customer-pitch\ntemplate: corporate\ntitle: A pitch\ncustomer: Acme",
);
const messages = (text, known = contract) =>
  rules.storyFrontMatterIssues(text, known).map((issue) => issue.message);

test("a story of a template's kind has no problem, with or without the contract", () => {
  assert.deepEqual(messages(pitch), []);
  assert.deepEqual(messages(pitch, null), []);
});

test("a kind the template does not have is a problem on the kind's line, in the compiler's words", () => {
  const text = story("kind: pitch-deck\ntemplate: corporate\ntitle: A pitch");
  const [issue] = rules.storyFrontMatterIssues(text, contract);
  assert.equal(issue.code, rules.STORY_FRONT_MATTER_CODE);
  assert.equal(issue.severity, "error");
  assert.equal(issue.line, 2);
  assert.equal(issue.message, "Kind pitch-deck does not exist.");
  const compiled = compilePresentation(text, contract, null, {}).diagnostics;
  assert.ok(
    compiled.some((d) => d.code === "L-001" && d.message === issue.message),
  );
});

test("a field the kind requires, a missing kind and a missing template are problems too", () => {
  assert.deepEqual(
    messages(story("kind: customer-pitch\ntemplate: corporate")),
    ["Kind customer-pitch needs the field customer."],
  );
  assert.deepEqual(messages(story("template: corporate")), [
    "The front matter names no kind.",
  ]);
  assert.deepEqual(messages(story("kind: customer-pitch\ncustomer: Acme")), [
    "The front matter names no template.",
  ]);
  // Without the contract only what needs no template is known.
  assert.deepEqual(
    messages(story("kind: pitch-deck\ntemplate: corporate"), null),
    [],
  );
});

test("a contract of another template says nothing about this story's kind", () => {
  assert.deepEqual(messages(story("kind: pitch-deck\ntemplate: another")), []);
});
