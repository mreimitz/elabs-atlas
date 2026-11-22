// Drift guard for the skills clients read over hosted MCP (DG-333, "Served skill"):
// the tools, guide verbs and links they name must exist, and no local-only phrase may
// stay in a hosted-path file. Local-mode text lives in references/local-tools.md.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GUIDE_TOPICS } from "../../server/managed/mcp/guide.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SKILLS = join(root, "mcp/skills");
const LOCAL_TOOLS_FILE = join(SKILLS, "atlas/references/local-tools.md");

const stub = {};
// Every optional adapter, as managed-mcp-guide.test.mjs builds it.
const hosted = createManagedTools({
  reads: stub,
  writes: stub,
  history: stub,
  deletions: stub,
  personal: { catalogArea() {} },
  proposals: stub,
  moves: stub,
  folderPublications: stub,
  admin: stub,
  sessions: { read() {} },
  validation: stub,
  catalog: stub,
  layout: { guide: async () => ({ text: "Layout." }) },
  components: stub,
  references: stub,
  views: stub,
  comments: stub,
  projects: stub,
  products: stub,
  sharedArrangement: stub,
  images: stub,
  copies: stub,
  stories: { contract() {}, manifest() {}, createStory() {} },
  tags: stub,
  blocks: stub,
  flow: {
    fromDirection() {},
    placeholders() {},
    fillPlaceholder() {},
    outline() {},
    blankDocument() {},
  },
});
const HOSTED = new Set(hosted.map((tool) => tool.name));

// Local mode's registry: every `name: "..."` of server/mcp/tools.
const LOCAL = new Set();
const localDir = join(root, "server/mcp/tools");
for (const file of readdirSync(localDir))
  for (const [, name] of readFileSync(join(localDir, file), "utf8").matchAll(
    /\bname: "([a-z_]+)"/g,
  ))
    LOCAL.add(name);

/**
 * Local-only tool names a hosted-path file may still name, as the local column of the
 * tool-mapping table does. Anything else must be a registered hosted tool.
 */
const LOCAL_ALLOWLIST = new Set(["catalog_search"]);
/** Reference files that are repository-only on purpose: the repo adapter .claude/skills/atlas-diagram links it. */
const REPOSITORY_ONLY = new Set([
  "mcp/skills/atlas-diagrams/references/repository-authoring.md",
]);

const markdown = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? markdown(join(dir, entry.name))
      : entry.name.endsWith(".md")
        ? [join(dir, entry.name)]
        : [],
  );
const files = markdown(SKILLS);
const text = new Map(files.map((file) => [file, readFileSync(file, "utf8")]));
const rel = (file) => relative(root, file);

const PREFIXES = new Set(
  [...HOSTED, ...LOCAL].map((name) => name.split("_")[0]),
);
const TOOL_SHAPED = /`([a-z]+_[a-z_]*[a-z])`/g;

test("every tool-shaped name in the skills is a hosted tool or an allowed local name", () => {
  const bad = [];
  for (const [file, body] of text)
    for (const [, name] of body.matchAll(TOOL_SHAPED)) {
      if (!PREFIXES.has(name.split("_")[0])) continue;
      if (HOSTED.has(name)) continue;
      if (file === LOCAL_TOOLS_FILE && LOCAL.has(name)) continue;
      if (LOCAL_ALLOWLIST.has(name)) continue;
      bad.push(`${rel(file)}: ${name}`);
    }
  assert.deepEqual(bad, []);
});

test("hosted-path skill files hold no local-only phrase", () => {
  const PHRASES = [
    /canvas=only/,
    /`base`\s*=\s*(?:the\s*)?`?mtime/i,
    /in Atlas for now/,
  ];
  const bad = [];
  for (const [file, body] of text) {
    if (file === LOCAL_TOOLS_FILE) continue;
    for (const phrase of PHRASES)
      if (phrase.test(body)) bad.push(`${rel(file)}: ${phrase}`);
  }
  assert.deepEqual(bad, []);
});

test("every guide verb a skill names is a real verb", () => {
  const verbs = new Set(GUIDE_TOPICS);
  const bad = [];
  let seen = 0;
  for (const [file, body] of text)
    for (const [, verb] of body.matchAll(
      /`?guide`?[^.\n]{0,25}?verb:?\s*[`"']*([a-z][a-z-]*)/g,
    )) {
      seen += 1;
      if (!verbs.has(verb)) bad.push(`${rel(file)}: guide verb ${verb}`);
    }
  assert.ok(seen > 5, "the pattern finds the guide mentions");
  assert.deepEqual(bad, []);
});

test("every reference file is linked from a skill or a reference, or is repository-only", () => {
  const linked = new Set();
  for (const [file, body] of text)
    for (const [, target] of body.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g))
      if (!/^https?:/.test(target)) linked.add(resolve(dirname(file), target));
  const orphans = files
    .filter((file) => rel(file).includes("/references/"))
    .filter((file) => !linked.has(file) && !REPOSITORY_ONLY.has(rel(file)))
    .map(rel);
  assert.deepEqual(orphans, []);
});
