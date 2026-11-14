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
 */
export const MCP_BUDGETS = Object.freeze({
  defaultToolsListBytes: 60 * 1024,
  instructionsChars: 8000,
  coldStartRoundTrips: 3,
});
