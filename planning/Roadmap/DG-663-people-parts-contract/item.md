---
type: "Roadmap Item"
title: "People parts: contract and design target"
description: "Every people part that needs the server has a contract an implementer builds from, and the Ink prototype is the design target with a picture for every state."
tags: ["roadmap", "DG-663"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
mcp: "n/a: planning and design target only; each build item carries its own MCP part"
milestone: "R2-A"
---

# People parts: contract and design target

## Goal

Every people part that needs the server has a contract an implementer builds from, and the Ink prototype is the design target with a picture for every state.

## Why it matters

Atlas holds an id, a name and an optional picture for a person ([status note](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md)). Status, "Seen by", reactions, assignment, team mentions, person facts and the profile each add stored facts, operations and MCP verbs. Fixed once, six build items share one person view and one set of names. This item also puts to the owner the points that have only a proposal so far.

## Milestones

- [ ] The person view, a Research Output in RS-17: id, name, picture, ink and hand, kind (person, assistant, team), title, team, time zone, account state (active, invited, suspended, removed) and status (active, or out with an optional return date). For each field: where it comes from, who may read it, and which reads carry it. Title and team have three possible sources, the SCIM attributes Atlas already stores, the directory, and the person's own profile; the owner decision of 2026-10-12 that colleague profiles are never asked for at sign-in (`docs/managed-identity.md`) stays in force. Proof: a schema with fixtures and a check that runs the fixtures against the schema
- [ ] The operations, each with its request, its answer and every refusal: status read and set; the personal switch "Show my views"; the "Seen by" read (per version, the `user` channel only, a person who switched off is counted and never named, P5); the installation switch and the name of the folder rule that joins later (P6); the four reactions (P7); assignment; a team mention with its limit of 50 members and how members are counted (P8); grouped inbox rows; the two profile reads; the chat link template. Proof: a fixture for every answer and every refusal
- [ ] The MCP surface: verb names and arguments, and an "In the UI / Over MCP" table for each of [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md) to [DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md) (owner rule: an assistant can do over MCP everything a person can do in the UI). It says whether the exclusion of the profile routes (owner, 2026-11-12) still stands for name and picture. Proof: the tables
- [ ] The data model: additive tables and migrations; what the personal switch changes (what is shown, never what is stored); from when names are shown for an installation; how a person's view rows, reactions, assignments and status are exported and erased (`docs/managed-data-handling.md`). Proof: the plan checked against migrations `040-comments.sql`, `041-asset-views.sql` and `045-comment-notifications.sql`
- [ ] The owner is asked, as questions with options and a recommendation: Out's return date (proposed: optional); the chat link template (proposed: one template an administrator sets, with presets for Teams, Slack and mail); names in "Seen by" only for views made after names were first switched on (proposed: yes); who appears under "not yet" (proposed: only people named one by one in the access list or asked to review, at most 20); whether an assistant may set its person Out (proposed: yes, by the parity rule); an off switch per person for the announcements of who enters and leaves (proposed: yes). Answers are recorded in the [coverage review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), section 6. Owner step
- [ ] One picture per part and state, light and dark, taken from the [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) and linked from each build item
- [ ] The build items are checked against the contract, re-cut where one is larger than one worktree, and the [delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md) is updated

## Scope

In: the contract, its fixtures, the owner's answers, the pictures.

Out: any code under `src/` or `server/`; any change to `docs/` (a contract page changes when the build item that implements it lands). [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md) and [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md) do not wait for this item: they need no server change and are specified in full in their own text.

**Size:** M: one to two weeks.

**Needs:** nothing. It can start now.

**Needed by:** [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md), [DG-667](/Roadmap/DG-667-status-active-or-out/item.md), [DG-668](/Roadmap/DG-668-who-has-seen-an-asset/item.md), [DG-669](/Roadmap/DG-669-comment-reactions-and-assignment/item.md), [DG-670](/Roadmap/DG-670-team-mentions-grouped-notifications/item.md), [DG-671](/Roadmap/DG-671-profile-panel/item.md), [DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md).

## MCP

None here. The contract fixes the MCP part of every build item.

## Test / gate

`pnpm planning:check`, the fixture check this item adds, and `pnpm words:check`.

## For the coding agent

- This is planning. Nothing under `src/`, `server/` or `docs/` changes.
- Put decisions that are the owner's to him as questions he can answer, each with options, what speaks for and against each, and a recommendation. Do not decide them in prose.
- Read the tables you extend before naming a column: `comment_threads`, `comment_entries`, `asset_views`, `notification_settings`, `subject_profiles`, `deployment_settings`.
- Privacy is part of the contract, not a note at its end: "Seen by" names who read what.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
