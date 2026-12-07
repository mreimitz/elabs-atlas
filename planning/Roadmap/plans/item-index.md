---
type: "Roadmap"
title: "Atlas roadmap — organization internal platform first"
description: "Release membership, scope and dependencies of every open roadmap item."
tags: ["roadmap", "plan"]
timestamp: "2026-12-07T09:37:12Z"
status: "active"
---

# Atlas roadmap — organization internal platform first

Updated 2026-10-02. **Implementation started; no Azure deployment has started.** Read [CURRENT](current.md), the [product plan](../../../PRODUCT.md), and the [internal V1 delivery plan](2026-10-02-internal-v1-delivery-plan.md).

Internal V1 means the upcoming professional organization employee service; V2 is the later enhancement release. These labels do not rename the delivered historical local R1. Of the 41 open items, 22 are `active` and 19 remain `planned` (counted from each item's status on 2026-10-06). DG-91…DG-96 (diagram kinds, RS-08) were allocated straight into V2 on 2026-10-04; DG-91 (the kind spine) and DG-92 (the sequence kind) were delivered and retired on 2026-10-04, and DG-93 (the marketecture kind) and DG-94 (the process kind) on 2026-10-05 ([DG-91](../completed/DG-91-diagram-kind-spine/item.md), [DG-92](../completed/DG-92-sequence-kind/item.md), [DG-93](../completed/DG-93-marketecture-kind/item.md), [DG-94](../completed/DG-94-process-kind/item.md)), and DG-95 (the ERD kind) and DG-96 (the tree kind) on 2026-10-06 ([DG-95](../completed/DG-95-erd-kind/item.md), [DG-96](../completed/DG-96-tree-kind/item.md)). No item is marked done by foundation scaffolding. Four items for the Personal, Shared and Public areas were added on 2026-10-10 (DG-126 to DG-129; see the [areas plan](2026-10-10-personal-shared-public-areas-plan.md)).

## Internal V1 — required platform work (26)

| Item                                              | Scope                                                              | Dependencies                                                                       | Status      |
| ------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------- |
| [DG-56](../completed/DG-56-sharing-permissions-ui/item.md)          | Folder access and ownership management UI                          | DG-73                                                                              | planned     |
| [DG-57](../completed/DG-57-atlas-server/item.md)                    | Production server and shared service boundaries                    | DG-71                                                                              | in-progress |
| [DG-58](../completed/DG-58-hosted-publishing/item.md)               | Authenticated published diagrams and ungoverned downloads          | DG-76, DG-73                                                                       | planned     |
| DG-59 (in the source repository)   | Deployment asset inventory and served third-party notices          | DG-71                                                                              | planned     |
| [DG-60](../completed/DG-60-dialect-compatibility/item.md)           | YAML and API compatibility, migrations, and frozen corpus          | DG-71                                                                              | in-progress |
| [DG-61](../completed/DG-61-product-ci/item.md)                      | Managed contract, corpus, browser, and migration CI gates          | DG-57, DG-60                                                                       | planned     |
| [DG-62](../DG-62-performance-harness/item.md)             | Managed workload capacity and browser performance budgets          | DG-74, DG-75, DG-76, DG-58                                                         | planned     |
| [DG-64](../completed/DG-64-security-hardening/item.md)              | Managed threat model and cross-surface security hardening          | DG-72, DG-73, DG-75, DG-76, DG-58                                                  | planned     |
| [DG-65](../completed/DG-65-data-classification-retention/item.md)   | Data lifecycle, deletion recovery, and approved retention          | DG-71, DG-74, DG-73                                                                | planned     |
| [DG-71](../completed/DG-71-platform-decisions-contracts/item.md)    | Managed platform decisions, permission matrix, and API contracts   | —                                                                                  | in-progress |
| [DG-72](../completed/DG-72-entra-identity/item.md)                  | organization Entra sign-in, employee eligibility, and session lifecycle    | DG-74                                                                              | in-progress |
| [DG-73](../completed/DG-73-folder-policy-revocation/item.md)        | Folder authorization, restricted subfolders, and revocation        | DG-72, DG-74                                                                       | in-progress |
| [DG-74](../completed/DG-74-managed-revisions-store/item.md)         | PostgreSQL document revisions, assets, and migration tooling       | DG-57, DG-60                                                                       | in-progress |
| [DG-75](../completed/DG-75-personal-diagram-copies/item.md)         | Private diagram copies, provenance, and source restrictions        | DG-73, DG-74                                                                       | planned     |
| [DG-76](../completed/DG-76-proposal-approval-publication/item.md)   | Change proposals, owner self-approval, and atomic publication      | DG-75, DG-73                                                                       | planned     |
| [DG-77](../completed/DG-77-version-history-compare-restore/item.md) | Full saved history, YAML comparison, and restore as a new revision | DG-74, DG-73, DG-76                                                                | planned     |
| [DG-78](../completed/DG-78-azure-infrastructure/item.md)            | Repeatable Azure infrastructure and isolated environments          | DG-71, DG-57                                                                       | planned     |
| [DG-79](../completed/DG-79-automatic-release-deployment/item.md)    | Stable-release automatic deployment and application rollback       | DG-78, DG-61, DG-74, DG-72                                                         | planned     |
| [DG-80](../completed/DG-80-backup-restore/item.md)                  | Protected backups and verified one-hour/four-hour recovery         | DG-78, DG-74, DG-65                                                                | planned     |
| [DG-81](../completed/DG-81-managed-observability/item.md)           | Operational telemetry, audit, alerting, and service ownership      | DG-57, DG-78, DG-73                                                                | planned     |
| DG-83 (in the source repository)            | Production acceptance, release handover, and rollback rehearsal    | DG-56, DG-58, DG-59, DG-60, DG-61, DG-62, DG-64, DG-65, DG-77, DG-79, DG-80, DG-81 | planned     |
| [DG-100](../completed/DG-100-browser-editing-of-managed/item.md)      | Browser editing of managed diagrams (before the first Azure pilot) | DG-57, DG-74, DG-76                                                                | in-progress |
| [DG-126](../completed/DG-126-public-area-personal-folders/item.md) | Public area, fixed Personal folders and the in-place deployment upgrade | DG-109, DG-73 | planned |
| [DG-127](../completed/DG-127-sidebar-personal-shared-public/item.md) | Sidebar and Home by Personal, Shared and Public; Review and Trash last; no Recent | DG-126 | planned |
| [DG-128](../completed/DG-128-publish-into-public-folders/item.md) | Propose a new document into a Public folder through Review | DG-126, DG-127, DG-76 | planned |
| [DG-129](../completed/DG-129-catalog-as-governed-documents/item.md) | Public and Personal catalog as governed catalog-entry documents | DG-128, DG-108 | planned |

## V2 — postponed or allocated by the owner (13)

| Item                                       | Scope                                                                                                                                                                                                                                                         | Dependencies               | Status  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------- |
| [DG-29](../DG-29-catalog-panel-palette/item.md) | Catalog panel with drag-to-canvas and ⌘K command palette insert                                                                                                                                                                                               | DG-83, DG-24, DG-26        | planned |
| [DG-32](../DG-32-present-mode-v2/item.md)       | Present mode v2: full-screen, presenter window with speaker notes, story links, per-step PNG/SVG, WebM recording                                                                                                                                              | DG-83, DG-31               | planned |
| [DG-33](../DG-33-live-ops-layer/item.md)        | Live-ops layer: status dots/ghosting, phase slider, metrics in the card, story glow; legend entries                                                                                                                                                           | DG-83, DG-26, DG-25, DG-20 | planned |
| [DG-39](../DG-39-vendor-profiles/item.md)       | Vendor profiles from public material: SAP (repo), AWS, Azure, GCP technical + visual; Databricks pill set; the organization deck's 11 diagrams reproduced side by side                                                                                                | DG-83, DG-38               | planned |
| [DG-40](../DG-40-pptx-export/item.md)           | PPTX export with editable shapes (pptxgenjs): one slide per diagram or story step, both lenses                                                                                                                                                                | DG-83, DG-38               | planned |
| [DG-63](../DG-63-first-library-harvest/item.md) | First library harvest track (P4): open the repo roadmap track from the inventory — flow/architecture subpath, flow/spec core, group auto-fit, CanvasShell export, Legend swatches, layoutFlowElk group options — and re-point the app at the library versions | DG-83, DG-27, DG-28, DG-19 | planned |
| DG-66 (in the source repository)         | V2 employee enablement and adoption program                                                                                                                                                                                                                   | DG-83                      | planned |

## Optional capability — not a V1 gate (1)

| Item                                       | Scope                                                 | Dependencies               | Status  |
| ------------------------------------------ | ----------------------------------------------------- | -------------------------- | ------- |
| [DG-82](../completed/DG-82-hosted-mcp-authorization/item.md) | Optional authenticated hosted MCP using shared policy | DG-73, DG-74, DG-76, DG-64 | planned |

## Unscheduled — not a V1 gate (3)

| Item                             | Scope                                                                                                                                              | Dependencies                                           | Status  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------- |
| [DG-34](../completed/DG-34-closure/item.md)        | Closure: Atlas showcases, harvest inventory v2, assumptions confirmed, maintainer acceptance                                                       | DG-23, DG-27, DG-28, DG-29, DG-30, DG-31, DG-32, DG-33 | planned |
| [DG-41](../completed/DG-41-styles-page/item.md)    | Styles page + profile editor with live preview; folder settings; inspector Diagram section; MCP style.*; completions                               | DG-37, DG-22                                           | planned |
| [DG-42](../completed/DG-42-theme-bindings/item.md) | Theme bindings: hero + default profiles per theme family; AWS/Azure/GCP theme families app-side; neutral theme owner colouring; theme menu wording | DG-37                                                  | planned |

## Dependency and archive rules

- Internal V1 dependencies must resolve only to internal V1 items or already delivered archive items. No V2, unscheduled, or disabled optional capability may block launch.
- DG-56 folder administration follows server policy directly. Private-copy/proposal UI integration stays with DG-75/DG-76.
- DG-83 now depends directly on platform acceptance evidence; DG-66's formal onboarding/adoption program is V2 and depends on the V1 release instead.
- Existing authoring behavior, local mode, organization themes, compatibility fixes, and user data remain protected; V2 postponement removes no shipped feature.
- The [39 completed items](2026-10-02-completion-archive.md) remain archived. [V2 work](v2-backlog.md) is open, not completed or dropped.
- IDs are stable. Item status uses the bundle's values: planned, active (in progress), blocked, done (only under `Roadmap/completed/`, set by complete-roadmap) and archived (dropped). Update release membership, dependencies, the current plan and this index together.
- This roadmap is tracked in Git. Follow [execution guidance](execution-guidance.md); historical queues do not authorize work.
