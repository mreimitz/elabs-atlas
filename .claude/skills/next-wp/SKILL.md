---
name: next-wp
description: Advance the Atlas roadmap by driving the next reviewed batch of DG work packages to done. Use when the user wants to run, continue or ship the next roadmap item(s), says "next-wp", "/next-wp", "pick up the next tasks", or wants subagents to implement roadmap items in parallel git worktrees with a validate-and-complete review loop. Reads the OKF planning bundle as the ledger, selects dependency-ready or in-progress items in delivery order, dispatches one worktree implementer per bounded deliverable, has a separate read-only reviewer check every branch (criteria met, no test weakened, new tests fail without the fix), checks the merged batch once and lands it on main with one commit per item, parks items that fail three fix rounds, and writes a run log.
metadata:
  version: "2.0.0-atlas"
  origin: adapted from a sibling project's .claude/skills/next-wp 1.0.0 (STATUS-ledger model replaced by the OKF bundle); 2.0.0 adds the reviewer loop, serial merges to main and the run log
---

# next-wp — Atlas roadmap runner

You are the **orchestrator**. Implementers build, a separate read-only reviewer judges, and you
select, merge and record. An item is retired **only** when its checks are met and its gates are
green; a branch reaches main **only** with a reviewer `PASS`.

## Inputs

- **release** — default `all` (owner decision 2027-01-01: the ordered delivery covers every open
  item, and most carry no release); `internal-v1` or `v2` narrows the list.
- **maxAgents** — parallel implementers, default **4**, hard cap **6** across all sessions (reviewers do not count).
- **maxRounds** — fix rounds per branch, default and cap **3**.
- An explicit item list (`DG-74 DG-60`) overrides selection.

## The ledger is the planning bundle

- Item spec: `planning/Roadmap/DG-NN-*/item.md` — scope, `depends_on`, and its "Steps and checks"
  (the acceptance criteria).
- Status: `planned` → `active` (being worked) → retired to `planning/Roadmap/completed/` by
  `complete-roadmap`, which also records the delivery in `planning/Docu/DC-NN-*/doc.md`. A
  parked item is `blocked`, with the blocker in its `log.md`.
- Order: the "Ordered delivery" table in `planning/Roadmap/plans/current.md`; dependencies win.
- Rules: `planning/Roadmap/plans/execution-guidance.md`, `.claude/rules/platform-plan.md`,
  `.claude/rules/managed-server.md`, and the area rules for the files touched.
- Run history: one `.local/runs/YYYY-MM-DD.md` (`type: "Run Log"`) per batch. The folder is git-ignored and local to this machine; never `git add -f` it (`pnpm lint:claude` fails on a tracked run log).

## Workflow

### 0. Preconditions

`git status --short` must be clean apart from known owner work; otherwise stop and ask.
Run `node .claude/skills/next-wp/scripts/ready.mjs` (add `--json` to parse). It lists items in
progress, ready, parked, and blocked by unfinished dependencies. Run
`node .claude/skills/next-wp/scripts/batch.mjs status`: while a batch waits to land, landing it is the
only work; start no new deliverable. Then run
`python3 .claude/okf/okf.py status | tail -1`: every item it names as ready to retire is
finished but still open, so retire it (step 7) before starting new work. A parked item comes
back only when the owner or a new decision resolves its blocker.

Record the **base SHA** (`git rev-parse main`) and the start time; both go into the run log.

### 1. Select the batch

Prefer, in this order: (a) the earliest **in-progress** item in delivery order whose next
deliverable is unblocked; (b) **ready** items. Up to `maxAgents`, honouring:

- **no file overlap** — read each candidate's "Steps and checks" and the files it names; never run
  two deliverables that touch the same file. Shared seams (`schema/managed-api.v1.json`,
  `server/managed/app.mjs`, `server/managed/mcp/tools.mjs`, `docs/managed-mcp.md`, `mcp/skills`, migrations, `src/spec/dialect/definitions.ts`) run **solo and last**;
- **disjoint files run in parallel** — deliverables whose files do not overlap run side by side,
  including the deliverables of one item, even when the request says "one at a time" (owner
  decision 2026-10-25: serial runs took about 3 h per deliverable under load). Split a deliverable
  so the part that does not need a seam starts early, and the seam-dependent part waits;
- **owner-gated work is never faked** — Azure provisioning, corporate Entra registration, spending,
  production promotion, and anything needing live cloud evidence. Record the gate in the item's
  `log.md` via an edit (the hook validates it) and skip;
- **ask business decisions one at a time** (AskUserQuestion); do not re-ask settled ones in
  `docs/managed-platform-contract.md`.

If nothing is eligible, say what blocks it and stop.

### 2. Mark, plan and open the run log

Set a selected `planned` item to `active` (edit `status`, bump `timestamp`; the pre-write hook
checks it). Create one task per deliverable. **One agent = one bounded deliverable that ends in a
commit**, not one whole item; an L item fans out into foundation-first, then disjoint files, then
the shared seam solo and last.

Create `.local/runs/YYYY-MM-DD.md` (add `-2`, `-3` for a second batch that day) now, status
`draft`, and fill it as the batch goes (step 8 has the shape).

### 3. Pick each agent's model

`opus` for authorization, identity, policy, migrations, the managed boundary, contract changes
and anything security-sensitive; `sonnet` for well-specified implementation, tests following an
existing pattern, and prose; `haiku` for mechanical edits. Ambiguous → higher tier. The reviewer
runs on `opus` for security-sensitive branches and `sonnet` otherwise. **Never auto-select
`fable`**: ask the owner with the reason. Record each pick.

### 4. Dispatch implementers in worktrees

Each implementer gets its own worktree on its own branch:
`git worktree add .claude/worktrees/DG-NN-x -b wp/DG-NN-x <base SHA>`. Use the specialist agents where they fit (`platform-engineer`,
`dialect-engineer`, `experience-engineer`). Brief each implementer exactly:

1. Your worktree, branch and **base SHA**. Confirm `git rev-parse HEAD` equals the base SHA
   before anything else; if not, stop and report. If you build on already-merged work, the lead
   names the newer base instead.
2. The item spec path and, **pasted verbatim**, the acceptance criteria this deliverable owns
   (from "Steps and checks"), plus the files you own. Read `.claude/CLAUDE.md`, the applicable
   rules, the item spec and only the files named. Implement only your assigned files. Locate with
   `grep -n` first, then read only the range you need; never print whole files through the
   shell. Trim exploratory output (`| tail -40`), never a gate's: it hides the exit code.
3. **Tests are evidence, not obstacles.** Every bug fix gets a test that fails without the fix.
   Never remove or loosen an assertion, add `.skip`/`.only`/`todo`, widen a timeout, tolerance or
   retry count, or drop a walk step to make something pass. A test-weakening warning from the
   hook means: undo it, or explain in the commit message and your report why the item requires it.
4. Commit small, reviewable commits on your branch (the reviewer reads them; the lead squashes
   them into one commit on main); report branch and HEAD SHA.
5. Check your work with direct
   `node --test` runs of the test files you wrote or changed, then commit and report at once
   (owner, 2026-11-01: builders spent about 90% of the day on gates and walks). No `pnpm gate`
   per commit, no DB runs, no walks and no dev-server probes: the lead runs one gate, one
   targeted DB run and one walk on the merged batch. Name every DB suite or walk step you wrote
   or changed in your report. Image changes still add
   `pnpm build:managed && pnpm image:managed && pnpm smoke:managed`; UI work adds one
   screenshot set for design review.
6. Self-review against the acceptance criteria and the item's `mcp:` disposition (in-item: the tool, the documented row, the skill reference and the contract bump ship in this item; follow-up or excluded: the named item or contract entry exists). Do not mark anything done.
7. Report: branch + SHA, files, the test files you ran and their result, each criterion pass/fail, every
   test-weakening warning you saw and what you did, and what you could not verify.
8. Budget **150 tool calls**; a hook counts them and reminds you at 120 and 150. At the cap: commit WIP, write
   `.local/handoff/<DG-NN>-<n>.md` (git-ignored) (done, left, files, next step, unverified), report
   `needs-continuation`. A fresh agent continues from the handoff. Never wait in a loop for a test
   slot or another agent: after 5 minutes commit, report what still has to run, and end.

Every call re-sends the agent's whole context, so cost grows with call count, not with file
size. Past batches ran 600–900 calls per agent and peaked near 900k tokens of context
(`/repo-cleanup tokens`, 2026-10-10); in the run of 2027-01-01 the 68 agents past the budget cost 62%
of all agent spending. If an agent reports at the cap, split the deliverable.

### 5. Review every branch (read-only reviewer, up to 3 fix rounds)

When an implementer reports, dispatch a **fresh** `wp-reviewer` agent (tools: Read, Glob, Grep,
Bash; it never edits) with: item spec path, the acceptance criteria you gave the implementer,
base SHA, branch, worktree path, the files the implementer owns, the round number, and on
rounds 2–3 the previous findings to recheck. The reviewer checks, per
`.claude/agents/wp-reviewer.md`:

- (a) every acceptance criterion is met, with its own run of the branch's added and changed test files;
- (b) no test was weakened — `scripts/test-audit.mjs` (removed assertions, new
  `.skip`/`.only`/`todo`, wider timeouts, tolerances or retries, deleted test files, including
  the walk) plus a read of the test diff;
- (c) every new test fails without the fix — `scripts/test-audit.mjs` names the added tests and
  `scripts/revert-proof.mjs` checks out the head in a throwaway worktree, reverts every non-test
  change to the base, and runs the tests (`proven`, `passes-without-fix`, `fails-at-head`,
  `inconclusive`). Browser, walk and DB tests are listed, not run; the reviewer judges those.
  Dependencies come from the reviewed worktree's `node_modules`, else the main checkout's, when pnpm's
  recorded lockfile equals the head's `pnpm-lock.yaml`; otherwise an offline install, otherwise every
  verdict is `inconclusive` (the report names the source).
  A revert proof never runs a test that can reach real Docker, a database, Azure or the network:
  reverting removes any injection seam the branch added, so the test hits the real thing (the
  owner's dev database was recreated this way on 2026-11-24). The lead first checks what the
  reverted tree does; such a test is proven against a stub seam only, and reviewers run with
  `ATLAS_REVIEW_RUN=1`.
- (d) MCP disposition honoured: the item's `mcp:` field matches the diff (see `.claude/agents/wp-reviewer.md`, check 5);

Read the verdict yourself; a reviewer's `PASS` is a claim too, so spot-check its test results.

- **PASS** → the branch joins the merge queue (step 6) in delivery order. Non-blocking findings
  go into the next deliverable's brief as a carry-over; they never start a fix round.
- **FIX** and fewer than 3 fix rounds used → send the blocking findings to the same implementer
  (SendMessage; respawn from a handoff if it is near its budget) and wait for its report. Log each
  round's findings in the run log. Then check the fix by its size (owner decision 2026-10-25;
  each fresh review round costs 10–25 minutes):
  - **small fix** — literals, comments, docs, extra test rows, no behaviour change: the lead
    verifies it without a new reviewer. Read the fix diff, run the rule scans the item names
    (for example company-name and colour greps), the focused tests, the browser test where the
    fix touches one, and check that the implementer's own test files pass. Then merge;
  - **substantive fix** — behaviour, a new code path, a changed contract or test logic: a fresh
    reviewer again, as above.
- **FOLLOW-UPS** → one list in the run log for the owner. They become no deliverable, no new item and
  no fix round in this run unless the owner picks them.
- **FIX after round 3** → **park**, with no fourth round under another name: remove the worktree, keep the branch `wp/DG-NN-x` for
  reference, set the item to `blocked` (bump `timestamp`), and append a dated blocker to its
  `log.md`: branch and SHA, the findings still open, and what decision or work would unblock it.
  Copy the blocker into the run log. Parking one deliverable parks its item; other branches of
  the same item that already merged stay merged.

### 6. Merge passing branches as one batch

Nobody gates a branch on its own: one combined check covers the batch (owner decision 2026-12-22).
`node .claude/skills/next-wp/scripts/batch.mjs open <YYYY-MM-DD>-<n>` creates `wp/batch-…` from main in
its own worktree and refuses while another batch has not landed; then run `pnpm install` there. Never
base a batch on another batch. Before a branch joins, its new DB cases have run once (by the lead, in
one targeted run), so the combined check is not the first time they meet a database.

1. **Collect, one commit per item** (owner decision 2026-10-25: branch-level steps, test-only,
   formatting and bookkeeping commits made main unreadable, 311 commits in two days). For each
   `PASS` branch in turn: `git rebase wp/batch-…` in its worktree. A conflict →
   `git rebase --abort` and send the branch back as a fix round (it counts toward the 3). If the
   rebase touched any file the branch changed, run the reviewer again. An item with several
   deliverables collects them on its item branch `wp/DG-NN` and joins a batch once, when its last
   deliverable passes. Write the item's `log.md` entry on the branch, then in the batch worktree:
   `git merge --squash wp/DG-NN && git commit` with one message: `<type>(DG-NN): <what the
software now does>`, a short body listing the changes, and the reviewer verdict. Check
   `git diff HEAD wp/DG-NN` is empty.
2. **Run the combined check once**, in the batch worktree: `pnpm gate`, then the DB suites and walk
   steps the branches named (`.claude/CLAUDE.md`, "Checks"). Write the times into the run log.
   Red → find the item that caused it and send it back as a fix round, or drop its commit from the
   batch; then rerun only what failed. A fix that takes longer than about an hour leaves the batch:
   drop its commit, land the rest, and let it join the next batch. No full walk or other proof run
   starts while a batch waits to land.
3. **Land**: in the main checkout, `git merge --ff-only wp/batch-…`, unpiped, and confirm `HEAD`.
   If main moved, rebase the batch branch on it, run `pnpm gate` again and retry. If uncommitted
   owner files overlap, stop and report; never force, never stash the owner's files.
4. **Clean up** (the batch worktree and branch too): `git worktree remove .claude/worktrees/DG-NN-x`, `git branch -D wp/DG-NN-x`
   (a squashed branch is not an ancestor of main, so `-d` refuses; the empty diff above is the
   check),
   `git worktree prune`, and prune stale gate stamps:
   `d="$(git rev-parse --path-format=absolute --git-common-dir)/atlas-gate/stamps"; [ -d "$d" ] && find "$d" -type f -mtime +7 -delete`
   (the folder appears only after the first green `--full`, `--db all` or `--walk`).
   This repository has no turbo cache; each worktree's own `node_modules/.cache` goes with the
   worktree.
5. Record the commit SHA in the run log. Retiring items after step 7 is one planning commit per
   batch, not one per item.

### 7. Prove merged main once, then retire

- **After the last merge**, hand main to the test supervisor for the nightly proof and name the DB
  suites and walk steps the batch touched. The full run, `--db all` and the whole walk are the
  supervisor's (`.claude/CLAUDE.md`, "Checks"). Add their times to the run log. A red result goes back to the branch that caused it as a follow-up
  fix on main; rerun only what failed, after the fix.
- **Item complete** (every check met, gates green) → retire it in the same run:
  `python3 .claude/okf/okf.py complete-roadmap --tag DG-NN --docu DC-NN --shipped "..." --no-task-board --docu-status current`
  and apply the stale-reference report it prints. Never set `done` by hand. Do not leave a
  finished item `active` waiting for the owner's word (owner decision 2026-10-11).
- **Only an owner or live step left** (live Azure or Entra evidence, the owner's own machine, a
  corporate approval) → that step does not hold the item open. Move it into DG-456 (pilot
  acceptance) or a new item: the step here says "moved to DG-NN", the target gains a tick-box
  line naming this item back, the move is logged in both, and the built part retires with the
  step named under `--gap`. Retire refuses any step that is not ticked, moved that way, or
  dropped with a dated owner decision, and lists each one. Never claim the moved step as done.

### 8. Close the run log and report

Finish `.local/runs/YYYY-MM-DD.md` and set it `final`. Shape:

```markdown
---
type: "Run Log"
title: "next-wp run YYYY-MM-DD"
description: "<one sentence: what merged, what was parked>"
tags: ["roadmap", "run-log"]
timestamp: "<UTC ISO time>"
status: "final"
---

# next-wp run YYYY-MM-DD

Base: `<SHA>` · release `<release>` · started HH:MM, finished HH:MM.

## Merged

| Item | Branch | Commit on main | Fix rounds | Gate |

## Parked

One subsection per parked item: branch, SHA, the open findings, what would unblock it.

## Reviewer findings

Per branch and round: the verdict and each finding, and how it was resolved.

## Gate time

Every gate run (the combined check: `pnpm gate`, `--db`, `--walk`; the nightly proof) with its seconds, and the total.

## MCP telemetry

One line from the hosted MCP logs for the batch window: top slow tools, error share, unused tools, unknown-method count (saved queries: `docs/managed-mcp.md`, "Telemetry query"; unused tools are the contract's tool names the per-tool query does not return). Write `not available` when the logs were not reachable.

## Not verified

What no machine check covered (browser or walk tests proven by reading only, live steps moved to DG-456).
```

Run `python3 .claude/okf/okf.py status | tail -1` again: it must say `none`, or the summary
names why each listed item stays open. Report: merged (commit), parked (why), retired, still in
review, blocked (dependency or owner gate, named), total gate time. Lead with what is
unverified. Offer the next batch.

## Running with several sessions

One supervisor session and at most **two** lead sessions. This section replaces pasted briefs; a brief
names only the items and who leads them.

- **Supervisor**: opens and lands batches, runs the combined check and the nightly proof, assigns
  items. It reads the risky parts of a reviewed diff (permissions, migrations, contracts, deletions),
  not every line again. **Lead**: drives one item through steps 1–5, sends READY, and is closed when
  that item has landed; the next item gets a fresh session, because a session idle for more than an
  hour pays for its whole context again.
- **While a batch cannot land**, nobody starts new work: leads finish open fix rounds, then stop. Idle
  is cheaper than a pile nobody can land.
- **Only the owner can unblock it** (a refused command, a permission, a product decision): first hand
  out everything that can go on, then ask in a question window within 10 minutes. A line of prose in
  a status message is not a question. A lead tells the supervisor, who asks; a question never waits
  for the next report.
- **A refused command** is reported with its exact text. Nobody works around a guard.

## Guardrails

- Never retire an item on partial work, mocks of cloud outcomes, or an agent's own "done".
- Main changes only through your serial fast-forwards of reviewed branches; never two agents on
  one file, never a reviewer that edits.
- A weakened test is a finding even when everything is green.
- Never provision, deploy, push images, or contact production or corporate tenants.
- Never edit another repository; a needed library change is a flagged follow-up.
