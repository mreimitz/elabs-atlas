---
type: "Roadmap Item"
title: "Composite rendering: collapsed node with inner ports, inline zone, expand transition, drill-down with breadcrumb, Open component"
description: "Composite rendering: collapsed node with inner ports, inline zone, expand transition, drill-down with breadcrumb, Open component"
tags: ["roadmap","DG-27","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (3 days)"
depends_on: ["DG-26","DG-22"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §3.3, V3, §9.3"
---


# DG-27 Composite rendering

Read `docs/2026-09-27-atlas-v2-plan.md` (§3.3, V3, §9.3) and `docs/verified-apis.md` first.

## Delivery — 2026-09-28

Completed and pushed to origin/main at `93abc70b` (UI `5d6315ca`, navigation correction `f5541b62`). The current contract below is delivered: measured named ports, inline expansion, nested read-only inspection, guarded Open diagram, and preserved parent editing state/camera. Independent functional and brand UI review closed every finding. Final integrated browser/MCP suites, 360 Node tests, app gates and repository gates pass. Navigation, IntelliSense, tab-bar and view-mode regressions also pass. Evidence: `../.evidence/roadmap-composites/SUMMARY.md`.

The older Finding/Change/Acceptance sections remain historical design notes; the current contract supersedes their cut peek thumbnails and outdated APIs/routes.

## Current implementation contract — 2026-09-28

This addendum supersedes stale mock APIs and the peek-thumbnail acceptance below. The success plan keeps collapsed composites, inline expansion and drill-down; it explicitly cuts peek thumbnails. The actual syntax is `ref: ws/<path>`; references can point to any valid workspace diagram.

1. **Rendering:** register a real `arch/composite` renderer in `src/nodes/node-types.ts`. Existing compiled data supplies `component`, `count`, `ports`, `pending` and `broken`. Inner endpoint handles and labels must agree with actual edge endpoints, including both directions and multiple ports. Broken/pending references keep an explicit written state.
2. **Expansion:** consume DG-26 Part 3's compiled instance zone and read-only inner data. Only Edit mode may persist an instance's `expand:`. View-mode exploration must remain temporary and must not write YAML, history or thumbnails. Manual layout retains the collapsed reference and explains why expansion is unavailable. Temporary compile options are `expand?: ReadonlySet<string>` and `collapse?: ReadonlySet<string>`; collapse takes precedence, and manual layout takes precedence over both. Invalidate viewer overrides when authored text changes. Respect reduced motion and cancel obsolete transitions during tab or lens changes.
3. **Inspection:** double-click or Enter on a valid reference opens a read-only nested view. Preserve the parent document, dirty text, selected tab, history and camera. Show the ancestor trail and a way back; Escape and ancestor crumbs restore the correct level and camera. Nested references and cold deep links work; missing/invalid or changing targets provide a recoverable explanation. Adopt the existing hash grammar, canonical `#d/<parent>&into=<instance-chain>`; do not reinterpret an encoded filename as flags.
4. **Open diagram:** explicitly opening the source adds/selects its own document tab and enables editing through the normal guarded document navigation. It must not bypass failed-save/conflict protection.
5. **Guards:** nested inspection offers no mutation controls, delete/drag/reconnect/drop, editor shortcuts or autosave writes. Outer parent controls must not accidentally act on a nested graph. Inlined descendants have no authored origin and cannot be edited through the inspector or layout actions.

### Verified source contracts

- `compileArch` lives in `src/spec/compile/compile-arch.ts`; Part 3 extends its optional compile options. `compileText(text, sources)` uses explicit catalog/file snapshots or current editor snapshots.
- `entryOf(compiled, id)` in `state/entries.ts` derives editability from `origin`, not a dotted-ID heuristic. The expanded instance retains the original node's origin; descendants and copied flows do not.
- `modeActions.openDoc` is not an API: `openDoc(path, { mode })` is a named export from `shell/mode-store.ts`. It goes through guarded navigation.
- `parseRoute`/`toHash` in `routes/use-hash.ts` use `&`-separated flags, preserve lens/presentation flags, and encode path segments.
- React Flow 12.11.1 provides `getViewport`, `setViewport`, `fitBounds`; verify option types from installed source and use the application's motion helpers. `useCanvasInteraction` already owns zone double-click and Escape/focus behavior; compose these handlers rather than overwriting them.

### Required checks

- Pure compiler tests cover nested/shared references, metadata, direct/dotted ends, immutable input, read-only origin mapping, manual fallback and bounded expansion.
- Browser tests cover the two shipped templates plus a small nested reference fixture: visible ports, expand/collapse edge reattachment, no inner writes, double-click/Enter, breadcrumbs/Escape, Open diagram, dark/light at desktop/phone, reduced motion and rapid navigation.
- Delay reads and fail a parent save: obsolete results must not replace the selected document, and unsaved text must survive. Live `#v` remains read-only. Record meaningful screenshots/video and clean only disposable fixture files.
- Run explicit app typecheck/lint/build, audit, focused tests and independent review. Merge and push each reviewed stream separately. Root owns integration documentation and roadmap status; workers own their isolated implementation branches.

## Finding

- V3: collapsed composite (icon tile with stacked-card edge from DG-20's mock, title, child count, labelled ports for inner-targeted flows) or expanded inline zone; `expand:` per instance, switchable on the canvas with a transition; double-click/Enter drills down: the camera zooms into the node, the component fades in, breadcrumb `Landscape › Analytics Cloud tenant`, Esc/crumb back. Inside, view mode of the component (read-only); "Open component" opens its own tab (DG-22).

## Change

1. `composite-node.tsx` on `FlowNodeCard`: tile look from DG-20, `ServiceLogo` from `component.icon`, count, ports rendered from `data.ports` with `FlowPort port=<innerId>` and a tiny label; hover → details card peek (thumbnail from the component's `.thumb.svg`).
2. Expand/collapse: toggle in the node header and in the inspector writes `expand:` (write-back); the canvas cross-fades between the composite and the inlined zone over `MOTION.base`, then re-layouts.
3. `drill-down.ts`: stack of `{ path, viewport }`; enter = `fitBounds(node, 600ms)` then swap the document to the component (read-only mode flag) with a fade; exit = reverse; breadcrumb in the top bar (ui `Breadcrumb`); `Esc` pops; deep links `#d/<path>?into=tenant`.
4. Edges to `tenant.qca`: collapsed → end at the composite's port; expanded → end at the inner node (`tenant.qca`).

## Acceptance

- Recording: collapse ⇄ expand with transition; drill-down and back with breadcrumb; an inner-targeted flow re-attaches correctly in both states; peek thumbnail on hover; Open component opens a tab in edit mode.

## Test / gate

Browser recording/screenshots as listed in Acceptance; `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src`; root `pnpm typecheck && pnpm lint` still exclude the app.

## Orchestrator notes

**Hardening pending:** before this wave starts, the orchestrator verifies every API named here in the source, updates `docs/verified-apis.md`, expands `## Change` into numbered Steps→Check with file skeletons, and adds Stop conditions — as DG-20…22 have. Do not hand this item to a sonnet/haiku agent before that.

Opus. Camera motion uses React Flow's `setViewport(…, { duration })`/`fitBounds`; verify the v12 API names in `@xyflow/react` types before use.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-27-composite-rendering.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-27
title: "Composite rendering: collapsed node with inner ports, inline zone, expand transition, drill-down with breadcrumb, Open component"
status: done
priority: P0
effort: M (3 days)
wave: 2
depends_on: [DG-26, DG-22]
blocks: [DG-31]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/nodes/composite-node.tsx (new)
  - apps/diagram/src/nodes/node-types.ts
  - apps/diagram/src/edges/data-flow-edge.tsx (inner-port endpoints)
  - apps/diagram/src/interaction/drill-down.ts (new — camera zoom-in, breadcrumb stack)
  - apps/diagram/src/shell/top-bar.tsx (breadcrumb)
  - apps/diagram/src/interaction/details-card.tsx (peek thumbnail, Open component)
  - apps/diagram/src/layout/* (expanded instance = zone; composite size)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §3.3, V3, §9.3
```
