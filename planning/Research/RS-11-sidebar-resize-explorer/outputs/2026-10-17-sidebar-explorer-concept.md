---
type: "Research Output"
title: "Resizable sidebar and file explorer — concept"
description: "Research output of RS-11: how the hosted Atlas sidebar gets a drag sash with auto-collapse, how dragging it past one third of the window opens the explorer beside the sidebar (the sidebar's tree, a Finder-like grid or list, a detail panel) that becomes the main place to manage folders, documents, access and sharing, which existing parts it reuses, the owner's decisions, the author's calls, the builder-check answers, acceptance criteria and the two-step delivery."
tags: ["research", "RS-11"]
timestamp: "2026-10-26T15:42:47Z"
status: "final"
---

# Resizable sidebar and file explorer — concept

Status: approved to build. Written 2026-10-17 from the owner's request of the same day and six
owner decisions taken in that conversation (D1–D6 below); a builder check (section 14) was answered
the same day and the owner said "we start now". Everything marked **author's call** is mine and
open to correction; everything marked **owner** is the owner's.

## 0. Summary

Hosted Atlas today has a fixed-width sidebar that collapses to an icon rail, and no view of a
folder's contents at all: clicking a folder only expands the tree, and every folder or document
action hides behind a small per-row menu. This concept adds two things.

1. **A sash on the sidebar's right edge.** Drag it to make the sidebar wider or narrower. Let go
   near the left edge and the sidebar collapses to the icon rail it already has. Let go at or past
   one third of the window width and the sidebar turns into the explorer. The width survives a
   reload.
2. **The explorer.** A full-width panel below the tab bar with three columns: the same library
   tree on the left, a Finder-like browser of the current folder in the middle (grid or list, with
   breadcrumbs), and a detail panel on the right showing the selected folder or document and every
   action it offers. Right-click menus, drag to move, keyboard operation, and a New menu make it
   the main place to manage folders, documents, access and sharing. It opens from the sash, from
   an Explorer button next to the sidebar collapse control, from a shortcut, and by clicking a
   folder in the sidebar or on Home.

The explorer reuses what hosted Atlas already has (tree, menus, move/rename/delete/access/share
dialogs, drag-and-drop, cover previews, "used in" cards) and adds no new permission or sharing
semantics. Step 1 delivers the sash and the explorer; step 2 adds sort, grouping, last-changed
times (one additive server field), multi-select with batch move and trash, and the phone layout.

## 1. Intent and why

The owner's words (2026-10-17): "the left navbar needs a resize option … if it's pulled all the way
to the left it should autocollapse … when it's larger than 1/3 of the screen size it should
transform into a full panel covering the whole screen and turn into a full explorer style
experience … the left tree navigation stays, the main content of that panel is a full Mac-like
Finder experience with a detail panel on the right side showing the context of the selected
element (a folder hierarchy or a specific doc, diagram or catalog entry). This will be the main
view for every user to manage files, structures, access, sharing, create new files, reorder them
etc. … extremely user-friendly: right-click context menus, grouping options, switch between grid
and list view of files and folders."

Two screenshots fixed the geometry: the sash sits on the sidebar's right edge (arrow in the first
screenshot); the explorer covers everything below the top tab bar, sidebar included, and the tab
bar stays (red box in the second screenshot).

Why it matters now: with Personal, Shared and Public areas in place (DG-126–DG-128) and roughly
400 organization employees expected, people need one obvious place to see what is in a folder, who owns
it, who can reach it, and to act on it. Today those answers are spread over the sidebar tree,
Home tiles, and dialogs reached through small menus.

## 2. Goals, non-goals, anti-goals

**Goals**

- The sidebar width is the person's choice and is remembered.
- One gesture family covers everything: drag left to collapse, drag right to widen, drag past one
  third to open the explorer, drag the explorer's tree sash all the way left to return.
- The explorer shows a folder's contents and lets a person do every folder and document action
  hosted Atlas already offers, from the place where they see the item: tile, row, tree node,
  detail panel, right-click menu or keyboard.
- Grid and list views, breadcrumbs, and (step 2) sort, group and last-changed times.
- Every action in the explorer is the same action as elsewhere: the same dialog, the same
  permission check, the same server call.
- Full keyboard operation, both themes, desktop widths 1440 and 1024, and (step 2) the phone.

**Non-goals**

- Manual, custom ordering of files and folders (owner decision D2: sort and group only).
- New permission, sharing, publishing or review semantics. The explorer exposes existing ones.
- Changes to the document editor, canvas, lenses or stories.
- Showing Trash and Reviews inside the explorer. They stay the pages they are; their tree entries
  leave the explorer and open the page (author's call, step 1; revisit after use).
- Anything in the retiring local file mode. The explorer is hosted-only by construction because
  it is built on the managed library; local mode keeps its workspace tree until DG-113 removes it.

**Anti-goals** (what would make this a failure even if it works)

- A second, look-alike set of folder and document menus or dialogs. One builder of menu items
  and one host of dialogs must feed the tree, the Home tiles, the explorer tiles and rows, and the
  right-click menus.
- A sidebar that fights the person: snapping back, losing its width on reload, flickering between
  rail and panel while dragging, or opening the explorer by accident during a normal resize.
- Losing the document the person was working in. Entering and leaving the explorer never closes a
  tab or discards unsaved state.
- A detail panel that shows less than the person could learn elsewhere. For a document it must
  show at least what the Home preview and the tree row menu together offer today.

## 3. Owner decisions (2026-10-17)

- **D1 Entry points.** Besides dragging past one third, clicking a folder in the sidebar or a
  folder tile on Home opens that folder in the explorer (today a click only expands the tree). An
  Explorer button next to the sidebar collapse control and a keyboard shortcut open it. Dragging
  the tree sash back returns to the normal sidebar.
- **D2 Reorder.** Sort and group only (name, type, owner, date; group by type, owner, status).
  Dragging moves items between folders. No custom positions, no server change for ordering.
- **D3 Dates.** Yes: add last-changed times to folder and file listings (a small, additive server
  contract change with tests).
- **D4 Delivery.** Two steps. Step 1: the resizable sidebar with auto-collapse, and the explorer
  (tree, grid and list, detail panel, right-click menus with every existing action, drag to move,
  keyboard). Step 2: grouping, multi-select with batch move and trash, dates and sorting, the
  phone layout. Each step is merged, proved in the hosted browser walk and handed over separately.
- **D5 Catalog in the explorer.** Until DG-129 turns catalog entries into governed documents, the
  explorer browses the Public area's Catalog folder read-only in step 1: vendors as tiles, their
  entries inside, the detail panel showing vendor and entry facts, opening an entry on the Catalog
  page. No actions on them.
- **D6 Start now.** Work starts immediately in a new session that orchestrates subagents; it does
  not wait for the Home page rework another session has in progress (section 13).

Earlier owner decisions that bind this work: one hosted runtime and one component per screen
(2026-10-10, `.claude/rules/one-hosted-ui.md`); never ship UI or behaviour changes the owner did
not ask for; a new hosted feature adds a check to the hosted browser proof.

## 4. What exists today (grounding)

- **Shell.** `DiagramShell` wraps a brand-ui `SidebarProvider`; the `Sidebar` is `collapsible="icon"`
  with the brand (header), `RailNav` (content) and the account footer; `SidebarInset` holds the tab
  bar (`DocTabs`), the top bar and the workspace element. The sidebar width is the design system's
  fixed `--sidebar-width` (16rem), set inline by the provider and overridable through its `style`.
  Open/closed state is a cookie; `Mod+B` toggles it. On phone widths (below the design system's
  mobile breakpoint) the sidebar is already a slide-in sheet. Files: `src/shell/diagram-shell.tsx`,
  `src/shell/rail-nav.tsx`, the design system's `sidebar.tsx`.
- **Resize precedent.** The editor/canvas split in `src/shell/document-workspace.tsx` uses the
  design system's `ResizablePanelGroup`, `ResizablePanel` (collapsible, min/max) and
  `ResizableHandle`, persists the width through `modeActions.setEditorWidth` in `src/shell/mode-store.ts`
  (`atlas.shell.editor-width`), and carries a keyboard workaround for Enter on the handle.
- **Library tree.** `ManagedNavigation` in `src/managed/navigation.tsx` renders Personal, Shared and
  Public with `FolderNode` and `FolderContents`; folder rows are draggable, accept drops through
  `useFolderDrop`, and a click expands or collapses. Per-row menus come from `folderMenuItems` and
  `documentMenuItems` (also reused by `src/managed/folder-tile-menu.tsx` for Home tiles). State and
  loading live in `src/managed/store.ts` (`managedNavActions`), pages of 50 documents and 100
  library items. Under the Public Catalog folder the tree shows the release catalog's vendors
  (`ManagedCatalogTree`), which link to the catalog collection on Home.
- **Actions and dialogs.** Create (`ManagedCreateDialog`, `NewFolderDialog`), rename (`NameDialog`),
  delete to trash (`DeleteFolderDialog`, `DeleteDocumentDialog`), move (`previewMove` and
  `commitMove` through `decideDrop` in `src/managed/drop-move.ts` and `MoveDialog`), access
  (`AccessDialog`, grants and owner change), share (`share-dialog.tsx`), copy, propose to Public
  (`publish-to-public.tsx`), import YAML, history (`history-panel.tsx`), used in (`UsedInCardSection`),
  fields (`document-fields-panel.tsx`). Capability gating through `offered(session, capability)` and
  `ownsFolder`/`managesFolder` in `src/managed/session.ts`. These dialogs are hosted in two places
  today: as local state inside `ManagedNavigation` (and duplicated in `FolderTileMenu`), and, for
  Copy, Propose, Publish and History, in the open document's view through `document-store`'s single
  `dialog` slot (`src/managed/document-chrome.tsx`, `src/managed/document-view.tsx`).
- **Home browser.** `src/home/home-view.tsx` and `browser-results.tsx` already have a grid/table
  toggle (`BrowserLayout`, `atlas.home.browser-layout.v1`), cards with cover previews
  (`BrowserResourceCard`), a breadcrumb and a preview sheet; folder tiles (`FolderTile`) open the
  folder in the sidebar tree.
- **Right-click.** Only the local workspace tree handles `onContextMenu` (it opens its row
  `DropdownMenu`). The design system ships a Radix `ContextMenu` family, unused in Atlas so far.
- **Server.** `/api/v1` lists folders and documents by folder with cursor pages; `Folder` and
  `Document` carry no last-changed time. The database keeps `created_at` on documents and on every
  revision (the head revision's time is the last content change). Document kinds are diagram,
  component, Markdown document and catalog entry.
- **Routes.** `#home`, `#m/doc/<id>`, `#m/trash`, `#m/reviews`, `#m/review/<id>`; no folder route.

## 5. The sidebar sash

**Behaviour**

- A sash runs the full height of the sidebar's right edge. Pointer-drag changes the sidebar width
  live. Width is stored in pixels, applied as the sidebar's `--sidebar-width`.
- Live, no jumps (owner decision 2026-10-17, replacing the earlier release-only rule): what a drag
  shows is what it leaves. Below 12rem (192px) the icon rail shows while the pointer is there, and
  dragging back out brings the sidebar back. At one third of the window the explorer opens while
  the pointer is there, and the tree stays at the width it had when the drag began; back under one
  third closes it again. Letting go keeps exactly what is on screen; nothing resizes after the
  release. The rail reopens at the last width.
- With the explorer open, the sash sizes the tree (held to one third) and the explorer follows its
  edge. Closing the explorer leaves the sidebar at the tree's width.
- Default width stays 16rem, so nobody sees a change until they drag.
- Keyboard on the sash: it is focusable, labelled "Resize sidebar", and arrow keys change the width
  in 16px steps; Home collapses; End opens the explorer. (Author's call; mirrors the design
  system's resizable handle keys.)
- The sash is hidden while the sidebar is collapsed to the rail (the rail's own click target
  reopens it) and on phone widths, where the sidebar is a sheet.
- The width is remembered per browser in `localStorage` under `atlas.shell.sidebar-width`
  (author's call: next to the editor width in `mode-store.ts`). The open/closed cookie stays as is.

**Why one third.** The owner named it. Measured as the window's inner width divided by three at
the moment of release, so the rule reads the same on every screen.

**Design options compared (author).**

| Option                                                        | For                                                                                        | Against                                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| A. Own pointer sash setting `--sidebar-width` (chosen)        | Keeps the design system's `Sidebar` (rail, sheet, cookie, `Mod+B`) untouched; small code   | Must implement pointer capture, bounds and keyboard by hand (about one component)                |
| B. Wrap sidebar and inset in `ResizablePanelGroup`            | Reuses the editor split's component and keyboard                                           | Fights the fixed-position sidebar container; loses the rail/sheet behaviour or re-implements it  |

A is chosen because the collapse-to-rail and phone sheet already work and must not change.

## 6. The explorer (step 1)

### 6.1 Layout and placement

> Superseded in part by section 15 (owner rework, 2026-10-17): the explorer is a large modal
> below the tab strip, covering the sidebar too.

- Owner correction 2026-10-17 (replacing the first build's full-page version, which came from an
  author's call made without checking the owner's mockup): the sidebar stays as the left column,
  unchanged, and its tree is the explorer's tree. The explorer covers the top bar and the page to
  the right of the sidebar, from below the tab strip to the window bottom. The explorer's toolbar
  spans its width; the browser and the detail panel sit below it, so the detail panel ends below
  the toolbar. The explorer is a shell state (like the sidebar being
  open), not a route; the active tab and its document stay as they are. Returning from the
  explorer shows the tab exactly as it was left, at least to the degree tab switching preserves
  today. (Author's call: a shell state fits "covers the whole screen" and keeps the current
  document; a route would make the explorer a tab of its own, which the screenshot does not show.)
- Two columns inside a `ResizablePanelGroup` below the toolbar: the browser (takes the rest) and
  the detail panel (default 20rem, minimum 16rem, can be hidden with a
  toggle in the browser toolbar; hidden state remembered). Column widths are remembered.
- The tree's sash is the sidebar's own sash (section 5). The explorer's Close button returns to
  the normal page with the sidebar at the tree's width.

### 6.2 Opening and closing

Opens by: the sash released at one third (section 5); the Explorer button beside the sidebar
collapse control (icon button, label "Explorer", shown in the sidebar header and on the collapsed
rail); the shortcut `Mod+Shift+E` (author's call: the shortcut VS Code uses for its explorer; free
in `src/shell/keymap.ts`; listed in `docs/keyboard.md` and the Settings shortcut list); clicking a
folder's name in the sidebar tree; clicking a folder tile on Home. The folder clicked becomes the
current folder. Opened from the button or shortcut, the explorer shows the last current folder, or
Personal's root the first time.

In the sidebar tree, the chevron still expands and collapses; the name opens the folder in the
explorer and also expands the node (D1). The Home tile menu item "Open in sidebar" becomes "Open
in explorer" (author's call; the old action is what a click now does).

Closes by: the Explorer button (now labelled "Close explorer"), the shortcut again, a close button
at the right end of the explorer toolbar, the tree sash dragged to the left edge, opening a
document (section 6.4), or navigating to any route from the tab bar. Escape does not close the
explorer; it clears the selection and closes open menus (author's call: Escape also backs out of
inspector and edit mode elsewhere, so an extra meaning would surprise).

The explorer state (open or not, current folder id, layout, detail panel shown) is remembered per
browser under `atlas.explorer.*.v1` keys, except "open": a reload starts with the explorer closed
(author's call; a full-screen panel appearing on reload would hide the document tab the person
came back for).

### 6.3 Tree panel

The tree panel renders `ManagedNavigation` itself, the same component as the sidebar, in a
different container. Only one copy is mounted at a time. Inside the explorer, clicking a folder
name sets the current folder and the browser follows; the tree highlights the current folder and
scrolls it into view when the browser navigates (breadcrumb, double-click into a subfolder, Back).
Reviews and Trash at the foot of the tree leave the explorer and open their pages, as today.
Workspace search stays above the tree; a search result's folder or document opens in the browser
with the item selected.

### 6.4 Browser

**Toolbar** (one row): breadcrumb of the current folder from its area root (`BrowserBreadcrumb`
pattern), each segment a drop target in step 2; a New menu (New diagram, New component, New
document, New folder, Import YAML, each gated by the same `offered` capability and folder role as
the tree menu); the grid/list toggle (`ToggleGroup`, `aria-pressed`, remembered under
`atlas.explorer.layout.v1`, separate from Home's key because browsing covers and managing files are
different tasks, author's call); the detail panel toggle; the close button.

**Contents**: the current folder's subfolders first, then its documents, each sorted by name in
step 1 (step 2 adds sort and group controls). Folders show the folder icon, name, owner display and
access mode (restricted badge when `accessMode` is `restricted`). Documents show their kind icon,
title, owner, status and in grid view the cover preview `BrowserResourceCard` already renders.
Status in step 1 is derived from the document itself: Published when it carries a publication
(`publicationId` or `publishedAs`), otherwise Draft, with the existing labels. "Proposed" (an open
proposal by this person for the document) arrives in step 2 with group-by-status, because it needs
the person's open proposals loaded once and joined in the browser (author's call after the builder
check; `ManagedDocument` has no status field and proposals are listed by view, not per document).
The data comes from `managedNavActions`'s per-folder listings so tree and browser never disagree;
the browser shows the "load more" control when a folder has more than one page. The Public Catalog
folder is the one exception (section 6.12).

**Selection**: single click selects (tile or row); the detail panel follows. Click on empty space
clears. Double-click, or Enter, opens: a folder becomes the current folder; a document opens in a
tab (`#m/doc/<id>`) and the explorer closes (author's call: Finder hands a file to its application;
here the document's tab is that application). Step 2 adds multi-select.

**States**: loading skeleton, empty folder ("Nothing here yet" plus the New menu's items as
buttons, when allowed), error with retry (`StatePanel`), and a read-only hint when the person can
only view the folder.

### 6.5 Detail panel

The detail panel shows the selected item, or the current folder when nothing is selected. It is the
one place a person can learn everything about an item and act on it without hunting for a menu.

- **Folder**: name; area; path as breadcrumb; owners (`ownerDisplay`); the person's role (owner,
  manager, editor, viewer, from `ownsFolder`/`managesFolder` and the grants the server returns);
  access mode (inherited or restricted); counts of loaded subfolders and documents; the access
  list (reusing the read-only `AccessBody` from `access-dialog.tsx` inline); and the action buttons
  New folder, New document, Share, Access, Rename, Move, Delete, each gated exactly as the tree menu
  gates it. Access editing stays in the existing `AccessDialog`, opened by the Access button; the
  panel never edits grants in place (author's call after the builder check: one editing surface,
  and DG-56 still owns that surface).
- **Document** (diagram, component, Markdown document or catalog-entry document alike, with its
  kind label): cover preview; title; kind; owner; status; folder path; visibility; publication
  number when published; revision history summary (`history-panel.tsx`'s list, read-only: Restore
  stays in the open document); fields (`document-fields-panel.tsx`); used in (`UsedInCardSection`);
  and the action buttons Open, Rename, Move, Copy, Propose to Public or Publish (where offered),
  Share, Access (through the folder), Delete. Copy, Propose and Publish reuse the dialogs the open
  document's File menu uses today, hosted by the shared action host (section 6.11) so they work for
  a document that is not open.
- **Catalog vendor or entry** (D5, section 6.12): vendor name, entry count, entry facts (name,
  kind, vendor, description) and one button, Open on the Catalog page. No other actions.
- **Empty folder or nothing loaded**: the current folder's card as above.
- Actions open the same dialogs the tree uses. After an action the panel refreshes from the store.

### 6.6 Right-click menus

Every tile, row and tree node, and the browser background, has a context menu (the design system's
`ContextMenu`, Radix). Items come from `folderMenuItems` and `documentMenuItems` in
`src/managed/navigation.tsx`, extended as needed, so the tree row menu, the Home tile menu, the
explorer item menus and the detail panel buttons never diverge (anti-goal 1). The builders take a
surface argument (`tree`, `tile`, `explorer`): the tree and Home tile menus keep exactly the items
they have today, and only the explorer surface adds Open, Copy, Propose or Publish, History and Used
in (author's call after the builder check: the owner's rule against unrequested UI changes keeps
the existing menus as they are; the owner may widen them later). The background menu offers New
(submenu), View as grid or list, and in step 2 Sort by, Group by and Select all. The keyboard opens
the same menu with `Shift+F10` or the context-menu key (Radix handles this). Menu items state what
they do with the existing `NAV_LABELS` wording.

### 6.7 Drag to move

Tiles and rows are draggable with the existing `MANAGED_DRAG_TYPE` payload (`encodeDrag`); folders
in the browser and in the tree accept drops through `useFolderDrop` and `decideDrop`, which already
decides blocked, confirm (opens `MoveDialog`, for example when ownership changes) or commit. Drop
feedback matches the tree's. Dragging a folder onto itself or a descendant is blocked as today.

### 6.8 Keyboard

In the browser: arrow keys move the selection (grid: two-dimensional; list: up and down), Home and
End jump, Enter opens, Backspace goes to the parent folder, `F2` renames, `Delete` moves to trash
after the existing confirm dialog, `Shift+F10` opens the context menu, Escape clears the selection.
Tab order: toolbar, tree, browser, detail panel. The tree keeps the keyboard it has. Focus lands on
the browser's first item when the explorer opens (author's call).

### 6.9 Themes, density, accessibility

The organization Bright and Dark through existing tokens (`--sidebar*`, `--surface*`, `--selection*`,
`--table-*`); no new colours. Icons are lucide with `aria-hidden`. The browser is a `grid` (grid
view) or `table` (list view) with `aria-selected` and accessible names on every item; the detail
panel is a `complementary` region labelled "Details". Live-region announcements for "Moved X to Y"
and "Moved X to trash" reuse what the tree announces today.

### 6.10 Phone (step 1 boundary)

On phone widths the sidebar is already a sheet and has no sash; the Explorer button is still
offered and opens the explorer as a single column (browser only, with the tree and details reached
through two toolbar buttons that open sheets). Step 1 only guarantees it works and is usable; step
2 designs it properly (D4). Author's call to keep the button rather than hide it: the rule against
hiding a feature behind a check applies in spirit.

### 6.11 One action host for dialogs

Today every folder and document dialog (`ManagedCreateDialog`, `NewFolderDialog`, `NameDialog`,
`DeleteFolderDialog`, `DeleteDocumentDialog`, `MoveDialog`, `AccessDialog`) is local state inside
`ManagedNavigation`, and `FolderTileMenu` duplicates that hosting for Home tiles; the open
document's File menu hosts Copy, Propose, Publish and History through `document-store`'s single
`dialog` slot, which assumes a shown document. The explorer's tiles, rows, context menus and detail
panel must open the same dialogs from outside the tree. Author's call after the builder check: one
shared action host (a provider mounted once in the shell, suggested `src/managed/action-host.tsx`)
owns these dialogs and exposes `openAction(kind, target)`; `ManagedNavigation`, `FolderTileMenu` and
the explorer all call it, and the two existing hosts are removed in the same change. The refactor
changes no behaviour and no visible text; the existing browser proof selectors keep passing. Copy,
Propose and Publish are moved to the host so they take an explicit document instead of the shown
one; Restore keeps living in the open document.

### 6.12 The Catalog folder (owner decision D5)

Until DG-129, the Public area's Catalog folder has no folders or documents of its own; the tree
shows the release catalog's vendors under it (`ManagedCatalogTree`, data from `useCatalogRoots` in
`src/catalog/catalog-service.ts`, links to `#home&collection=catalog&vendor=…`). In the explorer the
browser's item model therefore has a third kind beside folder and document: a catalog browse item.
Opening the Catalog folder lists vendors as tiles or rows; entering a vendor lists its entries;
selecting either shows the catalog detail card (section 6.5); double-click or Enter opens the
vendor or entry on the Catalog page and closes the explorer. Catalog items offer no context menu
actions besides Open on the Catalog page, cannot be dragged and accept no drops. Breadcrumbs read
Public / Catalog / Vendor. Grid and list views apply. When DG-129 lands, catalog-entry documents
replace these items without changing the browser's shape.

## 7. Step 2

> Sort, created and last-edited times and the server's `updatedAt` moved into step 1 (section 15).
> Grouping, multi-select, breadcrumb drops, scroll memory and phone long-press menus stay here.

- **Sort and group (D2).** Toolbar controls (and background menu items) Sort by name, kind, owner,
  last changed, ascending or descending; Group by none, kind, owner, status (draft, proposed,
  published). Groups render as headed sections in both grid and list; list view shows sortable
  column headers. Remembered under `atlas.explorer.sort.v1` and `atlas.explorer.group.v1`.
  Sorting and grouping are done in the browser over the fully loaded folder listing: the explorer
  loads every page of the current folder up to a cap of 20 pages (1000 documents, the existing
  `INDEX_PAGE_CAP`), then shows "Showing the first 1000" with a load-more control. (Author's call;
  the alternative, a server `order` parameter on `/documents` and `/folders`, is noted for the
  builder if folders turn out large.) "Proposed" status loads the person's open proposals once per
  explorer session and joins them to documents in the browser.
- **Last-changed times (D3).** The server adds `updatedAt` (RFC 3339) to `Folder`, `Document`,
  `PublishedDocumentItem` and `DeletedDocumentItem` in the contract (`schema/managed-api.v1.json`
  and `docs/managed-platform-contract.md`), optional in the schema so older clients keep working.
  Meaning: the later of the head revision's time and the last rename, move or owner change. The
  database gains `updated_at` on `documents` and `folders` in one migration (the next number after
  029), backfilled from the head revision and from `created_at`, maintained by the write paths.
  Contract and route tests cover the field; the hosted browser proof checks a visible time. The
  explorer shows it in list view's Changed column and in the detail panel; Home's table gets the
  same column (author's call: the same listing, the same field).
- **Multi-select and batch actions (D4).** `Mod`-click and `Shift`-click, `Mod+A`, marquee in grid
  view is optional (builder's call). Batch Move (through `MoveDialog`, one preview per item, one
  confirm) and Move to trash (one confirm listing the items). The detail panel shows the count and
  the batch actions. Drag of a multi-selection moves all.
- **Phone layout.** Explorer as a single column: breadcrumb and New menu on top, browser in list
  view, tree and details as sheets from toolbar buttons, context menus through long-press (Radix
  supports touch) with an explicit "…" button per row as the fallback. Checked at 390 by 844.
- **Breadcrumb segments as drop targets**, and the explorer remembers scroll position per folder.

## 8. Data and server

Step 1 changes no server contract: it reads `/folders`, `/documents?folderId`, `/personal`,
`/shared`, `/public`, grants and used-in exactly as the tree and Home do, through
`src/managed/client.ts`, plus the release catalog through `useCatalogRoots` for the Catalog folder.
Step 2's only contract change is `updatedAt` (section 7). No new routes.

## 9. Persistence (per browser)

| Key                              | Holds                                                   |
| -------------------------------- | ------------------------------------------------------- |
| `atlas.shell.sidebar-width`      | sidebar width in px (default 256)                       |
| `atlas.explorer.folder.v1`       | current folder id (per account, via `account-storage`)   |
| `atlas.explorer.layout.v1`       | `grid` or `list`                                        |
| `atlas.explorer.panels.v1`       | tree and detail widths, detail hidden flag              |
| `atlas.explorer.sort.v1`, `.group.v1` | step 2 sort and group choice                      |

The current folder is per account because folder ids belong to a tenant and person; the rest is a
layout preference and shared across accounts on the machine (author's call).

## 10. Acceptance criteria

**Step 1**

1. At 1440 wide, both themes: dragging the sash sets a width between 192px and one third of the
   window; the width survives a reload; releasing below 192px collapses to the rail and the rail
   reopens at the last width; releasing at one third opens the explorer. The one-third rule is
   also checked once at 1024 wide inside the same walk (viewport resized for that check), and its
   threshold arithmetic has a Node test.
2. The explorer covers the area below the tab bar; the tab bar stays and switching tabs leaves the
   explorer; the previously active document tab is unchanged when the explorer closes.
3. Explorer button (sidebar header and collapsed rail), `Mod+Shift+E`, a sidebar folder name and a
   Home folder tile each open the explorer on the intended folder; the chevron still only expands.
4. Browser shows subfolders then documents of the current folder; grid and list toggle and the
   choice persists; breadcrumb navigates; double-click or Enter on a folder enters it; on a
   document opens its tab and closes the explorer.
5. Detail panel shows the folder card (owners, role, access mode, read-only access list, counts,
   actions) and the document card (cover, kind, owner, status, path, history summary, fields, used
   in, actions). Every action button and every context-menu item performs the same action as the
   tree menu, with the same gating: a viewer sees no Rename, Move, Delete, Access or New. The tree
   row menus and the Home tile menus show exactly the items they show today.
6. Right-click on tile, row, tree node and background opens the menu; `Shift+F10` does too.
7. Dragging a document or folder onto a folder in the browser or the tree moves it, with
   `MoveDialog` confirmation where `decideDrop` requires it; self and descendant drops are blocked.
8. Keyboard: arrows, Enter, Backspace, `F2`, `Delete`, Escape behave as in section 6.8.
9. Phone (390 by 844): no sash; Explorer button opens the single-column explorer; tree and details
   open as sheets; nothing overflows.
10. Public / Catalog in the explorer lists vendors, then a vendor's entries; the detail card shows
    their facts; Enter or double-click opens the Catalog page; no move, rename or delete is offered
    and a drop onto a catalog item is refused.
11. One action host: the tree, the Home tiles and the explorer open the same dialog instances; a
    Node test asserts that `ManagedNavigation` and `FolderTileMenu` render no dialog of their own.
12. `pnpm check` green; Node render tests for the sash bounds and the explorer's menu-item sourcing
    per surface; new checks in `scripts/tests/managed-e2e-browser.mjs` cover 1–11 at 1440 and the
    phone in both themes (plus the 1024 sash check); `docs/keyboard.md` and the Settings shortcut
    list name the new keys.

**Step 2**

13. Sort by name, kind, owner, last changed, both directions; group by kind, owner, status
    (including Proposed); both persist; list headers sort.
14. `updatedAt` present on folders and documents in every listing route, equal to the head
    revision time after a save and to the rename time after a rename; contract and route tests;
    migration applies on the existing database and on a fresh one.
15. Multi-select with `Mod`/`Shift`-click and `Mod+A`; batch move and batch trash with one confirm
    each; drag moves the selection.
16. Phone layout as in section 7; browser proof at 390 by 844.

## 11. Risks

- **Mid-drag flicker between sidebar and explorer.** The drag shows the rail or the explorer live
  (owner decision 2026-10-17), drawn once per animation frame, and the release keeps the last
  frame, so nothing changes after letting go.
- **Design system `Sidebar` changes.** The sash sets a CSS variable the component already reads;
  a design system upgrade that renames it breaks the sash loudly in the browser proof.
- **Large folders.** Client-side sort over a capped listing (step 2) may surprise with very large
  folders; the cap is shown, and a server `order` parameter is the fallback.
- **Two copies of the tree.** Mounting `ManagedNavigation` in two containers is safe only if one is
  mounted at a time; the tests assert a single `Library tree` region.
- **The action host refactor touches the tree and Home.** It is a move of existing state with no
  visible change; the existing browser proof is the regression net, and it is done first so the
  explorer builds on it.
- **Concurrent Home rework.** Another session is changing `src/managed/managed-home.tsx` and the
  browser proof file (section 13); the Home tile change and the new proof checks are done last,
  after a rebase on main.
- **Context menus and drag on touch.** Covered in step 2's phone layout; step 1 only guarantees no
  breakage.

## 12. Left to the builder

- Sash implementation details (pointer capture, `requestAnimationFrame` batching, hit area width).
- Whether the hidden document workspace stays mounted or unmounts while the explorer is open, as
  long as acceptance criterion 2 holds.
- Grid tile size and list column widths; skeleton shapes; exact empty-state wording within the
  existing `NAV_LABELS` register.
- Where the explorer's components live (suggested: `src/explorer/` with `explorer-store.ts`,
  `explorer.tsx`, `explorer-browser.tsx`, `explorer-details.tsx`, `item-context-menu.tsx`, and
  `src/shell/sidebar-sash.tsx`), the action host's API shape, and how
  `folderMenuItems`/`documentMenuItems` are extended to feed both `DropdownMenu` and `ContextMenu`
  items per surface.
- Type-to-select (first letters) in the browser; marquee selection in step 2.
- The step 2 migration's exact statements and the backfill query.

## 13. Delivery

Two roadmap items, created from this concept on 2026-10-17 after the owner's "we start now" (D6):

- **Step 1 — resizable sidebar and explorer** (sections 5, 6, 8–10 criteria 1–12). Depends on
  nothing open; builds on DG-126–DG-128's areas. Integrated on a `wp/` worktree, gates: `pnpm check`,
  Node tests, the hosted browser proof with the new checks at 1440 and the phone in both themes;
  then merged and handed over. Build order inside the step: action host refactor first (criterion
  11, proof unchanged), then the sash, then the explorer shell and browser, then the detail panel
  and menus, then drag, keyboard and catalog browse, and last the Home tile click and the new proof
  checks, after rebasing on main so the other session's Home rework is already in.
- **Step 2 — sort, group, dates, multi-select, phone** (section 7, criteria 13–16). Depends on
  step 1. Adds the `updatedAt` contract change with its migration, contract tests and route tests.

Each step is proved in the hosted browser walk before merge, and each adds its checks to
`scripts/tests/managed-e2e-browser.mjs` so a regression is a product bug. The owner asked (D6) that
a new session orchestrate the build with subagents; the handover prompt names the base commit,
the worktree, the roadmap items and the gates.

## 14. Builder check (2026-10-17)

A fresh reader planned from this document and asked six questions. How each was settled:

| # | Question                                                                                   | Settled                                                                                                                                     |
| - | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 | Who hosts the dialogs the explorer opens from outside the tree?                            | Author's call: one shared action host (section 6.11), tree and Home tiles switched to it in the same change.                                 |
| 2 | Open, Copy, Propose, History, Used in have no shared menu builder; add them everywhere?    | Author's call: builders take a surface argument; only the explorer gains them (section 6.6). History read-only in the panel; Restore stays in the open document. |
| 3 | Where does "proposed" status come from?                                                    | Author's call: step 1 shows Draft or Published from the document; Proposed joins in step 2 with the proposals list (sections 6.4, 7).         |
| 4 | Is in-place grant editing in the detail panel step-1 scope?                                | Author's call: no; the panel shows the read-only access list and the Access button opens the existing dialog (section 6.5).                   |
| 5 | What does the browser show for Public / Catalog before DG-129?                             | Owner (D5): vendors and entries browsed read-only in step 1 (section 6.12).                                                                 |
| 6 | Build on main after the concurrent Home rework lands, or start now on a worktree?          | Owner (D6): start now, in a new orchestrating session; Home touched last after a rebase (section 13).                                        |

Proof widths (the reader's lower point): author's call to run the explorer checks at 1440 and the
phone like the rest of the walk, with one 1024 check of the sash threshold (criterion 1), rather
than a full third pass.

## 15. Owner rework (2026-10-17, second correction)

After the corrected layout (section 6.1) the owner rejected the result on seven points: it must be
a very large modal, not a page; folder tiles were smaller than file tiles; the cover was taller
than wide; the card hover differed from Home's; the New button differed from Home's; macOS Finder
column navigation was missing; and the table showed no created or last-edited date, no owner and
no sort. The owner chose, each time the recommended option: a modal "full width, below the tabs";
a folder tile with a big folder icon and its item count; a column view with the details panel on
the right; Home's New button opening a menu. What step 1 now does, and the calls made building it:

- **Modal.** Below the top row (sidebar header and tab strip) the explorer covers the whole app,
  sidebar included, leaving a 0.5rem margin of dimmed app left, right and bottom. Its own frame
  uses the Dialog tokens with `rounded-xl` (the Dialog component cannot start below the top row).
  Its header holds the title and a close button at the right edge. The tab strip stays clickable
  with the pointer and a tab click closes the explorer; keyboard focus stays inside it. Escape
  clears a selection first, then closes (replaces section 6.2's call that Escape never closes). A
  click on the dimmed margin closes it. No exit animation. The tree is the sidebar's own tree at
  the sidebar's width; its sash dragged below 192 px closes the explorer live; Home on that sash
  closes it, End does nothing.
- **Cards.** Grid cards are Home's own cover card for folders and documents alike: same size,
  corners, shadow and hover lift, the cover wider than high. A folder's cover is a large folder
  glyph with its item count.
- **New button.** Home's New button, opening a menu.
- **Columns.** A third layout beside grid and list: Finder-style columns, one per folder level,
  with the details panel on the right. Left and right arrows move between columns; the view is one
  tab stop; drag and right-click work as in the other layouts; Public / Catalog shows its vendors
  as a column. Desktop only: on a phone a stored "columns" choice shows the list.
- **List and sort.** The list shows Name, Kind, Owner, Created, Last edited and Status; Kind and
  Created hide when the pane is narrower than 48rem; an unknown value shows a dash read as
  "Unknown"; times show date and time; the list never scrolls sideways (long names truncate).
  Every layout sorts: list headers with `aria-sort`, and a toolbar Sort menu sharing the same
  choice (by name, kind, owner, created, last edited or status; ascending or descending), folders
  always first, Name ascending by default. The choice is remembered per account under
  `atlas.managed.explorer.sort.v1:<tenant>:<subject>` (the existing per-account storage helper,
  replacing section 9's planned `atlas.explorer.sort.v1`). Sorting covers the pages loaded so far;
  the 20-page full load of section 7 stays in step 2.
- **Server times and owners.** Migration 031 (schema 31) adds `updated_at` to documents and
  `created_at` and `updated_at` to folders, backfilled from revisions and the audit log, kept by
  triggers. The contract gains optional `createdAt`, `updatedAt` and `owner` on `Folder` and
  `Document`, `createdAt` and `updatedAt` on `PublishedDocumentItem`, and `updatedAt` on
  `DeletedDocumentItem`. A folder's owner is a new `owner` field; `ownerDisplay` keeps its meaning
  (a Shared item in a colleague's Personal area). `updatedAt` follows section 7's meaning; a grant
  change does not count; folders do not roll up their children. The detail panel shows Created and
  Last edited. Home's table does not show them yet (step 2).
- **Folder counts.** Counted in the browser, not on the server: a folder item, once on screen,
  loads its folder's first page through the store (four at a time, once per explorer session), so
  the count is exactly what the person can list and reveals nothing hidden. A folder with more than
  one page reads "N+ items". (A server count would either repeat the access policy in SQL, risking
  a count of hidden items, or cost one policy scan per folder.)

Known limits: owner names are visible to anyone who can read the item; the backfill cannot see
owner changes made in the access dialog before migration 031; the MCP tools do not return the new
fields yet.

# Citations

- Owner request and decisions D1–D6: conversation of 2026-10-17 (no separate note; the decisions
  are recorded in section 3 and carried into the two roadmap items).
- Shell and sidebar: [src/shell/diagram-shell.tsx](../../../../src/shell/diagram-shell.tsx),
  [src/shell/rail-nav.tsx](../../../../src/shell/rail-nav.tsx),
  [src/shell/mode-store.ts](../../../../src/shell/mode-store.ts),
  [src/shell/keymap.ts](../../../../src/shell/keymap.ts),
  [src/shell/document-workspace.tsx](../../../../src/shell/document-workspace.tsx) (resizable split).
- Library tree, menus, actions: [src/managed/navigation.tsx](../../../../src/managed/navigation.tsx),
  [src/managed/store.ts](../../../../src/managed/store.ts),
  [src/managed/folder-tile-menu.tsx](../../../../src/managed/folder-tile-menu.tsx),
  [src/managed/drop-move.ts](../../../../src/managed/drop-move.ts),
  [src/managed/move-dialog.tsx](../../../../src/managed/move-dialog.tsx),
  [src/managed/access-dialog.tsx](../../../../src/managed/access-dialog.tsx),
  [src/managed/share-dialog.tsx](../../../../src/managed/share-dialog.tsx),
  [src/managed/name-dialog.tsx](../../../../src/managed/name-dialog.tsx),
  [src/managed/history-panel.tsx](../../../../src/managed/history-panel.tsx),
  [src/managed/used-in-card.tsx](../../../../src/managed/used-in-card.tsx),
  [src/managed/document-chrome.tsx](../../../../src/managed/document-chrome.tsx),
  [src/managed/document-view.tsx](../../../../src/managed/document-view.tsx),
  [src/managed/session.ts](../../../../src/managed/session.ts),
  [src/managed/guards.ts](../../../../src/managed/guards.ts),
  [src/managed/client.ts](../../../../src/managed/client.ts).
- Rework (section 15): [src/explorer/explorer-modal.ts](../../../../src/explorer/explorer-modal.ts),
  [src/explorer/explorer-columns.tsx](../../../../src/explorer/explorer-columns.tsx),
  [src/explorer/explorer-sort.ts](../../../../src/explorer/explorer-sort.ts),
  [src/explorer/explorer-count-loads.ts](../../../../src/explorer/explorer-count-loads.ts),
  [src/home/landing-parts.tsx](../../../../src/home/landing-parts.tsx),
  [server/managed/migrations/031-item-times.sql](../../../../server/managed/migrations/031-item-times.sql).
- Catalog: [src/catalog/catalog-service.ts](../../../../src/catalog/catalog-service.ts).
- Home browser: [src/home/home-view.tsx](../../../../src/home/home-view.tsx),
  [src/home/browser-results.tsx](../../../../src/home/browser-results.tsx),
  [src/home/browser-state.ts](../../../../src/home/browser-state.ts),
  [src/home/browser-navigation.tsx](../../../../src/home/browser-navigation.tsx),
  [src/managed/managed-home.tsx](../../../../src/managed/managed-home.tsx).
- Right-click precedent: [src/shell/workspace-tree.tsx](../../../../src/shell/workspace-tree.tsx).
- Routes: [src/routes/use-hash.ts](../../../../src/routes/use-hash.ts).
- Server and contract: [schema/managed-api.v1.json](../../../../schema/managed-api.v1.json),
  [docs/managed-platform-contract.md](../../../../docs/managed-platform-contract.md),
  `server/managed/routes/folders.mjs`, `server/managed/routes/documents.mjs`,
  `server/managed/migrations/001-foundation.sql`.
- Rules and gates: [.claude/rules/one-hosted-ui.md](../../../../.claude/rules/one-hosted-ui.md),
  [docs/keyboard.md](../../../../docs/keyboard.md), [docs/testing.md](../../../../docs/testing.md),
  `scripts/tests/managed-e2e-browser.mjs`.
- Areas and prior items: [current roadmap](../../../Roadmap/plans/current.md),
  [DG-127 sidebar areas](../../../Roadmap/completed/DG-127-sidebar-personal-shared-public/item.md),
  [DG-56 sharing and permissions UI](../../../Roadmap/completed/DG-56-sharing-permissions-ui/item.md),
  [DG-129 catalog as governed documents](../../../Roadmap/completed/DG-129-catalog-as-governed-documents/item.md).
