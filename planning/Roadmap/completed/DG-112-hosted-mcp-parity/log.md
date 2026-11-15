# Hosted MCP parity with local MCP Update Log

## 2026-10-10

* **Steps 1-3 landed (2026-10-10)**: hosted compose_set/add_nodes/add_flows, spec_compile (resolves `ws/` through a document's pins when given `documentId`), catalog_search/get/missing, catalog_update (administrators only; docs URLs never fetched, marked unverified), the seven component tools (publish = submit then approve when allowed), the local prompts (`folder` replaces local `path`), spec_schema, diagram_kinds, `diagram_create` from a bundled starter (`starter`/`starterKind`) and the `org-app` starter (mapper moved to shared `server/org-erd.mjs`), `library_list` with `folderId`/`query`. Contract inventory: no local MCP tool or prompt is `not-offered`; tool contract 1.4.0, 63 tools. Gates: `--mcp-only` 19/19, MCP unit and parity tests green. Remaining: step 4 (switch the project's MCP config and the diagram skill to the hosted endpoint) is deliberately deferred to DG-113, because local mode is still in use.

* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 3 milestone(s) ticked. (task board waived)
