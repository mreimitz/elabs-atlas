---
type: "Roadmap Item"
title: "Styles page + profile editor with live preview; folder settings; inspector Diagram section; MCP style.*; completions"
description: "Styles page + profile editor with live preview; folder settings; inspector Diagram section; MCP style.*; completions"
tags: ["roadmap", "DG-41", "unscheduled", "deferred", "P2"]
timestamp: "2026-12-06T19:28:36Z"
status: "done"
depends_on: ["DG-37", "DG-22"]
effort: "M (3 days)"
mcp: "in-item"
priority: "P2"
release: "unscheduled"
source: "planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md, planning/Research/RS-05-style-system/outputs/2026-09-27-style-system-concept.md — style-system concept §3"
track: "deferred"
---

# DG-41 Styles page + profile editor with live preview; folder settings; inspector Diagram section; MCP style.*; completions

## Current scope — 2026-10-02

Bundled profiles are delivered. Custom profile editing, folder style settings, and the wider style-management UI remain open. Recheck current MCP/style capabilities before implementing duplicates.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../../plans/current.md).

Read both concept docs (`2026-09-27-visual-lens-concept.md`, `2026-09-27-style-system-concept.md`, decisions S1–S9) and `docs/verified-apis.md` first.

## Finding

- Users define both styles globally here: two columns of profile cards with fidelity badges, duplicate-built-in, edit with a live sample preview in that lens, set as workspace default; folder settings; per-diagram override with provenance; MCP `style.*`.

## Change

1. Styles page (rail → Settings → Styles): cards, actions, used-by counts, defaults per lens. 2. Editor: `SchemaForm` from the profile schema (grouped), live preview (fixed sample rendered in the lens), compare mode, Open YAML; save through `/api/styles`. 3. Folder settings dialog → `.atlas.yaml`. 4. Inspector Diagram section (lens-on-open, profiles with provenance, hero read-only from theme). 5. MCP tools + completions.

## Acceptance

- Duplicate org-marketecture → change the pill colour → preview updates live → set as workspace default → every diagram re-renders; folder override shown with provenance in the inspector; `style.set` from a Claude session switches a folder.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-41-styles-page.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-41
title: "Styles page + profile editor with live preview; folder settings; inspector Diagram section; MCP style.*; completions"
status: planned
track: deferred
priority: P2
effort: M (3 days)
depends_on: [DG-37, DG-22]
touches:
  - src/settings/styles-page.tsx (new), profile-editor.tsx (new), profile-preview.tsx (new)
  - src/shell/workspace-tree.tsx (folder → Styles for this folder)
  - src/panes/inspector-pane.tsx (Diagram section)
  - server/mcp/tools/style.mjs (new — style.list/get/set/validate)
  - src/editor/completions-schema.ts (style keys)
source: docs/2026-09-27-visual-lens-concept.md, docs/2026-09-27-style-system-concept.md — style-system concept §3
release: unscheduled
```
