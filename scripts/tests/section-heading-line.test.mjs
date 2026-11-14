/**
 * DG-147: the line of a heading id in a plain document, which opens the page at a linked
 * section. Ids present, absent, inside fenced code, after front matter.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module, dependencies } = await runnerImport(
  `${root}src/managed/section-heading-line.ts`,
  { configFile: false, root },
);
void dependencies;
const { headingLineOfId } = module;

const text = [
  "# Title",
  "",
  "Words.",
  "",
  "## First {#s-one}",
  "",
  "Body.",
  "",
  "```",
  "## Fenced {#s-code}",
  "```",
  "",
  "### Second {#s-two}",
  "",
].join("\n");

test("a heading id is found at its 1-based line", () => {
  assert.equal(headingLineOfId(text, "s-one"), 5);
  assert.equal(headingLineOfId(text, "s-two"), 13);
});

test("an id the text does not hold, or only holds inside fenced code, has no line", () => {
  assert.equal(headingLineOfId(text, "s-missing"), null);
  assert.equal(headingLineOfId(text, "s-code"), null);
  assert.equal(headingLineOfId("", "s-one"), null);
});

test("front matter counts toward the line", () => {
  const front = ["---", "kind: note", "---", "# Note {#s-top}", ""].join("\n");
  assert.equal(headingLineOfId(front, "s-top"), 4);
});

test("a heading inside a container the page draws is found", () => {
  const boxed = ["# Host", "", ":::note", "## Inside {#s-in}", ":::", ""].join(
    "\n",
  );
  assert.equal(headingLineOfId(boxed, "s-in"), 4);
});
