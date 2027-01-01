---
type: "Roadmap Item"
title: "Live documents: people and assistants in one draft"
description: "Two or more people and their assistants edit the same document draft at once, in the visual editor and in the source pane, and see each other; the one-editor lock is gone for documents."
tags: ["roadmap", "DG-660"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
depends_on: ["DG-654", "DG-659", "DG-664", "DG-665"]
mcp: "in-item"
milestone: "R2-C"
---

# Live documents: people and assistants in one draft

## Goal

Two or more people and their assistants edit the same document draft at once, in the visual editor and in the source pane, and see each other; the one-editor lock is gone for documents.

## Why it matters

Owner decision D15 of 2026-12-31: the first release makes one kind live completely, where people actually work. Today one person holds the draft, others ask to take over, and an assistant's write reloads the visual editor and moves the caret to the end. This item is phase 1 of the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 3.

## Milestones

[DG-659](/Roadmap/DG-659-live-editing-contract/item.md) splits these into work packages; this item stays their parent and is done when all of them are.

- [ ] The engine on the server, behind `ATLAS_LIVE_DRAFTS`, off by default: the live draft and its update log, the server as the only relay, one function through which every write that appends a revision goes (saves, MCP writes, restore, accepting a suggestion, imports), join and resume, updates, the stream with its fallback, presence through Redis, and heavy work off the request thread. Proof: the database suites the contract names
- [ ] Checkpoints are ordinary revisions with their contributors, people and assistants told apart; a checkpoint waits while the text is invalid and the document bar says so; the rule for everyone leaving while it is invalid holds. Proof: database suite, and the history walk step shows them folded as autosave sessions
- [ ] The source pane is live: other people's carets with names, and undo that removes only one's own typing. Proof: walk step
- [ ] The visual editor is live, as the verdict of [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md) says, with the paragraph a person is in shown first (D9). Proof: walk step, including two people in one paragraph
- [ ] What people see, built from the face, the stack, the card and the people list of [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md) and [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md) and drawn as in the [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): the states on the faces, the people list with its groups, the view levels All, Quiet and Off with the switch per person, one notice slot, follow (D14), "Show my cursor" (D13), the reconnecting and offline state. The editing banner is gone on documents. The control rules hold (`.claude/rules/ui-controls.md`). Proof: walk step in both themes
- [ ] Without sight or mouse: announcements follow the view level, the people list works by keyboard, and no name relies on colour. Proof: a keyboard-only pass in the walk
- [ ] Assistants over MCP: live reads with the participants, anchored edits, whole-text writes that merge or answer `conflict`, presence with states, pacing counted once for all replicas, the typing zone (D4), pause by anyone who may edit (D11), the asset's setting with suggest only (D12), notes, one undo for a batch, one audit row per batch. Proof: database suite over MCP, and a fresh assistant session with only MCP and the served skill that edits a document two people are typing in, recorded in the log
- [ ] Comments and suggestions move with the live text; a suggestion goes stale only when its own words change. Proof: database suite and walk step
- [ ] Who wrote what is recorded per range from the first live edit and shown on a selection. Proof: database suite; walk step
- [ ] Every kind declares its surfaces per view in the kind registry; a view that is not live yet stays one editor at a time and is read-only while others edit live (D16); a kind without the declaration fails `scripts/tests/managed-asset-kinds.test.mjs`. Proof: unit tests, and a walk step on a diagram while its source pane is live
- [ ] Folder rules (D21): the most an assistant may do, whether cursors may be shared, whether "who wrote what" is shown, and, if [DG-668](/Roadmap/DG-668-who-has-seen-an-asset/item.md) is retired by then, whether "Seen by" shows names (decision P6); inherited, enforced on the server, reachable over MCP. Proof: database suite
- [ ] Running it: a switch per kind and per tenant falls back to the lock without loss; counters for participants, delay, refused writes and ended epochs; the capacity statement, service targets and runbook entry from [DG-658](/Roadmap/DG-658-live-spike-load/item.md). Proof: integration test of the fallback; `docs/managed-runbooks.md`
- [ ] Proven at size on three replicas: the load check of [DG-658](/Roadmap/DG-658-live-spike-load/item.md) against the built feature, 100 people editing at once
- [ ] Documentation and contract: `docs/managed-platform-contract.md`, the rows in `docs/managed-mcp.md` with the contract version raised, the served skill's reference, release notes
- [ ] After two weeks of use, the lock counters of [DG-653](/Roadmap/DG-653-draft-lock-counters/item.md) are read again against the success target. Owner step

## Acceptance (pass/fail)

In the hosted browser proof, with real persistence and three replicas:

- Two editors in one document, one in the visual editor and one in the source pane, type at once, also in the same paragraph. Both end on the same text; nothing is lost or doubled.
- A reader sees checkpoints only. A person removed during the session loses the stream and every write within 5 s.
- One editor loses the connection with unsent changes and returns; a committed change is retried. The final text holds every change once.
- An assistant edits the same document over MCP while both people type. Its write into the paragraph a person is typing in is refused with `busy-range`; elsewhere it lands at once and both people see it without losing their caret.
- A person pauses the assistant; its next write is refused with `paused`. With the asset set to suggest only, its write arrives as a suggestion.
- A checkpoint is reopened through history with its contributors. Proposals, approvals and publication work as before.
- With the switch off, documents behave exactly as today.

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| Open a document others are editing and see who is where | the live read: text, sequence, participants |
| Type in a section | anchored edit by heading id, or a whole-text write |
| Suggest a change | a write in suggest mode |
| Pause an assistant; set how assistants write on this asset | the same two settings |
| Set a folder's rules | the folder rules read and write |
| See who wrote a range | the authorship read |
| Undo one's own work | undo of the assistant's own batch |

The names and arguments are fixed by [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

## Mockups

The [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html): choose Document in its kind menu; the "Show a moment" menu holds the people list, the levels and the notice. It does not yet show decisions D11 to D21; [DG-659](/Roadmap/DG-659-live-editing-contract/item.md) brings it up to date and links one picture per state here.

People are drawn as the [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows: faces and their states, the people list, the frame while following, the contributors of a version with their share, and the mark in the margin for who wrote what.

## Scope

In: documents, completely.

Out: every other kind ([DG-661](/Roadmap/DG-661-live-object-kinds/item.md), [DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md)); working offline for hours ([DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md)); chat, reactions, voting, timers and branches (not followed, [gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md), section 4); a WebSocket, unless the verdict of [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md) says so.

**Size:** L: more than two weeks; about 8 to 10 weeks by rough estimate. It is split by [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

**Needs:** [DG-659](/Roadmap/DG-659-live-editing-contract/item.md); [DG-654](/Roadmap/DG-654-redis-and-shared-limits/item.md) More than one app replica; [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md) and [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md) for the people parts.

**Needed by:** [DG-661](/Roadmap/DG-661-live-object-kinds/item.md), [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md).

## MCP

In this item, as the parity table says: tools or arguments, rows in `docs/managed-mcp.md`, the skill reference, the contract version raised.

## Test / gate

Per work package: `pnpm gate`, the database suites it reaches, its walk steps with `--only`. Once, at the end of the item: the documents walk with two editors, a reader, a removed person and an assistant, and the load check. Proof runs are the supervisor's, at night.

## For the coding agent

- Build from the contract of [DG-659](/Roadmap/DG-659-live-editing-contract/item.md), then this item. Where they disagree, this item wins. The [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html) shows behaviour and words, never code to copy.
- Words shown to people are part of the specification. Say "assistant", never "agent" or "bot", on screen.
- Every rule is enforced on the server. A browser check is a convenience, never the proof.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- The visual editor's engine is Atlas's own ([DG-158](/Roadmap/completed/DG-158-visual-document-editor-engine/item.md), done) and is later lifted into the component library ([DG-148](/Roadmap/DG-148-document-wysiwyg-editing/item.md)): keep the bridge behind the seam the spike named.
- Reuse what exists: the face, the stack, the card and the people list of [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md) and [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md), each person's ink (`src/comments/marks/ink.ts`), the document bar for the saved state (`AssetBar`), the stream machinery of `server/managed/table-live.mjs`, the merges, the suggestions ([DG-209](/Roadmap/completed/DG-209-comment-suggestions/item.md)).

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), [gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md), [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
