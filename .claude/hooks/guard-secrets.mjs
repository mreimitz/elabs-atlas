// PreToolUse(Bash): block staging or committing likely secret files and private
// build output. Defense in depth on top of .gitignore: Entra client secrets,
// PostgreSQL credentials and signing keys now exist in this project's world, and a
// forced `git add -f` walks straight past .gitignore.
// Adapted from a sibling project's guard-secrets hook.
// It also blocks proof runs started without the test supervisor's mark (lib/proof-runs.mjs):
// this is the one Bash hook every running session already has loaded, so the rule reached
// all of them at once (2026-11-01). For the same reason it blocks starting a cached browser build
// the installed Playwright does not expect (lib/browser-builds.mjs, 2026-12-07).
// exit 2 = block, with the reason on stderr for the agent to read.
import fs from "node:fs";
import {
  browserBuildRefusal,
  mismatchedBrowserBuild,
} from "./lib/browser-builds.mjs";
import { proofRunRefusal, unmarkedProofRun } from "./lib/proof-runs.mjs";
import { stagedSecret, WHOLE_COMMAND } from "./lib/staged-secrets.mjs";

let data;
try {
  data = JSON.parse(fs.readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const cmd = data?.tool_input?.command ?? "";
if (typeof cmd !== "string" || !cmd) process.exit(0);

const proofRun = unmarkedProofRun(cmd);
if (proofRun) {
  process.stderr.write(proofRunRefusal(proofRun));
  process.exit(2);
}

const browserBuild = mismatchedBrowserBuild(cmd, {
  cwd: data.cwd ?? process.cwd(),
  projectDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
});
if (browserBuild) {
  process.stderr.write(browserBuildRefusal(browserBuild));
  process.exit(2);
}

const secret = stagedSecret(cmd, data.cwd ?? process.cwd());
if (secret) {
  const what =
    secret === WHOLE_COMMAND
      ? "the files this command stages cannot be read from it, and its text names"
      : `this would stage or commit ${secret}:`;
  process.stderr.write(
    `BLOCKED: ${what} a likely secret, private build output or local evidence file. Secrets ` +
      "belong in the deployment's runtime secret configuration or a git-ignored .env file; " +
      ".managed/, .local/ and workspace/_trash/ are local-only (see .gitignore and " +
      ".claude/rules/managed-server.md). If no such file is meant to be saved, run the git " +
      "command on its own and name its files one by one. If this very file must be committed, " +
      "ask the owner now: finished work behind it cannot land.\n",
  );
  process.exit(2);
}
process.exit(0);
