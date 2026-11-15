// Merges an upstream ref into this fork (docs/organization-pack.md, "Forking"):
//
//   node scripts/fork-merge-upstream.mjs <ref>
//
// In the fork's own paths (pack/<id>/ and fork.json's `own`) a conflict takes the fork's side
// and an upstream addition is removed; with nothing else in conflict it records the ref's
// commit as fork.json's `upstream` and commits. Otherwise it stops, lists the conflicts and
// leaves the merge for a person (exit 1). Reads and writes this repository only.
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../server/organization-pack.mjs";
import { ForkError, mergeUpstream } from "./fork.mjs";

const ref = process.argv[2];
if (!ref || ref.startsWith("-")) {
  console.error("Usage: node scripts/fork-merge-upstream.mjs <ref>");
  process.exit(2);
}
try {
  const result = mergeUpstream({
    root: fileURLToPath(new URL("..", import.meta.url)),
    packDirectory: loadOrganizationPack({ log: null }).directory,
    ref,
    log: (line) => console.error(line),
  });
  for (const path of result.kept) console.log(`kept the fork's side: ${path}`);
  for (const path of result.removed)
    console.log(`removed upstream addition in a fork-owned path: ${path}`);
  if (result.committed)
    console.log(
      `fork merge: merged upstream ${result.upstream.slice(0, 12)} and recorded it in fork.json`,
    );
  else process.exitCode = 1;
} catch (error) {
  if (!(error instanceof ForkError)) throw error;
  console.error(`fork merge: ${error.message}`);
  process.exitCode = 2;
}
