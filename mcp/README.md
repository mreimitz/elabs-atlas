# Atlas MCP server

> **Local endpoint removed (DG-113 slice 1, 2026-11-24; owner decision 2026-10-10).** Atlas has
> one runtime: the hosted server. The file-based local mode no longer answers `/mcp`, and no
> script starts it since 2026-11-24. Connect AI clients to the hosted MCP endpoint with a personal API key: run `pnpm dev`
> (hosted Atlas, test sign-in), create a key in Settings → Personal → API keys and use
> `http://localhost:6181/mcp`, as this repository's `.mcp.json` does (it reads the key from
> `ATLAS_API_KEY`). Setup for every client and the hosted tool list:
> [docs/managed-mcp.md](../docs/managed-mcp.md#client-setup).

DG-113 slice 2 removed the local tool definitions and prompts as well. The hosted endpoint's
tools, prompts and arguments are documented in [docs/managed-mcp.md](../docs/managed-mcp.md);
this file covers the skills and the session workflow they teach.

## Prompts

- `author-diagram` — draw a diagram from a description (arguments `description`, optional `kind`
  and `folder`); with no `kind`, the session settles component-or-diagram and suggests a kind first.
- `fill-catalog` — fill one vendor's catalog entries (argument `vendor`, e.g. `aws`); see
  `catalog/README.md`.

## A first session

1. Start hosted Atlas (`pnpm dev`).
2. Connect as in `docs/managed-mcp.md`; ask for a diagram about your subject in a sentence or three (or use the
   `author-diagram` prompt). The session asks what you have not said yet: whether it is a reusable
   component or a standalone diagram, which kind fits, which starter, and where to save it.
   If the kind is unspecified, it suggests viable types, shows a small
   conversation sketch for each, asks narrowing questions, and waits for the choice.
3. The session checks reusable components first, then catalog assets, and only then uses custom
   nodes for concepts without a suitable reusable match. It validates and creates the initial
   useful structure, then immediately opens the returned `view` URL in a visible tab of the
   harness's built-in browser before continuing the build.
4. Ask it to fix what reads badly; every write is validated first, nothing broken is saved, and
   the live picture redraws after each write. Look after each write and fix what you see.

The hosted server's `initialize` instructions carry the same intake in short, so every client
asks before it creates a diagram, with or without the skill.

## Protocol references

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

## Skill

The versioned distribution is built from the canonical manifest and includes the native illustration toolkit. See [package build, installation and rollback](../docs/authoring-package.md), [capability discovery](../docs/authoring-capabilities.md), and [standalone illustration authoring](../docs/illustration-authoring.md). The connected server remains the permission authority; a package version is not a promise that every server enables every tool.

Install all six sibling directories from `mcp/skills/` into the client's skills directory:
`atlas`, `atlas-diagrams`, `atlas-documents`, `atlas-illustrations`, `atlas-stories`, and `atlas-comments`. Keep their sibling
relationship and the `atlas/references/` directory intact. The `atlas` entry skill routes each
task to the specialist; clients without explicit skill activation read the linked file.
Existing invocations of `atlas` remain valid. Installing only `atlas/` is now incomplete.

Hosted Atlas is the only MCP endpoint; local mode serves none since DG-113. Discovery uses the existing connected tool schemas and `guide`; no new server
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

`server/authoring-guidance.mjs` supplies the common policy to the hosted `initialize`
instructions and the `author-diagram` prompt. The packaged skill adds the detailed tool
mapping. `references/kinds.md` contains validating YAML examples; `references/sketches.md`
contains conversation illustrations; `references/documents.md` the whitepaper blocks and the
page-by-page workflow for documents (DG-179); `references/charts.md` the story-first chart
workflow with validating chart examples (DG-554); `references/formulas.md` the formula language
for charts, documents, stories and whiteboards (DG-596); `references/tables.md` tables and
their rows (DG-584). Hosted tool details are in [managed MCP](../docs/managed-mcp.md).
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

A canvas-only page (`&canvas=only`) is a read-only
interactive preview that fills the page with the canvas, hiding the shell, title, legend, minimap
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
