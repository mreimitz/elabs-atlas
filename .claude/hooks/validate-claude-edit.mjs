// PostToolUse(Edit|Write|MultiEdit): after an edit under .claude/, run the
// instruction-package validator so a broken frontmatter, a dead link or a missing
// skill file is reported at once instead of at the next CI run.
// exit 2 = feed the validator output back to the agent; the edit itself stands.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

let data;
try {
  data = JSON.parse(fs.readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const file = data?.tool_input?.file_path ?? data?.tool_input?.path ?? "";
if (typeof file !== "string" || !file) process.exit(0);

const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const rel = path
  .relative(root, path.resolve(root, file))
  .split(path.sep)
  .join("/");
if (!rel.startsWith(".claude/") && rel !== "CLAUDE.md") process.exit(0);

const res = spawnSync(
  process.execPath,
  [path.join(root, ".claude/lints/validate.mjs")],
  { encoding: "utf8", timeout: 20_000 },
);
if (res.status === 0) process.exit(0);
process.stderr.write(
  `Claude instruction package is now invalid after editing ${rel}:\n` +
    `${res.stdout ?? ""}${res.stderr ?? ""}` +
    "Fix it before continuing (node .claude/lints/validate.mjs).\n",
);
process.exit(2);
