# Doc reorganisation playbook

Load when `DOC.registry-integrity`, `DOC.orphan-docs` and `DOC.stale-promises` cluster in the same
folder — a plans tree, a roadmap, a decision log, an issue ledger. That cluster is not a list of
edits. It is one structural change, and the order it happens in decides whether the repo is better
or merely different afterwards.

## What this playbook is for

A work-tracking tree decays in a specific way: records accumulate faster than the conventions that
govern them, so every writer invents a slightly different format, the index stops keeping up, and
finished work stays in the same folder as live work until nobody can tell which is which. Nothing
is broken. Everything is slightly wrong, and the cost lands on whoever reads it next.

**You propose this sequence. You do not perform it end to end on your own initiative.** Moves,
renames and archival are the owner's call — see step 3. Everything below is written as a proposal
you hand over, or execute step by step with the owner watching.

## Two rules that hold across every step

- **The repo's own gate is green after every step.** Not at the end. Each step is its own commit,
  and a step that cannot be committed green is too big — split it.
- **Append-only records stay append-only.** A changelog, a decision log, an incident log: their
  value is that nobody rewrote history in them. Reorganising the *tree* they live in is fine.
  Editing an entry in place is not, and "tidying" one is a data loss dressed as hygiene.

## The eight steps, in order

### 1. Write the conventions ruleset FIRST, as its own change
Before a single file moves, write down what a record looks like: id format, required fields, status
vocabulary, where the index lives, what "done" means, when something gets archived. One file, one
commit, nothing else in it.

Doing this first is the whole playbook in miniature. Every later step is an application of the
ruleset, so the ruleset is what makes the later diffs reviewable — without it, a reviewer has to
reconstruct the intent from the moves. And the ruleset is the thing that keeps the tree from
decaying again after you are gone.

Write it against what the repo already mostly does. A convention that contradicts 80 % of existing
records is a migration, not a convention.

### 2. Unify record formats AND teach the consuming tooling in the SAME change
If a status field moves from prose into a `Status:` line, then every script, template, dashboard or
skill that reads status changes in that same commit. A format change that lands ahead of its readers
produces a window where the tooling reports confidently wrong answers — worse than no tooling.

If you cannot change a consumer (it lives in another repo), the format change is blocked on a
handoff, and the handoff goes in the report. It does not proceed anyway.

### 3. Encode lifecycle in the tree, and archive rather than delete
Live records and finished records belong in different folders — `active/` and `done/`, or
`open/` and `archive/`, whatever the ruleset named. Superseded records move to the archive with a
line saying what superseded them.

**Archive, never delete.** A finished record is the evidence for why the current design is the way
it is, and the cost of keeping it is a folder nobody opens. The cost of deleting it is the next
person re-deriving a decision from scratch.

**Moves are proposed, not performed.** List the moves with their destinations and the reason for
each, and let the owner approve the set. This is the step where an agent acting alone does the most
damage, because a move is invisible in a diff summary and expensive to review after the fact.

### 4. A move and its reference repair are ONE commit
Never rename in one commit and fix the citations in the next. Between the two, every link in the
repo is broken, and if the second commit is delayed, forgotten, or partially applied, the breakage
is now permanent and untraceable.

The expensive case is an id that gains a prefix — `WP-3` becoming `D-WP-3`. Every citation
repo-wide has to be qualified, including the ones in prose, in code comments, in commit-message
templates and in the skill or tooling files that match on the id. **Grep the old form until it
returns nothing**, and do that before the commit, not after.

If the repair is genuinely too large for one commit, the move is too large. Split by id family, not
by "move now, fix later".

### 5. Add or repair the index
Now that ids and locations are stable, the index can be written once instead of maintained through
three shapes. One index per registry, in the position the ruleset named, listing every record with
its id, title and status.

An index that is a table beats one that is a list, for one measurable reason: a table has a status
column, so drift between the index and the body becomes visible to a reader scanning the file, and
to `doc-hygiene.mjs`'s registry signal.

If the bodies live in sibling files rather than in the index file, say so in the index. That is a
legitimate shape, and the detector cannot tell it apart from a missing index without the sentence.

### 6. Repair the registry itself
Duplicates, unindexed bodies, indexed-but-missing bodies, status drift — now, with the ruleset
written and the tree stable.

- **Merging duplicate sections keeps BOTH evidence trails.** The second section exists because
  somebody wrote it without seeing the first; whatever it records is not in the first one. Merge
  the content, keep both sets of dates and links, and never resolve a merge by picking the longer
  one.
- **"The body wins" needs corroboration from a second record.** When index and body disagree about
  status, the body is *usually* fresher, but usually is not evidence. Find a second source — a
  commit, a linked PR, a later record referencing it — before you write either value down. If
  there is no second source, the finding stays a finding and the owner decides.

### 7. Name ONE normative source per duplicated topic
Where two documents state the same rule, one of them becomes normative and the other links to it.
Say which, in both files.

**The exception is deliberate and matters:** a copy that exists so the rule is enforced *in the
context where it is violated* stays inline. A warning inside the file it protects is doing a
different job from the same warning in a reference nobody opens under time pressure. When you keep
such a copy, say in the file that it is a deliberate duplicate of the normative source, so the next
cleanup does not undo the decision.

### 8. Link the orphans instead of deleting them
Every island from `DOC.orphan-docs` gets one of three outcomes: linked from the new index, moved to
the archive with a link from there, or — only with the owner explicitly saying so — deleted.

Unlinked is not stale. The overwhelmingly common cause of an island is that the index was never
updated, not that the document is worthless. A document that was worth writing and is now
unreachable is a *link* defect.

## The before/after metric

Run docs mode before step 1 and after step 8, and report both:

```
node .claude/skills/repo-cleanup/scripts/doc-hygiene.mjs
```

Compare `registryDefects`, `stalePromises` and `orphanDocs.islands`. Two honesty rules about that
comparison: the counts moving is not by itself proof the tree reads better, and any count that got
*worse* goes in the report at the top, not omitted because the overall direction is good.

The stale-promise count is the one that should barely move. It is a reading list, not a defect
list, and a reorganisation that "fixed" thirty of them probably deleted thirty sentences somebody
needed.
