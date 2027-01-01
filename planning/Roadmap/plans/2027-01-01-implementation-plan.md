---
type: "Roadmap"
title: "Implementation plan for the open roadmap: eleven deliverables in three lanes"
description: "All 89 open roadmap items of 1 January 2027 grouped into eleven deliverables and put in one order: close what is open, then three lanes side by side over three rounds (tables launch, shared editor parts and governed reuse first), the owner's pilot steps alongside, and eight items parked. Records the five owner decisions behind the order, the dependencies between deliverables, and what was found while reading the items."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T18:34:55Z"
status: "active"
---

# Implementation plan for the open roadmap

1 January 2027. The owner asked for a look at every open roadmap item, a grouping into larger deliverables and an implementation plan. 89 items were open: 16 active, 71 planned, 2 on hold. This plan groups them into eleven deliverables and orders them. It replaces the stage table M0 to M5 as the order of delivery in the [current roadmap](current.md). Nothing in it is shipped.

## The owner's decisions behind the order

Asked as five questions on 1 January 2027, each with the arguments for and against.

| Question | Decided | Not chosen |
| --- | --- | --- |
| How much runs side by side | **Close what is open, then three lanes at a time** | Two lanes until both are done; everything that is ready |
| Which deliverable leads beside the tables launch and the editor parts | **Governed reuse and Lineage** | Atlas Sites; live editing; people in the interface |
| What takes a lane when it is free | **After tables: the project picture and its trial, then people. After editor parts: Sites. After reuse: live editing** | People before the trial; live editing early |
| The six V2 items and the two on hold | **Parked in "Later", outside the order; the dead dependency on DG-83 removed** | Review each now; leave as they are |
| Where the order lives | **In the "Ordered delivery" table of the current roadmap, which the runner follows** | A plan beside an unchanged table |

## The eleven deliverables

| # | Deliverable | When | Lane | Items | State |
| --- | --- | --- | --- | --- | --- |
| 1 | **Close what is open** | Now | none | 15 | 8 active, 7 planned; 32 of 72 milestones met |
| 2 | **User tables launch** | Round 1 | A | 5 | 4 active, 1 planned; 1 of 64 milestones met |
| 3 | **Shared editor parts** | Round 1 | B | 6 | 6 planned; 0 of 64 milestones met |
| 4 | **Governed reuse and Lineage** | Round 1 | C | 9 | 9 planned; 0 of 80 milestones met |
| 5 | **Projects: picture and trial** | Round 2 | A | 3 | 3 planned; 0 of 18 milestones met |
| 6 | **Atlas Sites** | Round 2 | B | 1 | 1 planned; 0 of 20 milestones met |
| 7 | **Live editing** | Round 2 | C | 14 | 2 active, 12 planned; 1 of 116 milestones met |
| 8 | **People in the interface** | Round 3 | A | 8 | 8 planned; 0 of 66 milestones met |
| 9 | **Projects with templates** | Round 3 | B | 15 | 15 planned; 0 of 94 milestones met |
| 10 | **Pilot and operations** | Alongside | none | 5 | 2 active, 3 planned; 6 of 182 milestones met |
| 11 | **Later** | Later | none | 8 | 8 on hold; 0 of 4 milestones met |

## The order

### Now: close what is open

One lane by itself, before the three lanes open.

**Close what is open.** Ten started items, most over half done, and five small ones: the release kit, the upgrade path, the convert image, the diagram tools, chart conversion, test time, two speed budgets and small fixes.

Order: [DG-597](/Roadmap/DG-597-test-time-parallel-db-fair-queue/item.md) Test time, [DG-529](/Roadmap/DG-529-pack-test-kit-edition-checks/item.md) Pack test kit covers the first edition's checks, [DG-531](/Roadmap/DG-531-multi-release-upgrade/item.md) Upgrade a hosted server across many releases, [DG-578](/Roadmap/DG-578-convert-service-image-in/item.md) Convert service image in every release, [DG-164](/Roadmap/DG-164-diagram-tool-set-for/item.md) Diagram tool set for the shared toolbar shell, [DG-557](/Roadmap/DG-557-chart-conversion/item.md) One-time conversion of existing charts, [DG-62](/Roadmap/DG-62-performance-harness/item.md) Managed workload capacity and browser performance budgets, [DG-625](/Roadmap/DG-625-design-overview-ready-under/item.md) Design overview, [DG-624](/Roadmap/DG-624-search-rest-under-20ms/item.md) Search, [DG-652](/Roadmap/completed/DG-652-design-import-slide-layouts/item.md) Slide layouts from an imported PowerPoint master, [DG-651](/Roadmap/DG-651-design-import-large-files/item.md) Design system import of files over 5 MiB, [DG-674](/Roadmap/DG-674-formulas-see-person-names/item.md) Formulas see a person's name, not an internal id, [DG-675](/Roadmap/DG-675-app-files-compressed-and-cached/item.md) The app's own files are compressed and kept by the browser, [DG-682](/Roadmap/completed/DG-682-default-design-inside-design-area/item.md) Default design stays inside the Design area, [DG-683](/Roadmap/DG-683-stale-suggestion-shown-text/item.md) Every stale suggestion is approved as the text shown.

Done when: Every started item is retired or its blocker is named. Test time comes first, because it shortens every later proof run.

### Round 1: three lanes

**Lane A. User tables launch.** Forms and polls, downloads, Excel import, tables in documents, stories and charts, then the launch acceptance.

Order: [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md) Tables in documents, stories and charts, [DG-590](/Roadmap/DG-590-table-forms-and-polls/item.md) Forms and polls, [DG-591](/Roadmap/DG-591-table-downloads/item.md) Downloads of tables and workbooks, [DG-592](/Roadmap/DG-592-table-excel-import/item.md) Excel import into workbooks, [DG-595](/Roadmap/DG-595-table-launch-acceptance/item.md) User tables launch acceptance.

Done when: DG-595, the launch acceptance, is retired.

**Lane B. Shared editor parts.** One set of parts for every editor: the ground, then the table editor, pages, documents, where people meet, and canvases.

Order: [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) Shared editor parts, [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md) Shared editor parts in the table editor, [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) Shared editor parts for pages of a site, [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md) Shared editor parts in documents, [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md) Shared editor parts where people meet, [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md) Shared editor parts on canvases.

Done when: All six retired. DG-679 and DG-681 come before DG-678 and DG-680, because Sites and reuse wait for them.

**Lane C. Governed reuse and Lineage.** Two measurements and a study, then Lineage, look-alikes on create and the reuse rate, then standing, what changed, reach and the hold.

Order: [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) Reuse baseline, [DG-685](/Roadmap/DG-685-lineage-study/item.md) Lineage study, [DG-687](/Roadmap/DG-687-already-in-atlas/item.md) Already in Atlas, [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md) Lineage, [DG-692](/Roadmap/DG-692-reuse-rate/item.md) The reuse rate, [DG-688](/Roadmap/DG-688-standing-and-confirm/item.md) Standing and Confirm, [DG-689](/Roadmap/DG-689-changed-since-last-shown/item.md) What changed since you last showed it, [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md) Reach, receipt, requests and the weekly note, [DG-690](/Roadmap/DG-690-hold-a-part/item.md) Hold a part, and hold all for today.

Done when: All nine retired. The first five need no editor parts; DG-688 and DG-691 start when DG-676, DG-679 and DG-681 have landed.

### Round 2: as each lane frees

A lane moves on when its deliverable of round 1 is done; the three do not wait for each other.

**Lane A. Projects: picture and trial.** Import a planning bundle, the project picture, and the two-week trial in which the owner decides what happens to the held project items.

Order: [DG-634](/Roadmap/DG-634-import-planning-bundle/item.md) Import a planning bundle, [DG-646](/Roadmap/DG-646-project-picture/item.md) Project picture from a planning folder, [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture.

Done when: The trial is decided: build, change or drop for each held project item.

**Lane B. Atlas Sites.** Page and site as new kinds of asset, built from owned assets and approved blocks. One item with 20 milestones.

Order: [DG-648](/Roadmap/DG-648-atlas-sites/item.md) Atlas Sites.

Done when: DG-648 is split into its items first, then built. It needs DG-676 to DG-679.

**Lane C. Live editing.** Counters, the whiteboard editor study, four spikes, more than one replica, the contract, then live documents and the other kinds.

Order: [DG-653](/Roadmap/DG-653-draft-lock-counters/item.md) Count how often the draft lock gets in the way, [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md) Whiteboard editor study and foundation decision, [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md) Live editing spike A, [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md) Live editing spike B, [DG-654](/Roadmap/DG-654-redis-and-shared-limits/item.md) More than one app replica, [DG-657](/Roadmap/DG-657-live-spike-assistant/item.md) Live editing spike C, [DG-658](/Roadmap/DG-658-live-spike-load/item.md) Live editing spike D, [DG-659](/Roadmap/DG-659-live-editing-contract/item.md) Live editing contract, mockups and work packages, [DG-660](/Roadmap/DG-660-live-documents/item.md) Live documents, [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md) Long offline editing of shared drafts, [DG-661](/Roadmap/DG-661-live-object-kinds/item.md) Live editing for diagrams, charts, stories and whiteboards, [DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md) Live editing for field pages and the remaining kinds, [DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md) Presence beyond the open asset, [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md) Real-time collaboration across Atlas assets.

Done when: DG-530, the parent, is retired. DG-653 starts now, because its counters need weeks of use before they say anything.

### Round 3

**Lane A. People in the interface.** The contract and design target, name, card and list, then facts, status, who has seen, reactions, team mentions and the profile panel.

Order: [DG-663](/Roadmap/DG-663-people-parts-contract/item.md) People parts, [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md) Name, card and people list, [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md) Person facts, [DG-667](/Roadmap/DG-667-status-active-or-out/item.md) Status, [DG-668](/Roadmap/DG-668-who-has-seen-an-asset/item.md) Who has seen an asset, [DG-669](/Roadmap/DG-669-comment-reactions-and-assignment/item.md) Comments, [DG-670](/Roadmap/DG-670-team-mentions-grouped-notifications/item.md) Team mentions and grouped notifications, [DG-671](/Roadmap/DG-671-profile-panel/item.md) Profile panel.

Done when: All eight retired. DG-663 and DG-665 are pulled forward if live editing reaches DG-660 first.

**Lane B. Projects with templates.** The project contract, folder copy, export, references, the project page, templates, plan, review, the agent brief and the launch acceptance.

Order: [DG-630](/Roadmap/DG-630-project-contract-v2/item.md) Project contract, version two, [DG-631](/Roadmap/DG-631-folder-copy-relinking/item.md) Folder copy with relinking, [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md) Agent identity on keys, [DG-633](/Roadmap/DG-633-open-export/item.md) Open export of a folder, project or workspace, [DG-632](/Roadmap/DG-632-reference-pins/item.md) Pins on every reference, [DG-636](/Roadmap/DG-636-project-page-home/item.md) One project page, [DG-637](/Roadmap/DG-637-project-templates-research-empty/item.md) Project templates, [DG-638](/Roadmap/DG-638-your-projects-sidebar/item.md) Your projects in the sidebar, [DG-639](/Roadmap/DG-639-template-updates-proposal/item.md) Template updates as one proposal, [DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md) Plan rules and the Software delivery template, [DG-641](/Roadmap/DG-641-plan-view-item-page/item.md) Plan view and item page, [DG-642](/Roadmap/DG-642-project-review-view/item.md) Review view, [DG-643](/Roadmap/DG-643-agent-brief-actions/item.md) Agent brief and agent actions over MCP, [DG-644](/Roadmap/DG-644-repository-link-plan-mirror/item.md) Repository link and plan mirror, [DG-645](/Roadmap/DG-645-projects-launch-acceptance/item.md) Projects launch acceptance.

Done when: Only what the trial says to build. DG-645, the launch acceptance, is retired.

### Alongside

**Pilot and operations.** The steps only the owner or a live system can do, permanent purge, on brand by default, the Vercel test and the edition repository.

Order: [DG-456](/Roadmap/DG-456-pilot-acceptance/item.md) Pilot acceptance, [DG-125](/Roadmap/DG-125-permanent-purge/item.md) Permanent purge under approved retention, [DG-610](/Roadmap/DG-610-design-system-restrictions/item.md) On brand by default, off brand per asset, [DG-404](/Roadmap/DG-404-run-the-vercel-deployment/item.md) Run the Vercel deployment test, [DG-394](/Roadmap/DG-394-convert-the-first-edition/item.md) Convert the first edition from a fork to an edition repository.

Done when: Runs beside the lanes at the owner's pace. DG-610 and DG-404 are ordinary build work and fill a gap in any lane.

### Later: parked

**Later.** Six items of the V2 backlog and two on hold. Parked by the owner; outside the order.

Order: [DG-29](/Roadmap/DG-29-catalog-panel-palette/item.md) Catalog panel with drag-to-canvas and ⌘K command palette insert, [DG-32](/Roadmap/DG-32-present-mode-v2/item.md) Present mode v2, [DG-33](/Roadmap/DG-33-live-ops-layer/item.md) Live-ops layer, [DG-39](/Roadmap/DG-39-vendor-profiles/item.md) Vendor profiles from public material, [DG-40](/Roadmap/DG-40-pptx-export/item.md) PPTX export with editable shapes (pptxgenjs), [DG-63](/Roadmap/DG-63-first-library-harvest/item.md) First library harvest track (P4), [DG-455](/Roadmap/DG-455-phone-presenter-remote/item.md) A follower device and a phone remote for a story, [DG-148](/Roadmap/DG-148-document-wysiwyg-editing/item.md) WYSIWYG document editing with live embeds.

Done when: Each comes back only when the owner lifts its hold.

## The picture

```text
            Lane A                    Lane B                   Lane C
Now         ----------------- Close what is open (15) -----------------
Round 1     User tables launch (5)    Shared editor parts (6)  Governed reuse and Lineage (9)
Round 2     Project picture, trial (3) Atlas Sites (1)         Live editing (14)
Round 3     People (8)                Projects with templates (15), if the trial says build
Alongside   Pilot and operations (5), at the owner's pace
Later       8 parked items
```

## Dependencies between deliverables

An item never starts before the items it needs are retired; this rule wins over the order above.

| From | To | Items |
| --- | --- | --- |
| Close what is open | Pilot and operations | DG-394 needs DG-529; DG-394 needs DG-531 |
| Close what is open | Live editing | DG-661 needs DG-164 |
| Shared editor parts | Atlas Sites | DG-648 needs DG-676; DG-648 needs DG-677; DG-648 needs DG-678; DG-648 needs DG-679 |
| Shared editor parts | Governed reuse and Lineage | DG-688 needs DG-676; DG-688 needs DG-679; DG-691 needs DG-679; DG-691 needs DG-681 |
| Governed reuse and Lineage | Projects with templates | DG-632 needs DG-690; DG-632 needs DG-691 |
| Projects: picture and trial | Projects with templates | DG-645 needs DG-634; DG-630 needs DG-647; DG-631 needs DG-647; DG-632 needs DG-647; DG-633 needs DG-647; DG-635 needs DG-647 |
| People in the interface | Live editing | DG-672 needs DG-663; DG-660 needs DG-665; DG-672 needs DG-665 |

What follows from them:

- **Shared editor parts is the hinge.** Atlas Sites, Standing and Confirm (DG-688) and Reach (DG-691) wait for it. Inside it, DG-679 and DG-681 are built before DG-678 and DG-680 for that reason.
- **DG-665 before DG-660.** Live documents need "Name, card and people list". The runner's order places DG-663 and DG-665 straight after the project picture for that reason.
- **The trial is the owner's time, not a builder's.** Lane A goes on to people while the two weeks run.
- **Projects with templates is conditional.** Its fifteen items stay on hold until the trial is decided; DG-632 also needs the hold (DG-690) and the reach (DG-691).
- **DG-653 starts now,** although it belongs to live editing: its counters need weeks of use.

## How the runner takes this order

The runner ranks items by their first mention under "Ordered delivery" in the current roadmap. That section opens with one line that interleaves the three lanes, so a batch takes one item of each lane and not five of the first.

The runner's default release was `internal-v1`, which shows two items (DG-62 and DG-125), because 79 of the 89 open items carry no release and 8 carry `v2`. On 1 January 2027 the owner had the default changed to `all` in the skill, its command and its listing script; the eight parked items are on hold and are not taken.

The runner knows ranks, not rounds: with more than three builders it reaches into the next round as soon as items there are ready. Three builders, or a named list of items, keep it to the lanes.

## For builders

The rules are in the [execution guidance](execution-guidance.md). Each open item carries its place in its frontmatter as `milestone`: Now, R1-A, R1-B, R1-C, R2-A, R2-B, R2-C, R3-A, R3-B, Alongside or Later. The [open item index](item-index.md) lists every item with what it needs.

| Deliverable | Start with | Read first | Only the owner can do |
| --- | --- | --- | --- |
| Close what is open | DG-597, then any started item; the unticked milestones of each item are what is left | the item | nothing |
| User tables launch | DG-593, DG-590, DG-591 and DG-592 are all started; DG-595 last | [user tables plan](2026-12-18-user-tables-plan.md) | arranging the five-person test of DG-595 |
| Shared editor parts | DG-676, alone; then DG-677 and DG-679 | [shared editor parts plan](2027-01-01-shared-editor-parts-plan.md) | a yes to any control the design target does not show (house rule) |
| Governed reuse and Lineage | DG-684 and DG-685 together | [governed reuse plan](2027-01-01-governed-reuse-plan.md), then the [owner decisions](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md); where the contract draft differs, the items are right | running the two measurement scripts on the hosted database (DG-684) |
| Projects: picture and trial | DG-634, then DG-646 | [projects plan](2026-12-22-projects-with-templates-plan.md) | the two weeks of use and the decision (DG-647) |
| Atlas Sites | splitting DG-648 into items with the bundle's tool; nothing is built from the one item | the item, then the spec it names | what the item lists under "To settle at the start" |
| Live editing | DG-653 now; then DG-532, DG-655 and DG-656, which need nothing | [live editing plan](2026-12-31-live-editing-plan.md) | the named desktop and the physical tablet of the study (DG-532) |
| People in the interface | DG-663 and DG-665, straight after the project picture | [people plan](2026-12-31-people-parts-plan.md) | nothing |
| Projects with templates | nothing until the trial's decision is in the log of DG-647 | [projects plan](2026-12-22-projects-with-templates-plan.md) | build, change or drop for each item |
| Pilot and operations | DG-610 and DG-404 when a lane has a gap | the item | the steps of DG-456; the retention periods for DG-125 |
| Later | nothing; each item is on hold | | lifting a hold |

## Found while reading the items

- The stage table M0 to M5 ordered work that is retired, and DG-83, its last stage, exists neither as an open nor as a retired item here. Acceptance of the pilot is DG-456.
- Size labels exist only on the 53 items written since 22 December 2026, and none of those is retired yet, so there is no measure of what S, M or L takes here. Between 8 and 101 items a week were retired in the last eight weeks. This plan gives an order and no dates.
- DG-648 is one item with 20 milestones. It has to be split before it is built.
- DG-456 has 4 of 167 steps met. They are the owner's or a live system's; no builder can close them.
- DG-148 waits for a release of the component library; DG-455 is on hold by the owner's decision of 24 November 2026.

## Linked plans

[User tables](2026-12-18-user-tables-plan.md), [shared editor parts](2027-01-01-shared-editor-parts-plan.md), [governed reuse](2027-01-01-governed-reuse-plan.md), [projects with templates](2026-12-22-projects-with-templates-plan.md), [live editing](2026-12-31-live-editing-plan.md), [people in the interface](2026-12-31-people-parts-plan.md), [whiteboards](2026-12-05-whiteboards-plan.md), [V2 backlog](v2-backlog.md). Each keeps the order inside its deliverable; this plan orders the deliverables.
