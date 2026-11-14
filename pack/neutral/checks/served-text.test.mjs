// A neutral pack check (docs/organization-pack.md, "Checks"): with no organization pack, the
// texts DG-352 moved into the pack read neutrally. Every `{{pack:<key>}}` marker in a served
// skill or prompt has a value, and nothing served names an organization.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "../../../scripts/tests/helpers/vite-server.mjs";
import {
  build,
  packBuildOptions,
} from "../../../scripts/authoring-package.mjs";
import { createPrompts } from "../../../server/mcp/prompts.mjs";
import { readGuard } from "../../../scripts/check-organization-words.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(join(root, path));
// The words come from the packs' guard sections, never from this file (DG-352).
const words = readGuard(root).words.filter((word) => word.trim().length > 0);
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
  return readdirSync(join(root, directory), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name));
}

test("every pack marker in a served skill or prompt has a value", async () => {
  const { markers } = await packBuildOptions(root);
  for (const file of [
    ...markdownFiles("mcp/skills"),
    ...markdownFiles("mcp/prompts"),
  ])
    for (const [, key] of readFileSync(file, "utf8").matchAll(
      /\{\{pack:(\w+)\}\}/g,
    ))
      assert.equal(typeof markers[key], "string", `${file}: {{pack:${key}}}`);
});

test("the packaged skills carry no marker and name no organization", async () => {
  const bundle = build(root, await packBuildOptions(root));
  for (const file of bundle.files.filter((f) => f.path.startsWith("skills/"))) {
    assert.ok(!file.content.includes("{{pack:"), file.path);
    if (file.path === "skills/atlas/references/kinds.md")
      assert.doesNotMatch(file.content, ORGANIZATION, file.path);
  }
});

test("prompts, the Connect dialog, the data model line and release notes are neutral", async () => {
  const prompts = await createPrompts().list();
  const fill = prompts.find((prompt) => prompt.name === "fill-catalog");
  assert.doesNotMatch(fill.arguments[0].description, ORGANIZATION);
  assert.match(fill.arguments[0].description, /^An icon pack: aws, /);
  const { ATLAS_PROMPTS } = await load("src/home/connect-info.ts");
  assert.deepEqual(
    ATLAS_PROMPTS.find((prompt) => prompt.name === "fill-catalog").arguments,
    fill.arguments,
  );
  const { KIND_BEST_FOR } = await load("src/chrome/kind-chrome.ts");
  assert.equal(
    KIND_BEST_FOR.erd,
    "Tables, keys and relations, or imported from an app",
  );
  const { RELEASE_NOTES } = await load("src/settings/release-notes.ts");
  assert.doesNotMatch(JSON.stringify(RELEASE_NOTES), ORGANIZATION);
});
