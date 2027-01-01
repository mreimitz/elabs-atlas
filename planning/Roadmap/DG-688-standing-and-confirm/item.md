---
type: "Roadmap Item"
title: "Standing and Confirm: who stands behind an asset, and is it still true"
description: "An asset says whether it is a draft, published, confirmed or due for review; its owner confirms with one press; the owner of an asset stays its author when someone else approves it."
tags: ["roadmap", "DG-688"]
timestamp: "2027-01-01T16:30:00Z"
status: "planned"
milestone: "R1-C"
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
- [ ] **Confirm is one press** for the owner and the co-owner, names who confirmed, says when the next review is due, and can be taken back. Proof: database suite; walk step
- [ ] **Publishing counts as confirming** when the owner or the co-owner wrote or approved that version. A version published by anyone else reads Published. Proof: database suite over the cases
- [ ] **The owner stays the author; the approver is a co-owner.** Approving no longer changes who owns an asset. The approver of the current publication may edit, publish and confirm it like the owner. The owner is one person, the one face on a card, and the one who gets requests and the weekly note. Written into `docs/managed-platform-contract.md`. Proof: database suite; the contract's diff
- [ ] **Every rule that reads the owner is listed first,** and each is set to "owner or co-owner" unless the list gives a reason not to. Proof: the list as a finding; database suite per rule changed
- [ ] **Existing Public assets.** A list proposes, for each asset whose owner is its approver today, the author of its first publication as owner. The approver stays co-owner, so nobody loses a right. An administrator reviews and applies it; nothing changes without that. Proof: database suite on a fixture; the list as a download
- [ ] **"Taken back" replaces "Withdrawn"** for a publication that left its place: on screen, in the contract, the API and MCP, the notice kinds and the copy field included (decision 7 of the lineage concept). The item starts with the list of every place. The contract version is raised and the release notes name the rename. Proof: the list; database suite over MCP; unit tests of the words
- [ ] **The source line shows owner and standing** under every reused part in documents, stories and boards, on the part of [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). Proof: unit tests; walk screenshots
- [ ] **"Review every … days"** on the Details tab of a folder, for its owners. Proof: walk step
- [ ] **Due assets reach their owner:** a row in "Needs you" with "Still true". Proof: the Home needs suite, extended
- [ ] **MCP:** a facade `trust` with the verb `confirm` and its take-back; the standing in `find`, in `document_list` and in the `lineage` summary where [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) has landed. Proof: database suite over MCP

## Prototype

[moments prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/reuse-moments.html) (the stamps, Still true), [Lineage modal prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-modal.html) (Confirm on a card).

## Scope

In: standing, Confirm, the folder interval, who owns an asset after approval, the backfill list, the rename. Out: holds ([DG-690](/Roadmap/DG-690-hold-a-part/item.md)); Replace; any gate that refuses an asset for its standing.

**Size:** L: three weeks or more with the rename. Split the rename off at the start if it can land on its own.

**Needs:** [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) for the stamp; [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) for the source line.

**Needed by:** [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md), [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md).

## Settled by the owner on 1 January 2027

Recorded in the [owner decisions of 1 January 2027](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md).

- The owner of an asset stays its author.
- The approver is a full co-owner: edit, publish, confirm. Not chosen: a record only; the right to take back only.
- The co-owner is the approver of the current publication only. When a later version is approved by someone else, the right moves with it. Not chosen: everyone who ever approved.
- A co-owner's approval counts as confirming, and the stamp names who confirmed. Not chosen: "Published" until the owner confirms.
- The owner is always one person. Not chosen: a team with a named contact; a team alone. When an owner leaves, an administrator names a new one, as today.
- No review interval by default. Nothing turns "Needs review" until a folder owner sets one. Not chosen: 180 days in Public; 90 days everywhere.
- "Taken back" is renamed everywhere, the contract and MCP included, knowing it breaks clients that read the old name.

## To settle at the start

- Whether the rename accepts the old names on input for one release. The owner chose the rename everywhere; a bridge for one release is the builder's proposal to make.

## MCP

`trust` `confirm`; the standing in the listings and in the lineage summary.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-trust.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Build from this item and slice 3 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md); the tables follow section 3.5 of the [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md).
- An asset has one owner (`documents.owner_id`); a publication has an author and an approver. Where ownership moves at approval is in `server/managed/review-services.mjs`.
- House rule: a state is shown once; on an asset page it belongs in the bar only. Do not add a second stamp in a document's own header.
- About 50 modules under `server/managed/` mention the owner. The list of those that decide a right comes before any change.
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
