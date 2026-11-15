---
type: "Roadmap Item"
title: "Authenticated published diagrams and ungoverned downloads"
description: "Authenticated published diagrams and ungoverned downloads"
tags: ["roadmap", "DG-58", "internal-v1", "azure-internal", "M3", "P0"]
timestamp: "2026-10-27T11:01:18Z"
status: "done"
depends_on: ["DG-76", "DG-73"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M3"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-58 — Authenticated published diagrams and ungoverned downloads

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Planning only. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. This item is not implementation or deployment authorization.

## Finding and scope

Managed publication means an authoritative internal snapshot. Anonymous links and guests are out of scope; the owner explicitly permits downloaded copies outside Atlas governance.

## Amendment (2026-10-10): Personal, Shared and Public areas

No scope change. Per the [areas plan](../../plans/2026-10-10-personal-shared-public-areas-plan.md), the published documents people link to live in the Public area ([DG-126](../DG-126-public-area-personal-folders/item.md)); authenticated links and downloads work the same for any publication the caller may read. Do not plan this item against the earlier layout of three top-level starter folders.

## Steps and checks

1. Add stable authenticated document/publication links backed by current folder authorization and pinned publication snapshots.
2. Serve the existing viewer path with both lenses/story behavior while enforcing reference/asset access; prevent public caching of private content.
3. Add downloads for authorized readers using current supported formats. Label them ungoverned snapshots and include source/revision/export time where the format permits; audit the download without logging document bodies.
4. Preserve existing safe export behavior and validate the full reference closure. Recheck access when executing an export job and delivering its result.
5. Handle expired sessions, revoked access, missing publications, and unsupported historical content. Do not add anonymous routes, guest sharing, embeds, or a new PPTX exporter here.

## Acceptance

- An eligible colleague opens an authorized publication link after the organization login; an unauthorized user cannot read its content/assets.
- A download works without GitHub, is identified as unmanaged, and does not imply later revocation is possible.
- Copy/reimport of exported files is not advertised as enforceably source-linked.
- An older published snapshot retains its architecture when shared components change.

## Validation and evidence

Authenticated viewer/download browser tests, direct asset/cache/session denial checks, delayed export revocation tests, and parity with existing local/offline rendering.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-58-hosted-publishing.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-58
title: "Authenticated published diagrams and ungoverned downloads"
status: planned
priority: P0
track: azure-internal
milestone: M3
effort: M (estimate; revalidate before implementation)
depends_on: [DG-76, DG-73]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```

## Owner decisions (2026-10-27)

- **No notice on screen.** The owner's words: "my users are not stupid, we know that pdfs are hard frozen copies". No notice line or dialog is added for diagrams or documents; this drops the notice part of step 3 and of the "identified as unmanaged" acceptance line on screen. It is not a gap. The existing "Notes and metrics are excluded." line stays as it is.
- **The version stamp is hidden in the file's metadata**: an SVG's `<metadata>`, the interactive page's `<meta>` elements, a PNG's text chunks. The picture is unchanged.
- **Every diagram download is recorded**: who, which diagram, its revision or publication, the format and the time, never the body. Copy as PNG is recorded too. A failed record never blocks the download. Markdown documents keep their existing rule (the record is written before the file is handed over).

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Status on `wp/DG-58-gaps` (2026-10-27):

- The link to one published version (`#m/pub/<id>`) with its expired, denied, missing and unsupported screens: built, walk step `publicationLinkWalk`.
- Downloaded diagrams (PNG, PNG sheets, SVG, the interactive page, Copy as PNG) carry their page address, revision, version, export time and the uncontrolled-copy words in their metadata, and each is recorded on the server (migration 054, walk step `diagramDownloadWalk`). Atlas has no YAML download on a hosted diagram, so there is nothing to stamp there.
- Document PDF and Markdown exports: the on-screen notice is dropped by the owner decision above.
