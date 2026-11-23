// DG-227 m5: a story built once from a Markdown document (RS-18 MCP contract §2.3, the story
// facade's verb from-document). The fixture document builds the expected story against the
// shipped corporate design, and that story saves without a diagnostic; a design without the
// from-document kind, an unknown heading and a document too long for one story are refused.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { validateStory } from "../../server/managed/story-validation.mjs";
import {
  DOCUMENT_STORY_SLIDES_MAX,
  DocumentStoryError,
  buildDocumentStory,
} from "../../src/spec/story-starters/document-story.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const fixture = "tests/fixtures/stories/from-document/";
const source = await read(`${fixture}source.md`);
const expected = await read(`${fixture}expected.story.md`);
const contract = contractFromManifest(
  parseTemplate(
    await read(
      "pack/neutral/workspace/templates/corporate.story-template.yaml",
    ),
  ).manifest,
);
const documentId = "11111111-2222-4333-8444-555555555555";
const build = (options) =>
  buildDocumentStory({
    markdown: source,
    contract,
    documentId,
    fallbackTitle: "Untitled",
    ...options,
  });

test("the fixture document builds the expected story, which saves without a diagnostic", () => {
  const built = build();
  assert.equal(built.text, expected);
  assert.deepEqual(
    built.slides.map((slide) => `${slide.id}:${slide.layout}`),
    [
      "s-cover:cover",
      "s-why-we-change:title-content",
      "s-where-we-go:section",
      "s-where-we-go-2:title-content",
      "s-the-event-backbone:title-content",
      "s-consumers-read-the-stream:title-content",
      "s-how-we-get-there:section",
      "s-step-one-mirror-the-batch:title-content",
      "s-step-two-switch-the-readers:title-content",
      "s-end:end",
    ],
  );
  assert.deepEqual(built.placeholders, ["next-step"]);
  const checked = validateStory(built.text, {
    contract,
    purpose: "save",
    defaultTemplate: false,
  });
  assert.deepEqual(checked.diagnostics, []);
  assert.equal(checked.valid, true);
});

test("a figure keeps only the attributes a slide takes", () => {
  const { text } = build();
  // `view=` is a document attribute, `mode=stepping` is not a diagram slide mode.
  assert.doesNotMatch(text, /view=|mode=stepping/);
  assert.match(
    text,
    /::diagram\{ref=ws\/4f1c2a3b-5d6e-4f70-8a9b-0c1d2e3f4a5b lens=visual caption="Target state"\}/,
  );
  assert.match(text, /alt="The consumers"/);
});

test("code, tables, containers and footnotes stay in the document", () => {
  const { text } = build();
  for (const left of [
    "```",
    "| ",
    ":::",
    "[^1]",
    "Authoring guidance",
    "not: a slide",
  ])
    assert.ok(!text.includes(left), `${left} reached the story`);
});

test("headings choose the sections; a heading the document lacks is refused", () => {
  const built = build({ headings: ["Why we change"] });
  assert.deepEqual(
    built.slides.map((slide) => slide.id),
    ["s-cover", "s-why-we-change", "s-end"],
  );
  assert.throws(
    () => build({ headings: ["Nowhere"] }),
    (error) =>
      error instanceof DocumentStoryError &&
      /Nowhere/.test(error.message) &&
      /Why we change/.test(error.message),
  );
});

test("a design without the from-document kind is refused", () => {
  const without = {
    ...contract,
    kinds: contract.kinds.filter((kind) => kind.id !== "from-document"),
  };
  assert.throws(
    () => build({ contract: without }),
    (error) =>
      error instanceof DocumentStoryError &&
      /no slide kind from-document/.test(error.message),
  );
});

test("a document that makes too many slides is refused", () => {
  const markdown = Array.from(
    { length: DOCUMENT_STORY_SLIDES_MAX },
    (_, i) => `# Part ${i + 1}\n\nText ${i + 1}.\n`,
  ).join("\n");
  assert.throws(
    () => build({ markdown }),
    (error) =>
      error instanceof DocumentStoryError &&
      new RegExp(`more than ${DOCUMENT_STORY_SLIDES_MAX}`).test(error.message),
  );
});
