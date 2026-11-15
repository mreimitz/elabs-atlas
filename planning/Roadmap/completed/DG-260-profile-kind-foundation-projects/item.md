---
type: "Roadmap Item"
title: "Profile-kind foundation and the Projects slot"
description: "The shared folder-plus-profile-file pattern exists once (profile descriptor inspector parameterised by kind, folder rules, slot and kind migrations, page shell with tabs and source view, organizer, people with the picker and Make co-owner, scoped pickers and upload, Home grid, search fields, pins, MCP read tools and refusals), built for the project kind under the fixed Public slot Projects, so that Products later adds only its key table."
tags: ["roadmap", "DG-260"]
timestamp: "2026-10-26T20:52:43Z"
status: "done"
depends_on: ["DG-126", "DG-134", "DG-181", "DG-204"]
---

# Profile-kind foundation and the Projects slot

## Goal

The shared folder-plus-profile-file pattern exists once (profile descriptor inspector parameterised by kind, folder rules, slot and kind migrations, page shell with tabs and source view, organizer, people with the picker and Make co-owner, scoped pickers and upload, Home grid, search fields, pins, MCP read tools and refusals), built for the project kind under the fixed Public slot Projects, so that Products later adds only its key table.

## Why it matters

RS-23 (owner decisions 2026-10-26): Projects is built before Products and both share this foundation; building it once keeps the two areas identical in behaviour and halves the product work.

## Milestones

- [x] Registries: `format: "profile-descriptor"` with a per-kind key table (`profile-kinds.mjs`: `project` now, `product` later) and one bounded inspector `profile-descriptor.mjs` (name, slug, summary, the kind's reference keys with their target kinds, people categories, links, tags, type and stage enums, attributes); client registry entry for `project` (`FolderKanban`); unit fixtures per kind in `scripts/tests/fixtures/profile-descriptor/<kind>/`
- [x] Folder rules: `Folder.profile` on a folder holding a profile file; one profile file per folder (409); name-follows-file rename and the folder's own rename refused; placement below the kind's slot or Personal › Documents; folder publication carries the file's `ws/` references; no profile folder inside a profile folder for `project`
- [x] Migrations: `public-projects` slot (pattern 036) and the `project` kind with pin kind `project` (pattern 030), upgrade suites
- [x] Page shell: `#m/doc/<id>` opens the profile page by kind; header, tabs, Form/Source toggle, source view with inline diagnostics beside the live preview, draft lock and presence; the organizer component (ordered list, drag, remove, swap); People with the comments' picker and Make co-owner; DG-160 picker scope-locked to the folder and DG-157 upload in "Image assets into this folder" mode
- [x] Home: a section page with the Explorer grid as tiles (the board of DG-261 replaces it for Projects); sidebar section; Create menu offers Project (folder plus file; name, slug, type asked)
- [x] Search: `searchIndexText` for profile kinds; hits with the kind's glyph (`reference_search want: "project"` moved to DG-261 with the `::project` directive it returns)
- [x] Pins: `references: follow` over the kind's reference keys; Used in follows (the DG-132 warning arrives with DG-132, owner decision 2026-10-26)
- [x] MCP: `project_list` (with the board filters as parameters), `project_get`, `project_create`, `project_set` (every field but `contributors` and `stage`); diagram tools refuse the kind; `spec_guide kind: "project"`; the MCP skill mentions projects
- [x] Gates: `pnpm gate --full`, the database suites, one hosted walk step creating a project in Personal, publishing the folder and opening the Public page in both themes and on the phone

## Acceptance criteria

Taken from the [contract](../../../Research/RS-23-projects-area/outputs/contract.md) (it wins over the [concept](../../../Research/RS-23-projects-area/outputs/2026-10-26-projects-area-concept.md)); the board `concept-board.html` beside the concept draws the screens; the [reuse spikes](../../../Research/RS-23-projects-area/notes/2026-10-26-reuse-spikes.md) name the modules to extend.

- Fixtures in `scripts/tests/fixtures/profile-descriptor/project/` pass byte-exact through the shared inspector with the project key table (contract §1, §12).

- Fixtures of `scripts/tests/fixtures/profile-descriptor/project/` pass byte-exact; the inspector is one module whose only per-kind input is the key table.
- A product kind added later needs a key table, a client registry line and its own migration, nothing else in the foundation (proven by a test that registers a second throw-away kind).
- A project drafted in Personal and published with Publish folder to Public keeps its logo, about, releases and gallery references pointing at the Public copies.
- Renaming the project renames the folder; the folder's own rename is refused.

## Linked research

- [RS-23](/Research/RS-23-projects-area/topic.md)
