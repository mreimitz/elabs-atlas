---
type: "Roadmap Item"
title: "Hosted events for the rest and read safety nets retired"
description: "Comments, design state, catalog revision and inbox changes have their own event types and reader rules and reach open pages over the change stream; each withheld type (folder.policy.changed, publication.created, access.revoked, release.available) gets a rule the owner has accepted before it is delivered; the examine budget and the navigation re-read on route change become fallbacks; DG-62's load test runs on the new path and the statement budgets become contract."
tags: ["roadmap", "DG-339"]
timestamp: "2026-11-12T22:29:13Z"
status: "active"
depends_on: ["DG-338"]
effort: "M (3 days)"
priority: "P2"
mcp: "n/a: browser event stream and read internals, listed as an MCP exclusion in DG-330"
---

# Hosted events for the rest and read safety nets retired

## Goal

Comments, design state, catalog revision and inbox changes have their own event types and reader rules and reach open pages over the change stream; each withheld type (folder.policy.changed, publication.created, access.revoked, release.available) gets a rule the owner has accepted before it is delivered; the examine budget and the navigation re-read on route change become fallbacks; DG-62's load test runs on the new path and the statement budgets become contract.

## Why it matters

Stage 2 leaves four pollers on a 30 s cadence and four event types withheld because no reader rule exists for them (docs/managed-policy.md). Finishing the push model removes the last periodic reads and lets the read budgets be fixed as contract instead of proposals. Stage 3 of the concept the owner approved on 2026-11-08.

## Milestones

- [x] Event types: comment, design-state, catalog-revision and inbox-relevant publication events are emitted by their services through the outbox (a migration widens the event_outbox type check), each with a reader rule in docs/managed-policy.md and the contract, stating per type the known gap that events are evaluated against current access rather than event-time access. Check: emitter tests; listVisible tests per type.
- [x] Event time: the outbox records each event's effective time so a reader is shown only events after their access began; the change stream's production switch (ATLAS_EVENT_STREAM_ENABLED) turns on only after this lands and is reviewed (owner decision 2026-11-12). Check: a DB test that a newly granted reader receives no event from before the grant, by stream and by resume ID.
- [x] Event-time refinements (review of the event-time step, 2026-11-12): a sign-in or sign-out marks only that person instead of moving every reader's fence (a transaction-local setting read by the epoch trigger, which touches the epoch path and needs the owner; owner decision 2026-11-12: left as is, closed without building); access marks are pruned below the oldest presentable position (resume IDs live at most 15 minutes), keeping the newest tenant-wide mark and each person's newest; the session recheck returns the actor built from the row it stored, so overlapping rechecks cannot widen access without a mark. Check: DB tests for each, and a measured live-notice drop rate under sign-in traffic.
- [x] Withheld types: folder.policy.changed, access.revoked and release.available get a payload-free rule only after the owner has accepted what each signal reveals (one question per type, recorded in the item's log); publication.created is ruled for the publication's readers. Check: negative tests that a type without a rule never reaches any actor.
- [ ] Pollers retired: the 30 s pollers of stage 2 become stream-driven with a 60 s fallback; the examine budget and the route-change re-read remain as fallbacks only. Check: an idle page issues no periodic API reads while the stream is up (browser proof network assertion).
- [ ] Budgets as contract: the stage-0 targets are written into docs/managed-platform-contract.md as route budgets; DG-62's load test with ten concurrent sessions runs on the new path and its results are recorded. Check: the harness ceilings equal the contract values; the DG-62 acceptance evidence is recorded in the run log.

## Linked research

- [RS-28](/Research/RS-28-hosted-read-path-concept/topic.md)
