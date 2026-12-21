---
type: "Agent Command"
title: "Complete Roadmap Item"
description: "Retire a finished roadmap item: record what shipped in Docu and move the item to Roadmap/completed/."
tags: ["agent", "command", "roadmap", "documentation", "lifecycle", "okf"]
timestamp: "2026-08-20T00:00:00Z"
status: "active"
argument-hint: "[the DG-NN tag that has finished]"
---

Retire a finished roadmap item. This is the **only** sanctioned way to complete work.

Never mark an item done by hand. The pre-write hook rejects a `Roadmap Item` whose status is
`done` while it still sits directly under `Roadmap/` (PROFILE032), and it rejects an item under
`Roadmap/completed/` whose status is anything else (PROFILE035). Renaming a path to dodge the
check is itself a violation.

## Before running

The command refuses unless all of the following hold:

- the bundle validates clean;
- every step of the item (each tick box, in any section, outside fenced code) is finished, moved
  or dropped (owner decision 2026-12-21; checked before bundle validation, so the refusal lists
  each offending line with its number):
  - **finished**: ticked;
  - **moved**: the line says "moved to" and names a `DG-NN` that is not retired and has a tick-box
    line naming this item back (for example "(moved from DG-NN)"). This holds for a ticked moved
    line too, so rewording and ticking is no way around it. A ticked line may name an item retired
    since, as long as that item names it back;
  - **dropped**: the line says "dropped" and cites the owner decision with its date;
- the item's `mcp:` disposition is set and valid, and a `follow-up DG-NN` names an item that exists (checked before bundle validation, so the refusal names the disposition);
- the item's acceptance criteria are met and the root project's gates for it are green
  (`pnpm check` plus the item's own browser, security or cloud evidence);
- at least one existing `DC-NN` documentation subject is named, none of them superseded or
  archived, and none already recording this item.

Atlas keeps no task boards, so always pass `--no-task-board`. The waiver is written into the
item's `log.md`, not just printed, so the bundle carries the evidence. Cite the evidence (commit,
gate output, findings file) in `--shipped` or `--deviation`.

Create any missing documentation subject first with `/new-docu`.

A step only the owner or a live system can do goes to DG-456 (pilot acceptance): add its line
there with "(from DG-NN)", reword the step here to "moved to DG-456 (pilot acceptance)", and log
the move in both items. `pnpm planning:check` (PROFILE043) already fails on a moved line in an
open item whose target is missing or never names it back, so a broken move shows up before
retire time.

## Run

```text
python3 .claude/okf/okf.py complete-roadmap \
  --tag "DG-NN" \
  --docu "DC-NN" \
  --shipped "<one line: what the software now does>" \
  --deviation "<how the delivery differed from the plan>" \
  --gap "<what was deliberately left out>" \
  --code-path "src/<area>/" \
  --no-task-board \
  --docu-status current
```

Repeat `--docu`, `--deviation`, `--gap` and `--code-path` as needed. In one transaction the
command moves the item folder to `Roadmap/completed/`, sets its status to `done`, ticks the open
steps it accepted as moved or dropped (it never ticks unfinished work), writes a `### DG-NN` increment into each named
subject, appends to every affected log, regenerates the master roadmap and the indexes, and
validates. Any failure rolls the whole thing back.

## Afterwards

The command prints every reference outside the OKF bundle that still points at the old path —
for example in `docs/`, `PRODUCT.md`, `.claude/` or source comments. It never edits outside its
own root. Apply those edits yourself, then confirm:

```text
python3 .claude/okf/okf.py check-references --tag "DG-NN"
```

That must report no stale references before the work is finished.

## Recovery

The individual steps are atomic but the sequence is not, so a hard kill mid-run can leave a
partial state. Recover with `git checkout -- planning/` followed by `sync-indexes`. A crashed run
may also leave `planning/.tag-allocation.lock` behind; remove it only after confirming no other
run is in progress.
