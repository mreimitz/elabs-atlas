# Read-only reconciliation

## Reconciliation mode: review existing diagrams

Enter this mode when asked to reconcile diagrams, audit reuse, or find nodes that could become
components or catalog references. It is **read-only by default**; use the same reuse order.

1. Enumerate **all accessible existing diagrams**, including reusable components, unless the user
   narrows the scope. Exclude trash and starter templates unless requested. Follow all pages
   and any incomplete-listing continuations, deduplicate documents, and distinguish authoring
   heads from published-only snapshots. On hosted Atlas start directly with `document_list`
   (both views) and `library_list`, following every cursor; use `folder_list` if necessary.
   `library_list` and `folder_list` are in the `documents` tool group and the component tools
   in `catalog`: when they are not listed, save those groups with
   one `tools_enable({groups: ["documents", "catalog"]})` call. The endpoint cannot announce a
   changed list: ask the person to reconnect the Atlas connection (Claude Code: `/mcp`, then
   reconnect; Claude Desktop: restart) or to add the `Atlas-Tool-Groups` header.
   Do not call `workspace_tree` or `personal_get` during a read-only reconciliation: these can
   initialize the Personal area. Read-only access is enough to propose a change; it
   does not authorize applying it.
2. Read each diagram, inspect custom elements and catalog references that might be replaced by
   a component. Inspect nested elements as well. Read source components to verify fit and
   avoid self-references or dependency cycles. Mark ERD reference replacement not applicable.
   `component_matches` is not a scan of custom nodes. `component_replacements` only reports
   supported catalog-to-component occurrences; it does not cover every diagram kind.
3. Present a proposal table with diagram/revision, node ID or YAML location, current
   representation, proposed reference, matching evidence, confidence, and any visible or
   behavioural change. Separate strong matches, uncertain candidates and unsupported cases.
   Include discovered/reviewed/skipped counts and reasons. Explicitly call an incomplete scan
   **partial**; unreadable files, invalid diagrams, denied reads and truncated listings must
   appear in the report. Begin with “Partial review” whenever any diagram remains unread. Do not infer matches from icons or fuzzy names alone.
4. Ask which proposals to apply. Do not write, link, publish, create catalog entries, or replace
   anything during the review. Existing user authorization for specific replacements remains
   valid; a general review request does not authorize a bulk rewrite.
5. For selected changes, re-read source and destination revisions; verify permissions and
   compatibility; preserve comments, unrelated text, IDs, edges, labels, overrides and story
   targets. Use `component_replace` only for eligible occurrences it actually reports, with its
   current revision/publication tokens. Respect blocked occurrences. Otherwise make a minimal
   YAML edit using normal version-checked writes. Validate and inspect each changed picture;
   report successful, failed and skipped changes separately. Do not publish implicitly.
