---
type: "Roadmap Item"
title: "Reuse baseline: two measurements before the first slice"
description: "Two read-only measurements on the hosted installation say how thin the reuse graph is, what today's reuse rate is, whether an edge can point at a copy, and whether matching by words is good enough to ask assistants with."
tags: ["roadmap", "DG-684"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
milestone: "R1-C"
mcp: "n/a: measurements and a decision; it adds no hosted capability"
---
# Reuse baseline: two measurements before the first slice

## Goal

Two read-only measurements on the hosted installation say how thin the reuse graph is, what today's reuse rate is, whether an edge can point at a copy, and whether matching by words is good enough to ask assistants with.

## Why it matters

Every later item of governed reuse sets a threshold or a promise that these figures decide. Without them the first slice is built on a guess.

## Milestones

- [ ] **Measurement 1 is run.** Someone with read access to the hosted database runs `lineage-baseline.sql` as a read-only role, off-peak. The JSON holds counts only and is filed as an output of RS-53 with the date and the PostgreSQL version. Proof: the filed output
- [ ] **Measurement 2 is run.** The same for `match-existing.sql`. Result sets 1 and 3 (counts, timings) are filed. Result set 2 (forty pairs of titles) stays inside the installation; the owner or a person he names marks each pair "the same thing" or "not". Proof: the filed counts and, per bucket, how many of ten were right
- [ ] **Edge identity is settled.** A database test proposes a copy back to its origin, approves it and reads Used in for the origin. Beside it stands the count `publications_whose_revision_is_in_another_asset` of measurement 1. Proof: the new suite file, and one sentence: edges point at the published asset, or they do not and [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) fixes it first
- [ ] **The thresholds are written down.** In [DG-687](/Roadmap/DG-687-already-in-atlas/item.md): which buckets count as a strong match; whether assistants are asked (yes if at least eight of ten pairs in buckets a and b are the same thing, else they get the offer without the question); the time one lookup takes. In [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md): how large a hub is and how deep the graph. Proof: a dated edit of both items
- [ ] **The lookup cost has an answer.** If one title lookup averages more than 30 ms, a finding names the index that would fix it. Proof: the finding, or "not needed" with the figure

## Scope

In: running the two scripts, judging the pairs, the edge test, the thresholds. Out: any change to the product; the larger generated-data spikes of the [performance design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-performance-design.md) (they belong to the items that need them).

**Size:** S: two to three days of work, plus the wait for someone to run the scripts.

**Needs:** nothing. It can start now. Milestones 1 and 2 need a person with read access to the hosted database; that is an owner step.

**Needed by:** [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md), [DG-687](/Roadmap/DG-687-already-in-atlas/item.md), [DG-692](/Roadmap/DG-692-reuse-rate/item.md).

## The scripts

[lineage-baseline.sql](/Research/RS-53-governed-reuse-trust-reuse/outputs/spikes/lineage-baseline.sql) and [match-existing.sql](/Research/RS-53-governed-reuse-trust-reuse/outputs/spikes/match-existing.sql). Both are read-only, create nothing and end with a rollback. They ran on the schema of all 180 migrations with 300 synthetic assets on PostgreSQL 16. They have not run on real data, on the hosted PostgreSQL version, or as the installation's read-only role. A first run may need a fix; fix the script in place and say so in the filed output.

```text
psql "$DATABASE_URL" -X -At -f lineage-baseline.sql > baseline.json
psql "$DATABASE_URL" -X -f match-existing.sql > match.txt
```

## MCP

None: nothing hosted changes.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-lineage-edge-identity.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`). The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Do not connect to the hosted database yourself. Prepare, hand the two commands to the owner, and work on the edge test meanwhile.
- `match-existing.sql` prints titles in result set 2. Never file, paste or summarize that part outside the installation.
- The edge question is described in the [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md), section 1.3, row N2, with the code places.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (sections 1 and 6), [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md), [performance design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-performance-design.md) (section 1.3)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
