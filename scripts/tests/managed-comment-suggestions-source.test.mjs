import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applySuggestion,
  locatePlainQuote,
} from "../../server/managed/document-sections.mjs";

/**
 * DG-209: where a suggestion's words sit in a document's Markdown and what
 * Accept writes there. Only plain words are suggestable (owner decision
 * 2026-10-27): words that cross bold, italic, code or a link are refused,
 * words wholly inside formatting keep it, and Accept changes exactly the
 * quoted words. The database suite
 * (scripts/integration/managed-comment-suggestions.test.mjs) proves the
 * save and the thread resolution against PostgreSQL.
 */

const MARKDOWN = [
  "Opening words before any heading.",
  "",
  "# Regions {#regions}",
  "",
  "We serve four regions from one hub. The *main* office stays,",
  "and four regions again here.",
  "",
  "## Links {#links}",
  "",
  "Read the [plan text](https://example.com/four-regions) and **bold words** here.",
  "",
].join("\n");

const at = (anchor) => {
  const found = locatePlainQuote(MARKDOWN, anchor);
  return found && MARKDOWN.slice(found.start, found.end);
};

test("plain words are found in their section, verbatim", () => {
  assert.equal(
    at({ blockId: "regions", quote: "four regions" }),
    "four regions",
  );
  assert.equal(
    at({ blockId: "_opening", quote: "Opening words" }),
    "Opening words",
  );
  // A quote that wraps a line break in the source still matches.
  assert.equal(
    at({ blockId: "regions", quote: "stays, and four" }),
    "stays,\nand four",
  );
  // Another section's words are not this section's.
  assert.equal(at({ blockId: "links", quote: "four regions" }), null);
  assert.equal(at({ blockId: "missing", quote: "four regions" }), null);
});

test("words that cross markup are not plain", () => {
  assert.equal(at({ blockId: "regions", quote: "The main office" }), null);
  assert.equal(at({ blockId: "links", quote: "the plan text" }), null);
  assert.equal(at({ blockId: "links", quote: "bold words here" }), null);
  // A link's address is never the shown words.
  assert.equal(at({ blockId: "links", quote: "four-regions" }), null);
  // Heading ids are not text either.
  assert.equal(at({ blockId: "regions", quote: "regions}" }), null);
});

test("words wholly inside formatting or link text are plain", () => {
  assert.equal(at({ blockId: "regions", quote: "main" }), "main");
  assert.equal(at({ blockId: "links", quote: "plan text" }), "plan text");
  assert.equal(at({ blockId: "links", quote: "bold words" }), "bold words");
});

test("prefix and suffix pick the right occurrence", () => {
  const second = locatePlainQuote(MARKDOWN, {
    blockId: "regions",
    quote: "four regions",
    prefix: "and",
    suffix: "again",
  });
  assert.equal(second.start, MARKDOWN.indexOf("four regions again"));
  const first = locatePlainQuote(MARKDOWN, {
    blockId: "regions",
    quote: "four regions",
    suffix: "from one hub",
  });
  assert.equal(first.start, MARKDOWN.indexOf("four regions from"));
});

test("Accept replaces exactly the quoted words", () => {
  assert.equal(
    applySuggestion(MARKDOWN, {
      blockId: "regions",
      quote: "four regions",
      suffix: "again",
      replacement: "five regions",
    }),
    MARKDOWN.replace("four regions again", "five regions again"),
  );
  // Formatting around the words stays.
  assert.equal(
    applySuggestion(MARKDOWN, {
      blockId: "regions",
      quote: "main",
      replacement: "head",
    }),
    MARKDOWN.replace("*main*", "*head*"),
  );
  // An empty replacement deletes the words.
  assert.equal(
    applySuggestion(MARKDOWN, {
      blockId: "regions",
      quote: "from one hub",
      replacement: "",
    }),
    MARKDOWN.replace("from one hub", ""),
  );
  // Words no longer in the draft: nothing to apply.
  assert.equal(
    applySuggestion(MARKDOWN, {
      blockId: "regions",
      quote: "seven regions",
      replacement: "eight regions",
    }),
    null,
  );
});

test("the replacement is written as plain text, never as markup", () => {
  assert.equal(
    applySuggestion(MARKDOWN, {
      blockId: "regions",
      quote: "one hub",
      replacement: "a *new* [hub](x) <b>",
    }),
    MARKDOWN.replace("one hub", "a \\*new\\* \\[hub\\](x) \\<b\\>"),
  );
  const lines = "# Top {#top}\n\nFirst words here.\n";
  assert.equal(
    applySuggestion(lines, {
      blockId: "top",
      quote: "First words",
      replacement: "# Not a heading",
    }),
    "# Top {#top}\n\n\\# Not a heading here.\n",
  );
  assert.equal(
    applySuggestion(lines, {
      blockId: "top",
      quote: "First words",
      replacement: "1. Not a list",
    }),
    "# Top {#top}\n\n1\\. Not a list here.\n",
  );
  // Inside a line the same characters need no escape.
  assert.equal(
    applySuggestion(lines, {
      blockId: "top",
      quote: "words",
      replacement: "- dash",
    }),
    "# Top {#top}\n\nFirst - dash here.\n",
  );
});
