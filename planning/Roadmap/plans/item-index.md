---
type: "Roadmap"
title: "Open item index"
description: "Every open roadmap item of 1 January 2027 by deliverable: its place in the order, what it still needs, its state and its size."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "active"
---

# Open item index

Written from the items on 1 January 2027: 89 open, in the eleven deliverables of the [implementation plan](2027-01-01-implementation-plan.md). The order is the "Ordered delivery" table of the [current roadmap](current.md); the rules for working are in the [execution guidance](execution-guidance.md).

How to read a row: **Place** is the item's `milestone` (round and lane). **Needs** lists only items that are still open; an item with "none" can start when its lane reaches it. **State** is the item's status and the milestones ticked in it.

The index before this one grouped 41 items by release (internal V1, V2, optional, unscheduled) and was last counted on 6 October 2026; nearly all of them are retired. It is in the history of this file.

## 1. Close what is open (Now)

Ten started items, most over half done, and five small ones: the release kit, the upgrade path, the convert image, the diagram tools, chart conversion, test time, two speed budgets and small fixes.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-597](../DG-597-test-time-parallel-db-fair-queue/item.md) | Test time: parallel DB suites, a fair gate queue and walk timing | Now | none | active, 7/11 | - |
| [DG-529](../DG-529-pack-test-kit-edition-checks/item.md) | Pack test kit covers the first edition's checks | Now | none | active, 5/6 | - |
| [DG-531](../DG-531-multi-release-upgrade/item.md) | Upgrade a hosted server across many releases | Now | none | active, 6/7 | - |
| [DG-578](../DG-578-convert-service-image-in/item.md) | Convert service image in every release | Now | none | active, 3/4 | - |
| [DG-164](../DG-164-diagram-tool-set-for/item.md) | Diagram tool set for the shared toolbar shell | Now | none | active, 2/3 | - |
| [DG-557](../DG-557-chart-conversion/item.md) | One-time conversion of existing charts | Now | none | active, 3/6 | - |
| [DG-62](../DG-62-performance-harness/item.md) | Managed workload capacity and browser performance budgets | Now | none | active, 2/6 | - |
| [DG-625](../DG-625-design-overview-ready-under/item.md) | Design overview: ready under 1 s from fewer reads in fewer stages | Now | none | planned, 3/5 | - |
| [DG-624](../DG-624-search-rest-under-20ms/item.md) | Search: the rest of a search under 20 ms, or a target that fits it | Now | none | planned, 0/5 | - |
| [DG-652](../DG-652-design-import-slide-layouts/item.md) | Slide layouts from an imported PowerPoint master | Now | none | active, 1/4 | - |
| [DG-651](../DG-651-design-import-large-files/item.md) | Design system import of files over 5 MiB | Now | none | planned, 0/5 | - |
| [DG-674](../DG-674-formulas-see-person-names/item.md) | Formulas see a person's name, not an internal id | Now | none | planned, 0/3 | - |
| [DG-675](../DG-675-app-files-compressed-and-cached/item.md) | The app's own files are compressed and kept by the browser | Now | none | planned, 0/3 | - |
| [DG-682](../DG-682-default-design-inside-design-area/item.md) | Default design stays inside the Design area | Now | none | planned, 0/2 | - |
| [DG-683](../DG-683-stale-suggestion-shown-text/item.md) | Every stale suggestion is approved as the text shown | Now | none | planned, 0/2 | - |

## 2. User tables launch (Round 1, lane A)

Forms and polls, downloads, Excel import, tables in documents, stories and charts, then the launch acceptance.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-593](../DG-593-table-in-other-assets/item.md) | Tables in documents, stories and charts | R1-A | none | active, 1/21 | - |
| [DG-590](../DG-590-table-forms-and-polls/item.md) | Forms and polls | R1-A | none | active, 0/13 | - |
| [DG-591](../DG-591-table-downloads/item.md) | Downloads of tables and workbooks | R1-A | none | active, 0/11 | - |
| [DG-592](../DG-592-table-excel-import/item.md) | Excel import into workbooks | R1-A | none | active, 0/11 | - |
| [DG-595](../DG-595-table-launch-acceptance/item.md) | User tables launch acceptance | R1-A | DG-590, DG-591, DG-592, DG-593 | planned, 0/8 | - |

## 3. Shared editor parts (Round 1, lane B)

One set of parts for every editor: the ground, then the table editor, pages, documents, where people meet, and canvases.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-676](../DG-676-shared-editor-parts-ground/item.md) | Shared editor parts: the ground | R1-B | none | planned, 0/19 | L |
| [DG-677](../DG-677-shared-editor-parts-table-editor/item.md) | Shared editor parts in the table editor | R1-B | DG-676 | planned, 0/7 | M |
| [DG-679](../DG-679-shared-editor-parts-pages/item.md) | Shared editor parts for pages of a site | R1-B | DG-676 | planned, 0/8 | M |
| [DG-678](../DG-678-shared-editor-parts-documents/item.md) | Shared editor parts in documents | R1-B | DG-676 | planned, 0/11 | L |
| [DG-681](../DG-681-shared-editor-parts-people/item.md) | Shared editor parts where people meet | R1-B | DG-676, DG-679 | planned, 0/7 | M |
| [DG-680](../DG-680-shared-editor-parts-canvases/item.md) | Shared editor parts on canvases | R1-B | DG-676, DG-677 | planned, 0/12 | L |

## 4. Governed reuse and Lineage (Round 1, lane C)

Two measurements and a study, then Lineage, look-alikes on create and the reuse rate, then standing, what changed, reach and the hold.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-684](../DG-684-reuse-baseline-measurements/item.md) | Reuse baseline: two measurements before the first slice | R1-C | none | planned, 0/5 | S |
| [DG-685](../DG-685-lineage-study/item.md) | Lineage study: the modal, the mark and the card from Atlas's own components | R1-C | none | planned, 0/12 | M |
| [DG-687](../DG-687-already-in-atlas/item.md) | Already in Atlas: look first when something new is made | R1-C | DG-684 | planned, 0/9 | L |
| [DG-686](../DG-686-lineage-mark-modal-list/item.md) | Lineage: the mark, the modal and the list | R1-C | DG-684, DG-685 | planned, 0/10 | L |
| [DG-692](../DG-692-reuse-rate/item.md) | The reuse rate | R1-C | DG-684 | planned, 0/4 | S |
| [DG-688](../DG-688-standing-and-confirm/item.md) | Standing and Confirm: who stands behind an asset, and is it still true | R1-C | DG-676, DG-679 | planned, 0/13 | L |
| [DG-689](../DG-689-changed-since-last-shown/item.md) | What changed since you last showed it | R1-C | DG-688 | planned, 0/7 | M |
| [DG-691](../DG-691-reach-receipt-requests/item.md) | Reach, receipt, requests and the weekly note | R1-C | DG-679, DG-681, DG-687, DG-688 | planned, 0/11 | L |
| [DG-690](../DG-690-hold-a-part/item.md) | Hold a part, and hold all for today | R1-C | DG-689 | planned, 0/9 | L |

## 5. Projects: picture and trial (Round 2, lane A)

Import a planning bundle, the project picture, and the two-week trial in which the owner decides what happens to the held project items.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-634](../DG-634-import-planning-bundle/item.md) | Import a planning bundle | R2-A | none | planned, 0/5 | M |
| [DG-646](../DG-646-project-picture/item.md) | Project picture from a planning folder | R2-A | DG-634 | planned, 0/9 | L |
| [DG-647](../DG-647-project-picture-trial/item.md) | Two-week trial of the project picture | R2-A | DG-646 | planned, 0/4 | S |

## 6. Atlas Sites (Round 2, lane B)

Page and site as new kinds of asset, built from owned assets and approved blocks. One item with 20 milestones.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-648](../DG-648-atlas-sites/item.md) | Atlas Sites: websites composed from owned assets and approved blocks | R2-B | DG-676, DG-677, DG-678, DG-679 | planned, 0/20 | L |

## 7. Live editing (Round 2, lane C)

Counters, the whiteboard editor study, four spikes, more than one replica, the contract, then live documents and the other kinds.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-653](../DG-653-draft-lock-counters/item.md) | Count how often the draft lock gets in the way | Now | none | planned, 0/5 | S |
| [DG-532](../DG-532-whiteboard-editor-study/item.md) | Whiteboard editor study and foundation decision | R2-C | none | active, 0/5 | - |
| [DG-655](../DG-655-live-spike-text-relay/item.md) | Live editing spike A: live text between replicas | R2-C | none | planned, 0/8 | M |
| [DG-656](../DG-656-live-spike-visual-editor/item.md) | Live editing spike B: the visual editor bridge | R2-C | none | planned, 0/8 | M |
| [DG-654](../DG-654-redis-and-shared-limits/item.md) | More than one app replica: Redis and limits counted once | R2-C | none | planned, 0/11 | L |
| [DG-657](../DG-657-live-spike-assistant/item.md) | Live editing spike C: an assistant in a live draft | R2-C | DG-655 | planned, 0/10 | M |
| [DG-658](../DG-658-live-spike-load/item.md) | Live editing spike D: load | R2-C | DG-655 | planned, 0/8 | M |
| [DG-659](../DG-659-live-editing-contract/item.md) | Live editing contract, mockups and work packages | R2-C | DG-653, DG-655, DG-656, DG-657, DG-658 | planned, 0/12 | M |
| [DG-660](../DG-660-live-documents/item.md) | Live documents: people and assistants in one draft | R2-C | DG-654, DG-659, DG-665 | planned, 0/15 | L |
| [DG-627](../DG-627-long-offline-editing-of/item.md) | Long offline editing of shared drafts | R2-C | DG-660 | planned, 0/6 | M |
| [DG-661](../DG-661-live-object-kinds/item.md) | Live editing for diagrams, charts, stories and whiteboards | R2-C | DG-164, DG-660 | planned, 0/8 | L |
| [DG-662](../DG-662-live-fields-remaining-kinds/item.md) | Live editing for field pages and the remaining kinds | R2-C | DG-661 | planned, 0/5 | L |
| [DG-672](../DG-672-presence-beyond-the-open-asset/item.md) | Presence beyond the open asset | R2-C | DG-660, DG-663, DG-665 | planned, 0/8 | M |
| [DG-530](../DG-530-real-time-asset-collaboration/item.md) | Real-time collaboration across Atlas assets | R2-C | none | active, 1/7 | - |

## 8. People in the interface (Round 3, lane A)

The contract and design target, name, card and list, then facts, status, who has seen, reactions, team mentions and the profile panel.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-663](../DG-663-people-parts-contract/item.md) | People parts: contract and design target | R2-A | none | planned, 0/7 | M |
| [DG-665](../DG-665-person-name-card-people-list/item.md) | Name, card and people list | R2-A | none | planned, 0/9 | M |
| [DG-666](../DG-666-person-facts-and-reach/item.md) | Person facts: role, team, local time, account state | R3-A | DG-663, DG-665 | planned, 0/9 | M |
| [DG-667](../DG-667-status-active-or-out/item.md) | Status: Active or Out | R3-A | DG-663, DG-665 | planned, 0/7 | S |
| [DG-668](../DG-668-who-has-seen-an-asset/item.md) | Who has seen an asset | R3-A | DG-663, DG-665 | planned, 0/10 | M |
| [DG-669](../DG-669-comment-reactions-and-assignment/item.md) | Comments: reactions and assignment | R3-A | DG-663, DG-665 | planned, 0/8 | M |
| [DG-670](../DG-670-team-mentions-grouped-notifications/item.md) | Team mentions and grouped notifications | R3-A | DG-663, DG-665 | planned, 0/7 | M |
| [DG-671](../DG-671-profile-panel/item.md) | Profile panel | R3-A | DG-666 | planned, 0/9 | M |

## 9. Projects with templates (Round 3, lane B)

The project contract, folder copy, export, references, the project page, templates, plan, review, the agent brief and the launch acceptance.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-630](../DG-630-project-contract-v2/item.md) | Project contract, version two | R3-B | DG-647 | planned, 0/5 | M |
| [DG-631](../DG-631-folder-copy-relinking/item.md) | Folder copy with relinking | R3-B | DG-647 | planned, 0/6 | L |
| [DG-635](../DG-635-agent-identity-keys/item.md) | Agent identity on keys | R3-B | DG-647 | planned, 0/5 | M |
| [DG-633](../DG-633-open-export/item.md) | Open export of a folder, project or workspace | R3-B | DG-647 | planned, 0/7 | L |
| [DG-632](../DG-632-reference-pins/item.md) | Pins on every reference | R3-B | DG-647, DG-690, DG-691 | planned, 0/6 | L |
| [DG-636](../DG-636-project-page-home/item.md) | One project page: Home and margin | R3-B | DG-630 | planned, 0/8 | L |
| [DG-637](../DG-637-project-templates-research-empty/item.md) | Project templates: Research and Empty | R3-B | DG-630, DG-631 | planned, 0/7 | L |
| [DG-638](../DG-638-your-projects-sidebar/item.md) | Your projects in the sidebar | R3-B | DG-636 | planned, 0/4 | S |
| [DG-639](../DG-639-template-updates-proposal/item.md) | Template updates as one proposal | R3-B | DG-632, DG-637 | planned, 0/5 | M |
| [DG-640](../DG-640-plan-rules-software-delivery/item.md) | Plan rules and the Software delivery template | R3-B | DG-637 | planned, 0/7 | L |
| [DG-641](../DG-641-plan-view-item-page/item.md) | Plan view and item page | R3-B | DG-636, DG-640, DG-632 | planned, 0/7 | L |
| [DG-642](../DG-642-project-review-view/item.md) | Review view | R3-B | DG-636, DG-640 | planned, 0/6 | M |
| [DG-643](../DG-643-agent-brief-actions/item.md) | Agent brief and agent actions over MCP | R3-B | DG-632, DG-635, DG-640 | planned, 0/8 | L |
| [DG-644](../DG-644-repository-link-plan-mirror/item.md) | Repository link and plan mirror | R3-B | DG-633, DG-643 | planned, 0/6 | M |
| [DG-645](../DG-645-projects-launch-acceptance/item.md) | Projects launch acceptance | R3-B | DG-634, DG-638, DG-639, DG-641, DG-642, DG-644 | planned, 0/7 | M |

## 10. Pilot and operations (Alongside)

The steps only the owner or a live system can do, permanent purge, on brand by default, the Vercel test and the edition repository.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-456](../DG-456-pilot-acceptance/item.md) | Pilot acceptance: the steps only the owner or a live system can do | Alongside | none | active, 4/167 | - |
| [DG-125](../DG-125-permanent-purge/item.md) | Permanent purge under approved retention | Alongside | none | active, 2/3 | - |
| [DG-610](../DG-610-design-system-restrictions/item.md) | On brand by default, off brand per asset | Alongside | none | planned, 0/5 | - |
| [DG-404](../DG-404-run-the-vercel-deployment/item.md) | Run the Vercel deployment test | Alongside | none | planned, 0/3 | - |
| [DG-394](../DG-394-convert-the-first-edition/item.md) | Convert the first edition from a fork to an edition repository | Alongside | DG-529, DG-531 | planned, 0/4 | - |

## 11. Later (Later)

Six items of the V2 backlog and two on hold. Parked by the owner; outside the order.

| Item | Scope | Place | Needs | State | Size |
| --- | --- | --- | --- | --- | --- |
| [DG-29](../DG-29-catalog-panel-palette/item.md) | Catalog panel with drag-to-canvas and ⌘K command palette insert | Later | none | on hold, 0/0 | - |
| [DG-32](../DG-32-present-mode-v2/item.md) | Present mode v2: full-screen, presenter window with speaker notes, story links, per-step PNG/SVG, WebM recording | Later | none | on hold, 0/0 | - |
| [DG-33](../DG-33-live-ops-layer/item.md) | Live-ops layer: status dots/ghosting, phase slider, metrics in the card, story glow; legend entries | Later | none | on hold, 0/0 | - |
| [DG-39](../DG-39-vendor-profiles/item.md) | Vendor profiles from public material: SAP (repo), AWS, Azure, GCP technical + visual; Databricks pill set; the organization deck's 11 diagrams reproduced side by side | Later | none | on hold, 0/0 | - |
| [DG-40](../DG-40-pptx-export/item.md) | PPTX export with editable shapes (pptxgenjs): one slide per diagram or story step, both lenses | Later | none | on hold, 0/0 | - |
| [DG-63](../DG-63-first-library-harvest/item.md) | First library harvest track (P4): open the repo roadmap track from the inventory — flow/architecture subpath, flow/spec core, group auto-fit, CanvasShell export, Legend swatches, layoutFlowElk group options — and re-point the app at the library versions | Later | none | on hold, 0/0 | - |
| [DG-455](../DG-455-phone-presenter-remote/item.md) | A follower device and a phone remote for a story | Later | none | on hold, 0/2 | - |
| [DG-148](../DG-148-document-wysiwyg-editing/item.md) | WYSIWYG document editing with live embeds | Later | none | on hold, 0/2 | - |

## Rules

- IDs are stable. Item status uses the bundle's values: planned, active (in progress), blocked (parked or on hold, with the reason in the item's log), done (only under `Roadmap/completed/`, set by complete-roadmap) and archived (dropped).
- When an item is retired, its row leaves this index in the same change; when an item is added, it gets a row, a `milestone` and a place in the ordered delivery.
- A dependency named here wins over the order of delivery.
- This roadmap is tracked in Git. Follow the [execution guidance](execution-guidance.md); historical queues do not authorize work.
