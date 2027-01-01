---
type: "Roadmap Item"
title: "Presence beyond the open asset"
description: "The tree, cards, the mention picker and comment threads show who is in an asset now and who is writing a reply."
tags: ["roadmap", "DG-672"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
depends_on: ["DG-660", "DG-663", "DG-665"]
mcp: "in-item"
milestone: "R2-C"
---

# Presence beyond the open asset

## Goal

The tree, cards, the mention picker and comment threads show who is in an asset now and who is writing a reply.

## Why it matters

Presence lives in one place today, the tab strip of the open asset ([status note](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), finding 9). Nobody sees where colleagues are working before opening an asset, and two people answer the same comment at once. Live documents ([DG-660](/Roadmap/DG-660-live-documents/item.md)) bring the presence channel; this item carries it to the other surfaces.

## Milestones

- [ ] A read of who is in which asset now, for the assets of one folder view that the caller may read: per asset the editors first, then the readers, at most five faces and a count. One subscription per open folder view, never one per asset. Proof: database suite; an integration test on three replicas
- [ ] Rows in the tree and cards in the explorer show the face stack of [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md), as in the prototype. Proof: walk step with two browsers
- [ ] The mention picker's rows and a team's card say who is here now. Proof: walk step
- [ ] "Is replying": while a person writes a reply in a thread, the others in the asset see it in that thread. The mark is never stored and ends shortly after the last keystroke or when the reply is sent; the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md) fixes the time. Proof: walk step with two browsers
- [ ] A person's choices hold here too: with the view level Off the reader sees no presence of others; "Show my cursor" off does not remove a person's face (D13); the folder rules of [DG-660](/Roadmap/DG-660-live-documents/item.md) apply. Proof: database suite; walk step
- [ ] At size (D19, about 500 people online): an update about an asset goes only to the folder views that show it. The load check of [DG-658](/Roadmap/DG-658-live-spike-load/item.md) is extended with 500 people who each watch one folder view, against the capacity statement of that item. Proof: the load check, run by the supervisor
- [ ] Over MCP: `people` gains the presence read for a folder; an assistant appears in it with its person; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP
- [ ] `docs/managed-platform-contract.md`, and `docs/managed-runbooks.md` for the counters an operator reads

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| See who is in the assets of a folder | the `people` presence read |
| See that someone is writing a reply | none: it is a mark of a few seconds for people looking at the thread |

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): "Everywhere else a person is named" (the tree and a card); "Mention a person, a team or an assistant"; the comment in the first picture ("Kim is replying").

## Scope

In: presence in the tree, on cards, in the picker and in a thread.

Out: presence in the open asset and the states on its faces ([DG-660](/Roadmap/DG-660-live-documents/item.md)); presence in search results and on Home; a map of where everyone is.

**Size:** M: one to two weeks.

**Needs:** [DG-660](/Roadmap/DG-660-live-documents/item.md) for the presence channel; [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md); [DG-663](/Roadmap/DG-663-people-parts-contract/item.md).

**Needed by:** nothing.

## MCP

In this item, as the parity table says.

## Test / gate

`pnpm gate`; the database suites for presence that the change reaches (`pnpm gate --db`); the walk steps for the explorer and comments with two browsers, with `--only`; the load check once, at the end. Proof runs are the supervisor's, at night.

## For the coding agent

- Build from this item, then the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); where they disagree, this item wins. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- Presence goes through the channel of [DG-660](/Roadmap/DG-660-live-documents/item.md) and Redis ([DG-654](/Roadmap/DG-654-redis-and-shared-limits/item.md)). Do not read `asset_presence` in a loop and do not open a stream per asset.
- Every rule is enforced on the server: a reader never receives presence for an asset they may not read.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
- [Live-editing delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
