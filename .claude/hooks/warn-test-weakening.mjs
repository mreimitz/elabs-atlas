// PreToolUse(Edit|Write|MultiEdit): warn when a subagent's edit to a test or walk file
// weakens it — fewer assertions, a new skip/only/todo, a wider timeout or tolerance.
// A warning, not a block: deleting an obsolete test is sometimes right, and the next-wp
// reviewer makes the call (lib/test-weakening.mjs is shared with its test-audit.mjs).
// "Subagent" means the hook input carries an agent_id, or the file is inside an agent
// worktree under .claude/worktrees/. The lead's own edits pass silently.
import fs from "node:fs";
import path from "node:path";
import { isTestFile, weakenings } from "./lib/test-weakening.mjs";

let data;
try {
  data = JSON.parse(fs.readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const input = data?.tool_input ?? {};
const file = String(input.file_path ?? "");
if (!file) process.exit(0);

const project = process.env.CLAUDE_PROJECT_DIR || data?.cwd || process.cwd();
const absolute = path.resolve(data?.cwd || project, file);
let rel = path.relative(project, absolute).replaceAll("\\", "/");
const inWorktree = rel.match(/^\.claude\/worktrees\/[^/]+\/(.+)$/);
if (inWorktree) rel = inWorktree[1];
const subagent = Boolean(data?.agent_id) || Boolean(inWorktree);
if (!subagent || rel.startsWith("..") || !isTestFile(rel)) process.exit(0);

function current() {
  try {
    return fs.readFileSync(absolute, "utf8");
  } catch {
    return "";
  }
}

let before = "";
let after = "";
if (data.tool_name === "Write") {
  before = current();
  after = String(input.content ?? "");
} else {
  const edits =
    data.tool_name === "MultiEdit" ? (input.edits ?? []) : [input ?? {}];
  for (const edit of edits) {
    before += `${edit.old_string ?? ""}\n`;
    after += `${edit.new_string ?? ""}\n`;
  }
}

const findings = weakenings(before, after);
if (!findings.length) process.exit(0);

const message =
  `Test-weakening warning for ${rel}: ${findings.join("; ")}. ` +
  "If this is intended (an obsolete test removed, a real behaviour change), say why in the " +
  "commit message and the report; the next-wp reviewer will check it against the item.";
process.stdout.write(
  JSON.stringify({
    systemMessage: message,
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      additionalContext: message,
    },
  }),
);
process.exit(0);
