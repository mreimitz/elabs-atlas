---
type: "Roadmap Item"
title: "What changed since you last showed it"
description: "On a story a person presents, Atlas says which parts changed since their last presentation, with who, what and a before and after, and adds one line to the readiness check at Play."
tags: ["roadmap", "DG-689"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
milestone: "R1-C"
depends_on: ["DG-688"]
mcp: "in-item"
---
# What changed since you last showed it

## Goal

On a story a person presents, Atlas says which parts changed since their last presentation, with who, what and a before and after, and adds one line to the readiness check at Play.

## Why it matters

Following the latest version is only acceptable to someone who presents if they can see what changed before they stand in front of a customer.

## Milestones

- [ ] **The server knows "since you last showed it".** For a story and a person: the parts with a newer version than at that person's latest presentation, or their last visit if they never presented; for each, who changed it, when, and the two versions. Proof: database suite with seeded views
- [ ] **The note in the story's bar.** Where "3 embeds changed since this revision pinned them" stands today: "3 parts changed since you last showed this", with "See the changes". Proof: unit tests of the words; walk step
- [ ] **A before and after** for each part, with the compare views Atlas has: text, parts, story scenes. Proof: walk step
- [ ] **One line at Play.** The readiness list gains the class "needs review" and says "3 of 4 parts confirmed", names the part that needs review and offers Ask. It never blocks. Proof: unit tests of the readiness model; walk step
- [ ] **Home.** "Needs you" and "Since your last visit" carry "3 parts changed in a deck you present". Proof: the Home needs and since suite, extended
- [ ] **The pins notice leaves** for the kinds that follow; it stays for the kinds that keep a fixed copy. Proof: unit test over the table of kinds
- [ ] **MCP:** the verb `changes` on the `lineage` facade, or on the story tools if [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) has not landed. Proof: database suite over MCP

## Prototype

[moments prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/reuse-moments.html), scene "Before you present".

## Scope

In: the note, the before and after, the readiness line, the Home rows. Out: holding a part ([DG-690](/Roadmap/DG-690-hold-a-part/item.md)): this item tells, it does not freeze.

**Size:** M: one to two weeks.

**Needs:** [DG-688](/Roadmap/DG-688-standing-and-confirm/item.md), because the readiness line says what is confirmed.

**Needed by:** [DG-690](/Roadmap/DG-690-hold-a-part/item.md).

## To settle at the start

- A published story pins its parts today. For it, "changed" means "a newer version exists", and Update pins is the way to take it. This item rewords that and adds the preview; it does not change what a publication shows. Confirm this reading before building.

## MCP

`changes`: the parts of an asset that have a newer version than a given point.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-parts-changed.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Build from this item and slice 4 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md), without its holds.
- A view records where it happened: `asset_views.source` is `viewer`, `presentation`, `review` or `embed:<asset id>`. The person's latest `presentation` view of the story is "last showed it" (`server/managed/view-services.mjs`).
- The words of the pins notice are in `src/managed/stale-pins.ts`. The readiness list is one component for every surface: `src/managed/story-readiness-list.tsx`, model in `story-readiness-model.ts`, server in `server/managed/story-readiness.mjs`; a "Source changed" class exists.
- Compare: `src/history/compare/`, `src/managed/revision-preview.tsx`, `src/history/story-scene-tiles.tsx`.
- One accent per screen: on a story that is Play. "See the changes" is a gray plate.
- Compose on the component library (`@elabs-ai/components-ui`) and the flow bridge (`src/compat/flow`); style with tokens only. The [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) says, need by need, what exists and where. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen; three kinds of button (accent, gray plate, bare icon); the default control is a bare icon whose name is in the tooltip; one border per thing; a state is shown once. The prototypes break it in four places (words above a card, a dark button, a blue line mark, the standing shown twice): do not copy those.
- The prototypes show behaviour, order and words, never code or look to copy. Their colours and type are not Atlas's.
- A person is drawn by `PersonFace` (`src/managed/person-face.tsx`). Say "assistant", never "agent" or "bot", on screen.
- A read that has not answered after 8 seconds shows "Could not load" with Retry (`src/managed/timed-loader.ts`, `load-failure.tsx`).
- Permissions are enforced on the server, per item, for the caller. Nothing in an answer names an asset the caller may not open; such assets are a number only. A count that was stopped says so.
- The capability reaches MCP in this item: the tool or verb, its row in `docs/managed-mcp.md`, the skill reference, the contract version (project rule, DG-330).
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md) (section 4), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (slice 4, fact F1), [placement on today's screens](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-reuse-in-the-current-ui.md), [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) (section H)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
