---
type: "Roadmap Item"
title: "Catalog entry editing and blank components"
description: "A catalog entry can be edited and deleted where it is read (the entry page and the preview drawer) through the localhost catalog API, which rewrites the vendor file with the YAML Document API so comments and order survive; the New menu starts a blank component without a catalog match."
tags: ["roadmap", "DG-90", "catalog", "P1"]
timestamp: "2026-10-05T15:30:31Z"
status: "done"
depends_on: ["DG-24", "DG-84"]
effort: "S (half a day)"
priority: "P1"
source: "docs/findings/2026-10-03-ui-concept-drafting-table.md"
track: "experience"
---

# Catalog entry editing and blank components

## Goal

A catalog entry can be edited and deleted where it is read (the entry page and the preview drawer) through the localhost catalog API, which rewrites the vendor file with the YAML Document API so comments and order survive; the New menu starts a blank component without a catalog match.

## Why it matters

The catalog is real user-editable data, yet the app offered no way to correct or remove an entry short of editing catalog YAML by hand, and the New menu created diagrams only (owner feedback 2026-10-03, round 3 of the drafting-table concept in `docs/findings/2026-10-03-ui-concept-drafting-table.md`).

## Boundary

- `server/catalog-fs.mjs`: `editEntry` and `removeEntry`, one entry each, behind the vendor's write queue; the vendor file (or `parts/`) is rewritten through the YAML Document API so comments and order survive; a checked entry may be edited and `curated` is set as given (unlike the agent fill, which skips checked entries). Field validation reuses the fill's rules (one-line capability, 140-character description, https docs, lists).
- `server/workspace-plugin.mjs`: `PUT /api/catalog/entry { vendor, slug, part, fields }` and `DELETE /api/catalog/entry { vendor, slug, part }`, behind the same localhost guard as every catalog write; registered in `schema/managed-api.v1.json`'s local operation inventory as `catalog.write` targets.
- `src/catalog/catalog-service.ts`: `editEntry` / `removeEntry`, then a reload. `src/catalog/entry-editor.tsx`: "Edit entry" (a dialog for name, capability, description, docs, tags, aliases, checked) and "Delete entry" (a destructive confirm), mounted on the entry page and in the browser's preview drawer; after a delete the page goes back to the catalog and the drawer closes.
- `server/components-fs.mjs`: `create` without a catalog reference writes a blank component (`component: { description: "" }`); `src/home/browser-toolbar-controls.tsx`: the New menu gains "New component", which writes the next free `components/untitled-component[-n].yaml` and opens it for editing.
- Out of scope: editing a part's `icon`, `kind` or `layoutRole`; renaming a slug; the managed runtime's own handler (the inventory entries are targets).

## Acceptance

- On `#catalog/<org>/analytics/reporting/alerting`, "Edit entry" saves a changed capability and the page shows it; "Delete entry" removes the eight-line entry from `catalog/<org>.yaml` and the drawer closes (hash back to the catalog collection); the file keeps its header comment and order.
- "New component" in the New menu opens `#d/components/untitled-component.yaml` in edit mode.
- `scripts/tests/managed-contract.test.mjs` passes with the two routes in the inventory; `pnpm check`, `format:check`, `planning:check`, `lint:claude` green.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `claude/practical-galileo-9knw8q`).
- [x] Verify the acceptance criteria (evidence in the finding). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research yet.
