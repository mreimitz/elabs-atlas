---
type: "Roadmap Item"
title: "Folder access and ownership management UI"
description: "Folder access and ownership management UI"
tags: ["roadmap", "DG-56", "internal-v1", "azure-internal", "M2", "P0"]
timestamp: "2026-10-26T15:42:47Z"
status: "done"
depends_on: ["DG-73"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M2"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-56 — Folder access and ownership management UI

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Bounded implementation slices are authorized; Azure provisioning, spending, corporate identity registration and production promotion remain owner actions. Progress and evidence are in this item's log.

## Remaining work (2026-10-10)

Steps 2-4 are delivered in hosted mode (see the log): grant editing, restricted folders, folder and diagram ownership changes, access preview before moves, hidden private drafts and plain refusals, with browser walk steps 3, 8, 10 and 15 and server-side denial tests. What is still open:

- **Theme, width and keyboard proof for the access screens (step 5, browser).** Dark theme and phone width are checked for the editor only; the Share dialog, the Access dialog (including Change owner), the New folder dialog and folder handover have no dark, phone-width or keyboard-only check.
- **Owner names for people who do not own the folder (step 2, code).** Showing a diagram's or folder's owner to readers and contributors needs `getDocumentAccess` and `getFolderAccess`, which are still unbuilt (listed under DG-74's remaining work).
- **Company groups (step 1 and acceptance, owner gate).** Granting a real organization Entra group and seeing it enforced in a second session needs live directory lookups: DG-123 milestone 3 (G-IDENTITY).

## Amendment (2026-10-10): Personal, Shared and Public areas

Per the [areas plan](../../plans/2026-10-10-personal-shared-public-areas-plan.md) and [DG-126](../DG-126-public-area-personal-folders/item.md): the Public root, its fixed children (Diagrams, Components, Templates, Examples, Catalog) and the fixed Personal children (Diagrams, Components) have fixed access. The Access dialog shows the Public tree's access read-only (administrators own it, everyone signed in reads it) and offers no grant editing, owner change, rename, move or delete for those folders; the server refuses such requests with `fixed-folder`. People still manage grants on their own folders below Personal and on folders they own in Shared. [DG-127](../DG-127-sidebar-personal-shared-public/item.md) ships the dialog change.

## Amendment (2026-10-12): one access dialog, co-owners in Public

Owner request and decisions of 2026-10-12, delivered by [DG-134](../DG-134-access-dialog-public-co-owners/item.md): Share… and Access… are one fixed-size dialog. A person who manages the folder searches colleagues by name at the top, adds and removes people in the list below and saves; everyone else sees it read-only. Inside Public an administrator, or a co-owner of an ordinary folder, names people as Co-owners of that folder, who then manage it and everything below it; the root and the five fixed folders stay administrator-only and read-only in the dialog. Adding a person by directory ID appears only when the server offers no name search. DG-134's hosted walk adds a phone-width, dark-theme keyboard check of this dialog, which counts towards step 5 here once its run is recorded.

## Finding and scope

The local Settings capability view is already delivered. The remaining work is real managed folder/ownership administration; it must follow server enforcement rather than a permissive UI stub.

## Steps and checks

1. Add folder access panels showing effective roles, company groups, inheritance, and restricted-subfolder boundaries; use only server-authorized group lookup results.
2. Add authorized grant editing, restricted-child creation, ownership transfer, and diagram owner displays. Present source/destination access changes before moves.
3. Make folder and diagram ownership manageable in Home/tree/Settings as soon as policy enforcement exists. Private-copy and proposal UI/state integration belongs to DG-75/DG-76 and must not delay this administration slice.
4. Keep normal private drafts hidden from folder owners, explain refusals, and avoid advertising unavailable anonymous/guest sharing.
5. Preserve the organization Bright/Dark/System, keyboard operation, phone layouts, and local-mode read-only access information. Component socket/extension-point editing remains a separate deferred capability, not a prerequisite for folder grants.

## Acceptance

- A folder owner can grant an approved group access, restrict a child, and transfer ownership; the server enforces the result in a second session.
- A reader sees effective permissions without gaining an edit path through UI or direct API.
- An employee can identify folder access and diagram ownership; no GitHub account prompt appears.
- Local mode does not claim hosted authorization or enable a nonfunctional role editor.

## Validation and evidence

Two-account browser proof across organization themes and representative widths, keyboard/accessibility checks, direct denied mutation tests, and local Settings regression coverage.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-56-sharing-permissions-ui.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-56
title: "Folder access and ownership management UI"
status: planned
priority: P0
track: azure-internal
milestone: M2
effort: M (estimate; revalidate before implementation)
depends_on: [DG-73]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- The Access dialog still says "The server does not give their name to other people yet" although every read now carries the owner's name (DG-153); it should show the owner and walk step 22 should check it. Everything else is met; live company groups are already DG-123's.
- Bookkeeping: `folderAccess` in `read-services.mjs` has no route and no caller, and the contract's `getDocumentAccess`/`getFolderAccess` (tagged DG-74) are no longer needed for names.
