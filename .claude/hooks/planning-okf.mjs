// Pre/PostToolUse(Write|Edit|MultiEdit|NotebookEdit): apply the OKF checks to
// every edit under planning/. The bundle carries no Claude controls of its own;
// the tool, profile, registry and templates live in .claude/okf/.
//   node planning-okf.mjs pre   -> okf.py hook-pre (projected-write validation)
//   node planning-okf.mjs post  -> okf.py validate (whole-bundle validation)
// exit 2 = block (pre) or feed the violations back to the agent (post).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const mode = process.argv[2] === "post" ? "post" : "pre";
let raw;
let data;
try {
  raw = fs.readFileSync(0, "utf8");
  data = JSON.parse(raw);
} catch {
  process.exit(0);
}

const file =
  data?.tool_input?.file_path ?? data?.tool_input?.notebook_path ?? "";
if (typeof file !== "string" || !file) process.exit(0);

const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const bundle = path.join(root, "planning");
const abs = path.resolve(root, file);
if (!abs.startsWith(bundle + path.sep)) process.exit(0);

const okf = path.join(root, ".claude", "okf", "okf.py");
if (!fs.existsSync(okf)) process.exit(0);

const args =
  mode === "pre"
    ? [okf, "--root", bundle, "hook-pre"]
    : [okf, "--root", bundle, "validate"];
const res = spawnSync("python3", args, {
  input: mode === "pre" ? raw : undefined,
  encoding: "utf8",
  timeout: 30_000,
});
if (res.error) {
  process.stderr.write(
    `BLOCKED — python3 is required to check edits under planning/: ${res.error.message}\n`,
  );
  process.exit(2);
}
if (res.status === 0) process.exit(0);
process.stderr.write(
  `${mode === "pre" ? "BLOCKED — this edit breaks" : "The edit left"} the planning bundle's OKF rules:\n` +
    `${res.stdout ?? ""}${res.stderr ?? ""}` +
    "See the planning section of .claude/CLAUDE.md. Use the planning commands (python3 .claude/okf/okf.py) for structural changes.\n",
);
process.exit(2);
