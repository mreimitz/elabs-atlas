---
type: "Roadmap Item"
title: "Status: Active or Out"
description: "A person sets themselves Out, with an optional return date, and everyone sees it on their face; Active is the rest."
tags: ["roadmap", "DG-667"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
depends_on: ["DG-663", "DG-665"]
mcp: "in-item"
milestone: "R3-A"
---

# Status: Active or Out

## Goal

A person sets themselves Out, with an optional return date, and everyone sees it on their face; Active is the rest.

## Why it matters

Owner decision P1 of 2026-12-31: a person sets Active or Out and nothing else. Editing, idle and away are detected and arrive with live editing. Nobody can see today that a colleague is away until Monday before mentioning them or giving them a comment.

## Milestones

- [ ] Stored per person: active, or out with an optional return date (as answered in [DG-663](/Roadmap/DG-663-people-parts-contract/item.md)). A return date that has passed reads as active; no job is needed. Proof: database suite
- [ ] Set in one place: the menu that opens from the signed-in person's face in the sidebar footer gains a switch with two positions, Active and Out, and the date. Nothing else sets it. Proof: walk step
- [ ] Shown: every face of the person from 20 px up carries the Out badge and is greyed; the card's first line says "Out until" and the date; the mention picker, the access list and the people list say it beside the name. Proof: walk step in both themes
- [ ] No request per face: the browser reads the people who are out once, keeps the list for the page and refreshes it from the event stream. Proof: walk network check on a page with 50 faces
- [ ] Out changes nothing else: access, notifications and sessions stay as they are. Proof: database suite
- [ ] Over MCP: read a person's status with the person read; set one's own with `people` (an assistant acting for its person may, if the owner said yes in [DG-663](/Roadmap/DG-663-people-parts-contract/item.md)); row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP
- [ ] `docs/managed-platform-contract.md` and `docs/managed-data-handling.md`: the status is personal data and goes when the person is erased

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| See that a person is out and until when | the `people` person read |
| Set oneself Active or Out | the `people` status write |

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): click the face at the bottom left; "Every state a face can be in" (out); "The card, for each kind of face" (Bea, You).

## Scope

In: the status, its one control, where it shows.

Out: do not disturb, a status text, status from a calendar or a chat product ([coverage review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), sections 4 and 6); the detected states ([DG-660](/Roadmap/DG-660-live-documents/item.md), [DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md)); "Show my cursor" ([DG-660](/Roadmap/DG-660-live-documents/item.md)) and "Show my views" ([DG-668](/Roadmap/DG-668-who-has-seen-an-asset/item.md)), which sit in the same menu.

**Size:** S: under one week.

**Needs:** [DG-663](/Roadmap/DG-663-people-parts-contract/item.md), [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md).

**Needed by:** nothing.

## MCP

In this item, as the parity table says.

## Test / gate

`pnpm gate`; the database suite for profiles (`pnpm gate --db`); the walk step for the sidebar footer menu and one card, with `--only`.

## For the coding agent

- Build from this item, then the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); where they disagree, this item wins. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- The control joins the menu that exists; it is not a second menu and not a second entry to the same action.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
