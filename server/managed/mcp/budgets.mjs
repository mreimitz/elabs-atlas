/**
 * First-call budgets of the hosted MCP endpoint (DG-334, RS-29 section 8.1;
 * docs/managed-mcp.md, "Budgets"; contract `x-managed-mcp.budgets`).
 *
 * - `defaultToolsListBytes`: the whole `tools/list` response of a connection
 *   without the Atlas-Tool-Groups header (the core group), in bytes.
 * - `instructionsChars`: the ceiling of the server instructions
 *   (`initialize` and `server/discover`). DG-333 met it: the instructions
 *   are a router, and the `guide` tool carries the detail.
 * - `coldStartRoundTrips`: requests with a response a client with nothing
 *   cached sends until its first useful result, the person's own content:
 *   discovery (`server/discover` or `initialize`), `tools/list`, then the
 *   tool the instructions' start sentence names.
 * - `guideSectionBytes` (DG-343, contract 4.10.0): one guide section, the
 *   `guide` tool's structured result for one verb and kind (and, for a
 *   Markdown document's write, one `design`), in UTF-8 bytes (its JSON,
 *   once; the text copy a client also receives is the same bytes again and
 *   is not counted). scripts/tests/managed-mcp-guide-size.test.mjs enforces
 *   it, with each named exception's own ceiling.
 */
export const MCP_BUDGETS = Object.freeze({
  defaultToolsListBytes: 60 * 1024,
  instructionsChars: 8000,
  coldStartRoundTrips: 3,
  guideSectionBytes: 20 * 1024,
});
