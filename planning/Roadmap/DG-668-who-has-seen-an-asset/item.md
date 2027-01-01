---
type: "Roadmap Item"
title: "Who has seen an asset"
description: "Everyone who may read an asset sees who has seen its current version, by name, unless a person or the installation has switched names off."
tags: ["roadmap", "DG-668"]
timestamp: "2027-01-01T18:34:49Z"
status: "planned"
depends_on: ["DG-663", "DG-665"]
mcp: "in-item"
milestone: "R3-A"
---

# Who has seen an asset

## Goal

Everyone who may read an asset sees who has seen its current version, by name, unless a person or the installation has switched names off.

## Why it matters

Owner decisions of 2026-12-31: names for everyone, with a personal off switch (P2); a person who switched off is counted and never named (P5); it ships now with one switch for the installation, and the rule per folder joins when folder rules exist (P6). Atlas already stores every view with its viewer (`asset_views`, DG-205) and shows counts only. Reading tracked per person is a staff-council topic in several European countries; the switches and what is recorded are part of this item, not an afterthought.

## Milestones

- [ ] The read: for an asset's current version, the people who opened it in the web app (the `user` channel of `asset_views`), each with the time they last did. A reader who may read only the publication gets the publication's viewers; the owner's own views of their draft stay out, as in today's counts. At most 200 names, paged. Proof: database suite
- [ ] Anyone who may read the asset may read it; anyone else gets `not-found`. Proof: database suite
- [ ] The personal switch "Show my views", on by default, in the sidebar footer menu. Off: the person is counted under "people who do not show their views" and never named, for earlier views too. On again: named again. Nothing stored changes. Proof: database suite, both directions
- [ ] The installation switch for administrators, on by default. Off: no names anywhere; counts stay as today. If the owner confirmed it in [DG-663](/Roadmap/DG-663-people-parts-contract/item.md), names are shown only for views made after names were first switched on. Proof: database suite
- [ ] A read over MCP never counts as a person having seen the asset. Proof: database suite
- [ ] "Not yet": the people the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md) names, and no list of everyone with access. Proof: database suite with a folder shared to a large group
- [ ] On screen, as in the prototype: a bare icon with the number in the asset bar, drawn through `AssetBar` (`src/shell/asset-bar.tsx`), opens the list; each row is a face with its card. The view count Atlas shows today in the asset's details opens the same list, not a second one. Proof: walk step in both themes
- [ ] The folder rule (P6): if [DG-660](/Roadmap/DG-660-live-documents/item.md) is retired when this item is built, "names in Seen by" is added to its folder rules, inherited like the others. If it is not, this milestone is ticked with that note, and the folder-rules milestone of [DG-660](/Roadmap/DG-660-live-documents/item.md) builds the rule. Proof: database suite, or the note
- [ ] Over MCP: `activity` gains the read with the same answer and the same rules; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP
- [ ] `docs/managed-data-handling.md` says what is recorded, what is shown and to whom, the two switches and their defaults; `docs/managed-runbooks.md` says how an administrator switches names off; the release notes say that names now appear

## Acceptance (pass/fail)

In the hosted browser proof:

- Kim opens a document Cyril and Dana have read. She sees both by name with a time.
- Dana switches "Show my views" off. Kim now sees Cyril by name and "1 person does not show their views"; Dana's earlier view is no longer named.
- An administrator switches names off. Kim sees the count only.
- Cyril's assistant reads the document over MCP. Nothing in "Seen by" changes.
- A person who may not read the document gets `not-found` for the read.

## Assistant parity

| In the UI | Over MCP |
| --- | --- |
| Open "Seen by" on an asset | the `activity` read |
| Switch "Show my views" off or on | the personal settings write the contract names |
| Switch names off for the installation (administrator) | excluded with the `admin` family |

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): "14 seen" in the bar of the first picture; "Who has seen this".

## Scope

In: the read, the two switches, the list.

Out: any change to what `asset_views` records; reading time or scroll depth; a report across assets; names in exports.

**Size:** M: one to two weeks.

**Needs:** [DG-663](/Roadmap/DG-663-people-parts-contract/item.md), [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md).

**Needed by:** nothing. [DG-660](/Roadmap/DG-660-live-documents/item.md) adds the folder rule if it lands second.

## MCP

In this item, as the parity table says.

## Test / gate

`pnpm gate`; the database suites for statistics and views (`pnpm gate --db`); the walk step for the asset bar, with `--only`.

## For the coding agent

- Build from this item, then the contract of [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); where they disagree, this item wins. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- Every rule is enforced on the server. The browser never receives a name it must hide.
- Do not delete or rewrite view rows for the switches: they change what is shown.
- A new control in the bar needs its place in the target: it is in the prototype, it replaces no control, and the count in the details opens the same list.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
