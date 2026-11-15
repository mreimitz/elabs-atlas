// The gate's fork-difference step (always on, like the organization-words step): when the
// active organization pack declares a fork (pack/<id>/fork.json), every file that differs
// from the declared upstream commit outside pack/ and the fork's own paths fails, by path,
// and so does an upstream commit that is missing or not an ancestor of HEAD. Without a
// declaration the checkout is no fork and the step passes. Reads git only (scripts/fork.mjs;
// docs/organization-pack.md, "Forking").
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../server/organization-pack.mjs";
import { checkFork, ForkError } from "./fork.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
let result;
try {
  result = checkFork({
    root,
    packDirectory: loadOrganizationPack({ log: null }).directory,
  });
} catch (error) {
  console.error(
    `fork difference: the check could not run: ${error instanceof ForkError ? error.message : error.message}`,
  );
  process.exit(2);
}
if (!result.fork) {
  console.log("fork difference: not a fork (the active pack declares none)");
} else if (result.problem) {
  console.error(`fork difference: ${result.problem}`);
  process.exitCode = 1;
} else if (result.differences.length === 0) {
  console.log(
    `fork difference: none outside pack/ and the fork's own paths (upstream ${result.upstream.slice(0, 12)})`,
  );
} else {
  for (const path of result.differences) console.error(path);
  console.error(
    `fork difference: ${result.differences.length} file(s) differ from upstream ${result.upstream.slice(0, 12)} ` +
      "outside pack/ and the fork's own paths. Move the change into the pack, make it upstream, " +
      "or own the path in the pack's fork.json (docs/organization-pack.md, Forking).",
  );
  process.exitCode = 1;
}
