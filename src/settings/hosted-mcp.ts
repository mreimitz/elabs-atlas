/**
 * DG-82 — how an MCP client connects to the hosted Atlas MCP server (agreed 2026-10-04,
 * docs/managed-mcp.md "Client setup"): JSON-RPC 2.0 MCP over streamable HTTP at
 * `{origin}/mcp`, authenticated with one of the person's own API keys as
 * `Authorization: Bearer <key>`, a static header (Atlas offers no OAuth for MCP). The snippets
 * carry a placeholder by default; a real key goes in only where the new-key step shows it once
 * (`secret`). React-free.
 *
 * Claude Desktop is the exception to the `mcpServers` form: its `claude_desktop_config.json`
 * starts only local commands and refuses a `type: "http"` entry (owner report of 2026-10-07), so
 * it gets the `mcp-remote` bridge, as local mode's "Connect an LLM" does.
 */
import { ATLAS_MCP_NAME } from "../home/connect-info";

/** What the person replaces with one of their keys. */
export const API_KEY_PLACEHOLDER = "<your-api-key>";

/**
 * The environment variable docs/managed-mcp.md names for clients that read one, so the key
 * stays out of commands and files.
 */
export const API_KEY_ENV = "ATLAS_API_KEY";

/**
 * The variable the Claude Desktop config passes the whole header value in. mcp-remote expands
 * `${…}` in a `--header` value, and its README names this workaround: Claude Desktop on Windows
 * does not quote arguments that contain spaces, so `Bearer <key>` must not be one.
 */
export const DESKTOP_HEADER_ENV = "AUTH_HEADER";

/** The request header that adds tool groups to one connection (docs/managed-mcp.md "Tool groups"). */
export const TOOL_GROUPS_HEADER = "Atlas-Tool-Groups";

export interface HostedMcpOptions {
  /**
   * The tool groups the assistant works on, as the server names them (`core` is always on, so it
   * is never listed). None: no `Atlas-Tool-Groups` header, the key's saved groups apply.
   */
  groups?: readonly string[];
  /**
   * A real key, only where a dialog shows it once (the new-key step). Default: the placeholder,
   * which is all the MCP tab ever uses.
   */
  secret?: string;
}

export function hostedMcpConnection(
  origin: string,
  options: HostedMcpOptions = {},
) {
  const url = `${origin}/mcp`;
  const key = options.secret ?? API_KEY_PLACEHOLDER;
  const header = `Authorization: Bearer ${key}`;
  const groups = [...new Set(options.groups ?? [])];
  // The server ignores spaces in the list; none are written, so no argument needs quoting.
  const groupsValue = groups.join(",");
  const groupsHeader = groups.length
    ? `${TOOL_GROUPS_HEADER}: ${groupsValue}`
    : "";
  return {
    url,
    header,
    groupsHeader,
    claudeCodeCommand: `claude mcp add --transport http ${ATLAS_MCP_NAME} ${url} --header "${header}"${
      groupsHeader ? ` --header "${groupsHeader}"` : ""
    }`,
    // The `mcpServers` form many clients read (a Claude Code project's `.mcp.json` among them):
    // a remote server over HTTP with a static header.
    jsonConfig: JSON.stringify(
      {
        mcpServers: {
          [ATLAS_MCP_NAME]: {
            type: "http",
            url,
            headers: {
              Authorization: `Bearer ${key}`,
              ...(groups.length ? { [TOOL_GROUPS_HEADER]: groupsValue } : {}),
            },
          },
        },
      },
      null,
      2,
    ),
    // What a client that expands environment variables can use in that file instead.
    envHeaderValue: `Bearer \${${API_KEY_ENV}}`,
    // Claude Desktop starts a local command; mcp-remote bridges it to the URL with the header.
    claudeDesktopConfig: JSON.stringify(
      {
        mcpServers: {
          [ATLAS_MCP_NAME]: {
            command: "npx",
            args: [
              "-y",
              "mcp-remote",
              url,
              "--header",
              `Authorization:\${${DESKTOP_HEADER_ENV}}`,
              // No space in the argument, as for the Authorization one.
              ...(groups.length
                ? ["--header", `${TOOL_GROUPS_HEADER}:${groupsValue}`]
                : []),
            ],
            env: { [DESKTOP_HEADER_ENV]: `Bearer ${key}` },
          },
        },
      },
      null,
      2,
    ),
  };
}
