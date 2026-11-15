---
type: "Research Output"
title: "Projects area: concept"
description: "Research output of RS-23 (the concept board beside this file draws the board, the cards and the Project page): the Projects slot, the project folder and file, the shared profile-kind foundation Products reuses, the Kanban board with filters, stages and stage moves, owner, contributors with the apply request, followers, links, tags, type, references, the about and releases documents, search, references, MCP, skills, the reuse map, delivery slices and the owner decisions of 2026-10-26."
tags: ["research", "RS-23"]
timestamp: "2026-10-26T12:10:00Z"
status: "final"
---

# Projects area: concept

Status: concept written 2026-10-26 from the owner's intake answers of the same morning; nothing here is implemented. It shares its foundation with [RS-22 Products](../../RS-22-products-area/outputs/2026-10-26-products-area-concept.md) and is built first (decision 23).

## 1. What a Project is

**A Project is a folder holding exactly one *project file*** (a document of the new kind `project`) plus its assets: the logo (an Image asset), screenshots (Image assets), the *about* document, the *releases* document, and any diagrams, documents or presentations the team keeps with it. The same folder-plus-profile-file pattern as a Product; both kinds are *profile kinds* (§2).

- `Projects` is a fixed Public slot, `public-projects` ("Projects", icon `FolderKanban`), and a Home page whose default view is the board (§3). No hierarchy: a project folder holds no project folders; any folder below Public/Projects that is not a project is refused (groups are not needed, the board filters instead).
- A project is **drafted in the Personal area** (a project folder below Personal › Documents, rendered as a project there) and reaches Public through *Publish folder to Public* (DG-181); the publisher becomes a co-owner of the Public copy. Afterwards owner and co-owners edit the Public project in place (self-approved, audited).
- Everyone signed in reads every Public project (Public area rule, decision 29); a team that wants a private project keeps it in Personal or Shared, where it never reaches the board.
- Trash and move keep folder semantics; a trashed project leaves the board; Archived (§3) is a stage, not the trash.

```text
Public
└─ Projects                                   (fixed slot public-projects; opens as the board)
   ├─ Atlas                                   (Project)
   │  ├─ project.yaml
   │  ├─ atlas-logo                           (Image asset)
   │  ├─ Screenshots/                         (Image assets, the gallery)
   │  ├─ About Atlas                          (document, the about)
   │  ├─ Releases                             (document, the release notes)
   │  └─ Hosted platform architecture         (diagram, related)
   ├─ qixDecompositionTree                    (Project)
   └─ Demo: Acme Cinemas story            (Project)
```

## 2. The shared profile-kind foundation (built here, reused by Products)

Owner decision 23: Projects is built before Products, so the pieces both need are built once in the Projects foundation item and RS-22's DG-256/DG-257 shrink to what is product-specific:

| Piece | Built in Projects | Products adds |
| --- | --- | --- |
| Profile kind in the registries | `format: "profile-descriptor"` with a per-kind schema (`project`, later `product`): one bounded inspector (`profile-descriptor.mjs`) parameterised by the kind's key table; `references: follow`; the client registry entry pattern | the `product` key table |
| Folder rules | "a folder whose direct documents include one profile file" (`Folder.profile: {kind, documentId, name, iconDocumentId}`), one-per-folder refusal, name-follows-file rename, placement below the slot or Personal › Documents, folder publication | nesting (`children`), the group concept |
| Page shell | header (logo, name, breadcrumb, status chip, actions), tabs, Form/Source toggle, the source view with inline diagnostics beside the live preview, draft lock and presence | the Sub-products organizer, catalog binding card |
| Organizer | ordered list with drag to reorder, remove, swap through the picker (gallery) | the sub-products variant with the row menu |
| People | categories with the comments' people picker, Make co-owner, owner-style notifications for a named category | `product-manager`, `specialist` |
| Pickers and upload | DG-160 picker scope-locked to the folder; DG-157 upload in "Image assets into this folder" mode | — |
| Home grid | the Explorer grid as a Home page of a section with tiles | the tree drill-down |
| MCP | `profile_*`-style tools per kind (`project_list`, `project_get`, `project_set`), the refusal for diagram tools, `spec_guide kind: <kind>` | `product_*` |
| Search | `searchIndexText` for a profile kind (name as title; the kind's text fields as body) | — |
| Migrations | the slot migration pattern and the kind-plus-pin-kind migration pattern | its own two migrations |

## 3. The project file (kind `project`)

```yaml
name: Atlas
slug: atlas
type: software                 # software | extension | mcp-server | demo | story | research | other
stage: building                # planning | building | testing | released | archived
summary: Architecture diagrams, documents and decks from YAML, governed in one place.
image: ws/…                    # logo: an Image asset below this folder (default project icon when unset)
about: ws/…                    # the about document (kind doc) below this folder
releases: ws/…                 # the release-notes document (kind doc) below this folder
gallery: [ws/…, ws/…]          # screenshots, ordered; title and caption on the Image asset
owner: {subject: 8f3a…}        # one accountable person; a co-owner of the folder
contributors:                  # approved applicants; each is a co-owner of the folder
  - {subject: 12bc…, since: 2026-10-01}
links:
  - {label: GitHub, url: https://github.com/<owner>/<source-repository>, kind: github}
  - {label: Design review, url: https://…sharepoint.com/…, kind: sharepoint}
tags: [presales, platform, analytics-cloud]
products: [ws/…]               # RS-22 products this project is about (icons on the card)
related: [ws/…]                # any other Atlas assets (diagrams, documents, components, presentations)
attributes:                    # free map, as Products
  team: Strategic Presales EMEA
```

Rules (the contract decides the limits): `name`, `slug`, `type` and `stage` required; `image`, `about`, `releases` and gallery items must be below the project folder and of the right kind; `owner` a known active person who is a co-owner of the folder (the save adds the grant when missing); `contributors` are written by the apply flow and by the owner, never by applicants; `links` https only, `kind` one of `github|sharepoint|docs|site|other` (icon per kind); `tags` ≤ 32 of `^[a-z0-9][a-z0-9-]{0,31}$` with autocomplete from tags on the board; `products` and `related` are `ws/` references the person may read (unreadable ones render as the restricted placeholder); `archived` keeps an optional `archivedReason`.

## 4. The board

The Projects Home page and the section's root open the **board**: five columns (Planning, Building, Testing, Released; Archived hidden unless the filter shows it), cards sorted by last activity (newest first: publication, release, stage move), no manual order (decision 28).

- **Card**: logo (or the default project icon), name, type icon, one-line summary, owner avatar, contributor count, tags (up to three, then +n), product icons, last release version and date, follower count; when the gallery has a picture, its first screenshot as a cover band; a Draft ribbon for a Personal project shown through the Mine toggle. Hover reveals Follow and Open.
- **Filters** (chips above the board, persisted per person in the browser): text, type, tag, product, owner, and the person scopes Mine / Contributing / Following; "Show archived".
- **Mine toggle**: overlays the person's unpublished Personal projects, marked Draft, so planning stays private until Publish.
- **Stage moves**: owner and co-owners drag a card to another column; the move is written and published at once (self-approved, audited, history shows who and when; decision 26). Others cannot drag (the card does not lift). Moving to Archived asks for an optional reason.
- A **list view** of the same projects (the Explorer list with the same filters) sits beside the board.
- The board is one component over `GET /api/v1/projects` (§8); the Explorer tile grid is the list view.

## 5. The Project page

The profile page shell (§2) with the tabs:

- **Overview**: logo and cover, name, type, stage (a stepper the owner and co-owners can click; for everyone else an indicator of the current stage, decision 41), summary, owner and contributors, Follow button and follower count, links row (icons), tags, products (icons with names), the about document inline (the DG-142 include rendering), latest release.
- **Releases**: the releases document rendered with the About-Atlas release-notes timeline (one entry per `## <version> — <date>` heading, expandable, newest first); *Add release* opens the editor at a new heading; a new release notifies followers.
- **Gallery**: the screenshots (DG-252 grid, DG-251 lightbox); edit mode is the organizer.
- **People**: owner (transferable to a co-owner by the owner or an administrator; decision 32), contributors with *since*, open applications (owner and co-owners approve or decline here or in the inbox), *Apply to contribute* for everyone else with a short note; approval adds the folder co-owner grant and the contributor entry in one transaction and notifies the applicant.
- **Related**: products and other referenced assets; **Used in** from the reference index.
- **Attributes**: the table with the Source toggle.

## 6. Follow and notifications

Anyone may follow a project (a per-person row, like reader marks); contributors follow automatically. Followers get inbox entries for a new release and a stage move; the owner and co-owners also for an application; email per the DG-150 opt-in. Unfollow on the page or from the inbox entry.

## 7. Search, references, MCP, skills

As RS-22 §8: the project file is indexed (name as title; slug, summary, type, stage, tags, link labels, attribute values as body); the board filters are query parameters of the same search; `image`, `about`, `releases`, `gallery`, `products`, `related` are pins (`references: follow`), so Used in and the lock-out warning work; a `::project{ref show=card|name}` directive lets documents and presentations embed a project card; MCP: `project_list` (with the board filters), `project_get`, `project_set` (fields of §3 except `contributors`), `project_stage_set`, `project_apply`, `project_application_decide`, `project_follow`; `reference_search want: "project"`; diagram tools refuse the kind; `spec_guide kind: "project"`; the MCP skill and `.claude/skills/atlas-diagram` mention projects as a place to publish what a session built.

## 8. Reuse map

| Need | Reuse | Status |
| --- | --- | --- |
| Board columns and cards | brand-ui `Card`, `Badge`, `Avatar`, `Tabs`; drag between columns with the same DnD the Explorer uses for drops (DG-154) | done |
| Filters | the Explorer's group/sort/filter chips (DG-154) and the per-person browser persistence | done |
| Release notes timeline | `src/settings/about-tab.tsx` release-notes view, generalised to take a document's headings | done |
| About inline | the DG-142 include rendering | done |
| Gallery, lightbox, picker, upload, people, Make co-owner, organizer, page shell, source view | as RS-22 §4.1 (built here, then shared) | mixed |
| Apply request and inbox | the notification entries of DG-150/DG-210 and the proposal decision pattern (approve/decline with a comment) | done |
| Follow | the per-person `reader_marks` table pattern (schema 27) | done |
| Links | the document link policy (https, `rel="noopener"`) | done |

New: the board component, the apply/approve request type, follows, the `::project` directive, and the profile-kind foundation of §2.

## 9. Delivery slices

| Item | Scope |
| --- | --- |
| A Profile-kind foundation and Projects slot | the shared pieces of §2 built for `project`: registries, inspector, folder rules, migrations, page shell with source view, organizer, people, pickers, Home grid, search, pins, `project_list`/`project_get`, refusals, skill |
| B Board and cards | the Kanban board with filters, Mine toggle, stage moves published at once, list view, card design, `::project` card |
| C Page flows: people, follow, releases | apply/approve request with inbox, owner transfer, Follow with notifications, the releases timeline, Add release, remaining MCP tools |
| D Seeding and pilot | the Atlas project itself as the first project (its releases from `CHANGELOG.md`), two more from the owner's current work; walk and fidelity review |

RS-22 then becomes: DG-256 = the product key table, nesting, the Products slot and tree; DG-257 = the sub-products organizer and the product-specific cards; DG-258/259 unchanged.

## 10. Owner decisions of 2026-10-26 (10:35–10:55)

21. Folder + project file, like Products; drafted in Personal; published with folder publication.
22. Stages fixed: Planning, Building, Testing, Released, plus Archived (hidden by default; Cancelled is Archived with a reason).
23. Projects is built **before** Products; the shared pattern lives in the Projects foundation; both after Presentations v1 is in production.
24. Contributors are folder co-owners; the owner stays a separate accountable person.
25. Release notes are one Markdown document below the project, rendered with the About-Atlas timeline.
26. Apply to contribute is an inbox request with approve/decline and a note; the applicant is notified either way.
27. Links: any https URL, typed by icon.
28. Tags: free, with autocomplete from tags in use.
29. References: products (RS-22) and any Atlas asset; catalog entries are out of scope for now.
30. The board shows Public projects; a Mine toggle overlays my drafts marked Draft.
31. Stage moves by owner and co-owners are published at once.
32. Card image: square logo (default project icon when unset) plus the first screenshot as a cover band.
33. Fixed `type` with a shipped enum and an icon per type; tags stay free.
34. Follow on every project; followers get releases and stage changes; contributors follow automatically.
35. Cards sort by last activity; filters text, type, tag, product, owner, Mine / Contributing / Following; also a list view.
36. Public area rules: every published project readable by everyone; no restricted projects on the board.
37. Entry point: Home page (the board) plus the sidebar section.
38. Long description is an about document below the project.
39. One owner, transferable to a co-owner by the owner or an administrator; suspended owners' projects listed for administrators.
40. Free attributes map.
41. (11:05) The header stepper shows the current stage only; stage history stays in the History view.
42. (11:05) DG-263 seeds only Atlas itself; no further starter projects.

# Citations

- [RS-22 concept](../../RS-22-products-area/outputs/2026-10-26-products-area-concept.md), [RS-22 contract](../../RS-22-products-area/outputs/contract.md), [RS-22 kind-registry walk](../../RS-22-products-area/notes/2026-10-26-kind-registry-walk.md)
- `src/settings/about-tab.tsx` (release-notes view), `src/explorer/` (grid, list, filters, drops), `server/managed/asset-kinds.mjs`, `server/managed/image-descriptor.mjs`
- `docs/managed-platform-contract.md` (DG-126, DG-134, DG-142, DG-150, DG-154, DG-181, DG-210), `docs/managed-mcp.md`
