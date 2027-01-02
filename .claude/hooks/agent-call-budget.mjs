// PostToolUse(all tools): count a subagent's tool calls and remind it to hand over at its budget.
// The next-wp brief always said "150 tool calls", but nothing counted: between 31 December 2026 and
// 2 January 2027, 68 of 378 agents went past it (one made 1,217 calls) and cost 62% of all agent
// spending, because every call sends the whole context again. This never blocks; the main session
// has no agent_id and is not counted.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const WARN = 120;
const BUDGET = 150;
const REPEAT = 25;

let data;
try {
  data = JSON.parse(fs.readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
if (typeof data?.agent_id !== "string" || !data.agent_id) process.exit(0);

let calls;
try {
  const dir = path.join(os.tmpdir(), "atlas-agent-calls");
  fs.mkdirSync(dir, { recursive: true });
  const name = `${data.session_id ?? ""}-${data.agent_id}`;
  const file = path.join(dir, name.replace(/[^\w-]/g, "_"));
  // One byte per call: appending stays correct when calls run in parallel.
  fs.appendFileSync(file, ".");
  calls = fs.statSync(file).size;
} catch {
  process.exit(0);
}

const over = calls - BUDGET;
if (calls !== WARN && (over < 0 || over % REPEAT !== 0)) process.exit(0);

const additionalContext =
  over < 0
    ? `Call budget: ${calls} of ${BUDGET} tool calls used. Finish the current step and start nothing ` +
      "new. If the rest does not fit, prepare to hand over."
    : `Call budget reached: ${calls} tool calls (budget ${BUDGET}). Stop here. If your role allows ` +
      "changes, commit what you have and write the handoff named in your brief (done, left, files, " +
      "next step, unverified). Then report: needs-continuation, or the verdict you can support so " +
      "far. A fresh agent continues for a fraction of the cost.";
process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext },
  }),
);
