---
type: "Roadmap Item"
title: "App shell v2: Atlas rail (Home / Workspace / Catalog / Settings), diagram tabs, view ⇄ edit, keyboard map"
description: "App shell v2: Atlas rail (Home / Workspace / Catalog / Settings), diagram tabs, view ⇄ edit, keyboard map"
tags: ["roadmap","DG-22","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2–3 days)"
depends_on: ["DG-20","DG-21"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §3.1, §3.3, §3.4, V7, §9.8"
---


# DG-22 Shell v2

Read plan §3.1–3.4 and V7; `docs/verified-apis.md`; the current `src/shell/*` and `src/app.tsx` (hash routing, `useHash`). Keep the dashboard app shell (`SidebarProvider`/`Sidebar`/`SidebarInset`); change what it holds.

## Finding

- v1 routes are dev galleries plus `#present`; the sidebar lists icon packs; the editor/canvas split is always on; one document at a time. v2 needs: Home, a workspace tree, Catalog, Settings; tabs for several open diagrams; view mode by default with Edit sliding the editor + inspector in.
- ui ships `Tabs`, `Breadcrumb`, `ScrollArea`, `Kbd`, `Tooltip`, `Command` (cmdk) — verified in `packages/ui/src/index.ts` L168–247.

## Steps

1. **Routes** (`use-hash.ts`): `parseRoute(hash)` → `{ kind: "home" } | { kind: "doc", path, present?: boolean, step?: number } | { kind: "catalog", vendor?, entry? } | { kind: "settings" } | { kind: "dev", name }`; `toHash(route)`. `#` and `#home` → home. Old `#doc=…` share links map to `{ kind: "doc" }` for one release (note in code).
   **Check:** dev-only table of 8 hashes → parsed routes in the console.
2. **Rail** (`rail-nav.tsx`): `Sidebar collapsible="icon"` with four `SidebarMenuButton`s (Home `House`, Workspace `FolderTree`, Catalog `Shapes`, Settings `Settings`), the active one `isActive`; below Workspace, `workspace-tree.tsx` renders the tree from `workspace-store` (folders collapsible with `SidebarMenuSub`, files as buttons; right-click/… menu: New diagram here, New folder, Rename, Move to…, Trash — `DropdownMenu`; drag a file onto a folder = move). Selecting a file → `#d/<path>`.
3. **Tabs** (`doc-tabs.tsx`): open documents (`mode-store.openDocs: { path, title, dirty }[]`) as a `Tabs` row under the top bar; middle-click/× closes (confirm only if the autosave failed); `⌘W` closes active; `⌘⇧]`/`[` cycle. Opening from the tree/home adds a tab; drill-down (DG-27) and "Open component" use `openDoc(path)`.
4. **Mode** (`mode-store.ts`): `mode: "view" | "edit"` per document (default view), `inspectorOpen`, `editorWidth`; `E` toggles; the editor pane (`ResizablePanel`) mounts only in edit mode with a 200 ms slide (`MOTION`); inspector likewise on the right (`Sheet`-like inline panel, 280 px).
5. **Top bar**: left `SidebarTrigger` + `Breadcrumb` (folder › title); centre: view mode → story controls slot (DG-31 fills; empty now) · edit mode → direction / node style / layout controls (from v1); right: "Saved · 12:03" `text-meta` (from autosave), `Edit`/`Done` toggle (`Button variant="outline"` with `Kbd E`), Present, Export, theme. Overflow into a menu below 1100 px (v1's `DiagramOptionsMenu`).
6. **Keymap** (`keymap.ts`): one `keydown` listener at the shell (ignoring events inside Monaco/inputs): `E`, `P` (present), `⌘K` (opens ui `Command` palette — DG-29 fills it; now: switch document, go to Home/Catalog), `⌘W`, `←/→` (story, only when a story bar is mounted), `Esc` (close inspector → leave edit → leave present). `docs/keyboard.md` lists them; Settings shows the same list.
7. **Home/Catalog/Settings placeholders**: routes render `EmptyState` cards titled accordingly (DG-23/24 replace them). `#dev/nodes` etc. keep the v1 galleries.
8. **Rename**: `index.html` title "Atlas"; sidebar header `AppIcon` + "Atlas"; share links carry `Atlas · <title>`.
9. Browser: open → Home placeholder; click a tree file → tab opens in view mode (canvas full width, no editor); `E` → editor slides in; edit → "Saved" updates; open a second file → two tabs; `⌘W`; `⌘K` switches docs; keyboard walk of the rail. Record.

## Acceptance

- Step 9 recording; screenshots light/dark of view and edit modes at 1440 and 1100 px; audit clean; the v1 examples still render identically in view mode (compare with DG-20 screenshots).

## Test / gate

Step 9; `typecheck:local`, `lint:local`, audit.

## Stop conditions

`Tabs` is not suited to a closable document strip (it is a Radix tabs list) → build the strip from `Button`s inside a `role="tablist"` div and note it as a ui gap (`DocumentTabs`) · `Sidebar collapsible` prop name differs → read `sidebar.tsx`.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-22-shell-v2.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-22
title: "App shell v2: Atlas rail (Home / Workspace / Catalog / Settings), diagram tabs, view ⇄ edit, keyboard map"
status: done
priority: P0
effort: M (2–3 days)
wave: 0
depends_on: [DG-20, DG-21]
blocks: [DG-23, DG-25, DG-27]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/index.html (title "Atlas")
  - apps/diagram/src/app.tsx (routes: `#home`, `#d/<path>`, `#catalog[/vendor[/entry]]`, `#settings`; dev galleries stay under `#dev/*`)
  - apps/diagram/src/routes/use-hash.ts (parse helpers)
  - apps/diagram/src/shell/diagram-shell.tsx
  - apps/diagram/src/shell/rail-nav.tsx (new — replaces sidebar-nav.tsx's groups)
  - apps/diagram/src/shell/workspace-tree.tsx (new — folder tree in the sidebar)
  - apps/diagram/src/shell/doc-tabs.tsx (new)
  - apps/diagram/src/shell/top-bar.tsx (mode toggle, saved indicator, contextual controls)
  - apps/diagram/src/shell/mode-store.ts (new — view|edit, panel visibility)
  - apps/diagram/src/shell/keymap.ts (new)
  - apps/diagram/src/shell/editor-visibility.tsx (fold into mode-store)
  - apps/diagram/docs/keyboard.md (new)
  - apps/diagram/src/shell/sidebar-nav.tsx (added by the orchestrator 2026-09-27 — replaced by rail-nav; carries DG-21's temporary autosave/live-reload mount)
  - apps/diagram/src/io/document-controls.tsx (added 2026-09-27 — File menu Open/Save become Import/Export, DG-21 deviation)
  - apps/diagram/src/chrome/title-block.tsx (added 2026-09-27 — append-only `// DG-22` section: folder + last-saved date in the source line)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §3.1, §3.3, §3.4, V7, §9.8
```
