// The proof runs (owner decision 2026-11-01): the whole CI verify job, every DB suite, the whole
// browser walk and the whole unit suite. Each holds the machine-wide test lock for 15 to 90
// minutes; sessions that re-ran them on their own, often stale, trees blocked every other session
// for most of the day. Only the test supervisor starts them, once, on merged main, and marks the
// command with ATLAS_PROOF=1. scripts/heavy-lock.mjs refuses the same runs inside the scripts;
// this check also covers worktrees whose scripts predate that refusal.

const PROOF_MARK = /(^|\s)ATLAS_PROOF=1(\s|$)/;
// DG-597: a walk in more than one slice starts a server, a database and a browser per slice.
const PARALLEL_WALK = /(^|\s)--shards(=|\s+)0*([2-9]|[1-9]\d+)(\s|$)/;

/** The proof run one shell command segment starts, or null. */
function proofRunInSegment(segment) {
  const words = segment.replace(/["']/g, "").trim();
  // Only a segment that runs pnpm or node starts a run; a commit message or a grep naming one does not.
  if (!/^(\w+=\S*\s+)*(pnpm|node)\s/.test(words)) return null;
  // A script counts only where node or pnpm runs it, not where prettier, git or eslint name it.
  const runs = (script) =>
    new RegExp(String.raw`\bnode\s+(--?\S+\s+)*\S*\b${script}\.mjs\b`).test(
      words,
    );
  if (runs("gate") || /\bpnpm\s+(-C\s+\S+\s+)?(run\s+)?gate\b/.test(words)) {
    if (/(^|\s)--full\b/.test(words)) return "`pnpm gate --full`";
    if (/(^|\s)--db\s+all\b/.test(words)) return "`pnpm gate --db all`";
    if (/(^|\s)--walk\b/.test(words) && PARALLEL_WALK.test(words))
      return "`pnpm gate --walk -- --shards`, a parallel walk,";
    if (/(^|\s)--walk\b/.test(words) && !/(^|\s)--only\b/.test(words))
      return "`pnpm gate --walk` without --only";
  }
  if (
    runs("test-managed-db") &&
    !/(^|\s)(--suite|--list|--[a-z-]+-only)\b/.test(words)
  )
    return "every DB suite";
  if (runs("managed-e2e-browser") && PARALLEL_WALK.test(words))
    return "a parallel browser walk (--shards)";
  if (runs("managed-e2e-browser") && !/(^|\s)(--only|--help|-h)\b/.test(words))
    return "the whole browser walk";
  if (/\bpnpm\s+(-C\s+\S+\s+)?(run\s+)?(check|test)(\s|$)/.test(words))
    return "the whole unit suite (`pnpm check` or `pnpm test`)";
  return null;
}

/** The proof run `command` starts without the supervisor's mark, or null. */
export function unmarkedProofRun(command) {
  if (PROOF_MARK.test(command)) return null;
  // A heredoc body is data (a file being written, a script's input), not commands.
  const commands = command.replace(
    /<<-?\s*(["']?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g,
    "",
  );
  for (const segment of commands.split(/&&|\|\||[;|\n]/)) {
    const run = proofRunInSegment(segment);
    if (run) return run;
  }
  return null;
}

export function proofRunRefusal(run) {
  return (
    `BLOCKED — ${run} is a proof run: only the test supervisor starts it, once, on merged ` +
    "main (owner decision 2026-11-01). Do not add ATLAS_PROOF yourself. Run what your change " +
    "reaches instead: `pnpm gate`, `node scripts/test-managed-db.mjs --suite <name>[,<name>]`, " +
    "`pnpm gate --walk -- --only <step>[,<step>]`. Then commit your branch as one commit on " +
    "main's head and send READY (SHA, what you ran) to the supervisor session; it lands the " +
    "branch and runs the proof. `pnpm gate --status` shows what holds the test queue.\n"
  );
}
