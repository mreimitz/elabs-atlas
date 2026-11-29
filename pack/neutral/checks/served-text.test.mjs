// A neutral pack check (docs/organization-pack.md, "Checks"): with no organization pack, the
// texts DG-352 moved into the pack read neutrally. Every `{{pack:<key>}}` marker in a served
// skill has a value, and nothing served names an organization.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  authoringPackage,
  core,
  coreFile,
  organizationWords,
  testServer,
} from "@atlas/pack-test-kit";

const { listPrompts } = await core("mcp-prompts");
const server = await testServer();
after(() => server.close());
// The words come from the packs' guard sections, never from this file (DG-352).
const words = await organizationWords();
// DG-353: a checkout without an organization pack has no words; an empty pattern would match
// every text, so the pattern then matches nothing (as scripts/tests/pack-starters.test.mjs does).
const ORGANIZATION = words.length
  ? new RegExp(
      words
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;

function markdownFiles(directory) {
  return readdirSync(directory, {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name));
}

test("every pack marker in a served skill has a value", async () => {
  const { markers } = await authoringPackage();
  for (const file of markdownFiles(coreFile("served-skills")))
    for (const [, key] of readFileSync(file, "utf8").matchAll(
      /\{\{pack:(\w+)\}\}/g,
    ))
      assert.equal(typeof markers[key], "string", `${file}: {{pack:${key}}}`);
});

test("the packaged skills carry no marker and name no organization", async () => {
  const { files } = await authoringPackage();
  for (const file of files.filter((f) => f.path.startsWith("skills/"))) {
    assert.ok(!file.content.includes("{{pack:"), file.path);
    if (file.path === "skills/atlas/references/kinds.md")
      assert.doesNotMatch(file.content, ORGANIZATION, file.path);
  }
});

test("prompts, the data model line and release notes are neutral", async () => {
  const fill = listPrompts().find((prompt) => prompt.name === "fill-catalog");
  assert.doesNotMatch(fill.arguments[0].description, ORGANIZATION);
  assert.match(fill.arguments[0].description, /^An icon pack: aws, /);
  const { KIND_BEST_FOR } = await server.load("kind-chrome");
  assert.equal(
    KIND_BEST_FOR.erd,
    "Tables, keys and relations, or imported from an app",
  );
  const { RELEASE_NOTES } = await server.load("release-notes");
  assert.doesNotMatch(JSON.stringify(RELEASE_NOTES), ORGANIZATION);
});
