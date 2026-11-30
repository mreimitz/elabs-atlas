# Catalog-derived components (local workspace)

## User workflow

1. Open a catalog item and choose **Create component**. The Create dialog opens in `components/` with the entry's name and description; choose the diagram kind, the folder under `components/` and a starter. Atlas writes the entry's icon and its full canonical `component.catalog` reference.
2. Build the component diagram. Drafts can be reused with `ref: ws/components/<full/path>` and are visibly marked Draft. A reused instance remains compact; selecting it shows its diagram preview in the details drawer.
3. Choose **Publish component**. Atlas saves and validates the diagram, then creates a stable local release. Editing the authoring YAML subsequently creates draft changes; consumers continue to resolve the last release.
4. Review catalog occurrences grouped by file. All checkboxes start unchecked. Only selected occurrences change to the full component reference. IDs, connections, comments and explicit node overrides are preserved.

Linking an existing component to a catalog item has no button in the app (the owner removed **Catalog links** on 2026-10-05); the `matches` and `link` routes and their MCP tools below still offer name/icon matches and full-reference linking. Linking does not publish.

## Contract and persistence

```yaml
component:
  icon: snowflake/snowflake
  catalog: catalog/snowflake/database
```

`component.state` is a resolved projection (`draft` or `published`), carried into reusable-node rendering and offline exports. Authoring that field does not publish a component. The authoritative release is the hidden sibling `.<file>.release.json`, containing version `1`, source YAML, its SHA-256 digest, canonical catalog source and publication timestamp. Back up/version this sibling with the YAML. File moves and trash operations carry it; folder moves naturally include it. Without a release, a component is a reusable Draft. Published content can be updated only by publishing again.

Publishing rejects empty diagrams, invalid references/cycles, and unpublished component dependencies. Publish dependencies first. A published dependency's later edits do not affect consumers; its next publication does. The release is a stable authored version, not a permanent pin of all transitive releases or catalog metadata.

## Local HTTP API

All routes below are under `/api/workspace`, use the existing localhost Host/Origin guards and body limits, and return JSON. Errors return `{error}` with 400 (invalid input), 404 (missing file) or 409 (stale revision/conflict). These local capabilities do not establish hosted per-user authorization.

| Method / route                        | Input                                             | Result                                                                      |
| ------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| GET `/reference?path=…`               | Full workspace YAML path                          | `{text,mtime}`; released text or Draft projection                           |
| GET `/components/status?path=…`       | Component path                                    | `{path,componentState,hasPublished,catalogRef?,revision,publishedAt}`       |
| GET `/components/matches`             | —                                                 | Status plus title and ranked `{name,label,score}` suggestions per component |
| POST `/components/create`             | `{path,catalogRef}`                               | Status; exclusive creation                                                  |
| POST `/components/link`               | `{path,catalogRef,revision}`                      | Status; optimistic revision check                                           |
| POST `/components/publish`            | `{path,revision}`                                 | Status; validated stable release                                            |
| GET `/components/replacements?path=…` | Published component path                          | `{component,source,publishedAt,files,problems}`                             |
| POST `/components/replace`            | `{path,publishedAt,files:[{path,revision,keys}]}` | `{written:[{path,count}],failed:[{path,error}]}`                            |

Each review file includes title, path, kind, revision and occurrences `{key,id,title,ref,blocked}`. Keys are opaque and valid only for that file revision. Review errors are reported, never presented as a complete search. The component and its dependency closure are excluded to prevent circular replacements. Anchored references require manual edits. Candidate files are all validated before writes; writes are atomic per file, **not a transaction across files**. Conflicts may leave some files successfully updated; the response and UI report both lists and allow refreshing the review. Editing another published component updates its draft only.

Equivalent MCP tools: `component_status`, `component_create`, `component_matches`, `component_link`, `component_publish`, `component_replacements`, `component_replace`. Publication and replacements are separate operations. Successful mutations emit the named SSE event `component`, refreshing reference caches and status.

## Verification

The hosted component tests cover the lifecycle: `scripts/tests/managed-component-edit.test.mjs`, `managed-component-reads.test.mjs` and `managed-component-snapshot.test.mjs`, and the database suites `scripts/integration/managed-components.test.mjs` and `managed-component-source.test.mjs`. The local file-mode test (`component-lifecycle.test.mjs`) went with the local mode (DG-113). The standard `pnpm check` gate covers types, lint, tests, production viewer/app builds and strict brand-ui audit.

## Drill-in references from other kinds (DG-93 D4b)

A marketecture tile or region and a sequence participant may reference a component with
`ref: ws/components/…`. Without `expand: true` they open it in the read-only nested canvas
(Enter or double-click, the `&into=` route). An architecture node that references a component of
another kind draws a drill-in card. With `expand: true`, any of these hosts (and a tree node or
ERD table) draws the referenced diagram read-only in a frame inside the host (DG-116); the
component's own elements are never copied into the host diagram. `component_replacements` lists
such tiles, regions and participants beside nodes. A drill-in only navigates, so it may point back
at the diagram it is opened from without being a reference cycle; inline expansion and frames keep
the cycle and depth rules. See `docs/dialect-v2.md` sections 8.10 and 9.11.
