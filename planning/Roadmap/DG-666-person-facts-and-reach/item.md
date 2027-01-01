---
type: "Roadmap Item"
title: "Person facts: role, team, local time, account state"
description: "A card says who a person is: role and team, their local time, whether they are invited, suspended or gone, and it can open a message to them in the installation's chat product."
tags: ["roadmap", "DG-666"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
depends_on: ["DG-663", "DG-665"]
mcp: "in-item"
milestone: "R3-A"
---

# Person facts: role, team, local time, account state

## Goal

A card says who a person is: role and team, their local time, whether they are invited, suspended or gone, and it can open a message to them in the installation's chat product.

## Why it matters

Atlas holds an id, a name and an optional picture for a person ([status note](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), "What a person is"). The card of [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md) can say where a face is shown but not who the person is. Owner decision P4 of 2026-12-31 adds messaging from the card.

## Milestones

- [ ] One read answers the person view of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md) for a person the caller may already find through people search: title, team, time zone, account state, kind. A field Atlas does not know is absent, never guessed. Proof: database suite, including a person the caller may not find (`not-found`)
- [ ] Time zone: the browser reports its time zone name when a session starts and Atlas keeps it on the person's profile (a new column, additive to `subject_profiles`). Nothing else about where a person is gets stored. The card shows the person's local time when their zone differs from the reader's. Proof: database suite; walk step with two zones
- [ ] Title and team show on the card and in the mention picker's rows. With a directory account they are read-only, like the name; without one the person sets them in Settings, Profile. Proof: walk step
- [ ] Account state on the face: an invited person shows the invited face; a suspended or removed person the gone face, in access lists, comments, history and owner places. A gone person's card has no actions. Proof: database suite for the state; walk step in an access list
- [ ] No read per row: a surface that lists people does not ask for each of them. A card asks once per person and keeps the answer for the life of the page. Proof: walk network check: an explorer page with 50 rows makes no person read; opening one card makes one
- [ ] Message: an administrator sets one chat link template, with presets for Teams, Slack and mail (`deployment_settings`). With a template set, a person's card shows Message, a bare icon whose tooltip names the product; it opens the link, and Atlas sends nothing itself. The address is handed only to a reader who may already find that person. Without a template there is no Message. Proof: database suite for the setting; walk step
- [ ] A team in an access list shows the team face with its member count where Atlas can list the members; its card shows up to eight faces and the count. Proof: walk step
- [ ] Over MCP: `people` gains the person read with the same answer; row in `docs/managed-mcp.md`, contract version raised. The chat link template is an administrator setting; the contract records that it stays out of MCP with the `admin` family. Proof: database suite over MCP
- [ ] `docs/managed-platform-contract.md` and `docs/managed-data-handling.md` (the time zone is personal data) are updated

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| Open a person's card and see role, team, local time, account state | the `people` person read |
| Message a person | none: it is a link that opens another product |
| Set the chat link template (administrator) | excluded with the `admin` family |

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): "The card, for each kind of face" (role, team, local time), "Every state a face can be in" (invited, left, a team), "Mention a person, a team or an assistant".

## Scope

In: the facts, where they show, the message link.

Out: status ([DG-667](/Roadmap/DG-667-status-active-or-out/item.md)); the profile panel ([DG-671](/Roadmap/DG-671-profile-panel/item.md)); who is here now ([DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md)); a guest mark, which waits for sharing with people outside the organization; pronouns, name audio, custom fields and an organisation chart ([coverage review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), section 4).

**Size:** M: one to two weeks.

**Needs:** [DG-663](/Roadmap/DG-663-people-parts-contract/item.md), [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md).

**Needed by:** [DG-671](/Roadmap/DG-671-profile-panel/item.md).

## MCP

In this item, as the parity table says.

## Test / gate

`pnpm gate`; the database suites for profiles, people search and deployment settings that the change reaches (`pnpm gate --db`); the walk steps for the card and the access dialog, with `--only`.

## For the coding agent

- Build from this item, then the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); where they disagree, this item wins. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- The source of title and team is the contract's decision. Do not add a directory permission on your own: colleague profiles are never asked for at sign-in (`docs/managed-identity.md`, owner decision 2026-10-12).
- Every rule is enforced on the server: who may read a person, and who gets an address.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
