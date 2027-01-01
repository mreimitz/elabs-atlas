---
type: "Roadmap"
title: "Current roadmap"
description: "Current delivery order and direction of Atlas."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "active"
---

# Current roadmap

Imported on 2026-11-15 from the source repository, reworded without the previous organization's names; the items that served only its own deployment stay there. DG-359 (neutral-pack test expectations) is this repository's own.

Updated 2026-10-03 with reviewed implementation progress; the owner's reprioritization remains unchanged.

## Direction and authorization

**Order of open work (owner decisions 2027-01-01).** All 89 open items are grouped into eleven deliverables and ordered in "Ordered delivery" below: close what is open, then three lanes side by side over three rounds, the pilot steps alongside, eight items parked. The [implementation plan](2027-01-01-implementation-plan.md) explains it and the [execution guidance](execution-guidance.md) says how builders work in it. The paragraphs that follow record how V1 was directed; they stay as the record.

**Internal V1 is the professional organization employee platform.** The immediate outcome is secure sign-in, managed folder access, durable collaboration/history, automatic safe releases, and recoverable operation. New authoring conveniences, presenter features, vendor expansion, library harvest, and formal onboarding/adoption do not compete with that outcome.

The owner explicitly postponed **DG-29, DG-32, DG-33, DG-39, DG-40, DG-63, and DG-66 to V2**, and on 2026-10-04 allocated the diagram-kind items **DG-91…DG-96** directly into V2 as a parallel authoring track; DG-91 (kind spine) and DG-92 (sequence kind) were delivered and retired the same day, DG-93 (marketecture kind) and DG-94 (process kind) on 2026-10-05, DG-95 (ERD kind) and DG-96 (tree kind) on 2026-10-06, with the ERD import's re-proof on the real Demo Banking model tracked as DG-101. They are preserved under [v2/](v2-backlog.md). On 2026-10-14 the owner added the document track **DG-136…DG-148** (from RS-10: a governed Markdown Document that references diagrams, stories, elements, catalog entries, documents and images) to V2 as another parallel authoring track, first slice the presales solution design (DG-136…DG-141). No internal V1 item may depend on them directly or transitively. DG-34/41/42 remain unscheduled; DG-82 remains optional and disabled unless separately scoped.

The owner authorized implementation with subagents on 2026-10-02. DG-71 and DG-57 are in progress, beginning with contracts and an isolated managed server/container foundation. Azure provisioning, release promotion, and production deployment have not started. Current user instructions override older execution prompts.

**First Azure deployment is a small employee pilot (owner decision 2026-10-05).** Browser editing of managed diagrams ([DG-100](../completed/DG-100-browser-editing-of-managed/item.md)) is built first, because the hosted app could otherwise only show diagrams; hosted editing autosaves on change as local mode does (owner decision, same day, accepting many small revisions). The pilot then follows [Deploy Atlas to Azure](../../../docs/deploy-to-azure.md) once the G-AZURE, G-IDENTITY, G-DEPLOYMENT and G-OPS approvals exist. The other V1 items reach the pilot through automatic releases; DG-83 still gates the full V1 acceptance and handover.

**One hosted runtime (owner decision 2026-10-10).** The file-based local mode is retired: everyone, the owner included, runs the hosted server, locally through `pnpm dev:managed` with test sign-in. Before anything local-only is removed, hosted Atlas gains what only local mode had: copies and starter content on every server ([DG-109](../completed/DG-109-hosted-copies-and-starter-content/item.md); no per-person copy limit, same starter content everywhere), the component lifecycle ([DG-110](../completed/DG-110-hosted-component-lifecycle/item.md)), the remaining browser features ([DG-111](../completed/DG-111-hosted-ui-feature-parity/item.md)) and MCP parity ([DG-112](../completed/DG-112-hosted-mcp-parity/item.md)). [DG-113](../completed/DG-113-retire-local-file-mode/item.md) then removes local mode, and its CI parity guard starts immediately. PRODUCT.md policy N2 and release gate 8 change with DG-113.

**Three areas (owner decision 2026-10-10, evening).** Content is organised as Personal (permanent Diagrams and Components folders plus the person's own folders), Shared (folders the person was invited to) and Public (one administrator-owned area per server with the fixed folders Diagrams, Components, Templates, Examples and Catalog). Publishing means proposing a Personal document into a Public folder for administrator approval in Review; Review and Trash close the sidebar above the account footer and Recent is removed. [DG-126](../completed/DG-126-public-area-personal-folders/item.md) built the areas, [DG-127](../completed/DG-127-sidebar-personal-shared-public/item.md) reorganised the sidebar and [DG-128](../completed/DG-128-publish-into-public-folders/item.md) lets proposals create new Public documents; all three are in main and retired (2026-10-11). The in-place Docker Desktop upgrade was dropped because Atlas is live on Azure (owner decision 2026-10-11). [DG-129](../completed/DG-129-catalog-as-governed-documents/item.md) moved the catalog into the same model and was retired on 2026-10-26, accepted as built; the plan is [2026-10-10-personal-shared-public-areas-plan.md](2026-10-10-personal-shared-public-areas-plan.md).

## Reading order and release vocabulary

Since 2027-01-01: [PRODUCT.md](../../../PRODUCT.md) -> "Ordered delivery" in this file -> [implementation plan](2027-01-01-implementation-plan.md) -> [execution guidance](execution-guidance.md) -> the plan of the deliverable -> the selected item, with the [open item index](item-index.md) for what it needs. The chain for V1 was:

[PRODUCT.md](../../../PRODUCT.md) -> [internal V1 delivery plan](2026-10-02-internal-v1-delivery-plan.md) -> [Azure architecture](../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md) -> this file -> [item index](item-index.md) -> the selected work package.

Internal V1/V2 describe the upcoming managed-platform delivery order. They do not rename the already delivered historical R0/R1 local milestones or promise a package semantic version. Older plans titled “Atlas v2” remain historical feature designs, not the current V2 schedule.

## Accepted business baseline

- Approximately 400 approved organization employees, 5–10 concurrent; Entra company-group eligibility; no employee GitHub accounts.
- Access from anywhere under the organization sign-in/security policies; existing corporate Azure subscription.
- Folder rights inherit by default, with explicitly restricted subfolders. Diagram ownership never bypasses folder access.
- Users privately adapt published diagrams and submit immutable revisions for approval. Managed copies/duplicates follow source-access revocation.
- Assigned diagram owner or folder owner may approve, including their own proposal; publication and audit are atomic.
- Keep every saved version while the document exists; compare and restore without rewriting history.
- Downloads are permitted and become ungoverned copies; no recall or enforceable reimport-lineage promise.
- Every eligible stable application release deploys automatically after checks; stop/rollback on failure without erasing user data.
- In-region recovery: <=1 hour lost saved work, <=4 hours restoration. Regional disaster recovery remains a separate decision.

## Architecture and safeguards

Modest single-region hosting on Azure Container Apps with one production environment and no separate test environment (owner decisions 2026-10-05, recorded in DG-78; the concept's App Service slots are superseded by zero-traffic revisions), PostgreSQL immutable YAML revisions, private object storage for assets (not provisioned yet), managed identities, protected backups including a nightly git backup, and explicit workflow-controlled revision promotion. Git serves software releases; production document data stays outside the application image/repository. A modular production service shares contracts/spec code with the local adapter.

Preserve shipped local functionality, the organization Bright/Dark/System, src/compat, patches, and read-only guards. Do not expose Vite middleware or unauthenticated local MCP. Security, audit, migration safety, accessibility, and operations are acceptance criteria from the first slice, not late optional additions.

## Ordered delivery

Order set by the owner on 2027-01-01, from the [implementation plan](2027-01-01-implementation-plan.md): close what is open, then three lanes side by side; when a lane is free, its next deliverable starts. Item dependencies win over this order. The runner lists every release by default since that day.

Runner order, the three lanes interleaved: DG-597, DG-529, DG-531, DG-578, DG-164, DG-557, DG-62, DG-625, DG-624, DG-652, DG-651, DG-674, DG-675, DG-682, DG-683, DG-653, DG-593, DG-676, DG-684, DG-590, DG-677, DG-685, DG-591, DG-679, DG-687, DG-592, DG-678, DG-686, DG-595, DG-681, DG-692, DG-680, DG-688, DG-689, DG-691, DG-690, DG-634, DG-648, DG-532, DG-646, DG-655, DG-647, DG-656, DG-663, DG-654, DG-665, DG-657, DG-658, DG-659, DG-660, DG-627, DG-661, DG-662, DG-672, DG-530, DG-666, DG-630, DG-667, DG-631, DG-668, DG-635, DG-669, DG-633, DG-670, DG-632, DG-671, DG-636, DG-637, DG-638, DG-639, DG-640, DG-641, DG-642, DG-643, DG-644, DG-645, DG-456, DG-125, DG-610, DG-404, DG-394.

| Stage | Items in order | Done when |
| --- | --- | --- |
| Now: close what is open | DG-597, DG-529, DG-531, DG-578, DG-164, DG-557, DG-62, DG-625, DG-624, DG-652, DG-651, DG-674, DG-675, DG-682, DG-683 | Every started item is retired or its blocker is named. Test time comes first, because it shortens every later proof run. |
| Round 1, lane A: User tables launch | DG-593, DG-590, DG-591, DG-592, DG-595 | DG-595, the launch acceptance, is retired. |
| Round 1, lane B: Shared editor parts | DG-676, DG-677, DG-679, DG-678, DG-681, DG-680 | All six retired. DG-679 and DG-681 come before DG-678 and DG-680, because Sites and reuse wait for them. |
| Round 1, lane C: Governed reuse and Lineage | DG-684, DG-685, DG-687, DG-686, DG-692, DG-688, DG-689, DG-691, DG-690 | All nine retired. The first five need no editor parts; DG-688 and DG-691 start when DG-676, DG-679 and DG-681 have landed. |
| Round 2, lane A: Projects: picture and trial | DG-634, DG-646, DG-647 | The trial is decided: build, change or drop for each held project item. |
| Round 2, lane B: Atlas Sites | DG-648 | DG-648 is split into its items first, then built. It needs DG-676 to DG-679. |
| Round 2, lane C: Live editing | DG-653, DG-532, DG-655, DG-656, DG-654, DG-657, DG-658, DG-659, DG-660, DG-627, DG-661, DG-662, DG-672, DG-530 | DG-530, the parent, is retired. DG-653 starts now, because its counters need weeks of use before they say anything. |
| Round 3, lane A: People in the interface | DG-663, DG-665, DG-666, DG-667, DG-668, DG-669, DG-670, DG-671 | All eight retired. DG-663 and DG-665 are pulled forward if live editing reaches DG-660 first. |
| Round 3, lane B: Projects with templates | DG-630, DG-631, DG-635, DG-633, DG-632, DG-636, DG-637, DG-638, DG-639, DG-640, DG-641, DG-642, DG-643, DG-644, DG-645 | Only what the trial says to build. DG-645, the launch acceptance, is retired. |
| Alongside: pilot and operations | DG-456, DG-125, DG-610, DG-404, DG-394 | Runs beside the lanes at the owner's pace. DG-610 and DG-404 are ordinary build work and fill a gap in any lane. |

Parked by the owner, outside the order: DG-29, DG-32, DG-33, DG-39, DG-40, DG-63, DG-455, DG-148.

## V1 stages M0 to M5 (the order until 2027-01-01)

| Stage                                            | Items in order                           | Exit                                                                                                         |
| ------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| M0: settle contracts and corporate prerequisites | DG-71                                    | Permission/data/API model and accountable external decisions; start threat and asset review                  |
| M1: deployable authenticated foundation          | DG-57, DG-60, DG-74, DG-61, DG-78, DG-72 | Persistent managed service and real Entra sign-in on Azure (production only, owner decision 2026-10-05); local regression gate passes |
| M2: enforce and administer access                | DG-73, DG-56                             | Two accounts demonstrate folder isolation, restricted children, revocation, and working owner administration |
| M3: complete governed collaboration              | DG-100, DG-75, DG-76, DG-77, DG-58, DG-65 | Private edit -> propose -> approve -> publish -> history/restore/download, with durable audit                |
| M3b: one hosted runtime (owner decision 2026-10-10) | DG-109, DG-126, DG-127, DG-110, DG-111, DG-128, DG-129, DG-112, DG-113 | Every local-only feature works hosted; Personal, Shared and Public areas with an administrator-owned Public; local file mode removed; CI drives the hosted UI on every push |
| M3c: hosted read path (owner decision 2026-11-08, [RS-28](../../Research/RS-28-hosted-read-path-concept/outputs/2026-11-08-hosted-read-path-concept.md)) | DG-336, DG-337, DG-338, DG-339, DG-342 | Statement counters and budgets in the log and the DB suite; access decided once per request and reads in sets, proven equal to the per-item path; conditional reads, one change stream and pages in one hop; events for the rest and safety nets retired; writes counted and cut the same way (owner report 2026-11-12: saves are slow) |
| M4: prove delivery and operation                 | DG-79, DG-80, DG-81, DG-59, DG-64, DG-62 | Automatic updates, rollback, restore, monitoring, asset/security review, and ten-session capacity verified   |
| M5: accept and hand over production              | DG-83                                    | Integrated acceptance and operator handover; enable initial production and subsequent automatic releases     |

The stage sequence is conservative; item dependencies are authoritative. Begin security design, asset inventory, infrastructure/identity feasibility, and operational ownership at M0; the M4 items close their integrated evidence, not start those concerns for the first time. Parallel implementation is authorized, with explicit file ownership and independent review.

DG-83 now directly depends on platform acceptance evidence. **DG-66 is not a launch gate.** Real employee test accounts and operator handover remain mandatory; cohort recruitment, onboarding videos, office hours, and adoption metrics are deferred with DG-66.

## UI/UX consistency track (2026-10-24)

The UI/UX review of 2026-10-24 ([RS-16](../../Research/RS-16-ui-ux-consistency-review/topic.md)) produced fifteen items, and the owner added two more the same day (DG-201, DG-202). They improve the hosted product's interface and run beside the stages above; none of them enters the V1 dependency chain, and no V1 item depends on them. Within the track the order is:

| Step | Items | Exit |
| --- | --- | --- |
| 1 | DG-186 | Escape closes only the top layer; the three data-loss cases from the review are hosted-proof steps |
| 2 | DG-187 | One item menu and one folder menu on every surface |
| 3 | DG-188, then DG-189 | Every dialog on one shell: sizes, footer, focus |
| 4 | DG-190 | Details panel replaces the History, Used in and Published versions overlays; loaders time out with Retry |
| 5 | DG-191, DG-192 (parallel) | One suggestion menu in the editor; workspace command palette |
| 6 | DG-193, then DG-194 | Block handle menu and Block panel; bubble and node toolbars |
| 7 | DG-195, then DG-196 | Block-editor shell and Figure editor; chart editor rebuilt as tabs |
| 8 | DG-197 | One Access dialog with Publish and Submit steps |
| 9 | DG-198 | Users table and invite flow |
| 10 | DG-199, DG-200 (parallel) | Copy table; page grid, Catalog columns, Create dialog sizing |
| 11 | DG-201 | Markdown file and folder import (after DG-187 and DG-188) |
| 12 | DG-202 | Icon browser in the reference picker and the Catalog (after the DG-160 loading fix and DG-200) |

Two production faults found by the review are open milestones on existing items, not new items: the chart editor that does not open (DG-176) blocks DG-196, and the reference picker that never loads (DG-160) blocks the `@` path in DG-191 and the Replace step in DG-195. Steps 8 to 10 depend only on the dialog shell and can start after step 3. The owner answered every design question on 2026-10-24; each item records the answers.

## Collaboration track (2026-10-24)

The owner's collaboration plan of 2026-10-24 ([RS-17](../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md)) produced sixteen items, DG-203 to DG-218: comments on every asset, a draft lock with presence, counted asset views, a shared right-click menu, notifications, MCP comment tools, a history timeline and compare review, a Reviews modal, comment search and statistics. Like the UI/UX track, it runs beside the V1 stages and no V1 item depends on it.

Every collaboration item starts after, or in files disjoint from, DG-186 to DG-202. None of them edits a batch item. Migrations take the next free number after the parallel batch merges; none is reserved now.

| Step | Items | Can start | Exit |
| --- | --- | --- | --- |
| 1 | DG-203 | now (server only) | Comment threads, routes, policy and the revision hook registry |
| 2 | DG-205, DG-211, DG-212 (parallel) | after DG-203 (DG-205 now) | Views by channel; MCP comment tools; revision kind, digest and compare |
| 3 | DG-204 | after DG-203 and DG-186 | One editor at a time, banner and presence |
| 4 | DG-206 | after DG-186 and DG-193 | Right-click menu on canvas and text |
| 5 | DG-207 | after DG-203, DG-206, DG-190 and DG-192 | Pins, panel and composer on diagrams |
| 6 | DG-208, then DG-209 | after DG-207 and DG-194 | Document comments; suggestions with Accept and Reject |
| 7 | DG-210 | after DG-207 and DG-187 | Inbox for comments, mentions, take-over and reviews; email through DG-150 |
| 8 | DG-214, then DG-213 | after DG-212, DG-188 and DG-190 | Compare review; history timeline |
| 9 | DG-215 | after DG-213, DG-214, DG-205, DG-207 and DG-200 | Reviews modal; old Reviews pages redirect |
| 10 | DG-216, DG-217 (parallel) | after DG-192 (DG-216) and DG-190 (DG-217) | Comment search; statistics |
| 11 | DG-218 | last | Every asset kind, two-user browser proof, keyboard and accessibility |

Blocked-by edges on the parallel batch:

- DG-204 on DG-186 (mode store and the guarded leave-edit flow).
- DG-206 on DG-186 (layers and Escape) and DG-193 (block link format).
- DG-207 on DG-186, DG-190 (panel shell) and DG-192 (keymap).
- DG-208 on DG-194 (bubble toolbar); it must rebase on DG-193.
- DG-210 on DG-187 (item menu); it must rebase on DG-199, and on DG-194 and DG-197 if they touch its files.
- DG-213 on DG-190, which owns the history panel.
- DG-214 on DG-188 (xl dialog shell).
- DG-215 on DG-186, DG-188, DG-190, DG-200 (Reviews page), and DG-197 if it touches the folder-publication review; it must rebase on DG-187, DG-192 and DG-201 for navigation.
- DG-216 on DG-192 (palette and search store).
- DG-217 on DG-190 (panel tabs); it must rebase on DG-198, DG-187 and DG-200.
- DG-203, DG-205, DG-209, DG-211 and DG-212 rebase on DG-201 for the contract document only; DG-212 also rebases on DG-201 for the import service.

Shared registration files (route and repository indexes, the MCP tool list, the API contract and its document, the contract test, the hosted browser proof) are edited additively by several items; merge collaboration items one at a time. Email depends on DG-150. DG-77's open steps moved to DG-212, DG-213, DG-214 and DG-218 (owner decision 2026-10-24) and DG-77 is retired.

## Projects track (2026-10-26)

The owner decided on 2026-10-26 (afternoon) that the Projects area ([RS-23](../../Research/RS-23-projects-area/topic.md)) ships with the held release. Its four items left the [V2 backlog](v2-backlog.md); Products (DG-256…DG-259) stays there. Like the two tracks above, the Projects track runs beside the V1 stages and no V1 item depends on it.

| Step | Item | Can start | Exit |
| --- | --- | --- | --- |
| 1 | [DG-260](../completed/DG-260-profile-kind-foundation-projects/item.md) | now | The shared profile-kind foundation built for the `project` kind under the fixed Public slot Projects; `project_list`, `project_get`, `project_create`, `project_set` |
| 2 | [DG-261](../completed/DG-261-projects-board/item.md) | after DG-260 | Kanban board with cards, filters, Mine toggle, stage moves published at once, list view, `::project` card |
| 3 | [DG-262](../completed/DG-262-project-page-people-follow-releases/item.md) | after DG-260 and DG-210 | Apply to contribute with inbox approve/decline, owner transfer, Follow with inbox entries, Releases timeline and Add release |
| 4 | [DG-263](../completed/DG-263-projects-seeding-pilot/item.md) | after DG-261 and DG-262 | Atlas seeded as the only starter project, releases from `CHANGELOG.md`; the owner's fidelity review moves to DG-456 |

Owner answers of the same afternoon: the edge on the Presentations pilot (DG-230) and the edge on the Explorer upgrade (DG-154) are dropped; the move warning of DG-132 follows when DG-132 lands; the Gallery tab ships as a simple tile grid until the DG-252 gallery and the DG-251 lightbox exist; email for follows and applications waits on DG-150, as for DG-210. Migrations take the next free number when each item lands.

## Storytelling track (2026-10-31, approved)

The owner decided on 2026-10-31 that Presentations become Stories and extend (one kind, `story`),
with authored named routes, both live presenting and independent exploration in the first usable
release, full live reuse of sections, revisions fixed per session, nothing stored about sessions,
no steering of external frames and PDF as the only offline form; guest sharing and scrollable
reading pages stay out. The planning record is
[the storytelling delivery plan](../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md)
with its current-state assessment, traceability matrix and decision register, and the technical
questions are the ten bounded studies of
[RS-26](../../Research/RS-26-story-platform-investigations/topic.md).

Ten items were allocated and approved on 2026-10-31 (owner decision S23): [DG-287](../completed/DG-287-story-kind-and-envelope/item.md)
(kind and envelope), [DG-288](../completed/DG-288-story-resolver-and-session-manifest/item.md) (resolver and
session manifest), [DG-289](../completed/DG-289-story-navigation-and-scene-adapters/item.md) (navigation and
scene adapters), [DG-290](../completed/DG-290-native-scene-adapters/item.md) (native adapters),
[DG-291](../completed/DG-291-present-mode/item.md) (Present), [DG-292](../completed/DG-292-explore-mode/item.md)
(Explore), [DG-293](../completed/DG-293-story-studio/item.md) (studio),
[DG-294](../completed/DG-294-reusable-sections/item.md) (reusable sections),
[DG-295](../completed/DG-295-story-readiness-and-recovery/item.md) (readiness and recovery) and
[DG-296](../completed/DG-296-story-follow-up/item.md) (follow-up). The eight planned deck items DG-223 to
DG-230 carry an amendment section each, approved with the plan; their brief of 2026-10-24 stays
binding as amended. Every item stays planned until briefed. Order: RS-26 studies 1, 9 and 10, then
DG-287 → DG-288 → DG-289, then scenes (DG-223, DG-290, DG-224), modes (DG-291, DG-292),
authoring (DG-225, DG-227, DG-293, DG-294, DG-228, DG-226; DG-227 ahead of the studio by owner decision
2026-11-08, RS-29), proof (DG-295, DG-296, DG-230). The
first usable release is the pilot of DG-230 walked through all nine journeys with Present and
Explore; DG-229 is inside it per P27, confirmed by the owner on 2026-10-31 (S24).

None of these items holds the next release, as the Presentations items do not (release scope
of 2026-10-26), and no V1 item depends on them. No storytelling item starts before the owner
approves the plan.

## Design home track (2026-11-07)

The owner decided on 2026-11-07 (RS-27, H1–H10) that one Design area keeps the company look, that
themes are the brand basics (the application theme plus an Atlas extension), that every design
change is reviewed and versioned, and that the visual design editor is built now, as part of the
story track. The planning record is
[the design home concept](../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md);
its UI and UX quality bar (§6) is binding on every UI item. Ten items follow the story track's
authoring items, in dependency order:

| Step | Items | Exit |
| --- | --- | --- |
| 1 | [DG-320](../completed/DG-320-design-theme-seams/item.md) | Schemas, kinds, Design root, shipped base theme 1.0.0 |
| 2 | [DG-321](../completed/DG-321-theme-resolution-versions/item.md), [DG-322](../completed/DG-322-design-area-prototype/item.md) | One resolution rule; prototype approved by the owner and the design critic |
| 3 | [DG-323](../completed/DG-323-migrate-to-themes/item.md) | Corporate theme as tenant default, no visible change |
| 4 | [DG-324](../completed/DG-324-diagrams-illustrations-read-theme/item.md), [DG-325](../completed/DG-325-design-area-screens/item.md) | Diagrams and illustrations read their theme; Design area readable |
| 5 | [DG-326](../completed/DG-326-design-review-impact/item.md), [DG-329](../completed/DG-329-design-picker-defaults/item.md) | Reviewed versions with impact report; authors pick designs |
| 6 | [DG-327](../completed/DG-327-theme-story-design-editor/item.md) | Theme and story design editor (after DG-225) |
| 7 | [DG-328](../completed/DG-328-document-design-artwork-editor/item.md) | Document design and artwork editor; DG-178 retired |

No Design UI item (DG-325 to DG-329) starts building before DG-322 is approved. None of these items
holds the next release.

## Release scope (2026-10-26)

The next release waits for more than green gates (owner decision 2026-10-26). At about 15:05 the owner added every never-started item that had no release: they now hold this release too. They are DG-98, DG-101, DG-115, DG-116, DG-132, DG-201, DG-202, DG-215, DG-219, DG-238, DG-239, DG-240, DG-241 and DG-248 to DG-255. The Presentations items (DG-223 to DG-230) do not hold it. The first eight are built one at a time in this order: DG-98, DG-219, DG-115, DG-116, DG-240, DG-241, DG-239, DG-101.

**App gaps hold the release; operations gaps do not (owner decision 2026-10-26).** The operations items DG-59, DG-61, DG-78, DG-79 and DG-80 do not hold it: their live or owner-only steps moved to DG-456, and their remaining code gaps stay open as later work. The app gaps hold it: DG-56, DG-58, DG-74, DG-153, DG-158, DG-159, DG-161, DG-163, DG-178, DG-184 and DG-234. After DG-98 they are built one at a time, before the rest of the eight above, in this order: DG-56, DG-153, DG-163, DG-184, DG-234, DG-58, DG-74. DG-158, DG-159, DG-161 and DG-178 share the block-editor files and are built later, together with the block-editor work. Decisions of the same day: a release that changes the database is fixed forward only, and the "new version available" notice is later work (DG-79); DG-59 has no corporate trademark or licence review step; DG-129 is accepted as built without a new test and retired. DG-56, DG-153 and DG-163 were retired the same day: the Access dialog names the diagram's owner, the explorer's error panel has its test, and the paged view's keyboard zoom and phone width are walked.

## Prerequisites and scope control

Corporate region/tier/budget, identity registration/groups/directory permissions, release federation/network access, revocation window, deleted/backup/audit retention, protected-component editing rules, and named operators still require recorded decisions. Ask unresolved user decisions one at a time; do not re-ask settled requirements. Do not purge data or provision external systems based on an unapproved assumption.

Later features must not enter a V1 dependency chain. Changes to this boundary require an explicit scope decision, not an old historical checklist. Subagents require current user/applicable-instruction authorization; historical worker/model metadata is not a mandate.

## Definition of done and history

Use pnpm check, focused contracts/transactions/security tests, browser proof, and local smoke as applicable. Cloud items need observed identity/deployment/restore evidence; mocks and configuration screenshots cannot prove those outcomes. Record the commit/image and separately identify pending CI and external decisions.

There are 22 required V1 items (DG-100 added on 2026-10-05), thirteen V2 items (seven postponed on 2026-10-02 plus DG-91…DG-96 diagram kinds allocated from RS-08 on 2026-10-04), one MCP item (DG-82, since delivered; hosted MCP is live and every new item carries an MCP disposition, DG-330), and three unscheduled items. Those counts date from 2026-10-05. On 2026-10-10 the close-out retired DG-57, DG-60, DG-65, DG-71, DG-73, DG-75, DG-76 and DG-82 (recorded in [DC-08](../../Docu/DC-08-managed-platform/doc.md)); their live Azure and organization Entra acceptance is the pilot item DG-456. The same day stage M3b retired DG-109, DG-110, DG-111 and DG-112 into DC-08; DG-113 is next. In progress for internal-v1: DG-56, DG-72, DG-74, DG-77, DG-78, DG-79 and DG-80; the generated roadmap list has the full status. DG-126 to DG-129 were added on 2026-10-10 (evening) for the Personal, Shared and Public areas. The [39-item completion archive](2026-10-02-completion-archive.md) is retained unchanged in scope; historical completion is not re-tested by this replan. The roadmap is tracked in Git as the OKF planning bundle; item status, dependencies and delivery records live there, and finished items are retired only with the bundle's complete-roadmap command.


## External authoring package and focused skills (2026-11-01)

[DG-302–DG-307 delivery plan](2026-11-01-external-authoring-skills-plan.md): canonical distribution and capabilities first, focused skills and shared toolkit next, then hosted illustration builds and cross-client evaluation. This is planned authoring work and does not alter existing platform priority or release holds. Story authoring and illustration playback remain with their existing items.

## Governed reuse and Lineage (2027-01-01)

[DG-684 to DG-692 delivery plan](2027-01-01-governed-reuse-plan.md): reuse of assets in other assets as a governed capability (owner request of 2027-01-01, research RS-53): two measurements and a design study first, then Lineage as a large modal, look-alikes on create, standing and Confirm, what changed since a person last presented, reach and the weekly note, the reuse rate, and the hold. Thirteen owner decisions of that day are recorded with the plan; DG-632 now builds on the hold. Placed in the ordered delivery above as lane C of round 1 (owner decision 2027-01-01). Nothing is shipped.

## People in the interface (2026-12-31)

[DG-663 to DG-672 delivery plan](2026-12-31-people-parts-plan.md): how Atlas shows people, assistants and teams, in the Ink direction the owner chose. One face for every person (eight inks, four hands, every state as a shape), a name and card that know where they are shown, person facts, the Active or Out status, who has seen an asset, reactions and assignment on comments, team mentions, the profile panel, and presence beyond the open asset. DG-663 and DG-664 can start now; the face and the card come before live documents (DG-660). Unscheduled.

[DG-676 to DG-681 delivery plan](2027-01-01-shared-editor-parts-plan.md): one shared set of editor parts for every Atlas editor (owner decisions D70 and D71 of 2026-12-31): the ground, the table editor, documents, the parts for pages, the canvases, and where people meet. Atlas Sites (DG-648) needs four of them. Nothing is shipped.

## Live editing (2026-12-31)

[DG-653 to DG-662 delivery plan](2026-12-31-live-editing-plan.md), with DG-530 as the parent and DG-627 rewritten: several people and their assistants in one draft, for every asset kind. **Proof before build** (owner, 2026-12-31): the lock counters, Redis and more than one replica, and four spikes come first; then the contract with its work packages; then documents, the kinds with objects, and every remaining kind. DG-653, DG-654, DG-655 and DG-656 can start now. Unscheduled. Owner steps are listed in the plan.

## Projects with templates (2026-12-22)

[DG-630 to DG-647 delivery plan](2026-12-22-projects-with-templates-plan.md): **small version first** (owner, 2026-12-22). DG-634 can start now, then DG-646, a read-only project picture, then DG-647, a two-week trial on Atlas. All other items are on hold until the owner decides after the trial. They cover projects made from templates, first without rules (Research, Empty and people's own templates), then software plans with rules, Plan and Review, then agents and the repository. Unscheduled. The software plan waits for the user tables track. Open owner questions are listed in the plan.

## Whiteboards (2026-12-05)

[DG-532 to DG-545 delivery plan](2026-12-05-whiteboards-plan.md): a hosted editor study on desktop and tablet that fixes the editor foundation and thresholds, the whiteboard kind with its scope and access contract, canvas editing, then in parallel precision and line styles, ink, media and clipboard, governed asset placement, layouts, and review and recovery; then the walkthrough and Story scene, scoped Document embeds, copy and scoped export, and launch acceptance on the integrated hosted build; merge follows the first release. Hardened on 2026-12-05 against the code: canvas editing was split (DG-545 is new), review and recovery moved ahead of Document embeds, and the walkthrough no longer waits for Present mode. The plan carries the fixtures, the MCP budget, a risk register and the launch gates. Unscheduled; DG-532 and DG-533 can start now. Simultaneous editing stays in DG-530. One open decision is listed in the plan.

## Complete theme track (2026-12-05)

The owner decided on 2026-12-05 (RS-41) that one theme package in the Design area carries the design of every asset except the application look (colours, fonts as files, artwork, the diagram look and the story and document templates, with one version, proposal and approval), and that a design owner's AI session takes it from start to proposal with preview over MCP. The plan is [the RS-41 delivery plan](../../Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md).

| Step | Items | Exit |
| --- | --- | --- |
| 1 | [DG-546](../completed/DG-546-design-mcp-every-draft/item.md) | Every draft writable over MCP by design owners; can start now |
| 2 | [DG-547](../completed/DG-547-theme-package/item.md) | Theme package: one version for a theme and its templates |
| 3 | [DG-548](../completed/DG-548-design-start-empty-or-copy/item.md), [DG-549](../completed/DG-549-theme-fonts/item.md), [DG-550](../completed/DG-550-theme-diagram-look/item.md), [DG-551](../completed/DG-551-design-bulk-upload-bundle/item.md) | Start empty or copy; fonts and diagram look in the theme; theme image library, bulk upload and bundles (DG-550 also after DG-324) |
| 4 | [DG-552](../completed/DG-552-design-draft-preview/item.md) | Draft preview; then the 2027 bundle replay reaches a proposal with no browser step |

Before DG-547 is built, the remaining milestones of DG-326, DG-329 and DG-340 are checked against the package model; the owner confirms each rewording.

## Search (2026-11-30)

[DG-478 to DG-486 delivery plan](2026-11-30-search-plan.md): index the story, narration and flow text that search leaves out today, a part index with a word lexicon, one ranked query behind `GET /api/v1/search`, MCP `find` with evidence, the search modal built to the reviewed wireframes (frame and preview, tags and timeline filters, Open and Open tab, reference lookup), and comments in the ranked list. Unscheduled. DG-478 is worth shipping on its own; five defaults and two proposals still wait for the owner's confirmation (listed in the plan).

## Line figures and live figures (2026-11-29)

[DG-470 to DG-476 delivery plan](2026-11-29-line-figures-plan.md): the kit's camera and curves, a line look profile, a figure model with its hosted build, the skill for object figures, live figures on a bundled engine, story integration and five styles that print as themselves. Unscheduled: outside internal V1 and without effect on existing priority or release holds. Every owner decision the track needs was taken on 2026-11-29 and is listed in the plan.

## Stories rework (2026-11-21)

[RS-32 rework plan](../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md): the story page, one player, the slide editor, element identity, motion, builds, auto-animate, links and autoplay as DG-363 to DG-371, each bound to an RS-32 contract with fixtures. Delivery order: DG-363 and DG-366 first (in parallel), DG-365, DG-364 after the owner confirms the one-player decision, DG-367, DG-368, DG-369, DG-370, DG-371 last. DG-363 takes over what is open of DG-361, DG-365 the open milestones of DG-225; neither old item is changed by this entry.

## Document reader (2026-11-21)

[RS-33 concept](../../Research/RS-33-document-reader/outputs/2026-11-21-document-reader-concept.md): the Web view of documents becomes a reader (reading frame with a lane, masthead with a trust strip, figure system, outline rail, bands and dense blocks, archetypes and the hub, the end of the document, changed since the last visit) as DG-372 to DG-379, each bound to one of four RS-33 contracts with fixtures in `tests/fixtures/document-reader/`. The owner accepted decisions D1 to D9 on 2026-11-21; D10 (page breaks draw nothing on the web, replacing the green rule of DG-159) awaits his word and gates only that milestone of DG-372. Delivery order: DG-372 and DG-373 together (the frame alone makes the hero taller), DG-376 directly after, DG-374, DG-375, DG-377, DG-378, DG-379 last. The first three reach the hosted app as one release. The track reverses, for the Web view only, the one shared column of DG-247, the absent margin track of DG-253, the type scale of DG-285 and the section bar of RS-20 and RS-24; the role model, the directives, the Pages view and the PDF are unchanged.

## Feedback of 20 November (2026-11-21)

[RS-34 solutions paper](../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md): the ten notes of the first outside review (a colleague building a story through Claude Desktop and the Atlas MCP) as DG-380 to DG-388. Delivery order: DG-380 (the stuck "Reconnecting…" label) and DG-381 (scene keys, notes field, panel width) first, both small and without a dependency; DG-382 (render service in the deployment), whose honest answer for a deployment without the service ships at once while the deployment itself waits for the render-grant review; DG-383 (the story flow in core, titles in approval prompts) as one MCP contract bump; DG-384 (import recipe for AI clients) and DG-385 (the story map's panel button) at any time; DG-386 (draft stamp) and DG-387 (compare at full size) after DG-382; DG-388 (file import through a convert service) last, starting with its converter bake-off. Decisions D1 to D7 of the paper await the owner; each item names the milestone its decision gates, and no other milestone waits. The entry changes no existing item: DG-226 keeps the render service's code, DG-343 the rest of "Core finishes the flow", DG-365 the slide editor shell.

## Stories UI v2 (2026-11-22)

[RS-32 stories UI v2](../../Research/RS-32-stories-rework/outputs/2026-11-22-stories-ui-v2.md): the story page, the player and the flow component rebuilt to a rendered target with visual acceptance, after the owner rejected the first round. Order: [DG-411](../completed/DG-411-story-page-v2-routes-scenes/item.md) (story page), [DG-412](../completed/DG-412-story-player-v2-pad-navigation/item.md) (player), [DG-413](../completed/DG-413-flow-component-navigator-routes/item.md) (flow component; its last two milestones wait for the owner). They take over the look of DG-363 and DG-364 and the Map entry of DG-293.
