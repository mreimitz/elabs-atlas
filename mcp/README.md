# Atlas MCP server

> **Being retired (DG-113, owner decision 2026-10-10).** Atlas has one runtime: the hosted server.
> Connect AI clients to the hosted MCP endpoint with a personal API key instead: run `pnpm dev`
> (hosted Atlas, test sign-in), create a key in Settings → Personal → API keys and use
> `http://localhost:6181/mcp`, as this repository's `.mcp.json` does (it reads the key from
> `ATLAS_API_KEY`). Setup for every client: [docs/managed-mcp.md](../docs/managed-mcp.md#client-setup).
> This file describes the local file-mode server, which runs only with `pnpm dev:local` until its
> code is removed.

Atlas's dev server is also an MCP server: an LLM session (Claude Code, Claude Desktop) reads,
writes and validates the diagrams in `workspace/`. Atlas itself calls no model and
holds no key. It answers only requests addressed to localhost, and only while
`pnpm dev:local` runs (not `vite preview`).

Endpoint: `http://localhost:6180/mcp`

This file is the source of the connect instructions. Home and Settings use the app's current
origin for the endpoint, so their copyable snippets also work when Vite uses another local port.

## Claude Code

```sh
claude mcp add --transport http atlas http://localhost:6180/mcp
```

## Claude Desktop

Add to `claude_desktop_config.json`, then restart Claude Desktop. Its config starts local
commands, so the `mcp-remote` bridge connects it to the HTTP endpoint (npx fetches it when
Claude Desktop starts; it is not a dependency of this repo):

```json
{
  "mcpServers": {
    "atlas": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:6180/mcp"]
    }
  }
}
```

Not verified yet: no Claude Desktop session has connected this way so far.

## Prompts

- `author-diagram` — draw a diagram from a description (arguments `description`, optional `kind`
  and `path`); with no `kind`, the session settles component-or-diagram and suggests a kind first.
- `fill-catalog` — fill one vendor's catalog entries (argument `vendor`, e.g. `aws`); see
  `catalog/README.md`.

## A first session

1. Start Atlas on your chosen local port.
2. Connect as above; ask for a diagram about your subject in a sentence or three (or use the
   `author-diagram` prompt). The session asks what you have not said yet: whether it is a reusable
   component or a standalone diagram, which kind fits, which starter, and where to save it.
   If the kind is unspecified, it suggests viable types from `diagram_kinds`, shows a small
   conversation sketch for each, asks narrowing questions, and waits for the choice.
3. The session checks reusable components first, then catalog assets, and only then uses custom
   nodes for concepts without a suitable reusable match. It validates and creates the initial
   useful structure, then immediately opens the returned `view` URL in a visible tab of the
   harness's built-in browser before continuing the build.
4. Ask it to fix what reads badly; every write is validated first, nothing broken is saved, and
   the live picture redraws after each write. Look after each write and fix what you see.

The server's `initialize` instructions (`INSTRUCTIONS` in `server/mcp/handler.mjs`) carry the
same intake in short, so every client asks before it creates a diagram, with or without the skill.

## Tools

| Tool                     | Input                                                                                                     | Returns / does                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace_tree`         | `{}`                                                                                                      | folders, and diagrams with title, kind, mtime, size (the `starters/` folder is not listed)                                                                                                            |
| `diagram_kinds`          | `{}`                                                                                                      | every diagram kind → `{ kinds: [{ kind, label, drawn, bestFor, starters: [{ id, label, summary? }] }] }`; `drawn` is whether Atlas draws it today, `starters` are the ids `diagram_create` accepts    |
| `diagram_read`           | `{ path }` (a `.yaml`/`.yml` path)                                                                        | `{ path, mtime, text }`                                                                                                                                                                               |
| `diagram_write`          | `{ path, text, base }`                                                                                    | validate, then write if `base` (the mtime read) still matches → `{ path, mtime, size, warnings }`                                                                                                     |
| `diagram_create`         | `{ path, kind?, starter?, text?, model?, appId? }`                                                        | validate, then create (never overwrites); exactly one of `text` or `starter` → `{ path, mtime, size, warnings, view }`                                                                                |
| `diagram_move`           | `{ from, to }`                                                                                            | never overwrites → `{ from, to }`                                                                                                                                                                     |
| `diagram_trash`          | `{ path }`                                                                                                | to `_trash/` → `{ path, trashedTo }`                                                                                                                                                                  |
| `spec_validate`          | `{ text }`                                                                                                | `{ ok, issues: [{ severity, code, path, message, line?, col?, suggestion? }] }`                                                                                                                       |
| `spec_compile`           | `{ text }`                                                                                                | `{ ok, issues, diagram }` — the flattened model (zones, nodes with `parent`, flows with `form`)                                                                                                       |
| `spec_schema`            | `{ kind? }`                                                                                               | the dialect v1 JSON Schema; with `kind`, that kind's dialect v2 schema                                                                                                                                |
| `compose_set`            | `{ path, target, patch }`                                                                                 | `target`: node/zone id, `flow:<from>-><to>`, or `""` (top level); a `patch` value `null` removes the key; only `""` on a non-architecture diagram                                                     |
| `compose_add_nodes`      | `{ path, into?, nodes: [{ id, … }] }`                                                                     | append to zone `into`'s children, or to top-level `nodes:`; architecture only                                                                                                                         |
| `compose_add_flows`      | `{ path, flows: [{ from, to, … }] }`                                                                      | append to `flows:` in the shortest form (`direction` forward `->`, back `<-`, both `<->`); architecture only                                                                                          |
| `catalog_search`         | `{ query, vendor?, usableIn?, limit? }`                                                                   | products, icons and parts by name, alias or tag → `{ results: [{ name, label, description?, kind?, tags?, icon, part? }] }`; `usableIn` keeps entries usable in that kind plus entries that name none |
| `catalog_get`            | `{ name }`                                                                                                | one entry and a ready-to-paste node (`yaml`)                                                                                                                                                          |
| `catalog_missing`        | `{ vendor, limit?, after? }`                                                                              | the fill loop's worklist → `{ vendor, total, missing: [{ slug, name, label, generic? }] }`                                                                                                            |
| `catalog_update`         | `{ vendor, create_vendor?, entries: [{ slug, name, description, docs, kind?, icon?, tags?, aliases? }] }` | writes `catalog/<vendor>.yaml`; new slugs require `kind`, new vendors require `create_vendor: true`; optional `icon` must exist; curated entries are skipped                                          |
| `component_status`       | `{ path }` (under `components/`)                                                                          | Draft or Published, and whether a stable release exists                                                                                                                                               |
| `component_create`       | `{ path, catalogRef }`                                                                                    | a Draft component from a catalog item, inheriting its name and icon; never overwrites                                                                                                                 |
| `component_matches`      | `{}`                                                                                                      | catalog matches for existing components; changes nothing                                                                                                                                              |
| `component_link`         | `{ path, catalogRef, revision }`                                                                          | links a component to a catalog item; does not publish                                                                                                                                                 |
| `component_publish`      | `{ path, revision }`                                                                                      | publishes the saved content as the stable release (only when the user asks); replaces nothing                                                                                                         |
| `component_replacements` | `{ path }`                                                                                                | catalog occurrences a published component could replace                                                                                                                                               |
| `component_replace`      | `{ path, publishedAt, files: [{ path, revision, keys }] }`                                                | replaces only the selected occurrences with a component reference, keeping ids, edges and overrides; reports per-file failures                                                                        |

### Diagram kinds (DG-91)

Every diagram kind supports connection `protocolRef: catalog/<vendor>/<entry>`.
Search and read the exact catalog entry first and verify its `protocol` tag; do not infer identity from an icon. For example,
`protocolRef: catalog/generic/protocols/web/https` supplies the compact catalog icon and details,
while `protocol: HTTPS 443` keeps that exact display text. If `protocol` is omitted, the catalog
label is shown. Relationship text, schedules, and security metadata remain independent. Use it on architecture
flows, sequence messages, marketecture arrows, process next edges or annotation associations,
ERD relations, and tree incoming child links or cross links. `usableIn` restricts node placement
only; existing protocol-tagged catalog entries work across all connection kinds.
`compose_add_flows` accepts `protocolRef`; a flow-level `ref` does not select a protocol.

Managed references use the same immutable revision/publication snapshots as node references.
On an existing managed diagram, omit `dependencySelections` to retain all prior pins and
automatically pin newly used, known unregistered catalog entries. An explicit selection list
replaces the pin set; never submit a list containing only the newly added protocol references.
Registered catalog sources still require exact authorized source selections. Managed `spec_validate`
with omitted selections (or `[]`) resolves known unregistered entries from the current catalog;
it has no document context and does not verify an existing revision's historical pins. The save
with omitted selections preserves those pins and validates the resulting combined closure. Validate first,
then save with fresh concurrency tokens; saving a revision does not publish it.

`kind` is one of `architecture` (the default), `marketecture`, `process`, `sequence`, `erd`,
`tree`. `diagram_kinds` (DG-99) says which are drawn today (`IMPLEMENTED_KINDS` in
`src/spec/dialect/types.ts`), with each kind's "best for" line (`KIND_BEST_FOR` in
`src/chrome/kind-chrome.ts`, the Create dialog's words) and its starters. A kind that is not drawn
yet is still created, and every write of it answers a `kind-not-implemented` warning. A
non-architecture diagram is written as `diagram: "2"` plus `kind:` (`docs/dialect-v2.md`).

- `diagram_create` takes exactly one of `text` (your YAML) or `starter` (an id matching
  `^[a-z0-9][a-z0-9-]{0,63}$`). A starter is the file `starters/<kind>/<starter>.yaml` in the
  workspace (`kind` defaults to `architecture`), read through the same bounded workspace read as
  every other file, validated like `text`, and written at `path` without overwriting. `view` is
  the URL that opens it in the app. `starters/` is the app's template folder: `workspace_tree`
  does not list it. The file is turned into the document by `starterBody`
  (`src/workspace/starters-core.ts`), the same function the app's Create dialog starts from: the
  leading `# starter-label:` / `# starter-summary:` comment lines (list metadata) are dropped, and
  for `architecture` a `diagram: "2"`, `kind: architecture` or v2 schema modeline is written back
  as `diagram: "1"` with no `kind:` line (only when the file declares no kind or says `architecture`; a file of another kind is left as written and refused as a kind mismatch). Line endings and trailing newlines are kept; nothing else is changed.
- Refused before anything is written, each message naming the argument:
  `kind "gantt" is not a diagram kind; available: architecture, marketecture, …`;
  `starter "foo" is not a starter for kind "architecture"; available: blank` (`available: none yet`
  when the kind has no starters); `text` and `starter` together; neither; and a `text` (or starter)
  whose own kind differs from `kind`. The text is never rewritten to make them agree.
- `diagram_create({ kind: "erd", starter: <model-import starter>, model, appId?, path })` (DG-95)
  builds an `erd` diagram from an app's data model. The organization pack names the starter and
  the words around it (`modelImport.*` guidance slots, docs/organization-pack.md); without one it
  is `tables-and-keys`. It is a virtual starter: it names no file (an `erd` starter file of that
  name is never read; the name is reserved for `erd` only). Atlas calls no outside service and no
  model: your own session first calls its data-model tool for the app, then passes the result as
  `model` (a JSON object, not text; `appId` is optional). The expected shape is a
  `GetTablesAndKeys` result: `qtr` tables with `qFields` (`qName`, `qKeyType`,
  `qHasNull`, `qTags`) and `qk` keys (`qKeyFields`, `qTables`), optionally wrapped with `appId` /
  `appName`. **The exact shape the source's MCP returns has not been verified** (no connector
  was signed in when this was built); `server/tables-and-keys-erd.mjs` documents the assumptions and the
  fact, dimension, link-table, synthetic-key and data-island heuristics. The model is treated as
  untrusted data, bounded, and the import never returns any of its text, in an error or in a result. The mapper's own caps are 500 tables, 500 fields per table, 5000 relations and a 1 MB mapped file (a model over a cap is refused with a positional message, nothing written). The practical limit comes first: the MCP HTTP transport rejects any request body over 4 MB (the caller sees HTTP 413, JSON-RPC `Request too large`, before the tool runs), and `model` travels inside that body. A `GetTablesAndKeys` field is about 100 bytes of JSON (`qName`, `qKeyType`, `qHasNull`, `qTags`), so a model of roughly 35 000 to 40 000 fields in total fits; a full 500 x 500 model (250 000 fields) cannot be sent. Trim `qTags` or pass fewer tables to stay under it. The mapped text
  is validated and written exactly like `text`. The result adds
  `import: { entities, relations, syntheticKeys, linkTables, dataIslands, facts, dimensions }`;
  its `warnings` are `[{ code, severity, count }]` (`severity` is `warning` or `info`), with
  `warningCount` counting the `warning` entries and `infoCount` the `info` ones, never the validator's messages,
  paths or suggestions (those quote model names). A blank `appId` counts as absent (the model's own is used); one over 200 characters is refused.
  The result shape of an import is `{ path, mtime, size, warnings, warningCount, infoCount, view, import }`.
  A create of any kind onto an existing file answers `... already exists. (code: exists)`; onto a folder, `... is a folder.`; into `_trash/`, a refusal before any mapping.
  Refused, writing nothing: the model-import starter without `model` or with `text`; `model` or `appId` with any other kind, starter or with `text`; a `model` that is not an object; a path that exists or is not `.yaml`; a mapped text over the file limit (the error carries the entity and relation counts); a model the mapper rejects
  (`<modelImport.failure>: ...`, by default `The data model cannot be imported: ...`, naming a table, field or key by position, such as "table 3", never by its text); a mapped text that fails validation
  (`... the imported model produced N issues (code, code x2). Nothing was written.`, issue codes and counts only). The `erd` kind also ships the starters
  `blank`, `star` and `data-model`.
- `spec_schema` without `kind` returns the v1 schema, byte for byte as before. With `kind` it returns
  that kind's branch of the v2 schema (`diagram: "2"`, the keys that kind rejects left out), with the
  shared `$defs`. An unknown kind is refused as above.
- `catalog_search` accepts `usableIn` (a kind) and filters: it keeps the entries whose `usableIn`
  list contains that kind, plus every entry that has no `usableIn` (usable in all kinds). Without
  `usableIn` nothing is filtered and the results are as before. `catalog_get` returns an entry's
  `usableIn` and `tile` when it has them.

A write with a YAML error writes nothing and answers the errors with their line numbers. The
`compose_*` tools edit the file's text in place: every line they do not touch, comments
included, stays as it was. They address architecture zones, nodes and flows: on any other kind
they refuse before writing (`<path> is a <kind> diagram; compose_* edits architecture zones,
nodes and flows only …`), except `compose_set` with target `""`, which sets top-level keys of
every kind. Change another kind with `diagram_read` and `diagram_write`.

## Skill

The versioned distribution is built from the canonical manifest and includes the native illustration toolkit. See [package build, installation and rollback](../docs/authoring-package.md), [capability discovery](../docs/authoring-capabilities.md), and [standalone illustration authoring](../docs/illustration-authoring.md). The connected server remains the permission authority; a package version is not a promise that every server enables every tool.

Install all six sibling directories from `mcp/skills/` into the client's skills directory:
`atlas`, `atlas-diagrams`, `atlas-documents`, `atlas-illustrations`, `atlas-stories`, and `atlas-comments`. Keep their sibling
relationship and the `atlas/references/` directory intact. The `atlas` entry skill routes each
task to the specialist; clients without explicit skill activation read the linked file.
Existing invocations of `atlas` remain valid. Installing only `atlas/` is now incomplete.

Hosted Atlas is the default; legacy local mode requires an explicit request and its separate
reference. Discovery uses the existing connected tool schemas and `guide`; no new server
capability endpoint is introduced. The illustration specialist includes a capability check:
this skill set does not yet distribute the native build toolkit or create an MCP-only builder.
Versioned packaging, automated drift checks and external-client evaluation remain planned.

For a new diagram whose kind is unspecified, the session suggests suitable kinds, shows simple
conversation sketches of each, asks focused questions and waits for the user's selection
(unless delegated). Sketches are illustrations, not Atlas previews, and create no files.
Before building it inspects components, then catalog entries, and only then uses custom nodes.
After completion it suggests catalog entries for reusable custom concepts, excluding one-off
or customer-specific details; creation and publication require the user's selection.

Ask **“Reconcile all existing diagrams for component and catalog reuse”** for a read-only
review. The session enumerates and reads every accessible diagram (including components),
checks existing custom nodes and catalog-to-component opportunities, and reports proposals
with evidence and coverage. It follows pagination and reports partial scans and unsupported
reference types. Nothing is replaced until the user selects proposals. Selected edits retain
IDs, connections, visible labels, overrides and comments and use current concurrency tokens.

`server/authoring-guidance.mjs` supplies the common policy to local initialization, the
`author-diagram` prompt, and hosted server guidance. The packaged skill adds the detailed tool
mapping. `references/kinds.md` contains validating YAML examples; `references/sketches.md`
contains conversation illustrations; `references/documents.md` the whitepaper blocks and the
page-by-page workflow for documents (DG-179). Hosted tool details are in [managed MCP](../docs/managed-mcp.md).
These instructions guide an external session; Atlas does not run a model or guarantee that
an arbitrary client will follow every instruction.

## Live pictures

The session must open a newly created diagram, component or other asset immediately after its
first successful creation, before further construction. It opens an existing asset before the
first edit. It keeps the harness's built-in browser tab visible and checks the live result after
every successful save before continuing. Larger diagrams develop through meaningful valid
stages. Merely posting a link, opening an external browser or waiting until completion does not
meet this workflow. Browser/login/rendering failures are reported immediately, with a usable
link and visual verification marked pending.

Diagram reads, workspace tree rows, creates, writes, moves and compose edits return a `view`
URL using the request's local host and port: `#d/<path>&canvas=only`. This read-only
interactive preview fills the page with the canvas, hiding the shell, title, legend, minimap
and toolbars. Pan, zoom and diagram detail popovers remain available. Removing `&canvas=only`
restores the ordinary workspace without changing saved preferences.

Legacy `#v/<path>` links retain their passive title/diagram/legend viewer. Those links accept
`&theme=light` or `&theme=dark` without changing the stored theme.

Loading, missing-file and invalid-diagram states remain visible. Invalid updates retain
the last good diagram with a stale warning. Referenced diagram and catalog changes also
redraw the picture. The canvas fits the full available area on initial load.

Other asset types use their own returned asset page where one exists. Hosted MCP currently
returns document IDs rather than view URLs; with the verified app base URL, its document page
is `#m/doc/<documentId>&canvas=only`. Do not invent a route for an asset without one. See the
[hosted guidance](../docs/managed-mcp.md#authoring-and-reconciliation).
