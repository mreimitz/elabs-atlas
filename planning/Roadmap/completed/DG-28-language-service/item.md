---
type: "Roadmap Item"
title: "Language service: schema completions/hover, id completions, icon + component completions with previews, snippets, quick-fixes"
description: "Language service: schema completions/hover, id completions, icon + component completions with previews, snippets, quick-fixes"
tags: ["roadmap","DG-28","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (3 days)"
depends_on: ["DG-24","DG-26"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §5"
---


## Delivery status — 2026-09-28

Reference-aware suggestions, inherited metadata/hover, icon previews, component snippets and provider lifecycle guards are merged (`273e72a2`). Qualified inner endpoints for collapsed diagrams followed in `159f8a7f`, including bounded traversal and prefix lookup. Final actual Monaco suite: 44 checks, zero page errors; independent review passed. Story/step snippets remain dependent on DG-31; quick-fixes and outline remain outside the current R1 slice.

## Current implementation contract — 2026-09-28

Main `371e8ca8` already ships contextual schema/ref/icon/ID completions and hover, path title search, live-buffer IDs, provider disposal, and node/zone/flow snippets. Do not rebuild them. The current independent slice is reference-aware ID metadata and a component-reference snippet, plus real-browser acceptance coverage.

Steps → checks:
1. Reuse live catalog data for inherited title/kind/icon, preserving explicit overrides → focused precedence tests.
2. Add a valid `ref: ws/…` component-reference snippet with Monaco tab stops → keyboard insertion and resulting YAML checks.
3. Verify existing hover/previews and provider lifecycle in real Monaco → light/dark, document/theme changes, stale asynchronous results, and read-only rejection.
4. Run app gates, audit, review and existing editor regressions → merge/push the completed slice.

No quick-fixes, outline, new diagnostic framework or thumbnails. Story/step snippets stay open until DG-31 defines their actual grammar; record that dependency rather than inventing syntax or calling DG-28 fully complete. Providers remain model-scoped and disposable; current `CodeEditor.onMount` returns no cleanup, so retain explicit disposal. No new dependency or package change.



> **Maintainer ruling 2026-09-27:** `ref:` is the default node attribute and a path — completion must offer `catalog/<pack>/<entry>` (catalog items, with the icon preview) and `<workspace>/<folder>/…/<diagram>` (workspace diagrams, showing each diagram's title) — see CURRENT.md 1d and DG-26.

# DG-28 Language service

Read `docs/2026-09-27-atlas-v2-plan.md` (§5) and `docs/verified-apis.md` first.

## Finding

- `CodeEditor` exposes `onMount(editor, monacoApi)` (verified); Monaco's `registerCompletionItemProvider`, `registerHoverProvider`, `registerCodeActionProvider` for language `yaml` are all that is needed — no `monaco-yaml`. The cursor context (which mapping/key, inside `flows`, after `->`) comes from the `yaml` package's CST with offsets (DG-09 keeps the `Document`).
- Sources: JSON Schema v1 (keys, enums, descriptions), the live AST (ids + titles + icons), the catalog service (icons, parts), the workspace index (`components/`), snippets.

## Change

1. `yaml-context.ts`: `contextAt(doc, offset)` → `{ path: string[], key?, valuePrefix, inFlowShorthand?: { side: "from"|"to"|"label" } }`.
2. Providers: keys/enums with `documentation` from the schema; ids after `->`, `<-`, `<->`, `from:`, `to:`, `parent:`, `at:`, story `targets:` (label = id, detail = title, `documentation` = mark + kind); `icon:` → catalog entries filtered by typed vendor, `documentation` = inline SVG (`<img src>` same-origin) + description; `use:` → components with thumbnail; snippets `node`, `zone`, `flow`, `component`, `story`, `step` with tab stops.
3. Hover: on an icon name → catalog card; on an id → title + kind; on a key → schema description.
4. Code actions from issues: unknown id → "Change to <nearest>"; unknown icon → nearest catalog slug; missing `expand` on `use:` → insert; v0 → "Upgrade to v1".
5. Trigger characters: `/`, `>`, `:` and space after `->`.

## Acceptance

- Recording: typing `icon: aws/la` shows Lambda with its mark; `erp -> ` lists ids with titles; `use: comp` lists components; a typo gets a quick-fix; hover cards work; completions are ranked (exact prefix first).

## Test / gate

Browser recording/screenshots as listed in Acceptance; `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src`; root `pnpm typecheck && pnpm lint` still exclude the app.

## Orchestrator notes

**Hardening pending:** before this wave starts, the orchestrator verifies every API named here in the source, updates `docs/verified-apis.md`, expands `## Change` into numbered Steps→Check with file skeletons, and adds Stop conditions — as DG-20…22 have. Do not hand this item to a sonnet/haiku agent before that.

Opus. Dispose providers on unmount (`onMount` returns nothing — keep the `IDisposable`s in a ref).

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-28-language-service.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-28
title: "Language service: schema completions/hover, id completions, icon + component completions with previews, snippets, quick-fixes"
status: done
priority: P0
effort: M (3 days)
wave: 2
depends_on: [DG-24, DG-26]
blocks: [DG-34]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/editor/language-service.ts (new — registers providers in CodeEditor.onMount)
  - apps/diagram/src/editor/completions-schema.ts, completions-ids.ts, completions-catalog.ts, snippets.ts, code-actions.ts (new)
  - apps/diagram/src/editor/yaml-context.ts (new — what key/path is the cursor in, from the yaml CST)
  - apps/diagram/src/panes/editor-pane.tsx
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §5
```
