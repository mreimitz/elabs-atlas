---
type: "Roadmap Item"
title: "Dashboard app shell frame with editor/canvas split"
description: "Dashboard app shell frame with editor/canvas split"
tags: ["roadmap","DG-02","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "S (1 day)"
depends_on: ["DG-01"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §6 (maintainer: the dashboard app shell); apps/diagram/docs/verified-apis.md"
---


# DG-02 Dashboard shell + split

Read `docs/verified-apis.md` first. Before writing any JSX, open `packages/cli/templates/dashboard.tsx` (generated from `packages/charts/src/templates-dashboard.stories.tsx`) and copy its shell structure — that file **is** the dashboard app shell the maintainer chose.

## Finding

- The dashboard template composes `SidebarProvider > Sidebar(SidebarHeader, SidebarContent > SidebarGroup > SidebarGroupLabel + SidebarGroupContent > SidebarMenu > SidebarMenuItem > SidebarMenuButton, SidebarFooter) + SidebarInset(top bar with SidebarTrigger, then content)`, all from `@elabs-ai/components-ui`, `AppIcon` from icons, Lucide glyphs for nav.
- `ResizablePanelGroup` / `ResizablePanel` / `ResizableHandle` exist in ui (`packages/ui/src/components/resizable`). `CodeEditor` (editor) and `CanvasShell`, `Background`, `ZoomControls`, `FlowMiniMap` (flow) exist.

## Steps

1. `shell/diagram-shell.tsx` — copy the template's shell verbatim in structure, then replace content:
   ```tsx
   export function DiagramShell({ children }: { children: ReactNode }) {
     return (
       <SidebarProvider>
         <Sidebar collapsible="icon">                       {/* keep whatever prop the template uses */}
           <SidebarHeader>…AppIcon + "Diagram" (Heading)…</SidebarHeader>
           <SidebarContent><SidebarNav /></SidebarContent>
           <SidebarFooter><ThemeMenu /></SidebarFooter>
         </Sidebar>
         <SidebarInset>
           <TopBar />
           <div className="flex min-h-0 flex-1">{children}</div>
         </SidebarInset>
       </SidebarProvider>
     );
   }
   ```
   **Check:** `typecheck:local` green with `children` = a placeholder div.
2. `shell/sidebar-nav.tsx`: three `SidebarGroup`s — **Examples** (label only, empty `SidebarMenu`; DG-13 fills it), **Icon packs** (empty; DG-04 fills it), **Settings** (one `SidebarMenuButton` "Preferences", disabled). Lucide glyphs: `LayoutTemplate`, `Shapes`, `Settings`.
3. `shell/theme-menu.tsx`: `DropdownMenu` listing `useTheme().themes`; the trigger is a `SidebarMenuButton` showing the current theme label (`useTheme().themeDefinitions?` — check the exact field in `packages/tokens/src/theme-provider.tsx` L41–60 and quote it; fall back to the raw `theme` string). Selecting calls `setTheme`.
   **Check:** switching to `org-dark` changes the shell's colours.
4. `shell/top-bar.tsx`: `<header className="flex h-12 items-center gap-2 border-b border-border px-3">` with `SidebarTrigger`, `<Heading level={…}>` "Untitled diagram" (prop from DG-12 later; hard-code now), a spacer, and three **disabled** `Button variant="outline" size="sm"`: "LR / TB", "Auto layout", "Export". Add `<StatusBadge>` showing a character count from a `text` prop (removed in DG-12).
5. `panes/editor-pane.tsx`:
   ```tsx
   export function EditorPane({ value, onChange }: { value: string; onChange: (v: string) => void }) {
     return <CodeEditor value={value} onChange={onChange} language="yaml" height="100%" ariaLabel="Diagram YAML" contextMenu="brand" />;
   }
   ```
6. `panes/canvas-pane.tsx`:
   ```tsx
   export function CanvasPane() {
     return (
       <ReactFlowProvider>
         <CanvasShell nodes={[]} edges={[]} fitView proOptions={{ hideAttribution: true }}>
           <ZoomControls />
           <FlowMiniMap />
         </CanvasShell>
       </ReactFlowProvider>
     );
   }
   ```
   (`CanvasShell` renders `Background` itself when `background` is true — verify in `canvas-shell.tsx` and do not add a second one.)
7. `app.tsx`: `useState` for `text` (a 10-line YAML sample); render
   `<DiagramShell><ResizablePanelGroup direction="horizontal"><ResizablePanel defaultSize={40} minSize={25}><EditorPane …/></ResizablePanel><ResizableHandle withHandle /><ResizablePanel minSize={25}><CanvasPane/></ResizablePanel></ResizablePanelGroup></DiagramShell>` (confirm `withHandle` exists in `resizable.tsx`; drop it if not).
   **Check:** dev server shows sidebar + top bar + editor left + empty dotted canvas right.
8. `pnpm brand-ui audit --strict apps/diagram/src`. **Check:** zero findings (paste output).
9. Keyboard walk in the browser: Tab from the page start → SidebarTrigger → sidebar items → theme menu → top-bar buttons → Resizable handle (arrow keys move it) → editor. **Check:** a visible focus ring on every stop; record a short GIF or list the stops.

## Acceptance

- Screenshots at 1440 px in `light`, `dark`, `org-light`.
- Sidebar collapses/expands via `SidebarTrigger`; the split drags and moves with arrow keys.
- Typing in the editor updates the top-bar count.
- Audit output: zero findings.

## Test / gate

Steps 7–9; `typecheck:local`, `lint:local`.

## Stop conditions

`ResizablePanelGroup`/`ResizableHandle` props differ from what step 7 assumes → read `packages/ui/src/components/resizable/resizable.tsx` and adapt, quoting the props · the dashboard template uses a shell part not listed in verified-apis.md → use it as the template does and note it.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-02-dashboard-shell-and-split.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-02
title: "Dashboard app shell frame with editor/canvas split"
status: done
priority: P0
effort: S (1 day)
wave: 0
depends_on: [DG-01]
blocks: [DG-03]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/app.tsx
  - apps/diagram/src/shell/diagram-shell.tsx (new)
  - apps/diagram/src/shell/sidebar-nav.tsx (new)
  - apps/diagram/src/shell/top-bar.tsx (new)
  - apps/diagram/src/shell/theme-menu.tsx (new)
  - apps/diagram/src/panes/editor-pane.tsx (new)
  - apps/diagram/src/panes/canvas-pane.tsx (new)
source: apps/diagram/docs/2026-09-26-plan.md §6 (maintainer: the dashboard app shell); apps/diagram/docs/verified-apis.md
```
