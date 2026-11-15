---
type: "Roadmap Item"
title: "Shell polish: one title on screen, title block at reading size with description, examples carry descriptions"
description: "Shell polish: one title on screen, title block at reading size with description, examples carry descriptions"
tags: ["roadmap","DG-68","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "S (half a day)"
depends_on: ["DG-22"]
source: "maintainer review 2026-09-27 19:16 (screenshot in the session)"
---


# DG-68 Shell polish — the title problem

## Finding (maintainer, 2026-09-27)

Opening `examples/analytics-cloud-data-gateway.yaml` shows the diagram title **three times, stacked**: breadcrumb (`examples › <title>`), the document tab (`<title…>`), and the on-canvas title block (`<title>` at the `display` rung). The title block is oversized for a working canvas, and the `description:` under it never appears because none of the example files has one.

## Rules

- **Breadcrumb = location, never the title.** It shows the workspace path: `examples › analytics-cloud-data-gateway.yaml` (file name, `text-meta` tone for the extension). It answers "where is this file".
- **Tab = the document.** The tab keeps the title (truncated at ~28 ch, full title in the tooltip) — it answers "which document is this".
- **Title block = the picture.** It stays (D9: exported with the picture) but drops from `display` to the `title` rung (`Heading size="title"`, level 2), with `description` at prose measure beneath and the meta line under that. The block is the *only* place the full title reads.
- Every workspace example gets a one-sentence `description:` (what the picture shows, for whom). Dialect v0 already accepts it (`title-block.tsx` prop exists); DG-26 keeps the key.

## Steps

1. `top-bar.tsx`: breadcrumb items from `current.path` split on `/`; last item = file name via `BreadcrumbPage`. **Check:** screenshot shows `examples › analytics-cloud-data-gateway.yaml`.
2. `doc-tabs.tsx`: no change unless the tab shows the path — it must show the title. **Check:** tooltip carries the full title.
3. `title-block.tsx`: `size="title"`; description renders when present; no change to the export path. **Check:** before/after PNG export at 1× — the block is ≤ 2 text lines tall for a 60-character title on a 1440 px canvas.
4. Add `description:` to the four `workspace/examples/*.yaml` and the two DG-67 templates (one sentence each, from the file's own content). **Check:** the description reads under the title on each.
5. Home stub copy (`#home` empty state): remove "press ⌘K to find one" (⌘K is DG-29, out of R1); keep "Open a diagram from the Workspace in the sidebar" until DG-23 replaces the stub. **Check:** screenshot.
6. Browser: open the example → one title on screen (tab) + one on canvas; breadcrumb is a path. Screenshot before/after into `docs/findings/DG-68.md`.

## Acceptance

Screenshots before/after; the six YAML files diffed; `typecheck:local`, `lint:local`; no file under `packages/` changed.

## Stop conditions

`Heading` has no `title` rung → use the next rung below `display` that the ui package exports and note it in `verified-apis.md`.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-68-shell-polish-title.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-68
title: "Shell polish: one title on screen, title block at reading size with description, examples carry descriptions"
status: done
priority: P0
effort: S (half a day)
wave: 1
depends_on: [DG-22]
blocks: []
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/shell/top-bar.tsx (breadcrumb content)
  - apps/diagram/src/shell/doc-tabs.tsx (tab label)
  - apps/diagram/src/chrome/title-block.tsx (heading rung)
  - apps/diagram/workspace/examples/*.yaml (add `description:`)
source: maintainer review 2026-09-27 19:16 (screenshot in the session)
```
