---
type: "Roadmap Item"
title: "Lineage: the mark, the modal and the list"
description: "Every asset shows how much it is built from and how much builds on it; one press opens a large modal to walk that in both directions, and the Details panel lists the same."
tags: ["roadmap", "DG-686"]
timestamp: "2027-01-01T16:30:00Z"
status: "planned"
milestone: "R1-C"
depends_on: ["DG-684", "DG-685"]
mcp: "in-item"
---
# Lineage: the mark, the modal and the list

## Goal

Every asset shows how much it is built from and how much builds on it; one press opens a large modal to walk that in both directions, and the Details panel lists the same.

## Why it matters

Reuse is invisible today: Used in is the twelfth entry of a menu and shows one level. People cannot see where an asset comes from, who stands behind its parts or what builds on it.

## Milestones

- [ ] **The server answers.** A summary for one asset and for up to 100 at once; the neighbours of one side, eight at a time, each with what is still behind its two ends; the references among a given set of assets. Every neighbour is checked for the caller. Proof: database suite
- [ ] **Honest numbers.** The owner of an asset and whoever may publish it see true totals, and how many of them they may not open. A reader sees a rounded figure: exact up to five, then "about" and one significant digit. Names and states are given only for what the caller may open. A count that was stopped says "at least". A read that timed out never reads as "nothing". The contract rule "no inaccessible total counts" is amended in `docs/managed-platform-contract.md` (owner decision 2027-01-01). Proof: database suite reading the raw answers as a reader, an owner and a stranger; the contract's diff
- [ ] **The mark** shows on every asset view, in a slot of `AssetBar`, and opens the modal by click and by the key L. L is in `src/shell/keymap.ts`, `docs/keyboard.md` and the Settings list. Proof: unit tests; `scripts/tests/asset-bar.test.mjs`; walk step
- [ ] **The modal** opens from the mark, from More › Lineage and from the Details list. It has its own address; refresh and Back work. Escape returns focus to where the person was. Opened from Search, the Explorer or the Publish dialog, it takes that modal's place and returns to it. Proof: unit tests of the address and of the Escape rule; walk step
- [ ] **The map.** Each end of a card shows what is behind it; zero is a tick. Opening an end adds at most eight cards and moves none that is shown; the map holds 60 and says so when full. No asset appears twice; every reference between two shown assets is drawn. "Look from here" makes any card the middle. Selecting a card gives one sentence on how a change travels to it. Proof: unit tests of the placement module and of the sentence, both without a DOM; walk step
- [ ] **What a line may claim:** follows, keeps a fixed copy, a newer version exists; decided by one table of kinds. No holds in this item. Proof: unit test over the table; database suite
- [ ] **The list.** The Details tab "Used in" becomes "Lineage": parts, then uses, then "Open the map". "Lineage" replaces "Used in" in `src/managed/menu-entries.tsx`. Map and List show the same assets. Proof: unit tests; walk step
- [ ] **One switch per installation.** Off: Atlas is as today. On: the mark, the modal and the list. "Used in" stays reachable until the switch has been on for one release. Proof: database suite both ways
- [ ] **MCP:** a read-only facade `lineage` with the verbs `summary`, `upstream` and `downstream`; its row in `docs/managed-mcp.md`; the skill reference; the contract version raised. Proof: database suite over MCP
- [ ] **One opening is one request,** and the summary costs at most eight statements. The p50 and p95 on the seeded database are recorded (targets: 40 and 100 ms). Proof: a finding with the figures

## Prototype

[Lineage modal prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-modal.html): the target for behaviour. The look comes from [DG-685](/Roadmap/DG-685-lineage-study/item.md).

## Scope

In: reading and walking lineage for every kind that has references. Out: holds ([DG-690](/Roadmap/DG-690-hold-a-part/item.md)); standing beyond what exists today ([DG-688](/Roadmap/DG-688-standing-and-confirm/item.md)); the reach before publishing and the replay ([DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md)); the filter and paths to matches (second release); diagrams and tables that follow.

**Size:** L: two to three weeks. Split it at the start if the server part can land on its own.

**Needs:** [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) for the edge identity verdict and the size of a hub; [DG-685](/Roadmap/DG-685-lineage-study/item.md) for the look and the owner's yes to the new controls.

**Needed by:** [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md) and [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md) open the modal from their own surfaces; neither waits for it.

## To settle at the start

- If [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) finds that an edge can point at a copy, that is fixed here first.
- Whether the counts are taken at read (this item's plan) or from a counter table. The [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md) proposes one (section 3.8); its spike S2 says at what size it is needed.
- The Escape rule left open by [DG-685](/Roadmap/DG-685-lineage-study/item.md).

Settled by the owner on 1 January 2027 ([owner decisions of 1 January 2027](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md)): a number may include assets the viewer may not open, exact for owners and publishers, rounded for readers.

## MCP

The facade `lineage`, verbs `summary`, `upstream`, `downstream`, after section 5.1 of the [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md). The existing `activity` verb for Used in stays.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-lineage.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Build from this item and slice 1 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md); its acceptance list is this item's, one to one.
- Server: start from `server/managed/used-in-services.mjs` and `server/managed/routes/used-in.mjs`. Edges are in `reference_edges` (one row per source, role, target and source object); parts come from the pin rows. Leave out designs and templates (theme, story template, document design, catalog entry) from every "reuse" count.
- The placement rule is a pure module: a new card takes the free slot nearest its source in the next column; a placed card never moves. The prototype's `compute()` is the reference for behaviour, not for code.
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

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (slice 1), [placement on today's screens](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-reuse-in-the-current-ui.md) (section 8: every way in, every action), [explorer note](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-explorer-design.md) (rules E1 to E10), [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md), [performance design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-performance-design.md), [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
