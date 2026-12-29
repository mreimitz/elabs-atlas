---
type: "Research Note"
title: "Atlas MCP client compatibility matrix"
description: "Lists which MCP clients can connect to Atlas with what it supports today, the three clients to verify first, what Atlas must add for the rest, and a test plan."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# Atlas MCP client compatibility matrix

Research date: 29 December 2026. Atlas sources: [main at `8b6ffa2`](https://github.com/mreimitz/elabs-atlas/tree/8b6ffa26ddcc69f298bab15943cd6e99d0380d58) and [0.1.0-rc.5 at `f539e64`](https://github.com/mreimitz/elabs-atlas/tree/f539e646c8a8eca2c88f426f3a18d3cafc3c2000), read through GitHub. Client sources are current official documentation unless noted.

**Only Claude Code has been verified against Atlas.** Every other status is an expectation based on documentation. No other client was run for this research.

## What Atlas supports

| Area | Finding for rc.5 and main |
| --- | --- |
| Transport | One endpoint, `POST {origin}/mcp`, using MCP Streamable HTTP with plain JSON responses. Atlas serves **no native stdio transport and no SSE transport**. stdio-only clients can use the third-party `mcp-remote` bridge. |
| Sessions and features | Stateless: no `Mcp-Session-Id`. GET, DELETE and other methods return 405. Tools and prompts are offered; resources, sampling and subscriptions are not. The server cannot notify clients when the tool list changes (`listChanged: false`). |
| Protocol versions | Modern `2026-07-28` (stateless) plus legacy `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05` via `initialize`. |
| Authentication | **Only** `Authorization: Bearer <personal API key>`. Keys are created under Settings → Personal → API keys and shown once. A person can have at most 5 active keys. Each key acts with everything that person can do. Cookies are ignored. |
| OAuth | **None for MCP.** Atlas explicitly says it offers no OAuth authorization server for MCP. A 401 returns only `WWW-Authenticate: Bearer`, without OAuth discovery metadata. |
| Tool groups | New keys list only `core` (14 tools: finding, reading, creating and writing documents and diagrams, `guide`, `tools_enable`, and a few others). `tools_enable` saves additional groups on the key; the client must reconnect or relist tools to see them, and modern clients may cache the list for up to 5 minutes. The optional `Atlas-Tool-Groups` header (for example `charts` or `all`) overrides the groups for one connection. Groups affect listing only, not permissions: they are **not** security scopes. Listing every tool takes about 245 KB; `core` alone was measured at 58,560 bytes. |
| Local vs remote | The published Docker Desktop install (`rc.5`) listens at `http://localhost:6190/mcp`, bound to `127.0.0.1`, with MCP enabled. The development server defaults to `http://localhost:6181/mcp`. A real hosted deployment serves the same `/mcp` on its own HTTPS origin. The server's own MCP switch, `ATLAS_MCP_ENABLED`, is off by default; when off, POST returns 503 `mcp-disabled`. |
| CORS and Origin | Any request carrying an `Origin` header is rejected with 403 `csrf-invalid`; no browser origins are allowed and no CORS headers are returned. This blocks browser-based MCP clients that connect directly. Clients whose backend or native process connects send no such header. |
| Endpoint details | Use exactly `/mcp`: a trailing slash, query string or different casing returns 404. One JSON-RPC message per request; batches are refused. Maximum body is 4 MiB + 64 KiB. Tool calls time out after 11 seconds. |
| Retiring local mode | The old file-based local mode no longer serves MCP. Since 2026-11-24 there is only the one managed server. |

**rc.5 vs main:** the authentication, operator-switch and client-setup sections are identical. The endpoint section differs only in the tool-contract version (`4.57.0` in rc.5, `5.0.0` on main). Main adds the `tables` tool group; rc.5 already has `charts` and `whiteboards`.

**Existing setup docs:** Settings → MCP connection provides a Claude Code command, a Claude Desktop `mcp-remote` configuration, and a generic `mcpServers` JSON. The [Atlas MCP document](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/docs/managed-mcp.md#client-setup) adds VS Code and curl examples. The repository's [.mcp.json](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/.mcp.json) uses `ATLAS_MCP_URL` and `ATLAS_API_KEY`. Atlas also serves its skills through `guide`, and users can download them as a zip.

Sources: [managed MCP](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/docs/managed-mcp.md), [rc.5 managed MCP](https://github.com/mreimitz/elabs-atlas/blob/f539e646c8a8eca2c88f426f3a18d3cafc3c2000/docs/managed-mcp.md), [API keys](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/docs/managed-api-keys.md), [run and deploy](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/docs/run-and-deploy.md), [Docker Desktop Compose file](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/deploy/docker-desktop/compose.yaml), [Transport code](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/server/managed/mcp/transport.mjs), [MCP README](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/mcp/README.md).

## Compatibility matrix

Snippets below adapt the field names in the cited docs by substituting the Atlas URL and a placeholder key. Use a test key, and don't commit files containing a literal key. Where a shell command expands `$ATLAS_API_KEY`, the resulting key may be saved in the client's configuration file; prefer a configuration that stores only an environment-variable reference where the client supports one.

| Client | Transport support | Auth: header vs OAuth | Local vs remote | Setup snippet | Expected status for Atlas | Source |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code | stdio, Streamable HTTP, legacy SSE | Static headers; also OAuth | Local or remote | `claude mcp add --transport http atlas http://localhost:6190/mcp --header "Authorization: Bearer $ATLAS_API_KEY"` | **Verified** (the only verified client) | [1 code.claude.com](https://code.claude.com/docs/en/mcp) |
| Claude Desktop — local bridge | Config file launches stdio; `mcp-remote` bridges to Streamable HTTP. Also .mcpb desktop extensions | Header added by the bridge | Local, no public URL. Needs Node.js for `npx` | **Settings → Developer → Edit Config**; restart afterwards. Use the Claude Desktop bridge configuration under **Detail: Claude Desktop and JetBrains**. | **Likely works**, with bridge | [1 Atlas](https://github.com/mreimitz/elabs-atlas/blob/8b6ffa26ddcc69f298bab15943cd6e99d0380d58/docs/managed-mcp.md#client-setup), [2 github.com](https://github.com/geelen/mcp-remote), [3 support.claude.com](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) |
| claude.ai web (custom connectors; also synced to Claude Desktop) | Streamable HTTP; legacy SSE | **Static request headers now documented**, or OAuth (CIMD, DCR, pre-registered client), or none | Public HTTPS on port 443; Anthropic connects from its cloud | Add a custom connector by URL → `https://atlas.example.com/mcp` → under **Request headers**, name `authorization`, value `Bearer <your-api-key>`. Alternatively choose **API key** with **Send as: Authorization: Bearer** and enter the key alone. | **Needs public URL**; OAuth not required | [1 claude.com](https://claude.com/docs/connectors/custom/remote-mcp), [2 claude.com](https://claude.com/docs/connectors/building), [3 support.claude.com](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| ChatGPT web (custom MCP plugins; formerly developer mode) | Streaming HTTP, SSE | OAuth, none, or mixed OAuth/none. No static bearer-header option listed | Public HTTPS MCP endpoint, or OpenAI Secure MCP Tunnel. Setup is web only | No working setup today. After Atlas adds OAuth: ChatGPT **Plugins → + → Add custom MCP server** → server URL → OAuth → acknowledge risk → create and install the plugin. | **Needs OAuth**, plus public URL or Secure MCP Tunnel | [1 developers.openai.com](https://developers.openai.com/api/docs/guides/custom-mcp-server), [2 help.openai.com](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt), [3 developers.openai.com](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels.md) |
| OpenAI Codex CLI | stdio, Streamable HTTP | Bearer token from environment variable, static headers; also OAuth | Local or remote | `~/.codex/config.toml`: `[mcp_servers.atlas] url = "http://localhost:6190/mcp" bearer_token_env_var = "ATLAS_API_KEY"` (three separate lines; see snippets below) | **Likely works** | [1 developers.openai.com](https://developers.openai.com/codex/mcp) |
| Cursor (current docs are branded Grok Build) | stdio, SSE, Streamable HTTP | Static headers; also OAuth | Desktop: local or remote. Cloud Agents need an address reachable by those agents | `~/.cursor/mcp.json`: `{"mcpServers":{"atlas":{"url":"http://localhost:6190/mcp","headers":{"Authorization":"Bearer ${env:ATLAS_API_KEY}"}}}}` | **Likely works** | [1 cursor.com](https://cursor.com/docs/mcp), [2 cursor.com](https://cursor.com/help/customization/mcp) |
| VS Code + GitHub Copilot | stdio, HTTP, legacy SSE | Static headers; also OAuth | Local or remote; `localhost` is the machine running the harness | `~/.copilot/mcp-config.json`: `{"mcpServers":{"atlas":{"type":"http","url":"http://localhost:6190/mcp","headers":{"Authorization":"Bearer ${ATLAS_API_KEY}"},"tools":["*"]}}}` | **Likely works**. Atlas's existing VS Code snippet is for the deprecated harness | [1 code.visualstudio.com](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) |
| Windsurf (current docs: Devin Desktop / Devin Local) | stdio, Streamable HTTP, SSE | Static headers; also OAuth | Local or remote | `.devin/mcp_config.local.json`: `{"mcpServers":{"atlas":{"url":"http://localhost:6190/mcp","transport":"http","headers":{"Authorization":"Bearer <your-api-key>"}}}}` | **Likely works** | [1 docs.windsurf.com](https://docs.windsurf.com/windsurf/cascade/mcp), [2 docs.devin.ai](https://docs.devin.ai/cli/extensibility/mcp/configuration) |
| Gemini CLI | stdio, Streamable HTTP, SSE | Static headers; also OAuth | Local or remote | `gemini mcp add --transport http --header "Authorization: Bearer $ATLAS_API_KEY" atlas http://localhost:6190/mcp`<br>JSON uses `httpUrl`; `url` selects legacy SSE. | **Likely works** | [1 geminicli.com](https://geminicli.com/docs/tools/mcp-server/) |
| Grok web (grok.com/connectors) | Remote MCP connector; public URL | Not specified in official docs: only "complete any required authentication". Tunnel doc mentions OAuth or API keys | Public internet; rejects localhost and private addresses | `grok.com/connectors` → **New Connector → Custom** → `https://atlas.example.com/mcp`. No documented header field, so no exact auth configuration is given. | **Needs public URL**; auth **unknown**. Test first; otherwise may need OAuth | [1 x.ai](https://x.ai/docs/grok/connectors), [2 x.ai](https://x.ai/docs/grok/connectors/custom-mcp-tunneling) |
| Grok Build CLI (xAI) | stdio, Streamable HTTP | Static headers; also OAuth | Local or remote | `grok mcp add --transport http atlas http://localhost:6190/mcp --header "Authorization: Bearer $ATLAS_API_KEY"` | **Likely works** | [1 x.ai](https://x.ai/docs/build/features/mcp-servers.md) |
| xAI API remote MCP | Streaming HTTP, SSE | Token or additional headers | Public URL; xAI's servers make the connection | `{"type":"mcp","server_url":"https://atlas.example.com/mcp","server_label":"atlas","headers":{"Authorization":"Bearer <your-api-key>"}}` | **Needs public URL**; OAuth not required | [1 docs.x.ai](https://docs.x.ai/developers/tools/remote-mcp) |
| Zed | Local command; remote MCP server by URL | Static `Authorization` header; otherwise prompts for OAuth | URL-based; docs don't state a public-URL requirement, but confirm localhost in testing | Zed settings: `{"context_servers":{"atlas":{"url":"http://localhost:6190/mcp","headers":{"Authorization":"Bearer <your-api-key>"}}}}` | **Likely works** | [1 zed.dev](https://zed.dev/docs/ai/mcp) |
| JetBrains AI Assistant | stdio, Streamable HTTP, legacy SSE | Official docs show no header field. Open JetBrains issue reports 401s with no sign-in | Local or remote | `Settings \| Tools \| AI Assistant \| Model Context Protocol (MCP)` → **Add** → **STDIO** → same `mcp-remote` bridge as Claude Desktop (below) | **Likely works** only through bridge; direct connection undocumented for auth | [1 www.jetbrains.com](https://www.jetbrains.com/help/ai-assistant/mcp.html), [2 youtrack.jetbrains.com](https://youtrack.jetbrains.com/projects/LLM/issues/LLM-24541/AI-Assistant-MCP-doesnt-provide-HTTP-authentication-401-without-an-authentication-link) |
| Cline | stdio, Streamable HTTP, legacy SSE | Static headers; also OAuth | Local or remote | Cline MCP settings JSON: `{"mcpServers":{"atlas":{"type":"streamableHttp","url":"http://localhost:6190/mcp","headers":{"Authorization":"Bearer <your-api-key>"},"disabled":false,"autoApprove":[]}}}` | **Likely works**. Omitting `type` defaults to SSE, which fails | [1 docs.cline.bot](https://docs.cline.bot/mcp/connecting-to-a-remote-server) |
| Goose | stdio, Streamable HTTP; SSE no longer supported | Static headers; also OAuth | Local or remote unless Goose itself runs in a container | `~/.config/goose/config.yaml` (Windows `%APPDATA%\Block\goose\config\config.yaml`); see snippets below | **Likely works** | [1 goose-docs.ai](https://goose-docs.ai/docs/getting-started/using-extensions), [2 github.com](https://github.com/aaif-goose/goose/blob/main/documentation/docs/guides/config-files.md) |
| LibreChat | stdio, WebSocket, SSE, Streamable HTTP | Static headers or per-user API key; also OAuth | LibreChat server connects. Docker and private addresses need care | `librechat.yaml`; see snippets below. Set `type: streamable-http` and `requiresOAuth: false`. | **Likely works** if LibreChat can reach Atlas | [1 www.librechat.ai](https://www.librechat.ai/docs/configuration/librechat_yaml/object_structure/mcp_servers) |
| Open WebUI | Native Streamable HTTP only; stdio/SSE need a proxy | Bearer, session token, OAuth; additional headers under Advanced | Open WebUI backend connects; browser does not | **Settings → Integrations → Tools → Connectors → + → MCP**: URL `http://localhost:6190/mcp`, **Auth: Bearer**, **Key:** `<your-api-key>` without a `Bearer` prefix. Then enable in chat under **+ → Tools**. | **Likely works** natively; check Docker networking | [1 docs.openwebui.com](https://docs.openwebui.com/features/tools/mcp) |
| LM Studio (local models) | Local and remote MCP servers; Cursor-style `mcp.json` | Static headers | URL-based; configure host or remote address | Right sidebar **Program → Install → Edit mcp.json**: `{"mcpServers":{"atlas":{"url":"http://localhost:6190/mcp","headers":{"Authorization":"Bearer <your-api-key>"}}}}` | **Likely works**; local model must handle tool calling | [1 lmstudio.ai](https://lmstudio.ai/docs/app/mcp) |
| Ollama runtime by itself | Ollama supplies the model; the connected client app supplies MCP | Not applicable to the model runtime | Depends on the client | No Ollama-only MCP setup documented in the sources read. Use one of the clients below. | **Unsupported** as a standalone MCP setup; works through a client | [1 docs.ollama.com](https://docs.ollama.com/integrations/codex), [2 docs.ollama.com](https://docs.ollama.com/integrations/cline) |
| Ollama-based clients: Codex, Cline, Goose, Open WebUI, LibreChat | Inherits the chosen client's transport | Same bearer setup as the chosen client | Same as chosen client | `ollama launch codex` after adding the Codex configuration above. Or Cline → **API Provider: Ollama**, or Goose with its Ollama provider. | **Likely works** through a compatible client | [1 docs.ollama.com](https://docs.ollama.com/integrations/codex), [2 docs.ollama.com](https://docs.ollama.com/integrations/cline), [3 goose-docs.ai](https://goose-docs.ai/docs/getting-started/providers) |

### Detail: Claude Desktop and JetBrains

From Atlas's documented Claude Desktop configuration, with the URL changed to the local install. Claude Desktop's `claude_desktop_config.json` refuses a direct `type: "http"` entry. JetBrains AI Assistant accepts the same stdio `mcpServers` shape, and a JetBrains issue recommends `mcp-remote` as a workaround.

```json
{
  "mcpServers": {
    "atlas": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:6190/mcp",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": {
        "AUTH_HEADER": "Bearer <your-api-key>"
      }
    }
  }
}
```

The bridge allows plain HTTP to localhost. Optional flags documented by `mcp-remote`: `--transport http-only` to disable SSE fallback, and `--no-oauth` so a 401 fails directly instead of starting an OAuth sign-in. Atlas recorded a test of this bridge on 2026-10-07, but not of Claude Desktop itself.

### Detail: multi-line configurations

**Codex CLI**, `~/.codex/config.toml`. The current Codex docs say the ChatGPT desktop app, Codex CLI and the IDE extension share this configuration.

```toml
[mcp_servers.atlas]
url = "http://localhost:6190/mcp"
bearer_token_env_var = "ATLAS_API_KEY"
```

For extra tool groups on Codex only, add `http_headers = { "Atlas-Tool-Groups" = "charts" }` under that table.

**Gemini CLI**, alternative to the command, in `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "atlas": {
      "httpUrl": "http://localhost:6190/mcp",
      "headers": {
        "Authorization": "Bearer <your-api-key>"
      }
    }
  }
}
```

**Goose**, `~/.config/goose/config.yaml`:

```yaml
extensions:
  atlas:
    type: streamable_http
    name: atlas
    enabled: true
    uri: "http://localhost:6190/mcp"
    headers:
      Authorization: "Bearer <your-api-key>"
    timeout: 300
```

Keep Goose's main configuration file private, because this stores the header in that file.

**LibreChat**, `librechat.yaml`:

```yaml
mcpServers:
  atlas:
    type: streamable-http
    url: http://localhost:6190/mcp
    requiresOAuth: false
    apiKey:
      source: 'admin'
      key: '${ATLAS_API_KEY}'
      authorization_type: 'bearer'
```

LibreChat specifically warns that without `requiresOAuth: false`, a 401 with `WWW-Authenticate: Bearer` can be misclassified as OAuth. Omitting `type` makes LibreChat default to SSE.

## Notes that affect launch documentation

- **Claude web does not require OAuth for Atlas.** Current Claude docs describe static request headers on Free, Pro, Max, Ultra, Team and Enterprise plans. Enter the value exactly, including `Bearer `. On Team and Enterprise, an organization-wide header is shared by everyone using that connector. Changing the credential means removing and re-adding the connector.
- **Don't rely on `Atlas-Tool-Groups` in Claude web.** Claude says Anthropic reviews custom header names and can reject unapproved ones. Use `tools_enable` and refresh the connection instead.
- **Update Atlas's VS Code instructions.** Atlas documents `.vscode/mcp.json` with a `servers` object and a password prompt. Current VS Code docs call that the deprecated Local harness, to be removed in February 2027. The current Copilot harness uses `~/.copilot/mcp-config.json` or root `.mcp.json` with `mcpServers`, and has no built-in way to forward that input prompt. The existing root `.mcp.json` in the Atlas repository already matches the portable format.
- **Product names have changed.** Current Cursor documentation pages are branded Grok Build, while retaining `.cursor/mcp.json`. The old Windsurf MCP documentation now describes Devin Desktop. Check the product names before printing them on the landing page. Because the Cursor documentation now describes Grok Build, test the exact product and version named on the launch page.
- **Server instructions and context.** OpenAI asks that the first 512 characters of server instructions be self-contained. Atlas allows instructions under 8,000 characters. `core` tool definitions are close to 60 KB, which LM Studio-style local models can struggle with.

## Top 3 clients to verify first

Together with the already verified Claude Code, these give four clients, covering coding agents, a general chat app and local models, all on the default local install.

1. **OpenAI Codex CLI.** Adds OpenAI models with a three-line configuration. The same configuration is shared by the ChatGPT desktop app and the Codex IDE extension, which partly covers OpenAI users while ChatGPT web waits for OAuth.
2. **LM Studio.** Adds local, private models, which supports the "All yours" message. It connects directly with a static header and has a graphical setup. Test with one tool-capable local model that has a large context window.
3. **Claude Desktop through `mcp-remote`.** Reaches non-developers and tests a chat interface rather than another coding agent. It works locally without a tunnel and already has a setup entry in Atlas.

Record the demo with Claude Code, Codex and LM Studio writing into the same Atlas workspace. Next after these: **claude.ai web**, because it has broad reach and now accepts headers, once a safe public endpoint exists; then **VS Code + Copilot** or **Cursor** for IDE reach.

## What Atlas must add for the rest

### 1. Document the clients that already match (before launch)

- Add the Codex, LM Studio, Cursor, Gemini CLI, Cline and current Copilot configurations to Settings → MCP connection, and fix the VS Code example.
- Publish a dated compatibility list that separates **verified**, **documented but untested**, **needs public URL** and **needs OAuth**. Keep the wording "works with any compatible MCP client" until several clients are verified.
- Ship or officially package a pinned stdio bridge, for example as a Claude Desktop `.mcpb` extension that stores the key securely. This removes the Node.js/`npx` requirement for Claude Desktop and JetBrains.

### 2. Safe public HTTPS for cloud clients

Needed for claude.ai web, ChatGPT web, Grok web and the xAI API. Preferred option: a normal Atlas deployment with real sign-in and a stable HTTPS origin. Claude connects to port 443.

**Do not point a generic tunnel at localhost:6190.** The Docker Desktop and `pnpm local` installations automatically sign in anyone who reaches them as the local administrator. Atlas also says not to expose the development server to the internet. A direct tunnel such as the generic examples in Grok's docs would expose the whole application.

Guidance to publish instead:

1. Ship an optional gateway that publishes **only** `POST /mcp`, forwards to Atlas, and rejects every other path. Later, allow the OAuth discovery endpoints and the browser sign-in and consent routes needed for OAuth.
2. Keep Atlas's bearer authentication on that endpoint. Don't strip client `Origin` headers to get past Atlas's Origin check.
3. Preserve `Authorization`, `Content-Type`, `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` and `Atlas-Tool-Groups`. Set the upstream host to what Atlas expects and test the result; host and origin checks in a given deployment may need configuration.
4. Add an ingress rate limit, use a short-lived test key, and stop the tunnel when finished. Use a stable URL, because changing it requires re-creating connectors.
5. Before announcing the URL, check from outside that an unauthenticated request to `/mcp` returns 401 and that `/`, `/api/` and sign-in routes are unavailable through an MCP-only gateway.
6. Close the open preconditions in Atlas's docs: the `G-HOSTED-MCP` security and Technical Owner sign-off, ingress rate limiting, and a real client test against a deployed environment.

Vendor-specific alternatives are [OpenAI Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels.md), which uses an outbound connection, and Claude's MCP tunnels for Enterprise private networks. Neither OpenAI tunnel documentation nor the ChatGPT setup docs list a way to attach a static Atlas key, so treat ChatGPT as still requiring OAuth.

### 3. OAuth 2.1 for ChatGPT and for per-user team sign-in

ChatGPT web is the main client blocked on authentication. OAuth also improves team setups in Claude and Open WebUI, where a static key configured by an administrator is shared by multiple users.

- Follow the [MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization): publish protected resource metadata (RFC 9728) and return its URL in the 401 challenge; publish authorization server metadata; use authorization code with PKCE and resource indicators (RFC 8707); support refresh tokens.
- Support **Client ID Metadata Documents (CIMD)**, which the current spec prefers, and **dynamic client registration (DCR)** for compatibility. Claude and ChatGPT both document CIMD and DCR. Allow Claude's callback `https://claude.ai/api/mcp/auth_callback` and loopback callbacks for desktop clients.
- Extend `mcp.connect`, which today accepts only personal API keys, to accept OAuth tokens. This changes the owner decision of 2026-10-04 that external sessions connect only with a personal API key, so it needs an explicit owner decision. Keep existing API keys working.
- Add scoped credentials (read-only, write content, admin). Today's API keys and tool groups don't provide these limits.
- Provide a sign-in option for self-hosted users that doesn't depend on Microsoft Entra. The run-and-deploy guide says sign-in is Entra ID only for real deployments, while newer identity docs also describe Better Auth providers; confirm which one ships before designing the OAuth consent flow.
- Test Grok's web connector once through a safe public endpoint to learn whether it accepts an API key. Its official docs don't say.

### 4. Container networking and smaller local models

- Document how LibreChat or Open WebUI in Docker reaches Atlas. Inside those containers, `localhost` means the container itself. Atlas publishes its port only on the host's `127.0.0.1`, so `host.docker.internal` may not reach it, depending on the Docker platform. Prefer running the other client natively for tests, or provide a private MCP-only gateway on a shared Docker network. Don't publish the whole Atlas UI on all interfaces.
- LibreChat requires internal addresses to be listed in `mcpSettings.allowedAddresses`.
- Add a smaller tool profile for local models, and move the most important server instructions into the first 512 characters.
- Recommend reconnecting after `tools_enable`, since Atlas can't announce tool-list changes.
- Keep the current CORS policy unless a browser-based client needs direct access. If one does, allow only explicit origins.

## Test plan

### Common procedure

Run the priority tests on both rc.5 and main, using a disposable workspace. Record the client version, model, Atlas version, protocol version and result. A person is limited to 5 active keys, so rotate short-lived test keys.

Start each client with the default `core` tools and a fresh key where possible. Use a unique title per client, replacing `<CLIENT>`.

**Baseline prompt:**

> Use Atlas. Call the Atlas guide to start, then create a new Markdown document in my Personal area titled "Client test — <CLIENT>". Include a short heading "Status" and the sentence "Created by <CLIENT>." Don't publish it. Read it back and give me its title and document ID.

**Expected asset:** exactly one new document in Atlas Personal, titled `Client test — <CLIENT>`, containing the "Status" heading and the sentence. It uses the workspace's default design and remains unpublished. The Atlas history attributes the write to the tester and their key.

**Cross-client check:** open the document created by one client in another client and add one sentence. Expect a new revision of the same document, with the original text preserved.

**Negative checks** (once per priority client): a revoked key fails to connect; after enabling `charts` with `tools_enable`, reconnecting exposes the chart tool. Don't run destructive tests outside the disposable workspace.

### Per-client tests

Each test uses the baseline above unless stated otherwise. Follow-up prompts are optional extensions.

- **Claude Code.** Run the baseline as a regression check. Then: "In Atlas, call tools_enable to enable charts." Reconnect and ask: "Create a bar chart in Atlas titled 'Claude Code chart test' with January 10, February 20 and March 30. Save it in Personal and don't publish it."
  - Expected: The baseline document, plus a bar chart with three bars, generated with the enabled charts group.
- **Claude Desktop — local bridge.** Run the baseline. Then: "Create a standalone architecture diagram in my Atlas Personal area titled 'Desktop diagram test': a Web app sends requests to an API, and the API reads a Database. Make your own choices for the diagram kind and save it unpublished."
  - Expected: The baseline document and a three-node diagram. Confirms the bridge works when Claude Desktop itself launches it.
- **claude.ai web.** Configure a custom connector to the safe public endpoint and run the baseline. Then open the same connector in Claude Desktop Chat and ask: "Find the Atlas document 'Client test — claude.ai web' and quote its Status section."
  - Expected: The baseline document; Desktop quotes the original sentence without creating a second document.
- **ChatGPT web.** Today, record the result of attempting to connect through a safe public endpoint; a blocked connection is expected. After OAuth: type @, select the Atlas plugin, and run the baseline, approving the write.
  - Expected: Expected today: no asset created, because ChatGPT offers no static-key authentication. After OAuth: the baseline document.
- **OpenAI Codex CLI.** Run codex and use /mcp to check the server, then run the baseline. Then: "Read Atlas document 'Client test — OpenAI Codex CLI' and add a section named 'Next steps' containing 'Review the draft on Friday.'"
  - Expected: The baseline document with a second revision containing 'Next steps', using the same theme and document structure as Claude Code.
- **Cursor.** Restart after saving the config and run the baseline. Then: "Create a standalone Atlas diagram titled 'Cursor diagram test' with two nodes, Customer and Support, and an arrow from Customer to Support. Choose the diagram kind yourself and don't publish."
  - Expected: The baseline document and a two-node diagram.
- **VS Code + GitHub Copilot.** Use a Copilot harness session launched with ATLAS_API_KEY in its environment. Run the baseline. Separately, if retaining the old Atlas .vscode/mcp.json snippet, test whether its password prompt still works.
  - Expected: The baseline document. Record the result of the old snippet separately.
- **Windsurf / Devin Desktop.** Run the baseline, then ask: "Find Atlas document 'Client test — Windsurf' and tell me which design or theme it uses, without changing anything."
  - Expected: The baseline document; the read returns the existing document and its design.
- **Gemini CLI.** Run the baseline. Then: "Create a new Atlas document in Personal titled 'Gemini reuse test' and quote the Status sentence from 'Client test — Gemini CLI'. Don't publish it."
  - Expected: The baseline document and a second document quoting its Status sentence.
- **Grok web.** Inspect the Custom connector form and record which authentication options it offers. If it accepts a static bearer credential, run the baseline through a safe public endpoint.
  - Expected: No asset until authentication is confirmed; otherwise the baseline document.
- **Grok Build CLI.** Run grok mcp doctor atlas, then the baseline.
  - Expected: The baseline document.
- **xAI API remote MCP.** Send the baseline as the input to a Responses API request with the Atlas MCP tool definition, through a safe public endpoint.
  - Expected: The baseline document.
- **Zed.** Check that the MCP server shows as active without an OAuth prompt, then run the baseline in Zed's own agent.
  - Expected: The baseline document.
- **JetBrains AI Assistant.** Add the STDIO bridge, apply, enable Atlas tools in agent mode, and run the baseline.
  - Expected: The baseline document.
- **Cline.** Confirm the transport is Streamable HTTP, then run the baseline and approve each Atlas call.
  - Expected: The baseline document.
- **Goose.** Restart the session and check that the Atlas extension is enabled. Run the baseline.
  - Expected: The baseline document.
- **LibreChat.** Restart LibreChat, check the logs for an OAuth misclassification, attach Atlas to an agent, and run the baseline.
  - Expected: The baseline document.
- **Open WebUI.** Click Verify Connection, enable Atlas in the chat, and run the baseline.
  - Expected: The baseline document.
- **LM Studio.** Load a tool-capable local model with a large context, keep Atlas on the core tools, and run the baseline.
  - Expected: The baseline document. If context overflows, record the model and context size as a local-model limitation rather than a connection failure.
- **Ollama-based clients.** Run ollama launch codex with a local tool-capable model and at least 64k context, then run the baseline. Repeat with Cline set to Ollama if a second path is needed.
  - Expected: The baseline document. Ollama alone is not tested as an MCP client.

In these tests, the asset named "baseline document" is the one created by that client's baseline prompt. Chart creation is available in rc.5 and main once the charts group is enabled. Table tests should use main only.

# Citations

- Filed on 29 December 2026 from `client-matrix.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- External sources are linked or named where they are used above.
