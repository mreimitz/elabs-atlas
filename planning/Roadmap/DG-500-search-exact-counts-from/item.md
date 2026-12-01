---
type: "Roadmap Item"
title: "Search: exact counts from stored closure targets"
description: "The part index stores, for each indexed revision and publication, the documents its closure reaches (direct pins, publication-authority targets, the copy's source), so the search scope SQL leaves out every row the page policy would deny; counts, timeline and tag counts are exact again and pages no longer come back short."
tags: ["roadmap", "DG-500"]
timestamp: "2026-12-01T08:46:31Z"
status: "planned"
depends_on: ["DG-480"]
mcp: "n/a: makes existing search counts exact; adds no capability"
---

# Search: exact counts from stored closure targets

## Goal

The part index stores, for each indexed revision and publication, the documents its closure reaches (direct pins, publication-authority targets, the copy's source), so the search scope SQL leaves out every row the page policy would deny; counts, timeline and tag counts are exact again and pages no longer come back short.

## Why it matters

Owner decision 2026-11-30 (Safe now, exact later): DG-480 counts only rows without pins or a copy origin, so counts read low for diagrams that use parts; counting a row the caller cannot open would let someone probe a hidden document's words. Exact counts must land before the search window (DG-482) shows them.

## Milestones

- [ ] The index writer stores closure targets at save, publish and backfill
- [ ] The scope SQL leaves out rows whose closure reaches a folder the caller cannot read, a deleted document or someone else's private draft
- [ ] A conformance test runs the policy engine and the SQL over the same closures and they agree
- [ ] Counts, timeline and tag counts include documents with parts again; the DG-480 safe-row rule is removed
- [ ] The search timing of DG-480 holds

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Decisions already taken

- Owner, 2026-11-30, "Safe now, exact later": a search count never includes a document the caller cannot open. DG-480 lands with counts, timeline and tag counts taken only from rows with no pins and no copy origin (they may read low); this item makes them exact before DG-482 shows them.
- Revisions and publications are immutable, so their closure targets can be stored once at write time; only facts that change (a target's folder, deletion, visibility) are checked at query time.

## Notes from DG-480's review

- Denials the scope SQL admits today: a pin to a diagram the caller cannot read (direct pin or publication authority, transitive; `traverse` in `server/managed/policy.mjs`), a private copy whose source publication's folder is no longer readable (`copy_origins`), a legacy pin or a closure cycle. `authoringExists` is already mirrored in the scope SQL; `audience-unproven` cannot occur on a read.
- Suggested shape: `closure_documents uuid[]` (direct pins) and `closure_targets uuid[]` (publication-authority targets and the copy's source) on the search rows, filled by the DG-479 writer and its backfill; the scope SQL adds one `NOT EXISTS (unnest ... JOIN documents ...)`. A conformance test keeps the SQL and `traverse` in step.
- Catalog sources: the policy's closure walk follows managed-catalog sources as well as pins (`revision_catalog_sources` and `revision_dependencies`, read by revision id in `repositories/read-models.mjs`). The stored closure targets include both (DG-480 review round 2).
- DG-480 answers stage `none` on a first page the policy step emptied (lead decision 2026-12-01). With exact scope SQL, remove that rule and its three limits, each with a test: a page of stale rows also answers `none`; a fully denied fetch window hides readable matches beyond it; after a read-budget stop with no survivors, `stage` still shows that matches exist.

## Boundaries

- No UI change and no MCP change. The policy engine stays the authority for the page (A2).

