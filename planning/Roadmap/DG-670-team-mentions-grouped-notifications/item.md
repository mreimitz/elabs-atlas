---
type: "Roadmap Item"
title: "Team mentions and grouped notifications"
description: "A comment can mention a team of up to 50 members, and the inbox folds several people doing the same thing into one row with their faces."
tags: ["roadmap", "DG-670"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
depends_on: ["DG-663", "DG-665"]
mcp: "in-item"
milestone: "R3-A"
---

# Team mentions and grouped notifications

## Goal

A comment can mention a team of up to 50 members, and the inbox folds several people doing the same thing into one row with their faces.

## Why it matters

Owner decision P8 of 2026-12-31: a team from the directory can be mentioned, up to 50 members. Today a comment mentions people and two fixed groups, administrators and owners (`comment_entries.mention_groups`). And ten people commenting on one asset make ten inbox rows.

## Milestones

- [ ] The mention picker (`src/comments/comment-composer.tsx`) lists the teams the writer may see, each with its member count. A team of at most 50 members can be chosen; a larger one is shown, cannot be chosen, and says why. A team whose members Atlas cannot list is not offered. Proof: walk step
- [ ] The server counts the members when the comment is sent and refuses a team of more than 50 with `team-too-large` and a sentence. Each member who may read the asset gets one mention notification; a member who may not is skipped and never revealed; a person mentioned by name and through a team gets one. Stored additively on the entry. Proof: database suite: 50 members notifies, 51 is refused, mixed access
- [ ] A team mention in a comment shows the team face of [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md); its card shows up to eight faces and the count. The two fixed groups stay as they are. Proof: walk step
- [ ] The picker's rows show the face and one line. Role and team appear once [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md) has landed, "out until" once [DG-667](/Roadmap/DG-667-status-active-or-out/item.md) has. Proof: walk step
- [ ] Grouped inbox rows: unread entries of one kind about one thread or one asset fold into one row with a face stack and "Kim, Dana and 2 others commented". Opening it, or marking it read, marks them all. Proof: database suite; walk step
- [ ] Over MCP: `comment` takes team mentions; the people search answers teams with their member count and whether they can be mentioned; `inbox` verb `list` answers grouped rows, with the people and the count, when asked through an argument, and is unchanged without it; rows in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP
- [ ] `docs/managed-platform-contract.md` is updated

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| Mention a team in a comment | the `comment` verbs with a team mention |
| See which teams can be mentioned | the people search |
| Read the inbox with grouped rows | `inbox` verb `list` with the grouping argument |

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): "Mention a person, a team or an assistant"; "Notifications, history and who wrote what".

## Scope

In: team mentions with the limit, grouped rows.

Out: mentioning an assistant, which leaves it a note and belongs to the assistants of [DG-660](/Roadmap/DG-660-live-documents/item.md); a limit an administrator can change; teams as assignees ([DG-669](/Roadmap/DG-669-comment-reactions-and-assignment/item.md) assigns to one person); "here now" in the picker ([DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md)).

**Size:** M: one to two weeks.

**Needs:** [DG-663](/Roadmap/DG-663-people-parts-contract/item.md), [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md).

**Needed by:** nothing.

## MCP

In this item, as the parity table says.

## Test / gate

`pnpm gate`; the database suites for comments, notifications and the inbox that the change reaches (`pnpm gate --db`); the walk steps for comments and the inbox, with `--only`.

## For the coding agent

- Build from this item, then the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); where they disagree, this item wins. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- How a team's members are listed is the contract's decision. Do not add a directory permission on your own (`docs/managed-identity.md`).
- Every rule is enforced on the server: the limit, and who is notified.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
