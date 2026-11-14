---
name: next-wp
description: Advance the Atlas roadmap by driving the next reviewed batch of DG work packages to done. Use when the user wants to run, continue or ship the next roadmap item(s), says "next-wp", "/next-wp", "pick up the next tasks", or wants subagents to implement roadmap items in parallel git worktrees with a validate-and-complete review loop. Reads the OKF planning bundle as the ledger, selects dependency-ready or in-progress items in delivery order, dispatches one worktree subagent per bounded deliverable, validates each against the item's checks and the gates, and only then retires the item with complete-roadmap.
metadata:
  version: "1.0.0-atlas"
  origin: adapted from a sibling project's .Codex/skills/next-wp 1.0.0 (STATUS-ledger model replaced by the OKF bundle)
---

# next-wp — Atlas roadmap runner

You are the **orchestrator**. Subagents implement; you select, validate, integrate and record.
An item is retired **only** when its checks are met and its gates are green.

## Inputs

- **release** — default `internal-v1`; `v2` or `all` only when the owner says so.
- **maxAgents** — parallel subagents, default **6**, hard cap **10**.
- cheaper models can run more agents concurrently.
- An explicit item list (`DG-74 DG-60`) overrides selection.

## The ledger is the planning bundle

- Item spec: `planning/Roadmap/DG-NN-*/item.md` — scope, `depends_on`, and its "Steps and checks".
- Status: `planned` → `active` (being worked) → retired to `planning/Roadmap/completed/` by
  `complete-roadmap`, which also records the delivery in `planning/Docu/DC-NN-*/doc.md`.
- Order: the "Ordered delivery" table in `planning/Roadmap/plans/current.md`; dependencies win.
- Rules: `planning/Roadmap/plans/execution-guidance.md`, `.Codex/rules/platform-plan.md`,
  `.Codex/rules/managed-server.md`, and the area rules for the files touched.

## Workflow

### 0. Preconditions

`git status --short` must be clean apart from known owner work; otherwise stop and ask.
Run `node .Codex/skills/next-wp/scripts/ready.mjs` (add `--json` to parse). It lists items in
progress, ready, and blocked by unfinished dependencies. Then run
`python3 .Codex/okf/okf.py status | tail -1`: every item it names as ready to retire is
finished but still open, so retire it (step 5) before starting new work.

### 1. Select the batch

Prefer, in this order: (a) the earliest **in-progress** item in delivery order whose next
deliverable is unblocked; (b) **ready** items. Up to `maxAgents`, honouring:

- **no file overlap** — read each candidate's "Steps and checks" and the files it names; never run
  two deliverables that touch the same file. Shared seams (`schema/managed-api.v1.json`,
  `server/managed/app.mjs`, migrations, `src/spec/dialect/definitions.ts`) run **solo and last**;
- **owner-gated work is never faked** — Azure provisioning, corporate Entra registration, spending,
  production promotion, and anything needing live cloud evidence. Record the gate in the item's
  `log.md` via an edit (the hook validates it) and skip;
- **ask business decisions one at a time** (AskUserQuestion); do not re-ask settled ones in
  `docs/managed-platform-contract.md`.

If nothing is eligible, say what blocks it and stop.

### 2. Mark and plan

Set a selected `planned` item to `active` (edit `status`, bump `timestamp`; the pre-write hook
checks it). Create one task per deliverable. **One agent = one bounded deliverable that ends in a
commit**, not one whole item; an L item fans out into foundation-first, then disjoint files, then
the shared seam solo and last.

### 3. Pick each agent's model

`opus` for authorization, identity, policy, migrations, the managed boundary, contract changes
and anything security-sensitive; `sonnet` for well-specified implementation, tests following an
existing pattern, and prose; `haiku` for mechanical edits. Ambiguous → higher tier, then a
read-only reviewer. **Never auto-select `fable`**: ask the owner with the reason. Record each pick.

### 4. Dispatch in worktrees

Every agent runs with worktree isolation (fallback: `git worktree add .Codex/worktrees/DG-NN-x -b
wp/DG-NN-x`). Use the specialist agents where they fit (`platform-engineer`,
`dialect-engineer`, `experience-engineer`). Brief each agent exactly:

1. If you build on already-merged work, `git merge main --no-edit` first and confirm the files
   exist; otherwise stop and report "foundation missing".
2. Read `.Codex/AGENTS.md`, the applicable rules, the item spec and only the files named.
   Implement only your assigned files. Locate with `grep -n` first, then read only the range you
   need; never print whole files through the shell. Trim command output (`| tail -40`). Open a
   screenshot only when a check needs visual judgement.
3. Commit small, reviewable commits; report branch and HEAD SHA.
4. Run the focused tests, then `pnpm check`; managed storage work adds the database integration
   tests (`node scripts/test-managed-db.mjs`, needs Docker), image changes add
   `pnpm build:managed && pnpm image:managed && pnpm smoke:managed`, and UI work adds the affected
   browser flows from `docs/testing.md` in an isolated checkout.
5. Self-review against the item's checks. Do not mark anything done.
6. Report: branch + SHA, files, exact gate output, each check pass/fail, and what you could not
   verify.
7. Budget **150 tool calls** and 1 full gate run; count tool calls, not replies. At the cap:
   commit WIP, write `.Codex/handoff/<DG-NN>-<n>.md` (done, left, files, next step,
   unverified), report `needs-continuation`. A fresh agent continues from the handoff.

Every call re-sends the agent's whole context, so cost grows with call count, not with file
size. Past batches ran 600–900 calls per agent and peaked near 900k tokens of context
(`/repo-cleanup tokens`, 2026-10-10). If an agent reports at the cap, split the deliverable.

### 5. Validate, integrate, record

- Review the diff and **re-run the gates yourself**; check every item check and rule. Run
  `/code-review` (or the `security-review` skill for identity, policy, storage or export changes)
  over the diff. A finding sends the agent back with an itemized list; review the delta after
  every refine round. Round 1 may continue the same agent if it is well under its budget;
  otherwise, and from round 2, respawn from a handoff with the itemized list.
- **PASS** → merge into the working branch one branch at a time, remove the worktree, append a
  dated entry to the item's `log.md` (what landed, commit, gates).
- **Item complete** (every check met, gates green) → retire it in the same run:
  `python3 .Codex/okf/okf.py complete-roadmap --tag DG-NN --docu DC-NN --shipped "..." --no-task-board --docu-status current`
  and apply the stale-reference report it prints. Never set `done` by hand. Do not leave a
  finished item `active` waiting for the owner's word (owner decision 2026-10-11).
- **Only an owner or live step left** (live Azure or Entra evidence, the owner's own machine, a
  corporate approval) → that step does not hold the item open. Move it into DG-123 (pilot
  acceptance) or a new item, log the move in both, and retire the built part with the step
  named under `--gap`. Never claim the moved step as done.

### 6. Close out

Run `python3 .Codex/okf/okf.py status | tail -1` again: it must say `none`, or the summary
names why each listed item stays open. Summarize: deliverables integrated (branch/commit), items
retired, items still in refine, items blocked (dependency or owner gate, named). Lead with what
is unverified. Offer the next batch.

## Guardrails

- Never retire an item on partial work, mocks of cloud outcomes, or an agent's own "done".
- The main tree changes only through your validated merges; never two agents on one file.
- Never provision, deploy, push images, or contact production or corporate tenants.
- Never edit another repository; a needed library change is a flagged follow-up.
