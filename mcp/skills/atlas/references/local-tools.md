# Legacy local tool reference

Historical: the retiring file-based server no longer serves MCP (DG-113 removed its `/mcp`
endpoint), so no client can call these tools. Hosted clients never read this page; the hosted
mapping is in [shared workflow](shared-workflow.md), "Hosted tool mapping".

## Local tool mapping

| Action                            | Local MCP                                                               |
| --------------------------------- | ----------------------------------------------------------------------- |
| Discover kinds                    | `diagram_kinds`, `spec_schema`                                          |
| `find` components/diagrams        | `workspace_tree`, `diagram_read`, `component_status`                    |
| Find catalog assets               | `catalog_search` with `usableIn`, then `catalog_get`                    |
| Create/edit diagram               | `diagram_create` with path/text/kind; `diagram_write` with `base` mtime |
| Create selected catalog proposals | `catalog_update`; curated entries remain protected                      |

Local reads, creates and writes return `view`: open it in the harness's built-in browser (a
visible tab, not an external browser) and inspect it after every write.

## Local tool reference

- `workspace_tree` — folders and diagrams with title, `kind` (here: `diagram` or `component`, not
  the diagram kind), mtime, size.
- `diagram_kinds` — every kind: label, `drawn`, `bestFor`, and its starters (id, label, summary).
- `diagram_read` — one diagram's `{ path, mtime, text }` (`.yaml`/`.yml` only).
- `diagram_write` — replace a diagram's text; validated first; needs `base`, the `mtime` you read (local mode only; hosted writes use `etag` and `expectedRevisionId`).
- `diagram_create` — create a new diagram from `text` or a `starter` of `kind`; validated first;
  never overwrites.
- `diagram_move` — move or rename a diagram or folder; never overwrites.
- `diagram_trash` — move a diagram or folder to `_trash/` (recoverable).
- `spec_validate` — check YAML without writing: `{ ok, issues }` with line and col.
- `spec_compile` — the resolved architecture model (zones, nodes with `parent`, flows) to find
  ids.
- `spec_schema` — the dialect v1 JSON Schema; with `kind`, that kind's v2 schema.
- `compose_set` — set or remove (`null`) keys on a node/zone id, `flow:<from>-><to>` or `""`.
- `compose_add_nodes` — append nodes to a zone (`into`) or to the top-level `nodes:`.
- `compose_add_flows` — append flows to `flows:` in the shortest form (`direction`: forward, back
  or both).
- `catalog_search` — find an icon or part by product name, alias or tag; `usableIn: <kind>` keeps
  what that kind can place. Use its `name` as `ref: catalog/<name>`.
- `catalog_get` — one catalog entry and a ready-to-paste reference node (`yaml`).
- `catalog_missing` / `catalog_update` — fill descriptions/docs and create products without
  their own icon. A new slug requires `kind`; optional `icon` must already exist. Omit it
  to use the kind glyph, rather than borrowing an unrelated logo. A vendor with no pack
  or catalog file additionally requires `create_vendor: true`. Generic entries carry
  `generic: true`; curated entries are never overwritten. For a generic concept without an
  official documentation URL, pass `docs: ""`; do not invent one or suppress the proposal.
  Do not assume the vendor is new: inspect it first. Use the returned catalog name
  as `ref: catalog/<name>` in new diagrams.
- Components linked to a catalog item (a Draft, then Published; a published one can replace
  that catalog item where other diagrams use it):
  - `component_status` — Draft or Published, and whether a stable release exists.
  - `component_create` — create a Draft component from a catalog item, inheriting its name and
    icon; never overwrites.
  - `component_matches` — catalog items that match existing components; changes nothing.
  - `component_link` — link an existing component to a catalog item; does not publish it.
  - `component_publish` — publish the saved content as the stable release; only when the user
    asks for publication.
  - `component_replacements` — catalog occurrences a published component could replace; present
    the choices before replacing anything.
  - `component_replace` — replace only the occurrences the user selected.
