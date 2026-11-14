#!/usr/bin/env node
// Regenerates the checked-in compiled tree of the presentation pilot (DG-221), the snapshot
// the active organization pack's check presentation-pilot-tree.test.mjs compares against. The
// pilot is the organization's own deck: it, its tree and the contract it compiles under live in
// the active pack's checks (pack/<id>/checks/fixtures/). Review the diff before committing it:
// the tree is what every renderer draws.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { compilePresentation } from "../server/managed/story-compile.mjs";
import {
  activePackId,
  packFixturesPath,
} from "./tests/helpers/dialect-fixtures.mjs";

const pilotPath = packFixturesPath("presentations/pilot-ai-analysis.md");
if (!existsSync(pilotPath)) {
  console.error(
    `The active organization pack (${activePackId()}) has no pilot deck; nothing to write.`,
  );
  process.exit(1);
}
const { default: contract } = await import(
  pathToFileURL(packFixturesPath("presentation-contract/corporate.mjs")).href
);
const pilot = await readFile(pilotPath, "utf8");
const resolver = {
  self: "ws/fixture-pilot",
  resolve: (ref) =>
    ({
      "ws/fixture-til-layers": {
        kind: "diagram",
        status: "published",
        stories: [{ name: "How it works", steps: 3 }],
      },
      "ws/fixture-two-paths": { kind: "diagram", status: "published" },
    })[ref] ?? null,
};
const { tree, slides, diagnostics } = compilePresentation(
  pilot,
  contract,
  resolver,
);
if (diagnostics.length) {
  console.error(JSON.stringify(diagnostics, null, 2));
  console.error("The pilot reports diagnostics; the tree was not written.");
  process.exit(1);
}
await writeFile(
  packFixturesPath("presentation-contract/pilot-tree.json"),
  `${JSON.stringify({ tree, slides }, null, 2)}\n`,
);
