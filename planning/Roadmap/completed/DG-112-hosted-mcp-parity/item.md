---
type: "Roadmap Item"
title: "Hosted MCP parity with local MCP"
description: "The hosted MCP endpoint offers every local MCP capability under the person's own permissions: compose_set, compose_add_nodes and compose_add_flows, spec_compile, catalog_search, catalog_get and catalog_missing, catalog_update for administrators, the component tools, and the prompts."
tags: ["roadmap", "DG-112"]
timestamp: "2026-10-26T14:43:13Z"
status: "done"
depends_on: ["DG-110"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M3b"
priority: "P0"
release: "internal-v1"
---

# Hosted MCP parity with local MCP

## Goal

The hosted MCP endpoint offers every local MCP capability under the person's own permissions: compose_set, compose_add_nodes and compose_add_flows, spec_compile, catalog_search, catalog_get and catalog_missing, catalog_update for administrators, the component tools, and the prompts.

## Why it matters

Owner decision 2026-10-10 to retire local file mode. External AI clients, including the project's own diagram-authoring skill, depend on local MCP tools the hosted endpoint does not offer. The contract inventory marks them `not-offered` (no prompts, composition, catalog or component tools).

## Steps and checks

1. Composition tools (`compose_set`, `compose_add_nodes`, `compose_add_flows`) as hosted tools that apply the shared write-back to the document's current revision and save a new revision with the usual revision preconditions. `spec_compile` from the content engine (add compile to `server/managed/content-engine-entry.ts` if missing). Check: tool tests mirror `server/mcp/tools/compose.mjs` behaviour, comments preserved.
2. Catalog tools: `catalog_search`, `catalog_get`, `catalog_missing` for every signed-in person; `catalog_update` for catalog administrators only (DG-108 policy), through the catalog services. Check: tool tests including refusal for non-administrators.
3. Component tools over DG-110's services (`component_status`, `component_create`, `component_matches`, `component_link`, `component_publish`, `component_replacements`, `component_replace`) and the local prompts. Check: `x-local-operation-inventory` lists no `not-offered` local tool or prompt; `docs/managed-mcp.md` updated.
4. Switch the project's MCP client config and the diagram-authoring skill to the hosted endpoint with a personal API key. Check: the skill's flow runs against `pnpm dev:managed`.

## Acceptance

- Every local MCP tool and prompt has a hosted equivalent under the person's own permissions; nothing is anonymous.
- `pnpm check` and the hosted MCP tests pass; a client test against `pnpm dev:managed` succeeds.

## Prerequisites and stop conditions

- DG-110 for the component services.
- G-HOSTED-MCP sign-offs stay open; this item adds tools, it does not change enablement.

## Amendment (2026-10-10): Personal, Shared and Public areas

Per the [areas plan](../../plans/2026-10-10-personal-shared-public-areas-plan.md): step 2 follows [DG-129](../DG-129-catalog-as-governed-documents/item.md): every signed-in person reads the Public catalog plus the entries they may read; `catalog_update` writes inside Public/Catalog as an administrator, and other people publish through proposals. `workspace_tree` lists Personal, Shared and Public ([DG-126](../DG-126-public-area-personal-folders/item.md)) and the proposal tools accept a folder target ([DG-128](../DG-128-publish-into-public-folders/item.md)); those two changes ship with their items, not here.

## Milestones

- [x] Composition and compile tools on hosted MCP
- [x] Catalog search, get, missing and administrator update on hosted MCP
- [x] Component tools and prompts on hosted MCP; contract inventory shows no not-offered local tool

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
