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
import {
  LOCAL_ONLY,
  REPOSITORY_ONLY as PACKAGE_REPOSITORY_ONLY,
} from "../../server/managed/mcp/skill-package.mjs";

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

// The retiring local mode's tool names, as its registry declared them before DG-113 removed
// the local MCP endpoint; references/local-tools.md may still name them.
const LOCAL = new Set([
  "workspace_tree",
  "diagram_read",
  "diagram_write",
  "diagram_create",
  "diagram_move",
  "diagram_trash",
  "diagram_kinds",
  "spec_validate",
  "spec_compile",
  "spec_schema",
  "compose_set",
  "compose_add_nodes",
  "compose_add_flows",
  "catalog_search",
  "catalog_get",
  "catalog_missing",
  "catalog_update",
]);

/**
 * Reference files no hosted text links, on purpose: the repository-only ones (the repo
 * adapters under .claude/skills/ link them) and the local-mode page. The served skill
 * package (skill-package.mjs) leaves the same files out.
 */
const REPOSITORY_ONLY = new Set(
  [...PACKAGE_REPOSITORY_ONLY].map((path) => `mcp/skills/${path}`),
);
const LOCAL_PAGES = new Set([...LOCAL_ONLY].map((path) => join(SKILLS, path)));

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

/** Each file's Markdown links to other Markdown files, resolved. */
const links = (file) =>
  [...text.get(file).matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)]
    .map(([, target]) => target)
    .filter((target) => !/^https?:/.test(target))
    .map((target) => resolve(dirname(file), target));

test("every reference file is linked from a skill or a reference, or is repository-only or local-only", () => {
  const linked = new Set(files.flatMap(links));
  const orphans = files
    .filter((file) => rel(file).includes("/references/"))
    .filter(
      (file) =>
        !linked.has(file) &&
        !REPOSITORY_ONLY.has(rel(file)) &&
        !LOCAL_PAGES.has(file),
    )
    .map(rel);
  assert.deepEqual(orphans, []);
});

test("no hosted-path file links the local-mode page (DG-333 Served skill)", () => {
  assert.ok(LOCAL_PAGES.size > 0);
  const bad = files
    .filter((file) => !LOCAL_PAGES.has(file))
    .flatMap((file) =>
      links(file)
        .filter((target) => LOCAL_PAGES.has(target))
        .map(() => rel(file)),
    );
  assert.deepEqual(bad, []);
});

test("hosted-path files tell the person to use no harness built-in browser", () => {
  const bad = files
    .filter((file) => !LOCAL_PAGES.has(file))
    .filter((file) =>
      /harness's\s+\**built-in\**\s+browser/i.test(text.get(file)),
    )
    .map(rel);
  assert.deepEqual(bad, []);
});
