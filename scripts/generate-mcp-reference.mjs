#!/usr/bin/env node
/**
 * DG-333 "One source": writes the hosted MCP tool reference from the tool
 * registry, so the served descriptions, the docs table and the skill's tool
 * reference cannot drift apart.
 *
 *   pnpm mcp:reference           rewrite the four files
 *   pnpm mcp:reference --check   exit 1 when one differs from its source
 *
 * It rewrites the table between the markers in docs/managed-mcp.md, "Tools",
 * the whole of mcp/skills/atlas/references/tools.md and, from the API
 * contract's MCP exclusion list, mcp/skills/atlas/references/ui-only.md, all
 * formatted with the repository's Prettier settings; then, from mcp/skills/
 * with those two files as written, server/managed/mcp/skill-sources.mjs, the
 * skill texts the hosted server packs and serves (DG-333 "Served skill"). scripts/tests/mcp-tool-reference.test.mjs
 * runs the same comparison.
 *
 * The reference is an upstream artifact: it is written and compared under the neutral
 * organization (DG-462), whichever pack is active. A fork's pack changes served wording, and a
 * fork does not regenerate the reference. The pack is read by the test loader's own thread
 * when the process starts, so the pin is a child process with `ATLAS_PACK=neutral`
 * (`runPinned`); the in-process functions below read whatever pack the process has.
 */
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import prettier from "prettier";
import { createManagedTools } from "../server/managed/mcp/tools.mjs";
import { MCP_CONTRACT_VERSION } from "../server/managed/mcp/authoring-capabilities.mjs";
import { GROUP_PURPOSES, TOOL_GROUPS } from "../server/managed/mcp/groups.mjs";
import {
  replaceTable,
  skillReference,
  toolTable,
  uiOnlyReference,
} from "../server/managed/mcp/tool-reference.mjs";
import {
  readSkillSources,
  skillSourcesModule,
} from "../server/managed/mcp/skill-package.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** The files this script writes, relative to the repository root. */
export const REFERENCE_FILES = Object.freeze({
  docs: "docs/managed-mcp.md",
  skill: "mcp/skills/atlas/references/tools.md",
  uiOnly: "mcp/skills/atlas/references/ui-only.md",
  skillSources: "server/managed/mcp/skill-sources.mjs",
});

/**
 * Every adapter the registry can take, as an inert stand-in: building the
 * tools reads no adapter, so the whole registry (every optional group) is
 * composed without a server or a database.
 */
const ADAPTERS = [
  "reads",
  "writes",
  "history",
  "deletions",
  "personal",
  "proposals",
  "moves",
  "folderPublications",
  "admin",
  "homeFeatured",
  "sessions",
  "validation",
  "catalog",
  "layout",
  "flow",
  "components",
  "references",
  "views",
  "comments",
  "locks",
  "inbox",
  "activity",
  "viewStats",
  "usedIn",
  "readerMarks",
  "historyTimeline",
  "media",
  "imageFetch",
  "assets",
  "design",
  "projects",
  "products",
  "sharedArrangement",
  "images",
  "copies",
  "stories",
  "tags",
  "blocks",
  "fileImports",
  "skills",
  // DG-584: the table tool's row services.
  "tableRows",
  // DG-592: the spreadsheet tool and its early sign-in check.
  "tableImports",
  "importCheck",
];

function inert() {
  const target = () => {};
  return new Proxy(target, {
    get: (_, key) => (key === "then" ? undefined : inert()),
    apply: () => undefined,
  });
}

/** The whole hosted tool registry, in its registration order. */
export function fullRegistry(adapters = {}) {
  return createManagedTools({
    ...Object.fromEntries(ADAPTERS.map((name) => [name, inert()])),
    ...adapters,
    appOrigin: "https://atlas.example",
  });
}

async function format(text, file) {
  const options = (await prettier.resolveConfig(resolve(root, file))) ?? {};
  return prettier.format(text, { ...options, filepath: resolve(root, file) });
}

/** What the files should hold now: `{docs, skill, uiOnly, skillSources}`, formatted. */
export async function expectedReference(tools = fullRegistry()) {
  const docs = await readFile(resolve(root, REFERENCE_FILES.docs), "utf8");
  const expected = {
    docs: await format(
      replaceTable(docs, toolTable(tools)),
      REFERENCE_FILES.docs,
    ),
    skill: await format(
      skillReference(tools, {
        groups: TOOL_GROUPS,
        purposes: GROUP_PURPOSES,
        version: MCP_CONTRACT_VERSION,
      }),
      REFERENCE_FILES.skill,
    ),
    uiOnly: await format(
      uiOnlyReference(
        JSON.parse(
          await readFile(resolve(root, "schema/managed-api.v1.json"), "utf8"),
        )["x-managed-mcp"].exclusions,
        { version: MCP_CONTRACT_VERSION },
      ),
      REFERENCE_FILES.uiOnly,
    ),
  };
  const sources = await readSkillSources(resolve(root, "mcp/skills"));
  for (const key of ["skill", "uiOnly"])
    sources.set(
      REFERENCE_FILES[key].slice("mcp/skills/".length),
      expected[key],
    );
  expected.skillSources = await format(
    skillSourcesModule(sources),
    REFERENCE_FILES.skillSources,
  );
  return expected;
}

/** The files whose text differs from `expectedReference`. */
export async function staleReferenceFiles() {
  const expected = await expectedReference();
  const stale = [];
  for (const [key, file] of Object.entries(REFERENCE_FILES)) {
    const actual = await readFile(resolve(root, file), "utf8").catch(() => "");
    if (actual !== expected[key]) stale.push(file);
  }
  return stale;
}

/**
 * Runs this script in a child process under the neutral pack (`--pinned` marks the child) and
 * returns its result. The child keeps the parent's loader options (`process.execArgv`).
 */
function runPinned(args, options = {}) {
  return spawnSync(
    process.execPath,
    [...process.execArgv, fileURLToPath(import.meta.url), ...args, "--pinned"],
    {
      encoding: "utf8",
      ...options,
      env: { ...process.env, ATLAS_PACK: "neutral" },
    },
  );
}

/** `staleReferenceFiles()` under the neutral organization, whichever pack is active. */
export function staleReferenceFilesUnderNeutral() {
  const child = runPinned(["--list"]);
  if (child.status !== 0)
    throw new Error(
      `The reference check did not run under the neutral pack: ${child.stderr || child.error}`,
    );
  return JSON.parse(
    child.stdout.split("\n").findLast((line) => line.startsWith("[")),
  );
}

async function main() {
  if (!process.argv.includes("--pinned")) {
    const child = runPinned(process.argv.slice(2), { stdio: "inherit" });
    process.exit(child.status ?? 1);
  }
  if (process.argv.includes("--list")) {
    console.log(JSON.stringify(await staleReferenceFiles()));
    return;
  }
  if (process.argv.includes("--check")) {
    const stale = await staleReferenceFiles();
    if (stale.length) {
      console.error(
        `Out of date with the tool registry: ${stale.join(", ")}. Run pnpm mcp:reference.`,
      );
      process.exit(1);
    }
    console.log("The MCP tool reference matches the registry.");
    return;
  }
  const expected = await expectedReference();
  for (const [key, file] of Object.entries(REFERENCE_FILES))
    await writeFile(resolve(root, file), expected[key]);
  console.log(`Wrote ${Object.values(REFERENCE_FILES).join(", ")}.`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
