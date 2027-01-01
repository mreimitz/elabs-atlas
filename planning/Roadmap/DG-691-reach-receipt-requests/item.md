---
type: "Roadmap Item"
title: "Reach, receipt, requests and the weekly note"
description: "Before publishing an owner sees what the version reaches; afterwards where it went; once a week who built on their work, who asked for something and what is due."
tags: ["roadmap", "DG-691"]
timestamp: "2027-01-01T16:30:00Z"
status: "planned"
milestone: "R1-C"
depends_on: ["DG-679", "DG-681", "DG-687", "DG-688"]
mcp: "in-item"
---
# Reach, receipt, requests and the weekly note

## Goal

Before publishing an owner sees what the version reaches; afterwards where it went; once a week who built on their work, who asked for something and what is due.

## Why it matters

A domain expert keeps an asset current when someone asks or when they can see people depend on it. Today Atlas shows neither.

## Milestones

- [ ] **The reach of a draft about to be published,** across every level: how many assets of how many owners it reaches, and how each takes it: follows, holds, keeps a fixed copy. True totals for the owner and the publisher; names only for what they may open. A report; it never blocks. Stored with the publication. This is also the impact list [DG-632](/Roadmap/DG-632-reference-pins/item.md) needed (owner decision 2027-01-01). Proof: database suite
- [ ] **A version that removes a part in use** is named in the check with who uses it, and publishing goes through. Until [DG-690](/Roadmap/DG-690-hold-a-part/item.md) lands, stories refuse such a version as today. Proof: database suite; walk step
- [ ] **In the publish check** of [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md): one line above "What changed", with "See where". Proof: unit tests; walk step
- [ ] **The receipt** after publishing, and "how far it reached" on the record row of [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md). It claims only follows, holds, keeps a fixed copy. Proof: unit tests; walk step
- [ ] **A request on an asset:** a comment with a kind, assigned to the owner, visible to the next person who finds the asset, drawn with the request card of [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md). Proof: database suite; walk step
- [ ] **Passed offers become requests.** A reason stored by [DG-687](/Roadmap/DG-687-already-in-atlas/item.md) appears on the candidate, the same reason counted once. Proof: database suite
- [ ] **Whoever asked is told** when the owner publishes. Proof: database suite
- [ ] **An edge knows since when.** A start time on a reference that a save of the using asset does not reset. Proof: database suite: save twice, the time stays
- [ ] **The weekly note.** A daily job writes one inbox entry on the person's day, only in a week with news: used in new assets and by whom, shown in presentations and as a part, open requests, assets due. It can be turned off. Private to the owner; no ranking. Proof: database suite that moves the clock
- [ ] **Home.** "Your published work" carries the same, and "used in 5 assets" opens Lineage where [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) has landed. Proof: the Home published suite, extended
- [ ] **MCP:** `lineage` `impact` and `journey`; `trust` `ask-owner`; the new inbox kinds. Proof: database suite over MCP

## Prototype

[moments prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/reuse-moments.html), scene "After you publish"; [lineage view prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-v2.html) for the publish check and the replay.

## Scope

In: reach as a report, the receipt, requests, the weekly note. Out: the reach check as a gate; live travel on other people's screens; Replace.

**Size:** L: two to three weeks. It splits cleanly in two: reach and receipt; requests and the weekly note.

**Needs:** [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) (publish check, record row), [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md) (request card), [DG-687](/Roadmap/DG-687-already-in-atlas/item.md) (passed offers), [DG-688](/Roadmap/DG-688-standing-and-confirm/item.md) (what is due).

**Needed by:** [DG-632](/Roadmap/DG-632-reference-pins/item.md), for the impact list.

## Settled by the owner on 1 January 2027

Recorded in the [owner decisions of 1 January 2027](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md).

- The impact list is built here, with the reach, and [DG-632](/Roadmap/DG-632-reference-pins/item.md) uses it. Not chosen: in [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) with Lineage; in [DG-632](/Roadmap/DG-632-reference-pins/item.md).
- A version that removes a part in use is warned about and let through.

## To settle at the start

- Split in two at the start: reach and receipt first, because [DG-632](/Roadmap/DG-632-reference-pins/item.md) waits for them; requests and the weekly note second.
- Whether weekly is the right beat. It is a guess.

## MCP

`impact` for a draft, `journey` for a publication, `ask-owner`, and the inbox kinds.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-reach.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Build from this item and slice 5 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md); the change record follows section 3.7 of the [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md), the start time its section 3.1.
- The closest thing Atlas has is the impact report of a design: `src/reviews/design-impact-report.tsx`, `design-follower-row.tsx`, `design-published-notice.tsx`. Read it before drawing anything.
- Home already prints "used in 3 assets" (`src/managed/home/published-slot.tsx`); the inbox is `src/managed/inbox-button.tsx`; an entry can already name a part (`notification_entries.part_document_id`). The daily jobs are in `server/managed/daily-jobs.mjs`.
- Views as a part are recorded (`asset_views.source` `embed:<asset id>`), presentations too.
- A warning never blocks; only a broken reference does.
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

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md) (section 5), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (slice 5, facts F1 and F9), [backend design](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-lineage-backend-design.md) (3.1, 3.7, 4.3, 4.4), [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) (section I)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
