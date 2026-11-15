---
type: "Roadmap"
title: "Free folder structure — Personal, Shared with me, Public and Catalog"
description: "Design and delivery plan that drops the fixed Diagrams/Documents/Components/Catalog folders: Personal becomes free-form, Shared with me becomes each person's own sorted tree of what others share (folders and single assets), Public gets five curated sections (Products, Assets, Projects, Templates, Examples), and Catalog becomes its own top-level area."
tags: ["roadmap", "plan"]
timestamp: "2026-11-01T08:01:40Z"
status: "active"
---

# Free folder structure — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan slice by slice. Implementation starts only after the owner approves this plan (brainstorming hard gate, 2026-11-01).

## Why

The owner (2026-11-01): "This separation between Diagrams and Documents doesn't make any sense." Today every Personal area has four locked folders by kind (Diagrams, Documents, Components, Catalog), the server refuses some kinds in some folders, and a new item at the Personal top is sorted into one of them. Public has eight locked sections, Catalog among them. Shared with me is only a read-out of folders other people shared; nobody can arrange it.

People think in customers, topics and projects, not in file kinds. Every person should arrange their own work freely, arrange what others share with them the same way, and find curated material in Public under a few clear sections. The catalog is reference material for everyone and gets its own place beside Public.

## Target picture

```
Personal                 my own tree, any folders, any kind of asset anywhere
Shared with me           my own tree of folders + every item shared with me, each exactly once
Public                   everyone reads; curated by owners and co-owners per folder and below
├─ Products              only products (and folders that group them)
├─ Assets                any kind: diagrams, documents, components, images, presentations…
│  ├─ Diagrams           was Public › Diagrams (now an ordinary folder)
│  ├─ Documents          was Public › Documents (now an ordinary folder)
│  └─ Components         was Public › Components (now an ordinary folder)
├─ Projects              only projects (and folders that group them)
├─ Templates             any kind
└─ Examples              any kind
Catalog                  everyone reads; curated like Public; was Public › Catalog
```

Sidebar and Home order: Personal, Shared with me, Public, Catalog (planner's call).

## Owner decisions (2026-11-01, asked one by one)

| Topic | Decision |
| --- | --- |
| Personal | Free-form. The four locked folders of every existing person become ordinary folders: nothing moves, no link breaks, each person may rename, move or delete them. New people start with an empty Personal area. Any kind of asset may live in any Personal folder. |
| Shared with me: what a placed item is | A **shortcut, private**: the original stays where its owner keeps it; my folders in Shared with me are only my own sorting and nobody else sees them; the owner's edits show at once; when access ends, the item disappears. Opening it opens the original. |
| Shared with me: new shares | Appear **loose at the top** of Shared with me, next to my own folders, until I move them. |
| Shared with me: removing | **Not possible.** Everything shared with me always appears somewhere in my Shared with me. A person who does not want to see an item any more makes a folder (for example "Archive") and moves it there. |
| Shortcuts in Personal | **No.** Personal holds only my own assets; shortcuts to other people's items live only in Shared with me. |
| What can be shared | **Folders and single assets.** Anyone who may share can share one diagram or document directly, without its folder. |
| Single-asset roles | The **same three roles** as a folder: Reader, Contributor (may edit), Co-owner. Same dialog, same email. |
| Public sections | Products, Assets, Projects, Templates, Examples. |
| Old Public Diagrams, Documents, Components | Move under Assets as three **ordinary folders**; curators may rename or reorganize them later; links and published versions stay. |
| What goes where in Public | **Light rules:** Products holds only products, Projects only projects (each with folders to group them); Assets, Templates and Examples take any kind in any structure their curators like. |
| Public curation | Curated by the owners and co-owners of each folder and everything below it (unchanged model: administrators own the sections; a section or folder owner may add subfolders and co-owners). |
| Catalog | Its own top-level area beside Public, **curated like Public**: everyone signed in reads it; administrators own the top; owners and co-owners of each catalog folder curate it and below; anyone may request to add or change an entry and that folder's owners approve. |
| Catalog drafts | **Anywhere in Personal.** A catalog entry is one more kind of asset; a person drafts it in any Personal folder and requests it into a Catalog folder. |
| Single shared diagram using parts the colleague cannot see | The **share dialog lists those parts** (components, catalog entries, embedded diagrams) and offers to share them too with the same role. If the sharer declines, the share still goes ahead and the colleague's view draws those parts as "not available to you" instead of failing to open. |
| Shares to Everyone signed in | Collect in **one "Shared with everyone" group** at the top of Shared with me; single items can be moved out of it into the person's own folders. |
| Catalog curation depth | **Subfolder owners curate fully.** Entries anywhere in the Catalog tree count (claim their catalog slot); owners and co-owners of a Catalog folder approve and change entries there, and the change applies in everyone's diagrams. Catalog editing rights (entry writes, catalog page, icons) move from administrators-only to the folder's owners. |
| Timing | **Start now**, in parallel with the running sessions. |
| Release | **The next release waits** until this whole change is done and tested, so people only ever see the new layout once. |

## Planner's calls (owner may overrule)

- **One place per shared item.** The unit placed in Shared with me is exactly what was shared with me: a shared folder (with everything inside it, shown in place) or a single shared asset. Items inside a shared folder stay inside it; they cannot be pulled out separately. A subfolder or asset I can reach through a shared folder I can already see is folded into that folder and gets no separate placement, even when it also carries its own grant to me (today's Shared listing already folds subfolders this way).
- **Single-asset roles in detail.** Reader opens and comments; Contributor also edits and saves new versions; Co-owner also renames, restores versions and changes the asset's sharing (but cannot remove the owner). Moving and trashing stay with the asset's owner (and the folder's owners), as the Personal rule "only the area's owner moves content in or out" already requires.
- **Private copies cannot be shared as single assets.** A private copy is visible only to its author today; a person who wants to share their adaptation first saves it as an ordinary shared document (existing behaviour).
- **Migration rehearsal** uses the latest production backup on the local stack, following the documented upgrade rehearsal (`docs/local-operations.md`, "Upgrading a release that changes the schema"), as for migrations 036 and 037 on 2026-10-19. The lead session runs it before the release; no owner step needed.
- **My Shared folders.** I can create, rename, move and delete my own folders in Shared with me. Deleting one of my folders moves the shared items in it (and in its subfolders) back to the top of Shared with me; my empty subfolders go with it. My own Shared folders are never shared and never hold my own assets.
- **Administrator team folders** (folders created at the top by an administrator and shared with groups) are shared items like any other: loose at the top until moved.
- **Single-asset sharing is for Personal and team folders only.** Public and Catalog are curated per folder and below (owner's own wording), so a Public or Catalog asset takes no grant of its own.
- **Single-asset share moves with the asset.** When the owner moves an asset to another folder, its own grants travel with it. Access is the union of the folder's access and the asset's own grants; an asset's own grant can only add access, never take any away.
- **Products and projects in Personal.** A product is still drafted in Personal (now any Personal folder) and requested into Public › Products. Projects keep today's rule (created directly in Public › Projects).
- **No item moves except the Public re-parenting and the Catalog promotion.** Ids, links, publications, history and comments stay.
- **Kind filters replace locked folders.** The Library (components and templates pickers), "New" menus and the assistant's reuse order find components by kind across Public (and the person's own), templates in Public › Templates, products in Public › Products, catalog entries in Catalog. Nothing depends on a folder's name.

## Non-goals

- No change to publish/approve mechanics (requests, approvers, whole-folder publish): only where things may go.
- No shortcuts to Public or Catalog items in Shared with me (they are already readable by everyone there).
- No new sharing role, no link-sharing to people outside Atlas, no per-person hide list.
- No redesign of the Explorer or sidebar look: the existing tree, Explorer grid and dialogs gain the new areas and actions in their current style (owner rule: one UI, no unrequested design).

## Anti-goals (would be a failure even if it works)

- Any existing link, embed, comment, history or publication breaks, or any item silently changes folder beyond the two moves above.
- A person sees something in Shared with me they cannot open, or loses something shared with them without the share being withdrawn.
- A person's arrangement of Shared with me leaks to anyone else (including administrators through the API).
- The next release ships half of this (old and new layout mixed).

## Delivery slices

Each slice is one roadmap item, built in its own `wp/` worktree, reviewed, gated, merged as one squash commit. Migrations are numbered at merge time (DG-259 holds 059 on its branch; take the next free number when landing and renumber if another branch landed first).

| Slice | What | Depends on |
| --- | --- | --- |
| A (DG-297) — Free-form Personal and kind-free placement | Drop the four Personal slots (folders stay, slot cleared); remove Personal-root sorting by kind; remove the "Documents refuses components/catalog entries" and "Components/Catalog refuse documents" folder rules; catalog-entry drafts anywhere in Personal; private copy lands at the Personal top unless a folder is chosen; New/Create in the UI and MCP default to the open folder, else the Personal top. | — |
| B (DG-298) — Public's five sections | New permanent Public › Assets section; Public Diagrams, Documents and Components re-parented under it with their slots cleared; light rules (products only under Products, projects only under Projects, both refused elsewhere in Public); Library, Publish-to-Public destination chooser, Home and assistant reuse order read kinds and sections, not the old slots; starter content seeds into the new places. | A (same placement code) |
| C (DG-299) — Catalog as its own top-level area | Public › Catalog becomes the Catalog root (same folder id, new root slot, out of the Public tree); read by everyone signed in; entries anywhere in the Catalog tree claim their catalog slot; owners and co-owners of each Catalog folder approve requests and edit entries, catalog page text and icons there (rights move from administrators-only to folder owners); catalog lookup, registration, catalog-entry proposals and MCP catalog tools follow; sidebar, Home, Explorer and Move dialog show the new area. | A |
| D (DG-300) — Shared with me as each person's own tree | Per-person folders in Shared with me (private to the person); one placement per shared item, default top; move items between my folders; no remove; delete-folder returns items to the top; access ends = item disappears; Everyone-signed-in shares collect in one "Shared with everyone" group; API, MCP and UI (tree, Explorer, Move, drag). | — (folder shares only); E extends it |
| E (DG-301) — Share a single asset | Asset-level grants (Reader, Contributor, Co-owner, same principals incl. groups and Everyone signed in) on Personal and team-folder assets; same access dialog and email; policy union with folder access; grants travel on move; refused in Public and Catalog and for private copies; the share dialog lists parts the colleague cannot see and offers to share them too; a diagram whose parts the reader cannot see opens with those parts drawn as "not available to you" instead of failing; the asset appears in the recipient's Shared with me per D. | D |

Parallel tracks: **A → B → C** (placement and areas; one builder at a time because they share asset-kinds, folder-services and policy) and **D → E** (sharing; touches policy, facts and the Shared listing). The two tracks meet in the sidebar, facts and policy files: merge order is whichever is ready first, the second rebases.

Release gate (owner): the next release waits for A to E, a full `pnpm gate --full`, `pnpm gate --db all` and the hosted walk on merged main, and a rehearsal of the new migrations on a copy of real data.

## Acceptance criteria (measurable)

1. A new person's Personal area is empty; an existing person's four former fixed folders can be renamed, moved and deleted; any kind (diagram, document, component, image, catalog entry, product draft, presentation) can be created in, copied to and moved to any Personal folder. Server tests cover each kind × a nested ordinary folder.
2. Public shows exactly Products, Assets, Projects, Templates, Examples; Assets contains the three former sections with all their items, same ids; a product proposed outside Products and a project created outside Projects are refused with 400 `invalid-request`; a component approved into Public › Templates and into a nested Assets folder appears in the components Library.
3. Catalog is a top-level area for every signed-in person; every existing catalog entry keeps its id and stays resolvable from every diagram that references it (compatibility corpus green); a non-owner's request into a Catalog subfolder waits for that subfolder's owners; a subfolder co-owner's own change goes in directly and resolves in every diagram that references the entry.
4. Shared with me: a newly shared folder or asset appears at the top; it can be moved into the person's own folders and between them; there is no remove action in UI, API or MCP; another person (also an administrator) cannot read that arrangement; withdrawing access removes the item from the arrangement; deleting a person's Shared folder returns its items to the top.
5. Single asset: sharing a diagram from a private Personal folder lets the colleague open it (Reader), edit it (Contributor) or share it on (Co-owner) without seeing anything else in the folder; the email names the asset; moving the asset keeps the grant; Public, Catalog and private copies refuse asset grants; sharing a diagram whose component the colleague cannot read offers that component, and declining still lets the colleague open the diagram with the component drawn as not available.
6. Migration on a copy of production data: no document changes folder except under the two Public/Catalog moves; counts of documents, revisions, publications, comments and grants unchanged; DB suites, hosted walk and `managed-e2e` green.
7. MCP tool contract bumped with the new and changed tools (shared arrangement, asset sharing, catalog area), documented in `docs/managed-mcp.md`; `docs/managed-platform-contract.md` and `docs/managed-policy.md` describe the new placement rules, areas and sharing.

## Known impact (where the old model lives today)

- Slot model: migrations 019, 022, 036, 047, 056 (`folders_slot_check`, `folders_slot_name`); `server/managed/folder-services.mjs` (fixed children, Personal sorting); `server/managed/asset-kinds.mjs` (`personalRootSlot`, `proposalSlots`, `refusedSlots`); `server/managed/policy.mjs` (area slot lists); `server/managed/facts.mjs` (Public area by root slot).
- Catalog: `server/managed/catalog-documents.mjs` (`catalogPlace`), `server/managed/review-services.mjs`, `server/managed/repositories/read-models.mjs` (Personal catalog and registration queries).
- Shared listing: `GET /api/v1/shared` (`listSharedFolders`, `docs/managed-policy.md` "Personal and Shared areas"), `src/managed/areas.ts`.
- UI: `src/managed/areas.ts`, `src/managed/navigation.tsx`, `src/managed/library-collections.ts`, `src/managed/publish-to-public.tsx`, `src/managed/create-target.ts`, `src/managed/move-dialog.tsx`, `src/managed/managed-home.tsx`.
- MCP: `server/managed/mcp/tools.mjs` (`workspace_tree`, `personal_get`, `public_get`, `shared_list`, `folder_*`, `diagram_move`, `document_create`).
- Tests: about 140 files name a slot; the largest are the hosted walk `scripts/tests/managed-e2e-browser.mjs`, `scripts/integration/managed-areas.test.mjs` and `scripts/tests/managed-asset-kinds.test.mjs`.
- In flight on other branches: DG-259 (product seeding, migration 059, `folder-services.mjs`), DG-261 (projects), DG-284/285/286 (workspace and library rail). Builders rebase on main before each merge.

# Citations

- Today's areas plan: [2026-10-10-personal-shared-public-areas-plan.md](2026-10-10-personal-shared-public-areas-plan.md).
- Contract and policy: [managed-platform-contract.md](../../../docs/managed-platform-contract.md), [managed-policy.md](../../../docs/managed-policy.md).
- Code: [asset-kinds.mjs](../../../server/managed/asset-kinds.mjs), [folder-services.mjs](../../../server/managed/folder-services.mjs), [policy.mjs](../../../server/managed/policy.mjs), [catalog-documents.mjs](../../../server/managed/catalog-documents.mjs), [areas.ts](../../../src/managed/areas.ts), [056-products-slot.sql](../../../server/managed/migrations/056-products-slot.sql).
