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

const stages = /\bgit\s+(?:-C\s+\S+\s+)?(add|commit|stage)\b/.test(cmd);
if (!stages) process.exit(0);

const scrubbed = cmd.replace(/\.env\.example/gi, ""); // templates are safe to commit
const secret = new RegExp(
  [
    String.raw`(^|[\s'"/=])\.env(\.[\w.-]+)?(?![\w.-])`, // .env, .env.local, .env.production
    String.raw`\.(pem|key|p12|pfx|keystore|jks)\b`, // keys and certificates
    String.raw`\bid_(rsa|ed25519|ecdsa)\b`, // SSH keys
    String.raw`(^|[\s'"/=])\.managed\/`, // private compiled managed engine
    String.raw`(^|[\s'"/=])\.local\/`, // local browser evidence, may hold real diagrams
    String.raw`workspace\/_trash\/`, // recoverable deletions of real user diagrams
    String.raw`\bsettings\.local\.json\b`, // personal Claude Code overrides
  ].join("|"),
  "i",
);

if (secret.test(scrubbed)) {
  process.stderr.write(
    "BLOCKED — refusing to stage or commit a likely secret, private build output, or local " +
      "evidence file. Secrets belong in the deployment's runtime secret configuration or a " +
      "git-ignored .env file; .managed/, .local/evidence/ and workspace/_trash/ are local-only " +
      "(see .gitignore and .claude/rules/managed-server.md). If this file is genuinely safe, " +
      "ask the owner to commit it.\n",
  );
  process.exit(2);
}
process.exit(0);
