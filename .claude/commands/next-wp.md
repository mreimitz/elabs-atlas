---
description: Advance the Atlas roadmap — pick the next DG items, implement them in parallel worktree subagents, validate, and retire finished items
argument-hint: "[DG-NN ...] [release=internal-v1|v2|all] [maxAgents=6]"
---

Target: **$ARGUMENTS** (empty means: the Internal V1 release, chosen by readiness and delivery order).

This command is a thin pointer. The workflow, guardrails and defaults live in the **`next-wp`
skill** ([`.claude/skills/next-wp/SKILL.md`](../skills/next-wp/SKILL.md)); keep one source so
the two cannot drift.

Invoke the `next-wp` skill with `$ARGUMENTS` and follow it end to end:

1. `node .claude/skills/next-wp/scripts/ready.mjs` shows what is in progress, ready, parked and blocked.
2. Select a parallel-safe batch in delivery order; skip and record owner-gated work.
3. Dispatch one worktree implementer per bounded deliverable with an explicit model choice.
4. A separate read-only reviewer checks each branch: criteria met, no test weakened, every new
   test fails without the fix. At most 3 fix rounds, then the item is parked with a blocker.
5. Collect passing branches on one batch branch, one commit per item; run one combined check there; fast-forward main; clean up.
6. Prove merged main once, retire finished items with `complete-roadmap`, never `done` by hand.
7. Write `.local/runs/<date>.md` (git-ignored) and summarize merged, parked, retired and blocked, leading
   with what is unverified.
