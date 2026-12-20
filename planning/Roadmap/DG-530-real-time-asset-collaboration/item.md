---
type: "Roadmap Item"
title: "Real-time collaboration across Atlas assets"
description: "Let authorized people edit the same Atlas asset draft simultaneously through a shared collaboration service. Cover every editable managed asset kind, including Whiteboards, with the native editing operations of each kind."
tags: ["roadmap", "DG-530"]
timestamp: "2026-12-19T23:31:57Z"
status: "active"
mcp: "in-item"
---

# Real-time collaboration across Atlas assets

## Goal

Let authorized people edit the same Atlas asset draft simultaneously through a shared collaboration service. Cover every editable managed asset kind, including Whiteboards, with the native editing operations of each kind.

## Why it matters

Teams can work on the same draft without handing off the editor lock or losing concurrent changes. Consistent access, history and publishing rules make the experience predictable across Atlas.

## Scope

Use the managed kind registry as the coverage checklist and add Whiteboards when
their native editor is available. Cover editable drafts and the allowed operations
of each kind, including textual and structured editors, media descriptors and
authorized media replacements. Reuse the existing draft, permission and publication
boundaries. The [current lock and presence model](../completed/DG-204-draft-lock-presence/item.md)
is the starting point for per-kind rollout.

Milestone 2 starts only after the change stream runs in production (the event-time
step of [DG-339](../completed/DG-339-hosted-events-and-safety-nets/item.md)): the recommended
design fans edits out over it (owner decision 2026-12-20). Long offline editing is
out of scope: [DG-627](../DG-627-long-offline-editing-of/item.md) carries it.

The first Whiteboard release has its own single-editor acceptance criteria and can
ship independently. Workshop features such as timers, voting and breakout activities
require separate product scope.

## Milestones

- [x] Inventory the managed asset kinds and every editable surface. Define shared draft admission, presence, sync, conflict and publication rules. Compare synchronization approaches on a text-first editor and an object-based editor before choosing a shared contract.
- [ ] Add a governed collaboration service. Verify concurrent edits converge or surface a recoverable conflict, with authenticated reconnect, bounded retries, timely access revocation and attributable exact revision checkpoints. Keep existing proposal and approval protections.
- [ ] Roll out through kind-specific adapters for every editable asset kind. Test the same-draft journey with two authorized editors, a read-only participant and a revoked participant. Cover text and object edits, source media replacement where supported, and recovery from an interrupted session.
- [ ] Integrate existing MCP reads and writes with the same authorization, revision and concurrency rules. Prove browser and MCP edits respect active sessions and that client retries and reconnects neither lose nor duplicate edits.

## Acceptance

- Exercise two authorized editors on each supported managed kind using its normal
  edit route. Both clients converge on the shared draft after independent changes.
  Concurrent changes to the same target follow the documented conflict rules with
  a visible recovery path for displaced edits.
- Disconnect and reconnect one editor with pending changes, retry a committed edit,
  and revoke another participant's access during the same draft. Check final content
  and revision attribution, access enforcement, and absence of lost or duplicated
  operations. Run with a real browser and managed persistence.
- Save a checkpoint and reopen it through history. Verify that read-only and
  approved views continue to resolve according to existing policies and that
  publication uses the ordinary review and approval flow.
- Exercise existing MCP writes during an active draft. Any admitted edit uses the
  shared concurrency rules. Refused edits return a documented, recoverable result.
  Verify negotiated versions, retry behavior and managed contract coverage.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
