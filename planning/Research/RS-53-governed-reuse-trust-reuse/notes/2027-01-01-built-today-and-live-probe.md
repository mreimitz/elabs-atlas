---
type: "Research Note"
title: "Reuse in Atlas today: what is built, and what an assistant sees on a live installation"
description: "Lists what Atlas has built for reuse on main (references, pins, Used in, change notices, linked copies, search, the diagram reuse order, ownership), with the file that says so, and records a read-only probe of a hosted installation over MCP on 1 January 2027: duplicate hits with no way to tell them apart, draft as the usual state in Public, one timestamp on everything, and a search that timed out and reported no match."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T11:55:00Z"
status: "review"
---

# Reuse in Atlas today: what is built, and what an assistant sees on a live installation

**Method.** Part 1 reads the repository on main (head `2e1c87df7`, 1 January 2027): contract, MCP document, skills and code. Nothing was run. Part 2 is a read-only probe of the hosted installation the owner's assistant is connected to, through the Atlas MCP tools, as the owner (an administrator). That installation reports tool contract 4.57.0 and a build of 8 December 2026, so it is older than main (tool contract 5.62.0). Part 2 describes that build only.

## 1. What is built (main)

| # | Capability | What it does | Where it says so |
| --- | --- | --- | --- |
| 1 | Reference by id, across kinds | Documents embed diagrams, charts, whiteboards, other documents, products, projects, images and blocks; stories take assets as scenes; whiteboards place assets; diagrams use components, other diagrams and catalog parts | `PRODUCT.md`, "Core: reuse across assets"; `docs/managed-platform-contract.md`, "References and pins (DG-137)", "Story session manifest (DG-288)" |
| 2 | A scene or a whole route of another story, live | `find` verb `parts` gives each scene and route a link; the `story` write operation `insertSectionInstance` inserts it; `story` verb `used-by` lists the stories that use a story's shared sections | `docs/managed-mcp.md`, version notes 5.23.0, 5.25.0 (DG-613), 5.29.0 (DG-626) |
| 3 | Pins | Every save records which version each reference points to; publishing seals them; approval refuses a pin to an unpublished draft | Contract, DG-137 and DG-288 (`dependency-unpublished`) |
| 4 | Live and approved views | A document has a live view and an approved view; a story manifest has four views (`publication-live`, the default, `publication-approved`, `revision-live`, `revision-pinned`); a whiteboard placement says live or approved | Contract, DG-137 D5, DG-288, DG-537; the reuse study of 21 December 2026 for [RS-51](/Research/RS-51-projects-with-templates/topic.md), kept on this machine only in `.local/research/projects-with-templates-2026-12-21/reuse/REUSE.md` |
| 5 | Used in | A reverse index lists the diagrams, components, documents, stories, whiteboards and products whose latest version or current publication uses an asset; only what the reader may read is listed; there are no totals. MCP: `activity` verb `used-in`. Products and projects have their own `uses` | Contract, "Used in (DG-143)" |
| 6 | Change notices | A new publication or the trashing of a part writes `part-republished` or `part-withdrawn` to the owners of the documents and stories that use it; a local override whose source text changed adds `override-source-changed`. Owners of diagram and component sources get none. Email is off, each, or daily | Contract, "Events", DG-288, DG-150 |
| 7 | Stale pins | The author sees that an embed changed since it was pinned and can press Update pins; MCP `document_write` with `repin` | `planning/Roadmap/completed/DG-469-stale-embed-pins/item.md` |
| 8 | Copies stay linked to their origin | A copy's origin is recorded for good. A private copy of a publication shows "The original was updated", with Compare and Reconcile. MCP `document_copy` answers `copiedFrom` and the call that proposes the copy back | Contract, "Lineage"; `src/managed/source-update-model.ts` (DG-75); `docs/managed-mcp.md`, `document_copy` row |
| 9 | Access | A reference grants nothing; a reader without access sees a placeholder without a name. A move or an access change that would lock users of an asset out needs `acknowledgeLockout` | `PRODUCT.md`; contract, DG-132 |
| 10 | Search and reference lookup | Ranked search over titles, headings and body with a part index; a reference lookup in the search modal; MCP `find` answers each hit with the directive to paste | `planning/Roadmap/completed/` DG-479 to DG-486, DG-515; `docs/managed-mcp.md`, `find` row |
| 11 | Ranking | Score = text rank, times a recency gain of up to 20% that decays over 180 days from the last update, times 10% more for a current publication. Nothing else | `server/managed/search-query.mjs` (`RECENCY_GAIN`, `RECENCY_DAYS`, `PUBLISHED_GAIN`, `scoreSql`) |
| 12 | A reuse order for diagram elements | The skill makes it mandatory: components, then products, then catalog, then custom, with a reason for each custom element | `mcp/skills/atlas/references/shared-workflow.md` |
| 13 | Components | Published as releases; occurrences are replaced in reviewed batches | `docs/component-lifecycle.md`; MCP `component_replace`, `component_replacements` |
| 14 | Impact before approval, for designs only | A design proposal shows how many assets follow it, with samples; Approve opens only after the report was read | `planning/Roadmap/completed/DG-326-design-review-impact/item.md` |
| 15 | Ownership | An owner can hand a shared or Public document to someone else; administrators recover orphaned folders. In Public the owner of a published diagram "is the person who approved its publication, not its author" | Contract, "Owner handover (DG-276)"; `docs/managed-policy.md`, orphan-owner recovery |
| 16 | Figures | Views per asset, by people and by assistants; Home lists a person's publications with views, open comments and a used-in count capped at 50. Platform statistics count views, comments and revisions | Contract, "Collaboration statistics (DG-217)", `listMyPublished` |
| 17 | What needs you | Rows for review requests, mentions, replies, takeover requests, project applications and story template updates | Contract, `NeedsPage`; MCP `inbox` verb `needs` |

Planned and not built: one pin rule for every reference, an "as approved" switch, a re-approval card, an impact list over several levels and the approved closure in one MCP call ([DG-632](/Roadmap/DG-632-reference-pins/item.md), waiting on the [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) trial); tables in other assets ([DG-593](/Roadmap/DG-593-table-in-other-assets/item.md)); folder copy with relinking ([DG-631](/Roadmap/DG-631-folder-copy-relinking/item.md)). For pages, the owner decided on 31 December 2026 that a page follows its assets and an export fixes what it shows (D51), that changes reaching other people's pages get a preview, a record and a way back (D53), that blocks show "maintained by, updated on" (D57), and that the way back is a hold (D66): [Sites decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md).

## 2. What an assistant sees (hosted installation, build of 8 December 2026)

Twelve calls, all reads: `session_get`, `guide` (verb `find` for two kinds, verb `skills`), `find` verb `search` (five calls, one refused for its arguments), `activity` verb `used-in` (three assets).

| # | Observation | Why it matters |
| --- | --- | --- |
| P1 | A search for one word ("architecture") put two documents on top, each twice: once in Public and once in the owner's Personal area, with the same title, the same owner, state `draft` on all four, and update times within a minute of each other | An assistant cannot tell which one to reference. The folder path is the only hint |
| P2 | Of eight Public diagrams and components found for "platform", six had state `draft` and two `published` | "Published" does not mark the trusted set in Public on that installation |
| P3 | Every hit in both searches carried an update time inside the same two minutes of 6 December 2026 | A bulk operation moved the time on everything. The last update says nothing about whether an asset is current, yet ranking uses it (row 11) |
| P4 | A two-word search in mode `any` returned no items, `partial: true`, and a hint that said both "No document matches even one of the words" and "The search ran out of time" | An assistant that reads the first sentence concludes that nothing exists, and builds. The one-word search found matches a moment later |
| P5 | A hit carries kind, title, folder, reference, directive, state, update and creation time, owner, tags and up to two parts. It carries no used-in count, no views, no copy origin and no sign that anyone confirmed it | Nothing in the answer helps to choose the right asset among look-alikes |
| P6 | `guide` verb `find` for documents and for stories explains how to search. It states no rule to reuse before writing. The diagram workflow has one (row 12) | Reuse first is a rule for diagram elements only |
| P7 | Used in for three sampled Public assets: none, one, one. Every asset seen has the same owner | A small sample. On that installation the reuse graph is thin and reuse between different owners is not in use |

## 3. Limits

- Part 2 is one installation with, as far as seen, one active owner, on a build three weeks behind main. Main ranks and answers differently in places (the `find` search item on main still lists the same fields: `server/managed/mcp/document-tools.mjs`).
- P7 is three assets, not a measurement. No call answers how much reuse an installation has; that is itself a finding (gap G8 of the concept).
- Part 1 was read, not run. A row says what the contract or the code states.

# Citations

- This topic: [market value of reuse](2027-01-01-market-value-of-reuse.md), [concept](../outputs/2027-01-01-governed-reuse-concept.md).
- [DG-632 Pins on every reference](/Roadmap/DG-632-reference-pins/item.md), [DG-647](/Roadmap/DG-647-project-picture-trial/item.md), [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md), [DG-631](/Roadmap/DG-631-folder-copy-relinking/item.md).
- [Sites decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md), [reuse note for Sites](/Research/RS-52-atlas-sites/notes/2026-12-29-atlas-reuse.md).
- Repository files named in the tables: `PRODUCT.md`, `docs/managed-platform-contract.md`, `docs/managed-mcp.md`, `docs/managed-policy.md`, `docs/component-lifecycle.md`, `server/managed/search-query.mjs`, `server/managed/mcp/document-tools.mjs`, `src/managed/source-update-model.ts`, `mcp/skills/atlas/references/shared-workflow.md`.
