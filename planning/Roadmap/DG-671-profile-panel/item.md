---
type: "Roadmap Item"
title: "Profile panel"
description: "From a person's card one step opens a panel with what you share with them and what they did lately."
tags: ["roadmap", "DG-671"]
timestamp: "2026-12-31T17:02:08Z"
status: "planned"
milestone: "R3-A"
depends_on: ["DG-666"]
mcp: "in-item"
---

# Profile panel

## Goal

From a person's card one step opens a panel with what you share with them and what they did lately.

## Why it matters

Owner decision P4 of 2026-12-31. Nobody can find a colleague's work in Atlas starting from the colleague: the card ends at a name, and search starts from an asset.

## Milestones

- [ ] Profile, a bare icon in a person's card, opens a panel at the right edge over the page: the face at 64 px, name, role and team, status and local time. Escape closes it and focus returns to the face. Proof: walk step, including the keyboard
- [ ] "Shared between you": the assets both may read that either of you owns or edited, the ten most recent. Proof: database suite with mixed access
- [ ] "Lately": the person's activity, cut to what the reader may read, the ten most recent. Proof: database suite with mixed access
- [ ] Both reads are checked on the server row by row. An asset the reader may not read never appears and is never counted. Proof: database suite: a reader with no shared asset gets empty lists and no totals
- [ ] Both reads are bounded: indexed, ten rows, paged; neither walks every asset of the installation. Proof: the database suite asserts the cap; the builder records the query plans on a large fixture in the item's log
- [ ] The person's assistants show once [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md) has landed, and only those that worked in an asset the reader may read; without it the section is absent. Proof: unit test for the absent section
- [ ] One's own profile is edited in Settings, Profile, as today; one's own panel links there. Proof: walk step
- [ ] Over MCP: `people` gains both reads with the same answers and the same checks; rows in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP
- [ ] `docs/managed-platform-contract.md` is updated

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| See what I share with a person | the `people` read for shared assets |
| See what a person did lately | the `people` read for activity |

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): open any person's card and press the profile icon.

## Scope

In: the panel and its two reads.

Out: a profile page of its own, a people directory, an organisation chart, contact details beyond the message link of [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md).

**Size:** M: one to two weeks.

**Needs:** [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md).

**Needed by:** nothing.

## MCP

In this item, as the parity table says.

## Test / gate

`pnpm gate`; the database suites for activity and access that the change reaches (`pnpm gate --db`); the walk step for the card and the panel, with `--only`.

## For the coding agent

- Build from this item, then the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); where they disagree, this item wins. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- Every rule is enforced on the server. The panel must not become a way to learn that an asset exists.
- Reuse the activity read that exists (`server/managed/routes/stats.mjs`) before writing a new one.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
