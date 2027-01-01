---
type: "Roadmap Item"
title: "Standing and Confirm: who stands behind an asset, and is it still true"
description: "An asset says whether it is a draft, published, confirmed or due for review; its owner confirms with one press; the owner of an asset stays its author when someone else approves it."
tags: ["roadmap", "DG-688"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
depends_on: ["DG-676", "DG-679"]
mcp: "in-item"
---
# Standing and Confirm: who stands behind an asset, and is it still true

## Goal

An asset says whether it is a draft, published, confirmed or due for review; its owner confirms with one press; the owner of an asset stays its author when someone else approves it.

## Why it matters

Everyone can make a good-looking asset; nobody can tell which are current and true. A stamp that an owner renews is what makes reusing someone else's work safe.

## Milestones

- [ ] **Confirmations and review intervals are stored.** An owner's confirmation of a publication; a review interval on a folder, inherited downward, off until someone sets it. The standing is computed by comparing with the clock and is never stored as a state. Proof: database suite that moves the clock
- [ ] **Four standings:** Draft, Published, Confirmed, Needs review. An asset whose folder has no interval is never "Needs review". Proof: database suite over the combinations
- [ ] **Shown once per screen:** in the asset bar's state slot on an asset page; on a search row; on an Explorer card; on a Lineage card. Drawn with the stamp of [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md). Proof: unit tests; walk screenshots in both schemes
- [ ] **Confirm is one press** where the stamp is the owner's own, says when the next review is due, and can be taken back. Proof: database suite; walk step
- [ ] **Publishing counts as confirming only when the owner wrote or approved it.** Proof: database suite over the four cases
- [ ] **The owner stays the author.** Approving no longer changes who owns an asset. The four points below are settled and written into `docs/managed-platform-contract.md`. Proof: database suite; the contract's diff
- [ ] **Existing Public assets.** A list proposes, for each asset whose owner is its approver today, the author of its first publication as owner. An administrator reviews and applies it; nothing changes without that. Proof: database suite on a fixture; the list as a download
- [ ] **The source line shows owner and standing** under every reused part in documents, stories and boards, on the part of [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). Proof: unit tests; walk screenshots
- [ ] **"Review every … days"** on the Details tab of a folder, for its owners. Proof: walk step
- [ ] **Due assets reach their owner:** a row in "Needs you" with "Still true". Proof: the Home needs suite, extended
- [ ] **MCP:** a facade `trust` with the verb `confirm` and its take-back; the standing in `find`, in `document_list` and in the `lineage` summary where [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) has landed. Proof: database suite over MCP

## Prototype

[moments prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/reuse-moments.html) (the stamps, Still true), [Lineage modal prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-modal.html) (Confirm on a card).

## Scope

In: standing, Confirm, the folder interval, who owns an asset after approval, the backfill list. Out: holds ([DG-690](/Roadmap/DG-690-hold-a-part/item.md)); Replace; any gate that refuses an asset for its standing.

**Size:** L: two to three weeks.

**Needs:** [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) for the stamp; [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) for the source line.

**Needed by:** [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md), [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md).

## To settle at the start

The owner decided on 1 January 2027 that the owner of an asset stays its author. Four points follow and are his to settle:

- What the approver keeps: a role on the asset, or only the record of having approved.
- Whether a team can be the owner.
- Which access rules read the owner today, and whether any of them must read the approver from now on.
- The default interval. This item ships with none, so nothing turns "Needs review" until a folder owner asks for it.

## MCP

`trust` `confirm`; the standing in the listings and in the lineage summary.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-trust.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Build from this item and slice 3 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md); the tables follow section 3.5 of the [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md).
- An asset has one owner (`documents.owner_id`); a publication has an author and an approver. Where ownership moves at approval is in `server/managed/review-services.mjs`.
- House rule: a state is shown once; on an asset page it belongs in the bar only. Do not add a second stamp in a document's own header.
- The stamp's words are fixed: Draft, Published, Confirmed, Needs review. The verb is Confirm; on a row in "Needs you" it reads "Still true".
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

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (slice 3, fact F10), [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md) (3.5, 6.3, 6.5), [lineage concept](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-lineage-concept.md) (section 8, Decisions), [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
