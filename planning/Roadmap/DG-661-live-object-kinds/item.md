---
type: "Roadmap Item"
title: "Live editing for diagrams, charts, stories and whiteboards"
description: "Diagrams and components, charts, stories and whiteboards become live, each completely: canvas, inspector and source pane together, for people and assistants."
tags: ["roadmap", "DG-661"]
timestamp: "2026-12-31T15:20:26Z"
status: "planned"
milestone: "R2-C"
depends_on: ["DG-164", "DG-660"]
mcp: "in-item"
---

# Live editing for diagrams, charts, stories and whiteboards

## Goal

Diagrams and components, charts, stories and whiteboards become live, each completely: canvas, inspector and source pane together, for people and assistants.

## Why it matters

After documents, these are the kinds people build together. A kind is released only when all its views are live (owner decision D16), so nobody meets two rules in one asset. This item is phase 2 of the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 3.

## Milestones

[DG-659](/Roadmap/DG-659-live-editing-contract/item.md) splits these into work packages, one or more per kind; this item stays their parent.

- [ ] The commands route: an edit to an object is a command the server runs in order on the live text, with the executors MCP already uses. Two people who change the same object: the later change wins and the other person gets "Changed by X" with a way to put theirs back (D10: object edits only). New objects get their ids from the server. A command made while cut off is replayed only if its object has not changed since. Proof: database suite
- [ ] Diagrams and components: canvas, inspector and source pane live together. Proof: walk step with two editors, a reader, a removed person and an assistant
- [ ] Charts: drawing, data and inspector, and the source pane. Proof: the same walk step for charts
- [ ] Stories: the Story page (routes, scenes, inspector), Slides (boxes and slide text) and the source pane. Proof: the same walk step for stories
- [ ] Whiteboards: the board. Proof: the same walk step for whiteboards, and the load check with a 2 MB board
- [ ] On objects, the view levels behave as the prototype shows: outline and name on a held object, pointers and live moves at All; a thin outline at Quiet; nothing at Off. Follow works on a canvas
- [ ] Each kind leaves the list of locked views when its last view is live, and only then is its switch turned on
- [ ] Assistants: the existing operations of each kind keep their names and run in the same order as people's edits; rows in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP per kind

## Acceptance (pass/fail)

For each kind, in the hosted browser proof on three replicas: two editors change different objects and both changes stay; they change the same object, the later one wins and the other person can put theirs back; one editor works on the canvas while the other types in the source pane, and both end on the same text; an assistant's operation lands while both work; a removed person is out within 5 s.

## Mockups

The [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html): Diagram, Whiteboard, Chart and Story in its kind menu, with the Story, Slides and Source views of a story.

## Scope

In: the four kinds, each completely.

Out: the field pages and the remaining kinds ([DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md)); workshop tools such as voting and timers.

**Size:** L: more than two weeks; about 5 to 6 weeks by rough estimate. It is split by [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

**Needs:** [DG-660](/Roadmap/DG-660-live-documents/item.md) Live documents, for the engine and the shared screens. Owner decision D17: live work on a view starts once that editor's own item has landed. For the diagram canvas that is [DG-164](/Roadmap/DG-164-diagram-tool-set-for/item.md). For the whiteboard it is [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md), which decides the editor foundation, and the editing items of the [whiteboards plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md); the whiteboard package therefore comes last, and the others do not wait for it.

**Needed by:** [DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md).

## MCP

In this item, per kind.

## Test / gate

Per work package: `pnpm gate`, the database suites it reaches, its walk step with `--only`. Once per kind at its end: the kind's walk step and the load check.

## For the coding agent

- Build from the contract of [DG-659](/Roadmap/DG-659-live-editing-contract/item.md), then this item. Where they disagree, this item wins. The [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html) shows behaviour and words, never code to copy.
- Words shown to people are part of the specification. Say "assistant", never "agent" or "bot", on screen.
- Every rule is enforced on the server. A browser check is a convenience, never the proof.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- The suggested order is diagram and component, chart, story, whiteboard. It is a proposal; the owner has not been asked.
- A canvas must never write the whole text when one object changed: send the command.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md) sections 3.2 and 4, [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html)
- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
