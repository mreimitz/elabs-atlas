---
type: "Roadmap Item"
title: "Hold a part, and hold all for today"
description: "A person who uses a part can keep it at the version they know, let it go again, or hold every part of a deck until the end of the day."
tags: ["roadmap", "DG-690"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
depends_on: ["DG-632", "DG-689"]
mcp: "in-item"
---
# Hold a part, and hold all for today

## Goal

A person who uses a part can keep it at the version they know, let it go again, or hold every part of a deck until the end of the day.

## Why it matters

A person ten minutes before a meeting needs a way to freeze a deck without copying it. Without a hold, people copy, and the copy never follows again.

## Milestones

- [ ] **One rule with [DG-632](/Roadmap/DG-632-reference-pins/item.md).** A hold is that item's "keep this version" set by a person on a reference that follows, with an optional end. The two items describe one mechanism, and both say so. Proof: the decision in both items
- [ ] **Holds are stored beside the using asset.** One hold covers every use of that part in the asset, so an asset never shows two versions of one part. Proof: database suite
- [ ] **What is shown honours a hold** for the kinds that follow, in reading, presenting and export. A held version that no longer exists has a named outcome. Proof: database suite
- [ ] **Correct under concurrency:** a hold while the part is published; an approval while a user saves; two server processes. Proof: database suite with two processes, no deadlock in 1,000 interleavings
- [ ] **Hold all for today** holds every part of an asset at what it shows now, ends by itself at the end of the person's day, and says so; the note of [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md) then returns. Proof: database suite that moves the clock
- [ ] **On screen:** Hold at a version and Let go in the note of [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md), on the source line and on a card of the Lineage modal; held is a shape on the line with the version; every act has Undo. Proof: unit tests; walk step
- [ ] **Counted:** the lineage summary and the receipt of [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md) say how many hold. Proof: database suite
- [ ] **MCP:** `trust` with the verbs `hold` and `release`. Proof: database suite over MCP

## Prototype

[Lineage modal prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-modal.html) (Hold at a version, Let go, Hold all for today, Undo), [moments prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/reuse-moments.html) (Hold all for today in the note).

## Scope

In: the hold, its end, what is shown, the controls. Out: making diagrams and tables follow; Replace.

**Size:** L: two to three weeks.

**Needs:** [DG-632](/Roadmap/DG-632-reference-pins/item.md), and through it the trial [DG-647](/Roadmap/DG-647-project-picture-trial/item.md): the owner decides there whether the reference rule is built. [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md) for the note the hold lives in.

**Needed by:** nothing yet.

## To settle at the start

- The owner decided on 1 January 2027: a reference follows the latest published version, with a hold. [DG-632](/Roadmap/DG-632-reference-pins/item.md) was written before, with a default by kind. The two must be made one rule before either is built. This is the owner's.
- What a hold covers was decided under delegation as "every use of that part in my asset"; the Sites decision D66 says one block. The owner can overturn it.

## MCP

`trust` `hold` and `release`; the held state in every lineage answer.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-holds.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Do not start before [DG-632](/Roadmap/DG-632-reference-pins/item.md) is retired or the owner has joined the two items.
- Build from this item and slice 4 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md); the table follows section 3.4 of the [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md), the concurrency cases its spike S5.
- Held is never a colour on a line (`src/edges/edge-style.ts`: kinds differ by arrowhead and dash only).
- The words: Hold, Let go, "Hold all for today". Not Pin, not Freeze, not Release.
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

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md) (section 4), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (slice 4), [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md) (3.4, 6.2, S5), [lineage concept](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-lineage-concept.md) (section 8, Decisions)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
