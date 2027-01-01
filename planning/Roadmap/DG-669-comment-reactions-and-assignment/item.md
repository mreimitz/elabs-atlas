---
type: "Roadmap Item"
title: "Comments: reactions and assignment"
description: "A person answers a comment with one of four reactions, and a comment can be given to one person, who finds it in What needs you."
tags: ["roadmap", "DG-669"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
depends_on: ["DG-663", "DG-665"]
mcp: "in-item"
milestone: "R3-A"
---

# Comments: reactions and assignment

## Goal

A person answers a comment with one of four reactions, and a comment can be given to one person, who finds it in "What needs you".

## Why it matters

Owner decisions of 2026-12-31: reactions and assigning a comment are part of the people parts (P4), with four fixed reactions (P7). Agreement costs a reply today, and an open comment belongs to nobody. Atlas has neither: no reaction is stored anywhere, and a thread has an author and participants but nobody it is for.

## Milestones

- [ ] Reactions: Agree, Disagree, Thanks, Looking into it, on one comment entry. A person gives each at most once per entry and can take it back. Stored additively beside `comment_entries`; a thread read carries, per kind, the count and up to 20 people. A reaction notifies nobody, unless the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md) says otherwise. Proof: database suite
- [ ] On screen: a reaction is a badge with a fill, an icon, the faces of who reacted and the count; one bare icon opens the four, each named in its tooltip; one's own reaction is told apart by its fill, not by a border. Proof: walk step in both themes
- [ ] Assignment: a thread can be for one person. Anyone who may comment on the asset may set, change or clear it. The person must be able to read the asset; otherwise the write is refused with a sentence that says so. A resolved thread keeps who it was for. Proof: database suite
- [ ] The person is notified (`comment-assigned`, a new event a person can switch off like the others in `notification_settings`) and finds the thread in "What needs you" (`server/managed/home-needs-services.mjs`) until it is resolved or given to someone else. Proof: database suite; the `inbox` verb `needs`
- [ ] On screen: a badge "For Kim" on the thread; Assign in a person's card where the place is a comment, and in the thread's menu, with one icon and one name; a filter for the threads that are for me, beside the Mentions filter of the comments panel. Proof: walk step
- [ ] Over MCP: `comment` gains the verbs to react, take a reaction back and assign; the thread list takes a filter for the person a thread is for; rows in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP
- [ ] Reactions and the assignee stay on the platform like comments: never in an export. A removed person's reactions go with them, and a thread for a removed person shows the gone face. Proof: database suite
- [ ] `docs/managed-platform-contract.md` and `docs/managed-data-handling.md` are updated

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| React to a comment, take it back | the `comment` reaction verbs |
| Give a comment to a person, change or clear it | the `comment` assign verb |
| See the comments that are for me | the thread list with the filter; `inbox` verb `needs` |

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): "A comment: assigned, reacted to, being answered".

## Scope

In: the four reactions, assignment to one person.

Out: any other reaction or an emoji picker; assignment to a team or to several people; due dates; "is replying" ([DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md)); team mentions and grouped inbox rows ([DG-670](/Roadmap/DG-670-team-mentions-grouped-notifications/item.md)).

**Size:** M: one to two weeks.

**Needs:** [DG-663](/Roadmap/DG-663-people-parts-contract/item.md), [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md).

**Needed by:** nothing.

## MCP

In this item, as the parity table says.

## Test / gate

`pnpm gate`; the database suites for comments, notifications and Home that the change reaches (`pnpm gate --db`); the walk step for comments, with `--only`.

## For the coding agent

- Build from this item, then the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); where they disagree, this item wins. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- Extend the `notification_settings` check in a new migration; rename nothing that exists.
- Every rule is enforced on the server: who may assign, and that the person can read the asset.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
